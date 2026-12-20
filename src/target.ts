import { configFromPartial, loadConfig, lookupAlias, type AppConfig } from "./config.ts";
import {
  discoverHosts,
  envInt,
  hostBackend,
  machineRef,
  matchesForQuery,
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
  const addresses = new Set([a.ip, ...(a.also ?? [])].map((address) => address.toLowerCase()));
  if (![b.ip, ...(b.also ?? [])].some((address) => addresses.has(address.toLowerCase()))) return false;
  const names = new Set([shortName(a), a.hostname, a.dnsName].filter(Boolean).map((name) => name.toLowerCase()));
  return [shortName(b), b.hostname, b.dnsName].some((name) => name && names.has(name.toLowerCase()));
}

type ModelProbe = { target: HostTarget; models: string[] } | { target: HostTarget; error: string };

async function probeModels(target: HostTarget, timeoutMs: number): Promise<ModelProbe> {
  try {
    return { target, models: await listModelIdsForHost(target, timeoutMs) };
  } catch (error) {
    return { target, error: error instanceof Error ? error.message : String(error) };
  }
}

function siblingsOf(hosts: HostTarget[], host: HostTarget): HostTarget[] {
  return hosts.filter((candidate) =>
    (candidate.ip !== host.ip || candidate.port !== host.port) && sameMachine(candidate, host),
  );
}

function machineAnchor(hosts: HostTarget[], query: string): HostTarget {
  const [first, ...rest] = matchesForQuery(hosts, query);
  if (first && !splitHostPort(query) && rest.every((host) => sameMachine(first, host))) {
    return [first, ...rest].find((host) => hostBackend(host) === "ollama") ?? first;
  }
  return resolveHost(hosts, query);
}

export async function resolveMachine(machine: string, config?: Partial<AppConfig>) {
  const app = config ? configFromPartial(config) : await loadConfig();
  const query = lookupAlias(app, machine.trim())?.machine ?? machine.trim();
  const hosts = await listTargets(app);
  const target = machineAnchor(hosts, query);
  // Discovery candidates can be offline or fail a protocol probe.
  return {
    name: shortName(target),
    ip: target.ip,
    servers: [target, ...siblingsOf(hosts, target)].map((server) => {
      const { apiKey: _apiKey, apiKeyEnv: _apiKeyEnv, ...safe } = server;
      return { ...safe, backend: hostBackend(server) };
    }),
  };
}

export class ModelResolutionError extends Error {
  constructor(
    public readonly code: "MODEL_NOT_SERVED" | "MODEL_CHECK_INCOMPLETE" | "MODEL_AMBIGUOUS",
    message: string,
    public readonly reachable: boolean,
  ) {
    super(message);
    this.name = "ModelResolutionError";
  }
}

async function selectModelTarget(
  hosts: HostTarget[],
  query: string,
  host: HostTarget,
  wanted: string[],
  strict: boolean,
): Promise<{ target: HostTarget; models: string[] }> {
  const timeoutMs = Math.min(Math.max(envInt("OLLAMA_TIMEOUT_MS", 2500), 1), 5000);
  const matches = (probe: ModelProbe): probe is Extract<ModelProbe, { models: string[] }> =>
    "models" in probe && wanted.every((model) => modelNameMatches(probe.models, model));
  const pinned = Boolean(splitHostPort(query));
  const candidates = pinned ? [host] : [host, ...siblingsOf(hosts, host)];
  const ollama = candidates.filter((candidate) => hostBackend(candidate) === "ollama");
  const preferred = ollama.includes(host) ? host : ollama.length === 1 ? ollama[0] : undefined;
  const first = preferred ? await probeModels(preferred, timeoutMs) : undefined;
  if (first && matches(first)) return first;
  const others = await Promise.all(candidates.filter((candidate) => candidate !== preferred)
    .map((candidate) => probeModels(candidate, timeoutMs)));
  const hits = others.filter(matches);
  if (hits.length === 1) return hits[0]!;
  const label = wanted.length === 1 ? `Model "${wanted[0]}"` : `Models ${wanted.join(", ")}`;
  if (hits.length > 1) {
    const list = hits.map(({ target }) => endpointLabel(target)).join(", ");
    throw new ModelResolutionError("MODEL_AMBIGUOUS",
      `${label} is served by more than one host: ${list}. Pass host:port to choose.`, true);
  }
  if (!strict) return { target: host, models: [] };
  const probes = first ? [first, ...others] : others;
  const complete = probes.every((probe) => "models" in probe);
  const tried = probes.map((probe) => `${endpointLabel(probe.target)}: ${
    "models" in probe ? probe.models.join(", ") || "no models advertised" : "could not check model list"
  }`).join("; ");
  throw new ModelResolutionError(
    complete ? "MODEL_NOT_SERVED" : "MODEL_CHECK_INCOMPLETE",
    `${label} ${complete ? "is not advertised" : "could not be confirmed"} on "${query}". Checked ${tried}.`,
    probes.some((probe) => "models" in probe),
  );
}

function endpointLabel(host: HostTarget): string {
  const ip = host.ip.includes(":") ? `[${host.ip}]` : host.ip;
  return `${ip}:${host.port} (${hostBackend(host)})`;
}

/** Require an advertised model and return the selected endpoint and its inventory. */
export async function resolveModelTarget(machine: string, config: Partial<AppConfig> | undefined, models: string[]) {
  const wanted = models.map((model) => model.trim()).filter(Boolean);
  if (!wanted.length) throw new Error("At least one model is required.");
  const app = config ? configFromPartial(config) : await loadConfig();
  const query = lookupAlias(app, machine.trim())?.machine ?? machine.trim();
  // Tailscale status can be stale. A successful model probe proves reachability.
  const { hosts } = await discoverHosts({ hosts: app.hosts, discovery: app.discovery, includeOffline: true });
  return selectModelTarget(hosts, query, machineAnchor(hosts, query), wanted, true);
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
  const wanted = (models ?? []).map((model) => model.trim()).filter(Boolean);
  const host = wanted.length && !splitHostPort(query)
    ? (await selectModelTarget(hosts, query, resolved, wanted, false)).target
    : resolved;
  if (!host.online && !host.isSelf && host.source === "tailscale") {
    throw new Error(`Machine "${shortName(host)}" appears offline.`);
  }
  return host;
}
