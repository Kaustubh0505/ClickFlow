/* Only the packaged manifest determines where a user's provider key can be sent. */
(() => {
  const hosts = globalThis.chrome?.runtime?.getManifest?.().host_permissions || [];
  const host = hosts.find(value => /^https:\/\/[a-z0-9.-]+\.workers\.dev\/\*$/.test(value));
  if (!host) return;
  const base = new URL(host).origin;
  const slot = provider => {
    if (!['gemini', 'openrouter', 'groq'].includes(provider)) throw new Error('Unknown provider.');
    return 'clickflow-private-key-' + provider;
  };
  // Keep credentials in extension-origin IndexedDB, separate from shared
  // preferences used by injected page scripts. Never sync keys across devices.
  let database;
  function openDatabase() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('clickflow-provider-keys', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('keys');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { database = null; reject(request.error); };
    });
    return database;
  }
  async function accessKey(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('keys', mode);
      const request = operation(transaction.objectStore('keys'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('Could not access the saved key.'));
    });
  }
  function read(provider) {
    const name = slot(provider);
    return navigator.locks.request(name, async () => {
      const stored = await accessKey('readonly', store => store.get(provider));
      const legacy = (await chrome.storage.session.get(name))[name];
      if (legacy) {
        if (!stored) await accessKey('readwrite', store => store.put(legacy, provider));
        await chrome.storage.session.remove(name);
      }
      return stored || legacy;
    });
  }
  globalThis.ClickFlowCloud = Object.freeze({
    base,
    async hasKey(provider) { return Boolean(await read(provider)); },
    async save(provider, key) {
      const name = slot(provider);
      if (key !== '' && (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key))) throw new Error('Enter a valid provider key.');
      await navigator.locks.request(name, async () => {
        await chrome.storage.session.remove(name);
        await accessKey('readwrite', store => key ? store.put(key, provider) : store.delete(provider));
      });
    },
    async headers(provider) {
      const key = await read(provider);
      return key ? { Authorization: 'Bearer ' + key } : {};
    }
  });
})();
