(() => {
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  const listeners = new Set(), voiceListeners = new Set(), pending = new Map();
  let port, state = { task: null, execution: null }, config, closed = false, connection, authorizedWindowId, authorizedTabId;
  function request(type, fields = {}) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('ClickFlow controller did not respond. No request was replayed.')); }, 15000);
      pending.set(id, { resolve, reject, timer });
      try { port.postMessage({ type, id, ...fields }); }
      catch { clearTimeout(timer); pending.delete(id); reject(new Error('ClickFlow is reconnecting. Try again when ready.')); }
    });
  }
  function emit() { for (const listener of listeners) listener(state, config); }
  async function connect() {
    await ClickFlowStorage.ready;
    if (closed) return;
    port = chrome.runtime.connect({ name: 'clickflow:ui' });
    port.onMessage.addListener(message => {
      if (message.type === 'state') { state = message.state; config = message.config; emit(); }
      else if (message.type === 'hide-launcher' && authorizedTabId != null) parent.postMessage({ type: 'hide', force: true }, '*');
      else if (message.type === 'voice') { for (const listener of voiceListeners) listener(message); }
      else if (message.type === 'log') console.log(`[ClickFlow step ${message.record.step}] ${message.record.type}:`, message.record.value);
      else if (message.type === 'reply') {
        const entry = pending.get(message.id);
        if (entry) { clearTimeout(entry.timer); pending.delete(message.id); message.error ? entry.reject(new Error(message.error)) : entry.resolve(message.value); }
      }
    });
    port.onDisconnect.addListener(() => {
      for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('ClickFlow disconnected. No command will be replayed.')); }
      pending.clear(); port = null; connection = null;
      for (const listener of voiceListeners) listener({ phase: 'disconnected' });
      if (!closed) {
        if (state.execution?.running) {
          state = { ...state, execution: { ...state.execution, status: 'Reconnecting', detail: 'Checking the saved task state…' } }; emit();
          ensureConnection().catch(() => {});
        }
      }
    });
    const windowId = (await chrome.windows.getCurrent()).id;
    const token = new URLSearchParams(location.hash.slice(1)).get('token');
    const subscription = await request('subscribe', { windowId, token });
    authorizedWindowId = subscription.windowId; authorizedTabId = subscription.tabId;
  }
  function ensureConnection() {
    if (!connection) connection = connect().catch(error => { connection = null; throw error; });
    return connection;
  }
  const ready = ensureConnection();
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!closed && sender.id === chrome.runtime.id && !sender.tab && message?.type === 'clickflow:task-started') ensureConnection().catch(() => {});
  });
  addEventListener('focus', () => { if (!closed) ensureConnection().catch(() => {}); });
  ready.catch(error => { config = { error: error.message }; emit(); });
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular page and click ClickFlow’s toolbar icon.');
    return tab;
  }
  async function start(task) {
    await ensureConnection(); await ClickFlowStorage.flush();
    const tab = authorizedTabId ? { id: authorizedTabId } : await activeTab();
    return request('start', { task, requestId: crypto.randomUUID(), tabId: tab?.id });
  }
  async function run(task, onProgress = () => {}) {
    const result = await start(task);
    return new Promise(resolve => {
      const update = value => {
        if (value.task?.id !== result.runId) return;
        onProgress(value.execution);
        if (!value.execution?.running) { listeners.delete(update); resolve(); }
      };
      listeners.add(update); update(state);
    });
  }
  const send = async (type, value) => { await ensureConnection(); return request(type, value); };
  const quiet = (type, value) => send(type, value).catch(error => console.error(error.message));
  async function openSettings(target) {
    if (!Number.isInteger(authorizedWindowId)) throw new Error('ClickFlow is connecting. Try again in a moment.');
    const slot = 'clickflow-open-key-settings-' + authorizedWindowId;
    // Call Chrome synchronously while the click still carries user activation.
    const opened = chrome.sidePanel.open({ windowId: authorizedWindowId });
    await Promise.all([opened, chrome.storage.session.set({ [slot]: { target, time: Date.now() } })]);
  }
  globalThis.RelayExtension = Object.freeze({ ready, start, run, activeTab,
    subscribe(fn) { listeners.add(fn); fn(state, config); return () => listeners.delete(fn); },
    voiceStart: voiceId => send('voice-start', { voiceId }),
    voiceStop: voiceId => send('voice-stop', { voiceId }),
    voiceCancel: voiceId => quiet('voice-cancel', { voiceId }),
    voicePermission: () => send('voice-permission'),
    subscribeVoice(fn) { voiceListeners.add(fn); return () => voiceListeners.delete(fn); },
    testSound: () => send('test-sound'),
    switchToBot: () => send('bot-mode'), hideBot: () => quiet('hide-bot'),
    retry: retryId => send('retry-step', { retryId }),
    stop: () => quiet('stop'), confirm: reviewId => send('confirm', { reviewId }), reject: reviewId => send('reject', { reviewId }),
    answerDestination: (questionId, url, remember = false, choiceIndex) => send('answer-destination', { questionId, url, remember, choiceIndex }),
    refreshConfig: () => quiet('refresh-config'),
    openKeySettings: () => openSettings('key'),
    openTabSettings: () => openSettings('tabs'),
    openPanel: () => chrome.sidePanel.open({ windowId: authorizedWindowId }),
    get busy() { return Boolean(state.execution?.running); },
  });
  addEventListener('pagehide', () => { closed = true; port?.disconnect(); }, { once: true });
})();
