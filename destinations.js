/* Destination authority comes from the user's navigation request and local choices. */
(() => {
  'use strict';
  const key = 'clickflow-websites';
  const storage = globalThis.ClickFlowStorage || globalThis.localStorage;
  const builtins = { gmail: 'https://mail.google.com/', outlook: 'https://outlook.live.com/mail/', 'outlook web': 'https://outlook.office.com/mail/', 'yahoo mail': 'https://mail.yahoo.com/', 'proton mail': 'https://mail.proton.me/', youtube: 'https://www.youtube.com/', github: 'https://github.com/' };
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
    const match = task.match(/^(?:please\s+)?(?:can you\s+)?(?:open|visit|go to|go back to|switch to)\s+(.+?)(?=,?\s+(?:and|then)\s+|$)/i);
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
      const create = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
      };
      const allowAddress = !request.selectTab || request.allowAddress;
      const dialog = create('dialog', 'destination-dialog');
      const content = create('div', 'destination-content');
      const title = create('h2', '', request.selectTab ? 'Where should ClickFlow continue?' : `Which website is “${request.name}”?`);
      title.id = 'destination-dialog-title';
      title.tabIndex = -1;
      dialog.setAttribute('aria-labelledby', title.id);
      content.append(title);
      if (request.reason) {
        const reason = create('p', 'destination-reason', RelayScript.displayMessage(request.reason, 'Choose where to continue this task.'));
        reason.id = 'destination-dialog-reason';
        dialog.setAttribute('aria-describedby', reason.id);
        content.append(reason);
      }

      const checkbox = create('input');
      checkbox.type = 'checkbox';
      const finish = (value, failure) => {
        signal.removeEventListener('abort', abort);
        if (dialog.open) dialog.close();
        dialog.remove();
        failure ? reject(failure) : resolve(value);
      };
      const abort = () => finish(null, new Error('Task cancelled.'));
      const choose = url => { if (checkbox.checked) remember(request.name, url); finish(url); };
      const options = create('div', 'destination-options');
      for (const [index, choice] of choices.entries()) {
        const button = create('button', 'destination-option');
        button.type = 'button';
        if (choice.suggested) button.classList.add('is-suggested');
        const copy = create('span', 'destination-option-copy');
        const name = create('span', 'destination-option-name', choice.title);
        if (choice.suggested) name.append(' ', create('span', 'destination-suggested', 'Suggested'));
        copy.append(name, create('span', 'destination-option-url', choice.url));
        button.append(copy, create('span', 'destination-option-arrow'));
        button.onclick = () => request.selectTab ? finish(index) : choose(choice.url);
        options.append(button);
      }
      if (choices.length) content.append(options);

      const form = create('form', 'destination-form');
      form.id = 'destination-form';
      const actions = create('div', 'destination-actions');
      const cancel = create('button', 'secondary-button', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = abort;
      if (allowAddress) {
        const label = create('label', 'destination-label', 'Website address');
        const input = create('input', 'destination-input');
        input.id = 'destination-url';
        input.type = 'text';
        input.inputMode = 'url';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.placeholder = 'https://example.com';
        label.htmlFor = input.id;
        const save = create('label', 'destination-remember');
        save.append(checkbox, create('span', '', 'Remember on this device'));
        const error = create('p', 'destination-error');
        error.id = 'destination-url-error';
        error.setAttribute('role', 'alert');
        input.setAttribute('aria-describedby', error.id);
        input.addEventListener('input', () => {
          error.textContent = '';
          input.removeAttribute('aria-invalid');
        });
        const confirm = create('button', 'primary-button', 'Continue');
        confirm.type = 'submit';
        confirm.setAttribute('form', form.id);
        form.addEventListener('submit', event => {
          event.preventDefault();
          const url = address(input.value.trim());
          if (url) choose(url);
          else {
            input.setAttribute('aria-invalid', 'true');
            error.textContent = 'Enter a valid website address, such as https://example.com.';
            input.focus();
          }
        });
        form.append(label, input, error, save);
        if (choices.length) {
          const alternate = create('details', 'destination-alternate');
          alternate.append(create('summary', '', 'Enter another address'), form);
          form.append(confirm);
          content.append(alternate);
          actions.append(cancel);
        } else {
          content.append(form);
          actions.append(cancel, confirm);
        }
      } else actions.append(cancel);

      dialog.append(content, actions);
      dialog.addEventListener('cancel', event => { event.preventDefault(); abort(); });
      document.body.append(dialog);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      else {
        dialog.showModal();
        title.focus({ preventScroll: true });
      }
    });
  }
  function knownWebsite(name) {
    const entries = saved(), key = normalize(name);
    return address(Object.hasOwn(entries, key) ? entries[key] : Object.hasOwn(builtins, key) ? builtins[key] : '');
  }
  const tabChoice = tab => ({ title: `${tab.title || 'Untitled'}${Number.isInteger(tab.index) ? ` (tab ${tab.index + 1})` : ''}`, url: tab.url });
  async function pickTab(request, matches, signal) {
    const choices = matches.slice(0, 50);
    const index = await ask({ ...request, selectTab: true }, choices.map(tabChoice), signal);
    if (!Number.isInteger(index) || !choices[index]) throw new Error('The selected tab is unavailable.');
    return { url: choices[index].url, source: 'user', tabId: choices[index].id };
  }
  async function resolve(request, tabs, links, signal) {
    const known = request.url || knownWebsite(request.name);
    if (known) {
      const matches = tabs.filter(tab => address(tab.url) && (request.url ? tab.url === known : new URL(tab.url).origin === new URL(known).origin));
      if (!request.separate && matches.length > 1 && !matches.some(tab => tab.active)) return pickTab(request, matches, signal);
      return { url: known, source: request.url ? 'task' : 'name' };
    }
    const name = normalize(request.name);
    const matches = tabs.filter(tab => normalize(tab.title || '').includes(name) && address(tab.url));
    if (!request.separate && matches.length > 1 && matches.every(tab => Number.isInteger(tab.id))) {
      const active = matches.find(tab => tab.active);
      return active ? { url: active.url, source: 'observed', tabId: active.id } : pickTab(request, matches, signal);
    }
    const targets = [...matches, ...links.map(link => ({ title: link.label || '', url: link.url }))]
      .filter(item => normalize(item.title || '').includes(name) && address(item.url));
    const unique = [...new Map(targets.map(item => [item.url, item])).values()];
    if (unique.length === 1) return { url: unique[0].url, source: 'observed' };
    return { url: await ask(request, unique, signal), source: 'user' };
  }
  async function chooseDestination(proposal, reason, tabs, signal) {
    const suggestion = knownWebsite(proposal.name) || address(proposal.url);
    const openTabs = tabs.filter(tab => !tab.active && address(tab.url));
    const matches = openTabs.filter(tab => normalize(tab.title || '').includes(normalize(proposal.name)) ||
      (suggestion && new URL(tab.url).origin === new URL(suggestion).origin));
    const suggested = suggestion && !tabs.some(tab => tab.url === suggestion) &&
      !matches.some(tab => new URL(tab.url).origin === new URL(suggestion).origin)
      ? [{ title: proposal.name, url: suggestion, suggested: true }] : [];
    const choices = [...matches.map(tab => ({ ...tabChoice(tab), tabId: tab.id })), ...suggested].slice(0, 50);
    const value = await ask({ name: proposal.name, reason, selectTab: true, allowAddress: true },
      choices.map(({ title, url, suggested }) => ({ title, url, ...(suggested ? { suggested } : {}) })), signal);
    if (typeof value === 'string') {
      const same = tabs.filter(tab => tab.url === value);
      if (same.length > 1 && !same.some(tab => tab.active)) return pickTab(proposal, same, signal);
      return { url: value, source: 'user' };
    }
    if (!Number.isInteger(value) || !choices[value]) throw new Error('The selected website is unavailable.');
    return { url: choices[value].url, tabId: choices[value].tabId, source: 'user' };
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
  globalThis.RelayDestinations = Object.freeze({ address, intent, chooseDestination, resolve, settings, remember, prompt: ask });
})();
