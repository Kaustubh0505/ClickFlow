(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  let busy = false, stopRun = null, pendingReview = null;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular web page and click the ClickFlow toolbar icon on that tab.');
    return tab;
  }
  async function run(task, onProgress, { provider = 'openrouter', tabId, onCheckpoint = async () => {}, onTarget = async () => {}, onLog = () => {}, onReviewSurface = async () => {}, getUIRevision = () => 0 } = {}) {
    if (busy) throw new Error('A task is already running.');
    if (!['openrouter', 'gemini'].includes(provider)) throw new Error('Unknown model provider.');
    const providerName = provider === 'gemini' ? 'Google Gemini' : 'OpenRouter';
    busy = true;
    const completed = [], history = [], recoveryAttempts = [], seen = new Set(), controller = new AbortController();
    let script = '', pending = null, step = 1, tab, stopReason = '', lastState, recoveries = 0, recoveryContext, contextChange, browserTabs, pinnedWindowId, confirmation = null, clearReview = null, reviewSequence = 0, previousObservation = null, lastOutcome = 'none';
    const recoverable = new Set(RelayRecovery.codes);
    const cancel = (reason) => {
      stopReason = reason; controller.abort();
      if (tab?.id != null) chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.RelayPage?.cancelWait() }).catch(() => {});
    };
    stopRun = () => cancel('Stopped by user.');
    const activated = (info) => { if (!browserTabs?.acceptsActivation(info)) cancel('Target tab changed. Task stopped.'); };
    const removed = (id) => { if (id === tab?.id) cancel('Target tab closed.'); };
    const focused = (id) => { if (id >= 0 && pinnedWindowId != null && id !== pinnedWindowId) cancel('Target window changed. Task stopped.'); };
    const detached = (id) => { if (id === tab?.id) cancel('Target tab moved to another window.'); };
    const permissionRemoved = (value) => { if (value.origins?.length) cancel('Website permission was revoked. Task stopped.'); if (pendingReview) cancel('Page permission changed while awaiting confirmation.'); if (browserTabs && value.permissions?.includes('tabs')) { RelayTabs.disable(); cancel('Tab permission was revoked.'); } };
    const updated = (id, change) => { if (pendingReview && id === tab?.id && (change.status === 'loading' || change.url)) cancel('Page changed while awaiting confirmation. Start a new task to review again.'); };
    const closedPanel = () => cancel('Panel closed. Task stopped.');
    const send = (status, detail = '', running = true) => {
      lastState = { status, detail, step, script, completed: [...completed], pending, confirmation, running, recoveryReason: recoveryContext?.message || '', recoveryAttempts: [...recoveryAttempts] };
      onProgress(lastState);
    };
    const currentRunTab = async () => {
      if (pinnedWindowId == null) return activeTab();
      const [active] = await chrome.tabs.query({ windowId: pinnedWindowId, active: true });
      if (active?.status === 'loading' && !/^https?:\/\//.test(active.url || '') && /^https?:\/\//.test(active.pendingUrl || '')) return { ...active, url: active.pendingUrl };
      if (!active || active.incognito || !/^https?:\/\//.test(active.url || '')) throw new Error('Target page is unavailable or restricted.');
      return active;
    };
    const ensureActive = async () => {
      if (controller.signal.aborted) throw new Error(stopReason);
      if ((await currentRunTab()).id !== tab.id) throw new Error('Target tab changed. Task stopped.');
      if (controller.signal.aborted) throw new Error(stopReason);
    };
    const awaitConfirmation = (review, check) => new Promise((resolve, reject) => {
      let settled = false, checking = false, accepting = false;
      const id = `review-${++reviewSequence}-${Date.now()}`;
      const cleanup = () => {
        clearTimeout(expiry); clearInterval(monitor); controller.signal.removeEventListener('abort', aborted);
        if (pendingReview?.id === id) pendingReview = null;
        confirmation = null;
      };
      const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
      const aborted = () => finish(new Error(stopReason || 'Stopped by user.'));
      const expiry = setTimeout(() => finish(new Error('Confirmation expired. Start a new task to review again.')), 300000);
      const monitor = setInterval(async () => {
        if (checking || settled) return; checking = true;
        try { await check(); } catch { finish(new Error('Page or details changed—review again in a new task.')); }
        finally { checking = false; }
      }, 500);
      pendingReview = { id,
        confirm: (candidate) => {
          if (candidate !== id || settled || accepting) return false;
          accepting = true;
          Promise.resolve().then(check).then(() => finish(), () => finish(new Error('Page or details changed—review again in a new task.')));
          return true;
        },
        reject: (candidate) => { if (candidate !== id || settled) return false; cancel('Cancelled before the proposed action was dispatched.'); return true; },
      };
      controller.signal.addEventListener('abort', aborted, { once: true });
      if (controller.signal.aborted) { aborted(); return; }
      confirmation = { ...review, id };
      send('Awaiting confirmation', 'Review the details on the website. Approval authorizes this action once; it does not verify the transaction details.');
    });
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
        const current = await currentRunTab();
        if (current.status !== 'loading') return;
        if (Date.now() >= deadline) throw new Error('Page navigation did not finish within 15 seconds.');
        await pause(100);
      }
    };
    const inject = async () => {
      const attachmentDeadline = Date.now() + 15000;
      while (true) {
        await ready();
        try {
          send('Reading page', 'Preparing the current page.');
          await onTarget(tab, { signal: controller.signal });
          await ensureActive();
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-ui.js', 'action-visuals.js', 'dom-extractor.js', 'relay-script.js', 'page-runtime.js'] });
          if (globalThis.ClickFlowController) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.ClickFlowPageUI?.restoreFocus?.() });
          break;
        }
        catch (error) {
          if (error.code === 'DOCUMENT_CHANGED') {
            if (Date.now() >= attachmentDeadline) throw new Error('Destination kept changing during the 15-second loading deadline.');
            continue;
          }
          const denied = error.code === 'PAGE_ACCESS_REQUIRED' || /Cannot access|host permission|activeTab|No host access|Access denied/i.test(error.message);
          if (!denied) throw error;
          if (!browserTabs || !contextChange) throw new Error('Page access is unavailable. Click the ClickFlow toolbar icon on this tab, then start again.');
          send('Awaiting page access', 'Click ClickFlow’s toolbar icon on this destination tab to authorize it and resume.');
          await browserTabs.waitForAccess();
        }
      }
      await ensureActive();
    };
    const capture = (settle = true) => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async (step, settle) => {
      if (settle) await globalThis.RelayPage.settle(); return globalThis.RelayPage.capture(step);
    }, args: [step, settle] });
    try {
      tab = await activeTab();
      if (tabId != null && tab.id !== tabId) throw new Error('Target tab changed before the task started.');
      if (tab.incognito) throw new Error('Incognito tabs are not supported.');
      pinnedWindowId = tab.windowId;
      if (globalThis.RelayTabs && await RelayTabs.enabled()) browserTabs = RelayTabs.create({ tab, task, signal: controller.signal, onDestinationWait: () => send('Resolving destination', 'Supply or choose the website address if prompted.') });
      chrome.tabs.onActivated.addListener(activated); chrome.tabs.onRemoved.addListener(removed);
      chrome.tabs.onUpdated?.addListener(updated);
      chrome.tabs.onDetached?.addListener(detached); chrome.windows?.onFocusChanged?.addListener(focused);
      chrome.permissions?.onRemoved?.addListener(permissionRemoved); globalThis.addEventListener?.('pagehide', closedPanel);
      for (step = 1; step <= 13; step++) {
        script = ''; pending = null;
        send('Reading page');
        await inject();
        let captured;
        const capturedRevision = getUIRevision();
        try { [captured] = await capture(); }
        catch {
          // Retry observation once when navigation destroys the settling document.
          await inject(); [captured] = await capture();
        }
        await ensureActive();
        let tabContext = browserTabs ? await browserTabs.snapshot(captured?.result?.navigationTargets || []) : {};
        if (getUIRevision() !== capturedRevision) {
          await ensureActive(); [captured] = await capture();
          tabContext = browserTabs ? await browserTabs.snapshot(captured?.result?.navigationTargets || []) : {};
        }
        const controlDeadline = Date.now() + 10000;
        while (captured?.result && !RelayScript.references(captured.result.snapshotText).length && !(tabContext.tabs?.length > 1 || tabContext.navigationTargets?.length)) {
          send('Waiting for page controls', 'No usable controls yet; observing for up to 10 seconds.');
          if (Date.now() >= controlDeadline) {
            console.log('[ClickFlow] DOM diagnostics:', captured.result.stats);
            throw new Error(`No usable controls detected. Diagnostics: ${JSON.stringify(captured.result.stats || {})}. ${captured.result.snapshotText}`);
          }
          await pause(500); await ensureActive(); await inject(); [captured] = await capture(false);
          tabContext = browserTabs ? await browserTabs.snapshot(captured?.result?.navigationTargets || []) : {};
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
        onLog({ step, type: 'Filtered DOM snapshot', value: snapshot.snapshotText });
        onLog({ step, type: 'DOM diagnostics', value: snapshot.stats });
        const currentObservation = RelayRecovery.observe(snapshot, JSON.stringify([tab.id, documentId]));
        const observation = RelayRecovery.compare(previousObservation, currentObservation, lastOutcome);
        if (recoveryContext) {
          recoveryContext.inputMode = RelayRecovery.mode(recoveryContext, observation, Boolean(contextChange));
          Object.assign(recoveryAttempts.at(-1), { inputMode: recoveryContext.inputMode });
          if (recoveryContext.inputMode === 'dom') send(`Refreshing DOM — attempt ${recoveries} of 2`, recoveryContext.message);
        }
        let screenshot;
        if (!previousObservation || recoveryContext?.inputMode === 'visual' || contextChange) {
          send(recoveryContext ? `Capturing recovery screenshot — attempt ${recoveries} of 2` : contextChange ? 'Capturing destination screenshot' : 'Capturing screenshot', recoveryContext?.message || '');
          try {
            await invoke('setUIHidden', [true]);
            const before = await invoke('viewState', [snapshot.snapshotId, true]);
            if (JSON.stringify(before) !== JSON.stringify(snapshot.viewState)) throw new Error('Page viewport changed after DOM capture.');
            await ensureActive();
            const current = await currentRunTab();
            const source = await chrome.tabs.captureVisibleTab(current.windowId, { format: 'jpeg', quality: 70 });
            await ensureActive();
            const after = await invoke('viewState', [snapshot.snapshotId, true]);
            if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Page viewport changed during capture.');
            screenshot = await RelayScreenshot.resize(source);
            await ensureActive();
            if (JSON.stringify(after) !== JSON.stringify(await invoke('viewState', [snapshot.snapshotId, true]))) throw new Error('Page viewport changed during image preparation.');
          } catch (error) {
            const accessRequired = /activeTab|<all_urls>|Cannot access contents|Missing host permission/i.test(error.message);
            if (accessRequired && browserTabs && contextChange) throw Object.assign(new Error('Click ClickFlow’s toolbar icon on this destination to authorize viewport capture.'), { code: 'PAGE_ACCESS_REQUIRED' });
            throw new Error(`Screenshot capture failed: ${error.message}${accessRequired ? ' Click ClickFlow’s toolbar icon on this exact tab, then start again.' : ''} No model request was sent.`);
          } finally {
            // Cleanup belongs to the captured document, even when Stop or a tab switch aborted the run.
            await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [documentId] },
              func: () => globalThis.ClickFlowPageUI?.setHidden?.(false) }).catch(() => {});
          }
        }
        send(recoveryContext ? 'Replanning' : 'Generating next action', recoveryContext?.message || '');
        const requestController = new AbortController();
        const abortRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', abortRequest, { once: true });
        const timeout = setTimeout(abortRequest, 125000);
        let body, response;
        try {
          const payload = { provider, confirmationSupported: true, task, snapshotId: snapshot.snapshotId, snapshotText: snapshot.snapshotText, observation, history, ...tabContext, ...(contextChange ? { contextChange } : {}), ...(recoveryContext ? { recoveryContext } : {}), ...(screenshot ? { screenshot } : {}) };
          const diagnostics = RelayRecovery.metrics(payload);
          console.log(`[ClickFlow step ${step}] Request diagnostics:`, diagnostics);
          await invoke('logRequest', [diagnostics, step]);
          // Compare against the last context actually sent, not a discarded capture.
          previousObservation = currentObservation;
          response = await fetch((globalThis.ClickFlowCloud?.base || 'http://127.0.0.1:3000') + '/api/llm/script', { method: 'POST', redirect: 'error', headers: { ...(await globalThis.ClickFlowCloud?.headers(provider)), 'Content-Type': 'application/json', Accept: 'application/vnd.clickflow.worker+json' },
            body: JSON.stringify(payload), signal: requestController.signal });
          body = await response.json();
        } catch (error) {
          if (controller.signal.aborted) throw new Error(stopReason);
          if (error.code === 'DOCUMENT_CHANGED') throw error;
          throw new Error(requestController.signal.aborted ? `${providerName} request timed out.` : 'Cannot read the ClickFlow server response. Check the connection and provider settings.');
        } finally { screenshot = undefined; clearTimeout(timeout); controller.signal.removeEventListener('abort', abortRequest); }
        await ensureActive();
        contextChange = undefined;
        const raw = body.rawResponse ?? body.script ?? body.error ?? '(empty response)';
        console.log(`[ClickFlow step ${step}] Raw LLM response:\n${raw}`);
        onLog({ step, type: 'Raw LLM response', value: raw });
        if (!response.ok || body.error) {
          try { await invoke('logResponse', [raw, step]); } catch { /* Preserve the provider error rather than retrying it as a document change. */ }
          script = typeof body.action === 'string' ? body.action : '';
          throw Object.assign(new Error(body.error || `${providerName} request failed.`), { code: body.code });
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
        RelayScript.validateBrowserActions(decision.commands, tabContext);
        if (['switchTab', 'openTab'].includes(command.action)) {
          if (decision.status === 'needs_confirmation' || RelayScript.classifyAction(command, null)) throw new Error('Confirmation cannot authorize a consequential tab-navigation URL. Review and activate the action on its destination page.');
          await invoke('viewState', [snapshot.snapshotId]);
          const browserKey = JSON.stringify([browserTabs.identity(command), snapshot.snapshotText.replace(/^\[e\d+\] /gm, '')]);
          if (seen.has(browserKey)) throw Object.assign(new Error('Repeated tab action on the same unchanged page.'), { code: 'NO_PROGRESS' });
          const descriptor = tabContext.tabs?.find((item) => item.ref === command.tabRef);
          const entry = { command: script, target: (descriptor?.title || command.url || 'Destination tab').slice(0, 500), outcome: 'dispatched', url: descriptor?.origin || command.url };
          send(command.action === 'switchTab' ? 'Switching tab' : 'Opening tab');
          try {
            await onCheckpoint({ ...lastState, pending: command });
            const result = await browserTabs.execute(command, (url) => invoke('validateNavigation', [snapshot.snapshotId, url]));
            tab = result.tab;
            entry.target = (tab.title || new URL(tab.url).hostname).slice(0, 500);
            entry.url = tab.url;
          } catch (error) {
            if (error.dispatched) {
              entry.outcome = 'unconfirmed'; history.push(entry); completed.push({ ...command, ...entry });
              throw Object.assign(new Error(`Tab action may have partially completed${error.createdId != null ? ' (the new tab was created)' : ''}. No automatic replay. ${error.message}`), { dispatched: true });
            }
            throw error;
          }
          history.push(entry); completed.push({ ...command, ...entry }); lastOutcome = entry.outcome;
          seen.add(browserKey);
          recoveryContext = undefined; contextChange = command.action;
          send('Loading destination page');
          try { await inject(); }
          catch (error) { error.dispatched = true; throw error; }
          if (browserTabs.navigationIntent?.()?.only) {
            send('Destination opened', `Activated ${tab.title || tab.url}.`);
            return;
          }
          send('Reading destination page');
          continue;
        }
        const label = command.id ? snapshot.snapshotText.split('\n').find((line) => line.startsWith(`[${command.id}] `))?.replace(/^\[e\d+\] /, '') : snapshot.focusedTarget || 'page';
        const normalizedPage = snapshot.snapshotText.replace(/^\[e\d+\] /gm, '');
        const key = JSON.stringify([snapshot.url, normalizedPage, { ...command, id: undefined }, label]);
        if (seen.has(key)) throw Object.assign(new Error('Repeated action on the same target and unchanged page.'), { code: 'NO_PROGRESS' });
        const validation = await invoke('validate', [snapshot.snapshotId, script, { confirmationRequested: decision.status === 'needs_confirmation' }]);
        let approvalToken;
        if (validation.confirmationRequired || decision.status === 'needs_confirmation') {
          send('Awaiting review', 'Review the proposed action in ClickFlow.');
          await onReviewSurface(controller.signal, { tabId: tab.id, documentId });
          await ensureActive();
          await invoke('settle', []);
          await invoke('validate', [snapshot.snapshotId, script, { confirmationRequested: decision.status === 'needs_confirmation' }]);
          const prepared = await invoke('prepareConfirmation', [snapshot.snapshotId]);
          if (typeof prepared?.token !== 'string' || !prepared.token) throw new Error('Unable to prepare a private confirmation checkpoint.');
          approvalToken = prepared.token;
          const cleanupTab = tab.id;
          clearReview = async () => {
            try { await chrome.scripting.executeScript({ target: { tabId: cleanupTab, documentIds: [documentId] }, func: (id) => globalThis.RelayPage?.clearConfirmation(id), args: [snapshot.snapshotId] }); } catch { /* Page close/navigation also destroys its private checkpoint. */ }
          };
          await awaitConfirmation({ category: prepared.category, target: prepared.target, title: prepared.title, origin: prepared.origin, reason: decision.reason || prepared.reason, command: script }, async () => {
            await ensureActive();
            const status = await invoke('confirmationStatus', [snapshot.snapshotId, approvalToken]);
            if (status?.valid !== true) throw new Error('Confirmation checkpoint is no longer valid.');
          });
          await ensureActive();
        }
        pending = command; send('Running', `Dispatching step ${step}`);
        await onCheckpoint(lastState);
        const entry = { command: script, target: (label || 'unknown target').slice(0, 500), outcome: 'dispatched', url: snapshot.url || tab.url };
        const editing = ['type', 'fill', 'clear', 'appendText', 'setValue', 'choose'].includes(command.action);
        let editFailed = false;
        try {
          const result = await invoke('execute', [snapshot.snapshotId, 0, ...(approvalToken ? [approvalToken] : [])]);
          if (['scroll', 'scrollIn'].includes(command.action) && typeof result?.moved === 'boolean') entry.target = `${entry.target} · ${result.moved ? 'scroll moved' : 'scroll did not move'}`;
          if (result?.conditionMet) entry.target = `${entry.target} · wait condition met`;
        }
        catch (error) {
          if (error.dispatched === false) { pending = null; throw error; }
          if (controller.signal.aborted) {
            entry.outcome = 'unconfirmed'; history.push(entry); completed.push({ ...command, ...entry }); pending = null;
            throw error;
          }
          if (editing && error.dispatched !== false) {
            entry.outcome = 'unconfirmed'; editFailed = true;
          } else {
          await ensureActive(); await ready();
          // Only an observed document change makes a lost execution result uncertain.
          const [current] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
          if (!current?.documentId || current.documentId === documentId) {
            if (error.dispatched === true) {
              entry.outcome = 'unconfirmed'; history.push(entry); completed.push({ ...command, ...entry }); pending = null;
            }
            throw error;
          }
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
        lastOutcome = editing && command.action !== 'choose' && !editFailed ? 'edit_verified' : entry.outcome;
        if (editFailed) { await ensureActive(); throw new Error('Text change could not be verified. No automatic replay was attempted.'); }
        recoveryContext = undefined;
        send('Running', `Step ${step} ${entry.outcome === 'unconfirmed' ? 'outcome unconfirmed after navigation' : 'dispatched'}`);
        } catch (error) {
          await ensureActive();
          if (error.code === 'PAGE_ACCESS_REQUIRED' && browserTabs && contextChange) {
            send('Awaiting page access', error.message);
            await browserTabs.waitForAccess();
            // No model call was made: recapture the destination without using a step or recovery.
            step--;
            continue;
          }
          if (!pending && error.dispatched !== true && recoverable.has(error.code) && recoveries < 2 && step < 13) {
            recoveries++;
            recoveryContext = { code: error.code, message: error.message.slice(0, 500), action: script.slice(0, 4000), attempt: recoveries, dispatchState: 'not_dispatched' };
            recoveryContext.inputMode = RelayRecovery.mode(recoveryContext);
            recoveryAttempts.push({ ...recoveryContext, attempt: recoveries });
            send(`Refreshing DOM — attempt ${recoveries} of 2`, error.message);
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
    } catch (error) { send('Stopped', controller.signal.aborted ? stopReason : error.message); }
    finally {
      if (tab?.id != null) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.ClickFlowVisuals?.cancel() }).catch(() => {});
      if (clearReview) await clearReview();
      previousObservation = null;
      pendingReview = null; confirmation = null;
      busy = false; stopRun = null;
      chrome.tabs.onActivated.removeListener(activated); chrome.tabs.onRemoved.removeListener(removed);
      chrome.tabs.onUpdated?.removeListener(updated);
      chrome.tabs.onDetached?.removeListener(detached); chrome.windows?.onFocusChanged?.removeListener(focused);
      chrome.permissions?.onRemoved?.removeListener(permissionRemoved); globalThis.removeEventListener?.('pagehide', closedPanel);
      if (lastState) onProgress({ ...lastState, confirmation: null, running: false });
    }
  }
  globalThis.RelayExtension = Object.freeze({ run, activeTab, stop: () => stopRun?.(), confirm: id => pendingReview?.confirm(id) || false, reject: id => pendingReview?.reject(id) || false, get busy() { return busy; } });
})();
