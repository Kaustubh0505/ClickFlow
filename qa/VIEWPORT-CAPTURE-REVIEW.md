# Viewport-only compact capture — 2026-11-04

Implemented the Balanced defaults: 80 controls / 6,000 characters; 100-character names, 60-character descriptions/selection summaries, 80-character DOM IDs, and optional context capped at eight lines / 600 characters. Explicit maxElements/maxChars overrides remain supported and the backend still accepts 12,000 characters for older clients.

Visibility intersects document/visual viewport and ordinary ancestor clips, preserves propagated root overflow, then requires an exposed center or inset corner through open shadow roots. Native/ARIA modals retain background restrictions; nonmodal overlays omit covered controls without excluding exposed outside controls. Locally traversed DOM is not serialized.

Text-node Range rectangles and subdivision omit clipped/offscreen text inside visible controls, including single horizontally clipped text nodes. Associated hidden or screen-reader labels remain concise metadata. Page IDs and markup are not changed; truncated ID text never replaces the local element registry. Selection lists are summarized. Occlusion has a separate rejection count.

## Validation

- `npm test`: **65/65 passed**, including all provider, API, runtime/orchestration/tab checks and the legacy backend character-ceiling compatibility check.
- `npm run check`: passed.
- Real browser checks: **86/86 passed** — extractor 23, new viewport 16, runtime 13, editing 16, settling loop 6, screenshot preparation 5, root overflow 7.
- Viewport checks cover covered/partial controls, nonmodal overlap, hidden/clipped descendant text, single-node clipping, oversized controls, nested shadow roots/slots, hidden and clipped screen-reader labels, fixed descendants, nested/document scrolling, stale-target rejection, independent context budgets, escaped/truncated IDs, large selections, output/registry budgets and emitted-link-only runtime context.
- The actual runtime snapshot matched the standalone extractor's defaults. Both ordinary capture and runtime revalidation continue using RelayDOM.capture() with the same default profile. No provider transport or screenshot policy changed.

## Size comparison

The repeatable dense fixture contains 160 on-screen tiny controls plus an offscreen control. With the same updated visibility/text rules, the Balanced profile emitted **80 controls / 1,418 characters**, compared with **150 controls / 2,659 characters** using the old budget settings: **46.7% fewer snapshot characters**. Fixture HTML was 15,029 characters. This compares budgets on this fixture, not every website or an exact historical extractor build.

Full counts are in viewport-measurements.json; viewport-checks.png records the passing browser fixture. Backend acceptance of larger legacy snapshots remains unchanged. Snapshots never advertise references or observed-link destinations omitted by visibility or budgets.

## Limits and remaining verification

A public Wikipedia page was opened for read-only live inspection. The browser adapter's restricted evaluation scope did not expose WeakMap, so it could not execute the extractor helper; no live extraction result is claimed. Installed-extension/live-site verification remains pending. No page actions or model requests were used in that attempt.

This remains a DOM-based approximation: five samples can miss narrow visible regions, and pointer-events:none overlays, translucent paint, transformed clipping and browser-native menus are not fully modeled. Closed shadow roots and iframe contents remain outside extraction. Hidden associated labels and page titles are bounded identification metadata. Images, history, tabs and the system prompt still contribute model context; smaller DOM text does not raise request-count quotas.

Reload the unpacked extension before testing the updated extractor on target tabs. The local server was started on port 3000 for the checks.
