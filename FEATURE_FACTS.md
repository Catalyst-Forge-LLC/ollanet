---
feature_facts_version: 0.2.0
mode: map-backed
audience: internal
name: ollanet
type: typescript-node
status: active
selection_state: curated
features:
  - id: cmd-scan
    name: Scan
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: unknown
    evidence_state: current
  - id: cmd-prompt
    name: Prompt
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: unknown
    evidence_state: current
  - id: cmd-compare
    name: Compare
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: partial
    evidence_state: current
  - id: cmd-bench
    name: Bench
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: partial
    evidence_state: current
  - id: cmd-pull
    name: Pull
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: partial
    evidence_state: current
  - id: cmd-show
    name: Show
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: unknown
    evidence_state: current
  - id: cmd-rm
    name: Rm
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: unknown
    tests: unknown
    evidence_state: current
  - id: cmd-ps
    name: Ps
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: unknown
    tests: unknown
    evidence_state: current
  - id: cmd-chats
    name: Chats
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: unknown
    evidence_state: current
  - id: cmd-alias
    name: Alias
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: partial
    evidence_state: current
  - id: cmd-mcp
    name: Mcp
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: unknown
    tests: partial
    evidence_state: current
  - id: cmd-serve
    name: Serve
    lifecycle: implemented
    availability: unknown
    conditions: []
    maturity: unknown
    documentation: partial
    tests: partial
    evidence_state: current
basis:
  kind: registry
  summary: Curated capabilities within the declared survey and publication scope.
map: .featurefacts/FEATURES.md
generated:
  date: 2026-10-20
  generator: featurefacts
  generator_version: 0.2.0
  projection_fingerprint: 6110fde333675976f64481a0476d178a8059ea5976fcf07ad6cfd4c8331af005
counts:
  scope: eligible-confirmed-active
  registered: 12
  selected: 12
  unlabeled: 0
assessments:
  docs:
    eligible: 12
    assessed: 0
    with_links: 0
    without_links: 0
    partial: 9
    unassessed: 3
    not_applicable: 0
    undisclosed: 0
  tests:
    eligible: 12
    assessed: 0
    with_links: 0
    without_links: 0
    partial: 6
    unassessed: 6
    not_applicable: 0
    undisclosed: 0
---

# Feature Facts: ollanet

What can this product do?

| Feature | Lifecycle | Availability | Maturity | Documentation | Tests | Evidence |
|---|---|---|---|---|---|---|
| Scan | implemented | unknown | unknown | partial | unknown | current |
| Prompt | implemented | unknown | unknown | partial | unknown | current |
| Compare | implemented | unknown | unknown | partial | partial | current |
| Bench | implemented | unknown | unknown | partial | partial | current |
| Pull | implemented | unknown | unknown | partial | partial | current |
| Show | implemented | unknown | unknown | partial | unknown | current |
| Rm | implemented | unknown | unknown | unknown | unknown | current |
| Ps | implemented | unknown | unknown | unknown | unknown | current |
| Chats | implemented | unknown | unknown | partial | unknown | current |
| Alias | implemented | unknown | unknown | partial | partial | current |
| Mcp | implemented | unknown | unknown | unknown | partial | current |
| Serve | implemented | unknown | unknown | partial | partial | current |

Scan, prompt, compare, and bench also talk to local OpenAI-compatible servers on ports `8000`, `8080`, and `1234` (oMLX, vLLM, `llama-server`, `mlx_lm.server`, LocalAI, LM Studio). Pull, show, rm, and ps remain Ollama-only. This scope note is maintained with the feature register; the table above is the featurefacts projection.

Within the eligible confirmed scope: 12 registered, 12 selected, and 0 not selected.

Docs: no capability is fully assessed. Of 12 eligible capabilities, 9 are partially assessed and 3 are unassessed.
Tests: no capability is fully assessed. Of 12 eligible capabilities, 6 are partially assessed and 6 are unassessed.

Linked evidence is not a claim that tests pass or documentation is adequate.

[Open the feature register](.featurefacts/FEATURES.md)
