---
title: Library
---

```ts
import { scanNetwork, runPrompt, listLoaded } from 'ollanet';

const { servers } = await scanNetwork({ lanScan: false });
```

Node **20+** only. Not for the browser. LAN scan is opt-in.

## Floors

| Surface | Version |
|---|---|
| `scanNetwork` / prompt | ≥ 0.4.0 |
| `pull` / `show` / `rm` / `ps` | ≥ 0.5.0 |
| Compare, `lastScan`, bench `--hot` | ≥ 0.6.0 |
| `resolveTarget` / `listTargets` | ≥ 0.6.1 |
| Aliases (`lookupAlias` / `expandMachineModel`) | ≥ 0.6.4 |
| `ScanFailure.port` / `.code` (`ScanFailureCode`) | ≥ 0.7.0 |

## Bundlers (Vite / SvelteKit SSR)

```ts
// vite.config.ts
ssr: { external: ["ollanet"] },
optimizeDeps: { exclude: ["ollanet"] },
```

Hard-coding `http://127.0.0.1:11434` treats Ollama like a local daemon. ollanet discovers Ollama and OpenAI-compatible hosts you configure or select (default extra ports `8000`, `8080`, and `1234`). Each scanned server includes `backend` (`ollama` or `openai`) and, when the reply identifies one, `runner`. A reachable host is not a trusted host. `pullModel`, `showModel`, `removeModel`, and `listLoaded` are Ollama-only.
