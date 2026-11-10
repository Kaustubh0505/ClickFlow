# Form and popup context verification

Verified November 5, 2026 on synthetic local pages. No real form submissions, sending, deletion, publishing or purchases occurred.

## Behavior

Default capture is now 80 controls / 9,000 characters, with at most twenty context lines / 2,500 context characters within that total. The active modal or focused control's nearest dialog/form receives priority. Groups associate only included controls with named forms, sections and fieldsets; separate context lines explain focus, invalid state, visible instructions/errors and exposed ARIA popup relationships. Short descriptions already present on control rows are not repeated as separate description/instruction lines.

Mutable context is excluded from the local control identity used by the runtime. An originally emitted, still-visible control can be revalidated even if a later focus-based budget allocation would omit it; this does not register new actionable references. Renamed, replaced, disabled, hidden, offscreen or covered targets remain rejected. Confirmation checkpoints still compare actual page/form details independently.

## Validation

- **73 Node tests pass**, covering provider adapters, parser, confirmation, screenshot requests, orchestration, tab transitions, limits and the backend's unchanged 12,000-character compatibility ceiling. New coverage checks that OpenRouter, Gemini and Groq receive the exact enriched snapshot and only actual control references.
- **115 browser checks pass**: extractor 23, viewport 16, action runtime 13, editing 16, settling 6, screenshots 5, root-overflow 7, confirmation 14, form/popup context 15.
- Context checks cover repeated buttons, nested fieldsets, active-form priority, visible errors, portalled popup relationships, missing endpoints, focus/description changes, budget reprioritization, replaced targets, hidden/inert/clipped/covered text, editable-value privacy, open shadows/slots, modal exclusion, closed dropdowns/iframes, strict budgets and escaping.
- The synthetic popup demo was exercised in the in-app browser: open Workshop attendance, expand Session, choose Evening, then Continue. The page displayed **Workshop draft prepared: Evening.** Billing remained empty. This was a direct UI fixture check, not an installed-extension model-driven run. Evidence: [demo result](context-demo-result.png).
- JavaScript syntax checks pass.

## Live provider and remaining gap

A real request used the actual grouped snapshot captured by `/tests/context.html`, containing identical Continue buttons in Billing and Workshop. The configured direct Gemini model (`gemini-3.5-flash-lite`) returned `continue` with `relay.click("e3");`, correctly selecting Workshop's button. No browser command was executed by this provider-only check. Evidence: [snapshot samples](context-samples.json), [model decision](context-model-check.json).

Installed Chrome end-to-end verification remains pending. Browser connection reported Chrome unavailable; diagnostics found its automation native-host manifest missing. Chrome itself was running. The separate profile inspection check was denied filesystem access, so extension installation/enabled state was not confirmed. No browser repair, permission change or alternate automation transport was attempted. Reinstall/reconnect the Browser plugin through its UI to restore automated installed-Chrome verification.

The capture remains a DOM-based approximation. Closed shadow roots, iframe contents, closed dropdown inventories and browser-native menu surfaces without measurable DOM geometry remain uninspected. Context is bounded and can still be incomplete on dense pages. The synthetic checks do not establish universal website/task support.
