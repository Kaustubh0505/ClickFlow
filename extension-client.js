(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  let busy = false, stopRun = null;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular web page and click the ClickFlow toolbar icon on that tab.');
    return tab;
  }
  async function run(task, onProgress) {
    if (busy) throw new Error('A task is already running.');
    busy = true;
    const completed = [], history = [], recoveryAttempts = [], seen = new Set(), controller = new AbortController();
    let script = '', pending = null, step = 1, tab, stopReason = '', lastState, recoveries = 0, recoveryContext;
    const recoverable = new Set(['UNKNOWN_REFERENCE', 'DETACHED_TARGET', 'TARGET_CHANGED', 'SNAPSHOT_CHANGED', 'DOCUMENT_CHANGED', 'MODEL_BLOCKED', 'NO_PROGRESS', 'UNSUPPORTED_ACTION']);
    const cancel = (reason) => { stopReason = reason; controller.abort(); };
    stopRun = () => cancel('Stopped by user.');
    const activated = () => cancel('Target tab changed. Task stopped.');
    const removed = (id) => { if (id === tab?.id) cancel('Target tab closed.'); };
    const send = (status, detail = '', running = true) => {
      lastState = { status, detail, step, script, completed: [...completed], pending, running, recoveryReason: recoveryContext?.message || '', recoveryAttempts: [...recoveryAttempts] };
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
      catch { throw new Error('Page access is unavailable. Click the ClickFlow toolbar icon on this tab, then start again.'); }
      await ensureActive();
    };
    const capture = (settle = true) => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async (step, settle) => {
      if (settle) await globalThis.RelayPage.settle(); return globalThis.RelayPage.capture(step);
    }, args: [step, settle] });
    try {
      tab = await activeTab();
      chrome.tabs.onActivated.addListener(activated); chrome.tabs.onRemoved.addListener(removed);
      for (step = 1; step <= 13; step++) {
        script = ''; pending = null;
        send('Reading page');
        await inject();
        let captured;
        try { [captured] = await capture(); }
        catch {
          // Retry observation once when navigation destroys the settling document.
          await inject(); [captured] = await capture();
        }
        await ensureActive();
        const controlDeadline = Date.now() + 10000;
        while (captured?.result && !RelayScript.references(captured.result.snapshotText).length) {
          send('Waiting for page controls', 'No usable controls yet; observing for up to 10 seconds.');
          if (Date.now() >= controlDeadline) {
            console.log('[ClickFlow] DOM diagnostics:', captured.result.stats);
            throw new Error(`No usable controls detected. Diagnostics: ${JSON.stringify(captured.result.stats || {})}. ${captured.result.snapshotText}`);
          }
          await pause(500); await ensureActive(); await inject(); [captured] = await capture(false);
        }
        const snapshot = captured?.result, documentId = captured?.documentId;
        if (!snapshot?.snapshotId || !documentId) throw new Error('Unable to capture this page.');
        const invoke = async (operation, parameters) => {
          await ensureActive();
          let results;
          try { results = await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [documentId] },
            func: async (operation, parameters) => {
              try { return { ok: true, value: await globalThis.RelayPage[operation](...parameters) }; }
              catch (error) { return { ok: false, error: error.message, code: error.code, dispatched: error.dispatched }; }
            }, args: [operation, parameters] });
          } catch (error) {
            await ensureActive();
            const [current] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
            if (current?.documentId && current.documentId !== documentId) throw Object.assign(new Error('Target document changed.'), { code: 'DOCUMENT_CHANGED', dispatched: operation === 'execute' });
            throw error;
          }
          const [response] = results;
          if (!response?.result?.ok) throw Object.assign(new Error(response?.result?.error || 'Target document is no longer available.'), { code: response?.result?.code, dispatched: response?.result?.dispatched });
          return response.result.value;
        };
        try {
        console.log(`[ClickFlow step ${step}] Filtered DOM snapshot:\n${snapshot.snapshotText}`);
        console.log(`[ClickFlow step ${step}] DOM diagnostics:`, snapshot.stats);
        let screenshot;
        if (step === 1 || recoveryContext) {
          send(recoveryContext ? `Capturing recovery screenshot — attempt ${recoveries} of 2` : 'Capturing screenshot', recoveryContext?.message || '');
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
        send(recoveryContext ? 'Replanning' : 'Generating next action', recoveryContext?.message || '');
        const requestController = new AbortController();
        const abortRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', abortRequest, { once: true });
        const timeout = setTimeout(abortRequest, 125000);
        let body, response;
        try {
          response = await fetch('http://127.0.0.1:3000/api/llm/script', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task, snapshotId: snapshot.snapshotId, snapshotText: snapshot.snapshotText, history, ...(recoveryContext ? { recoveryContext } : {}), ...(screenshot ? { screenshot } : {}) }), signal: requestController.signal });
          body = await response.json();
        } catch {
          if (controller.signal.aborted) throw new Error(stopReason);
          throw new Error(requestController.signal.aborted ? 'OpenRouter request timed out.' : 'Cannot read the ClickFlow server response. Check the server on port 3000.');
        } finally { screenshot = undefined; clearTimeout(timeout); controller.signal.removeEventListener('abort', abortRequest); }
        await ensureActive();
        const raw = body.rawResponse ?? body.script ?? body.error ?? '(empty response)';
        console.log(`[ClickFlow step ${step}] Raw LLM response:\n${raw}`);
        if (!response.ok) {
          try { await invoke('logResponse', [raw, step]); } catch { /* Preserve the provider error rather than retrying it as a document change. */ }
          script = typeof body.action === 'string' ? body.action : '';
          throw Object.assign(new Error(body.error || 'OpenRouter request failed.'), { code: body.code });
        }
        await invoke('logResponse', [raw, step]);
        if (body.snapshotId !== snapshot.snapshotId) throw new Error('Response does not match the current snapshot.');
        const decision = RelayScript.parseDecision({ status: body.status, action: body.action, reason: body.reason });
        script = decision.action;
        if (decision.status === 'done') { send('Model reports complete', decision.reason); return; }
        if (decision.status === 'blocked') throw Object.assign(new Error(decision.reason), { code: 'MODEL_BLOCKED' });
        if (history.length >= 10) throw new Error('Reached the limit of 10 dispatched commands.');
        const command = decision.commands[0];
        RelayScript.validateReferences(decision.commands, snapshot.snapshotText);
        const label = command.id ? snapshot.snapshotText.split('\n').find((line) => line.startsWith(`[${command.id}] `))?.replace(/^\[e\d+\] /, '') : snapshot.focusedTarget || 'page';
        const normalizedPage = snapshot.snapshotText.replace(/^\[e\d+\] /gm, '');
        const key = JSON.stringify([snapshot.url, normalizedPage, { ...command, id: undefined }, label]);
        if (seen.has(key)) throw Object.assign(new Error('Repeated action on the same target and unchanged page.'), { code: 'NO_PROGRESS' });
        await invoke('validate', [snapshot.snapshotId, script]);
        pending = command; send('Running', `Dispatching step ${step}`);
        const entry = { command: script, target: (label || 'unknown target').slice(0, 500), outcome: 'dispatched', url: snapshot.url || tab.url };
        const editing = ['type', 'fill', 'clear'].includes(command.action);
        let editFailed = false;
        try { await invoke('execute', [snapshot.snapshotId, 0]); }
        catch (error) {
          if (error.dispatched === false && recoverable.has(error.code)) { pending = null; throw error; }
          if (editing && error.dispatched !== false) {
            entry.outcome = 'unconfirmed'; editFailed = true;
          } else {
          await ensureActive(); await ready();
          // Only an observed document change makes a lost execution result uncertain.
          const [current] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
          if (!current?.documentId || current.documentId === documentId) throw error;
          entry.outcome = 'unconfirmed';
          }
        }
        if (editing && !editFailed) {
          send('Verifying text change');
          try {
            await invoke('settle', []);
            const verification = await invoke('verifyEdit', [snapshot.snapshotId, 0]);
            editFailed = verification.verified !== true;
          } catch { editFailed = true; }
          if (editFailed) entry.outcome = 'unconfirmed';
        }
        seen.add(key);
        history.push(entry); completed.push({ ...command, ...entry, ...(editing ? { editVerified: !editFailed } : {}) }); pending = null;
        if (editFailed) { await ensureActive(); throw new Error('Text change could not be verified. No automatic replay was attempted.'); }
        recoveryContext = undefined;
        send('Running', `Step ${step} ${entry.outcome === 'unconfirmed' ? 'outcome unconfirmed after navigation' : 'dispatched'}`);
        } catch (error) {
          await ensureActive();
          if (!pending && error.dispatched !== true && recoverable.has(error.code) && recoveries < 2 && step < 13) {
            recoveries++;
            recoveryContext = { code: error.code, message: error.message.slice(0, 500), action: script.slice(0, 4000) };
            recoveryAttempts.push({ ...recoveryContext, attempt: recoveries });
            send(`Refreshing page context — recovery ${recoveries} of 2`, error.message);
            continue;
          }
          if (recoverable.has(error.code) && recoveries >= 2) {
            if (error.code === 'MODEL_BLOCKED') { send('Blocked', `Recovery limit reached after two replans: ${error.message}`); return; }
            throw new Error(`Recovery limit reached after two replans: ${error.message}`);
          }
          throw error;
        }
      }
      throw new Error('Reached the limit of 13 model calls.');
    } catch (error) { send('Stopped', error.message); }
    finally {
      busy = false; stopRun = null;
      chrome.tabs.onActivated.removeListener(activated); chrome.tabs.onRemoved.removeListener(removed);
      if (lastState) onProgress({ ...lastState, running: false });
    }
  }
  globalThis.RelayExtension = Object.freeze({ run, activeTab, stop: () => stopRun?.(), get busy() { return busy; } });
})();
