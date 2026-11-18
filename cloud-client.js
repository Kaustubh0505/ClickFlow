/* Only the packaged manifest determines where a user's provider key can be sent. */
(() => {
  const hosts = globalThis.chrome?.runtime?.getManifest?.().host_permissions || [];
  const host = hosts.find(value => /^https:\/\/[a-z0-9.-]+\.workers\.dev\/\*$/.test(value));
  if (!host) return;
  const base = new URL(host).origin;
  const slot = provider => {
    if (!['gemini', 'openrouter'].includes(provider)) throw new Error('Unknown provider.');
    return 'clickflow-private-key-' + provider;
  };
  const read = async provider => (await chrome.storage.session.get(slot(provider)))[slot(provider)];
  globalThis.ClickFlowCloud = Object.freeze({
    base,
    async hasKey(provider) { return Boolean(await read(provider)); },
    async save(provider, key) {
      if (!key) return chrome.storage.session.remove(slot(provider));
      if (!/^[!-~]{1,2048}$/.test(key)) throw new Error('Enter a valid provider key.');
      await chrome.storage.session.set({ [slot(provider)]: key });
    },
    async headers(provider) {
      const key = await read(provider);
      return key ? { Authorization: 'Bearer ' + key } : {};
    }
  });
})();
