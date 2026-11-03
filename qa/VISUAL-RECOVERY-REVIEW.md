# Screenshot-assisted recovery

## Behavior

Initial and recovery requests carry a matching current JPEG screenshot, DOM snapshot, original task and history. Recovery also carries the rejected proposal's code and reason. Ordinary successful continuation requests remain text-only. Two total recoveries are shared across invalid references, stale pre-dispatch targets/documents, MODEL_BLOCKED and NO_PROGRESS. No-progress proposals never clear or bypass the repeated-action guard.

Limits remain ten dispatched commands and thirteen model calls, with at most three screenshot captures (initial plus two recoveries). Captures keep the existing tab/document/URL/viewport/scroll checks, size limits and in-memory handling. Captured image data is not logged, persisted, added to history or shown in progress payloads.

Recovery requests require a screenshot at the backend. Screenshots alongside nonempty history are accepted only with valid recovery context. Blocked and no-progress causes are allowed recovery codes; provider/network failures and cancellation are not. Unresolved ambiguity or missing authority remains blocked. Recovery does not independently verify task success.

The panel shows capture/replanning states and preserves a short recovery-attempt history and dispatched results. Rejected proposals never become completed actions. Provider failures, malformed output, capture/access failures, cancellation, tab changes and errors after execution may have started stop the run.

## Verification

- JavaScript syntax checks pass.
- 26 automated tests pass, including fresh image/DOM payloads, mixed recovery causes sharing the same limit, no-progress replanning without duplicate dispatch, blocked exhaustion, 13-call/10-dispatch/3-image limits, image payload validation, capture failures and changes, cancellation, provider errors, and consumed-command no-replay protection. Orchestration tests use mocked Chrome/provider APIs.
- Browser regressions: extractor 23/23, runtime 11/11, fresh-DOM loop 6/6, screenshot preparation 5/5, root-overflow 7/7; total 52 checks pass.
- Installed Chrome extension and live configured Nemotron provider exercised the synthetic recovery demo with continuous button replacement. The model returned a valid Finish click, runtime rejected the detached reference before dispatch, two fresh screenshot-assisted recovery requests followed, and the task stopped at the shared limit with no click dispatched. The backend's required-image validation accepted those recovery requests.
- The separate installed-extension successful-recovery check was interrupted when Chrome was taken over. It remains unverified for this change. Deterministic automated tests cover recovery reaching completion.
- Browser proof of unchanged runtime guards: `visual-recovery-regressions.png`.

## Demo and operation

`/tests/recovery-demo.html` repeatedly replaces the Finish button and automatically pauses changes after five seconds. Prepare “Click the Finish button,” start changes and immediately submit the task. Pause changes is also available. Whether a failure occurs depends on capture/provider timing; use the deterministic tests for repeatable branch coverage.

The backend was restarted with the new code and the installed extension was reloaded. Previously injected target pages should be refreshed before starting a new task. Historical QA documents describe earlier screenshot policies; this review supersedes first-request-only recovery statements.
