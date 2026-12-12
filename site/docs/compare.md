---
title: Compare
---

Same prompt on **2–5 models** on one host (Ollama or an OpenAI-compatible server such as oMLX). Not a fixed bench suite, and not a general quality ranking. Tok/s is for that host, those models, and that prompt. `--unload` is Ollama-only.

```bash
ollanet compare <machine> <model> <model> [model...]
ollanet compare studio gemma3:12b llama3.2:3b --prompt "Explain MagicDNS"
ollanet compare studio gemma3:12b llama3.2:3b --file ./notes.md
```

Prints a tok/s table on stdout and writes `compares/<id>.md` plus `.json` (saved paths go to stderr). Omit `--prompt` / `--file` to use the built-in default prompt.

| Flag | Meaning |
|---|---|
| `--prompt` / `-p` | Prompt text |
| `--file` / `-f` | Prompt from `.txt` or `.md` |
| `--stdin` / `-` | Wait for stdin to close and use it as the prompt (default: piped stdin only if it arrives within 100ms) |
| `--unload` | Unload each model before the next |
| `--think` / `--no-think` | Thinking (default off) |
| `--no-save` / `--json` | Persistence / stdout |
| `-q` / `--quiet` | Table only; no notices or saved paths on stderr |

Override dir with `OLLANET_COMPARES_DIR`.
