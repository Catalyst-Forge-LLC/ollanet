import { configFromPartial, loadConfig, type AppConfig } from "./config.ts";
import {
  discoverHosts,
  envInt,
  hostBackend,
  machineRef,
  resolveHost,
  shortName,
  splitHostPort,
  type HostTarget,
} from "./hosts.ts";
import { listModelIdsForHost } from "./ollama-chat.ts";
import { modelNameMatches } from "./openai.ts";

/** Discover hosts the same way every command does (config + Tailscale + …). */
export async function listTargets(config?: Partial<AppConfig>): Promise<HostTarget[]> {
  const app = config ? configFromPartial(config) : await loadConfig();
  const { hosts } = await discoverHosts({
    hosts: app.hosts,
    discovery: app.discovery,
  });
  return hosts;
}

function sameMachine(a: HostTarget, b: HostTarget): boolean {
  const names = new Set(
    [shortName(a), a.hostname, a.dnsName, a.ip, ...(a.also ?? [])]
      .map((name) => name.toLowerCase())
      .filter(Boolean),
  );
  return [shortName(b), b.hostname, b.dnsName, b.ip, ...(b.also ?? [])]
    .map((name) => name.toLowerCase())
    .some((name) => name && names.has(name));
}

async function hostHasModels(host: HostTarget, models: string[], timeoutMs: number): Promise<boolean> {
  try {
    const names = await listModelIdsForHost(host, timeoutMs);
    return models.every((model) => modelNameMatches(names, model));
  } catch {
    return false;
  }
}

/**
 * When `models` are given and the query has no port, prefer the server on this
 * machine that actually serves them (Ollama on :11434 or oMLX on :8000).
 * A bare name still stays on Ollama when that host has the models.
 */
async function preferHostForModels(
  hosts: HostTarget[],
  query: string,
  host: HostTarget,
  models: string[],
): Promise<HostTarget> {
  const wanted = models.map((model) => model.trim()).filter(Boolean);
  if (wanted.length === 0 || splitHostPort(query)) return host;
  const timeoutMs = Math.min(Math.max(envInt("OLLAMA_TIMEOUT_MS", 2500), 1), 5000);
  if (await hostHasModels(host, wanted, timeoutMs)) return host;
  const siblings = hosts.filter(
    (candidate) =>
      (candidate.ip !== host.ip || candidate.port !== host.port) && sameMachine(candidate, host),
  );
  const hits: HostTarget[] = [];
  await Promise.all(
    siblings.map(async (candidate) => {
      if (await hostHasModels(candidate, wanted, timeoutMs)) hits.push(candidate);
    }),
  );
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) {
    const list = hits.map((candidate) => `${machineRef(candidate)} (${hostBackend(candidate)})`).join(", ");
    const label = wanted.length === 1 ? `Model "${wanted[0]}"` : `Models ${wanted.join(", ")}`;
    throw new Error(`${label} is served by more than one host: ${list}. Pass host:port to choose.`);
  }
  return host;
}

/** Resolve a machine name the same way pull / prompt / bench do. */
export async function resolveTarget(
  machine: string,
  config?: Partial<AppConfig>,
  models?: string[],
): Promise<HostTarget> {
  const query = machine.trim();
  if (!query) throw new Error("Machine is required.");
  const hosts = await listTargets(config);
  const resolved = resolveHost(hosts, query);
  const host = await preferHostForModels(hosts, query, resolved, models ?? []);
  if (!host.online && !host.isSelf && host.source === "tailscale") {
    throw new Error(`Machine "${shortName(host)}" appears offline.`);
  }
  return host;
}
