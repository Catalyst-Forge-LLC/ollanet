---
title: MCP
---

```bash
ollanet mcp
```

Stdio MCP server (no extra npm deps). Cursor / Claude Desktop / any MCP host can spawn it.

`ollanet_scan`, `ollanet_prompt`, and `ollanet_compare` work on Ollama and on OpenAI-compatible servers (oMLX, vLLM, `llama-server`, `mlx_lm.server`, LocalAI, LM Studio). `pull`, `show`, `rm`, and `ps` are Ollama-only.

## Tools

| Tool | What it does |
|---|---|
| `ollanet_scan` | Discover hosts + models |
| `ollanet_prompt` | Prompt or continue with `chat_id` |
| `ollanet_compare` | Same prompt on 2–5 models |
| `ollanet_pull` / `show` / `rm` / `ps` | Ollama model management (not supported on OpenAI-compatible hosts) |
| `ollanet_list_chats` / `get_chat` | Transcripts |

## Cursor example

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

From a checkout: `"command": "pnpm"`, `"args": ["ollanet", "--", "mcp"]` with `cwd` set to the repo. Uses the same config/chats dirs as the CLI.
