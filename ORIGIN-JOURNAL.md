# Ollanet origin journal

How do you find and use models running on another machine without remembering its address each time? The [initial Tailnet CLI](https://github.com/Catalyst-Forge-LLC/ollanet/commit/95f80a1) answered with a working scan, prompt, and chat history. Discovery [expanded beyond Tailscale](https://github.com/Catalyst-Forge-LLC/ollanet/commit/92c7fb6) early in the project.

## 2026-12-20 · One machine can offer several endpoints

OpenAI-compatible discovery exposed setups where Ollama and another inference server shared a machine. The library could list both, but a model-aware lookup could still hand back Ollama after all model checks failed. An app worked around that by probing its own list of ports. This change gave apps a checked model lookup and a separate way to list the machine's endpoints. The next question is how runners with slow or incomplete model inventories behave in daily use. [Resolver and mock-server checks](test/openai.test.mjs)

Release target checked for this milestone. The public `ollanet` package builds from the repository root with `pnpm build` and packs with `npm pack` using its `prepare` build. Root `package.json` owns the version and root `README.md` supplies npm package documentation. LocalHelm status and the read-only Publish plan resolved this root at 0.7.8. These source changes need a new release version.
