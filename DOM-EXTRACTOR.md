# Compact live-DOM extraction

`dom-extractor.js` is a standalone browser script with no dependencies. It exposes `window.RelayDOM.capture(options)` in the document where it is loaded. Loading the script does not start extraction. It does not access another tab.

The ClickFlow preview loads it automatically. On another page, run the complete contents of `dom-extractor.js` as a browser DevTools Snippet or through a future extension content script, then call the API. This milestone does not install an extension or add active-tab permissions.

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
[e1] searchbox "Search products" empty id="product-search"
[e2] button "Search" id="search-button"
[e3] checkbox "In stock only" checked
[e4] button "Add to cart" disabled
```

Controls with an HTML `id` include it as `id="actual-id"`. This is the exact attribute value, with JSON escaping. Controls without IDs omit that field. Duplicate HTML IDs remain distinct through their bracketed ClickFlow references, including across open shadow roots. The LLM uses the actual ID as context and still returns commands using the bracketed ClickFlow reference, which resolves the retained element directly. Very long IDs count against the output budget.

Only `snapshot.text` needs to go to the LLM. DOM references remain in the returned snapshot's private in-memory registry. No element IDs or other attributes are added to the page. Separate snapshots may reuse IDs such as `e1`; always resolve against the exact snapshot given to the LLM. Capture again after navigation, scrolling, or UI changes. `getElement()` returns `null` for unknown IDs, detached nodes, or nodes moved to another document; it does not guarantee that a still-connected element remains visible or unchanged.

`stats.rejections` counts control exclusions by `outsideModal`, `hidden` (suppressed or invisible), `offscreen` (including absent/zero-area rectangles), `ancestorClipped`, and `budget`. Counts follow the filtering pipeline and do not count optional context. Root overflow is evaluated at viewport bounds; when HTML body overflow is propagated from a visible-overflow document root, the body's own content box is not used to clip descendants. Ordinary containers still apply ancestor clipping. `/tests/root-overflow.html` reproduces a visible application beneath a zero-height body.

Editable rows now include `editor=native|contenteditable|unsupported` and an `actions=` editing-action list. Native editable comboboxes include empty/filled state without their entered values. `RelayDOM.getCapabilities(element)` exposes the shared, read-only classifier used by the extractor and executor: `{editor, canEdit, disabled, readonly, actions}` (`editor=none` for unrelated controls). Role alone never makes an element editable. Supported fields advertise `type,fill,clear,selectText,focus`; disabled and readonly fields omit editing actions.

Standard contenteditable hosts support plain-text replacement. Inline editable descendants are not separate targets; protected `contenteditable=false` regions or embedded interactive descendants make the host unsupported for replacement. Input/textarea and contenteditable text is still omitted from the filtered output. These are DOM-based capabilities, not guarantees that a framework's internal editor state or trusted-event requirements can be controlled.

## Options and limits

```js
const snapshot = RelayDOM.capture({
  maxElements: 150,
  maxChars: 12000,
});
```

- `maxElements`: positive safe integer; maximum included controls. Default 150.
- `maxChars`: safe integer of at least 128; maximum entire output length, including the page line and truncation notice. Default 12,000.
- Names are capped at 160 characters; descriptions and alert/status text at 100.
- Controls receive the budget first; optional context uses remaining space. Final lines retain composed document order. Duplicate context is removed; distinct controls with identical names retain separate IDs.
- Truncation produces `[truncated: output limits reached]`. Names/descriptions shortened individually end in `…`.
- Counts use JavaScript string length (UTF-16 code units). They are character budgets, not model-specific token counts. Quotes, line breaks, and separator characters in page text cannot create additional structural lines. Page content remains untrusted data when supplied to an LLM.

## Retained information

Native inputs, search fields, textareas, selects, buttons, links, details summaries, top-level editable areas, interactive ARIA roles, nonnegative tabindex elements, and inline-click-handler elements. Names use a practical subset of accessible-name rules: ARIA references/labels, native labels, text or image alternatives, and suitable fallback attributes. Full browser accessibility-tree equivalence is not claimed.

States include disabled (including disabled fieldsets), required, readonly, checked/mixed, selected, expanded/collapsed, and pressed where applicable. Selects include selected option labels. Entered text/password/file values and editable contents are never emitted as field values; fields report empty or filled. Visible page titles, labels, descriptions, and alerts are retained as context, so the output is not a general-purpose sensitive-data scrubber.

Nearby headings, legends, alerts/status, dialogs and short control descriptions provide context. Scripts, styles, templates, comments, decorative markup, generic wrappers, large article text, and unused attributes are not serialized.

## Visibility and boundaries

- Current viewport only. Hidden, transparent, inert, ARIA-hidden, offscreen, and closed-details contents are excluded.
- Partially visible controls remain. Overflow clipping is checked along composed ancestors.
- Background controls/context are excluded while a native or ARIA modal is active. Native modal focus determines the active dialog; DOM order is a fallback when focus is unavailable.
- Open shadow roots and assigned slots are traversed without duplicate nodes. Closed shadow-root contents are inaccessible.
- Visible iframes appear as `frame "Title" [not inspected]`; no iframe contents are traversed, including same-origin frames.
- Visibility is a DOM/layout approximation: overlapping elements, paint-order occlusion, rotated clipping, clip paths, CSS generated content and browser-native menus are not fully modeled. Scripts with only registered event listeners and no semantics, tabindex, or inline handler cannot reliably be identified as controls.

`capture()` performs synchronous reads. It does not change markup, field values, focus, scrolling, or storage, run controls, observe future mutations, make network requests, or call an LLM.

## Stats

- `scannedElements`: elements visited in the composed traversal.
- `candidateControls`: recognized controls before visibility/modal/budget filtering.
- `includedControls`: emitted controls with resolvable IDs.
- `omittedCandidates`: recognized controls excluded for any reason.
- `includedContext`: emitted optional context lines, excluding the page line.
- `omittedByBudget`: otherwise eligible controls/context omitted by size or count limits.
- `clippedFields`: shortened text fields (the page title may be shortened again to fit escaped output).
- `uninspectedFrames`: viewport-visible frame boundaries, even if their lines did not fit the output budget.
- `outputChars`, `truncated`: final output size and whether output limits shortened/omitted information.

## Browser checks

Run `npm run dev`, open `/tests/extractor.html` on the local preview, and click **Run extractor tests**. The fixture suite includes native/custom controls, accessible names, private field values, modal focus order, closed details, clipping, shadow DOM/slots, iframe boundaries, detached references, DOM-mutation detection, escaping, size limits, deterministic order and the real ClickFlow panel. A viewport of 1100×1000 was used for the recorded run so all test controls fit in view.

`npm run check` checks JavaScript syntax. The browser fixture run passed 23/23 checks with no captured console warnings/errors. Evidence is in `qa/extractor-browser-results.json` and `qa/extractor-tests.png`.

The representative fixture produced 188 characters from 4,523 HTML characters (95.8% fewer). This fixture deliberately includes decorative markup and unused attributes. The result measures character reduction for this sample, not a universal reduction or a tokenizer-specific measurement.
