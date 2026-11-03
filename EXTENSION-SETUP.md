# Run Relay with OpenRouter in Google Chrome

Relay now includes a Manifest V3 Chrome extension and a local Node server. It captures the active page's filtered DOM, asks OpenRouter for a short script, validates the entire script, and dispatches its commands automatically. The local preview still shows the earlier UI demonstration.

## 1. Load the extension

1. Open **Google Chrome** and enter `chrome://extensions` in its address bar.
2. Turn on **Developer mode** at the top right.
3. Click **Load unpacked**.
4. Select this folder (the one containing `manifest.json`):

   ```text
   /Users/kaustubhhiwanj/Documents/Codex/2026-10-29/i-x20/outputs/browser-sidepanel
   ```

5. Copy the **ID** displayed on the Relay extension card. It is 32 lowercase letters.
6. Open Chrome's extensions menu and pin Relay for easy access.

The Codex in-app browser is useful for the local fixtures, but the unpacked extension must be loaded in Google Chrome.

## 2. Configure the local server

Use Node.js 22.9 or newer. No dependency installation is needed.

Open Terminal and run:

```sh
cd /Users/kaustubhhiwanj/Documents/Codex/2026-10-29/i-x20/outputs/browser-sidepanel
cp .env.example .env
```

Create an API key in [OpenRouter](https://openrouter.ai/settings/keys). Open `.env` in your editor and fill in:

```dotenv
OPENROUTER_API_KEY=your_actual_openrouter_api_key
OPENROUTER_MODEL=nvidia/nemotron-3.5-lightning:free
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
2. Click the **Relay toolbar icon** while this tab is active. Its side panel opens.
3. In Relay's composer, enter **Search for wireless headphones.**
4. Send the task. The panel shows **Reading page → Generating script → Running** and displays the actual generated script.
5. The demo should show **Searched for: wireless headphones** after the search field is filled and the Search button is clicked.
6. For a button-only example, ask **Click the Say hello button.** The demo should show **Hello from Relay! The button received a click.**

The panel reports **Commands dispatched**, which means the browser action methods ran. Check the page to verify the requested outcome. A final click may navigate away before its dispatch result returns; Relay reports that uncertainty instead of claiming success or retrying it.

## 4. Use another page

Open a regular HTTP/HTTPS page, click the Relay toolbar icon on that tab, and ask for a specific visible search or button action. The request sends your task and viewport-visible labels/context to OpenRouter. Entered field values are omitted by the extractor.

Chrome's `activeTab` access is granted by the toolbar click. A side-panel button does not grant access to a different tab. If you switch tabs or navigate to another origin, click Relay's toolbar icon again before submitting a new task. Chrome internal pages, the Chrome Web Store, PDFs, and other restricted pages may reject injection.

The page must remain active while OpenRouter is generating the script and while the commands execute. The snapshot's DOM references stay in the target document's isolated content world; they are never serialized to OpenRouter.

## Script contract

OpenRouter must return only these statements, using IDs from the captured snapshot:

```js
relay.type("e1", "wireless headphones");
relay.click("e2");
```

- At most ten commands and 4,000 output characters.
- Double-quoted JSON strings, with a semicolon after every statement.
- A click must be the final command. Multiple type commands may precede it.
- Type replaces text in native text/search/email/url/tel inputs and textareas; at most 2,000 characters per command.
- No loops, selectors, extra functions, comments, Markdown, arbitrary JavaScript, `eval`, or generated functions.
- The full batch is parsed and its targets validated before anything is changed. Targets are checked again before every command, including after focus handlers run.
- Detached, hidden, disabled, readonly, or changed targets stop execution. Scripts are tied to their original snapshot, tab and Chrome document ID.
- No automatic retries or multi-step agent loop. Submit a new task for a new snapshot.

DOM clicks and input/change events are synthetic. Some websites require trusted user events or have framework behavior that will need a later browser-automation layer. The runner cannot prove that a connected node still has the same server-side meaning when its visible identity is unchanged.

## Errors and troubleshooting

- **Page access unavailable:** click the Relay toolbar icon on the target tab. Use a regular web page.
- **Cannot reach Relay server:** start the updated server on port 3000.
- **Set RELAY_EXTENSION_ID:** copy the current ID from `chrome://extensions`, save `.env`, and restart the server.
- **Origin not authorized:** the server's extension ID and the loaded extension's ID must match.
- **OPENROUTER_API_KEY missing:** fill it in `.env`, then restart the server.
- **OpenRouter HTTP 400/403/404:** check the API key's access and `OPENROUTER_MODEL` in the OpenRouter dashboard.
- **Rate limit:** wait before manually trying again.
- **Invalid or incomplete script:** no commands execute. Try a clearer, smaller task.
- **Target changed / tab changed:** return to the desired page and submit a new task.

After changing extension source files, click **Reload** on its card in `chrome://extensions`, then reopen the panel. Existing injected runtimes are document-scoped; refresh the target page when updating the extension's runner code.

## Checks

```sh
npm run check
npm test
```

`npm test` uses fixture responses and mock Chrome APIs, without calling OpenRouter. It covers parser rejection, server request/response handling, origin restriction, timeouts, tab/document changes and partial dispatch reporting.

For real DOM checks, open `http://127.0.0.1:3000/tests/actions.html` and click **Run action checks**. For the extractor suite, open `/tests/extractor.html` and click **Run extractor tests**.

Recorded checks are in `qa/EXTENSION-REVIEW.md`. A live OpenRouter request and a complete installed-Chrome-extension run remain unverified until an OpenRouter key and extension ID are configured.

## Expanded command compatibility

The parser and runner also support fill, clear, doubleClick, focus, selectText, native checkbox check/uncheck, native selectOption, synthetic hover, page scroll, current-visibility waitFor, and a limited set of keyboard commands. The exact supportedActions and supportedKeys are passed alongside the snapshot in executorCapabilities. Clipboard operations, browser navigation/tab management, uploads and drag-and-drop remain unavailable. Synthetic keyboard/hover handling does not reproduce every native browser behavior.

The user-maintained system prompt was preserved. The updated parser/backend suite passed 10/10 checks; the DOM runner passed 11/11 browser checks, including fill followed by ENTER submission and native checkbox/dropdown updates. Restart the backend, reload the extension, and refresh the target document to replace a previously injected runtime.

## LLM response format

The model now returns exactly one JSON object, such as:

```json
{"action":"relay.fill(\"e1\", \"headphones\");\nrelay.press(\"ENTER\");"}
```

The local endpoint returns `{snapshotId, action}`. The extension extracts the action string, validates the full command batch, and dispatches it through the retained snapshot's runner. An empty action string means no supported action was generated and nothing executes. Malformed JSON, additional keys, non-string action values, and invalid commands are rejected. Browser consoles show the JSON response; the panel displays the extracted commands.

Restart the local server, reload the extension and refresh the target page after this change. The JSON response migration passed 11/11 parser/backend/orchestration checks. No live model call was made during these checks.
