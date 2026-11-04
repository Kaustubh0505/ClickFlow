# Direct Google Gemini provider — 2026-11-04

Implemented a remembered Settings provider selector, direct Google Gemini transport (default gemini-3.8-flash), server-only credentials, shared context/decision validation, provider-specific errors, and provider pinning across steps/recovery/tab transitions. OpenRouter remains the default for new installations and requests omitting provider. Missing credentials or unavailable configuration prevent starting a selected provider's task.

The metadata endpoint supports origin-restricted GET and a read-only POST alias. Installed Chrome omitted Origin on extension GET; the panel uses POST so Chrome supplies Origin. Both methods still reject missing or incorrect configured extension origins and expose only names/model IDs/credential-availability booleans. No host permissions were broadened and existing local credentials were preserved.

## Automated validation

- `npm test`: 58/58 passed, including direct Gemini text/image transport, structured output, exact final-answer preservation without thought parts, blocked/truncated/non-text/function-call/malformed rejection, current element/tab/URL validation, missing keys, unknown providers, credential isolation, provider-specific errors, timeouts and cancellation.
- Provider preference/default/persistence/locking, missing-key readiness, backend errors, metadata timeouts and stale refreshes passed.
- Provider pinning passed across ordinary steps, recovery, same-tab navigation, tab transitions and command limits. Existing screenshot, runtime, orchestration and tab tests passed.
- `npm run check`: passed.

## Installed Chrome

Verified the configured metadata endpoint, provider switching using the keyboard, selected model and Google data-recipient disclosures, Escape closing Settings, and the disabled provider selector during a running task. Saved visual evidence in `gemini-provider-settings.png`; it shows the synthetic local fixture and Settings, without credentials or private-page content.

Google's model-metadata endpoint returned HTTP 200 and confirmed models/gemini-3.8-flash with the configured key. This confirms model/key access, not successful inference.

A synthetic direct-Gemini image/DOM request timed out after the existing 120-second deadline. A separate installed-extension task on the local Finish demo fixture also stopped with the Google Gemini timeout message before dispatching any command. No provider fallback or automatic retry occurred. Successful live image generation, text-only follow-up decisions and end-to-end execution through Gemini remain unverified. No private website was used for these provider checks.

## Browser regressions and remaining gaps

The updated extractor (23/23), action runtime including link provenance (13/13), and editing (16/16) suites passed in the in-app browser. The other existing browser suites passed in the earlier tab implementation, but completion of their rerun for this provider change could not be confirmed after browser control disconnected. The Node orchestration/screenshot/tab suites all passed. The pending browser reruns are fresh-DOM settling (6), image preparation (5), and root overflow (7).

The backend has no new external dependencies. Setup and .env.example document GEMINI_API_KEY and GEMINI_MODEL. Image policy, execution limits, recovery budgets and consequential-action restrictions remain shared across providers. Live Gemini inference remains the material verification gap; model availability alone is not presented as task success.
