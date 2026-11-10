# Adaptive recovery review — November 5, 2026

Implemented DOM-first recovery for reference, detached-target, unsupported-action and pre-dispatch document/tab failures. Changed-target, blocked and no-progress failures use visual recovery. A changed dialog or increased occlusion upgrades the first recovery; the second recovery is always visual. Initial requests and successful tab transitions still require a matching screenshot. Navigation before the first request discards the capture and preserves that requirement.

Each request includes bounded current observations and an outcome cue. Rejected proposals explicitly remain `not_dispatched`, separate from dispatched/unconfirmed history. Comparisons normalize snapshot references, profiles and shared descriptions without rewriting quoted page data. Local identities and previous DOM text are not transmitted in observations. Numeric request diagnostics do not log images, approval data or editable values.

The common provider instruction decreased from 8,623 to 5,104 characters; enabling tab actions yields 5,716. Models, decoding settings, request deadlines, command limits, confirmation checks and recovery budget remain unchanged. Legacy three-field recovery payloads still require screenshots.

## Verification

- `npm run check`: passed.
- `npm test`: 92 passed, zero failures. Coverage includes all providers, mode validation, cancellation, no replay, confirmation, tab transitions, limits, privacy and navigation before the first request.
- Browser suites: 131 existing checks passed; 8 new adaptive-recovery checks passed (139 total). Suites cover extractor, viewport, actions, editing, loop, screenshot, root overflow, confirmation, context and compaction. New checks use actual detached controls, dialog changes, occlusion and validation context.
- Direct Gemini live check using the extracted synthetic fixture: returned `relay.fill("e1", "Example");` for the correct current target with DOM-only recovery. No browser command or real submission was executed by this provider-only check. See [model evidence](adaptive-recovery-model-check.json).
- Installed Chrome execution remains unverified: the browser automation connection was unavailable. No alternate transport or permission changes were used.

## Measured synthetic comparison

The comparison reconstructs the previous all-visual recovery wire policy using identical current DOM, scripted responses and a 256 KiB synthetic JPEG payload. It is not a live model accuracy or provider-latency benchmark.

| Scenario | Screenshots before → after | Total request bytes before → after | Model calls / dispatched commands |
| --- | --- | --- | --- |
| Unknown reference once | 2 → 1 | 700,552 → 351,394 | 4 / 2 |
| Reference then blocked | 3 → 2 | 1,050,425 → 701,414 | 5 / 2 |
| Blocked once | 2 → 2 | 700,484 → 700,896 | 4 / 2 |

Visual-only cases can grow slightly from observation metadata. Reduced images do not increase provider quotas or prove better task completion. See [benchmark data](adaptive-recovery-benchmark.json) and [browser evidence](adaptive-recovery-checks.png).

Reload the unpacked extension and refresh target pages to load the new controller/runtime. The local server remains available on port 3000. The repeatable browser fixture is `/tests/adaptive-recovery.html`.
