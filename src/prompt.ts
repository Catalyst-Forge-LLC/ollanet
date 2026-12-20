/**
 * Run a prompt / continue a chat against an Ollama server on the network.
 *
 * New chat (saved by default):
 *   ollanet prompt localhost "What is Tailscale?"
 *   ollanet prompt 192.168.1.50 "Hello"
 *
 * Continue:
 *   ollanet prompt --chat a1b2c3d4e5f6 "Tell me more"
 *
 * List chats:
 *   ollanet chats
 */

import { stdin as stdinStream } from "node:process";
import {
  appendMessage,
  cleanTopic,
  createChat,
  loadChat,
  saveChat,
  toApiMessages,
  topicFromPrompt,
  type ChatTranscript,
} from "./chat-store.ts";
import {
  configPath,
  defaultModelForHost,
  loadConfig,
  lookupAlias,
  machineSettingsForHost,
  mergeSettings,
  parseFormat,
  settingsFromEnv,
  settingsSummary,
  configFromPartial,
  type AppConfig,
  type GenerateSettings,
} from "./config.ts";
import {
  envInt,
  findDiscoveredHost,
  hostBackend,
  machineRef,
  ollamaBaseUrl,
  resolveApiKey,
  resolveHost,
  shortName,
  type HostTarget,
} from "./hosts.ts";
import { listModelIdsForHost, ollamaChat, type OllamaChatOptions } from "./ollama-chat.ts";
import { modelNameMatches } from "./openai.ts";
import { assemblePrompt, readPromptFile } from "./prompt-input.ts";
import {
  consumeSettingsFlag,
  failUsage,
  isHelpFlag,
  isQuiet,
  printHelp,
  takeFlag,
  takeValue,
} from "./argv.ts";
import { listTargets, resolveTarget } from "./target.ts";

/** Prompt/chat HTTP timeout (ms). 0 = no timeout. Separate from scan's OLLAMA_TIMEOUT_MS. */
function promptTimeoutMs(): number {
  return envInt("OLLAMA_PROMPT_TIMEOUT_MS", 600_000);
}

export function helpText(): string {
  return `Usage:
  ollanet prompt <machine> [model] <prompt...>
  ollanet prompt --chat <hash> <prompt...>
  ollanet prompt <machine> --chat <hash> <prompt...>
  <command> | ollanet prompt <machine> [model] --stdin

Examples:
  ollanet prompt localhost "Explain MagicDNS"
  ollanet prompt desk "hello"              # alias → machine + model
  ollanet prompt --chat a1b2c3d4e5f6 "Give an example"
  ollanet prompt localhost --temperature 0.2 --num-predict 64 "2+2?"
  ollanet prompt localhost --file ./notes.md
  ollanet chats
  ollanet alias add desk studio gemma3:12b

Each reply is saved under responses/<hash>.json and the hash is printed so you
can continue later with --chat. Use --no-save to skip persistence.

The first token may be an alias from config (\`ollanet alias\`) instead of a
machine name — that fills both host and model unless you pass --model / a
positional model.

OpenAI-compatible servers (oMLX, vLLM, llama-server, LM Studio) use the same
command. Target one with host:port (\`macbook:8000\`) or a model that exists
only on that server. Bearer auth comes from the host's apiKey / apiKeyEnv or
OLLANET_OPENAI_API_KEY.

Config: ${configPath()}
Precedence: CLI > env > machineDefaults > defaults

Options:
  --chat <hash>          Continue a saved chat
  --machine <name>       Machine (new chat positional, or override when using --chat)
  --no-save              Do not write/update a responses/*.json transcript
  --model <name>         Model (overrides config / chat default)
  --system <text>        System prompt (new chats only unless chat has none)
  --temperature <n>      Sampling temperature
  --num-predict <n>      Max tokens to generate
  --num-ctx <n>          Context window size
  --keep-alive <value>   Keep model loaded (e.g. 5m, 0, -1)
  --format <json|schema> Force JSON mode or a JSON schema string
  --think                Enable model thinking (qwen3 etc.); streams to stderr
  --no-think             Disable thinking (default) so tokens go to the reply
  --file <path>          Prompt from a .txt or .md file (joins argv / stdin)
  --stdin, -             Wait for stdin to close and use it (no 100ms cutoff;
                         for slow producers). Without it, piped stdin is used
                         only if data arrives within 100ms.
  --no-stream            Wait for the full response
  --json                 Emit final response JSON (implies --no-stream)
  -q, --quiet            Reply only; no host line, chat id, or stats on stderr`;
}

function usage(): never {
  failUsage(helpText());
}

/**
 * Heuristic for an optional positional model token.
 * Rejects whitespace (so quoted prompts with ":" stay prompts) and URL schemes.
 * Confirmed against the host's /api/tags before peeling.
 */
function looksLikeModel(value: string): boolean {
  const v = value.trim();
  if (!v || /\s/.test(v)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return false;
  return /^[a-z0-9][a-z0-9._-]*([/:@][a-z0-9._-]+)+$/i.test(v);
}

async function listModelNames(host: HostTarget): Promise<string[] | null> {
  try {
    return await listModelIdsForHost(host, Math.min(promptTimeoutMs() || 2500, 5000));
  } catch {
    return null;
  }
}

function chatRequest(
  host: HostTarget,
  opts: Omit<OllamaChatOptions, "baseUrl" | "backend" | "apiKey">,
): OllamaChatOptions {
  return {
    ...opts,
    baseUrl: ollamaBaseUrl(host),
    backend: hostBackend(host),
    apiKey: resolveApiKey(host),
  };
}

/**
 * Peel a leading model token when it exists on this host, or on another
 * server on the same machine (Ollama beside oMLX). `refine` returns that
 * other host when the candidate is only served there.
 */
async function maybePeelModel(
  host: HostTarget,
  promptParts: string[],
  fromStdin: string,
  refine?: (model: string) => Promise<HostTarget | undefined>,
): Promise<{ model?: string; promptParts: string[] }> {
  if (promptParts.length === 0) return { promptParts };
  const candidate = promptParts[0]!;
  if (!looksLikeModel(candidate)) return { promptParts };

  const peeled = { model: candidate, promptParts: promptParts.slice(1) };
  const names = await listModelNames(host);
  if (names) {
    if (modelNameMatches(names, candidate)) return peeled;
    const better = refine ? await refine(candidate) : undefined;
    if (better && (better.ip !== host.ip || better.port !== host.port)) return peeled;
    return { promptParts };
  }

  const better = refine ? await refine(candidate) : undefined;
  if (better && (better.ip !== host.ip || better.port !== host.port)) return peeled;
  // Tags unavailable: only peel when something remains for the prompt body.
  if (promptParts.length > 1 || fromStdin) return peeled;
  return { promptParts };
}

function parseArgs(argv: string[]): {
  machine?: string;
  model?: string;
  promptParts: string[];
  file?: string;
  stream: boolean;
  json: boolean;
  save: boolean;
  stdin: boolean;
  chatId?: string;
  settings: GenerateSettings;
} {
  const args = [...argv];
  let machineFlag: string | undefined;
  let modelFlag: string | undefined;
  let chatId: string | undefined;
  let file: string | undefined;
  let stream = true;
  let json = false;
  let save = true;
  let stdin = false;
  const settings: GenerateSettings = {};
  const positional: string[] = [];

  while (args.length > 0) {
    const arg = args.shift()!;
    if (arg === "--") continue;
    if (isHelpFlag(arg)) printHelp(helpText());
    if (arg === "--stdin" || arg === "-") {
      stdin = true;
      continue;
    }
    if (arg === "--no-stream") {
      stream = false;
      continue;
    }
    if (arg === "--json") {
      json = true;
      stream = false;
      continue;
    }
    if (arg === "--no-save") {
      save = false;
      continue;
    }
    if (
      consumeSettingsFlag(arg, args, settings, usage, {
        temperature: true,
        numPredict: true,
        system: true,
      })
    ) {
      continue;
    }

    const chat = takeFlag(arg, "--chat", args, usage);
    if (chat !== undefined) {
      chatId = chat;
      continue;
    }
    const machine = takeFlag(arg, "--machine", args, usage);
    if (machine !== undefined) {
      machineFlag = machine;
      continue;
    }
    const model = takeFlag(arg, "--model", args, usage);
    if (model !== undefined) {
      modelFlag = model;
      continue;
    }
    if (arg === "-f" || arg === "--file" || arg.startsWith("--file=")) {
      file = arg === "-f" ? takeValue(args, "--file", usage) : takeFlag(arg, "--file", args, usage);
      continue;
    }
    if (arg === "--format" || arg.startsWith("--format=")) {
      const raw = takeFlag(arg, "--format", args, usage) ?? "";
      const format = parseFormat(raw);
      if (format !== undefined) settings.format = format;
      continue;
    }

    if (arg.startsWith("-")) {
      console.error(`Unknown flag: ${arg}`);
      usage();
    }
    positional.push(arg);
  }

  let machine = machineFlag;
  const model = modelFlag;
  let promptParts = positional;

  if (!chatId) {
    // New chat: <machine> [model] <prompt...> — model is peeled later against /api/tags.
    if (!machine) {
      if (positional.length < 1) usage();
      machine = positional[0];
      promptParts = positional.slice(1);
    }
  }
  // Continue (--chat): all positionals are the prompt. Optional machine override
  // via --machine, or a leading discovered-host name peeled in main().

  return { machine, model, promptParts, file, stream, json, save, stdin, chatId, settings };
}

export async function readStdinIfPiped(): Promise<string> {
  if (stdinStream.isTTY) return "";

  // Under npm/pnpm/CI, stdin is often a pipe that never gets EOF. Only drain it
  // when data arrives promptly; otherwise treat as "no stdin prompt".
  const hasData = await new Promise<boolean>((resolve) => {
    if (stdinStream.readableLength > 0 || stdinStream.readableEnded) {
      resolve(true);
      return;
    }
    let settled = false;
    const done = (value: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdinStream.off("readable", onReadable);
      stdinStream.off("end", onEnd);
      resolve(value);
    };
    const onReadable = (): void => done(true);
    const onEnd = (): void => done(true);
    stdinStream.once("readable", onReadable);
    stdinStream.once("end", onEnd);
    const timer = setTimeout(() => done(stdinStream.readableLength > 0), 100);
  });
  if (!hasData) {
    // The readable listener started a read on the pipe; stop it so the open
    // handle doesn't keep the process alive after we're done.
    stdinStream.pause();
    stdinStream.destroy();
    return "";
  }

  return readStdinToEnd();
}

/**
 * `--stdin` / `-`: read stdin to EOF with no time limit, so slow producers
 * (`slow-cmd | ollanet prompt host --stdin`) work. Waits for the writer to
 * close the pipe (Ctrl+D / Ctrl+Z on a terminal).
 */
export async function readStdinToEnd(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdinStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

/** Read the prompt from stdin: to EOF with --stdin, else the 100ms heuristic. */
export async function readPromptStdin(explicit: boolean): Promise<string> {
  if (!explicit) return readStdinIfPiped();
  const text = await readStdinToEnd();
  if (!text) throw new Error("--stdin was given but stdin was empty.");
  return text;
}

async function generateTopic(opts: {
  baseUrl: string;
  backend?: OllamaChatOptions["backend"];
  apiKey?: string;
  model: string;
  prompt: string;
  settings: GenerateSettings;
}): Promise<string> {
  const fallback = topicFromPrompt(opts.prompt);
  try {
    const { content } = await ollamaChat({
      baseUrl: opts.baseUrl,
      backend: opts.backend,
      apiKey: opts.apiKey,
      model: opts.model,
      stream: false,
      writeStdout: false,
      timeoutMs: promptTimeoutMs(),
      settings: mergeSettings(opts.settings, {
        temperature: 0.2,
        num_predict: 24,
        think: false,
        // Inherit caller's keep_alive — do not force-unload the model after topic gen.
      }),
      messages: [
        {
          role: "user",
          content:
            "Write a concise 3-8 word topic title for the following user message. " +
            "Reply with only the title, no quotes or punctuation wrapping.\n\n" +
            opts.prompt,
        },
      ],
    });
    return cleanTopic(content, fallback);
  } catch {
    return fallback;
  }
}

function formatDuration(ns: number | undefined): string {
  if (ns == null) return "";
  const ms = ns / 1e6;
  if (ms < 1000) return `${ms.toFixed(0)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export interface PromptRunOptions {
  machine?: string;
  /** Use a previously resolved endpoint, including its backend and credentials. */
  target?: HostTarget;
  model?: string;
  prompt: string;
  chatId?: string;
  /** Persist transcript. Default true; pass false for one-shot app calls. */
  save?: boolean;
  settings?: GenerateSettings;
  /** When false, never write the reply to stdout (MCP / programmatic). Default true for CLI. */
  writeStdout?: boolean;
  stream?: boolean;
  quiet?: boolean;
  /** In-memory config; skips the config file when set. */
  config?: Partial<AppConfig>;
}

export interface PromptRunResult {
  chat_id: string | null;
  topic: string;
  content: string;
  thinking: string | null;
  machine: string;
  model: string;
  ollama: Record<string, unknown>;
}

/** Programmatic prompt used by CLI `--json` and the MCP server. */
export async function runPrompt(opts: PromptRunOptions): Promise<PromptRunResult> {
  const save = opts.save !== false;
  const stream = opts.stream ?? (opts.writeStdout !== false);
  const quiet = opts.quiet === true || opts.writeStdout === false;
  const writeStdout = opts.writeStdout !== false;
  let promptParts = opts.prompt ? [opts.prompt] : [];

  const config = opts.config ? configFromPartial(opts.config) : await loadConfig();

  let chat: ChatTranscript | undefined;
  let isNewChat = false;
  let machineQuery = opts.machine ?? (opts.target && machineRef(opts.target));

  if (opts.chatId) {
    chat = await loadChat(opts.chatId);
  }

  machineQuery = machineQuery ?? chat?.machine;
  if (!machineQuery) {
    throw new Error("Machine is required for a new chat (or pass chatId).");
  }

  const alias = lookupAlias(config, machineQuery);
  if (alias) machineQuery = alias.machine;

  const specifiedModel = opts.model ?? alias?.model ?? chat?.model;
  let host: HostTarget = opts.target ?? await resolveTarget(
    machineQuery,
    config,
    specifiedModel ? [specifiedModel] : undefined,
  );

  let peeledModel: string | undefined;
  if (!opts.target && !opts.chatId && !opts.model) {
    const peeled = await maybePeelModel(host, promptParts, "", async (model) => {
      try {
        return await resolveTarget(machineQuery, config, [model]);
      } catch {
        return undefined;
      }
    });
    peeledModel = peeled.model;
    promptParts = peeled.promptParts;
    if (peeled.model) {
      host = await resolveTarget(machineQuery, config, [peeled.model]);
    }
  }

  const promptText = promptParts.join(" ").trim();
  if (!promptText) {
    throw new Error("No prompt provided.");
  }

  const defaultModel = defaultModelForHost(config, host);
  const model = opts.model ?? peeledModel ?? alias?.model ?? chat?.model ?? defaultModel;
  if (!model) {
    throw new Error(
      `No model specified for "${shortName(host)}" and no default in ${configPath()}.\n` +
        `Pass a model or add it under defaultModels.`,
    );
  }
  if (!opts.target && !specifiedModel && !peeledModel) {
    host = await resolveTarget(machineQuery, config, [model]);
  }

  const settings = mergeSettings(
    { think: false },
    config.defaults,
    machineSettingsForHost(config, host),
    settingsFromEnv(),
    chat?.system ? { system: chat.system } : undefined,
    opts.settings,
  );

  if (!chat && save) {
    chat = createChat({
      machine: machineRef(host),
      model,
      system: settings.system,
      topic: topicFromPrompt(promptText),
    });
    isNewChat = true;
  } else if (!chat) {
    chat = createChat({
      machine: machineRef(host),
      model,
      system: settings.system,
    });
    isNewChat = true;
  } else {
    if (opts.settings?.system && !chat.system) {
      chat.system = opts.settings.system;
    }
    chat.model = model;
    chat.machine = machineRef(host);
  }

  appendMessage(chat, { role: "user", content: promptText });

  const baseUrl = ollamaBaseUrl(host);
  const backend = hostBackend(host);
  const apiKey = resolveApiKey(host);
  if (!quiet) {
    const src = opts.model ? "explicit" : chat && !isNewChat ? "chat" : "default";
    const extras = settingsSummary(settings);
    const chatTag = opts.chatId ? `  chat=${chat.id}` : "";
    const backendTag = backend === "openai" ? "  backend=openai" : "";
    console.error(
      `→ ${machineRef(host)} (${host.ip})${backendTag}  model=${model}  [${src}]${chatTag}${extras ? `  ${extras}` : ""}`,
    );
  }

  const { content, thinking, chunk } = await ollamaChat(
    chatRequest(host, {
      model,
      messages: toApiMessages(chat),
      stream,
      writeStdout,
      timeoutMs: promptTimeoutMs(),
      settings,
    }),
  );

  appendMessage(chat, {
    role: "assistant",
    content,
    ...(thinking ? { thinking } : {}),
    machine: machineRef(host),
    model,
    stats: {
      eval_count: chunk.eval_count,
      eval_duration: chunk.eval_duration,
      total_duration: chunk.total_duration,
      prompt_eval_count: chunk.prompt_eval_count,
    },
  });

  if (isNewChat && save) {
    chat.topic = await generateTopic({
      baseUrl,
      backend,
      apiKey,
      model,
      prompt: promptText,
      settings,
    });
  }

  if (save) {
    const file = await saveChat(chat);
    if (!quiet) {
      console.error(`chat ${chat.id}  topic: ${chat.topic}`);
      console.error(`saved ${file}`);
      console.error(`continue: ollanet prompt --chat ${chat.id} "your follow-up"`);
    }
  }

  return {
    chat_id: save ? chat.id : null,
    topic: chat.topic,
    content,
    thinking: thinking || null,
    machine: machineRef(host),
    model,
    ollama: chunk as Record<string, unknown>,
  };
}

export async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const { stream, json, save } = parsed;
  let promptParts = parsed.promptParts;

  let fromStdin: string;
  try {
    fromStdin = await readPromptStdin(parsed.stdin);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
    return;
  }

  let fromFile = "";
  if (parsed.file) {
    try {
      fromFile = await readPromptFile(parsed.file);
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
      return;
    }
  }

  const config = await loadConfig();
  const targets = await listTargets(config);

  let machineQuery = parsed.machine;
  const alias = machineQuery ? lookupAlias(config, machineQuery) : undefined;
  if (alias) machineQuery = alias.machine;

  if (parsed.chatId) {
    // Allow `ollanet prompt <host> --chat HASH "follow-up"` only when the
    // leading token matches an already-discovered host (not direct-address fallback).
    if (!machineQuery && promptParts.length >= 2) {
      const hit = findDiscoveredHost(targets, promptParts[0]!);
      if (hit) {
        machineQuery = promptParts[0];
        promptParts = promptParts.slice(1);
      }
    }
  }

  let peeledModel: string | undefined;
  if (!parsed.chatId && !parsed.model) {
    if (!machineQuery) {
      console.error("Machine is required for a new chat (or use --chat <hash>).");
      usage();
    }
    const host = resolveHost(targets, machineQuery);
    const peeled = await maybePeelModel(
      host,
      promptParts,
      fromStdin || fromFile,
      async (model) => {
        try {
          return await resolveTarget(machineQuery, config, [model]);
        } catch {
          return undefined;
        }
      },
    );
    peeledModel = peeled.model;
    promptParts = peeled.promptParts;
  }

  const promptText = assemblePrompt({
    argv: promptParts.join(" "),
    file: fromFile,
    stdin: fromStdin,
  });
  if (!promptText) {
    console.error("No prompt provided (pass args, --file, and/or pipe stdin).");
    usage();
  }

  try {
    const result = await runPrompt({
      // Pass the original alias name when present so runPrompt can apply alias.model
      // after peel; otherwise pass the resolved machine.
      machine: alias ? parsed.machine : machineQuery,
      model: parsed.model ?? peeledModel,
      prompt: promptText,
      chatId: parsed.chatId,
      save,
      settings: parsed.settings,
      writeStdout: !json,
      stream: json ? false : stream,
      quiet: json || isQuiet(),
      config,
    });

    if (json) {
      console.log(
        JSON.stringify(
          {
            chat_id: result.chat_id,
            topic: result.topic,
            content: result.content,
            thinking: result.thinking,
            ollama: result.ollama,
          },
          null,
          2,
        ),
      );
      return;
    }

    const chunk = result.ollama;
    const stats = [
      chunk.eval_count != null ? `${chunk.eval_count} tokens` : "",
      chunk.eval_duration
        ? `${((Number(chunk.eval_count) || 0) / (Number(chunk.eval_duration) / 1e9)).toFixed(1)} tok/s`
        : "",
      chunk.total_duration ? formatDuration(Number(chunk.total_duration)) : "",
    ].filter(Boolean);
    if (stats.length > 0 && !isQuiet()) {
      console.error(`(${stats.join(" · ")})`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith("Machine is required") || message.startsWith("No prompt")) {
      console.error(message);
      usage();
    }
    throw err;
  }
}
