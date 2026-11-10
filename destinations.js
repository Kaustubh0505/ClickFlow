/* Destination authority comes from the user's navigation request and local choices. */
(() => {
  'use strict';
  const key = 'clickflow-websites';
  const storage = globalThis.ClickFlowStorage || globalThis.localStorage;
  const builtins = { gmail: 'https://mail.google.com/', youtube: 'https://www.youtube.com/', github: 'https://github.com/' };
  const normalize = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
  function saved() {
    try {
      const value = JSON.parse(storage.getItem(key) || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function address(value) {
    if (typeof value !== 'string' || /[\s<>\[\]()"']/.test(value) || value.includes('@')) return null;
    const explicit = /^https?:\/\//i.test(value);
    if (!explicit && !/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(value)) return null;
    return RelayScript.safeURL(explicit ? value : `https://${value}`);
  }
  function intent(task) {
    const match = task.match(/^(?:please\s+)?(?:can you\s+)?(?:open|visit|go to|go back to|switch to)\s+(.+?)(?=\s+(?:and|then)\s+|$)/i);
    if (!match) return null;
    const separate = /\b(?:in|on) (?:a |another |one )?new tab\b/i.test(match[1]);
    const name = match[1].replace(/\s+(?:in|on) (?:a |another |one )?new tab\b/i, '').replace(/^(?:the|our)\s+/i, '').replace(/[!?]+$/, '').replace(/\s+(?:website|site|tab|link)$/i, '').trim().replace(/[.!?]+$/, '');
    if (!name || name.length > 200) return null;
    return { name, separate, only: match[0].length === task.length, url: address(name) };
  }
  function remember(name, url) {
    const entries = saved(); entries[normalize(name)] = url;
    storage.setItem(key, JSON.stringify(entries));
  }
  function ask(request, choices, signal) {
    if (globalThis.ClickFlowAskDestination) return ClickFlowAskDestination(request, choices, signal);
    return new Promise((resolve, reject) => {
      const dialog = document.createElement('dialog');
      const title = document.createElement('h2'); title.textContent = `Which URL should ClickFlow open for “${request.name}”?`;
      const input = document.createElement('input'); input.type = 'text'; input.setAttribute('aria-label', 'Website URL'); input.placeholder = 'https://example.com';
      const label = document.createElement('label'), checkbox = document.createElement('input'); checkbox.type = 'checkbox';
      label.append(checkbox, 'Remember this name on this device');
      const error = document.createElement('p'); error.setAttribute('role', 'alert');
      const confirm = document.createElement('button'); confirm.textContent = 'Continue';
      const cancel = document.createElement('button'); cancel.textContent = 'Cancel';
      const finish = (value, failure) => { signal.removeEventListener('abort', abort); dialog.remove(); failure ? reject(failure) : resolve(value); };
      const abort = () => finish(null, new Error('Task cancelled.'));
      const choose = url => { if (checkbox.checked) remember(request.name, url); finish(url); };
      dialog.append(title);
      for (const choice of choices) {
        const button = document.createElement('button'); button.textContent = `${choice.title} — ${choice.url}`;
        button.onclick = () => choose(choice.url); dialog.append(button);
      }
      confirm.onclick = () => { const url = address(input.value.trim()); if (url) choose(url); else error.textContent = 'Enter a valid HTTP(S) website address.'; };
      cancel.onclick = abort; dialog.addEventListener('cancel', event => { event.preventDefault(); abort(); });
      dialog.append(input, label, error, confirm, cancel); document.body.append(dialog);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort(); else { dialog.showModal(); input.focus(); }
    });
  }
  async function resolve(request, tabs, links, signal) {
    if (request.url) return { url: request.url, source: 'task' };
    const name = normalize(request.name), entries = saved();
    const known = address((Object.hasOwn(entries, name) ? entries[name] : Object.hasOwn(builtins, name) ? builtins[name] : '') || '');
    if (known) {
      const matches = tabs.filter(tab => address(tab.url) && new URL(tab.url).origin === new URL(known).origin);
      if (!request.separate && matches.length > 1 && !matches.some(tab => tab.active)) return { url: await ask(request, matches, signal), source: 'user' };
      return { url: known, source: 'name' };
    }
    const matches = [...tabs.map(tab => ({ title: tab.title || '', url: tab.url })), ...links.map(link => ({ title: link.label || '', url: link.url }))]
      .filter(item => normalize(item.title).includes(name) && address(item.url));
    const unique = [...new Map(matches.map(item => [item.url, item])).values()];
    if (unique.length === 1) return { url: unique[0].url, source: 'observed' };
    return { url: await ask(request, unique, signal), source: 'user' };
  }
  function settings(container) {
    const heading = document.createElement('h3'); heading.textContent = 'Saved websites'; container.append(heading);
    for (const [name, url] of Object.entries(saved())) {
      let storedName = name;
      const row = document.createElement('div'), nameInput = document.createElement('input'), urlInput = document.createElement('input');
      nameInput.value = name; nameInput.setAttribute('aria-label', 'Website name'); urlInput.value = url; urlInput.setAttribute('aria-label', 'Website address');
      const save = document.createElement('button'), remove = document.createElement('button'); save.textContent = 'Save'; remove.textContent = 'Remove';
      save.onclick = () => { const next = address(urlInput.value.trim()); if (!next || !nameInput.value.trim()) return; const entries = saved(); delete entries[storedName]; storedName = normalize(nameInput.value); Object.defineProperty(entries, storedName, { value: next, enumerable: true, configurable: true }); storage.setItem(key, JSON.stringify(entries)); };
      remove.onclick = () => { const entries = saved(); delete entries[storedName]; storage.setItem(key, JSON.stringify(entries)); row.remove(); };
      row.append(nameInput, urlInput, save, remove); container.append(row);
    }
  }
  globalThis.RelayDestinations = Object.freeze({ address, intent, resolve, settings, remember, prompt: ask });
})();
