# Long-page manual test fixture

Added `/tests/large-page.html` for manual filtered-DOM inspection. The editorial layout preserves ClickFlow's purple accent, neutral surfaces and system-font controls, with serif body text, a sticky capture toolbar and a collapsible contents list. No animated effects, external assets, model calls or submissions are used. Article text is available directly in HTML.

The page contains twelve sections and approximately 1,900 article words, plus search, two named practice forms with identical Continue labels, a required-field error and a native help dialog. Capture opens an inspector only after obtaining the snapshot and logs the same text and diagnostics to the browser console. `window.clickFlowTestSnapshot` retains the latest local registry. The HTML character count excludes the inspector so previous output does not inflate the baseline; it includes markup and offscreen content and is not equivalent to a token count or visible-text-only measurement.

Verified in the in-app browser:

- Desktop 1440×900 and mobile 390×844 screenshots reviewed. Layout checks at widths 320 and 768 showed no document overflow. Mobile contents navigation starts collapsed on initial load. Evidence: [desktop](large-page-desktop.png), [mobile](large-page-mobile.png), [inspector](large-page-inspector.png).
- Initial desktop capture: 18,028 page-HTML characters versus 1,039 filtered characters and 18 included controls. These measurements depend on viewport and page state.
- Scrolling and focused-form captures change the emitted controls/context. A direct toolbar click preserved the focused Notes field; its filled marker appeared while its synthetic entered value remained excluded.
- Search with no match displayed zero sections; Clear restored twelve. Empty attendee validation displayed the local error; a completed name produced a local draft-prepared message.
- Reading preferences changed density/section-number visibility and displayed local status. No storage or network request is involved.
- Help-dialog capture included its controls and instructions and excluded background controls. The inspector did not capture itself. Escape closed the inspector back to help, then closed help to the page.
- Syntax checks pass; browser error logs were empty. No animation or smooth scrolling is implemented. An OS-level reduced-motion preference was not separately emulated.

The extractor, prompt and execution runtime are unchanged in this step. Installed-Chrome and live-provider tests were unnecessary for this standalone fixture and were not run.
