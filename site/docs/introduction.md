---
title: Introduction
---

**ollanet** finds [Ollama](https://ollama.com) hosts and local OpenAI-compatible servers you configure or select, manages models on Ollama machines, and talks to either through a CLI, MCP server, or Node library.

**Node 20+ · zero runtime deps.** Prompts run on the selected host. That may be this computer, another Ollama host, or an OpenAI-compatible server such as oMLX.

## What it does

- **Discover** Ollama on localhost, config, Tailscale, or an optional LAN scan, plus OpenAI-compatible servers on ports `8000`, `8080`, and `1234`
- **Manage** with pull / show / rm / ps on a named Ollama machine (those commands are Ollama-only)
- **Use** prompt, hash-addressed chats, compare, bench, and the same inventory over MCP
- **Share** a read-only, token-gated model catalog with agents off your network (`ollanet serve`)

A reachable host is not a trusted host. `--lan` stays opt-in. See [Network](/docs/network) for what each command sends.

It is **not** Open WebUI. No browser chat product: discovery, talk, and continue.

## Finetuna

**ollanet** is the network client. [Finetuna](https://finetuna.net) can shape a GPU-tuned named variant on the machine that runs Ollama. The pairing is optional. Each tool works alone.

1. On the host, if you want a named variant: `finetuna` → something like `gemma4-ctx32k`
2. From a client: `ollanet scan` → `ollanet prompt that-host gemma4-ctx32k "…"`

You can skip Finetuna and prompt any model already on the host.

## Next

- [Install](/docs/install): npm, npx, or a checkout
- [Quick start](/docs/quick-start): scan, alias, prompt
- [Network](/docs/network): traffic, storage, and what modifies a host
- [Commands](/docs/commands): full reference
