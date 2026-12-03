/* One task owner, independent of the lifetime of either user interface. */
(() => {
  function create({ engine, storage, configuration, publish = () => {}, onFeedback = () => {}, onTarget = async () => {}, log = () => {}, reviewAvailable = () => true }) {
    let view = { task: null, execution: null, clarification: null }, starting = false, destination = null;
    let checkpointWrites = Promise.resolve(), heartbeat, runningId = null, cancelledStart = false;
    const requests = new Map();
    let reviewWake = null, uiRevision = 0;
    const emit = () => {
      publish(structuredClone(view));
      try { onFeedback(view); } catch { /* Optional audio feedback cannot interrupt execution. */ }
    };
    const checkpoint = (execution = view.execution) => {
      const safe = { ...execution, confirmation: null };
      // Only command history and UI status survive a worker interruption. No snapshots/images/approval material.
      const value = structuredClone({ task: view.task, execution: safe });
      checkpointWrites = checkpointWrites.catch(() => {}).then(() => storage.set({ 'clickflow-run': value }));
      return checkpointWrites;
    };
    const ready = (async () => {
      const previous = (await storage.get('clickflow-run'))['clickflow-run'];
      if (previous?.task && previous.execution) {
        view = { ...previous, clarification: null };
        if (view.execution.running) view.execution = { ...view.execution, running: false, confirmation: null,
          status: 'Stopped', detail: 'ClickFlow was interrupted. No command will be replayed. Any pending action has an unconfirmed outcome.' };
        await checkpoint();
      }
    })();
    async function start({ requestId, task, tabId, provider, preferredGeminiModel, liveWorkflow = false, attachments = [] }) {
      await ready;
      if (!Array.isArray(attachments) || attachments.length > 4 ||
          attachments.some((file, index) => !file || file.id !== 'f' + (index + 1) ||
            typeof file.name !== 'string' || !file.name || file.name.length > 255 ||
            typeof file.type !== 'string' || file.type.length > 160 ||
            !Number.isInteger(file.size) || file.size < 0 || file.size > 4194304 ||
            typeof file.data !== 'string' || file.data.length !== Math.ceil(file.size / 3) * 4 ||
            !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) ||
          attachments.reduce((total, file) => total + file.size, 0) > 4194304) {
        throw new Error('Invalid task attachments. Attach up to four files totaling 4 MiB.');
      }
      if (typeof requestId !== 'string' || requestId.length > 100 || !requestId) throw new Error('Invalid request ID.');
      if (requests.has(requestId) || view.task?.requestId === requestId) return { runId: requests.get(requestId) || view.task.id, duplicate: true };
      if (starting || runningId || engine.busy || view.execution?.running) throw new Error('A task is already running.');
      if (typeof task !== 'string' || !task.trim() || task.length > 2000) throw new Error('Describe a task using at most 2,000 characters.');
      starting = true;
      cancelledStart = false;
      try {
        const config = await configuration();
        if (config.error) throw new Error(config.error);
        const selected = config.providers.find(item => item.id === provider);
        if (!selected?.configured) throw new Error(`Configure ${selected?.name || 'the selected provider'} in Settings before starting.`);
        const geminiModel = provider === 'gemini' && config.geminiModels?.length
          ? (config.geminiModels.find(option => option.id === preferredGeminiModel)?.id ?? selected.model)
          : undefined;
        const tab = await chrome.tabs.get(tabId);
        const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
        if (cancelledStart) throw new Error('Stopped by user.');
        if (active?.id !== tab.id || tab.incognito || !/^https?:\/\//.test(tab.url || '')) throw new Error('Select an authorized regular page before starting.');
        view = { task: { id: crypto.randomUUID(), requestId, prompt: task.trim(), provider, ...(geminiModel ? { geminiModel } : {}), tabId, windowId: tab.windowId, createdAt: Date.now(), context: true },
          execution: { running: true, status: 'Reading page', detail: '', step: 1, completed: [] }, clarification: null };
        await checkpoint(); emit();
        if (cancelledStart) {
          view.execution = { ...view.execution, running: false, status: 'Stopped', detail: 'Stopped by user.' };
          await checkpoint(); emit();
          throw new Error('Stopped by user.');
        }
        runningId = view.task.id;
        requests.set(requestId, runningId);
        if (requests.size > 100) requests.delete(requests.keys().next().value);
        heartbeat = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20000);
        const runId = view.task.id;
        const operation = engine.run(task.trim(), state => {
          view.execution = state; emit(); checkpoint().catch(() => {});
        }, { provider, geminiModel, tabId, liveWorkflow, attachments, askInformation: askDestination, onCheckpoint: checkpoint, onLog: log, onReviewSurface: waitForReviewSurface, getUIRevision: () => uiRevision,
          onTarget: async (target, options) => { view.task.tabId = target.id; view.task.windowId = target.windowId; emit(); return await onTarget(target, options); } });
        Promise.resolve(operation).catch(error => {
          view.execution = { ...view.execution, running: false, status: 'Stopped', detail: error.message };
        }).finally(async () => {
          clearInterval(heartbeat); heartbeat = null;
          view.execution = { ...view.execution, running: false, confirmation: null };
          view.clarification = null; destination = null;
          await checkpoint().catch(() => {}); runningId = null; emit();
        });
        return { runId };
      } finally { starting = false; }
    }
    function stop() { if (starting) cancelledStart = true; engine.stop(); }
    function waitForReviewSurface(signal, context) {
      view.reviewContext = context;
      if (signal.aborted) return Promise.reject(new Error('Task cancelled.'));
      if (reviewAvailable(view.task.windowId, view.reviewContext)) return Promise.resolve();
      view.reviewSurface = true; emit();
      return new Promise((resolve, reject) => {
        const cleanup = () => { signal.removeEventListener('abort', abort); reviewWake = null; view.reviewSurface = false; emit(); };
        const abort = () => { cleanup(); reject(new Error('Task cancelled.')); };
        reviewWake = () => { if (reviewAvailable(view.task.windowId, view.reviewContext)) { cleanup(); resolve(); } };
        signal.addEventListener('abort', abort, { once: true });
        reviewWake();
      });
    }
    function askDestination(request, choices, signal) {
      if (signal.aborted) return Promise.reject(new Error('Task cancelled.'));
      return new Promise((resolve, reject) => {
        const id = crypto.randomUUID();
        const cleanup = () => { signal.removeEventListener('abort', abort); view.clarification = null; destination = null; emit(); };
        const abort = () => { cleanup(); reject(new Error('Task cancelled.')); };
        destination = { id, answer(url, remember, choiceIndex) {
          if (request.information) {
            if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= choices.length) {
              throw new Error('Choose one of the available options.');
            }
            uiRevision++; cleanup(); resolve(choices[choiceIndex].title);
            return;
          }
          if (request.selectTab && (choiceIndex !== undefined || !request.allowAddress)) {
            if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= Math.min(50, choices.length)) throw new Error('Choose an available destination.');
            uiRevision++; cleanup(); resolve(choiceIndex);
            return;
          }
          const checked = RelayDestinations.address(url);
          if (!checked) throw new Error('Enter a valid HTTP(S) address.');
          if (remember) RelayDestinations.remember(request.name, checked);
          uiRevision++; cleanup(); resolve(checked);
        } };
        view.clarification = { id, request, choices: choices.slice(0, 50) };
        signal.addEventListener('abort', abort, { once: true }); emit();
      });
    }
    function answerDestination(id, url, remember = false, choiceIndex) {
      if (!destination || destination.id !== id) throw new Error('This destination question has expired.');
      destination.answer(url, remember, choiceIndex);
    }
    return { ready, start, stop, askDestination, answerDestination,
      reviewConnected: () => reviewWake?.(),
      state: () => structuredClone(view),
      confirm: id => engine.confirm(id), reject: id => engine.reject(id),
      get busy() { return starting || Boolean(view.execution?.running); },
    };
  }
  globalThis.ClickFlowController = Object.freeze({ create });
})();
