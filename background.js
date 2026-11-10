importScripts('shared-storage.js', 'automatic-access.js', 'relay-script.js', 'recovery-context.js', 'screenshot.js', 'provider-settings.js', 'destinations.js', 'tabs-controller.js', 'extension-client.js', 'task-controller.js');

const ports = new Map(), accessListeners = new Set(), visualTabs = new Map();
globalThis.ClickFlowAccess = { addListener: fn => accessListeners.add(fn), removeListener: fn => accessListeners.delete(fn) };
const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
const providers = RelayProviders.create();
let config = null;
const initialize = (async () => {
  await ClickFlowStorage.ready;
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
})();
async function configuration() {
  await initialize;
  const value = await providers.refresh();
  if (value.error) throw new Error(value.error);
  config = value;
  return value;
}
function post(port, value) { try { port.postMessage(value); } catch { ports.delete(port); } }
function publish(view) {
  for (const [port, info] of ports) {
    const own = !view.task || info.windowId === view.task.windowId;
    const state = own ? view : {
      task: null, execution: view.execution?.running ? { status: 'Working in another tab', running: true, otherTab: true } : null,
    };
    post(port, { type: 'state', state, config });
  }
  const waiting = view.execution?.running && (/Awaiting|Resolving/.test(view.execution.status) || view.clarification);
  chrome.action.setBadgeText({ text: waiting ? '!' : view.execution?.running ? '•' : '' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#6e56cf' }).catch(() => {});
}
async function setVisualSurface(tabId, active) {
  await chrome.scripting.executeScript({ target: { tabId }, func: value => {
    globalThis.ClickFlowVisualsActive = value;
    globalThis.ClickFlowVisuals?.setActive(value);
  }, args: [active] }).catch(() => {});
}
function updateVisualSurfaces(windowId) {
  const active = [...ports.values()].some(info => info.windowId === windowId);
  const tabs = new Set([...visualTabs].filter(([, id]) => id === windowId).map(([id]) => id));
  const task = controller.state().task;
  if (task?.windowId === windowId) tabs.add(task.tabId);
  for (const id of tabs) setVisualSurface(id, active);
}
const controller = ClickFlowController.create({ engine: RelayExtension, storage: chrome.storage.session, configuration, publish,
  onTarget: async tab => {
    visualTabs.set(tab.id, tab.windowId);
    await setVisualSurface(tab.id, [...ports.values()].some(info => info.windowId === tab.windowId));
  },
  reviewAvailable: (windowId, context) => reviewAvailable(windowId, context),
  log: record => { for (const [port, info] of ports) if (info.kind === 'panel' && info.windowId === controller.state().task?.windowId) post(port, { type: 'log', record }); },
});
globalThis.ClickFlowAskDestination = controller.askDestination;

function reviewAvailable(windowId) {
  return [...ports.values()].some(info => info.windowId === windowId);
}
async function authorizeReview(info) {
  if (info.windowId !== controller.state().task?.windowId) throw new Error('Review belongs to another window.');
}

function panelSender(sender) { return sender?.id === chrome.runtime.id && sender.url?.split(/[?#]/)[0] === `${extensionOrigin}/index.html` && !sender.tab; }
chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'clickflow:visual-lifetime') return;
  if (port.name !== 'clickflow:ui') return;
  let authenticated = false;
  port.onMessage.addListener(async message => {
    const id = message?.id;
    try {
      await initialize; await controller.ready;
      if (!authenticated) {
        if (message?.type !== 'subscribe') throw new Error('Subscribe before sending commands.');
        if (!panelSender(port.sender) || !Number.isInteger(message.windowId)) throw new Error('This ClickFlow surface is not authorized.');
        ports.set(port, { kind: 'panel', windowId: message.windowId });
        authenticated = true;
        updateVisualSurfaces(message.windowId);
        controller.reviewConnected();
        // Display the shared task immediately, independently of provider metadata.
        publish(controller.state());
        post(port, { type: 'reply', id, value: { windowId: message.windowId } });
        if (!config) configuration()
          .catch(error => { config = { error: error.message, providers: [] }; })
          .finally(() => publish(controller.state()));
        return;
      }
      const info = ports.get(port);
      if (!info) throw new Error('This panel is no longer connected.');
      let value;
      switch (message.type) {
        case 'start': {
          await ClickFlowStorage.ready;
          const tabId = message.tabId;
          const target = await chrome.tabs.get(tabId);
          if (target.windowId !== info.windowId) throw new Error('Target belongs to another window.');
          value = await controller.start({ task: message.task, requestId: message.requestId, tabId, provider: ClickFlowStorage.getItem('clickflow-provider') || 'openrouter' });
          chrome.runtime.sendMessage({ type: 'clickflow:task-started' }).catch(() => {});
          break;
        }
        case 'stop': controller.stop(); value = true; break;
        case 'confirm':
        case 'reject':
          await authorizeReview(info);
          value = controller[message.type](message.reviewId); break;
        case 'answer-destination':
          await authorizeReview(info);
          controller.answerDestination(message.questionId, message.url, message.remember === true); value = true; break;
        case 'refresh-config':
          if (!controller.busy) await configuration();
          publish(controller.state()); value = true; break;
        default: throw new Error('Unsupported ClickFlow UI message.');
      }
      post(port, { type: 'reply', id, value });
    } catch (error) { post(port, { type: 'reply', id, error: error.message }); }
  });
  port.onDisconnect.addListener(() => {
    const info = ports.get(port); ports.delete(port);
    if (info) updateVisualSurfaces(info.windowId);
    const view = controller.state();
    if (info && view.execution?.confirmation
        && !reviewAvailable(view.task.windowId, view.reviewContext)) controller.stop();
  });
});

chrome.action.onClicked.addListener(tab => {
  // Open synchronously from the toolbar gesture; activeTab authorizes this page.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
  if (tab.id == null || !/^https?:\/\//.test(tab.url || '')) return;
  chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href }).then(() => {
    const value = { type: 'clickflow:page-access', tabId: tab.id, windowId: tab.windowId };
    for (const fn of accessListeners) fn(value, { id: chrome.runtime.id });
    chrome.runtime.sendMessage(value).catch(() => {});
  }).catch(console.error);
});
chrome.commands.onCommand.addListener(command => { if (command === 'stop-task') controller.stop(); });
ClickFlowStorage.subscribe(keys => { if (!controller.busy && keys.includes('clickflow-provider')) { config = null; configuration().then(() => publish(controller.state())).catch(() => {}); } });
