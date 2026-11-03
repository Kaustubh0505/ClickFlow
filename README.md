# ClickFlow — OpenRouter browser assistant

Previously named Relay. Existing `relay.*` commands, `RelayDOM`/`RelayPage`/other runtime globals, `RELAY_EXTENSION_ID`, local preferences and script filenames remain compatible. Historical QA evidence retains the name shown when it was recorded.

A loadable Chrome side-panel extension, a compact DOM extractor, and a local OpenRouter proxy. No runtime package dependencies or build step.

**Start here:** [Chrome and OpenRouter setup](EXTENSION-SETUP.md).

The extension captures the active page, sends the latest filtered snapshot, original task and execution history to OpenRouter, then validates and dispatches exactly one supported ClickFlow command. It repeats with fresh context until the model reports done or blocked, an error occurs, the user stops, or ten commands have run. The panel retains command history; both consoles show each DOM snapshot and raw model response. The page remains the source of truth for whether the task succeeded.

Empty snapshots wait up to ten seconds for controls. Unknown references and stale targets rejected before dispatch can trigger two fresh-DOM replans, within a thirteen-model-call limit. Dispatched or uncertain commands are never replayed. DOM diagnostics explain suppression, offscreen controls, clipping, modal exclusion and output-budget omissions.

Editing supports native text fields and standard plain-text contenteditable hosts using actions advertised on each snapshot row. ClickFlow verifies replacement text locally after settling, without another model call. If the change is reverted, detached or unconfirmed, it stops with an unconfirmed edit instead of replaying it. Unsupported action/target combinations rejected before focus can use screenshot-assisted recovery. See `/tests/compose-demo.html` for a local draft fixture with no send action and `/tests/editing.html` for browser checks.

## Local preview

Use Node.js 22.9 or newer. From this folder:

```sh
npm run dev
```

Open `http://127.0.0.1:3000`. The localhost panel is a UI preview; active-tab automation runs through the installed Chrome extension. The extension's backend connection uses port 3000. Stop an old preview before starting the updated server.

The server loads optional `.env` configuration: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (default `nvidia/nemotron-3.5-super-vl:free`), and `RELAY_EXTENSION_ID`. Copy `.env.example` to `.env` to configure it. A populated `.env` must not be shared or packaged with the extension.

The first request of each task also includes an in-memory JPEG of the visible webpage viewport. Ordinary continuation requests contain updated DOM and execution history; each of up to two recovery attempts also includes a fresh current screenshot and failure context. Screenshots are resized to a maximum 1,280-pixel longest edge and limited to 1 MiB; ClickFlow does not log or save captured images. Screenshot capture failure or a tab/document/viewport/scroll change stops the task before generation. Use a vision-capable model for initial and recovery requests. There are at most three screenshot captures per task: one initial and two recovery captures.

## Demo and checks

- `/demo.html`: search form and Say hello button for trying OpenRouter tasks in Chrome.
- `/tests/actions.html`: real DOM command-runner checks.
- `/tests/extractor.html`: extractor checks and console output of the compact sample.

```sh
npm run check
npm test
```

The unit suite uses fixture OpenRouter responses and mocked Chrome APIs. No live OpenRouter API call is made by tests.

## Standalone extractor

The preview loads `dom-extractor.js`. Load that script in another document, or use it through the extension's isolated content world:

```js
const snapshot = RelayDOM.capture({ maxElements: 150, maxChars: 12000 });
console.log(snapshot.text);
console.log(snapshot.stats);
const element = snapshot.getElement('e1');
```

[DOM-EXTRACTOR.md](DOM-EXTRACTOR.md) describes the extractor API, limits and iframe/shadow boundaries. Snapshot IDs map to actual elements in memory, with no added page attributes. The extractor performs reads only; the separate command runner performs actions.
