<p align="center">
  <img src="https://raw.githubusercontent.com/Catalyst-Forge-LLC/ollanet/main/assets/ollanet-logo.png" alt="ollanet logo" width="360">
</p>

# ollanet

**Find, manage, and use Ollama models across your machines.**

Use the hosts you choose through a CLI, an MCP server for agents, or a Node library.

Discover hosts, give models convenient aliases, and prompt or compare them. A reachable host is not a trusted host. LAN scan is opt-in. Node 20+, zero runtime deps.

**Docs:** [ollanet.dev/docs](https://ollanet.dev/docs) · **Site:** [ollanet.dev](https://ollanet.dev)

Follow the project history in the [origin journal](ORIGIN-JOURNAL.md).

### Pick an endpoint from Node

Use `listTargets(config)` to enumerate discovery candidates across machines. Use `resolveMachine(name, config)` to group the endpoint candidates for one machine. These lists can include offline or unverified ports. Use a scan when you need live inventory for display.

`resolveTarget(name, config, [model])` returns one endpoint and preserves its legacy fallback when no candidate advertises that model. For a checked route, use `resolveModelTarget(name, config, [model])`. It returns `{ target, models }`, prefers the primary Ollama endpoint when it advertises the model, and asks for `host:port` when multiple other endpoints match. An explicit port stays pinned. Strict failures distinguish a missing model, an incomplete inventory check, and an ambiguous match.

```js
import { resolveModelTarget, runPrompt } from "ollanet";

const model = "qwen4";
const { target } = await resolveModelTarget("workstation", undefined, [model]);
const reply = await runPrompt({ target, model, prompt: "Summarize this note", save: false, writeStdout: false });
```

Ollama model management commands still require Ollama, including when a machine also runs an OpenAI-compatible backend.

For a custom or authenticated OpenAI-compatible endpoint, add the host, port and `backend: "openai"` under `hosts` in Ollanet's configuration. Use `apiKeyEnv` to refer to a token stored in the environment.

## Install

```bash
npm install -g ollanet
ollanet scan
```

Or one-off: `npx ollanet scan`

## Quick start

```bash
ollanet scan
ollanet alias add desk studio gemma3:12b
ollanet prompt desk "What is MagicDNS?"
```

`alias` writes local config. `prompt` sends that text to the selected host. `pull` and `rm` change models on the remote host. `scan`, `show`, `ps`, and `alias` do not install or delete models.

Host-first: `ollanet <cmd> <machine> …`. The machine is a MagicDNS name, a config name, an IP, or an alias for a machine + model pair.

## Three jobs

**Discover.** Probe localhost, config, env, and Tailscale for Ollama on port `11434`. The same hosts are also checked for local OpenAI-compatible servers on `8000` (oMLX, vLLM), `8080` (`llama-server`, `mlx_lm.server`, LocalAI), and `1234` (LM Studio). `--lan` is an opt-in TCP sweep of your subnet on the Ollama port.

```bash
ollanet prompt macbook:8000 "Hello from oMLX"
ollanet compare macbook:8000 model-a model-b --prompt "Explain MagicDNS"
```

`discovery.openaiPorts` or `OLLANET_OPENAI_PORTS` (a comma list, or `off`) changes those extra ports — add `1337` for Jan or `30000` for SGLang, or disable them. A `config.hosts` entry can set `backend` (or `protocol`) to `"openai"`, plus `port` and `apiKey` / `apiKeyEnv` when the server requires a bearer token. `pull`, `show`, `rm`, and `ps` stay Ollama-only.

**Manage.** `pull`, `show`, `rm`, and `ps` on a named machine. Comparisons and benches are deeper workflows on [ollanet.dev/docs](https://ollanet.dev/docs).

**Use.** Prompt, continue a chat by hash, or call the same inventory from MCP and the Node library. Agents off your network can read a token-gated, read-only model catalog with `ollanet serve` (no hostnames or IPs, no prompt proxying). `-q` keeps stderr for errors only, and `--stdin` reads a piped prompt.

## Reachability and trust

ollanet talks to Ollama and OpenAI-compatible endpoints you configure or select. Prompts go only to the host you pick, and ollanet sends no telemetry. A scan lists any Ollama or OpenAI-compatible host that answers on your network, including ones someone else runs, so only use hosts you set up or know. A scan that gets an answer means the port responded. It does not mean you should send prompts or pull models there. Authentication and network protection depend on how that host is deployed. Discovery is not a security boundary, and a LAN is not inherently safe.

## Network effects

This package does not include vendor telemetry. Commands still cause network traffic to the hosts you name.

| Operation | Client sends | Remote host may do | Stored where |
| --- | --- | --- | --- |
| `scan` | Ollama `/api/tags` probes, plus `GET /v1/models` on OpenAI-compatible ports | Answer with tags or a model list | Last scan on this machine (`last-scan.json`) |
| `scan --lan` | Extra TCP probes on local `/24`s, port `11434` | Same, if something answers | Same |
| `prompt`, `compare`, `bench` | Prompt text, and prior turns when you continue a chat | Run inference | Chats, compares, or benches on this machine unless you pass `--no-save` |
| `pull` | `POST /api/pull` | Fetch the model from the Ollama registry onto that host | Model files on the remote host |
| `show`, `ps` | Read requests | Return metadata or loaded-model rows | Nothing new on disk |
| `rm` | Delete request (`--yes`) | Remove that model from the host | Model removed on the remote host |
| `alias` | None to Ollama | None | Local `config.json` |
| `chats` | None to Ollama | None | Reads local transcripts |
| `serve` | `/api/tags`, `/v1/models`, and Ollama `/api/show` when it refreshes | Answer with model metadata | Token hashes in `~/.ollanet/serve.json` |

Other machines see a saved chat only if they share the responses directory (or the same `~/.ollanet/` when installed). This table covers the operations inspected in this repo. It does not prove every possible data path is listed.

## Finetuna

[Finetuna](https://finetuna.net) can shape a GPU-tuned named variant on the machine that runs Ollama. That pairing is optional. Each tool works alone.

| Role | Tool | Where |
| --- | --- | --- |
| Host-side runtime settings | Finetuna | The GPU box |
| Client-side discover, manage, use | ollanet | Any machine that can reach that host |

```bash
ollanet show studio gemma4-ctx32k
ollanet prompt studio gemma4-ctx32k "What is MagicDNS?"
ollanet bench studio gemma4-ctx32k --hot --runs 5
```

`bench` `quick` reports median tok/s on a 256-token counted decode, plus ping, math, and haiku checks, for that host, model, suite, and run count. Those checks are not a general quality ranking and do not compare across hardware without the same conditions.

<!-- xfacts-label -->

## xFacts label

- **AppFacts:** [viewer](https://appfacts.dev/v#af1.eNpVkU9LAzEQxb9KeCeF2OI1NymolepFbyKSZqe7sdkkZCbVpfS7S6r1z2nCzLx5P1722MFcakQ7EgxSCDaSQEOm3BqL1VJJSgEaLFYqw8A68TuCRvCOIre1--XT14bbwuwRbOyr7dvkacr06IrPotWd3dmvNzRKjeKPpg-po9kbQ2NILD72zTek2m2CLYSDRkeZYZ73iDAQ_oBGhgF9kKtNoH5d1MYHYvXuZUhVlEtj9sGKTxEH_X1gysQnjPyPUZ3IFdecUxEcXjR4537c_4BpFJgTs9qkorrk6khRjn6KvdBRv64-dC2XbN3W9vQ62mh7auoc89jSJpZG1oqG8zC48XJb1-rKtVusznJdB8_DbBrDecukUE7sJZWpQYhkNvN572Wo65lL43xhxYaJ5eI6lZ4uVqvF_PS7h0996atz) · [raw](https://github.com/Catalyst-Forge-LLC/ollanet/blob/main/APP_FACTS.md)
- **ToolFacts:** [viewer](https://toolfacts.dev/v#tf1.eNrFlstuUzEQhl_F8gpQLhQEi3SFipCQUqja7lBVufYkx9SXgz0nIar67vx2TqCXQCkqyi7HnvH838x44iu5kJO9gQzKk5zI6JwKxOLw4EicUFpQkgNpaEEutvg9kQeKlVtlFh9imhM2YZJtDNh6OXo72nuNpcyKu4wVpdkuipGzmkIuAQ4_nuL70gaDD6_bYd5ESV1gW0RcSfpOuuP1qS5q5YZtippyhhknFXIbE2Mvs7FRXg-kTmQI7srl4p_oW2exJCdfzrBL81R8scHkyBOnFZxDDFThMtugSrTc23OM5ZwvV3eycp58obOGzmk2I82FsfinbgOaSOmmRJpZRxl5Iv8rFI5YxnSJhS6k4mY1Q-RA9nSE82ZAIGhAEN9GBlS_BqsutbEm8Zh8XJBQwkdDTsxS9EIF8RkyvRJNzIyk3FOPKL7l-wTLZPn32rNG5c1Tqj-hYKB9LUdwvCNdxCR0RDFDVxCzWpARulG8L7xaibb0G6xqH-hkcURtEbfaxqwRQyXaPfRxFwQ3BBxPG_QYxKvhm3URc_lCm9zMxBq4KhU9SB6_GHlkDxkcfc24INvq3Dn3WOCn7tAjaBDPTFwGF5V5_rNVUVfUWyQ0MNNDDZu1CvdBAGD-Fwdu8i2M9xadgPEkajR14W5pzrUOrnZjQzb1ldwXsS3jRDkxffdJnGKUVpJthE1c7pbwBAr62mAwKoPx_tfzJO9W-rQkvr88uksJRm4lSr9hYOA2PUxQSndeRstjSbbMhx7uXxj6-XVj1N2Ybnmb8Dmtde9MNpJcp9UfpYuLlbBGXp8NZBM9tWpefBvmNk_G455lhNdFFYyjLcf617wxmVtuuosRZt948-4Y1nfHcDo92BxQ3wRd0Ko0UVV6_QOtJBxk) · [raw](https://github.com/Catalyst-Forge-LLC/ollanet/blob/main/TOOL_FACTS.md)

## Development

```bash
pnpm install
pnpm test
pnpm ollanet -- help
```

A checkout reads `./config.json` (gitignored, optional). Copy `config.example.json` to start. `config.json` was tracked before 0.7.0: if your checkout has one with your hosts or aliases, copy it somewhere safe before pulling, since the pull removes it (or refuses if you edited it), then put it back.

Site (FilePress + docs mount): `pnpm --dir site ship`

## License

MIT · [Catalyst Forge LLC](https://www.catalystforge.com)

[See the rest of the Catalyst Forge shelf.](https://catalystforge.com/tools/)
