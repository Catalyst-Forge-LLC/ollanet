import { execFile } from "node:child_process";
import net from "node:net";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Parse a required numeric env var; invalid values throw instead of becoming NaN. */
export function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid ${name}="${raw}" (expected a number)`);
  }
  return Math.trunc(n);
}

/** Default Ollama port. Read at call time so a bad env var cannot break `import`. */
export function ollamaPort(): number {
  return envInt("OLLAMA_PORT", 11434);
}

export type HostSource = "localhost" | "config" | "env" | "tailscale" | "lan" | "direct";

/** How ollanet talks to a host. Missing means Ollama (`/api/tags`, `/api/chat`). */
export type InferenceBackend = "ollama" | "openai";

export type HostConfigEntry =
  | string
  | {
      name?: string;
      host?: string;
      ip?: string;
      port?: number;
      /** `"ollama"` (default) or `"openai"` for oMLX, vLLM, llama-server, LM Studio, …. */
      backend?: InferenceBackend | string;
      /** Alias of `backend`. */
      protocol?: InferenceBackend | string;
      /** Bearer token for an OpenAI-compatible server. Not written into scan output. */
      apiKey?: string;
      /** Env var to read the Bearer token from when `apiKey` is omitted. */
      apiKeyEnv?: string;
    };

export interface DiscoveryConfig {
  /** Always include localhost / 127.0.0.1 (default true). */
  localhost?: boolean;
  /** Use Tailscale peers when the CLI is available (default true). */
  tailscale?: boolean;
  /** TCP-scan local LAN CIDRs for open Ollama ports (default false). */
  lan?: boolean;
  /** Explicit CIDRs for LAN scan (default: guessed /24s from local interfaces). */
  cidrs?: string[];
  /**
   * Extra ports to probe for OpenAI-compatible servers (`GET /v1/models`).
   * Default 8000 (oMLX, vLLM), 8080 (llama-server, mlx_lm.server, LocalAI),
   * 1234 (LM Studio). `[]` or `false` disables the extra probes.
   * `OLLANET_OPENAI_PORTS` overrides this (comma list, or `off`).
   */
  openaiPorts?: number[] | false;
}

export interface HostTarget {
  hostname: string;
  dnsName: string;
  ip: string;
  /**
   * Other IPs that reach this same instance. Used when loopback and Tailscale
   * Self (or a LAN NIC) are the same machine — we probe once and keep both
   * addresses for resolve / display.
   */
  also?: string[];
  online: boolean;
  os: string;
  isSelf: boolean;
  source: HostSource;
  port: number;
  /**
   * Wire protocol. Omitted or `"ollama"` keeps `/api/*`. `"openai"` uses
   * `/v1/models` and `/v1/chat/completions`.
   */
  backend?: InferenceBackend;
  /**
   * Auto-probed OpenAI-compatible port (not an explicit host). Scan hides
   * refused/timeout/non-LLM results for these so `:8000` dev servers stay quiet.
   */
  supplemental?: boolean;
  /** Bearer token for `backend: "openai"`. Never copied into scan JSON. */
  apiKey?: string;
  /** Env var name holding the Bearer token when `apiKey` is unset. */
  apiKeyEnv?: string;
}

interface TailscalePeer {
  HostName?: string;
  DNSName?: string;
  TailscaleIPs?: string[];
  Online?: boolean;
  OS?: string;
}

interface TailscaleStatus {
  Self?: TailscalePeer;
  Peer?: Record<string, TailscalePeer>;
  MagicDNSSuffix?: string;
  CurrentTailnet?: { Name?: string; MagicDNSSuffix?: string };
}

export interface DiscoveryResult {
  hosts: HostTarget[];
  sources: string[];
  networkLabel: string;
}

export interface DiscoverOptions {
  hosts?: HostConfigEntry[];
  discovery?: DiscoveryConfig;
  /** Include Tailscale peers marked offline. */
  includeOffline?: boolean;
  /** Probe local LAN CIDRs for open Ollama ports. Off unless true. */
  lanScan?: boolean;
}

function cleanDnsName(dnsName: string | undefined): string {
  if (!dnsName) return "";
  return dnsName.replace(/\.$/, "");
}

function pickIpv4(ips: string[] | undefined): string | undefined {
  return ips?.find((ip) => !ip.includes(":"));
}

export function shortName(host: HostTarget): string {
  if (host.dnsName) {
    return host.dnsName.split(".")[0] ?? host.hostname;
  }
  return host.hostname;
}

export function ollamaBaseUrl(host: HostTarget, port = host.port || ollamaPort()): string {
  const hostPart = host.ip.includes(":") ? `[${host.ip}]` : host.ip;
  return `http://${hostPart}:${port}`;
}

/** Ports probed for local OpenAI-compatible servers when none are configured. */
export const DEFAULT_OPENAI_PORTS = [8000, 8080, 1234];

const OPENAI_PORTS_OFF = new Set(["off", "none", "false", "disable", "disabled", "-"]);

export function hostBackend(host: Pick<HostTarget, "backend">): InferenceBackend {
  return host.backend === "openai" ? "openai" : "ollama";
}

/** Bearer token for an OpenAI-compatible host, if one is configured. */
export function resolveApiKey(host: HostTarget): string | undefined {
  const direct = host.apiKey?.trim();
  if (direct) return direct;
  const envName = host.apiKeyEnv?.trim();
  if (envName) {
    const fromEnv = process.env[envName]?.trim();
    if (fromEnv) return fromEnv;
  }
  if (hostBackend(host) === "openai") {
    const globalKey = process.env.OLLANET_OPENAI_API_KEY?.trim();
    if (globalKey) return globalKey;
  }
  return undefined;
}

/**
 * Stable machine token for chats and aliases.
 * Ollama stays a bare name (`studio`) so existing transcripts keep resolving.
 * OpenAI-compatible servers keep the port (`studio:8000`) so a machine that
 * also runs Ollama does not resume on the wrong backend.
 */
export function machineRef(host: HostTarget): string {
  const name = shortName(host);
  if (hostBackend(host) !== "openai") return name;
  const hostPart = name.includes(":") ? `[${name}]` : name;
  return `${hostPart}:${host.port}`;
}

function parsePortList(raw: string): number[] {
  const trimmed = raw.trim().toLowerCase();
  if (OPENAI_PORTS_OFF.has(trimmed)) return [];
  const ports: number[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const token = part.trim();
    if (!token) continue;
    if (!/^\d+$/.test(token)) {
      throw new Error(
        `Invalid OLLANET_OPENAI_PORTS entry "${part.trim()}" (expected a port, or "off")`,
      );
    }
    const n = Number(token);
    if (n > 0 && n <= 65535) ports.push(n);
  }
  return ports;
}

function coercePortList(configured: unknown): number[] | undefined {
  if (configured == null) return undefined;
  if (configured === false) return [];
  if (typeof configured === "string") return parsePortList(configured);
  if (!Array.isArray(configured)) return undefined;
  const ports: number[] = [];
  for (const item of configured) {
    const n = typeof item === "number" ? item : typeof item === "string" ? Number(item) : NaN;
    if (Number.isInteger(n) && n > 0 && n <= 65535) ports.push(n);
  }
  return ports;
}

/**
 * OpenAI-compatible ports to probe besides Ollama.
 * `OLLANET_OPENAI_PORTS` wins when set; then config; then 8000, 8080, 1234.
 * The Ollama port is never included. An empty list disables extra probes.
 */
export function resolveOpenAIPorts(configured?: unknown): number[] {
  const raw = process.env.OLLANET_OPENAI_PORTS;
  const fromEnv = raw != null && raw.trim() !== "" ? parsePortList(raw) : undefined;
  const list = fromEnv ?? coercePortList(configured) ?? DEFAULT_OPENAI_PORTS;
  const ollama = ollamaPort();
  return [...new Set(list.filter((port) => port !== ollama))];
}

function makeHost(partial: {
  hostname: string;
  ip: string;
  source: HostSource;
  dnsName?: string;
  also?: string[];
  online?: boolean;
  os?: string;
  isSelf?: boolean;
  port?: number;
  backend?: InferenceBackend;
  supplemental?: boolean;
  apiKey?: string;
  apiKeyEnv?: string;
}): HostTarget {
  const also = [...new Set((partial.also ?? []).filter((ip) => ip && ip !== partial.ip))];
  const backend = partial.backend ?? "ollama";
  return {
    hostname: partial.hostname,
    dnsName: partial.dnsName ?? "",
    ip: partial.ip,
    ...(also.length > 0 ? { also } : {}),
    online: partial.online ?? true,
    os: partial.os ?? "unknown",
    isSelf: partial.isSelf ?? false,
    source: partial.source,
    port: partial.port ?? ollamaPort(),
    ...(backend === "openai" ? { backend } : {}),
    ...(partial.supplemental ? { supplemental: true } : {}),
    ...(partial.apiKey ? { apiKey: partial.apiKey } : {}),
    ...(partial.apiKeyEnv ? { apiKeyEnv: partial.apiKeyEnv } : {}),
  };
}

function dedupeKey(host: HostTarget): string {
  return `${host.ip}:${host.port}`;
}

function mergeHosts(hosts: HostTarget[]): HostTarget[] {
  const byKey = new Map<string, HostTarget>();
  for (const host of hosts) {
    const key = dedupeKey(host);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, host);
      continue;
    }
    // Prefer named / richer metadata when merging duplicates.
    byKey.set(key, {
      ...existing,
      hostname:
        existing.hostname === existing.ip && host.hostname !== host.ip
          ? host.hostname
          : existing.hostname,
      dnsName: existing.dnsName || host.dnsName,
      online: existing.online || host.online,
      os: existing.os !== "unknown" ? existing.os : host.os,
        isSelf: existing.isSelf || host.isSelf,
      source: existing.source === "direct" ? host.source : existing.source,
      also: [...new Set([...(existing.also ?? []), ...(host.also ?? [])])].filter(
        (ip) => ip !== existing.ip && ip !== host.ip,
      ),
      ...mergedEndpoint(existing, host),
    });
  }

  return [...byKey.values()].sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return shortName(a).localeCompare(shortName(b));
  });
}

function isIpv4Literal(value: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(value);
}

function localIdentityIps(): Set<string> {
  const ips = new Set(["127.0.0.1", "::1"]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4") ips.add(entry.address);
    }
  }
  return ips;
}

function isThisDevice(host: HostTarget, localIps: Set<string>): boolean {
  return host.isSelf || localIps.has(host.ip);
}

function nameQuality(host: HostTarget): number {
  const n = host.hostname;
  if (!n || isIpv4Literal(n) || n.toLowerCase() === "localhost") return 0;
  if (host.source === "config" || host.source === "env") return 3;
  if (host.source === "tailscale") return 2;
  return 1;
}

function dnsQuality(dns: string): number {
  if (!dns || dns.toLowerCase() === "localhost" || isIpv4Literal(dns)) return 0;
  if (dns.includes(".")) return 2;
  return 1;
}

function pickFoldSource(group: HostTarget[], probeIsLoopback: boolean): HostSource {
  const sources = new Set(group.map((h) => h.source));
  if (sources.has("config")) return "config";
  if (sources.has("env")) return "env";
  if (sources.has("localhost") && probeIsLoopback) return "localhost";
  if (sources.has("tailscale")) return "tailscale";
  return group[0]!.source;
}

function mergeThisDevice(group: HostTarget[]): HostTarget {
  const ips = [...new Set(group.flatMap((h) => [h.ip, ...(h.also ?? [])]))];
  const loopback = ips.find((ip) => ip === "127.0.0.1" || ip === "::1");
  const ip = loopback ?? ips[0]!;
  const named = [...group].sort((a, b) => nameQuality(b) - nameQuality(a))[0]!;
  const dnsHost = [...group].sort((a, b) => dnsQuality(b.dnsName) - dnsQuality(a.dnsName))[0]!;
  return makeHost({
    hostname: named.hostname,
    dnsName: dnsQuality(dnsHost.dnsName) > 0 ? dnsHost.dnsName : named.dnsName,
    ip,
    also: ips.filter((addr) => addr !== ip),
    online: group.some((h) => h.online),
    os: group.find((h) => h.os !== "unknown")?.os ?? named.os,
    isSelf: true,
    source: pickFoldSource(group, Boolean(loopback)),
    port: group[0]!.port,
    backend: group.some((h) => hostBackend(h) === "openai") ? "openai" : "ollama",
    supplemental: group.every((h) => h.supplemental),
    apiKey: group.find((h) => h.apiKey)?.apiKey,
    apiKeyEnv: group.find((h) => h.apiKeyEnv)?.apiKeyEnv,
  });
}

/** Keep an explicit host's protocol and credentials when two records share ip:port. */
function mergedEndpoint(existing: HostTarget, host: HostTarget): Partial<HostTarget> {
  const primary = !existing.supplemental ? existing : !host.supplemental ? host : existing;
  const backend = hostBackend(primary) === "openai" ? "openai" : undefined;
  const apiKey = existing.apiKey || host.apiKey;
  const apiKeyEnv = existing.apiKeyEnv || host.apiKeyEnv;
  return {
    ...(backend ? { backend } : { backend: undefined }),
    ...(existing.supplemental && host.supplemental ? { supplemental: true } : { supplemental: undefined }),
    ...(apiKey ? { apiKey } : { apiKey: undefined }),
    ...(apiKeyEnv ? { apiKeyEnv } : { apiKeyEnv: undefined }),
  };
}

/**
 * Collapse loopback, Tailscale Self, and this machine's NIC IPs into one host
 * per port so scan does not list the same Ollama twice.
 */
export function foldLocalHosts(hosts: HostTarget[]): HostTarget[] {
  const localIps = localIdentityIps();
  const groups = new Map<number, HostTarget[]>();
  const rest: HostTarget[] = [];
  for (const host of hosts) {
    if (!isThisDevice(host, localIps)) {
      rest.push(host);
      continue;
    }
    const list = groups.get(host.port) ?? [];
    list.push(host);
    groups.set(host.port, list);
  }

  const folded: HostTarget[] = [];
  for (const group of groups.values()) {
    folded.push(group.length === 1 ? { ...group[0]!, isSelf: true } : mergeThisDevice(group));
  }

  return sortHosts([...folded, ...rest]);
}

function sortHosts(hosts: HostTarget[]): HostTarget[] {
  return [...hosts].sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    const byName = shortName(a).localeCompare(shortName(b));
    if (byName !== 0) return byName;
    return a.port - b.port;
  });
}

function localhostTargets(): HostTarget[] {
  const hostname = os.hostname() || "localhost";
  return [
    makeHost({
      hostname,
      dnsName: "localhost",
      ip: "127.0.0.1",
      source: "localhost",
      isSelf: true,
      online: true,
      os: process.platform,
    }),
  ];
}

function readBackend(entry: Exclude<HostConfigEntry, string>): InferenceBackend | undefined {
  const rawBackend = entry.backend;
  const rawProtocol = entry.protocol;
  const normalize = (raw: unknown, field: string): InferenceBackend | undefined => {
    if (raw == null || raw === "") return undefined;
    if (typeof raw !== "string") {
      throw new Error(`Invalid ${field} on host "${entry.name ?? entry.host ?? entry.ip ?? "?"}"`);
    }
    const value = raw.trim().toLowerCase();
    if (value === "ollama" || value === "openai") return value;
    throw new Error(
      `Unknown ${field} "${raw}" (expected "ollama" or "openai") on host "${entry.name ?? entry.host ?? entry.ip ?? "?"}"`,
    );
  };
  const backend = normalize(rawBackend, "backend");
  const protocol = normalize(rawProtocol, "protocol");
  if (backend && protocol && backend !== protocol) {
    throw new Error(
      `Host "${entry.name ?? entry.host ?? entry.ip ?? "?"}" sets backend=${backend} and protocol=${protocol}. Use one.`,
    );
  }
  return backend ?? protocol;
}

function parseHostEntry(entry: HostConfigEntry): HostTarget | null {
  if (typeof entry === "string") {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    return makeHost({
      hostname: trimmed,
      ip: trimmed,
      source: "config",
      online: true,
    });
  }
  const address = (entry.host ?? entry.ip ?? "").trim();
  if (!address) return null;
  const name = (entry.name ?? address).trim();
  const backend = readBackend(entry);
  const port =
    typeof entry.port === "number" && Number.isInteger(entry.port)
      ? entry.port
      : backend === "openai"
        ? 8000
        : ollamaPort();
  const apiKey = typeof entry.apiKey === "string" ? entry.apiKey.trim() : "";
  const apiKeyEnv = typeof entry.apiKeyEnv === "string" ? entry.apiKeyEnv.trim() : "";
  return makeHost({
    hostname: name,
    // An IPv4 literal is not a DNS name; treating it as one makes shortName()
    // return the first octet ("192") instead of the configured name.
    dnsName: !/^\d{1,3}(\.\d{1,3}){3}$/.test(address) && address.includes(".") ? address : "",
    ip: address,
    source: "config",
    online: true,
    port,
    backend,
    ...(apiKey ? { apiKey } : {}),
    ...(apiKeyEnv ? { apiKeyEnv } : {}),
  });
}

function envHostTargets(): HostTarget[] {
  const raw = process.env.OLLANET_HOSTS ?? "";
  return raw
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((address) =>
      makeHost({
        hostname: address,
        ip: address,
        source: "env",
        online: true,
      }),
    );
}

function peerToTarget(peer: TailscalePeer, isSelf: boolean): HostTarget | null {
  const ip = pickIpv4(peer.TailscaleIPs);
  if (!ip) return null;
  return makeHost({
    hostname: peer.HostName ?? ip,
    dnsName: cleanDnsName(peer.DNSName),
    ip,
    online: peer.Online ?? false,
    os: peer.OS ?? "unknown",
    isSelf,
    source: "tailscale",
  });
}

async function tryTailscaleTargets(includeOffline: boolean): Promise<{
  hosts: HostTarget[];
  label?: string;
}> {
  try {
    const { stdout } = await execFileAsync("tailscale", ["status", "--json"], {
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });
    const status = JSON.parse(stdout) as TailscaleStatus;
    const hosts: HostTarget[] = [];
    if (status.Self) {
      const self = peerToTarget(status.Self, true);
      if (self) hosts.push(self);
    }
    for (const peer of Object.values(status.Peer ?? {})) {
      const target = peerToTarget(peer, false);
      if (!target) continue;
      if (!includeOffline && !target.online && !target.isSelf) continue;
      hosts.push(target);
    }
    const label =
      status.CurrentTailnet?.Name ??
      status.MagicDNSSuffix ??
      status.CurrentTailnet?.MagicDNSSuffix;
    return { hosts, label };
  } catch {
    return { hosts: [] };
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function intToIpv4(value: number): string {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ].join(".");
}

function cidrToIps(cidr: string): string[] {
  const [base, bitsRaw] = cidr.split("/");
  if (!base || !bitsRaw) return [];
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 16 || bits > 30) return [];
  const baseInt = ipv4ToInt(base);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  const network = (baseInt & mask) >>> 0;
  const size = 2 ** (32 - bits);
  const ips: string[] = [];
  // Skip network + broadcast addresses.
  for (let i = 1; i < size - 1; i += 1) {
    ips.push(intToIpv4((network + i) >>> 0));
  }
  return ips;
}

function guessLocalCidrs(): string[] {
  const cidrs = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (String(entry.family) !== "IPv4") continue;
      if (entry.internal) continue;
      const ip = entry.address;
      if (!ip || ip.startsWith("127.")) continue;
      // Prefer a /24 around each interface address for scan speed.
      const parts = ip.split(".").map(Number);
      if (parts.length !== 4) continue;
      cidrs.add(`${parts[0]}.${parts[1]}.${parts[2]}.0/24`);
    }
  }
  return [...cidrs];
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]!);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => run()),
  );
  return results;
}

async function tcpOpen(ip: string, port: number, timeoutMs: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = net.connect({ host: ip, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function lanScanTargets(cidrs: string[], port: number): Promise<HostTarget[]> {
  const timeoutMs = envInt("OLLANET_LAN_TIMEOUT_MS", 200);
  const concurrency = Math.max(1, envInt("OLLANET_LAN_CONCURRENCY", 64));
  const ips = [...new Set(cidrs.flatMap((cidr) => cidrToIps(cidr)))];
  if (ips.length === 0) return [];

  const flags = await mapPool(ips, concurrency, async (ip) => ({
    ip,
    open: await tcpOpen(ip, port, timeoutMs),
  }));

  return flags
    .filter((f) => f.open)
    .map((f) =>
      makeHost({
        hostname: f.ip,
        ip: f.ip,
        source: "lan",
        online: true,
        port,
      }),
    );
}

/**
 * True for IPs, FQDNs, and host:port — not bare words.
 * Bare words must match a discovered host so typos get a helpful error.
 */
function looksLikeAddress(query: string): boolean {
  const q = query.trim();
  if (!q || /\s/.test(q)) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(q)) return true;
  if (/^\[[0-9a-f:]+\](:\d+)?$/i.test(q)) return true;
  if (/^[a-z0-9][a-z0-9._-]*:\d+$/i.test(q)) return true;
  if (q.includes(".") && /^[a-z0-9][a-z0-9.-]+$/i.test(q)) return true;
  return false;
}

function parseDirectAddress(query: string): HostTarget | null {
  const q = query.trim();
  if (!looksLikeAddress(q)) return null;

  let hostname = q;
  let ip = q;
  let port = ollamaPort();

  const ipv4WithPort = q.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/);
  if (ipv4WithPort) {
    ip = ipv4WithPort[1]!;
    hostname = ip;
    port = Number(ipv4WithPort[2]);
  } else {
    // host:port with or without dots. Requires a single colon + numeric port so
    // bare IPv6 (multiple colons) is left alone.
    const hostPort = q.match(/^([a-z0-9][a-z0-9._-]*):(\d+)$/i);
    if (hostPort) {
      hostname = hostPort[1]!;
      ip = hostname;
      port = Number(hostPort[2]);
    } else {
      const bracketed = q.match(/^\[([0-9a-f:]+)\]:(\d+)$/i);
      if (bracketed) {
        ip = bracketed[1]!;
        hostname = ip;
        port = Number(bracketed[2]);
      }
    }
  }

  const openai = resolveOpenAIPorts().includes(port) && port !== ollamaPort();
  return makeHost({
    hostname,
    ip,
    source: "direct",
    online: true,
    port,
    ...(openai ? { backend: "openai" } : {}),
  });
}

function preferProbeIdentity(candidate: HostTarget, current: HostTarget): boolean {
  const candidateOllama = hostBackend(candidate) === "ollama";
  const currentOllama = hostBackend(current) === "ollama";
  if (candidateOllama !== currentOllama) return candidateOllama;
  if (candidate.supplemental !== current.supplemental) return !candidate.supplemental;
  return nameQuality(candidate) > nameQuality(current);
}

/**
 * One extra probe set per IP. The name follows the Ollama host when this
 * machine runs both, so `studio:8000` is the same machine as `studio`.
 * An explicit host already on that port is left as-is.
 */
function expandOpenAIProbes(hosts: HostTarget[], ports: number[]): HostTarget[] {
  if (ports.length === 0) return hosts;
  const seen = new Set(hosts.map((host) => dedupeKey(host)));
  const byIp = new Map<string, HostTarget>();
  for (const host of hosts) {
    const current = byIp.get(host.ip);
    if (!current || preferProbeIdentity(host, current)) byIp.set(host.ip, host);
  }
  const extra: HostTarget[] = [];
  for (const host of byIp.values()) {
    for (const port of ports) {
      const key = `${host.ip}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      extra.push(
        makeHost({
          hostname: host.hostname,
          dnsName: host.dnsName,
          ip: host.ip,
          also: host.also,
          online: host.online,
          os: host.os,
          isSelf: host.isSelf,
          source: host.source,
          port,
          backend: "openai",
          supplemental: true,
        }),
      );
    }
  }
  return sortHosts(extra.length === 0 ? hosts : [...hosts, ...extra]);
}

/** Discover candidate Ollama hosts from localhost, config, env, Tailscale, and optional LAN scan. */
export async function discoverHosts(opts: DiscoverOptions = {}): Promise<DiscoveryResult> {
  const discovery = opts.discovery ?? {};
  const sources: string[] = [];
  const collected: HostTarget[] = [];
  const labels: string[] = [];

  if (discovery.localhost !== false) {
    collected.push(...localhostTargets());
    sources.push("localhost");
  }

  const fromConfig = (opts.hosts ?? [])
    .map(parseHostEntry)
    .filter((h): h is HostTarget => h != null);
  if (fromConfig.length > 0) {
    collected.push(...fromConfig);
    sources.push("config");
  }

  const fromEnv = envHostTargets();
  if (fromEnv.length > 0) {
    collected.push(...fromEnv);
    sources.push("env");
  }

  if (discovery.tailscale !== false) {
    const { hosts, label } = await tryTailscaleTargets(opts.includeOffline ?? false);
    if (hosts.length > 0) {
      collected.push(...hosts);
      sources.push("tailscale");
      if (label) labels.push(label);
    }
  }

  const lanEnabled = opts.lanScan ?? discovery.lan === true;
  if (lanEnabled) {
    const cidrs =
      discovery.cidrs && discovery.cidrs.length > 0 ? discovery.cidrs : guessLocalCidrs();
    const lanHosts = await lanScanTargets(cidrs, ollamaPort());
    if (lanHosts.length > 0) {
      collected.push(...lanHosts);
      sources.push("lan");
      labels.push(...cidrs);
    } else {
      sources.push("lan");
    }
  }

  const hosts = expandOpenAIProbes(
    foldLocalHosts(mergeHosts(collected)),
    resolveOpenAIPorts(discovery.openaiPorts),
  );
  const networkLabel =
    labels[0] ??
    (sources.includes("tailscale")
      ? "tailscale"
      : sources.includes("lan")
        ? "lan"
        : sources.join("+") || "local");

  return { hosts, sources, networkLabel };
}

/** `name:port`, IPv4:port, or `[ipv6]:port`. Bare names and bare IPv6 return null. */
export function splitHostPort(query: string): { host: string; port: number } | null {
  const q = query.trim();
  const ipv4 = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(q);
  if (ipv4) return { host: ipv4[1]!, port: Number(ipv4[2]) };
  const bracket = /^\[([^\]]+)\]:(\d+)$/.exec(q);
  if (bracket) return { host: bracket[1]!, port: Number(bracket[2]) };
  const named = /^([a-z0-9][a-z0-9._-]*):(\d+)$/i.exec(q);
  if (named) return { host: named[1]!, port: Number(named[2]) };
  return null;
}

function hostNameMatches(host: HostTarget, q: string): boolean {
  const names = [host.hostname, host.dnsName, shortName(host), host.ip, ...(host.also ?? [])].map(
    (n) => n.toLowerCase(),
  );
  if (host.isSelf || host.ip === "127.0.0.1" || (host.also ?? []).includes("127.0.0.1")) {
    names.push("localhost");
  }
  return names.includes(q) || names.some((n) => n.startsWith(`${q}.`));
}

export function matchesForQuery(targets: HostTarget[], query: string): HostTarget[] {
  const split = splitHostPort(query);
  if (split) {
    const name = split.host.toLowerCase().replace(/\.$/, "");
    return targets.filter((host) => host.port === split.port && hostNameMatches(host, name));
  }
  const q = query.trim().toLowerCase().replace(/\.$/, "");
  if (!q) return [];
  return targets.filter((host) => hostNameMatches(host, q));
}

/**
 * When one machine has both Ollama and an auto-probed OpenAI-compatible port,
 * a bare name stays on the explicit / Ollama host. `host:port` selects the other.
 */
function preferHost(matches: HostTarget[]): HostTarget | undefined {
  if (matches.length === 0) return undefined;
  if (matches.length === 1) return matches[0];
  const primary = matches.filter((host) => !host.supplemental);
  const pool = primary.length > 0 ? primary : matches;
  if (pool.length === 1) return pool[0];
  const ollama = pool.filter((host) => hostBackend(host) === "ollama");
  if (ollama.length === 1) return ollama[0];
  return undefined;
}

function ambiguousMessage(query: string, matches: HostTarget[]): string {
  const list = matches
    .map((h) => `${shortName(h)} (${h.ip}:${h.port}, ${hostBackend(h)})`)
    .join(", ");
  return (
    `Ambiguous machine "${query}". Matches: ${list}\n` +
    `Tip: add the port, for example ${shortName(matches[0]!)}:${matches[0]!.port}.`
  );
}

/**
 * Match a query against already-discovered hosts only (no direct-address fallback).
 * Used when peeling an optional leading hostname before a prompt.
 */
export function findDiscoveredHost(
  targets: HostTarget[],
  query: string,
): HostTarget | undefined {
  const q = query.trim();
  if (!q) return undefined;
  const matches = matchesForQuery(targets, q);
  if (matches.length === 1) return matches[0];
  return preferHost(matches);
}

/** Resolve a machine name against discovered hosts, or treat it as a direct address. */
export function resolveHost(targets: HostTarget[], query: string): HostTarget {
  const q = query.trim().toLowerCase().replace(/\.$/, "");
  if (!q) {
    throw new Error("Machine name is empty.");
  }

  const matches = matchesForQuery(targets, query);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    // A bare name prefers the Ollama / explicit host so :8000 beside :11434
    // does not make `localhost` ambiguous. A host:port query does not.
    if (!splitHostPort(query)) {
      const picked = preferHost(matches);
      if (picked) return picked;
    }
    throw new Error(ambiguousMessage(query, matches));
  }

  const direct = parseDirectAddress(query);
  if (direct) return direct;

  const available = [...new Set(targets.map((h) => shortName(h)))].join(", ") || "(none)";
  throw new Error(
    `Unknown machine "${query}". Known hosts: ${available}\n` +
      `Tip: pass an IP/hostname directly, add it under config.hosts, or set OLLANET_HOSTS.`,
  );
}
