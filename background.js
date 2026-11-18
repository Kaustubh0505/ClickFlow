importScripts('cloud-client.js', 'shared-storage.js', 'automatic-access.js', 'relay-script.js', 'recovery-context.js', 'screenshot.js', 'provider-settings.js', 'destinations.js', 'tabs-controller.js', 'extension-client.js', 'task-controller.js', 'launcher-attachment.js', 'sound-events.js', 'sound-controller.js');

const ports = new Map(), accessListeners = new Set(), visualTabs = new Map();
globalThis.ClickFlowAccess = { addListener: fn => accessListeners.add(fn), removeListener: fn => accessListeners.delete(fn) };
const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
const modes = new Map(), grants = new Map(), activeSoundTabs = new Map();
const launcherConnected = (tabId, documentId) => [...ports.values()].some(info => info.kind === 'bot' && info.tabId === tabId && info.hostDocumentId === documentId);
const attachment = ClickFlowLauncherAttachment.create({ chrome, connected: launcherConnected });
async function surface(tabId, visible) {
  for (const info of ports.values()) if (info.kind === 'bot' && info.tabId === tabId) info.visible = visible;
  await chrome.scripting.executeScript({ target: { tabId }, func: show => {
    if (show) globalThis.ClickFlowLauncherHost?.show(); else globalThis.ClickFlowLauncherHost?.dismiss();
  }, args: [visible] });
}
async function panelMode(windowId) {
  modes.set(windowId, 'panel');
  await chrome.storage.session.set({ 'clickflow-ui-modes': [...modes] });
  for (const [tabId, grant] of grants) if (grant.windowId === windowId) await surface(tabId, false).catch(() => {});
  updateVisualSurfaces(windowId);
}
const sounds = globalThis.ClickFlowSounds?.create({ chrome, storage: ClickFlowStorage, visible: () => {
  const task = controller.state().task;
  return [...ports.values()].some(info => info.visible !== false && (!task || info.windowId === task.windowId)
    && (info.kind === 'panel' || (modes.get(info.windowId) === 'bot' && (!task || info.tabId === task.tabId) && (!activeSoundTabs.has(info.windowId) || activeSoundTabs.get(info.windowId) === info.tabId))));
} });
const soundFeedback = globalThis.ClickFlowSoundEvents?.observe(cue => {
  if (cue === 'stop') sounds?.stop();
  sounds?.play(cue);
});
const providers = RelayProviders.create();
let config = null;
const initialize = (async () => {
  await ClickFlowStorage.ready;
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const saved = await chrome.storage.session.get(['clickflow-ui-modes', 'clickflow-bot-hosts']);
  for (const [key, value] of saved['clickflow-bot-hosts'] || []) grants.set(key, value);
  for (const [key, value] of saved['clickflow-ui-modes'] || []) modes.set(key, value);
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
    const own = (!view.task || info.windowId === view.task.windowId) && (info.kind === 'panel' || !view.task || info.tabId === view.task.tabId);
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
  const tabs = new Set([...visualTabs].filter(([, id]) => id === windowId).map(([id]) => id));
  const task = controller.state().task;
  if (task?.windowId === windowId) tabs.add(task.tabId);
  const audible = [...ports.values()].some(info => info.windowId === windowId && info.visible !== false && (info.kind === 'panel' || modes.get(windowId) === 'bot'));
  if (!audible && (!task || task.windowId === windowId)) sounds?.stop();
  for (const id of tabs) {
    const active = [...ports.values()].some(info => info.windowId === windowId && info.visible !== false
      && (info.kind === 'panel' || (modes.get(windowId) === 'bot' && info.tabId === id)));
    setVisualSurface(id, active);
  }
}
const controller = ClickFlowController.create({ engine: RelayExtension, storage: chrome.storage.session, configuration, publish, onFeedback: soundFeedback,
  onTarget: async (tab, options) => {
    activeSoundTabs.set(tab.windowId, tab.id);
    if (modes.get(tab.windowId) === 'bot') { await attachment.attach(tab, options); await surface(tab.id, true); }
    visualTabs.set(tab.id, tab.windowId);
    updateVisualSurfaces(tab.windowId);
  },
  reviewAvailable: (windowId, context) => reviewAvailable(windowId, context),
  log: record => { for (const [port, info] of ports) if (info.kind === 'panel' && info.windowId === controller.state().task?.windowId) post(port, { type: 'log', record }); },
});
globalThis.ClickFlowAskDestination = controller.askDestination;

function reviewAvailable(windowId, context) {
  return [...ports.values()].some(info => info.windowId === windowId && info.visible !== false && (info.kind === 'panel' ? info.visible !== false : modes.get(windowId) === 'bot' && info.tabId === context?.tabId && info.hostDocumentId === context?.documentId));
}
async function authorizeReview(info) {
  if (info.windowId !== controller.state().task?.windowId) throw new Error('Review belongs to another window.');
  await validateBot(info);
  if (info.kind === 'bot' && info.tabId !== controller.state().task?.tabId) throw new Error('Review belongs to another tab.');
}

function panelSender(sender) { return sender?.id === chrome.runtime.id && sender.url?.split(/[?#]/)[0] === `${extensionOrigin}/index.html` && !sender.tab; }
async function validateBot(info) {
  if (info.kind !== 'bot') return;
  const grant = grants.get(info.tabId);
  const [active] = await chrome.tabs.query({ windowId: info.windowId, active: true });
  if (active?.id !== info.tabId || grant?.documentId !== info.hostDocumentId || modes.get(info.windowId) !== 'bot') throw new Error('This bot is no longer active.');
  await chrome.scripting.executeScript({ target: { tabId: info.tabId, documentIds: [info.hostDocumentId] }, func: () => true });
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'clickflow:register-host') return;
  (async () => {
    await initialize;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.documentId || !sender.tab || !/^https?:/.test(sender.url || '')) throw new Error('Unauthorized launcher host.');
    const grant = { token: crypto.randomUUID(), windowId: sender.tab.windowId, documentId: sender.documentId };
    grants.set(sender.tab.id, grant);
    await chrome.storage.session.set({ 'clickflow-bot-hosts': [...grants] });
    respond({ token: grant.token });
  })().catch(error => respond({ error: error.message }));
  return true;
});
chrome.sidePanel?.onClosed?.addListener(({windowId}) => {
  for (const info of ports.values()) if (info.kind === 'panel' && info.windowId === windowId) info.visible = false;
  updateVisualSurfaces(windowId);
});
chrome.sidePanel?.onOpened?.addListener(({windowId}) => {
  for (const info of ports.values()) if (info.kind === 'panel' && info.windowId === windowId) info.visible = true;
  if ([...ports.values()].some(info => info.kind === 'panel' && info.windowId === windowId)) { publish(controller.state()); panelMode(windowId).catch(console.error); }
});
chrome.tabs.onActivated?.addListener(({tabId, windowId}) => {
  activeSoundTabs.set(windowId, tabId);
  const task = controller.state().task;
  if (task?.windowId === windowId && task.tabId !== tabId) sounds?.stop();
});
chrome.tabs.onRemoved.addListener(tabId => { grants.delete(tabId); visualTabs.delete(tabId); chrome.storage.session.set({ 'clickflow-bot-hosts': [...grants] }).catch(() => {}); });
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
        const sender = port.sender;
        let info;
        if (panelSender(sender) && Number.isInteger(message.windowId)) {
          info = { kind: 'panel', windowId: message.windowId, visible: true };
          await panelMode(info.windowId);
        } else {
          const grant = grants.get(sender?.tab?.id);
          if (sender?.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== `${extensionOrigin}/launcher.html` || sender.frameId === 0 || !grant || grant.token !== message.token) throw new Error('This ClickFlow surface is not authorized.');
          info = { kind: 'bot', windowId: grant.windowId, tabId: sender.tab.id, hostDocumentId: grant.documentId };
          await chrome.scripting.executeScript({ target: { tabId: info.tabId, documentIds: [info.hostDocumentId] }, func: () => true });
        }
        ports.set(port, info);
        authenticated = true;
        updateVisualSurfaces(info.windowId);
        controller.reviewConnected();
        // Display the shared task immediately, independently of provider metadata.
        publish(controller.state());
        post(port, { type: 'reply', id, value: { windowId: info.windowId, tabId: info.tabId } });
        if (!config) configuration()
          .catch(error => { config = { error: error.message, providers: [] }; })
          .finally(() => publish(controller.state()));
        return;
      }
      const info = ports.get(port);
      if (!info) throw new Error('This panel is no longer connected.');
      await validateBot(info);
      let value;
      switch (message.type) {
        case 'bot-mode': {
          if (info.kind !== 'panel') throw new Error('Switch from the panel.');
          if (!chrome.sidePanel.close || !chrome.sidePanel.onClosed) throw new Error('Bot mode requires Chrome 142 or newer.');
          const [tab] = await chrome.tabs.query({ windowId: info.windowId, active: true });
          if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('Open an authorized regular webpage first.');
          try {
            await attachment.attach(tab);
            modes.set(info.windowId, 'bot');
            await chrome.storage.session.set({ 'clickflow-ui-modes': [...modes] });
            await chrome.sidePanel.close({ windowId: info.windowId });
          } catch (error) { await panelMode(info.windowId); throw error; }
          value = true; break;
        }
        case 'hide-bot':
          if (controller.busy) throw new Error('Stop the task before hiding ClickFlow.');
          if (info.kind === 'bot') { await surface(info.tabId, false); updateVisualSurfaces(info.windowId); }
          value = true; break;
        case 'start': {
          await ClickFlowStorage.ready;
          const tabId = info.kind === 'bot' ? info.tabId : message.tabId;
          const target = await chrome.tabs.get(tabId);
          if (target.windowId !== info.windowId) throw new Error('Target belongs to another window.');
          value = await controller.start({ task: message.task, requestId: message.requestId, tabId, provider: ClickFlowStorage.getItem('clickflow-provider') || 'openrouter' });
          chrome.runtime.sendMessage({ type: 'clickflow:task-started' }).catch(() => {});
          break;
        }
        case 'stop': sounds?.stop(); controller.stop(); value = true; break;
        case 'confirm':
        case 'reject':
          await authorizeReview(info);
          value = controller[message.type](message.reviewId); break;
        case 'answer-destination':
          await authorizeReview(info);
          controller.answerDestination(message.questionId, message.url, message.remember === true); value = true; break;
        case 'test-sound':
          if (info.kind !== 'panel') throw new Error('Open Settings to test sounds.');
          value = await sounds?.play('attention', true); break;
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
  if (tab.id == null || !/^https?:\/\//.test(tab.url || '')) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
    return;
  }
  (async () => {
    await initialize;
    modes.set(tab.windowId, 'bot');
    await chrome.storage.session.set({ 'clickflow-ui-modes': [...modes] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
    const value = { type: 'clickflow:page-access', tabId: tab.id, windowId: tab.windowId };
    for (const fn of accessListeners) fn(value, { id: chrome.runtime.id });
    chrome.runtime.sendMessage(value).catch(() => {});
    await attachment.attach(tab);
    await surface(tab.id, true);
    updateVisualSurfaces(tab.windowId);
    if (chrome.sidePanel.close) await chrome.sidePanel.close({ windowId: tab.windowId });
  })().catch(error => {
    chrome.action.setBadgeText({ text: '!' }).catch(() => {});
    chrome.action.setTitle?.({ title: 'ClickFlow: ' + error.message }).catch(() => {});
    console.error(error);
  });
});
chrome.commands.onCommand.addListener(command => { if (command === 'stop-task') { sounds?.stop(); controller.stop(); } });
ClickFlowStorage.subscribe(keys => { if (!controller.busy && keys.includes('clickflow-provider')) { config = null; configuration().then(() => publish(controller.state())).catch(() => {}); } });
