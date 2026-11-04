# Groq provider — 2026-11-04

Added Groq (direct) to Settings, remembered provider preferences, provider configuration metadata, missing-key readiness, provider-specific errors and the pinned execution loop. Default GROQ_MODEL is qwen/qwen3.8-27b, a current Groq preview model supporting text, images and JSON mode. GROQ_API_KEY remains in the backend environment. Existing credentials were not edited.

Groq uses https://api.groq.com/openai/v1/chat/completions with only its own Bearer credential, current context and optional inline screenshot. The shared strict decision/reference/tab/URL validators, image lifecycle, timeouts and execution budgets apply. No fallback or retries were added. Closing or moving tabs, cancellation and other existing protections remain shared.

## Validation

- 64/64 automated tests passed. JavaScript syntax checks passed.
- New checks cover direct URL/header/body construction, image and text context, JSON mode, backend model override, isolated/missing credentials, non-secret metadata, malformed/incomplete/tool-call output, invented references, provider errors/timeouts, persisted selection/readiness, locking and pinning across tab transitions.
- Existing OpenRouter, Gemini, local API, runtime and orchestration tests passed.
- Browser UI preview showed all three providers, selected Groq with the configured default model, and retained that choice after reload. Evidence: groq-provider-settings.png. This is UI-preview evidence, not installed-extension execution evidence.
- No GROQ_API_KEY is configured locally, so a live Groq request and installed-extension execution remain pending. Missing-key behavior is tested with mocked provider metadata.

Restart the local backend and reload the unpacked extension to load the updated three-provider metadata and selector. An existing listener on port 3000 was left running after the previously agent-owned server session was found to have ended; it was not terminated speculatively. No new broad browser permissions were introduced.
