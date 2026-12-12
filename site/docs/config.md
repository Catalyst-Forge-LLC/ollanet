---
title: Configuration
---

Edit `~/.ollanet/config.json` (installed) or `config.json` (checkout) — or set `OLLANET_CONFIG`.

No config file is required: without one, ollanet probes localhost and Tailscale with built-in defaults. In a checkout, `config.json` is gitignored; copy `config.example.json` to start. Before 0.7.0 the checkout tracked `config.json`, so back yours up before pulling 0.7.0 and restore it afterwards.

```json
{
  "hosts": [
    "192.168.1.50",
    { "name": "studio", "host": "studio.tail1234.ts.net" }
  ],
  "defaultModels": {
    "studio": "gemma3:12b"
  },
  "aliases": {
    "desk": { "machine": "studio", "model": "gemma3:12b" }
  },
  "defaults": {
    "temperature": 0.7,
    "num_ctx": 8192
  },
  "discovery": {
    "localhost": true,
    "tailscale": true,
    "lan": false,
    "openaiPorts": [8000, 8080, 1234]
  }
}
```

## Aliases

Frequent machine + model pairs:

```bash
ollanet alias add desk studio gemma3:12b
ollanet alias list
ollanet prompt desk "hello"
ollanet alias rm desk
```

`aliases` in the JSON is the same store. An alias used as the first token expands both host and model (unless you pass an explicit model). Set `machine` to `macbook:8000` when the alias should hit an OpenAI-compatible server on that host.

## OpenAI-compatible hosts

```json
{
  "name": "mbp-omlx",
  "host": "macbook",
  "port": 8000,
  "backend": "openai",
  "apiKeyEnv": "OMLX_API_KEY"
}
```

`protocol` is an alias of `backend` (`"ollama"` or `"openai"`). `apiKey` is a literal bearer token; `apiKeyEnv` names an environment variable instead. `OLLANET_OPENAI_API_KEY` is the fallback for OpenAI-compatible hosts that set neither. With `backend: "openai"` and no port, the port is `8000`.

`discovery.openaiPorts: []` (or `false`) disables the automatic extra-port probes. `OLLANET_OPENAI_PORTS` overrides the config list (`1337,30000` or `off`).

## Environment

| Variable | Role |
|---|---|
| `OLLANET_CONFIG` | Config file path |
| `OLLANET_HOSTS` | Extra hosts |
| `OLLANET_OPENAI_PORTS` | Extra OpenAI-compatible ports (`8000,8080,1234` by default, or `off`) |
| `OLLANET_OPENAI_API_KEY` | Bearer token fallback for OpenAI-compatible hosts |
| `OLLANET_RESPONSES_DIR` | Chat transcripts |
| `OLLANET_LAST_SCAN` | Last-scan snapshot |
| `OLLANET_COMPARES_DIR` / `OLLANET_BENCHMARKS_DIR` | Compare / bench output |
| `OLLAMA_*_TIMEOUT_MS` | Per-operation timeouts |
| `OLLANET_QUIET` | `1` = same as `-q` on every command: results on stdout, stderr only for errors and warnings |
| `OLLANET_SERVE_FILE` | `ollanet serve` tokens and labels (default `~/.ollanet/serve.json`) |
| `OLLANET_TAILSCALE_BIN` | `tailscale` binary used by `serve --funnel` and `serve status` |
| `OLLANET_PROGRESS` | `1` forces `compare` / `bench` progress lines (`→ model (1/2)`) on, `0` off. Default: only when stderr is a terminal |

Per-machine defaults in config merge under generate settings for `prompt`, `compare`, and `bench`.
