/**
 * List models currently loaded in VRAM on reachable Ollama hosts.
 *
 *   ollanet ps
 *   ollanet ps studio
 */

import { configFromPartial, expandMachineModel, loadConfig, type AppConfig } from "./config.ts";
import {
  discoverHosts,
  envInt,
  hostBackend,
  ollamaBaseUrl,
  shortName,
  type HostTarget,
} from "./hosts.ts";
import { assertOllamaOnly } from "./openai.ts";
import { ollamaPs, ollamaPsRequired, type PsModel } from "./ollama-chat.ts";
import { failUsage, isHelpFlag, printHelp, takeFlag } from "./argv.ts";
import { resolveTarget } from "./target.ts";
import { looksTuned } from "./tuned.ts";

function psTimeoutMs(): number {
  return envInt("OLLAMA_PS_TIMEOUT_MS", 10_000);
}

export function helpText(): string {
  return `Usage:
  ollanet ps [machine]
  ollanet ps --machine <name>

Examples:
  ollanet ps
  ollanet ps studio
  ollanet ps desk
  ollanet ps studio --json

scan lists models on disk. ps lists what is loaded and the CPU/GPU split
(same rule as ollama ps: size_vram / size). An alias name resolves to its machine.
Ollama-only: OpenAI-compatible servers do not report loaded models.

Options:
  --machine <name>   One host (default: every discovered host)
  --json             Emit result JSON on stdout`;
}

function usage(): never {
  failUsage(helpText());
}

function parseArgs(argv: string[]): { machine?: string; json: boolean } {
  const args = [...argv];
  let machineFlag: string | undefined;
  let json = false;
  const positional: string[] = [];

  while (args.length > 0) {
    const arg = args.shift()!;
    if (arg === "--") continue;
    if (isHelpFlag(arg)) printHelp(helpText());
    if (arg === "--json") {
      json = true;
      continue;
    }
    const machine = takeFlag(arg, "--machine", args, usage);
    if (machine !== undefined) {
      machineFlag = machine;
      continue;
    }
    if (arg.startsWith("-")) {
      console.error(`Unknown flag: ${arg}`);
      usage();
    }
    positional.push(arg);
  }

  if (positional.length > 1 || (machineFlag && positional.length > 0)) {
    console.error("Too many arguments.");
    usage();
  }
  return { machine: machineFlag ?? positional[0], json };
}

function formatBytes(bytes: number | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export interface LoadedModel {
  name: string;
  size?: number;
  size_vram?: number;
  cpu_percent?: number;
  gpu_percent?: number;
  /** Same wording as `ollama ps` PROCESSOR (e.g. "100% GPU", "83%/17% CPU/GPU"). */
  processor?: string;
  context_length?: number;
  digest?: string;
  tuned: boolean;
}

export interface LoadedHost {
  machine: string;
  endpoint: string;
  ok: boolean;
  error?: string;
  models: LoadedModel[];
}

export interface PsOptions {
  machine?: string;
  config?: Partial<AppConfig>;
  timeoutMs?: number;
}

export interface PsResult {
  hosts: LoadedHost[];
}

/** Match `ollama ps` PROCESSOR: CPU% from (size - size_vram) / size. */
export function processorSplit(
  size?: number,
  sizeVram?: number,
): { cpu_percent?: number; gpu_percent?: number; processor?: string } {
  const total = size ?? 0;
  const vram = sizeVram ?? 0;
  if (vram === 0 && total === 0) return {};
  if (vram === 0) return { cpu_percent: 100, gpu_percent: 0, processor: "100% CPU" };
  if (total > 0 && vram === total) {
    return { cpu_percent: 0, gpu_percent: 100, processor: "100% GPU" };
  }
  if (vram > total || total === 0) return { processor: "Unknown" };
  const cpu = Math.round(((total - vram) / total) * 100);
  const gpu = 100 - cpu;
  return { cpu_percent: cpu, gpu_percent: gpu, processor: `${cpu}%/${gpu}% CPU/GPU` };
}

function toLoaded(m: PsModel): LoadedModel {
  const name = (m.name ?? m.model ?? "").trim();
  const split = processorSplit(m.size, m.size_vram);
  return {
    name,
    size: m.size,
    size_vram: m.size_vram,
    ...split,
    context_length: m.context_length,
    digest: m.digest,
    tuned: looksTuned(name),
  };
}

async function psHost(host: HostTarget, timeoutMs: number, required: boolean): Promise<LoadedHost> {
  const endpoint = ollamaBaseUrl(host);
  try {
    const models = required
      ? await ollamaPsRequired(endpoint, timeoutMs)
      : await ollamaPs(endpoint, timeoutMs);
    return {
      machine: shortName(host),
      endpoint,
      ok: true,
      models: models.map(toLoaded).filter((m) => m.name),
    };
  } catch (err) {
    return {
      machine: shortName(host),
      endpoint,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      models: [],
    };
  }
}

export async function listLoaded(opts: PsOptions = {}): Promise<PsResult> {
  const timeoutMs = opts.timeoutMs ?? psTimeoutMs();
  if (opts.machine?.trim()) {
    const host = await resolveTarget(opts.machine, opts.config);
    assertOllamaOnly(host, "ps");
    const row = await psHost(host, timeoutMs, true);
    if (!row.ok) throw new Error(row.error ?? `ps failed on ${row.machine}`);
    return { hosts: [row] };
  }

  const app = opts.config ? configFromPartial(opts.config) : await loadConfig();
  const { hosts } = await discoverHosts({
    hosts: app.hosts,
    discovery: app.discovery,
  });
  const rows = await Promise.all(
    hosts
      .filter((h) => hostBackend(h) !== "openai")
      .filter((h) => h.online || h.isSelf || h.source !== "tailscale")
      .map((h) => psHost(h, timeoutMs, false)),
  );
  return { hosts: rows.filter((r) => r.ok) };
}

function printPs(result: PsResult): void {
  if (result.hosts.length === 0) {
    process.stdout.write("No hosts reported loaded models.\n");
    return;
  }
  for (const host of result.hosts) {
    process.stdout.write(`${host.machine}  ${host.endpoint}\n`);
    if (host.models.length === 0) {
      process.stdout.write("  (nothing loaded)\n");
    } else {
      for (const m of host.models) {
        const vram = formatBytes(m.size_vram);
        const ctx = m.context_length != null ? `ctx ${m.context_length}` : "";
        const tag = m.tuned ? " [tuned]" : "";
        const meta = [vram ? `VRAM ${vram}` : "", m.processor, ctx].filter(Boolean).join("  ");
        process.stdout.write(meta ? `  ${m.name}  ${meta}${tag}\n` : `  ${m.name}${tag}\n`);
      }
    }
    process.stdout.write("\n");
  }
}

export async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const config = await loadConfig();
  const machine = parsed.machine
    ? expandMachineModel(config, parsed.machine, undefined).machine
    : undefined;
  const result = await listLoaded({ machine, config });
  if (parsed.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  printPs(result);
}
