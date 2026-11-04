# ClickFlow — Browser assistant

Previously named Relay. Existing `relay.*` commands, `RelayDOM`/`RelayPage`/other runtime globals, `RELAY_EXTENSION_ID`, local preferences and script filenames remain compatible. Historical QA evidence retains the name shown when it was recorded.

A loadable Chrome side-panel extension, a compact DOM extractor, and a local model proxy supporting OpenRouter, direct Google Gemini and direct Groq. No runtime package dependencies or build step.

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

Editing supports native text fields and standard plain-text contenteditable hosts using actions advertised on each snapshot row. ClickFlow verifies replacement text locally after settling, without another model call. If the change is reverted, detached or unconfirmed, it stops with an unconfirmed edit instead of replaying it. Unsupported action/target combinations rejected before focus can use screenshot-assisted recovery. See `/tests/compose-demo.html` for a local draft fixture with no send action and `/tests/editing.html` for browser checks.

## Local preview

Use Node.js 22.9 or newer. From this folder:

```sh
npm run dev
```

Open `http://127.0.0.1:3000`. The localhost panel is a UI preview; active-tab automation runs through the installed Chrome extension. The extension's backend connection uses port 3000. Stop an old preview before starting the updated server.

The server loads optional `.env` configuration: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (default `nvidia/nemotron-3.5-super-vl:free`), `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.8-flash`), and `RELAY_EXTENSION_ID`. Copy `.env.example` to `.env` to configure it. A populated `.env` must not be shared or packaged with the extension.

The first request of each task includes an in-memory JPEG of the visible webpage viewport. Successful tab transitions and each of up to two recovery attempts also receive a matching fresh screenshot. Ordinary same-tab continuations remain text-only. Images are resized to a maximum 1,280-pixel longest edge and limited to 1 MiB; ClickFlow does not log or save them. Screenshot capture failure or a tab/document/viewport/scroll change stops the task before generation. At most thirteen captures occur per run, within thirteen model calls and ten dispatched commands.

## Optional tab actions

Reload the unpacked extension after updating. Click **Enable tab actions** in its panel to request optional `tabs` permission. Chrome labels this permission “Read your browsing history”; ClickFlow requests `tabs`, not the separate `history` API. The disclosure explains that current-window tab titles and origins are sent to the selected provider. Denying or disabling this feature keeps single-tab mode. Discovery permission does not grant website access; no broad website hosts are requested. The window-global panel preserves the running task across requested transitions.

The model can request `relay.switchTab("t2");` or `relay.openTab("https://example.com/");`. Each uses one command. Each request gets up to fifty current-window HTTP(S) tab descriptors with snapshot-local `t` references, capped titles, origins and active state. Actual Chrome IDs and full tab URLs stay local to the inventory. History records the dispatched destination URL. Open destinations must come from an explicit HTTP(S) URL in the original task or an included current DOM link; references, link provenance, window membership and destination availability are checked again before dispatch. Duplicate destinations must use switching. Credentials in URLs, incognito, restricted pages, cross-window actions, closing tabs and navigating existing tabs are unsupported.

If a destination lacks page access, the panel shows **Awaiting page access**. Click ClickFlow's toolbar icon on that exact destination to resume; no model request runs during the wait. Stop remains available. Unexpected tab/window changes, closure, cancellation or permission revocation stop the task. A created tab with failed or uncertain activation is recorded as unconfirmed and is never opened again automatically. Unknown/stale tab references share the existing two-recovery budget.

Try `/tests/tabs-start.html` and `/tests/tabs-destination.html` in the same Chrome window. With both pages open, ask “Switch to the ClickFlow tab destination tab and click Finish demo.” With the destination closed, ask “Open http://127.0.0.1:3000/tests/tabs-destination.html in a new tab and click Finish demo.” Authorize the destination from the toolbar if prompted. These fixtures perform no external actions.

## Demo and checks

- `/demo.html`: search form and Say hello button for trying model-generated tasks in Chrome.
- `/tests/actions.html`: real DOM command-runner checks.
- `/tests/extractor.html`: extractor checks and console output of the compact sample.

```sh
npm run check
npm test
```

The unit suite uses fixture responses for all providers and mocked Chrome APIs. No live provider API call is made by tests.

## Standalone extractor

Default captures are capped at **80 exposed viewport controls / 6,000 characters**. Overlay hit tests exclude covered controls; text-node clipping avoids collecting offscreen descendant text from visible wrappers. Names, descriptions and DOM IDs have separate caps, with at most eight context lines / 600 characters. Hidden associated labels may still supply a short accessible name for a visible control. Local registry bindings and editing capabilities remain intact. The filter is a DOM-based approximation rather than screenshot analysis.

`/tests/viewport.html` checks occlusion, clipped text, shadows, scrolling and compact budgets. The console reports `occluded` alongside existing rejection reasons. Smaller snapshots reduce text-token use; provider request-count quotas, execution history, tab context and screenshot policy are unchanged.

The preview loads `dom-extractor.js`. Load that script in another document, or use it through the extension's isolated content world:

```js
const snapshot = RelayDOM.capture({ maxElements: 80, maxChars: 6000 });
console.log(snapshot.text);
console.log(snapshot.stats);
const element = snapshot.getElement('e1');
```

[DOM-EXTRACTOR.md](DOM-EXTRACTOR.md) describes the extractor API, limits and iframe/shadow boundaries. Snapshot IDs map to actual elements in memory, with no added page attributes. The extractor performs reads only; the separate command runner performs actions.
