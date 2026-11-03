(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  const backend = 'http://127.0.0.1:3000';
  let busy = false;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular web page and click the Relay toolbar icon on that tab.');
    return tab;
  }
  async function run(task, onProgress) {
    if (busy) throw new Error('A task is already running.');
    busy = true;
    const completed = [];
    let script = '';
    let pending = null;
    let cancelled = false;
    let tab;
    const controller = new AbortController();
    const cancel = () => { cancelled = true; controller.abort(); };
    const activated = () => cancel();
    const removed = (id) => { if (id === tab?.id) cancel(); };
    const updated = (id, info) => { if (id === tab?.id && info.status === 'loading' && !pending) cancel(); };
    const send = (status, detail = '') => onProgress({ status, detail, script, completed: [...completed], pending });
    const ensureActive = async () => {
      if (cancelled || (await activeTab()).id !== tab.id) throw new Error('Target tab changed. Start a new task on the desired tab.');
    };
    try {
      tab = await activeTab();
      chrome.tabs.onActivated.addListener(activated);
      chrome.tabs.onRemoved.addListener(removed);
      chrome.tabs.onUpdated.addListener(updated);
      send('Reading page');
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dom-extractor.js', 'relay-script.js', 'page-runtime.js'] });
      } catch { throw new Error('Page access is unavailable. Click the Relay toolbar icon on this tab, then try again. Chrome internal pages and the Web Store cannot be controlled.'); }
      await ensureActive();
      const [captured] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.RelayPage.capture() });
      const snapshot = captured.result;
      const documentId = captured.documentId;
      if (!snapshot?.snapshotId || !documentId) throw new Error('Unable to capture this page.');
      console.log('[Relay] Filtered DOM snapshot:\n' + snapshot.snapshotText);
      const invoke = async (method, args) => {
        await ensureActive();
        const [response] = await chrome.scripting.executeScript({
          target: { tabId: tab.id, documentIds: [documentId] },
          func: (operation, parameters) => {
            try { return { ok: true, value: globalThis.RelayPage[operation](...parameters) }; }
            catch (error) { return { ok: false, error: error.message }; }
          }, args: [method, args],
        });
        if (!response?.result?.ok) throw new Error(response?.result?.error || 'Target document is no longer available.');
        return response.result.value;
      };
      send('Generating script');
      const timeout = setTimeout(() => controller.abort(), 125000);
      let response;
      try {
        response = await fetch(`${backend}/api/llm/script`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task, snapshotId: snapshot.snapshotId, snapshotText: snapshot.snapshotText }), signal: controller.signal,
        });
      } catch (error) {
        if (cancelled) throw new Error('Target tab changed. Task stopped.');
        throw new Error(error.name === 'AbortError' ? 'OpenRouter request timed out.' : 'Cannot reach the Relay server. Start npm run dev on port 3000.');
      } finally { clearTimeout(timeout); }
      const body = await response.json();
      const rawResponse = body.rawResponse ?? body.script ?? body.error ?? '(empty response)';
      console.log('[Relay] Raw LLM response:\n' + rawResponse);
      await invoke('logResponse', [rawResponse]);
      if (!response.ok) throw new Error(body.error || 'OpenRouter request failed.');
      if (body.snapshotId !== snapshot.snapshotId) throw new Error('Response does not match the current snapshot.');
      const parsed = globalThis.RelayScript.parseResponse({ action: body.action });
      script = parsed.action;
      const commands = parsed.commands;
      if (!commands.length) { send('No action generated', 'The model found no supported, unambiguous action for this task.'); return; }
      await invoke('validate', [snapshot.snapshotId, script]);
      send('Running');
      for (let index = 0; index < commands.length; index++) {
        await ensureActive();
        pending = commands[index]; send('Running', `Dispatching command ${index + 1} of ${commands.length}`);
        try {
          const result = await invoke('execute', [snapshot.snapshotId, index]);
          completed.push(result); pending = null;
        } catch (error) {
          throw new Error(`${error.message}${pending.action === 'click' ? ' The click may have triggered navigation; its outcome is unconfirmed.' : ''}`);
        }
        send('Running', `Dispatched ${completed.length} of ${commands.length} commands`);
      }
      send('Commands dispatched', 'Check the page for the result. Dispatching a command does not verify that the requested task succeeded.');
    } catch (error) {
      send('Stopped', error.message);
    } finally {
      busy = false;
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onRemoved.removeListener(removed);
      chrome.tabs.onUpdated.removeListener(updated);
    }
  }
  globalThis.RelayExtension = Object.freeze({ run, activeTab, get busy() { return busy; } });
})();
