# Consequential-action confirmation verification

Verified November 4, 2026 using synthetic local pages only.

## Automated coverage

- Node provider/parser/controller suites: 72 passing tests, including shared provider availability/schema handling, strict status validation, forged model approval fields, runtime-enforced versus model-requested review, idle waits, cancellation, expiry, navigation, tab/window changes, permission loss, context changes, uncertain outcomes and no replay.
- Browser checks: 100 passing checks across extractor (23), viewport (16), runtime (13), editing (16), settling (6), screenshots (5), zero-height-root regression (7), and confirmation (14).
- Confirmation browser suite verifies send/delete/publish/purchase gating, native Enter, search exemptions, single-use approval, consequential double-click rejection, changed values/selections/checkboxes/editable contents, replaced/hidden/disabled targets, forged and stale identifiers, expiry, navigation and events after consumption. Actual field values remain local.
- JavaScript syntax checks pass. Existing dispatch/model/recovery limits remain covered by the orchestration and tab suites.

## Panel and installed Chrome

The real panel rendering was exercised in `/tests/confirmation-panel.html` using a mock controller. Tab reaches Stop, Confirm and Cancel; Enter approves one mock action. A second keyboard-driven review was cancelled and displayed a zero-dispatch result. The mock fixture performs no provider requests or website actions. This is supplementary UI verification, not evidence of production runtime execution.

The unpacked ClickFlow extension was reloaded in Chrome. A clean Chrome window containing only `/tests/confirmation-demo.html` was used, preserving the existing configured provider/model and credentials. The installed panel showed **Google Gemini (direct) · gemini-3.5-flash-lite** from the user's current backend configuration.

Live task: click the prepared synthetic Send message button exactly once and finish after observing local Sent counter 1. Gemini returned `needs_confirmation`; the panel displayed **Awaiting confirmation** with the actual page, target, command and model explanation. The counter remained 0 during review. Clicking **Confirm and send** dispatched once, changed the local counter to 1, and a fresh text-only observation produced **Model reports complete** with one history entry. The other local counters remained 0.

Evidence: [awaiting review](confirmation-installed-awaiting.png), [observed completion](confirmation-installed-complete.png), [keyboard-accessible mock review card](confirmation-review-card.png).

## Limits and remaining gaps

No real email, deletion, publishing or purchase occurred. Local counters have no external submission. Live confirmation was checked with the configured Gemini model; OpenRouter and Groq confirmation contracts were tested with fixture responses. Installed real-time expiry, navigation interruption and every failure combination were verified in controller/runtime fixtures rather than each being repeated with a live provider.

Detection combines model classification with DOM label/destination/native-submission heuristics; it cannot universally detect every site's side effects. The generic card requires reviewing the actual website and does not verify complete recipients, content, deletion targets or totals. Document-fallback comparison is conservative and unrelated changes inside its scope can invalidate approval. Dispatch alone is not verification of an external task's success. Browser-tab URLs cannot be approved as transactions; perform transaction activation on its destination page.
