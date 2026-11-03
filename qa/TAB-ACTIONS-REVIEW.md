# ClickFlow tab actions — 2026-11-03

Implemented optional current-window HTTP(S) switching/opening, an explicit permission control, a window-global panel, local tab bindings, URL provenance, expected-activation guards and destination access pauses. Tab metadata permission remains separate from DOM/screenshot access. Backend and extension validate current refs and allowed URLs. Tab actions run exclusively in the extension controller; they cannot execute in the page runtime.

The original task, dispatched/unconfirmed history, repeat guards and two-recovery budget survive transitions. Each transition consumes a command and requires fresh DOM/document bindings, inventory and a matching screenshot. Ten dispatches, thirteen model calls and thirteen successful image captures remain hard ceilings. A failed permission-only capture creates no image and waits for an exact-destination toolbar grant before fresh observation; it consumes no model call or recovery. Ordinary same-tab continuation remains text-only. Images are not logged, persisted or added to history.

## Automated checks

`npm test`: **44/44 passed**, including the existing 27 tests and 17 tab-focused tests. `npm run check`: passed.

Coverage includes strict grammar, disabled/denied permission, metadata bounds/privacy, empty-DOM planning, backend tab/URL membership, transition-image validation, moved/closed/navigated targets, changed link provenance, duplicate URLs, inactive creation then exact activation, partial creation/activation failure, activation timeout, exact access grants/wrong-tab and content-script grants, cancellation, window changes, tab closure, permission revocation, panel closure, provider failures after switching, fresh document bindings, no-progress identities, no replay and shared command/call/recovery/image ceilings. The separate DOM-host-access-without-screenshot-access case is covered.

## Browser regressions

All **70 checks passed** in the in-app browser against the updated server:

- Extractor: 23/23.
- Runtime: 13/13 (includes controller-only tab actions and live link provenance).
- Fresh DOM/settling loop: 6/6.
- Screenshot preparation: 5/5.
- Root overflow: 7/7.
- Editing capabilities and verification: 16/16.

## Installed Chrome and live OpenRouter

Reloaded ClickFlow and tested in a separate Chrome window with synthetic local fixtures. With the user's explicit permission, accepted Chrome's optional `tabs` prompt, which Chrome labels “Read your browsing history.” No broad website host permission or separate history API permission was added.

The first run correctly stopped before any model request because its starting tab lacked an activeTab screenshot grant. After clicking ClickFlow's toolbar action on that exact local tab, a live Nemotron run completed:

1. `relay.switchTab("t2");` — active destination and panel target updated; task and command history persisted in the same window-global panel.
2. `relay.click("e1");` — destination visibly displayed “Demo finished. No external action was performed.”
3. Model returned done, and the panel showed “Model reports complete” with both dispatched commands.

## Remaining gaps

Installed-extension **opening**, destination access-pause/resume (including the new screenshot-only access case), and final permission-revocation/cancellation paths remain verified with mocked Chrome APIs rather than installed Chrome. Chrome was being used for another task, so further native interaction stopped. A proof screenshot attempt timed out and was not saved. No private-page actions were performed by this validation. The latest client changes require an extension reload when the current browser task has ended.

Manual repeatable checks use `/tests/tabs-start.html` and `/tests/tabs-destination.html`; setup and sample tasks are documented in EXTENSION-SETUP.md. The model's done response remains an assessment, not independent proof of arbitrary task success.
