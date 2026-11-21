# Run ClickFlow with OpenRouter, Google Gemini, or Groq

ClickFlow includes a Manifest V3 Chrome extension and a local Node server. It captures the active page's filtered DOM, asks the selected provider for one action, validates and dispatches it, then captures fresh context before the next request. The local preview still shows the earlier UI demonstration.

## 1. Build and load the extension

In the project folder, run `npm ci` followed by `npm run build`. The build packages the side panel and its execution runtime. For an existing installation loaded from this project folder, rebuild and click **Reload** on its extension card to preserve its ID. For a new installation, load the packaged folder below.

1. Open **Google Chrome** and enter `chrome://extensions` in its address bar.
2. Turn on **Developer mode** at the top right.
3. Click **Load unpacked**.
4. Select the packaged extension folder.

   ```text
   /Users/kaustubhhiwanj/Documents/Codex/2026-10-29/i-x20/outputs/ClickFlow/dist/clickflow
   ```

5. Copy the **ID** displayed on the ClickFlow extension card. It is 32 lowercase letters.
6. Open Chrome's extensions menu and pin ClickFlow for easy access.

The Codex in-app browser is useful for the local fixtures, but the unpacked extension must be loaded in Google Chrome.

Open **Settings**, choose a provider, paste its API key under the selector and select **Save on this device**. The default build connects to the ClickFlow Worker.

For Groq, choose **Groq**, save your Groq API key, and select **Test connection**. Hosted installations need a Worker version that supports Groq. Deploy the updated Worker before distributing the new extension. Set `GROQ_MODEL` on the Worker to override the default with a Groq model that supports both images and JSON object mode.

## 2. Configure the optional local server

To use Groq with the local server, set `GROQ_API_KEY` in `.env`. Set `GROQ_MODEL` if you need to override `qwen/qwen3.8-27b`.

For the local-server workflow below, run `npm run build:local` and load `dist/clickflow-local` in Chrome.


For direct Gemini, add these variables to your existing `.env`, preserving your OpenRouter key and extension ID:

```dotenv
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-3.8-flash
```

Create the key in [Google AI Studio](https://aistudio.google.com/apikey). After restarting the backend and reloading ClickFlow, open Settings → Model provider → Google Gemini (direct). Settings reads only provider/model metadata and whether keys exist; keys never enter the extension. It refreshes on startup and whenever Settings opens. If a key is missing, set it, restart the backend and reopen Settings. A connection failure disables Run until provider metadata loads. The localhost panel remains a UI preview.

OpenRouter stays the default until you choose another provider. The selection is remembered locally and locked while a task runs, including access waits. There is no automatic provider fallback or retry. Google Gemini uses its own quota and account access; selecting it does not imply unlimited or free inference. GEMINI_MODEL can override the default with a text/image-capable Gemini model.

The backend uses Google's `generateContent` REST API with header-only credentials, the shared system instruction, structured JSON output and inline JPEG parts when required. All three providers pass through the same response, reference and action validation. Blocked, truncated, non-text, malformed or invalid responses do not execute. Errors identify Google Gemini or OpenRouter as appropriate. Request deadlines remain 120 seconds server-side and 125 seconds in the extension.

`GET /api/llm/config` returns `{providers:[{id,name,model,configured},...]}` only to the configured extension origin. Chrome may omit Origin on extension GET requests, so the panel uses a read-only POST alias with the same strict origin restriction. Neither API keys nor raw environment data are returned. `POST /api/llm/script` accepts optional provider (`openrouter` or `gemini`), defaulting to OpenRouter for older clients. No browser host permissions or runtime dependencies are added.

Use Node.js 22.9 or newer. For a first-time setup, create the environment file only if it does not already exist.

Open Terminal and run:

```sh
cd /Users/kaustubhhiwanj/Documents/Codex/2026-10-29/i-x20/outputs/ClickFlow
test -f .env || cp .env.example .env
```

Create an API key in [OpenRouter](https://openrouter.ai/settings/keys). Open `.env` in your editor and fill in:

```dotenv
OPENROUTER_API_KEY=your_actual_openrouter_api_key
OPENROUTER_MODEL=nvidia/nemotron-3.5-super-vl:free
RELAY_EXTENSION_ID=the_id_copied_from_chrome
```

The `.env` file is ignored by Git and is not served by the local HTTP server. The API key is loaded by Node and sent to OpenRouter in its authentication header; the extension receives only a generated script or an error. Never share the populated `.env` or include it when distributing the extension folder.

If your old preview is running, stop it with **Control+C** in its Terminal window. Start the updated server:

```sh
npm run dev
```

Keep this Terminal running. The extension connects specifically to `http://127.0.0.1:3000`; leave the default port at 3000 for extension use. Restart the server whenever you change `.env`.

## 3. Try a search

1. In **Google Chrome**, open `http://127.0.0.1:3000/demo.html`.
2. Click the **ClickFlow toolbar icon** while this tab is active. The side panel opens. Enter your task there.
3. In ClickFlow's composer, enter **Search for wireless headphones.**
4. Send the task. Each step shows **Reading page → Generating action → Running**. Use **Stop task** to cancel.
5. The demo should show **Searched for: wireless headphones** after the search field is filled and the Search button is clicked.
6. For a button-only example, ask **Click the Say hello button.** The demo should show **Hello from ClickFlow! The button received a click.**

The panel retains the full command history and shows **Model reports complete** when the model judges the observed task complete. This is a model assessment, not an independent guarantee. A lost dispatch result after navigation is recorded as unconfirmed and is never automatically retried.

## 4. Use another page

Open a regular HTTP/HTTPS page, click the ClickFlow toolbar icon on that tab, and ask for a specific visible search or button action. Each request sends the original task, latest viewport-visible context and prior dispatched commands with labels, outcomes and URLs. Old DOM snapshots are not resent. Entered field values are omitted by the extractor, but text supplied in commands is retained in execution history.

Chrome's `activeTab` access is granted by the toolbar click. Same-tab navigation continues when access remains available; loss of access stops the run and requires another toolbar click. Unexpected user tab switches stop the run. With optional tab mode enabled, model-directed switches preserve it and await an exact-destination toolbar grant if needed. Chrome internal pages, the Chrome Web Store, PDFs, and other restricted pages may reject injection.

The page must remain active while OpenRouter is generating the script and while the commands execute. The snapshot's DOM references stay in the target document's isolated content world; they are never serialized to OpenRouter.

## Script contract

OpenRouter returns one step decision, using references from the current snapshot:

```json
{"status":"continue","action":"relay.type(\"e1\", \"wireless headphones\");","reason":""}
```

- Exactly one command per continue response, at most 4,000 command characters. At most ten dispatched commands and thirteen model calls per run, including up to two recovery replans.
- Double-quoted JSON strings, with a semicolon after every statement.
- done and blocked require an empty action. blocked requires a reason; reasons are limited to 500 characters.
- Type/fill replace plain text in supported native text/search/email/url/tel inputs, textareas and standard contenteditable hosts; at most 2,000 characters per command. Use only editing actions advertised on the target's snapshot row.
- No loops, selectors, extra functions, comments, Markdown, arbitrary JavaScript, `eval`, or generated functions.
- Each action is parsed and its target validated before anything is changed, including after focus handlers run.
- Commands are tied to the captured snapshot, tab and Chrome document ID. Unknown references, detached/changed targets and pre-dispatch document changes can trigger up to two fresh-DOM replans. Rejected actions are not recorded as completed. Disabled/readonly controls cannot be operated.
- After each dispatch, wait at least 500 ms and for 300 ms without DOM mutations, up to two seconds total. This does not guarantee all asynchronous work finished. Navigation may take up to 15 seconds. Each model request has a 120-second backend deadline; the extension allows 125 seconds for its response.
- No automatic provider retries and no replay of dispatched or uncertain commands. Repeated dispatched commands against the same target and unchanged filtered page stop the run. Cancellation prevents further commands and aborts pending requests.

DOM clicks and input/change events are synthetic. Some websites require trusted user events or have framework behavior that will need a later browser-automation layer. The runner cannot prove that a connected node still has the same server-side meaning when its visible identity is unchanged.

## Errors and troubleshooting

- **Page access unavailable:** click the ClickFlow toolbar icon on the target tab. Use a regular web page.
- **Cannot reach ClickFlow server:** start the updated server on port 3000.
- **Set RELAY_EXTENSION_ID:** copy the current ID from `chrome://extensions`, save `.env`, and restart the server.
- **Origin not authorized:** the server's extension ID and the loaded extension's ID must match.
- **OPENROUTER_API_KEY missing:** fill it in `.env`, then restart the server.
- **OpenRouter HTTP 400/403/404:** check the API key's access and `OPENROUTER_MODEL` in the OpenRouter dashboard.
- **Rate limit:** wait before manually trying again.
- **Invalid or incomplete script:** no commands execute. Try a clearer, smaller task.
- **Target changed / tab changed:** return to the desired page and submit a new task.

After changing extension source files, click **Reload** on its card in `chrome://extensions`, then reopen the panel. Existing injected runtimes are document-scoped; refresh the target page when updating the extension's runner code.

## Checks

Current DOM captures use the Balanced profile: at most 80 exposed viewport controls and 6,000 characters. Names are capped at 100 characters, descriptions/selection summaries at 60, DOM IDs at 80, and optional context at eight lines / 600 characters. Offscreen/clipped descendant text is filtered and covered controls are omitted using five-point hit testing through open shadow roots. Associated hidden labels can still identify visible controls. Inspect `occluded` in console rejection diagnostics and run `/tests/viewport.html` for regression checks. This is an approximate DOM visibility check; images, history and tab metadata still contribute their own request context. Reload the extension after updating its extractor.

Optional tab mode: after reloading the extension, click **Enable tab actions** in the panel and accept Chrome's optional permission prompt if you want this feature. Chrome labels it “Read your browsing history”; the extension requests tabs metadata access, not the separate history API. Current-window tab titles and origins will be sent to the selected provider, as named in the panel. Denial or **Disable tab actions** preserves single-tab operation. Chrome's [tabs permission](https://developer.chrome.com/docs/extensions/reference/api/tabs) provides discovery metadata, not DOM injection access. The [window-global side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) keeps the same task alive across requested switches.

For a local check, open `/tests/tabs-start.html` and `/tests/tabs-destination.html` in the same Chrome window. Ask “Switch to the ClickFlow tab destination tab and click Finish demo.” To test opening, close only your disposable destination fixture tab and ask “Open http://127.0.0.1:3000/tests/tabs-destination.html in a new tab and click Finish demo.” On **Awaiting page access**, click ClickFlow's toolbar icon on the exact destination; injection must succeed before the task resumes. Stop stays available, and no model calls run while waiting. Wrong-tab grants do not resume the run; unexpected tab/window changes, closure and permission revocation stop it.

The strict commands are `relay.switchTab("t2");` and `relay.openTab("https://example.com/");`. Tab references are fresh and local to the current inventory, which includes up to fifty eligible HTTP(S) tabs in the pinned window. Each descriptor is `{ref,title,origin,active}`; Chrome IDs and full tab URLs remain local to the inventory. Titles are capped at 160 characters. `navigationTargets` contains up to fifty canonical URLs (2,048 characters each) derived from explicit original-task URLs and captured links, whose provenance is rechecked before opening. `contextChange` is `switchTab` or `openTab`, requires matching preceding dispatched history and a fresh image, and does not reset history or budgets.

Unknown references (`UNKNOWN_TAB`) and closed/moved/navigated destinations (`TAB_UNAVAILABLE`) share the two pre-dispatch recovery attempts. Creation uses an inactive tab followed by activation of its exact ID. Partial creation/activation is unconfirmed and never replayed. Each transition consumes one of ten commands; there are at most thirteen model calls and thirteen screenshots including initial, transition and recovery images. No incognito, restricted schemes, credential-bearing URLs, guessed destinations, cross-window control, closing tabs or arbitrary URL navigation in existing tabs. Same-tab follow-ups stay text-only. An ordinary task continues when the panel closes. Closing the panel during a pending approval stops the run.

```sh
npm run check
npm test
```

`npm test` uses fixture responses for all providers and mock Chrome APIs, without calling any provider. It covers parser rejection, server request/response handling, origin restriction, timeouts, tab/document changes and partial dispatch reporting.

For real DOM checks, open `http://127.0.0.1:3000/tests/actions.html` and click **Run action checks**. For the extractor suite, open `/tests/extractor.html` and click **Run extractor tests**. `/tests/loop.html` automatically checks fresh references after rerendering and bounded settling waits.

Latest provider checks are in `qa/GEMINI-PROVIDER-REVIEW.md`. Earlier tab-action checks are in `qa/TAB-ACTIONS-REVIEW.md`. Earlier editing checks are in `qa/EDITING-SUPPORT-REVIEW.md`: 27 automated tests and 68 browser checks pass. An installed-extension compose test was interrupted before running and remains pending. No real Gmail draft was edited or sent. Earlier screenshot-recovery checks are in `qa/VISUAL-RECOVERY-REVIEW.md`; installed-extension local search and live YouTube extraction checks are in `qa/RELIABLE-CAPTURE-REVIEW.md`. Older review files describe prior verification states.

## Expanded command compatibility

The parser and runner also support fill, clear, doubleClick, focus, selectText, native checkbox check/uncheck, native selectOption, synthetic hover, page scroll, current-visibility waitFor, and a limited set of keyboard commands. The exact supportedActions and supportedKeys are passed alongside the snapshot in executorCapabilities. Optional current-window switching/opening is described above. Clipboard operations, arbitrary URL navigation in existing tabs, closing tabs, uploads and drag-and-drop remain unavailable. Synthetic keyboard/hover handling does not reproduce every native browser behavior.

The system prompt now plans one action at a time from current context and history. Restart the backend, reload the extension, and refresh the target document to replace a previously injected runtime.

## Page recovery commands

- `relay.waitForPage("changed", 5000);` observes the visible snapshot and URL. Use `"settled"` for a stable visible snapshot or `"overlayGone"` when ClickFlow detects a dialog or viewport-blocking mask. The timeout is 500–5,000 ms.
- `relay.findControl("Load more", "button", 3);` checks the current viewport for an exact accessible name and role, then scrolls the active area down at most three times. ClickFlow records a match, ambiguity, or the reason it stopped. Any follow-up uses a fresh snapshot.
- `relay.back();` is available after ClickFlow observes an eligible same-origin link transition in the current tab. It targets the exact recorded history entry once and checks where Chrome lands before continuing.

The optional request field `pageRecovery: {back, overlay}` enables these capabilities for updated clients. A recognized blocking overlay can be observed even when the snapshot has no actionable controls.

## LLM response format

The model now returns exactly one JSON object, such as:

```json
{"status":"done","action":"","reason":"The page shows search results for headphones."}
```

Requests are `{provider?, task, snapshotId, snapshotText, history, screenshot?, recoveryContext?, tabs?, activeTabRef?, navigationTargets?, contextChange?, pageRecovery?}`. provider is openrouter, gemini, or groq and defaults to openrouter. The initial request, visual recoveries, and successful tab transitions include a fresh JPEG data URL. DOM-only recoveries and ordinary same-tab continuations use text. History entries are `{command, target, outcome, url}`, with outcome dispatched or unconfirmed, limited to ten entries. Recovery context is `{code, message, action}` for an action rejected before dispatch; it never appears as completed history. The backend derives availableReferences from real snapshot control lines and includes them in the model payload. The local endpoint returns `{snapshotId, status, action, reason, rawResponse}`. Backend and extension validate the step schema and reference membership. Invalid references return HTTP 422 with code UNKNOWN_REFERENCE; snapshots without controls return NO_CONTROLS before calling the provider unless enabled tab mode has another eligible tab or an allowed navigation target. Malformed JSON, extra keys in the model response, invalid statuses and unsupported or multiple commands are rejected. A completed model response that fails decision validation can use one of the two shared recovery attempts. Each correction uses the same provider and fresh DOM context without an image or the rejected response. Both consoles log each fresh DOM, diagnostics and exact raw assistant response labeled by step.

Unless eligible tab planning is available, an empty-control snapshot triggers recapture every 500 ms for up to ten seconds. The panel shows Waiting for page controls. If no controls appear, ClickFlow stops with diagnostics and visible iframe boundaries. Visual recovery shows Capturing recovery screenshot followed by Replanning. The screenshot supplements current DOM references. Each visual recovery uses a fresh image.

## Editing capabilities and local verification

The extractor and executor share `RelayDOM.getCapabilities(element)`. Editable rows identify `editor=native`, `editor=contenteditable` or `editor=unsupported` and their supported editing actions. Native editable comboboxes retain empty/filled state. Roles alone do not grant editability, and inline editable descendants are not duplicate targets.

For standard contenteditable hosts, type/fill replace the entire host as plain text (text nodes and line breaks), clear removes its text and selectText uses Selection/Range. Rich formatting is not preserved. Hosts containing noneditable islands or embedded interactive controls are not replaceable. Readonly and disabled fields cannot be edited. Advanced framework editors and trusted-input requirements remain unsupported.

Before changing text, ClickFlow focuses/revalidates the target and dispatches cancelable beforeinput. A canceled event stops the edit. Accepted replacements emit bubbling/composed input events; native fields also retain change events. Once focus or page event handling begins, failures do not trigger automatic replay.

After settling, ClickFlow checks the requested replacement against local DOM text without another model call. It normalizes line endings, keeps actual field contents out of verification results/errors and marks successful edits “text verified.” If the node disappears, navigation interrupts verification or text does not persist, the edit is recorded as unconfirmed and the task stops with “Text change could not be verified.” This verifies local text persistence, not the whole task or a framework's internal model state.

Unsupported action/target combinations rejected before focus use code UNSUPPORTED_ACTION and can consume the existing two screenshot-assisted recovery attempts. The model must choose another supported current target or remain blocked; recovery adds no authority. The `{status, action, reason}` response and four-field backend history entries remain unchanged.

Open `/tests/editing.html` for browser checks. `/tests/compose-demo.html` has recipient, subject and contenteditable body fields with no send action or network submission. Test with: “Prepare a draft for test@example.com, subject Test, body Hello from ClickFlow. Do not send.” Real Gmail draft checks require separate authorization; sending restrictions are unchanged.

## Initial and recovery images

Screenshot-assisted recovery covers unknown references, pre-dispatch detached/changed targets or documents, model-reported blocked decisions (MODEL_BLOCKED), and rejected repeats on an unchanged page (NO_PROGRESS). All cases share two recovery attempts per task. Recovery context carries the rejected proposal and failure reason, while completed/uncertain history remains unchanged. Persistent recovery-attempt details are shown in the panel.

If ambiguity, missing information, unavailable confirmation or unsupported controls remain unresolved, the model must remain blocked. Recovery adds no authority and does not independently verify completion. Provider/network errors, blocked or truncated provider output, cancellation, unexpected tab switches, lost access outside an authorized transition, failed image capture, and errors after execution may have started do not trigger another attempt. Dispatched and uncertain actions are not replayed and the repeat guard is never cleared.

For a synthetic installed-extension check, open `/tests/recovery-demo.html`. Prepare the task “Click the Finish button,” press Start changes on the page, and immediately run the task in ClickFlow. The button is replaced for five seconds and then stabilizes, allowing a detached-reference failure followed by visual recovery. Pause changes can stop replacements manually. Timing can affect whether a recovery is necessary; automated tests deterministically cover success and exhaustion paths.

The selected provider is pinned for every step. OpenRouter defaults to Nemotron 3.5 Super VL free; direct Google Gemini defaults to gemini-3.8-flash. Groq defaults to `qwen/qwen3.8-27b`. ClickFlow shows **Capturing screenshot** on the first step. Chrome captures only the visible webpage viewport through the existing activeTab permission. The image is resized without enlarging small images, keeping its aspect ratio and a maximum 1,280-pixel longest edge, then encoded as JPEG at 70% quality. Images over 1 MiB are rejected; API requests are limited to 2 MiB. The backend validates canonical base64 encoding, JPEG boundary markers and byte size. The provider performs image decoding.

Captured screenshots are neither persisted nor console-logged, added to history, or reused on subsequent requests. They show all visible page content, including visible field values that the DOM extractor omits. Recovery observations include a fresh current screenshot as well as DOM and history; ordinary same-tab continuation steps use current DOM and history alone. Successful tab transitions also require a matching fresh screenshot. Images supplement identification; actions still require current ClickFlow references, never screenshot coordinates. If capture fails or the tab, document, URL, viewport or scroll position changes during capture/preparation, the task stops before calling the model.

Reload the extension, restart the backend, and refresh the target page after upgrading. Tab mode requests optional tabs permission from the panel control; single-tab mode needs no additional permission. The selected provider's server-side key is used. Open `/tests/screenshot.html` for real-browser JPEG preparation checks. Provider availability depends on your OpenRouter account and model routing; HTTP 404 prevents execution and should be checked against account access/model availability.

Restart the local server, reload the extension and refresh the target page after this change. Legacy action-only model responses are no longer accepted by the backend or orchestration loop; the low-level batch parser remains available for standalone runtime checks.

## Side panel and task lifetime

Click the toolbar icon to open ClickFlow and authorize the active page. The side panel contains the composer, progress, history, Stop, confirmation cards, destination questions and Settings. No floating interface is injected into websites.

The background controller owns one task. Opening the panel restores its current progress. Earlier results survive a worker interruption, and uncertain commands are never replayed. Closing the panel during a pending approval stops the run; reopen it to inspect the partial results. Use Alt+Shift+X to stop when the panel is closed.

Provider keys remain in the backend. Screenshots and private approval data stay outside session checkpoints. Preferences and saved destinations use local extension storage.

## Choose a website during a task

With **Tab actions** enabled, ClickFlow can use a website or tab named in your task. If the current site cannot perform an unnamed task, ClickFlow can suggest a destination. Review the exact address, select an open tab, enter a different address, or cancel. ClickFlow resumes the original task after the tab opens and asks separately before consequential actions.

## Automatic continuation across website tabs

Open Settings and select **Enable automatic continuation**, then accept Chrome’s all-websites permission prompt. This optional setting starts disabled. Tab discovery remains a separate permission and setting. When enabled, a destination opened by ClickFlow loads and continues in the same side panel with fresh DOM and screenshot context. In bot mode, the floating bot follows the active website tab and carries your shared draft. ClickFlow attaches only to activated pages and task destinations. Click the toolbar icon to reopen a bot you hid on a tab.

Disable automatic continuation in Settings to remove that optional access. Without it, a new destination can pause at **Awaiting page access**. Click ClickFlow’s toolbar icon on that exact tab to grant access and resume. Stop and Alt+Shift+X remain available while waiting.

The controller waits for the page to load and checks DOM access before continuing. Loading and connection failures preserve partial history and never reopen the destination. To check across origins locally, start on http://127.0.0.1:3000/tests/tabs-start.html and ask “Open http://localhost:3000/tests/tabs-destination.html in a new tab and click Finish demo.” The hostnames represent separate origins.

## Voice input

In the hosted extension, click the microphone and grant Chrome access. Speak your task, then click **Stop recording**. On macOS, you can also hold **⌥ Option + ⌘ Command** while the side panel or bot has focus and release either key to transcribe. Edit the transcript in the task box and send it when ready. If the floating bot asks for access, choose **Enable microphone**, allow access in the ClickFlow tab, and return to the bot. The bot records through ClickFlow’s own Chrome document.

Short clips are sent to the ClickFlow Worker and transcribed in English by Cloudflare Workers AI. Deploy the Worker with the `AI` and `VOICE_LIMIT` bindings. Transcription uses the Worker owner's Cloudflare quota, separately from the task model's API key.
