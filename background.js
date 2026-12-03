importScripts('cloud-client.js', 'shared-storage.js', 'automatic-access.js', 'relay-script.js', 'recovery-context.js', 'screenshot.js', 'provider-settings.js', 'destinations.js', 'tabs-controller.js', 'extension-client.js', 'task-controller.js', 'launcher-attachment.js', 'sound-events.js', 'sound-controller.js');

const ports = new Map(), accessListeners = new Set(), visualTabs = new Map();
globalThis.ClickFlowAccess = { addListener: fn => accessListeners.add(fn), removeListener: fn => accessListeners.delete(fn) };
const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
const modes = new Map(), grants = new Map(), activeSoundTabs = new Map();
const followAttempts = new Map(), hiddenBots = new Set(), manualBots = new Set();
let voiceRun;
function endVoice(run) {
  if (voiceRun !== run) return;
  voiceRun = null;
  clearTimeout(run.timer);
  run.audio?.disconnect();
}
function cancelBotVoice() {
  if (!voiceRun) return;
  const run = voiceRun;
  endVoice(run);
  post(run.ui, { type: 'voice', voiceId: run.id, phase: 'idle', message: 'Recording cancelled.' });
}
async function startBotVoice(ui, info, id) {
  if (!globalThis.ClickFlowCloud) throw new Error('Voice input requires the Cloudflare build of ClickFlow.');
  if (voiceRun || controller.busy) throw new Error('ClickFlow is already busy.');
  const run = { ui, tabId: info.tabId, windowId: info.windowId, id, phase: 'requesting' };
  voiceRun = run;
  run.timer = setTimeout(() => {
    if (voiceRun !== run) return;
    endVoice(run);
    post(ui, { type: 'voice', voiceId: id, phase: 'microphone-error', message: 'Could not start the microphone.' });
  }, 10000);
  try {
    await sounds.ensure();
    if (voiceRun !== run) return;
    const audio = run.audio = chrome.runtime.connect({ name: 'clickflow:voice' });
    audio.onMessage.addListener(state => {
      if (voiceRun !== run) return;
      if (state.type === 'state') {
        run.phase = state.phase;
        if (run.phase === 'recording') {
          clearTimeout(run.timer);
          run.timer = setTimeout(cancelBotVoice, 65000);
        }
      }
      post(ui, { ...state, type: 'voice', voiceId: id });
      if (state.phase === 'idle' || state.phase === 'microphone-error') endVoice(run);
    });
    audio.onDisconnect.addListener(() => {
      if (voiceRun !== run) return;
      endVoice(run);
      post(ui, { type: 'voice', voiceId: id, phase: 'microphone-error', message: 'The microphone disconnected.' });
    });
    audio.postMessage({ type: 'start', base: ClickFlowCloud.base });
  } catch (error) {
    if (voiceRun !== run) return;
    endVoice(run);
    throw error;
  }
}
const launcherConnected = (tabId, documentId) => [...ports.values()].some(info => info.kind === 'bot' && info.tabId === tabId && info.hostDocumentId === documentId);
const attachment = ClickFlowLauncherAttachment.create({ chrome, connected: launcherConnected });
async function surface(tabId, visible, documentId, onlyWhenInactive = false) {
  if (!visible && voiceRun?.tabId === tabId) cancelBotVoice();
  if (!visible) {
    for (const [port, info] of ports) {
      if (info.kind !== 'bot' || info.tabId !== tabId) continue;
      info.visible = false;
      if (!onlyWhenInactive) post(port, { type: 'hide-launcher' });
    }
  }
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
  const [result] = await chrome.scripting.executeScript({ target, func: (show, inactiveOnly) => {
    if (!show) { if (!inactiveOnly || document.visibilityState !== 'visible') globalThis.ClickFlowLauncherHost?.dismiss(); }
    else if (document.visibilityState === 'visible' && globalThis.ClickFlowLauncherHost) {
      globalThis.ClickFlowLauncherHost.show();
      return true;
    }
    return false;
  }, args: [visible, onlyWhenInactive] });
  if (visible && result?.result === true) {
    for (const info of ports.values()) {
      if (info.kind === 'bot' && info.tabId === tabId && info.hostDocumentId === documentId) info.visible = true;
    }
    controller.reviewConnected();
  }
  return result?.result === true;
}
function abortFollow(windowId) {
  followAttempts.get(windowId)?.abort();
  followAttempts.delete(windowId);
}
async function revealBot(tab, { signal, automatic = false } = {}) {
  const { documentId } = await attachment.attach(tab, { signal });
  if (automatic && !(await ClickFlowAutomaticAccess.enabled())) return;
  const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
  if (signal?.aborted || active?.id !== tab.id || modes.get(tab.windowId) !== 'bot' || hiddenBots.has(tab.id)) return;
  const shown = await surface(tab.id, true, documentId);
  updateVisualSurfaces(tab.windowId);
  return shown;
}
async function followActiveTab(windowId, tabId) {
  abortFollow(windowId);
  const attempt = new AbortController();
  followAttempts.set(windowId, attempt);
  try {
    await initialize;
    if (attempt.signal.aborted || modes.get(windowId) !== 'bot' || hiddenBots.has(tabId)) return;
    const [tab] = await chrome.tabs.query({ windowId, active: true });
    if (attempt.signal.aborted || tab?.id !== tabId || tab.status === 'loading' || tab.incognito || !/^https?:/.test(tab.url || '')) return;
    const automatic = !manualBots.has(tabId);
    if (automatic && !(await ClickFlowAutomaticAccess.enabled())) return;
    if (!attempt.signal.aborted) await revealBot(tab, { signal: attempt.signal, automatic });
  } catch (error) {
    if (!attempt.signal.aborted && !['DOCUMENT_CHANGED', 'PAGE_ACCESS_REQUIRED'].includes(error.code)) console.debug('ClickFlow could not follow this tab:', error.message);
  } finally {
    if (followAttempts.get(windowId) === attempt) followAttempts.delete(windowId);
  }
}
const saveBotPreferences = () => chrome.storage.session.set({
  'clickflow-hidden-bots': [...hiddenBots], 'clickflow-manual-bots': [...manualBots],
});
async function markBotOpened(tabId) {
  hiddenBots.delete(tabId);
  manualBots.add(tabId);
  await saveBotPreferences();
}
async function panelMode(windowId) {
  abortFollow(windowId);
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
let configurationRequest;
const initialize = (async () => {
  await ClickFlowStorage.ready;
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const saved = await chrome.storage.session.get(['clickflow-ui-modes', 'clickflow-bot-hosts', 'clickflow-hidden-bots', 'clickflow-manual-bots']);
  for (const id of saved['clickflow-manual-bots'] || []) manualBots.add(id);
  for (const id of saved['clickflow-hidden-bots'] || []) hiddenBots.add(id);
  for (const [key, value] of saved['clickflow-bot-hosts'] || []) grants.set(key, value);
  for (const [key, value] of saved['clickflow-ui-modes'] || []) modes.set(key, value);
})();
function configuration() {
  if (!configurationRequest) {
    configurationRequest = initialize.then(() => providers.refresh())
      .catch(error => ({ error: error.message, providers: [] }))
      .then(value => {
        config = value;
        publish(controller.state());
        return config;
      })
      .finally(() => { configurationRequest = null; });
  }
  return configurationRequest;
}
function post(port, value) { try { port.postMessage(value); } catch { ports.delete(port); } }
function publish(view) {
  for (const [port, info] of ports) {
    const own = (!view.task || info.windowId === view.task.windowId) && (info.kind === 'panel' || !view.task || info.tabId === view.task.tabId || !view.execution?.running);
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
    if (modes.get(tab.windowId) === 'bot' && !hiddenBots.has(tab.id)) await revealBot(tab, options);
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
  if (voiceRun?.windowId === windowId && voiceRun.tabId !== tabId) cancelBotVoice();
  activeSoundTabs.set(windowId, tabId);
  const previous = new Set([...ports.values()].filter(info => info.kind === 'bot' && info.windowId === windowId && info.tabId !== tabId && info.visible !== false).map(info => info.tabId));
  for (const id of previous) surface(id, false, undefined, true).catch(() => {});
  updateVisualSurfaces(windowId);

  const task = controller.state().task;
  if (task?.windowId === windowId && task.tabId !== tabId) sounds?.stop();
  return followActiveTab(windowId, tabId);
});
chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
  if (!tab.active) return;
  if (change.status === 'loading') abortFollow(tab.windowId);
  if (change.status === 'complete') return followActiveTab(tab.windowId, tabId);
});
chrome.windows?.onRemoved?.addListener(windowId => { abortFollow(windowId); modes.delete(windowId); activeSoundTabs.delete(windowId); });
chrome.permissions?.onRemoved?.addListener(async ({ origins }) => {
  if (!origins?.length || await ClickFlowAutomaticAccess.enabled()) return;
  for (const windowId of followAttempts.keys()) abortFollow(windowId);
  const visible = new Set([...ports.values()].filter(info => info.kind === 'bot' && info.visible && !manualBots.has(info.tabId)).map(info => info.tabId));
  for (const tabId of visible) surface(tabId, false).catch(() => {});
  for (const windowId of modes.keys()) updateVisualSurfaces(windowId);
});
chrome.tabs.onRemoved.addListener(tabId => {
  initialize.then(() => {
    const wasHidden = hiddenBots.delete(tabId), wasManual = manualBots.delete(tabId);
    if (wasHidden || wasManual) saveBotPreferences().catch(() => {});
    grants.delete(tabId);
    visualTabs.delete(tabId);
    chrome.storage.session.set({ 'clickflow-bot-hosts': [...grants] }).catch(() => {});
  }).catch(() => {});
});
chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'clickflow:visual-lifetime') return;
  if (port.name !== 'clickflow:ui') return;
  let authenticated = false, requestedVoice;
  port.onMessage.addListener(async message => {
    const id = message?.id;
    if (authenticated && message?.type === 'voice-start') requestedVoice = message.voiceId;
    if (authenticated && ['voice-cancel', 'voice-stop'].includes(message?.type) && requestedVoice === message.voiceId) requestedVoice = null;
    try {
      await initialize; await controller.ready;
      if (!authenticated) {
        if (message?.type !== 'subscribe') throw new Error('Subscribe before sending commands.');
        const sender = port.sender;
        let info;
        if (panelSender(sender) && Number.isInteger(message.windowId)) {
          info = { kind: 'panel', windowId: message.windowId, visible: true };
        } else {
          const grant = grants.get(sender?.tab?.id);
          if (sender?.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== `${extensionOrigin}/launcher.html` || sender.frameId === 0 || !grant || grant.token !== message.token) throw new Error('This ClickFlow surface is not authorized.');
          info = { kind: 'bot', windowId: grant.windowId, tabId: sender.tab.id, hostDocumentId: grant.documentId, visible: false };
          await chrome.scripting.executeScript({ target: { tabId: info.tabId, documentIds: [info.hostDocumentId] }, func: () => true });
        }
        ports.set(port, info);
        authenticated = true;
        updateVisualSurfaces(info.windowId);
        controller.reviewConnected();
        // Display the shared task immediately, independently of provider metadata.
        publish(controller.state());
        if (info.kind === 'panel') await panelMode(info.windowId);
        post(port, { type: 'reply', id, value: { windowId: info.windowId, tabId: info.tabId } });
        if (!config || config.error) void configuration();
        return;
      }
      const info = ports.get(port);
      if (!info) throw new Error('This panel is no longer connected.');
      if (message.type === 'voice-cancel' || message.type === 'voice-stop') {
        if (voiceRun?.ui === port && voiceRun.id === message.voiceId) {
          if (message.type === 'voice-stop' && voiceRun.phase === 'recording') voiceRun.audio.postMessage({ type: 'stop' });
          else if (message.type === 'voice-cancel' || voiceRun.phase === 'requesting') cancelBotVoice();
        }
        post(port, { type: 'reply', id, value: true });
        return;
      }
      await validateBot(info);
      let value;
      switch (message.type) {
        case 'bot-mode': {
          if (info.kind !== 'panel') throw new Error('Switch from the panel.');
          if (!chrome.sidePanel.close || !chrome.sidePanel.onClosed) throw new Error('Bot mode requires Chrome 142 or newer.');
          const [tab] = await chrome.tabs.query({ windowId: info.windowId, active: true });
          if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('Open an authorized regular webpage first.');
          try {
            modes.set(info.windowId, 'bot');
            await markBotOpened(tab.id);
            await chrome.storage.session.set({ 'clickflow-ui-modes': [...modes] });
            if (!await revealBot(tab)) throw new Error('The active tab changed while opening ClickFlow.');
            await chrome.sidePanel.close({ windowId: info.windowId });
          } catch (error) { await panelMode(info.windowId); throw error; }
          value = true; break;
        }
        case 'voice-start':
          if (info.kind !== 'bot' || info.visible === false || typeof message.voiceId !== 'string' || message.voiceId.length > 64) throw new Error('Open the floating bot to record.');
          if (requestedVoice === message.voiceId && ports.has(port)) await startBotVoice(port, info, message.voiceId);
          value = true; break;
        case 'voice-permission':
          if (info.kind !== 'bot' || info.visible === false) throw new Error('Open the floating bot to enable the microphone.');
          await chrome.tabs.create({ windowId: info.windowId, url: chrome.runtime.getURL('microphone.html'), active: true });
          value = true; break;
        case 'hide-bot':
          if (controller.busy) throw new Error('Stop the task before hiding ClickFlow.');
          if (info.kind === 'bot') {
            hiddenBots.add(info.tabId);
            abortFollow(info.windowId);
            await saveBotPreferences();
            await surface(info.tabId, false);
            updateVisualSurfaces(info.windowId);
          }
          value = true; break;
        case 'start': {
          cancelBotVoice();
          await ClickFlowStorage.ready;
          const tabId = info.kind === 'bot' ? info.tabId : message.tabId;
          const target = await chrome.tabs.get(tabId);
          if (target.windowId !== info.windowId) throw new Error('Target belongs to another window.');
          value = await controller.start({
            task: message.task, requestId: message.requestId, tabId,
            provider: ClickFlowStorage.getItem('clickflow-provider') || 'openrouter',
            liveWorkflow: true,
            attachments: message.attachments,
            preferredGeminiModel: ClickFlowStorage.getItem('clickflow-gemini-model'),
          });
          chrome.runtime.sendMessage({ type: 'clickflow:task-started' }).catch(() => {});
          break;
        }
        case 'stop': sounds?.stop(); controller.stop(); value = true; break;
        case 'retry-step':
          await authorizeReview(info);
          value = RelayExtension.retry(message.retryId); break;
        case 'confirm':
        case 'reject':
          await authorizeReview(info);
          value = controller[message.type](message.reviewId); break;
        case 'answer-destination':
          await authorizeReview(info);
          controller.answerDestination(message.questionId, message.url, message.remember === true, message.choiceIndex); value = true; break;
        case 'test-sound':
          if (info.kind !== 'panel') throw new Error('Open Settings to test sounds.');
          value = await sounds?.play('attention', true); break;
        case 'refresh-config':
          if (!controller.busy) await configuration();
          value = true; break;
        default: throw new Error('Unsupported ClickFlow UI message.');
      }
      post(port, { type: 'reply', id, value });
    } catch (error) { post(port, { type: 'reply', id, error: error.message }); }
  });
  port.onDisconnect.addListener(() => {
    requestedVoice = null;
    if (voiceRun?.ui === port) endVoice(voiceRun);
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
    abortFollow(tab.windowId);
    modes.set(tab.windowId, 'bot');
    await markBotOpened(tab.id);
    await chrome.storage.session.set({ 'clickflow-ui-modes': [...modes] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
    const value = { type: 'clickflow:page-access', tabId: tab.id, windowId: tab.windowId };
    for (const fn of accessListeners) fn(value, { id: chrome.runtime.id });
    chrome.runtime.sendMessage(value).catch(() => {});
    if (!await revealBot(tab)) return;
    if (chrome.sidePanel.close) await chrome.sidePanel.close({ windowId: tab.windowId });
  })().catch(error => {
    chrome.action.setBadgeText({ text: '!' }).catch(() => {});
    chrome.action.setTitle?.({ title: 'ClickFlow: ' + error.message }).catch(() => {});
    console.error(error);
  });
});
chrome.commands.onCommand.addListener(command => { if (command === 'stop-task') { sounds?.stop(); controller.stop(); } });
ClickFlowStorage.subscribe(keys => {
  if (!controller.busy && keys.includes('clickflow-provider')) void configuration();
});
