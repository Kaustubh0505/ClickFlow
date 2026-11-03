# Fresh DOM execution loop review

Implemented one-command decisions with a fresh snapshot and fixed original task on each turn. Previous DOM snapshots are discarded; execution history carries commands, target labels, outcomes and URLs. Limits: ten dispatches, eleven model calls, 120-second backend requests, 125-second client requests, 15-second navigation waits, and bounded 500–2,000 ms DOM settling.

## Verified

- JavaScript syntax checks pass.
- 16 Node tests pass, covering strict decision parsing, request/history contracts, provider cancellation and timeouts, fresh references after rerendering, completion, blocked output, command limits, repeated actions, tab/document changes, access loss, stale targets, malformed commands, and unconfirmed navigation outcomes. Chrome orchestration is mocked in these tests.
- Browser `/tests/loop.html`: six checks pass for changed Search references, new snapshot IDs, rejection of old snapshots, actual query submission, delayed mutations, and bounded waits on a continuously changing document.
- Existing browser command-runner suite: 11/11 pass, including disabled/readonly/detached controls and focus-handler replacement protection.
- Evidence: `fresh-dom-loop.png`.
- Live OpenRouter synthetic-data checks produced a valid typing decision, a valid click using the changed reference `e3`, and a final done decision using the supplied result context and history. Early live responses without mandatory semicolons were rejected before execution; exact valid response examples were added to the prompt. No automatic provider retries were introduced.

## Limitations

Full installed-Chrome-extension UI and navigation verification remains pending. Browser checks use actual DOM interaction in the in-app browser; they do not substitute for an installed extension test. Completion is a model assessment, not independent verification. Settling is a DOM heuristic; asynchronous requests can finish later. Interactions remain synthetic.

To apply: restart the backend, reload Relay in `chrome://extensions`, refresh the target page, and click the toolbar icon. Run “Search for wireless headphones and click Search” on `/demo.html`. Observe step-labeled DOM and raw LLM logs, command history and the Stop task control.
