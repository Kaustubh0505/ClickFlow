# ClickFlow

**Describe a browser task. Follow its progress in Chrome’s side panel.**

ClickFlow is a Chrome extension that uses Google Gemini or OpenRouter to perform supported browser actions. It reads a compact view of the current page, asks the model for one action, validates and executes it, then observes the updated page before deciding what to do next.

A glowing violet cursor shows where ClickFlow is acting. Tasks, progress, command history, questions, and approvals appear in the side panel.

## What it can do

- Search pages, click buttons and links, and fill supported forms.
- Edit native text fields, textareas, and standard plain-text contenteditable editors.
- Append or clear text, select dropdown options, toggle checkboxes, select native radio buttons, and set native number/range controls.
- Scroll the page or a supported panel and wait for bounded control-state changes.
- Open websites and switch between tabs when optional tab actions are enabled.
- Pause for approval before recognized sending, deletion, publishing, and purchasing actions.
- Recover from certain stale targets or missing references using fresh page context.

Examples:

```text
Search for wireless headphones and click Search.
Fill the Subject field with "Demo" and the Message field with "Hello".
Open https://example.com in a new tab.
```

Supported behavior depends on the controls the website exposes. ClickFlow uses synthetic DOM interactions; some websites require trusted input or unsupported custom editors.

## Requirements

- Google Chrome 116 or newer.
- Node.js 22.9 or newer and npm.
- An API key for Google Gemini or OpenRouter, with access to a suitable model supporting text and images.

The default extension connects to the ClickFlow Cloudflare Worker. Open **Settings**, choose your provider, paste its API key and select **Save on this device**. Developers can also build a local-server edition. Opening the localhost UI alone provides a preview; browser actions require the installed extension.

## Getting started

### 1. Install and build

```sh
git clone https://github.com/Kaustubh0505/ClickFlow.git
cd ClickFlow
npm ci
npm run build
```

The build creates the unpacked extension in `dist/clickflow`. This folder excludes backend credentials, development dependencies, and test fixtures.

### 2. Load ClickFlow in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select this project’s `dist/clickflow` folder.
4. Copy the **ID** displayed on ClickFlow’s extension card.
5. Pin ClickFlow from Chrome’s Extensions menu for easy access.

### 3. Configure a provider

For the default build, paste your key under **Settings → Model provider** and select **Save on this device**. You can now use ClickFlow on an authorized webpage. The Worker must allow the ID shown in Chrome.

#### Optional local-server setup

Run `npm run build:local` and load `dist/clickflow-local` to use backend-managed keys. Use that extension’s ID for the steps below.

Copy `.env.example` to `.env` if you do not already have an environment file:

```sh
cp .env.example .env
```

Set `RELAY_EXTENSION_ID` to the ID from Chrome, and add the API key for the provider you want to use:

```dotenv
RELAY_EXTENSION_ID=your_chrome_extension_id

# OpenRouter
OPENROUTER_API_KEY=your_openrouter_key
OPENROUTER_MODEL=nvidia/nemotron-3.5-super-vl:free

# Google Gemini — direct Google API
GEMINI_API_KEY=your_gemini_key
GEMINI_MODEL=gemini-3.8-flash
```

Only the selected provider’s key is required. The model IDs above match the configuration template; change them to models available to your account if needed. Configured credentials do not guarantee model availability or remaining quota. Free models also have limits.

API keys stay in the backend environment. `.env` is ignored by Git. The variable name `RELAY_EXTENSION_ID` is retained from the project’s earlier name.

### 4. Start the server for local development or the demo

```sh
npm start
```

The server listens on loopback at **http://127.0.0.1:3000**. Restart it after changing `.env`.

### 5. Run your first task

1. In Chrome, open [the local search demo](http://127.0.0.1:3000/demo.html).
2. Click ClickFlow’s toolbar icon to open the side panel and authorize the page.
3. Open **Settings → Model provider** and choose OpenRouter or Google Gemini (direct).

   When you select Gemini, choose **Gemini model** to switch between 3.8 Flash, 3.5 Flash-Lite, 4 Hydrogen and 3.1 Flash-Lite. Your choice is saved on this device and stays fixed for each task. All four choices share the Gemini API key in Settings.
4. Enter: **Search for wireless headphones using the Search products field and Search button. Then click Say hello once.**
5. Run the task and watch its progress.

The page should show **Searched for: wireless headphones** and **Hello from ClickFlow! The button received a click.** These visible results let you check the task independently of the model’s completion message.

## Using ClickFlow

- **Stop:** Use the side panel’s Stop control or `Alt+Shift+X`. Check Chrome’s extension shortcuts if that shortcut is unavailable.
- **Action animations:** Settings lets you disable the glowing cursor. Reduced-motion preferences use static feedback. The assistant cursor does not move your real mouse.
- **Approvals:** Review the actual website details before confirming a consequential action. Approval applies to one specific action and expires after five minutes. Changes to relevant page details invalidate it.
- **Tab actions:** Enable this separately to allow discovery and switching of tabs in the current window. Tab titles and origins are sent to the selected provider during a task.
- **Automatic continuation:** This optional setting requests all-websites access so tasks can continue on new destination tabs. Without it, ClickFlow may pause and ask you to click its toolbar icon on the destination.
- **Saved websites:** Settings supports managing remembered names for destinations. Unknown or ambiguous names prompt for clarification.

The background controller owns one running task. Reopening the panel restores its progress. Closing the panel during a pending approval stops the run. Interrupted or uncertain commands are not automatically replayed.

## How page context works

ClickFlow captures viewport-visible controls and useful form/popup context, rather than sending raw HTML. Snapshots default to **80 controls and 9,000 characters**. References such as `e1` map to local elements for that snapshot; every new observation gets fresh bindings.

Each model response proposes one supported command. ClickFlow validates its syntax, references, capabilities, and applicable approval checks before dispatch. A task is bounded to **20 dispatched commands, 26 decision calls, and five replans**. For temporary provider errors, ClickFlow retries the same step after one second, then after two seconds if needed, up to five additional retries per run.

An initial viewport screenshot supplements the DOM. Fresh screenshots are also used for visual recovery and tab transitions; ordinary successful same-tab continuations use text context. The cursor overlay is excluded from snapshots and provider screenshots.

Editable values are represented as empty/filled in the filtered DOM. However, screenshots can contain visible values, and the original task, supplied command text, execution history, and page context go to the selected provider. DOM snapshots and raw model responses are logged to browser consoles for debugging. No model call is made while waiting for approval or destination clarification.

**Model reports complete** is the model’s assessment. A dispatched click alone does not prove that the website completed the requested operation. Consequential-action detection is approximate and cannot identify every website’s effects.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build the extension, then start the local server |
| `npm start` | Start the server without rebuilding |
| `npm run build` | Package the extension into `dist/clickflow` |
| `npm run check` | Check JavaScript syntax |
| `npm test` | Run the Node test suites |

After code changes, rebuild, reload ClickFlow at `chrome://extensions`, and refresh the target page to replace previously injected runtime code. Node tests use synthetic fixtures; installed-Chrome checks are needed to verify actual extension permissions and browser behavior.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Backend connection error | Start the server and keep port 3000 available. |
| “This origin is not authorized” | Match `RELAY_EXTENSION_ID` to the installed extension’s ID, then restart the server. Loading a different folder can change the ID. |
| Provider unavailable | Set its key and model in `.env`, restart the server, and reopen Settings. |
| Provider quota or model error | Check access and quota with the selected provider. ClickFlow does not automatically switch providers or retry failed requests. |
| Awaiting page access | Click ClickFlow’s toolbar icon on the exact destination tab. |
| Stale target or changed page | Refresh the page and start a new task after resolving the reported error. |
| UI or runtime still looks old | Rebuild, reload the extension, and refresh the webpage. |

Chrome internal pages, incognito tabs, closed shadow roots, and uninspected iframe contents are outside the supported execution scope. Viewport visibility and page-settling checks are DOM approximations.

For more detail, see [extension setup](EXTENSION-SETUP.md) and [DOM extraction](DOM-EXTRACTOR.md).

## Floating bot view

Click the Chrome toolbar icon to open the pixel bot and compact task box on an authorized webpage. The panel header also offers **Switch to bot**. Chrome 142 or newer is required for automatic panel closing. Double-click the bot, press Enter or Space while it is focused, or select Expand to return to the panel. Drag the character to reposition it or use arrow keys.

Both views share the same background task, progress, command history, Stop control, confirmations and destination questions. Provider settings remain in the panel. Draft composer text is held in session storage. Bot mode follows authorized task destinations and uses the existing toolbar access wait when needed. The bot and action cursor are excluded from page snapshots and screenshots.

Rebuild with `npm run build`, then reload the unpacked extension from `dist/clickflow` in Chrome. Synthetic installed-browser handoff and live-provider verification must be performed after reloading this build.

## Task sounds

Sound effects start enabled at 20% volume. Open Settings to mute them, adjust volume, or use Test sound. Brief local synthesized tones accompany task starts, thinking, dispatched clicks, verified edits, scrolling, questions, completion reports and terminal errors. Sounds do not repeat during a model wait or when switching interfaces.

The packaged offscreen audio document uses Chrome's `offscreen` permission and can be recreated after audio inactivity. Playback failures leave task execution available. Refresh the installed extension to load the new permission. For local playback and envelope checks, open `/tests/sounds.html` on the preview server. Installed-Chrome offscreen playback still requires verification after loading this build.

## Cloudflare Worker distribution

The hosted build lets users install ClickFlow, select a provider in Settings, and save their own key in this Chrome profile until they select Forget key or uninstall ClickFlow. The extension sends that key to your Worker with each model request. The Worker forwards the task and page context to the selected provider. Provider quotas and billing apply to the user's account. The Worker uses no database. Keep request-header and body logging disabled.

From the repository root, maintainers can package the Worker with `npx wrangler deploy --config cloudflare/wrangler.jsonc --dry-run`. To publish, use the actual ID of the extension that users will install:

```sh
npx wrangler deploy --config cloudflare/wrangler.jsonc --var RELAY_EXTENSION_ID:YOUR_EXTENSION_ID
CLICKFLOW_WORKER_URL=https://clickflow-api.YOUR-SUBDOMAIN.workers.dev npm run build
```

Distribute the contents of `dist/clickflow`. Use a stable extension ID for distribution. An unpacked development copy can have a different ID. The Worker checks the Origin header for browser clients and rate-limits inference requests. The origin check alone does not authenticate callers outside a browser. Override OPENROUTER_MODEL or GEMINI_MODEL on the Worker to change its defaults. A plain `npm run build` uses the project’s configured Worker. Use `npm run build:local` for the local server.
