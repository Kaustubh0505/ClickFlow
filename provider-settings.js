/* Provider preferences and non-secret server metadata. */
(() => {
  'use strict';
  const names = { openrouter: 'OpenRouter', gemini: 'Google Gemini (direct)' };
  const defaults = [
    { id: 'openrouter', name: names.openrouter, model: 'nvidia/nemotron-3.5-super-vl:free', configured: false },
    { id: 'gemini', name: names.gemini, model: 'gemini-3.8-flash', configured: false },
  ];
  const geminiPreference = 'clickflow-gemini-model';
  function create({ storage = globalThis.ClickFlowStorage || localStorage, fetchImpl = fetch, preview = false, isBusy = () => false, onChange = () => {} } = {}) {
    let selected = 'openrouter', providers = defaults.map(item => ({ ...item })), error = '', loading = !preview, refreshId = 0;
    let geminiModels = [];
    try { const saved = storage.getItem('clickflow-provider'); if (Object.hasOwn(names, saved)) selected = saved; else if (saved) storage.setItem('clickflow-provider', 'openrouter'); } catch {}
    const state = () => ({ selected, providers: providers.map(item => ({ ...item })), geminiModels: geminiModels.map(item => ({ ...item })), loading, error, preview });
    const selection = () => {
      const entry = { ...providers.find(item => item.id === selected) };
      if (selected === 'gemini') {
        const saved = storage.getItem(geminiPreference);
        if (geminiModels.some(item => item.id === saved)) entry.model = saved;
        if (geminiModels.length) entry.geminiModel = entry.model;
      }
      return entry;
    };
    function select(id) {
      if (isBusy()) throw new Error('Provider selection is locked until this task ends.');
      if (!Object.hasOwn(names, id)) throw new Error('Unknown model provider.');
      selected = id;
      try { storage.setItem('clickflow-provider', id); } catch { /* Keep the selection for this panel session. */ }
      onChange(state());
    }
    async function selectGeminiModel(id) {
      if (isBusy()) throw new Error('The Gemini model is locked until this task ends.');
      if (selected !== 'gemini' || loading || error || !geminiModels.some(item => item.id === id)) throw new Error('Choose an available Gemini model.');
      await storage.setItem(geminiPreference, id);
      onChange(state());
    }
    async function refresh() {
      if (storage.ready) {
        await storage.ready;
        const saved = storage.getItem('clickflow-provider');
        if (!isBusy() || loading) {
          selected = Object.hasOwn(names, saved) ? saved : 'openrouter';
          if (saved && !Object.hasOwn(names, saved)) storage.setItem('clickflow-provider', 'openrouter');
        }
      }
      if (preview || (isBusy() && !loading)) return state();
      const requestId = ++refreshId;
      loading = true; error = ''; onChange(state());
      const cloud = globalThis.ClickFlowCloud;
      const base = cloud?.base || 'http://127.0.0.1:3000';
      const extensionId = globalThis.chrome?.runtime?.id;
      const checkId = `Check that RELAY_EXTENSION_ID on the Worker matches this extension (${extensionId}).`;
      let receivedResponse = false, timedOut = false;
      async function readConfiguration() {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), cloud ? 6500 : 5000);
        receivedResponse = false;
        try {
          const response = await fetchImpl(base + '/api/llm/config?version=3', { method: 'POST', signal: controller.signal, cache: 'no-store' });
          receivedResponse = true;
          if (cloud && response.status === 403) throw new Error(`The ClickFlow Worker denied access. ${checkId}`);
          if (!response.ok && !response.headers?.get('Content-Type')?.includes('application/json')) throw new Error(`Provider settings returned HTTP ${response.status}.`);
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || 'Unable to read provider configuration.');
          return body;
        } catch (failure) {
          timedOut = controller.signal.aborted;
          throw failure;
        } finally { clearTimeout(timeout); }
      }
      try {
        let body;
        try { body = await readConfiguration(); }
        catch (failure) {
          // Retry the read-only hosted lookup once on a connection failure or timeout.
          if (!cloud || (receivedResponse && !timedOut) || requestId !== refreshId) throw failure;
          await new Promise(resolve => setTimeout(resolve, 350));
          if (requestId !== refreshId) return state();
          body = await readConfiguration();
        }
        if (!Array.isArray(body.providers) || body.providers.some(item => !item || Object.keys(item).sort().join(',') !== 'configured,id,model,name' || !Object.hasOwn(names, item.id) || typeof item.model !== 'string' || !item.model || item.model.length > 200 || typeof item.configured !== 'boolean') || new Set(body.providers.map(item => item.id)).size !== body.providers.length || !['openrouter', 'gemini'].every(id => body.providers.some(item => item.id === id))) throw new Error('Invalid provider configuration returned by the server.');
        const models = body.geminiModels;
        if (models !== undefined && (!Array.isArray(models) || models.length > 10 ||
            models.some(item => !item || typeof item.id !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(item.id) ||
              typeof item.label !== 'string' || !item.label.trim() || item.label.length > 100) ||
            new Set(models.map(item => item.id)).size !== models.length ||
            !models.some(item => item.id === body.providers.find(provider => provider.id === 'gemini').model))) {
          throw new Error('Invalid Gemini model list returned by the server.');
        }
        if (globalThis.ClickFlowCloud) {
          await Promise.all(body.providers.map(async item => { item.configured = await ClickFlowCloud.hasKey(item.id); }));
        }
        if (requestId === refreshId) {
          providers = defaults.map(fallback => {
            const item = body.providers.find(entry => entry.id === fallback.id);
            return item ? { ...item, name: fallback.name } : { ...fallback, unavailable: true };
          });
          geminiModels = (models || []).map(({ id, label }) => ({ id, label }));
        }
      } catch (failure) {
        if (requestId === refreshId) {
          if (receivedResponse && !timedOut) error = failure.message;
          else if (cloud) error = timedOut
            ? 'The ClickFlow Worker timed out after two attempts.'
            : 'Could not connect to the ClickFlow Worker after two attempts. Check your connection and Chrome’s site access for the Worker.';
          else if (timedOut) error = `Provider settings at ${base} did not respond within 5 seconds.`;
          else error = 'Could not reach the local ClickFlow server. Start it on port 3000, then reopen Settings.';
        }
      } finally { if (requestId === refreshId) { loading = false; onChange(state()); } }
      return state();
    }
    return Object.freeze({ state, selection, select, selectGeminiModel, refresh, get ready() { return preview || (!loading && !error && selection().configured); } });
  }
  globalThis.RelayProviders = Object.freeze({ create });
})();
