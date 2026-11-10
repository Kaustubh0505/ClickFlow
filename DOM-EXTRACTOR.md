# Compact live-DOM extraction

`dom-extractor.js` is a standalone browser script with no dependencies. It exposes `window.RelayDOM.capture(options)` in the document where it is loaded. Loading the script does not start extraction. It does not access another tab.

The ClickFlow preview loads it automatically. On another page, run the complete contents of `dom-extractor.js` as a browser DevTools Snippet or through the installed extension's isolated runtime, then call the API. The installed extension requires a toolbar grant on the target page.

## Use

```js
const snapshot = window.RelayDOM.capture();
console.log(snapshot.text);   // Pass this string to your LLM.
console.log(snapshot.stats); // Inspect output size and omissions locally.

const element = snapshot.getElement('e1'); // DOM element or null; no action is performed.
```

Output example:

```text
page "Example shop"
heading "Find a product"
[e1] searchbox "Search products" empty editor=native actions=type,fill,clear,selectText,focus
[e2] button "Search"
[e3] checkbox "In stock only" checked
[e4] button "Add to cart" disabled
```

HTML IDs are omitted from model-facing text. Attributes remain untouched and full IDs remain in the local identity used for validation and accessible-name/relationship resolution. Duplicate HTML IDs remain distinct through their bracketed ClickFlow references, including across open shadow roots. Actions use those references exclusively; capability profile names are not element references.

Only `snapshot.text` needs to go to the LLM. DOM references remain in the returned snapshot's private in-memory registry. No element IDs or other attributes are added to the page. Separate snapshots may reuse IDs such as `e1`; always resolve against the exact snapshot given to the LLM. Capture again after navigation, scrolling, or UI changes. `getElement()` returns `null` for unknown IDs, detached nodes, or nodes moved to another document; it does not guarantee that a still-connected element remains visible or unchanged.

`stats.rejections` counts control exclusions by `outsideModal`, `hidden` (suppressed or invisible), `offscreen` (including absent/zero-area rectangles), `ancestorClipped`, `occluded` (no exposed hit-test samples), and `budget`. Counts follow the filtering pipeline and do not count optional context. Root overflow is evaluated at viewport bounds; when HTML body overflow is propagated from a visible-overflow document root, the body's own content box is not used to clip descendants. Ordinary containers still apply ancestor clipping. `/tests/root-overflow.html` reproduces a visible application beneath a zero-height body.

Editable rows advertise `editor=native|contenteditable|unsupported` and an `actions=` list inline or through a shared profile. Profiles are used only when their definitions plus all references are strictly smaller than inline capabilities:

```text
capability p1 editor=native actions=type,fill,clear,selectText,focus
[e1] textbox "Name" empty profile=p1
description e1,e2 "Use synthetic information."
[e2] textbox "Email" empty profile=p1
```

Definitions appear after the page line. Profile names are deterministic by first emitted occurrence and local to one snapshot. Each profile groups the exact editor/action set, keeping readonly, disabled and unsupported capabilities distinct. Unused definitions are omitted. Shared descriptions are exact matches and used only when shorter; errors remain field-specific. Definitions/shared short descriptions are mandatory metadata included in the total output budget, separate from optional context limits. Native editable comboboxes retain empty/filled state without their values. `RelayDOM.getCapabilities(element)` remains the shared read-only classifier: `{editor, canEdit, disabled, readonly, actions}` (`editor=none` for unrelated controls). Role alone never makes an element editable. Supported fields advertise `type,fill,clear,selectText,focus`; disabled and readonly fields omit editing actions.

Standard contenteditable hosts support plain-text replacement. Inline editable descendants are not separate targets; protected `contenteditable=false` regions or embedded interactive descendants make the host unsupported for replacement. Input/textarea and contenteditable text is still omitted from the filtered output. These are DOM-based capabilities, not guarantees that a framework's internal editor state or trusted-event requirements can be controlled.

## Options and limits

```js
const snapshot = RelayDOM.capture({
  maxElements: 80,
  maxChars: 9000,
});
```

- `maxElements`: positive safe integer; maximum included controls. Default 80.
- `maxChars`: safe integer of at least 128; maximum entire output length, including definitions, metadata, page line and truncation notice. Default 9,000. Custom overrides remain supported; the backend still accepts up to 12,000 characters for older clients.
- Names are capped at 100 characters; short descriptions, selection summaries and alert/status text at 60. Associated visible form instructions/errors can use 160 characters. Optional context has an independent cap of twenty lines / 2,500 characters, including separators.
- The active modal, otherwise the focused control's nearest dialog/form, receives priority for controls and context. Unused context allowance returns to controls. Final controls/context retain document order, with mandatory capability definitions first. Exact redundant descriptions/context are removed; distinct controls with identical names retain separate references. Optional section/region groups remain for focus, independent instructions/errors/relationships or repeated names. Forms, dialogs and fieldsets retain their grouping.
- Truncation produces `[truncated: output limits reached]`. Names/descriptions shortened individually end in `…`.
- Counts use JavaScript string length (UTF-16 code units). They are character budgets, not model-specific token counts. Quotes, line breaks, and separator characters in page text cannot create additional structural lines. Page content remains untrusted data when supplied to an LLM.

## Retained information

Native inputs, search fields, textareas, selects, buttons, links, details summaries, top-level editable areas, interactive ARIA roles, nonnegative tabindex elements, and inline-click-handler elements. Names use a practical subset of accessible-name rules: ARIA references/labels, native labels, text or image alternatives, and suitable fallback attributes. Full browser accessibility-tree equivalence is not claimed.

States include disabled (including disabled fieldsets), required, readonly, checked/mixed, selected, expanded/collapsed, and pressed where applicable. Collapsed selects include their displayed selected label. Listboxes include up to three geometrically visible selected labels and a selectedCount summary for multiple or undisplayed selections; full option lists are not serialized. Entered text/password/file values and editable contents are never emitted as field values; fields report empty or filled. Page titles and concise associated labels are identification metadata; visible descriptions and alerts are retained as context, so the output is not a general-purpose sensitive-data scrubber.

Nearby headings, legends, alerts/status, dialogs and short descriptions provide context. Standalone status messages matching exactly Ready, Idle or Standing by are suppressed ignoring case/whitespace. Alerts, loading/results, longer messages and explicitly associated statuses are retained. Scripts, styles, templates, comments, decorative markup, generic wrappers, large article text and unused attributes are not serialized.

## Visibility and boundaries

Text-node Range rectangles and recursive subdivision restrict text to exposed viewport fragments, including horizontally clipped single text nodes. Explicitly associated hidden or screen-reader labels can still provide bounded identification metadata for visible controls, without separate hidden context rows. Capture and runtime revalidation use identical default options. The extractor does not serialize raw HTML or the full locally traversed DOM.

- Current document viewport only, intersected with the visual viewport where available. Local traversal is not the transmitted output. Hidden, transparent, inert, ARIA-hidden, offscreen, and closed-details contents are excluded.
- Controls require an exposed center or inset-corner sample inside their clipped rectangle. Hit testing descends open shadow roots. Covered controls are omitted; partially exposed controls can remain. Ordinary overflow clips along composed ancestors. Empty/offscreen wrappers do not prune descendants.
- Background controls/context are excluded while a native or ARIA modal is active. Native modal focus determines the active dialog; DOM order is a fallback when focus is unavailable.
- Open shadow roots and assigned slots are traversed without duplicate nodes. Closed shadow-root contents are inaccessible.
- Visible iframes appear as `frame "Title" [not inspected]`; no iframe contents are traversed, including same-origin frames.
- Visibility is a DOM/layout approximation: five samples can miss narrow exposed regions; pointer-events:none overlays, translucent paint, rotated clipping, clip paths, CSS generated content and browser-native menus are not fully modeled. Scripts with only registered event listeners and no semantics, tabindex, or inline handler cannot reliably be identified as controls.

`capture()` performs synchronous reads. It does not change markup, field values, focus, scrolling, or storage, run controls, observe future mutations, make network requests, or call an LLM.

## Stats

- `scannedElements`: elements visited in the composed traversal.
- `candidateControls`: recognized controls before visibility/modal/budget filtering.
- `includedControls`: emitted controls with resolvable IDs.
- `omittedCandidates`: recognized controls excluded for any reason.
- `includedContext`: emitted optional context lines, excluding the page line and mandatory control metadata (at most twenty and 2,500 characters).
- `candidateContext`, `omittedContext`, `workingArea`: eligible optional context, omissions and active form/dialog metadata. Intentional group/dedup reductions are excluded from budget omissions.
- `compaction`: counts for removed transmitted HTML IDs, suppressed statuses, omitted redundant groups/context, shared capability profiles and descriptions. `encodingCharactersSaved` compares selected controls' inline capability/description encoding with their compact encoding; it excludes ID/status/group removal and is not a token estimate.
- `omittedByBudget`: otherwise eligible controls/context omitted by size or count limits.
- `clippedFields`: shortened text fields (the page title may be shortened again to fit escaped output).
- `uninspectedFrames`: viewport-visible frame boundaries, even if their lines did not fit the output budget.
- `outputChars`, `truncated`: final output size and whether output limits shortened/omitted information.

## Browser checks

`/tests/viewport.html` adds 16 checks for covered/partially exposed controls, popup overlap, text-node clipping, shadow hit tests, screen-reader labels, fixed descendants, scroll invalidation, compact budgets and runtime/link integration. Current results and dense-fixture measurements are in `qa/VIEWPORT-CAPTURE-REVIEW.md` and `qa/viewport-measurements.json`.

Run `npm run dev`, open `/tests/extractor.html` on the local preview, and click **Run extractor tests**. The fixture suite includes native/custom controls, accessible names, private field values, modal focus order, closed details, clipping, shadow DOM/slots, iframe boundaries, detached references, DOM-mutation detection, escaping, size limits, deterministic order and the real ClickFlow panel. A viewport of 1100×1000 was used for the recorded run so all test controls fit in view.

`npm run check` checks JavaScript syntax. The browser fixture run passed 23/23 checks with no captured console warnings/errors. Evidence is in `qa/extractor-browser-results.json` and `qa/extractor-tests.png`.

The original milestone's representative fixture produced 188 characters from 4,523 HTML characters (95.8% fewer). This historical fixture deliberately includes decorative markup and unused attributes. Current compact-profile measurements are recorded in the viewport review; neither result is a universal reduction or tokenizer-specific measurement.
