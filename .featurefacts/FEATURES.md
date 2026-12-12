# Feature register: ollanet

Scan `scan-026ac8aa71c1`. Candidates are not confirmed capabilities.

| ID | Name | Recognition | Lifecycle | Availability | Docs | Tests | Observation |
|---|---|---|---|---|---|---|---|
| `cmd-alias` | Alias | confirmed | implemented | unknown | linked-evidence | linked-evidence | current |
| `cmd-bench` | Bench | confirmed | implemented | unknown | linked-evidence | linked-evidence | current |
| `cmd-chats` | Chats | confirmed | implemented | unknown | linked-evidence | unknown | current |
| `cmd-compare` | Compare | confirmed | implemented | unknown | linked-evidence | linked-evidence | current |
| `cmd-help` | Help | candidate | unknown | unknown | unknown | unknown | current |
| `cmd-mcp` | Mcp | confirmed | implemented | unknown | unknown | linked-evidence | current |
| `cmd-prompt` | Prompt | confirmed | implemented | unknown | linked-evidence | unknown | current |
| `cmd-ps` | Ps | confirmed | implemented | unknown | unknown | unknown | current |
| `cmd-pull` | Pull | confirmed | implemented | unknown | linked-evidence | linked-evidence | current |
| `cmd-rm` | Rm | confirmed | implemented | unknown | unknown | unknown | current |
| `cmd-scan` | Scan | confirmed | implemented | unknown | linked-evidence | unknown | current |
| `cmd-serve` | Serve | confirmed | implemented | unknown | linked-evidence | linked-evidence | current |
| `cmd-show` | Show | confirmed | implemented | unknown | linked-evidence | unknown | current |
| `cmd-version` | Version | candidate | unknown | unknown | linked-evidence | unknown | current |

Scan, prompt, compare, and bench also cover local OpenAI-compatible servers (`GET /v1/models`, `POST /v1/chat/completions`) on ports 8000, 8080, and 1234. Pull, show, rm, and ps stay Ollama-only. The command rows above are the featurefacts register; this sentence records that product scope.

