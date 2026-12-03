(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.id || location.protocol !== 'chrome-extension:') return;
  let busy = false, stopRun = null, pendingRetry = null, pendingReview = null;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular web page and click the ClickFlow toolbar icon on that tab.');
    return tab;
  }
  async function run(task, onProgress, { provider = 'openrouter', geminiModel, tabId, onCheckpoint = async () => {}, onTarget = async () => {}, onLog = () => {}, onReviewSurface = async () => {}, getUIRevision = () => 0 } = {}) {
    if (busy) throw new Error('A task is already running.');
    if (!['openrouter', 'gemini'].includes(provider)) throw new Error('Unknown model provider.');
    const providerName = ({ gemini: 'Google Gemini', openrouter: 'OpenRouter' })[provider];
    busy = true;
    const completed = [], history = [], recoveryAttempts = [], seen = new Set(), controller = new AbortController();
    let script = '', pending = null, step = 1, tab, stopReason = '', lastState, recoveries = 0, recoveryContext, contextChange, browserTabs, pinnedWindowId, confirmation = null, clearReview = null, reviewSequence = 0, previousObservation = null, lastOutcome = 'none', uncertainAtRetry = false, destinationCaptureRetries = 0;
    const recoverable = new Set(RelayRecovery.codes);
    let linkCandidate, backEntry, legacyFormatRetry = false;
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
      lastState = { retryId: pendingRetry?.id, status, detail, step, script, completed: [...completed], pending, confirmation, running, recoveryReason: recoveryContext?.message || '', recoveryAttempts: [...recoveryAttempts] };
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
      let settled = false, accepting = false;
      const nextReviewId = () => `review-${++reviewSequence}-${Date.now()}`;
      let id = nextReviewId();
      const cleanup = () => {
        clearTimeout(expiry); controller.signal.removeEventListener('abort', aborted);
        if (pendingReview?.id === id) pendingReview = null;
        confirmation = null;
      };
      const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
      const aborted = () => finish(new Error(stopReason || 'Stopped by user.'));
      const expiry = setTimeout(() => finish(new Error('Confirmation expired. Start a new task to review again.')), 300000);
      const checkFailed = error => {
        const messages = {
          DOCUMENT_CHANGED: 'The page navigated while you were reviewing. Start a new task to review again.',
          SNAPSHOT_CHANGED: 'The page changed while you were reviewing. Start a new task to review again.',
          CONFIRMATION_CHANGED: 'The action details changed while you were reviewing. Review them in a new task.',
          CONFIRMATION_TARGET_CHANGED: 'The original action target changed or is unavailable. Review it in a new task.',
          CONFIRMATION_EXPIRED: 'Confirmation expired. Start a new task to review again.',
          INVALID_APPROVAL: 'This approval is no longer available. Start a new task to review again.',
        };
        finish(new Error(messages[error.code] || 'ClickFlow could not verify the page. Start a new task to review again.'));
      };
      pendingReview = { id,
        confirm: (candidate) => {
          if (candidate !== id || settled || accepting) return false;
          accepting = true;
          Promise.resolve().then(check).then(status => {
            if (settled) return;
            if (status?.needsView) {
              accepting = false;
              confirmation = { ...confirmation, attempt: (confirmation.attempt || 0) + 1,
                notice: 'Bring the action target back into view, then confirm again.' };
              send('Awaiting confirmation');
            } else if (status?.needsReview) {
              accepting = false;
              id = nextReviewId();
              confirmation = { ...review, id, reason: 'Send the updated draft.',
                notice: 'Draft changed — review again on the website before confirming.' };
              send('Awaiting confirmation');
            } else if (status?.valid === true) finish();
            else checkFailed(new Error());
          }, checkFailed);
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
    const checkViewport = (expected, actual, message) => {
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw Object.assign(new Error(message), { code: 'VIEWPORT_CHANGED' });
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
      if (!browserTabs && globalThis.RelayDestinations?.intent(task)?.separate) {
        throw new Error('Enable Tab actions in the side panel or open the requested website manually.');
      }
      chrome.tabs.onActivated.addListener(activated); chrome.tabs.onRemoved.addListener(removed);
      chrome.tabs.onUpdated?.addListener(updated);
      chrome.tabs.onDetached?.addListener(detached); chrome.windows?.onFocusChanged?.addListener(focused);
      chrome.permissions?.onRemoved?.addListener(permissionRemoved); globalThis.addEventListener?.('pagehide', closedPanel);
      for (step = 1; step <= 23; step++) {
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
        while (captured?.result && !captured.result.blockingOverlay && !RelayScript.references(captured.result.snapshotText).length && !(tabContext.tabs?.length > 1 || tabContext.navigationTargets?.length)) {
          send('Waiting for page controls', 'No usable controls yet; observing for up to 10 seconds.');
          if (Date.now() >= controlDeadline) {
            if ((browserTabs && globalThis.RelayDestinations) || typeof captured.result.blockingOverlay === 'boolean') break;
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
        if (linkCandidate && (snapshot.url !== linkCandidate.url || documentId !== linkCandidate.documentId)) {
          const state = await invoke('historyState', [snapshot.snapshotId]);
          backEntry = linkCandidate.tabId === tab.id && state?.url === linkCandidate.expected && state.key &&
            state.previousKey === linkCandidate.key && state.previousUrl === linkCandidate.url
            ? { tabId: tab.id, documentId, from: state, to: { key: linkCandidate.key, url: linkCandidate.url } } : undefined;
          linkCandidate = undefined;
        }
        if (backEntry && (tab.id !== backEntry.tabId || documentId !== backEntry.documentId || snapshot.url !== backEntry.from.url)) backEntry = undefined;
        const canBack = Boolean(backEntry);
        const localScript = step === 1 && !history.length ? browserTabs?.resolvedCommand() : '';
        let decision;
        if (localScript) {
          decision = RelayScript.parseDecision({ status: 'continue', action: localScript, reason: '' });
        } else {
          console.log(`[ClickFlow step ${step}] Filtered DOM snapshot:\n${snapshot.snapshotText}`);
          console.log(`[ClickFlow step ${step}] DOM diagnostics:`, snapshot.stats);
          onLog({ step, type: 'Filtered DOM snapshot', value: snapshot.snapshotText });
          onLog({ step, type: 'DOM diagnostics', value: snapshot.stats });
          const currentObservation = RelayRecovery.observe(snapshot, JSON.stringify([tab.id, documentId]));
          const observation = RelayRecovery.compare(previousObservation, currentObservation, lastOutcome);
          if (recoveryContext) {
            recoveryContext.inputMode = RelayRecovery.mode(recoveryContext, observation, Boolean(contextChange));
            Object.assign(recoveryAttempts.at(-1), { inputMode: recoveryContext.inputMode });
            if (recoveryContext.inputMode === 'dom' && recoveryContext.code !== 'INVALID_DECISION') send(`Refreshing DOM — attempt ${recoveries} of 2`, recoveryContext.message);
          }
          let screenshot;
          if (!previousObservation || recoveryContext?.inputMode === 'visual' || contextChange) {
            send(recoveryContext ? `Capturing recovery screenshot — attempt ${recoveries} of 2` : contextChange ? 'Capturing destination screenshot' : 'Capturing screenshot', recoveryContext?.message || '');
            try {
              await invoke('setUIHidden', [true]);
              const before = await invoke('viewState', [snapshot.snapshotId, true]);
              checkViewport(snapshot.viewState, before, 'Page viewport changed after DOM capture.');
              await ensureActive();
              const current = await currentRunTab();
              const source = await chrome.tabs.captureVisibleTab(current.windowId, { format: 'jpeg', quality: 70 });
              await ensureActive();
              const after = await invoke('viewState', [snapshot.snapshotId, true]);
              checkViewport(before, after, 'Page viewport changed during capture.');
              screenshot = await RelayScreenshot.resize(source);
              await ensureActive();
              checkViewport(after, await invoke('viewState', [snapshot.snapshotId, true]), 'Page viewport changed during image preparation.');
            } catch (error) {
              const accessRequired = /activeTab|<all_urls>|Cannot access contents|Missing host permission/i.test(error.message);
              if (accessRequired && browserTabs && contextChange) throw Object.assign(new Error('Click ClickFlow’s toolbar icon on this destination to authorize viewport capture.'), { code: 'PAGE_ACCESS_REQUIRED' });
              const message = `Screenshot capture failed: ${error.message}${accessRequired ? ' Click ClickFlow’s toolbar icon on this exact tab, then start again.' : ''} No model request was sent.`;
              if (contextChange && ['VIEWPORT_CHANGED', 'DOCUMENT_CHANGED'].includes(error.code)) {
                throw Object.assign(new Error(message), { code: 'DESTINATION_CAPTURE_CHANGED' });
              }
              throw new Error(message);
            } finally {
              // Cleanup belongs to the captured document, even when Stop or a tab switch aborted the run.
              await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [documentId] },
                func: () => globalThis.ClickFlowPageUI?.setHidden?.(false) }).catch(() => {});
            }
          }
          send(recoveryContext ? 'Replanning' : 'Generating action', recoveryContext?.message || '');
          const requestController = new AbortController();
          const abortRequest = () => requestController.abort();
          controller.signal.addEventListener('abort', abortRequest, { once: true });
          const timeout = setTimeout(abortRequest, 125000);
          let body, response;
          try {
            // Message-only servers may not recognize INVALID_DECISION in request context.
            const requestRecoveryContext = legacyFormatRetry ? undefined : recoveryContext;
            const payload = { provider, geminiModel, confirmationSupported: true, destinationSupported: Boolean(globalThis.RelayDestinations), ...(typeof snapshot.blockingOverlay === 'boolean' ? { pageRecovery: { back: canBack, overlay: snapshot.blockingOverlay } } : {}), task, snapshotId: snapshot.snapshotId, snapshotText: snapshot.snapshotText, observation, history, ...tabContext, ...(contextChange ? { contextChange } : {}), ...(requestRecoveryContext ? { recoveryContext: requestRecoveryContext } : {}), ...(screenshot ? { screenshot } : {}) };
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
          const raw = body.rawResponse ?? body.script ?? body.error ?? '(empty response)';
          console.log(`[ClickFlow step ${step}] Raw LLM response:\n${raw}`);
          onLog({ step, type: 'Raw LLM response', value: raw });
          if (!response.ok || body.error) {
            try { await invoke('logResponse', [raw, step]); } catch { /* Preserve the provider error rather than retrying it as a document change. */ }
            const message = typeof body.error === 'string' ? body.error : '';
            const legacyInvalidDecision = (body.code == null || body.code === '') &&
              message.startsWith(`${providerName} did not return a valid ClickFlow script: `);
            const code = legacyInvalidDecision ? 'INVALID_DECISION' : body.code;
            script = code !== 'INVALID_DECISION' && typeof body.action === 'string' ? body.action : '';
            const temporary = body.code === 'PROVIDER_TEMPORARY' || /^(Google Gemini|OpenRouter) returned HTTP 50[234]\./.test(body.error || '');
            if (temporary && step < 23) {
              // Wait inside this run so the next iteration retains budgets, history and replay guards.
              await new Promise((resolve, reject) => {
                const finish = error => {
                  controller.signal.removeEventListener('abort', abort);
                  pendingRetry = null;
                  error ? reject(error) : resolve();
                };
                const abort = () => finish(new Error(stopReason));
                pendingRetry = { id: crypto.randomUUID(), resume: () => finish() };
                controller.signal.addEventListener('abort', abort, { once: true });
                if (controller.signal.aborted) return abort();
                send('Provider unavailable', `${providerName} is temporarily unavailable. ${completed.length} prior action(s) recorded. Retry when ready.`);
              });
              uncertainAtRetry = history.some(entry => entry.outcome === 'unconfirmed');
              if (!history.length && !recoveryContext) previousObservation = null;
              continue;
            }
            throw Object.assign(new Error(message || `${providerName} request failed.`), { code, legacyInvalidDecision });
          }
          contextChange = undefined;
          await invoke('logResponse', [raw, step]);
          if (body.snapshotId !== snapshot.snapshotId) throw new Error('Response does not match the current snapshot.');
          if (geminiModel && body.geminiModel !== geminiModel) throw new Error('The server did not confirm the selected Gemini model. Reopen Settings to refresh the model list.');
          try {
            decision = RelayScript.parseDecision({ status: body.status, action: body.action, reason: body.reason,
              ...(body.destination !== undefined ? { destination: body.destination } : {}), ...(body.blockKind !== undefined ? { blockKind: body.blockKind } : {}) });
          } catch (error) {
            throw Object.assign(error, { code: 'INVALID_DECISION' });
          }
        }
        script = decision.action;
        if (decision.status === 'done') { send('Model reports complete', decision.reason); return; }
        if (decision.status === 'blocked' && decision.blockKind === 'missing_information') { send('Blocked', decision.reason); return; }
        if (decision.status === 'blocked') throw Object.assign(new Error(decision.reason), { code: 'MODEL_BLOCKED' });
        if (uncertainAtRetry) {
          send('Review needed', 'An earlier action has an unconfirmed outcome. Check the website before starting a task for the remaining work.');
          return;
        }
        if (history.length >= 20) throw new Error('Reached the limit of 20 dispatched commands.');
        if (decision.destination) {
          if (!browserTabs) throw new Error('This task needs another website. Enable Tab actions in the side panel or open the destination manually.');
          const selected = await browserTabs.requestDestination(decision.destination, decision.reason, snapshot.navigationTargets || []);
          tabContext = selected.context;
          script = selected.script;
          decision = RelayScript.parseDecision({ status: 'continue', action: script, reason: '' });
        }
        const command = decision.commands[0];
        RelayScript.validateReferences(decision.commands, snapshot.snapshotText);
        RelayScript.validateBrowserActions(decision.commands, tabContext);
        if (RelayScript.recoveryActions.includes(command.action) && (typeof snapshot.blockingOverlay !== 'boolean' ||
            (command.action === 'waitForPage' && command.condition === 'overlayGone' && !snapshot.blockingOverlay))) {
          throw Object.assign(new Error('That page recovery command is currently unavailable.'), { code: 'UNSUPPORTED_ACTION' });
        }
        if (command.action === 'back') {
          if (!canBack) throw Object.assign(new Error('There is no verified previous page to return to.'), { code: 'UNSUPPORTED_ACTION' });
          const edge = backEntry;
          send('Going back');
          await onCheckpoint({ ...lastState, pending: command });
          await ensureActive();
          backEntry = undefined; linkCandidate = undefined;
          const entry = { command: script, target: 'Returned to previous page', outcome: 'dispatched', url: edge.to.url };
          try {
            try { await invoke('traverseBack', [snapshot.snapshotId, edge.from, edge.to]); }
            catch (error) {
              if (error.code !== 'DOCUMENT_CHANGED') throw error;
              // A traversal can replace the document before Chrome returns its script result.
            }
            const deadline = Date.now() + 10000;
            while (true) {
              await ensureActive();
              let state;
              try {
                const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id },
                  func: () => ({ url: location.href, key: globalThis.navigation?.currentEntry?.key, ready: document.readyState === 'complete' }) });
                state = result?.result;
              } catch { /* Navigation can briefly destroy the execution context. */ }
              if (state?.ready && state.key === edge.to.key && state.url === edge.to.url) break;
              if ((state?.ready && ![edge.from.key, edge.to.key].includes(state.key)) || Date.now() >= deadline) {
                throw new Error('Chrome did not return to the expected page.');
              }
              await pause(100);
            }
          } catch (error) {
            if (error.dispatched === false) throw error;
            entry.outcome = 'unconfirmed';
            entry.target = 'Back outcome unconfirmed';
            history.push(entry); completed.push({ ...command, ...entry });
            throw Object.assign(new Error(error.message), { dispatched: true });
          }
          history.push(entry); completed.push({ ...command, ...entry }); lastOutcome = entry.outcome;
          recoveryContext = undefined;
          continue;
        }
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
          linkCandidate = undefined; backEntry = undefined;
          seen.add(browserKey);
          recoveryContext = undefined; contextChange = command.action; destinationCaptureRetries = 0;
          send('Loading destination page');
          try { await inject(); }
          catch (error) { error.dispatched = true; throw error; }
          if (browserTabs.navigationIntent?.()?.only) {
            send('Destination opened', `Activated ${tab.title || tab.url}.`);
            return;
          }
          send('Reading destination page');
          if (localScript) step--;
          continue;
        }
        const label = command.id ? snapshot.snapshotText.split('\n').find((line) => line.startsWith(`[${command.id}] `))?.replace(/^\[e\d+\] /, '') : snapshot.focusedTarget || 'page';
        const normalizedPage = snapshot.snapshotText.replace(/^\[e\d+\] /gm, '');
        const key = JSON.stringify([snapshot.url, normalizedPage, { ...command, id: undefined, ...(RelayScript.recoveryActions.includes(command.action) ? { timeout: undefined, maxScrolls: undefined } : {}) }, label]);
        if (seen.has(key)) throw Object.assign(new Error('Repeated action on the same target and unchanged page.'), { code: 'NO_PROGRESS' });
        const validation = await invoke('validate', [snapshot.snapshotId, script, { confirmationRequested: decision.status === 'needs_confirmation' }]);
        let approvalToken;
        if (validation.confirmationRequired) {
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
            const status = await invoke('confirmationStatus', [snapshot.snapshotId, approvalToken, true, prepared.category === 'send']);
            if (status?.valid === false && typeof status.replacementToken === 'string' && status.replacementToken && status.replacementToken !== approvalToken) {
              approvalToken = status.replacementToken;
              return { needsReview: true };
            }
            return status;
          });
          await ensureActive();
        }
        pending = command; send('Running', RelayScript.progressLabel(command, label));
        await onCheckpoint(lastState);
        const entry = { command: script, target: (label || 'unknown target').slice(0, 500), outcome: 'dispatched', url: snapshot.url || tab.url };
        const editing = ['type', 'fill', 'clear', 'appendText', 'setValue', 'choose'].includes(command.action);
        let editFailed = false;
        if (command.action !== 'waitForPage') linkCandidate = undefined;
        if (command.action === 'click' && snapshot.navigationTargets?.some(link => link.elementRef === command.id)) {
          try {
            const origin = await invoke('linkTransition', [snapshot.snapshotId, command.id]);
            if (origin?.expected) linkCandidate = { ...origin, tabId: tab.id, documentId };
          } catch (error) { pending = null; throw error; }
        }
        try {
          const result = await invoke('execute', [snapshot.snapshotId, 0, ...(approvalToken ? [approvalToken] : [])]);
          if (['scroll', 'scrollIn'].includes(command.action) && typeof result?.moved === 'boolean') entry.target = `${entry.target} · ${result.moved ? 'scroll moved' : 'scroll did not move'}`;
          if (result?.recoveryResult) entry.target = result.recoveryResult.slice(0, 500);
          if (result?.conditionMet) entry.target = `${entry.target} · wait condition met`;
        }
        catch (error) {
          if (error.dispatched === false) { if (command.action === 'click') linkCandidate = undefined; pending = null; throw error; }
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
            if (command.action === 'click') linkCandidate = undefined;
            if (error.dispatched === true) {
              entry.outcome = 'unconfirmed'; history.push(entry); completed.push({ ...command, ...entry }); pending = null;
            }
            throw error;
          }
          if (command.action === 'waitForPage' && command.condition === 'changed') {
            entry.target = 'Page changed during wait';
          } else entry.outcome = 'unconfirmed';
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
        send('Running', RelayScript.progressLabel(completed.at(-1), entry.target, true));
        } catch (error) {
          await ensureActive();
          if (error.code === 'DESTINATION_CAPTURE_CHANGED' && destinationCaptureRetries < 2) {
            destinationCaptureRetries++;
            send('Waiting for destination to settle', 'The page changed while ClickFlow was capturing it.');
            await pause(500);
            step--;
            continue;
          }
          if (error.code === 'PAGE_ACCESS_REQUIRED' && browserTabs && contextChange) {
            send('Awaiting page access', error.message);
            await browserTabs.waitForAccess();
            // No model call was made: recapture the destination without using a step or recovery.
            step--;
            continue;
          }
          if (!pending && error.dispatched !== true && recoverable.has(error.code) && recoveries < 2 && step < 23) {
            const formatCorrection = error.code === 'INVALID_DECISION';
            if (formatCorrection) {
              // The provider already received any tab-transition context for this step.
              contextChange = undefined;
              script = '';
            }
            legacyFormatRetry = error.legacyInvalidDecision === true;
            recoveries++;
            const message = formatCorrection
              ? `Attempt ${recoveries} of 2. The model returned an invalid decision. Asking for a corrected response.`
              : error.message.slice(0, 500);
            recoveryContext = { code: error.code, message, action: script.slice(0, 4000), attempt: recoveries, dispatchState: 'not_dispatched' };
            recoveryContext.inputMode = RelayRecovery.mode(recoveryContext);
            recoveryAttempts.push({ ...recoveryContext, attempt: recoveries });
            send(formatCorrection ? 'Replanning' : `Refreshing DOM — attempt ${recoveries} of 2`, message);
            continue;
          }
          if (error.code === 'INVALID_DECISION') {
            throw new Error(`${providerName} returned an invalid decision and the recovery budget is exhausted. No action ran at this step.`);
          }
          if (recoverable.has(error.code) && recoveries >= 2) {
            if (error.code === 'MODEL_BLOCKED') { send('Blocked', `Recovery limit reached after two replans: ${error.message}`); return; }
            throw new Error(`Recovery limit reached after two replans: ${error.message}`);
          }
          throw error;
        }
      }
      throw new Error('Reached the limit of 23 model calls.');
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
  globalThis.RelayExtension = Object.freeze({ run, activeTab, retry: id => { if (!pendingRetry || pendingRetry.id !== id) return false; pendingRetry.resume(); return true; }, stop: () => stopRun?.(), confirm: id => pendingReview?.confirm(id) || false, reject: id => pendingReview?.reject(id) || false, get busy() { return busy; } });
})();
