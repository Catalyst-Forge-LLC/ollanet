/**
 * OpenAI-compatible local servers (oMLX, vLLM, llama-server, LM Studio, …).
 * Chat completions and `/v1/models` only — no Ollama management API.
 */
import type { HostTarget } from "./hosts.ts";
import { hostBackend, machineRef, ollamaBaseUrl, resolveApiKey } from "./hosts.ts";
import type { ChatChunk, OllamaChatOptions, OllamaChatResult } from "./ollama-chat.ts";

export class ProbeFailure extends Error {
  constructor(
    message: string,
    readonly code: "http" | "not-openai",
  ) {
    super(message);
    this.name = "ProbeFailure";
  }
}

interface OpenAIModel {
  id?: unknown;
  owned_by?: unknown;
}

interface OpenAIModelList {
  data?: OpenAIModel[];
}

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface ChatMessage {
  content?: string | null;
  reasoning_content?: string;
  reasoning?: string;
}

interface Choice {
  message?: ChatMessage;
  delta?: ChatMessage;
  finish_reason?: string | null;
}

interface ChatCompletion {
  choices?: Choice[];
  usage?: Usage;
  error?: { message?: string } | string;
}

const RUNNERS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\bomlx\b/i, name: "omlx" },
  { pattern: /\bvllm\b/i, name: "vllm" },
  { pattern: /\bllama\.cpp\b|\bllama-cpp\b|\bllamacpp\b/i, name: "llama.cpp" },
  { pattern: /\blm[\s-]?studio\b/i, name: "lmstudio" },
  { pattern: /\blocalai\b/i, name: "localai" },
  { pattern: /\bsglang\b/i, name: "sglang" },
  { pattern: /\bmlx[_-]?lm\b/i, name: "mlx_lm" },
];

function matchRunner(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  for (const runner of RUNNERS) {
    if (runner.pattern.test(text)) return runner.name;
  }
  return undefined;
}

/** Best-effort server name from headers or `owned_by`. Unknown stays unset. */
export function runnerHint(headers: { get(name: string): string | null }, body: unknown): string | undefined {
  const bits = [
    headers.get("server"),
    headers.get("x-powered-by"),
    headers.get("x-omlx-version") ? "omlx" : null,
  ]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ");
  const fromHeaders = matchRunner(bits);
  if (fromHeaders) return fromHeaders;
  const data = body && typeof body === "object" ? (body as OpenAIModelList).data : undefined;
  if (!Array.isArray(data)) return undefined;
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.owned_by !== "string") continue;
    const hit = matchRunner(item.owned_by);
    if (hit) return hit;
  }
  return undefined;
}

/** `data` must be an array of objects with a string `id` — anything else is not a model server. */
export function isOpenAIModelList(body: unknown): body is { data: Array<{ id: string }> } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return false;
  return data.every((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const id = (item as { id?: unknown }).id;
    return typeof id === "string" && id.trim().length > 0;
  });
}

export function modelNameMatches(available: string[], candidate: string): boolean {
  const c = candidate.trim().toLowerCase();
  if (!c) return false;
  return available.some((name) => {
    const n = name.toLowerCase();
    return n === c || n.startsWith(`${c}:`) || c.startsWith(`${n}:`);
  });
}

function authHeaders(apiKey: string | undefined, extra?: Record<string, string>): Record<string, string> {
  return {
    Accept: "application/json",
    ...extra,
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

function errorDetail(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    if (parsed.error && typeof parsed.error === "object" && parsed.error.message?.trim()) {
      return parsed.error.message.trim();
    }
  } catch {
    // keep the raw body
  }
  return trimmed.slice(0, 200);
}

export interface OpenAIProbe {
  ids: string[];
  url: string;
  runner?: string;
}

/** GET /v1/models. Throws {@link ProbeFailure} when the reply is not a model list. */
export async function probeOpenAIModels(host: HostTarget, timeoutMs: number): Promise<OpenAIProbe> {
  const url = `${ollamaBaseUrl(host)}/v1/models`;
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: authHeaders(resolveApiKey(host)),
    });
    const text = await res.text();
    if (!res.ok) {
      const detail = errorDetail(text);
      throw new ProbeFailure(
        `HTTP ${res.status}${detail ? `: ${detail}` : ""}`.trim(),
        "http",
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new ProbeFailure("non-JSON reply (not an OpenAI-compatible server?)", "not-openai");
    }
    if (!isOpenAIModelList(body)) {
      throw new ProbeFailure("response is not a /v1/models list", "not-openai");
    }
    const runner = runnerHint(res.headers, body);
    return {
      ids: body.data.map((item) => item.id),
      url,
      ...(runner ? { runner } : {}),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function assertOllamaOnly(host: HostTarget, command: string): void {
  if (hostBackend(host) !== "openai") return;
  throw new Error(
    `${command} is Ollama-only and is not supported on OpenAI-compatible hosts (${machineRef(host)}). ` +
      `prompt, compare, and bench can use this server.`,
  );
}

function completionBody(opts: OllamaChatOptions, stream: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: opts.model,
    messages: opts.messages,
    stream,
  };
  if (stream) body.stream_options = { include_usage: true };
  const settings = opts.settings;
  if (settings.temperature != null) body.temperature = settings.temperature;
  if (settings.num_predict != null) body.max_tokens = settings.num_predict;
  if (settings.seed != null) body.seed = settings.seed;
  if (settings.format === "json") {
    body.response_format = { type: "json_object" };
  } else if (settings.format && typeof settings.format === "object") {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: "response", schema: settings.format },
    };
  }
  return body;
}

function thinkingText(message: ChatMessage | undefined): string {
  return message?.reasoning_content ?? message?.reasoning ?? "";
}

function throwIfError(parsed: ChatCompletion): void {
  if (parsed.error == null) return;
  const message =
    typeof parsed.error === "string" ? parsed.error : parsed.error.message || "request failed";
  throw new Error(message);
}

/** POST /v1/chat/completions. Timings come from `usage` and, when streaming, chunk arrival. */
export async function openAIChat(opts: OllamaChatOptions): Promise<OllamaChatResult> {
  const url = `${opts.baseUrl}/v1/chat/completions`;
  const controller = new AbortController();
  const timer =
    opts.timeoutMs > 0 ? setTimeout(() => controller.abort(), opts.timeoutMs) : undefined;
  const started = performance.now();

  const failTimeout = (): never => {
    throw new Error(`Prompt timed out after ${opts.timeoutMs}ms (${url})`);
  };

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: authHeaders(opts.apiKey, { "Content-Type": "application/json" }),
      body: JSON.stringify(completionBody(opts, opts.stream)),
      signal: controller.signal,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") failTimeout();
    throw err;
  }

  if (!res.ok) {
    if (timer) clearTimeout(timer);
    const text = await res.text().catch(() => "");
    const detail = errorDetail(text);
    throw new Error(
      `OpenAI-compatible HTTP ${res.status} ${res.statusText}${detail ? `: ${detail}` : ""}`.trim(),
    );
  }

  let content = "";
  let thinking = "";
  let finish: string | undefined;
  let usage: Usage | undefined;
  let firstTokenAt: number | undefined;
  let lastTokenAt: number | undefined;
  const showThink = opts.settings.think === true;
  let thinkingHeader = false;

  const noteContent = (piece: string): void => {
    if (!piece) return;
    const now = performance.now();
    if (firstTokenAt == null) firstTokenAt = now;
    lastTokenAt = now;
    content += piece;
    if (opts.writeStdout && opts.stream) {
      if (thinkingHeader) {
        process.stderr.write("\n---\n");
        thinkingHeader = false;
      }
      process.stdout.write(piece);
    }
  };

  const noteThinking = (piece: string): void => {
    if (!piece) return;
    thinking += piece;
    if (opts.writeStdout && opts.stream && showThink) {
      if (!thinkingHeader) {
        process.stderr.write("[thinking]\n");
        thinkingHeader = true;
      }
      process.stderr.write(piece);
    }
  };

  const takeChoice = (choice: Choice | undefined, delta: boolean): void => {
    const message = delta ? choice?.delta : choice?.message;
    noteThinking(thinkingText(message));
    noteContent(message?.content ?? "");
    if (choice?.finish_reason) finish = choice.finish_reason;
  };

  const takeCompletion = (parsed: ChatCompletion, delta: boolean): void => {
    throwIfError(parsed);
    if (parsed.usage) usage = parsed.usage;
    takeChoice(parsed.choices?.[0], delta);
  };

  try {
    if (!opts.stream) {
      const raw = await res.text();
      let parsed: ChatCompletion;
      try {
        parsed = JSON.parse(raw) as ChatCompletion;
      } catch {
        throw new Error(
          `Non-JSON response from ${url} (is something else on this port?): ${raw.slice(0, 120)}`,
        );
      }
      takeCompletion(parsed, false);
      if (opts.writeStdout) {
        if (showThink && thinking) process.stderr.write(`${thinking}\n---\n`);
        const visible = content || thinking;
        if (visible) process.stdout.write(visible.endsWith("\n") ? visible : `${visible}\n`);
      }
    } else {
      if (!res.body) throw new Error("No response body from OpenAI-compatible server");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handleLine = (line: string): void => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") return;
        let parsed: ChatCompletion;
        try {
          parsed = JSON.parse(payload) as ChatCompletion;
        } catch {
          throw new Error(
            `Non-JSON stream from ${url} (is something else on this port?): ${payload.slice(0, 120)}`,
          );
        }
        takeCompletion(parsed, true);
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      if (buffer.trim()) handleLine(buffer);
      if (opts.writeStdout && !content && thinking) {
        if (showThink) process.stderr.write("\n---\n");
        process.stdout.write(`${thinking}\n`);
      } else if (opts.writeStdout && content.length > 0 && !content.endsWith("\n")) {
        process.stdout.write("\n");
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") failTimeout();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const ended = performance.now();
  const totalNs = Math.round((ended - started) * 1e6);
  const genStart = firstTokenAt ?? started;
  const genEnd = lastTokenAt && lastTokenAt > genStart ? lastTokenAt : ended;
  const evalNs = Math.round((genEnd - genStart) * 1e6);
  const chunk: ChatChunk = {
    model: opts.model,
    message: { role: "assistant", content, ...(thinking ? { thinking } : {}) },
    done: true,
    ...(finish ? { done_reason: finish } : {}),
    ...(usage?.completion_tokens != null ? { eval_count: usage.completion_tokens } : {}),
    ...(usage?.prompt_tokens != null ? { prompt_eval_count: usage.prompt_tokens } : {}),
    ...(evalNs > 0 ? { eval_duration: evalNs } : {}),
    total_duration: totalNs > 0 ? totalNs : undefined,
  };
  return { content: content || thinking, thinking, chunk };
}
