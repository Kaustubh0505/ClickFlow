/* Optional website access. Permission requests are invoked directly by Settings clicks. */
(() => {
  const key = 'clickflow-automatic-continuation';
  const storage = () => globalThis.ClickFlowStorage || localStorage;
  async function enabled() {
    await storage().ready;
    return storage().getItem(key) === 'true' && await chrome.permissions.contains({ origins: ['<all_urls>'] });
  }
  async function enable() {
    const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
    await storage().setItem(key, String(granted));
    return granted;
  }
  async function disable() {
    await storage().setItem(key, 'false');
    await chrome.permissions.remove({ origins: ['<all_urls>'] });
  }
  globalThis.ClickFlowAutomaticAccess = Object.freeze({ enabled, enable, disable });
})();
