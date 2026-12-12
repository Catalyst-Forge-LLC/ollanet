---
title: Scan
---

`ollanet scan` probes Ollama hosts you can contact and lists models. It also probes OpenAI-compatible servers (oMLX, vLLM, `llama-server`, `mlx_lm.server`, LocalAI, LM Studio) on the extra ports below. A response means the port answered. It does not mean the host is trusted. `--lan` is an opt-in TCP sweep of the Ollama port.

```bash
ollanet scan
ollanet scan --json
ollanet scan --all          # also list offline Tailscale peers (not probed)
ollanet scan --lan          # scan local LAN CIDRs
ollanet scan --last         # print last saved scan (no network)
```

## Discovery sources

| Source | When |
|---|---|
| localhost | Always (unless disabled) |
| `config.hosts` | Always when configured |
| `OLLANET_HOSTS` | Env comma/space list |
| Tailscale | If `tailscale status --json` works |
| LAN scan | `--lan` or `discovery.lan: true` |

Deduped by `ip:port`, then folded when several addresses are this machine (loopback, Tailscale Self, local NICs). One `[this device]` row per port keeps the extra IPs under `also`, so Ollama on `:11434` and oMLX on `:8000` stay separate. `localhost` still resolves to the Ollama port. `localhost:8000` (or a model that exists only on that server) selects the other.

## OpenAI-compatible ports

| Port | Typical servers |
|---|---|
| `8000` | oMLX, vLLM |
| `8080` | `llama-server`, `mlx_lm.server`, LocalAI |
| `1234` | LM Studio |

Probes are `GET /v1/models`. A hit requires `data` to be an array of objects with a string `id`, so a random dev server on `:8000` is ignored. Refused, timed-out, and non-LLM answers on these extra ports are omitted from the failure list. Failures are still reported for Ollama's port and for hosts you configured explicitly.

Change the list with `discovery.openaiPorts` or `OLLANET_OPENAI_PORTS` (`8000,8080,1234,1337`, or `off`). Each server in text output and `--json` has `backend`: `ollama` or `openai`, plus `runner` when the response identifies one (`omlx`, `vllm`, `llama.cpp`, `lmstudio`, …).

IPv6 hosts get bracketed endpoints (`http://[fd7a:115c::1]:11434`) in output and `--json`.

Last successful scan is saved for `--last` (`~/.ollanet/last-scan.json` when installed).

Hosts that were probed but did not answer are listed after the servers with a short reason, such as `timeout after 2500ms`, `connection refused (ECONNREFUSED)`, or `HTTP 404, no /api/tags (not Ollama?)`. Refused, timed-out, and non-LLM probes on the automatic OpenAI-compatible ports are left out of that list. Offline Tailscale peers (listed with `--all`) collapse to a count. `--json` keeps reported failures under `failures`, each with `name`, `ip`, `port`, `error`, and a short `code`: `timeout`, `refused`, `reset`, `unreachable`, `dns`, `http`, `not-ollama`, `not-openai`, `offline`, or `error`.

Finetuna-style names (`*-ctx32k`, `*-flash`, `*finetuna*`) are marked `[tuned]` in scan output.
