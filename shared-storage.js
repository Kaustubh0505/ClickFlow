/* Shared string-valued preferences; credentials never enter extension storage. */
(() => {
  if (!globalThis.chrome?.storage?.local) return;
  const values = new Map(), listeners = new Set();
  const keys = ['clickflow-sounds', 'clickflow-sound-volume', 'clickflow-action-animations', 'clickflow-provider', 'clickflow-tab-actions-enabled', 'clickflow-websites', 'relay-ui-enter-to-send'];
  let writes = Promise.resolve();
  const ready = (async () => {
    const stored = await chrome.storage.local.get(null), migration = {};
    Object.assign(stored, await chrome.storage.session?.get('clickflow-composer-draft') || {});
    let legacy;
    try { legacy = globalThis.localStorage; } catch { /* A blocked iframe can use extension storage directly. */ }
    if (!stored['clickflow-preferences-migrated'] && legacy) {
      for (const key of keys) {
        const value = legacy.getItem(key);
        if (stored[key] === undefined && value !== null) migration[key] = value;
      }
      migration['clickflow-preferences-migrated'] = true;
      await chrome.storage.local.set(migration);
    }
    for (const [key, value] of Object.entries({ ...stored, ...migration })) values.set(key, value);
  })();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' && area !== 'session') return;
    for (const [key, change] of Object.entries(changes)) {
      if (key.startsWith('clickflow-private-key-')) continue;
      if (change.newValue === undefined) values.delete(key); else values.set(key, change.newValue);
    }
    for (const listener of listeners) listener(Object.keys(changes));
  });
  globalThis.ClickFlowStorage = Object.freeze({ ready,
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      values.set(key, String(value));
      writes = writes.catch(() => {}).then(() => (key === 'clickflow-composer-draft' ? chrome.storage.session : chrome.storage.local).set({ [key]: String(value) }));
      return writes;
    },
    flush: () => writes,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  });
})();
