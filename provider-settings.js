/* Provider preferences and non-secret server metadata. No API keys enter the panel. */
(() => {
  'use strict';
  const names = { openrouter: 'OpenRouter', gemini: 'Google Gemini (direct)' };
  const defaults = [
    { id: 'openrouter', name: names.openrouter, model: 'nvidia/nemotron-3.5-super-vl:free', configured: false },
    { id: 'gemini', name: names.gemini, model: 'gemini-3.8-flash', configured: false },
  ];
  function create({ storage = globalThis.ClickFlowStorage || localStorage, fetchImpl = fetch, preview = false, isBusy = () => false, onChange = () => {} } = {}) {
    let selected = 'openrouter', providers = defaults.map(item => ({ ...item })), error = '', loading = !preview, refreshId = 0;
    try { const saved = storage.getItem('clickflow-provider'); if (Object.hasOwn(names, saved)) selected = saved; else if (saved) storage.setItem('clickflow-provider', 'openrouter'); } catch {}
    const state = () => ({ selected, providers: providers.map(item => ({ ...item })), loading, error, preview });
    const selection = () => ({ ...providers.find(item => item.id === selected) });
    function select(id) {
      if (isBusy()) throw new Error('Provider selection is locked until this task ends.');
      if (!Object.hasOwn(names, id)) throw new Error('Unknown model provider.');
      selected = id;
      try { storage.setItem('clickflow-provider', id); } catch { /* Keep the selection for this panel session. */ }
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
      const requestId = ++refreshId, controller = new AbortController();
      loading = true; error = ''; onChange(state());
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetchImpl('http://127.0.0.1:3000/api/llm/config', { method: 'POST', signal: controller.signal, cache: 'no-store' });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Unable to read provider configuration.');
        if (!Array.isArray(body.providers) || body.providers.length !== defaults.length || body.providers.some(item => !item || Object.keys(item).sort().join(',') !== 'configured,id,model,name' || !Object.hasOwn(names, item.id) || typeof item.model !== 'string' || !item.model || item.model.length > 200 || typeof item.configured !== 'boolean') || new Set(body.providers.map(item => item.id)).size !== defaults.length) throw new Error('Invalid provider configuration returned by the server.');
        if (requestId === refreshId) providers = body.providers.map(item => ({ ...item, name: names[item.id] }));
      } catch (failure) {
        if (requestId === refreshId) error = controller.signal.aborted ? 'ClickFlow server did not respond within 5 seconds. Reopen Settings to retry.' : `Cannot load provider settings. Check the server on port 3000 and reopen Settings. ${failure.message}`;
      } finally { clearTimeout(timeout); if (requestId === refreshId) { loading = false; onChange(state()); } }
      return state();
    }
    return Object.freeze({ state, selection, select, refresh, get ready() { return preview || (!loading && !error && selection().configured); } });
  }
  globalThis.RelayProviders = Object.freeze({ create });
})();
