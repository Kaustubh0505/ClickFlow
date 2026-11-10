# ClickFlow — Browser assistant

Previously named Relay. Existing `relay.*` commands, `RelayDOM`/`RelayPage`/other runtime globals, `RELAY_EXTENSION_ID`, local preferences and script filenames remain compatible. Historical QA evidence retains the name shown when it was recorded.

ClickFlow includes a Chrome side panel and a local model proxy supporting OpenRouter, direct Google Gemini and direct Groq.

Run `npm ci` and `npm run dev` from this folder. The build packages the extension in `dist/clickflow`. Open the localhost panel for a UI preview.

Click the ClickFlow toolbar icon on a regular webpage to open the side panel and authorize that page. Enter tasks, review approvals, answer destination questions and inspect history in the panel. Stop is available there and through Alt+Shift+X.

**Start here:** [Chrome and provider setup](EXTENSION-SETUP.md).

## Choose a provider

Groq is also available in Settings → Model provider → **Groq (direct)**. Add the following to the backend `.env`, restart the server, and reload the extension:

```dotenv
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=qwen/qwen3.8-27b
```

Create a key in the [Groq console](https://console.groq.com/keys). The default is a preview vision model supporting both DOM text and screenshot input; availability and quotas depend on your Groq account. Override GROQ_MODEL with a compatible text/image model if needed. Groq calls go directly from the backend to Groq's chat-completions endpoint; its key never enters the panel. Requests accept `provider: "groq"`, use the same strict action/reference validation, retain screenshot policy and run limits, and never fall back to another provider. Missing credentials block Run and show setup instructions. See [Groq verification](qa/GROQ-PROVIDER-REVIEW.md).

Open Settings → Model provider in the installed extension. OpenRouter remains the initial default; Google Gemini (direct) uses Google's API without OpenRouter. Your choice is remembered and locked for the entire running task, including recovery and tab transitions. The panel displays the selected provider/model and names the data recipient in its screenshot and tab disclosures. Missing credentials or a backend connection error block starting tasks until resolved.

Keep credentials in the server `.env` file:

```dotenv
OPENROUTER_API_KEY=your_openrouter_key
OPENROUTER_MODEL=nvidia/nemotron-3.5-super-vl:free
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-3.8-flash
```

Only the selected provider's key is required. Existing keys and RELAY_EXTENSION_ID remain unchanged. Get a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), restart the local server, then reopen Settings to refresh availability. “Ready” indicates that credentials are configured, not that remote quota or connectivity has been verified. Gemini has separate quotas and account/model availability; direct access is not unlimited or guaranteed free. A failed request never triggers provider fallback or automatic retry.

All providers receive the same task, current DOM, allowed references, history and applicable screenshots, and all use the same strict command and safety checks. `POST /api/llm/script` accepts optional `provider: "openrouter" | "gemini" | "groq"`; omission preserves OpenRouter. `GET /api/llm/config` exposes only provider names, configured model IDs and credential-availability booleans to the configured extension origin. A read-only POST alias is used by the panel because Chrome can omit Origin on extension GET requests; requests without the exact configured origin remain rejected. No additional Chrome permissions are needed. See [provider verification](qa/GEMINI-PROVIDER-REVIEW.md).

The extension captures the active page, sends the latest filtered snapshot, original task and execution history to the selected provider, then validates and dispatches exactly one supported ClickFlow command. It repeats with fresh context until the model reports done or blocked, an error occurs, the user stops, or ten commands have run. The panel retains command history; both consoles show each DOM snapshot and raw model response. The page remains the source of truth for whether the task succeeded.

Empty snapshots wait up to ten seconds for controls. Unknown references and stale targets rejected before dispatch can trigger two fresh-DOM replans, within a thirteen-model-call limit. Dispatched or uncertain commands are never replayed. DOM diagnostics explain suppression, offscreen controls, clipping, modal exclusion and output-budget omissions.

Editing supports native text fields and standard plain-text contenteditable hosts using actions advertised on each snapshot row. ClickFlow verifies replacement text locally after settling, without another model call. If the change is reverted, detached or unconfirmed, it stops with an unconfirmed edit instead of replaying it. Unsupported action/target combinations rejected before focus can use adaptive recovery. See `/tests/compose-demo.html` for a local draft fixture with no send action and `/tests/editing.html` for browser checks.

## Adaptive recovery and observations

Advanced form commands include `relay.appendText("e1", "more text");`, `relay.setValue("e2", "2.5");` for native number/range controls, `relay.choose("e3");` for native radios, and `relay.scrollIn("e4", "right", 500);` for advertised panels. Appended text is limited to 2,000 supplied characters and verified locally. Numeric values must satisfy the control’s bounds and step. Targeted scrolling reports whether it moved. `relay.waitFor("e5", "enabled", 3000);` observes an existing control for 500–5,000ms, with Stop available. Supported conditions are enabled, checked, unchecked, selected, expanded, collapsed, empty and filled. Each wait consumes one command. The original one-argument wait remains an immediate visibility check. `/tests/editing.html` contains repeatable local checks for these capabilities.

Website navigation accepts leading requests such as “Open docs.example.com/guide,” “Open Support Portal,” and “Open the help link in a new tab.” Bare domains use HTTPS. Unknown or ambiguous names pause for an address or destination choice. The optional Remember checkbox saves the name on this device, and Settings → Saved websites lets you edit or remove it. Gmail, YouTube and GitHub are supplied as initial familiar names. Explicit new-tab requests permit one separate tab, including when the site is already open. Ordinary requests reuse matching tabs. Tab actions must be enabled in the installed extension.

Every recovery settles and captures fresh DOM before choosing its inputs. The first recovery is DOM-only for unknown references, detached targets, snapshot/document changes before dispatch, unsupported actions and unknown/unavailable tabs. `TARGET_CHANGED`, `MODEL_BLOCKED` and `NO_PROGRESS` use fresh DOM plus a screenshot. A changed dialog or increased occlusion upgrades a first DOM recovery to visual; the second and final recovery is always visual. Initial requests and completed tab transitions keep their existing screenshot requirement. A required image failing capture stops the task without silently falling back to DOM-only.

New recovery requests add `attempt: 1 | 2`, `inputMode: "dom" | "visual"` and `dispatchState: "not_dispatched"` to the existing `{code, message, action}` context. The backend enforces the same policy as the controller. DOM-only recovery omits `screenshot`; visual recovery requires one. Legacy three-field recovery requests remain supported and require a screenshot. The rejected proposal is separate from earlier dispatched/unconfirmed history. Recovery never authorizes replay, bypasses confirmation or retries provider failures/malformed output.

Optional `observation` contains `{events, details, lastAction}`. Events describe initial observation, document/URL changes, dialogs, validation errors, status messages, visible control sets, other context, increased occlusion or no filtered change. Details contain at most six current dialog/error/status snippets of 100 characters each. `lastAction` is none, dispatched, unconfirmed or edit_verified and must agree with history. A verified edit describes only that text replacement. Semantic comparisons resolve references/profiles and inline/shared descriptions without rewriting quoted page text. Only the preceding derived observation is retained locally and cleared when the run ends; old DOM snapshots, local identities, field contents, document IDs, approval data and images are not added to this context. Page messages remain untrusted, and comparisons are a bounded heuristic rather than proof of causes or completion.

The panel shows **Refreshing DOM**, **Capturing recovery screenshot** and **Replanning**, and lists the input mode beside each recovery. Panel and target-page consoles log Request diagnostics with input mode, DOM/observation characters, history length, decoded screenshot bytes and complete backend JSON request bytes. These are counts, not image payloads or model token estimates. Existing fresh-DOM and exact raw-response logs remain. The shared prompt consolidates repeated rules and includes tab-command instructions only when tab actions are enabled. Provider models, generation parameters, 120/125-second request deadlines and the two-recovery/ten-dispatch/thirteen-call limits are unchanged.

`/tests/adaptive-recovery.html` checks the policy against actual local DOM changes without a provider or image capture. `/tests/recovery-demo.html` provides a replaceable Finish button for installed-extension checks. Synthetic benchmark results and verification gaps are documented in `qa/ADAPTIVE-RECOVERY-REVIEW.md`.

## Confirmation before consequential actions

Reload the extension after updating. Sending, deleting, publishing and purchasing pause at **Awaiting confirmation** when either the model or local DOM classifier identifies the action. Review the actual website's recipients/content, deletion targets, post details or totals, then choose the category-specific confirmation button. The card shows the page title/origin, target, proposed command and model explanation. It does not extract or verify complete transaction details. Ordinary actions, including recognized search submissions, remain automatic.

The model contract now accepts `{ "status": "needs_confirmation", "action": "relay.click(\"e4\");", "reason": "Send the prepared message." }`. The extension sends `confirmationSupported: true`; older clients omit it or send false and cannot request approval. `confirmationAvailable` means the host can ask the user, never that approval exists. All providers use the same rules. Browser-tab commands cannot serve as transaction approvals; activate the action on its destination page. Consequential double-clicks are rejected.

Approval is private, single-use and bound to the exact run/tab/document/snapshot/command/original element. The page runtime compares local form/dialog details (document fallback), including field values, selections, checked states and editable text. This comparison and the approval identifier stay out of model requests, logs and storage. A changed page or details stops the task and requires a new review. Changing unrelated text within the fallback scope can also conservatively invalidate review. Approval expires after five minutes; Cancel, Stop, navigation, page-access loss, tab/window changes and panel closure invalidate it. No model requests or recovery attempts occur while waiting, and the provider remains locked.

Approval is consumed before events or mutation and authorizes one dispatch only. After dispatch ClickFlow observes fresh context; uncertain actions are never replayed. A dispatched Send click is not verified delivery. Confirmation does not add browser permissions or authority beyond the original task. The model/DOM classifier uses labels, destinations and native submission behavior, including Enter and non-search form submission. It is heuristic: unrecognized website effects can escape detection. Use the actual website to review consequential details.

Synthetic checks: `/tests/confirmation.html` runs the runtime suite; `/tests/confirmation-panel.html` exercises the real panel UI with a mock controller; `/tests/confirmation-demo.html` provides local send/delete/publish/purchase counters with no external submission. Real messages, deletion, publishing and purchases require separate task-specific authorization and are not part of validation.

## Local preview

Use Node.js 22.9 or newer. From this folder:

```sh
npm run dev
```

Open `http://127.0.0.1:3000`. The localhost panel is a UI preview; active-tab automation runs through the installed Chrome extension. The extension's backend connection uses port 3000. Stop an old preview before starting the updated server.

The server loads optional `.env` configuration: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (default `nvidia/nemotron-3.5-super-vl:free`), `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.8-flash`), and `RELAY_EXTENSION_ID`. Copy `.env.example` to `.env` to configure it. A populated `.env` must not be shared or packaged with the extension.

The first request of each task includes an in-memory JPEG of the visible webpage viewport. Successful tab transitions and visual recovery requests receive a matching fresh screenshot; DOM-only recovery and ordinary same-tab continuations remain text-only. Images are resized to a maximum 1,280-pixel longest edge and limited to 1 MiB; ClickFlow does not log or save them. Screenshot capture failure or a tab/document/viewport/scroll change during image capture stops the task before generation. The existing thirteen-model-call and ten-dispatch limits remain, with at most thirteen planned image-bearing requests.

## Optional tab actions

Reload the unpacked extension after updating. Click **Enable tab actions** in its panel to request optional `tabs` permission. Chrome labels this permission “Read your browsing history”; ClickFlow requests `tabs`, not the separate `history` API. The disclosure explains that current-window tab titles and origins are sent to the selected provider. Denying or disabling this feature keeps single-tab mode. Discovery permission does not grant website access; no broad website hosts are requested. The window-global panel preserves the running task across requested transitions.

The model can request `relay.switchTab("t2");` or `relay.openTab("https://example.com/");`. Each uses one command. Each request gets up to fifty current-window HTTP(S) tab descriptors with snapshot-local `t` references, capped titles, origins and active state. Actual Chrome IDs and full tab URLs stay local to the inventory. History records the dispatched destination URL. Open destinations must come from an explicit HTTP(S) URL in the original task or an included current DOM link; references, link provenance, window membership and destination availability are checked again before dispatch. Duplicate destinations must use switching. Credentials in URLs, incognito, restricted pages, cross-window actions, closing tabs and navigating existing tabs are unsupported.

If a destination lacks page access, the panel shows **Awaiting page access**. Click ClickFlow's toolbar icon on that exact destination to resume; no model request runs during the wait. Stop remains available. Unexpected tab/window changes, closure, cancellation or permission revocation stop the task. A created tab with failed or uncertain activation is recorded as unconfirmed and is never opened again automatically. Unknown/stale tab references share the existing two-recovery budget.

Try `/tests/tabs-start.html` and `/tests/tabs-destination.html` in the same Chrome window. With both pages open, ask “Switch to the ClickFlow tab destination tab and click Finish demo.” With the destination closed, ask “Open http://127.0.0.1:3000/tests/tabs-destination.html in a new tab and click Finish demo.” Authorize the destination from the toolbar if prompted. These fixtures perform no external actions.

## Demo and checks

- `/tests/large-page.html`: long reading page with twelve sections, search, practice forms and a help dialog. **Capture viewport** shows filtered text and diagnostics and logs the same snapshot in the Console without an LLM request. Access the latest local object through `window.clickFlowTestSnapshot`. Close the inspector before scrolling and recapturing; use **Capture dialog** to inspect the help modal. Character counts compare whole-document HTML with viewport-only filtered text, not equivalent text scopes or exact token counts.
- `/demo.html`: search form and Say hello button for trying model-generated tasks in Chrome.
- `/tests/actions.html`: real DOM command-runner checks.
- `/tests/extractor.html`: extractor checks and console output of the compact sample.

```sh
npm run check
npm test
```

The unit suite uses fixture responses for all providers and mocked Chrome APIs. No live provider API call is made by tests.

## Standalone extractor

Default captures are capped at **80 exposed viewport controls / 9,000 characters**. Overlay hit tests exclude covered controls; text-node clipping avoids collecting offscreen descendant text from visible wrappers. Names and descriptions retain their separate caps; HTML IDs stay local and are omitted from transmitted rows. Up to twenty optional context lines / 2,500 context characters fit within the total budget. Hidden associated labels may still supply a short accessible name for a visible control. The filter is a DOM-based approximation rather than screenshot analysis.

Repeated editing capabilities use `capability p1 editor=native actions=type,fill,clear,selectText,focus` with `profile=p1` on the relevant control rows only when this is strictly smaller than inline capabilities. A single field usually stays inline. Repeated exact descriptions can use one `description e1,e2 "Shared hint"` line. Capability definitions and shared short descriptions are mandatory control metadata: their complete size counts against the 9,000-character total, separate from the optional context allowance. No control can reference an omitted profile or description member. Profiles are snapshot-local metadata, never action targets. Older inline snapshots remain supported.

Standalone exact statuses Ready, Idle and Standing by are suppressed case-insensitively; associated statuses, alerts, loading messages and meaningful results remain. Forms, dialogs and fieldsets retain group context. Optional section/region groups remain when they explain focus, instructions/errors/relationships or repeated control names; redundant ancestor groups are removed. Intentional reductions are reported in `stats.compaction`, not as budget truncation. `/tests/compaction.html` runs the compaction checks and measures the small/form fixtures.

The active modal, otherwise the focused control's nearest dialog/form, defines the working area. Its controls, instructions and visible errors take priority over unrelated controls; final output remains in document order. Unused context allowance returns to controls. Named forms, sections and fieldsets list their included control references. Separate `state`, `error`, `description`, `instruction` and `relation` lines explain focus, invalid fields and exposed popup relationships. Context lines are not action targets and never register extra IDs. Closed dropdown inventories, iframe contents, offscreen text and editable contents remain excluded. The backend retains its 12,000-character acceptance ceiling for older clients.

`snapshot.stats` includes `workingArea` (kind/name or null), `candidateContext` and `omittedContext`, alongside visibility/budget diagnostics. Omitted context includes relationships whose endpoints were omitted. The local `snapshot.getControlIdentity(idOrElement)` returns an opaque identity string containing role/name/state/capabilities and the full local HTML ID, without mutable descriptions, profile names or focus/error context. Passing a DOM element for local revalidation does not register it as an actionable reference. The runtime compares structured local identity rather than compact row text and still resolves actions exclusively through the original snapshot's `getElement(id)` registry. It stops on replacement, changed identity, invisibility or disabled state. Exposed ARIA popup options are captured; browser-native popup menus without measurable DOM geometry cannot be inspected. See `/tests/context.html` for checks and `/tests/context-demo.html` for a synthetic form-and-popup draft flow with no external submission.

`/tests/viewport.html` checks occlusion, clipped text, shadows, scrolling and compact budgets. The console reports `occluded` alongside existing rejection reasons. Smaller snapshots reduce text-token use; provider request-count quotas, execution history, tab context and screenshot policy are unchanged.

The preview loads `dom-extractor.js`. Load that script in another document, or use it through the extension's isolated content world:

```js
const snapshot = RelayDOM.capture({ maxElements: 80, maxChars: 9000 });
console.log(snapshot.text);
console.log(snapshot.stats);
const element = snapshot.getElement('e1');
```

[DOM-EXTRACTOR.md](DOM-EXTRACTOR.md) describes the extractor API, limits and iframe/shadow boundaries. Snapshot IDs map to actual elements in memory, with no added page attributes. The extractor performs reads only; the separate command runner performs actions.

## Automatic continuation

After reloading ClickFlow, open Settings and select **Enable automatic continuation** to request optional all-websites access. Chrome’s approval is required. With this enabled, new task destinations continue in the same side panel after loading with fresh DOM and screenshot context. Optional tab discovery remains separate. Without automatic access, click the toolbar icon on a destination when ClickFlow pauses for page access. Disabling the setting removes its optional grant.
