# Relay — OpenRouter browser assistant

A loadable Chrome side-panel extension, a compact DOM extractor, and a local OpenRouter proxy. No runtime package dependencies or build step.

**Start here:** [Chrome and OpenRouter setup](EXTENSION-SETUP.md).

The extension captures the active page, sends the filtered snapshot and your task to OpenRouter, then validates and automatically dispatches a short script containing `relay.type()` and `relay.click()` commands. It shows generation/execution progress, the generated script, dispatched commands and errors. The page remains the source of truth for whether the task succeeded.

## Local preview

Use Node.js 22.9 or newer. From this folder:

```sh
npm run dev
```

Open `http://127.0.0.1:3000`. The localhost panel is a UI preview; active-tab automation runs through the installed Chrome extension. The extension's backend connection uses port 3000. Stop an old preview before starting the updated server.

The server loads optional `.env` configuration: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (default `nvidia/nemotron-3.5-lightning:free`), and `RELAY_EXTENSION_ID`. Copy `.env.example` to `.env` to configure it. A populated `.env` must not be shared or packaged with the extension.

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
