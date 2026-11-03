# Reliable DOM capture and recovery

## Implemented

- Root overflow uses viewport bounds. Body content-box clipping is skipped only when HTML document-root overflow is visible and body overflow propagates to the viewport. Ordinary container clipping and suppression remain enforced.
- Snapshot diagnostics report control rejection counts for hidden/suppressed, offscreen/zero-area, ancestor-clipped, outside-modal and output-budget cases.
- Empty-control captures poll every 500 ms for up to ten seconds without model requests. Failure reports diagnostics and visible iframe boundaries.
- Backend and extension derive available references from actual current snapshot control lines. Unknown model references return structured HTTP 422 UNKNOWN_REFERENCE; an empty snapshot returns NO_CONTROLS before contacting the provider.
- Unknown references and pre-dispatch detached/changed targets or document changes receive at most two fresh-context replans. Rejected actions are carried in recoveryContext, not completed history. No dispatched or uncertain command is replayed. Limits remain ten dispatches and now thirteen model calls including recovery. Recovery never resends the initial screenshot.
- Runtime errors distinguish unknown references, detached targets and changed targets, and identify whether execution had already started. Provider errors, malformed output, user cancellation and tab switches still stop.

## Verified

- 23 automated tests pass. These include structured API errors, reference membership, delayed/absent controls, cancellation while waiting, two-recovery exhaustion, thirteen-call/ten-dispatch limits, detached targets, model-time document replacement, and no replay after execution starts. Browser orchestration is mocked in these tests.
- Browser zero-height-body regression: 7/7 pass. Visible input/button capture, actual clipping, suppression, offscreen filtering, diagnostic counters, budget counts and explicit runtime errors all verified.
- Existing browser suites: extractor 23/23, runtime 11/11, fresh-DOM loop 6/6, screenshot processing 5/5. Total browser checks: 52.
- Live YouTube extraction in the user's Chrome page: corrected extractor found 27 usable controls, including `[e3] combobox "Search"`, `[e4] button "Search"` and the voice-search button. The temporary diagnostic restored the page's previous RelayDOM global afterward and performed no page action or external transmission.
- Installed Chrome extension reloaded and exercised against the synthetic local demo with the configured live Nemotron Super VL provider. It dispatched `relay.type("e1", "wireless headphones");`, captured changed references and dispatched `relay.click("e3");`, then reported completion. The actual demo displayed `Searched for: wireless headphones`.
- Evidence: `installed-relay-search.png` (synthetic demo and installed side panel).

## Limits and operation

The full authenticated YouTube search/video-opening flow was not executed; extraction was verified there, while the complete model/executor flow used the local synthetic demo. Recovery paths were tested deterministically with mocked Chrome/provider responses and actual DOM runtime fixtures, not induced on a live external site.

Visibility remains a DOM approximation; closed shadow roots and iframe contents remain uninspected boundaries, and interactions remain synthetic. The backend is running on port 3000 after this check and Relay has been reloaded. Refresh previously injected target pages and click Relay's toolbar icon before starting a new task.
