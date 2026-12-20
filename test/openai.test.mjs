/**
 * OpenAI-compatible discovery and chat (oMLX-style /v1/models and /v1/chat/completions)
 * beside an Ollama mock on the same loopback address.
 */
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, describe, it } from "node:test";

import { makeSandbox, runCli, startMock } from "./helpers.mjs";
import { resolveMachine, resolveModelTarget, resolveTarget, runPrompt } from "../dist/index.js";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/**
 * @param {object} opts
 * @param {string[]} [opts.models]
 * @param {string} [opts.reply]
 * @param {string|null} [opts.apiKey]
 * @param {string} [opts.ownedBy]
 * @param {Record<string, string>} [opts.headers]
 * @param {boolean} [opts.notModels]  Reply 200 with a non-model JSON body.
 */
async function startOpenAI(opts = {}) {
  const models = opts.models ?? ["mlx-community/Qwen3-4B", "mlx-community/Llama-3B"];
  const reply = opts.reply ?? "mock reply";
  const apiKey = opts.apiKey ?? null;
  const ownedBy = opts.ownedBy ?? "omlx";
  const requests = [];

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      requests.push({
        url: req.url ?? "",
        method: req.method ?? "GET",
        body,
        authorization: req.headers.authorization ?? "",
      });

      if (apiKey && req.headers.authorization !== `Bearer ${apiKey}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "invalid key" } }));
        return;
      }

      if (opts.notModels) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "dev" }));
        return;
      }

      if (req.method === "GET" && req.url === "/v1/models") {
        const headers = {
          "Content-Type": "application/json",
          "x-omlx-version": "0.2.0",
          ...(opts.headers ?? {}),
        };
        res.writeHead(200, headers);
        res.end(
          JSON.stringify({
            object: "list",
            data: models.map((id) => ({ id, object: "model", owned_by: ownedBy })),
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        const usage = { prompt_tokens: 4, completion_tokens: 8, total_tokens: 12 };
        if (body?.stream) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "x-omlx-version": "0.2.0",
          });
          res.write(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: { content: "mock " }, finish_reason: null }],
            })}\n\n`,
          );
          setTimeout(() => {
            res.write(
              `data: ${JSON.stringify({
                choices: [{ index: 0, delta: { content: "reply" }, finish_reason: "length" }],
                usage,
              })}\n\n`,
            );
            res.write("data: [DONE]\n\n");
            res.end();
          }, 30);
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: reply },
                finish_reason: "length",
              },
            ],
            usage,
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
  });

  const port = await listen(server);
  return {
    port,
    requests,
    chats: () => requests.filter((item) => item.url === "/v1/chat/completions"),
    close: () => close(server),
  };
}

async function freePort() {
  const probe = net.createServer();
  await listen(probe);
  const port = probe.address().port;
  await close(probe);
  return port;
}

describe("OpenAI-compatible discovery and use", () => {
  let ollama;
  let omlx;
  let locked;
  let notLlm;
  let deadExplicit;
  let deadExtra;
  let sandbox;

  before(async () => {
    ollama = await startMock({ models: ["fake:1b", "qwen3:0.6b"] });
    omlx = await startOpenAI();
    locked = await startOpenAI({
      models: ["locked-model"],
      apiKey: "s3cret-token",
      reply: "authed reply",
    });
    notLlm = await startOpenAI({ notModels: true });
    deadExplicit = await freePort();
    deadExtra = await freePort();
    sandbox = await makeSandbox({
      discovery: { localhost: false, tailscale: false, lan: false },
      hosts: [
        { name: "mockhost", host: "127.0.0.1", port: ollama.port },
        {
          name: "locked",
          host: "127.0.0.1",
          port: locked.port,
          protocol: "openai",
          apiKey: "s3cret-token",
        },
        { name: "down-omlx", host: "127.0.0.1", port: deadExplicit, backend: "openai" },
      ],
    });
  });

  after(async () => {
    await ollama.close();
    await omlx.close();
    await locked.close();
    await notLlm.close();
    await sandbox.cleanup();
  });

  function scanEnv() {
    return {
      OLLANET_OPENAI_PORTS: `${omlx.port},${notLlm.port},${deadExtra}`,
    };
  }

  it("lists Ollama and oMLX, hides non-LLM extra ports, and reports explicit failures", async () => {
    const res = await runCli(["scan", "--json"], { sandbox, env: scanEnv() });
    assert.equal(res.code, 0, res.stderr);
    assert.ok(!res.stdout.includes("s3cret-token"), "scan output must not include api keys");
    const payload = JSON.parse(res.stdout);
    const byPort = Object.fromEntries(payload.servers.map((server) => [server.port, server]));

    assert.equal(byPort[ollama.port].backend, "ollama");
    assert.deepEqual(
      byPort[ollama.port].models.map((model) => model.name).sort(),
      ["fake:1b", "qwen3:0.6b"],
    );

    assert.equal(byPort[omlx.port].backend, "openai");
    assert.equal(byPort[omlx.port].runner, "omlx");
    assert.equal(byPort[omlx.port].hostname, "mockhost");
    assert.ok(byPort[omlx.port].models.some((model) => model.name === "mlx-community/Qwen3-4B"));

    assert.equal(byPort[locked.port].backend, "openai");
    assert.deepEqual(
      byPort[locked.port].models.map((model) => model.name),
      ["locked-model"],
    );
    assert.equal(locked.requests.some((item) => item.authorization === "Bearer s3cret-token"), true);

    assert.equal(byPort[notLlm.port], undefined);
    assert.equal(byPort[deadExtra], undefined);
    assert.ok(
      payload.failures.some((failure) => failure.name === "down-omlx" && failure.code === "refused"),
    );
    assert.ok(!payload.failures.some((failure) => failure.port === notLlm.port));
    assert.ok(!payload.failures.some((failure) => failure.port === deadExtra));
    assert.deepEqual(
      [...payload.openai_ports].sort((a, b) => a - b),
      [omlx.port, notLlm.port, deadExtra].sort((a, b) => a - b),
    );
  });

  it("lists machine endpoints, resolves a model strictly, and streams to the chosen target", async (t) => {
    const config = {
      discovery: { localhost: false, tailscale: false, lan: false, openaiPorts: false },
      hosts: [
        { name: "mockhost", host: "127.0.0.1", port: ollama.port },
        { name: "mockhost", host: "127.0.0.1", port: omlx.port, backend: "openai" },
        { name: "other", host: "127.0.0.1", port: locked.port, backend: "openai", apiKey: "s3cret-token" },
      ],
    };
    const machine = await resolveMachine("mockhost", config);
    assert.deepEqual(machine.servers.map(({ port }) => port), [ollama.port, omlx.port]);
    assert.equal((await resolveTarget("mockhost", config)).port, ollama.port);
    assert.equal((await resolveModelTarget("mockhost", config, ["fake:1b"])).target.port, ollama.port);
    const { target } = await resolveModelTarget("mockhost", config, ["mlx-community/Qwen3-4B"]);
    assert.equal(target.port, omlx.port);
    assert.equal(target.backend, "openai");
    const result = await runPrompt({
      target, config, model: "mlx-community/Qwen3-4B", prompt: "synthetic", save: false,
      writeStdout: false, stream: true,
    });
    assert.equal(result.content, "mock reply");
    assert.equal(omlx.chats().at(-1).body.stream, true);
    assert.equal((await resolveTarget("mockhost", config, ["missing"])).port, ollama.port);
    await assert.rejects(resolveModelTarget("mockhost", config, ["missing"]),
      (err) => err.code === "MODEL_NOT_SERVED" && err.reachable && err.message.includes("fake:1b"));
    await assert.rejects(resolveModelTarget(`mockhost:${ollama.port}`, config, ["mlx-community/Qwen3-4B"]),
      { code: "MODEL_NOT_SERVED" });
    await assert.rejects(resolveModelTarget("mockhost", {
      ...config, hosts: [...config.hosts, { name: "mockhost", host: "127.0.0.1", port: deadExplicit, backend: "openai" }],
    }, ["missing"]), { code: "MODEL_CHECK_INCOMPLETE", reachable: true });
    const other = await resolveMachine("other", config);
    assert.equal(other.servers.length, 1);
    assert.equal("apiKey" in other.servers[0], false);

    const second = await startOpenAI({ models: ["fake:1b", "mlx-community/Qwen3-4B"] });
    t.after(second.close);
    const overlapping = {
      ...config, hosts: [...config.hosts,
        { name: "mockhost", host: "127.0.0.1", port: second.port, backend: "openai" }],
    };
    assert.equal((await resolveModelTarget("mockhost", overlapping, ["fake:1b"])).target.port, ollama.port);
    await assert.rejects(resolveModelTarget("mockhost", overlapping, ["mlx-community/Qwen3-4B"]),
      { code: "MODEL_AMBIGUOUS" });
    const previousPsCalls = ollama.pses().length;
    const ps = await runCli(["ps", "mockhost", "--json"], { sandbox, env: scanEnv() });
    assert.equal(ps.code, 0, ps.stderr);
    assert.equal(ollama.pses().length, previousPsCalls + 1);
  });

  it("does not print hidden extra-port failures", async () => {
    const res = await runCli(["scan"], { sandbox, env: scanEnv() });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /Backend: ollama/);
    assert.match(res.stdout, /Backend: openai \(omlx\)/);
    assert.match(res.stdout, /OpenAI-compatible/);
    assert.match(res.stdout, /down-omlx/);
    assert.doesNotMatch(res.stdout, new RegExp(`127\\.0\\.0\\.1:${notLlm.port}`));
    assert.doesNotMatch(res.stdout, new RegExp(`:${deadExtra}\\b`));
  });

  it("prompts the Ollama model and the oMLX model on the same machine", async () => {
    ollama.requests.length = 0;
    omlx.requests.length = 0;

    const ollamaRun = await runCli(
      ["prompt", "mockhost", "fake:1b", "hello ollama", "--no-save", "-q", "--no-stream"],
      { sandbox, env: scanEnv() },
    );
    assert.equal(ollamaRun.code, 0, ollamaRun.stderr);
    assert.match(ollamaRun.stdout, /mock reply/);
    assert.ok(ollama.chats().length >= 1);
    assert.equal(omlx.chats().length, 0);

    omlx.requests.length = 0;
    const stream = await runCli(
      ["prompt", "mockhost", "mlx-community/Qwen3-4B", "hello omlx", "--no-save", "-q"],
      { sandbox, env: scanEnv() },
    );
    assert.equal(stream.code, 0, stream.stderr);
    assert.match(stream.stdout, /mock reply/);
    const streamed = omlx.chats();
    assert.ok(streamed.length >= 1);
    assert.equal(streamed[0].body.stream, true);
    assert.equal(streamed[0].body.model, "mlx-community/Qwen3-4B");

    const direct = await runCli(
      [
        "prompt",
        `127.0.0.1:${omlx.port}`,
        "--model",
        "mlx-community/Qwen3-4B",
        "--no-stream",
        "--json",
        "--no-save",
        "-q",
        "hello json",
      ],
      { sandbox, env: scanEnv() },
    );
    assert.equal(direct.code, 0, direct.stderr);
    const payload = JSON.parse(direct.stdout);
    assert.equal(payload.content, "mock reply");
    assert.equal(payload.ollama.eval_count, 8);
    assert.ok(payload.ollama.eval_duration > 0);
  });

  it("sends Bearer auth and refuses pull on an OpenAI-compatible host", async () => {
    locked.requests.length = 0;
    const prompt = await runCli(
      ["prompt", "locked", "--model", "locked-model", "--no-stream", "--no-save", "-q", "ping"],
      { sandbox, env: scanEnv() },
    );
    assert.equal(prompt.code, 0, prompt.stderr);
    assert.match(prompt.stdout, /authed reply/);
    assert.ok(locked.chats().every((item) => item.authorization === "Bearer s3cret-token"));

    const pulled = await runCli(["pull", "locked", "locked-model"], { sandbox, env: scanEnv() });
    assert.notEqual(pulled.code, 0);
    assert.match(pulled.stderr, /pull is Ollama-only/);
    assert.match(pulled.stderr, /OpenAI-compatible/);

    const shown = await runCli(["show", `127.0.0.1:${omlx.port}`, "mlx-community/Qwen3-4B"], {
      sandbox,
      env: scanEnv(),
    });
    assert.notEqual(shown.code, 0);
    assert.match(shown.stderr, /show is Ollama-only/);
  });

  it("compares and benches using usage and stream timings", async () => {
    const compared = await runCli(
      [
        "compare",
        `mockhost:${omlx.port}`,
        "mlx-community/Qwen3-4B",
        "mlx-community/Llama-3B",
        "--prompt",
        "hi",
        "--no-save",
        "--json",
        "-q",
      ],
      { sandbox, env: scanEnv() },
    );
    assert.equal(compared.code, 0, compared.stderr);
    const record = JSON.parse(compared.stdout);
    assert.equal(record.results.length, 2);
    for (const row of record.results) {
      assert.equal(row.error, undefined);
      assert.equal(row.eval_count, 8);
      assert.ok(row.tok_s > 0, `expected tok/s, got ${row.tok_s}`);
    }
    assert.ok(omlx.chats().some((item) => item.body.stream === true));

    const benched = await runCli(
      [
        "bench",
        `127.0.0.1:${omlx.port}`,
        "mlx-community/Qwen3-4B",
        "--runs",
        "1",
        "--no-warmup",
        "--no-save",
        "--json",
        "-q",
      ],
      { sandbox, env: scanEnv() },
    );
    assert.equal(benched.code, 0, benched.stderr);
    const bench = JSON.parse(benched.stdout);
    assert.equal(bench.models.length, 1);
    assert.equal(bench.models[0].name, "mlx-community/Qwen3-4B");
    assert.ok(bench.models[0].summary.tok_s_median > 0);
    assert.equal(bench.models[0].error, undefined);
  });
});
