---
title: "Find, manage, and use models across your machines."
description: "Discover Ollama and local OpenAI-compatible servers, give models short names, manage Ollama installs, and prompt or compare them from one place. ollanet provides a CLI, an MCP server for agents, and a Node library for applications."
order: 1
---

<section class="stage" data-scene="studio" aria-label="ollanet overview">
<div class="copy">
<h1>Find, manage, and use models across your machines.</h1>
<p class="lede">ollanet finds Ollama and other local model servers, gives models short names, and lets you prompt or compare them from one place.</p>
<a class="cta" href="/install">Install ollanet</a>
<div class="machines">
<div class="hosts" role="group" aria-label="Pick a machine">
<button type="button" data-set="laptop" aria-pressed="false">laptop</button>
<button type="button" data-set="studio" aria-pressed="true">studio</button>
<button type="button" data-set="macbook" aria-pressed="false">macbook</button>
</div>
<div aria-live="polite">
<div data-when="laptop" hidden><ul><li>llama3.2:1b<b>quick</b></li><li>gemma4:12b</li></ul><p class="command">$ ollanet prompt quick "Shorten this note"</p></div>
<div data-when="studio"><ul><li>gemma3:12b<b>desk</b></li><li>llama3.2:3b</li></ul><p class="command">$ ollanet prompt desk "What is MagicDNS?"</p></div>
<div data-when="macbook" hidden><ul><li>qwen3.6:35b<b>big</b></li></ul><p class="command">$ ollanet prompt big "Compare these two plans"</p></div>
</div>
</div>
</div>
<img class="llama" src="/art/llama.webp" alt="" width="996" height="1063">
</section>

The machines and models above are an example. The named host must already be available and trusted. Prompts go to the host you select, and LAN scanning stays opt-in.

ollanet provides a CLI, an MCP server for agents, and a Node library for applications. Alongside Ollama it works with OpenAI-compatible servers: oMLX, vLLM, llama-server, MLX, LocalAI, and LM Studio.

## Three jobs

**Discover.** Probe localhost, config, env, and Tailscale for Ollama on port `11434`, and for OpenAI-compatible servers on `8000` (oMLX, vLLM), `8080` (`llama-server`, `mlx_lm.server`, LocalAI), and `1234` (LM Studio). `--lan` is an opt-in TCP sweep of your subnet on the Ollama port. Dead hosts stay off the list.

**Manage.** `pull`, `show`, `rm`, and `ps` on a named Ollama machine. These commands are Ollama-only. `pull` asks that host to download a library model. The server fetches it. `rm` deletes a model on that host (`--yes`). `show` and `ps` only read.

**Use.** Aliases map a short name to a machine and model. Prompt, continue a chat by hash, compare, or bench — on Ollama, or on an OpenAI-compatible server such as oMLX at `macbook:8000`. MCP and the Node library use the same inventory. `ollanet serve` gives agents off your network a read-only list of your models.

Compare and bench are existing deeper workflows. See [Compare](/docs/compare) and [Bench](/docs/bench).

## Quick start

```bash
npm install -g ollanet
ollanet scan
ollanet alias add desk studio gemma3:12b
ollanet prompt desk "What is MagicDNS?"
```

`alias` writes local config. `prompt` sends that text to the selected host. `pull` and `rm` modify the remote host. `scan`, `show`, `ps`, and `alias` do not install or delete models.

Full flags live in the [docs](/docs). Network effects by command: [Network](/docs/network).

## Reachability and trust

Prompts go only to the host you pick, and ollanet sends no telemetry. A scan lists any Ollama or OpenAI-compatible host that answers on your network, including ones someone else runs, so only use hosts you set up or know. A scan that gets an answer means the port responded. It does not mean you should send prompts or pull models there. Authentication and network protection depend on how that host is deployed. Discovery is not a security boundary, and a LAN is not inherently safe.

## Finetuna

<div class="mesh-panel">
  <p><a href="https://finetuna.net"><strong>Finetuna</strong></a> can shape a GPU-tuned named variant on the machine that runs Ollama. The pairing is optional. Each tool works alone.</p>
  <p>Host side: Finetuna writes a name such as <code>gemma4-ctx32k</code>. Client side: <code>ollanet show</code> or <code>ollanet prompt</code> that existing name. After <code>pull</code>, ollanet prints the next step.</p>
</div>

## For agents

Point your MCP host at the stdio server, then route work to whatever is up:

```json
{
  "mcpServers": {
    "ollanet": {
      "command": "npx",
      "args": ["-y", "ollanet", "mcp"]
    }
  }
}
```

Tools: `ollanet_scan`, `ollanet_prompt`, `ollanet_compare`, `ollanet_pull`, `ollanet_show`, `ollanet_rm`, `ollanet_ps`, `ollanet_list_chats`, `ollanet_get_chat`.

An agent that runs elsewhere, such as a cloud agent, can read which models you have through `ollanet serve`: a token-gated, read-only catalog on loopback, optionally published with Tailscale Funnel. It returns model names and capabilities under opaque host labels, never hostnames or IPs, and it does not run prompts. See [Serve](/docs/serve).

```bash
ollanet serve token add cloud-agent --expires 30d
ollanet serve --funnel
```

## For apps

Hard-coding `http://127.0.0.1:11434` treats Ollama like a local daemon. ollanet discovers the Ollama and OpenAI-compatible hosts you configure or select. The app does not own the GPUs. Requires **ollanet ≥ 0.4.0**. Node only. Keep LAN opt-in.

```ts
import { scanNetwork } from "ollanet";

const { servers } = await scanNetwork({ lanScan: false });
```

Health checks can stay on localhost. Scan is a user action.

<div class="cta-row">
  <a class="cta cta-primary" href="/install">Get started</a>
  <a class="cta cta-secondary" href="/writing">Read the posts</a>
</div>

Built by [Catalyst Forge LLC](https://catalystforge.com/tools/).

<script src="/scene.js" defer></script>
