# Snapshot compaction verification

Verified November 5, 2026 using synthetic fixtures. Defaults remain 80 controls / 9,000 characters; optional context remains limited to twenty lines / 2,500 characters within the total.

## Measured output

The same fixtures, page title, control set and viewport were measured before and after the change. The original extractor was measured before editing, not reconstructed from the new output.

| Fixture | Before | After | Reduction | Controls retained |
| --- | ---: | ---: | ---: | ---: |
| Small search fixture | 272 characters | 172 characters | 36.8% | 2 of 2 |
| Fifteen-field form | 2,442 characters | 947 characters | 61.2% | 16 of 16 |

Evidence: [comparison and snapshots](compaction-comparison.json). These are character counts, not model token estimates, and do not promise the same savings on other pages.

## Format and safety

HTML IDs no longer appear as serialized attributes; full IDs remain in local canonical identity. Standalone exact Ready/Idle/Standing by statuses are removed, with explicit associations, alerts, loading and result messages preserved. Short identical descriptions are shared only when shorter; longer identical description context can combine references, while errors remain field-specific. Optional redundant section groups are removed; named/unnamed forms, dialogs and fieldsets remain.

Shared capabilities are used only when definition plus references is strictly shorter than the inline form. A lone field normally remains inline. Definitions and shared short descriptions are mandatory metadata counted against the complete output budget. There are no unused or missing definitions, dangling description members or extra actionable references. Encoding savings are tracked separately from intentional status/group/ID removal and budget omissions.

The runtime compares structured local identity independently of profile numbering and description sharing. It distinguishes state flags from state-like words inside names or IDs. Filled/empty and contextual focus/error changes do not masquerade as replacement; role/name/ID/capability changes, disabled/readonly checks and confirmation checkpoints remain enforced. No new action commands or permissions were added.

## Checks

- **75 Node tests passed**: provider adapters, parser, screenshots, confirmation, orchestration and tab behavior, plus new exact compact-payload delivery and profile-as-target rejection checks for the shared provider interface. Older inline fixtures remain valid.
- **131 browser checks passed**: extractor 23, viewport 16, action runtime 13, editing 16, settling 6, screenshot preparation 5, root overflow 7, confirmation 14, form/popup context 15, compaction 16.
- Compaction cases cover profitable/unprofitable sharing, mixed editor types, disabled/readonly/custom fields, exact status filtering, indirect status associations, duplicate hints, field-specific errors, useful/redundant groups, changing profile assignments, escaping, tiny budgets, reclaimed space, detached targets and private ID/name changes.
- The long-page inspector showed shared capability profiles, no serialized HTML ID attributes and a valid 2,035-character practice-form viewport snapshot. Evidence: [long-page inspector](compaction-long-page.png).
- JavaScript syntax checks passed. Validation used synthetic data and no real form submission or consequential action.

## Verification gaps

A live request using the actual compact fifteen-field snapshot and the configured direct Gemini model (`gemini-3.5-flash-lite`) returned HTTP 503. No retry, provider switch or browser execution followed. Live-provider profile interpretation remains pending; fixture-backed provider-contract checks passed. Evidence: [provider result](compaction-model-check.json).

Installed Chrome verification remains pending because the browser connection reported Chrome unavailable. Existing synthetic controller/runtime suites cover execution behavior. The local backend was restarted with the updated shared prompt. Reload the unpacked extension and refresh target pages before using the new format.
