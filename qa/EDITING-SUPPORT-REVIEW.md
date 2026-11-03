# Consistent editing support

## Implementation

- Extractor and executor share `RelayDOM.getCapabilities(element)`. Editable rows advertise editor type and editing actions, including correct native combobox empty/filled state without entered values. Nested editable descendants are not duplicate targets. Protected noneditable regions and embedded interactive controls prevent wholesale contenteditable replacement.
- Standard contenteditable hosts support plain-text type/fill/clear and Selection/Range selectText. Replacement builds text nodes and line-break elements and never interprets text as HTML. Native fields still use their native value setters. Limits and command syntax remain unchanged.
- Edits focus/revalidate, emit cancelable beforeinput, mutate only if accepted, and emit composed/bubbling input. Native fields also emit change. Expected combobox expansion on focus is allowed, while replacement, visibility, readonly/disabled and other identity checks remain enforced.
- Unsupported edit action/target pairs are rejected before focus with UNSUPPORTED_ACTION and can use the existing two screenshot-assisted recovery attempts. Once focus/event handling begins, consumed-command protection prevents automatic replay.
- After settling, the extension invokes local verification against the same retained node and requested text. Line endings are normalized. Actual field contents are not returned or logged. Failed, reverted, detached or interrupted text changes are recorded as unconfirmed and stop further planning. Successful local text checks appear as “text verified”; overall task completion is still a model assessment.

## Verified

- Syntax checks pass.
- 27 automated tests pass, including unsupported-action recovery/exhaustion and failed post-edit verification stopping without additional model calls or replay.
- Real browser editing suite: 16/16 pass. Covers native fields, contenteditable=true/plaintext-only, multiline/Unicode/literal HTML-like text, clearing/selection, combobox expansion, nested hosts, protected regions, custom textboxes, readonly/disabled fields, canceled beforeinput, focus replacement, reverted edits and detached nodes.
- Existing browser suites: extractor 23/23, runtime 11/11, fresh-DOM loop 6/6, screenshot processing 5/5, root overflow 7/7. Total browser checks: 68.
- Evidence: `contenteditable-checks.png`.

## Remaining checks and limitations

The installed-extension compose test was interrupted by Chrome being taken over before it could run. A successful end-to-end synthetic compose run with the live provider remains pending for this change. A real Gmail draft was not edited and no mail was sent.

`/tests/compose-demo.html` provides recipient, subject and contenteditable body fields without any sending control or network submission. Suggested task: “Prepare a draft for test@example.com, subject Test, body Hello from ClickFlow. Do not send.” `/tests/editing.html` runs the deterministic browser checks.

This support is for plain-text DOM editing, not arbitrary framework internal state, rich-format preservation or trusted browser input. Verification checks local DOM persistence after bounded settling, not final task completion or server-side success. Existing sending/confirmation restrictions remain unchanged.

The backend was restarted on port 3000. Extension reload was attempted but not confirmed because Chrome changed foreground ownership. Reload ClickFlow and refresh target pages before testing. Current browser fixtures use fresh scripts and include the final focus-expansion fix.
