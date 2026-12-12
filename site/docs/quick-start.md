---
title: Quick start
---

Discover, then alias, then prompt. `alias` is local. `prompt` sends text to the selected host. `pull` and `rm` change that host.

Choose a host and installed model from your scan results. In the commands below, replace `studio` and `gemma3:12b` with those values. If you create an alias, use that alias only after the add step succeeds.

```bash
ollanet scan
ollanet alias add desk studio gemma3:12b
ollanet prompt desk "What is MagicDNS?"
```

## Find hosts

```bash
ollanet scan
ollanet scan --lan          # TCP-scan local /24s (opt-in)
ollanet scan --json
ollanet scan --last         # replay last scan, no network
```

`--lan` is opt-in. A host that answers is reachable. It is not automatically trusted.

Scan also checks OpenAI-compatible ports: `8000` (oMLX, vLLM), `8080` (`llama-server`, `mlx_lm.server`, LocalAI), and `1234` (LM Studio). A bare machine name stays on Ollama when both answer. `macbook:8000` selects the other. `pull`, `show`, `rm`, and `ps` are Ollama-only.

```bash
ollanet prompt macbook:8000 "Hello from oMLX"
```

## Put a model on a machine

`pull` asks the named Ollama machine to download or update a library model. That host fetches it. `rm` deletes a model on that host. OpenAI-compatible servers have no pull, show, delete, or loaded-model API.

```bash
ollanet pull studio gemma3:12b
ollanet show studio gemma3:12b
ollanet ps studio
```

## Talk

```bash
ollanet alias add desk studio gemma3:12b
ollanet prompt desk "What is MagicDNS?"
ollanet prompt studio gemma3:12b "Summarize Tailscale ACL tips"
ollanet prompt --chat a1b2c3d4e5f6 "Tell me more"
```

## Compare and bench

```bash
ollanet compare studio gemma3:12b llama3.2:3b
ollanet bench studio gemma3:12b --hot --runs 5
ollanet bench studio --suite full
```

## Agents

```bash
ollanet mcp
```

Point your MCP host at that stdio server. See [MCP](/docs/mcp).

For an agent that is not on your network, publish a read-only model catalog instead. See [Serve](/docs/serve).

```bash
ollanet serve token add cloud-agent --expires 30d
ollanet serve --funnel
```

Scripts and agents can pipe a prompt with `--stdin` and drop informational stderr with `-q`:

```bash
git diff | ollanet prompt desk "Review this" --stdin -q
```

Host-first CLI: `ollanet <cmd> <machine> …`. `studio` is the **machine** (MagicDNS / config name / IP), or an **alias** for a machine + model pair.
