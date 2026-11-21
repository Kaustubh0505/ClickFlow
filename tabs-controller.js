/* Browser-level actions. Raw Chrome IDs and full tab URLs remain local. */
(() => {
  'use strict';
  const preference = 'clickflow-tab-actions-enabled';
  let optedIn = false;
  const storage = globalThis.ClickFlowStorage || globalThis.localStorage;
  try { optedIn = storage.getItem(preference) === 'true'; } catch {}
  const persist = (value) => { optedIn = value; try { storage.setItem(preference, String(value)); } catch {} };
  async function enabled() {
    if (globalThis.ClickFlowStorage) { await ClickFlowStorage.ready; optedIn = storage.getItem(preference) === 'true'; }
    return optedIn && Boolean(await chrome.permissions?.contains({ permissions: ['tabs'] }));
  }
  async function enable() {
    const granted = await chrome.permissions.request({ permissions: ['tabs'] });
    persist(granted); return granted;
  }
  const fail = (code, message) => Object.assign(new Error(message), { code, dispatched: false });
  const eligible = (tab) => {
    try { const url = new URL(tab.url); return tab.url.length <= 4096 && !tab.incognito && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
  };
  function create({ tab, task, signal, onDestinationWait = () => {} }) {
    const windowId = tab.windowId;
    let current = tab, expected = null, bindings = new Map(), allowed = new Set();
    const explicitURLs = new Set(RelayScript.taskURLs(task));
    const intent = globalThis.RelayDestinations?.intent(task);
    let resolved = null, creationConsumed = false;
    const destinationQuestions = new Set();
    const check = () => { if (signal.aborted) throw new Error('Task cancelled.'); };
    const pause = (ms) => new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new Error('Task cancelled.')); return; }
      const abort = () => { clearTimeout(timer); reject(new Error('Task cancelled.')); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
      signal.addEventListener('abort', abort, { once: true });
    });
    async function assertActive(id) {
      check();
      const [active] = await chrome.tabs.query({ windowId, active: true });
      if (active?.id !== id) throw new Error('Target tab changed. Task stopped.');
      check();
    }
    async function snapshot(links = []) {
      check();
      if (!(await enabled())) throw new Error('Tab permission was revoked or tab actions were disabled.');
      const all = (await chrome.tabs.query({ windowId })).filter(eligible);
      if (intent && !resolved) {
        onDestinationWait();
        resolved = { ...await RelayDestinations.resolve(intent, all, links, signal), separate: intent.separate, only: intent.only };
        check(); await assertActive(current.id);
        if (resolved.source !== 'observed' || all.some(item => item.url === resolved.url)) explicitURLs.add(resolved.url);
      }
      const active = all.find((item) => item.id === current.id);
      if (!active) throw fail('TAB_UNAVAILABLE', 'The current tab is unavailable or restricted.');
      const preferred = all.find(item => item.id === resolved?.tabId && item.id !== active.id);
      const others = all.filter(item => item.id !== active.id && item.id !== preferred?.id).sort((a, b) => a.index - b.index);
      const selected = [active, ...(preferred ? [preferred] : []), ...others].slice(0, 50);
      bindings = new Map(selected.map((item, i) => [`t${i + 1}`, { ...item }]));
      allowed = new Set([...(resolved && explicitURLs.has(resolved.url) ? [resolved.url] : []), ...explicitURLs, ...links.map((entry) => RelayScript.safeURL(entry.url)).filter(Boolean)].slice(0, 50));
      return {
        tabs: [...bindings].map(([ref, item]) => ({ ref, title: (item.title || 'Untitled').slice(0, 160), origin: new URL(item.url).origin, active: item.id === current.id })),
        activeTabRef: 't1', navigationTargets: [...allowed],
        ...(resolved ? { navigationIntent: { url: resolved.url, newTab: Boolean(resolved.separate && !creationConsumed) } } : {}),
      };
    }
    async function execute(command, validateLink) {
      await assertActive(current.id);
      if (!(await enabled())) throw fail('TAB_UNAVAILABLE', 'Enable tab actions before using browser tab commands.');
      let destination, wrote = false, createdId;
      try {
        if (command.action === 'switchTab') {
          if (resolved?.separate && !creationConsumed) throw fail('TAB_UNAVAILABLE', 'The user requested a separate new tab. Open the resolved destination once.');
          const original = bindings.get(command.tabRef);
          if (!original) throw fail('UNKNOWN_TAB', 'Tab reference is absent from the current inventory.');
          try { destination = await chrome.tabs.get(original.id); } catch { throw fail('TAB_UNAVAILABLE', 'Destination tab was closed.'); }
          if (!eligible(destination) || destination.windowId !== windowId || destination.url !== original.url || (destination.pendingUrl && destination.pendingUrl !== original.url)) throw fail('TAB_UNAVAILABLE', 'Destination tab moved, navigated or became unavailable.');
          if (resolved?.tabId != null && original.id !== resolved.tabId) throw fail('TAB_UNAVAILABLE', 'Choose the selected destination tab.');
          if (resolved && (resolved.source === 'name' ? new URL(destination.url).origin !== new URL(resolved.url).origin : destination.url !== resolved.url)) throw fail('TAB_UNAVAILABLE', 'Choose the resolved destination tab.');
          if (destination.id === current.id) throw fail('NO_PROGRESS', 'Destination tab is already active.');
        } else if (command.action === 'openTab') {
          if (!allowed.has(command.url)) throw fail('TAB_UNAVAILABLE', 'URL was not supplied by the task or current captured links.');
          if (!explicitURLs.has(command.url)) await validateLink(command.url);
          const duplicate = (await chrome.tabs.query({ windowId })).find((item) => eligible(item) && (resolved?.source === 'name' && resolved.url === command.url ? new URL(item.url).origin === new URL(command.url).origin : new URL(item.url).href === command.url));
          const separate = resolved?.separate && resolved?.url === command.url && !creationConsumed;
          if (duplicate && !separate) throw fail('TAB_UNAVAILABLE', 'That URL is already open. Use its current tab reference instead.');
          if (resolved?.url === command.url && creationConsumed) throw fail('NO_PROGRESS', 'The requested destination was already opened.');
          await assertActive(current.id);
          wrote = true;
          if (resolved?.url === command.url) creationConsumed = true;
          destination = await chrome.tabs.create({ windowId, url: command.url, active: false });
          createdId = destination.id;
        } else throw fail('UNSUPPORTED_ACTION', 'Unsupported browser tab action.');
        await assertActive(current.id);
        // Arm only after the new tab ID is known; creation never activates a tab.
        expected = destination.id;
        wrote = true;
        await chrome.tabs.update(destination.id, { active: true });
        const deadline = Date.now() + 5000;
        while (true) {
          check();
          const [active] = await chrome.tabs.query({ windowId, active: true });
          if (active?.id === destination.id) break;
          if (Date.now() >= deadline) throw new Error('Tab activation did not complete within five seconds.');
          await pause(50);
        }
        let actual = await chrome.tabs.get(destination.id);
        if (createdId != null && !eligible(actual) && RelayScript.safeURL(actual.pendingUrl)) actual = { ...actual, url: actual.pendingUrl };
        if (!eligible(actual) || actual.windowId !== windowId) throw new Error('Destination tab moved or became restricted.');
        current = actual;
        return { tab: actual, createdId };
      } catch (error) {
        error.dispatched = wrote;
        if (createdId != null) error.createdId = createdId;
        throw error;
      } finally { expected = null; }
    }
    function acceptsActivation(info) {
      if (info.windowId !== windowId) return true;
      return info.tabId === (expected ?? current.id);
    }
    function waitForAccess() {
      check();
      return new Promise((resolve, reject) => {
        const cleanup = () => { chrome.runtime.onMessage.removeListener(message); globalThis.ClickFlowAccess?.removeListener(message); signal.removeEventListener('abort', abort); };
        const abort = () => { cleanup(); reject(new Error('Task cancelled.')); };
        const message = (value, sender) => {
          if (sender?.id !== chrome.runtime.id || sender?.tab) return;
          if (value?.type === 'clickflow:page-access' && value.tabId === current.id && value.windowId === windowId) { cleanup(); resolve(); }
        };
        chrome.runtime.onMessage.addListener(message);
        globalThis.ClickFlowAccess?.addListener(message);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
    const identity = (command) => [current.id, command.action, command.action === 'switchTab' ? bindings.get(command.tabRef)?.id : command.url];
    function resolvedCommand() {
      if (!resolved || creationConsumed) return '';
      const matches = ([, item]) => resolved.source === 'name'
        ? new URL(item.url).origin === new URL(resolved.url).origin : item.url === resolved.url;
      if (!resolved.separate) {
        const existing = [...bindings].find(entry => resolved.tabId != null ? entry[1].id === resolved.tabId : matches(entry));
        if (existing) return existing[1].id === current.id ? '' : `relay.switchTab(${JSON.stringify(existing[0])});`;
        if (resolved.tabId != null) throw fail('TAB_UNAVAILABLE', 'The selected destination tab is no longer available.');
      }
      return `relay.openTab(${JSON.stringify(resolved.url)});`;
    }
    async function requestDestination(proposal, reason, links) {
      const key = proposal.name.toLowerCase().replace(/\s+/g, ' ');
      if (destinationQuestions.has(key) || (proposal.url && destinationQuestions.has(proposal.url))) throw new Error('ClickFlow already asked about that destination. Check the selected website before starting another task.');
      destinationQuestions.add(key);
      if (proposal.url) destinationQuestions.add(proposal.url);
      await assertActive(current.id);
      if (!(await enabled())) throw fail('TAB_UNAVAILABLE', 'Enable Tab actions or open the requested website manually.');
      const tabs = (await chrome.tabs.query({ windowId })).filter(eligible);
      onDestinationWait();
      const selected = await RelayDestinations.chooseDestination(proposal, reason, tabs, signal);
      await assertActive(current.id);
      destinationQuestions.add(selected.url);
      resolved = { ...selected, only: false, separate: false };
      creationConsumed = false;
      explicitURLs.add(resolved.url);
      const context = await snapshot(links);
      const script = resolvedCommand();
      if (!script) throw new Error('The selected website is already active. Check the current page before starting another task.');
      return { context, script };
    }
    const navigationIntent = () => resolved ? { url: resolved.url, newTab: Boolean(resolved.separate && !creationConsumed), only: resolved.only } : null;
    return Object.freeze({ snapshot, execute, acceptsActivation, waitForAccess, identity, navigationIntent, resolvedCommand, requestDestination });
  }
  globalThis.RelayTabs = Object.freeze({ enabled, enable, disable: () => persist(false), create });
})();
