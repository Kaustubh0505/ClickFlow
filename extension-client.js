(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  let busy = false, stopRun = null;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular web page and click the Relay toolbar icon on that tab.');
    return tab;
  }
  async function run(task, onProgress) {
    if (busy) throw new Error('A task is already running.');
    busy = true;
    const completed = [], history = [], seen = new Set(), controller = new AbortController();
    let script = '', pending = null, step = 1, tab, stopReason = '', lastState;
    const cancel = (reason) => { stopReason = reason; controller.abort(); };
    stopRun = () => cancel('Stopped by user.');
    const activated = () => cancel('Target tab changed. Task stopped.');
    const removed = (id) => { if (id === tab?.id) cancel('Target tab closed.'); };
    const send = (status, detail = '', running = true) => {
      lastState = { status, detail, step, script, completed: [...completed], pending, running };
      onProgress(lastState);
    };
    const ensureActive = async () => {
      if (controller.signal.aborted) throw new Error(stopReason);
      if ((await activeTab()).id !== tab.id) throw new Error('Target tab changed. Task stopped.');
      if (controller.signal.aborted) throw new Error(stopReason);
    };
    const pause = (ms) => new Promise((resolve, reject) => {
      if (controller.signal.aborted) { reject(new Error(stopReason)); return; }
      const abort = () => { clearTimeout(timer); reject(new Error(stopReason)); };
      const timer = setTimeout(() => { controller.signal.removeEventListener('abort', abort); resolve(); }, ms);
      controller.signal.addEventListener('abort', abort, { once: true });
    });
    const ready = async () => {
      const deadline = Date.now() + 15000;
      while (true) {
        await ensureActive();
        const current = await activeTab();
        if (current.status !== 'loading') return;
        if (Date.now() >= deadline) throw new Error('Page navigation did not finish within 15 seconds.');
        await pause(100);
      }
    };
    const inject = async () => {
      await ready();
      try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dom-extractor.js', 'relay-script.js', 'page-runtime.js'] }); }
      catch { throw new Error('Page access is unavailable. Click the Relay toolbar icon on this tab, then start again.'); }
      await ensureActive();
    };
    const capture = () => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async (step) => {
      await globalThis.RelayPage.settle(); return globalThis.RelayPage.capture(step);
    }, args: [step] });
    try {
      tab = await activeTab();
      chrome.tabs.onActivated.addListener(activated); chrome.tabs.onRemoved.addListener(removed);
      for (step = 1; step <= 11; step++) {
        send('Reading page');
        await inject();
        let captured;
        try { [captured] = await capture(); }
        catch {
          // Retry observation once when navigation destroys the settling document.
          await inject(); [captured] = await capture();
        }
        await ensureActive();
        const snapshot = captured?.result, documentId = captured?.documentId;
        if (!snapshot?.snapshotId || !documentId) throw new Error('Unable to capture this page.');
        const invoke = async (operation, parameters) => {
          await ensureActive();
          const [response] = await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [documentId] },
            func: (operation, parameters) => {
              try { return { ok: true, value: globalThis.RelayPage[operation](...parameters) }; }
              catch (error) { return { ok: false, error: error.message }; }
            }, args: [operation, parameters] });
          if (!response?.result?.ok) throw new Error(response?.result?.error || 'Target document is no longer available.');
          return response.result.value;
        };
        console.log(`[Relay step ${step}] Filtered DOM snapshot:\n${snapshot.snapshotText}`);
        let screenshot;
        if (step === 1) {
          send('Capturing screenshot');
          try {
            const before = await invoke('viewState', [snapshot.snapshotId]);
            if (JSON.stringify(before) !== JSON.stringify(snapshot.viewState)) throw new Error('Page viewport changed after DOM capture.');
            await ensureActive();
            const current = await activeTab();
            const source = await chrome.tabs.captureVisibleTab(current.windowId, { format: 'jpeg', quality: 70 });
            await ensureActive();
            const after = await invoke('viewState', [snapshot.snapshotId]);
            if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Page viewport changed during capture.');
            screenshot = await RelayScreenshot.resize(source);
            await ensureActive();
            if (JSON.stringify(after) !== JSON.stringify(await invoke('viewState', [snapshot.snapshotId]))) throw new Error('Page viewport changed during image preparation.');
          } catch (error) { throw new Error(`Screenshot capture failed: ${error.message} No model request was sent.`); }
        }
        send('Generating next action');
        const requestController = new AbortController();
        const abortRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', abortRequest, { once: true });
        const timeout = setTimeout(abortRequest, 125000);
        let body, response;
        try {
          response = await fetch('http://127.0.0.1:3000/api/llm/script', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task, snapshotId: snapshot.snapshotId, snapshotText: snapshot.snapshotText, history, ...(screenshot ? { screenshot } : {}) }), signal: requestController.signal });
          body = await response.json();
        } catch {
          if (controller.signal.aborted) throw new Error(stopReason);
          throw new Error(requestController.signal.aborted ? 'OpenRouter request timed out.' : 'Cannot read the Relay server response. Check the server on port 3000.');
        } finally { screenshot = undefined; clearTimeout(timeout); controller.signal.removeEventListener('abort', abortRequest); }
        await ensureActive();
        const raw = body.rawResponse ?? body.script ?? body.error ?? '(empty response)';
        console.log(`[Relay step ${step}] Raw LLM response:\n${raw}`);
        await invoke('logResponse', [raw, step]);
        if (!response.ok) throw new Error(body.error || 'OpenRouter request failed.');
        if (body.snapshotId !== snapshot.snapshotId) throw new Error('Response does not match the current snapshot.');
        const decision = RelayScript.parseDecision({ status: body.status, action: body.action, reason: body.reason });
        script = decision.action;
        if (decision.status === 'done') { send('Model reports complete', decision.reason); return; }
        if (decision.status === 'blocked') { send('Blocked', decision.reason); return; }
        if (history.length >= 10) throw new Error('Reached the limit of 10 dispatched commands.');
        const command = decision.commands[0];
        const label = command.id ? snapshot.snapshotText.split('\n').find((line) => line.startsWith(`[${command.id}] `))?.replace(/^\[e\d+\] /, '') : snapshot.focusedTarget || 'page';
        const normalizedPage = snapshot.snapshotText.replace(/^\[e\d+\] /gm, '');
        const key = JSON.stringify([snapshot.url, normalizedPage, { ...command, id: undefined }, label]);
        if (seen.has(key)) throw new Error('Repeated action on the same target and unchanged page. Task stopped.');
        seen.add(key);
        await invoke('validate', [snapshot.snapshotId, script]);
        pending = command; send('Running', `Dispatching step ${step}`);
        const entry = { command: script, target: (label || 'unknown target').slice(0, 500), outcome: 'dispatched', url: snapshot.url || tab.url };
        try { await invoke('execute', [snapshot.snapshotId, 0]); }
        catch (error) {
          await ensureActive(); await ready();
          // Only an observed document change makes a lost execution result uncertain.
          const [current] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
          if (!current?.documentId || current.documentId === documentId) throw error;
          entry.outcome = 'unconfirmed';
        }
        history.push(entry); completed.push({ ...command, ...entry }); pending = null;
        send('Running', `Step ${step} ${entry.outcome === 'unconfirmed' ? 'outcome unconfirmed after navigation' : 'dispatched'}`);
      }
    } catch (error) { send('Stopped', error.message); }
    finally {
      busy = false; stopRun = null;
      chrome.tabs.onActivated.removeListener(activated); chrome.tabs.onRemoved.removeListener(removed);
      if (lastState) onProgress({ ...lastState, running: false });
    }
  }
  globalThis.RelayExtension = Object.freeze({ run, activeTab, stop: () => stopRun?.(), get busy() { return busy; } });
})();
