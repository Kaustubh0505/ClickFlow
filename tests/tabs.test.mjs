import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { generateScript, validateRequest } from '../llm.mjs';
const parser = globalThis.RelayScript;
const image = 'data:image/jpeg;base64,/9j/2Q==';
const base = { task: 'Switch to destination', snapshotId: 's1', snapshotText: 'page "A"', history: [], tabs: [{ ref: 't1', title: 'A', origin: 'https://a.test', active: true }, { ref: 't2', title: 'B', origin: 'https://b.test', active: false }], activeTabRef: 't1', navigationTargets: ['https://c.test/'] };
const response = (action) => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'continue', action, reason: '' }) } }] }) });
const event = () => {
  const listeners = new Set();
  return { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn), fire: (...args) => [...listeners].forEach((fn) => fn(...args)), get size() { return listeners.size; } };
};
async function harness(options = {}) {
  const tabs = [
    { id: 11, windowId: 4, index: 0, title: 'Start', url: 'https://a.test/', active: true, status: 'complete' },
    { id: 22, windowId: 4, index: 1, title: 'Destination', url: 'https://b.test/', active: false, status: 'complete' },
  ];
  const calls = [], requests = [], progress = [], abort = new AbortController(), panelEvents = event();
  let permission = options.permission !== false, api, createCount = 0, captures = 0;
  const chrome = {
    runtime: { id: 'a'.repeat(32), onMessage: event() },
    permissions: { contains: async () => permission, request: async () => { calls.push('permission'); return permission; }, onRemoved: event() },
    windows: { onFocusChanged: event() },
    tabs: {
      query: async (query) => tabs.filter((tab) => (query.windowId == null || query.windowId === tab.windowId) && (!query.active || tab.active)).map((tab) => ({ ...tab })),
      get: async (id) => { const tab = tabs.find((tab) => tab.id === id); if (!tab) throw Error('Closed'); return { ...tab }; },
      create: async (value) => { calls.push(['create', value]); const tab = { ...value, id: 100 + ++createCount, index: tabs.length, status: 'complete', title: 'New destination' }; tabs.push(tab); if (options.cancelCreate) abort.abort(); return { ...tab }; },
      update: async (id, value) => {
        calls.push(['activate', id]);
        if (options.activationFails) throw Error('Activation failed');
        if (options.activationNever) return;
        tabs.forEach((tab) => { tab.active = tab.id === id; });
        chrome.tabs.onActivated.fire({ tabId: options.unexpectedActivation ? 99 : id, windowId: 4 });
        return { ...tabs.find((tab) => tab.id === id), ...value };
      },
      captureVisibleTab: async () => {
        captures++;
        if (options.noScreenshotAccess && tabs.find(tab => tab.active)?.id !== 11 && !options.granted) throw Error("Either the '<all_urls>' or 'activeTab' permission is required.");
        return image;
      },
      onActivated: event(), onRemoved: event(), onDetached: event(), onUpdated: event(),
    },
    scripting: { executeScript: async (injection) => {
      const tab = tabs.find((tab) => tab.id === injection.target.tabId);
      if (injection.files) {
        if (options.noAccess && tab.id !== 11 && !options.granted) throw Error('No host access');
        return [];
      }
      const viewState = { url: tab.url, width: 1000, height: 800, x: 0, y: 0 };
      if (!injection.target.documentIds) {
        return [{ documentId: `doc-${tab.id}`, result: { snapshotId: `s-${requests.length}-${tab.id}`, url: tab.url, snapshotText: options.empty ? `page "${tab.title}"` : `page "${tab.title}"\n[e1] button "Ready"`, viewState, navigationTargets: [] } }];
      }
      assert.deepEqual(Array.from(injection.target.documentIds), [`doc-${tab.id}`]);
      return [{ result: { ok: true, value: injection.args[0] === 'viewState' ? viewState : { valid: true } } }];
    } },
  };
  const sandbox = { URL, AbortController, console: { log() {} }, setTimeout, clearTimeout, addEventListener: (_type, fn) => panelEvents.addListener(fn), removeEventListener: (_type, fn) => panelEvents.removeListener(fn), localStorage: { getItem: () => options.optedOut ? 'false' : 'true', setItem() {} }, chrome, location: { protocol: 'chrome-extension:' }, RelayScreenshot: { resize: async (source) => source },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body); requests.push(body);
      options.duringRequest?.({ body, chrome, tabs, api, requests });
      const action = options.actions?.[requests.length - 1] ?? (requests.length === 1 ? 'relay.switchTab("t2");' : '');
      const decision = { status: action ? 'continue' : 'done', action, reason: '' };
      return { ok: true, json: async () => ({ ...decision, snapshotId: body.snapshotId, rawResponse: JSON.stringify(decision) }) };
    },
  };
  if (options.activationNever) sandbox.Date = class extends Date { static now() { return (this.tick = (this.tick || 0) + 6000); } };
  vm.createContext(sandbox);
  for (const file of ['relay-script.js', 'recovery-context.js', 'tabs-controller.js', 'extension-client.js']) vm.runInContext(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), sandbox);
  if (options.resolveDestinations) vm.runInContext(await readFile(new URL('../destinations.js', import.meta.url), 'utf8'), sandbox);
  api = sandbox.RelayExtension;
  const controller = sandbox.RelayTabs.create({ tab: tabs[0], task: options.task || 'Open https://c.test/', signal: abort.signal });
  return { tabs, calls, chrome, sandbox, abort, controller, requests, progress, panelEvents, get captures() { return captures; }, get created() { return createCount; }, revoke() { permission = false; chrome.permissions.onRemoved.fire({ permissions: ['tabs'] }); }, run: async (callback) => api.run(options.task || 'Switch to destination', (state) => { progress.push(state); callback?.(state, { chrome, api, options }); }, { provider: options.provider }) };
}
test('Resolved domains permit exactly one explicit duplicate tab and ordinary requests reuse tabs', async () => {
  const h = await harness({resolveDestinations: true, task: 'Open https://b.test/ in a new tab'});
  const context = await h.controller.snapshot();
  assert.equal(context.navigationIntent.newTab, true);
  await h.controller.execute({action: 'openTab', url: 'https://b.test/'});
  await h.controller.snapshot();
  await assert.rejects(h.controller.execute({action: 'openTab', url: 'https://b.test/'}), error => error.code === 'TAB_UNAVAILABLE' || error.code === 'NO_PROGRESS');
  assert.equal(h.created, 1);
  const ordinary = await harness({resolveDestinations: true, task: 'Open https://b.test/'});
  await ordinary.controller.snapshot();
  await assert.rejects(ordinary.controller.execute({action: 'openTab',url: 'https://b.test/'}), {code:'TAB_UNAVAILABLE'});
  await ordinary.controller.execute({action:'switchTab',tabRef:'t2'});
  assert.equal(ordinary.created, 0);
});
test('Tab grammar and capability checks reject guessed refs, URLs, schemes and arbitrary code', () => {
  assert.equal(parser.parse('relay.switchTab("t2");')[0].tabRef, 't2');
  assert.equal(parser.parse('relay.openTab("https://c.test");')[0].url, 'https://c.test/');
  for (const code of ['relay.switchTab("22");', 'relay.switchTab("t0");', 'relay.openTab("chrome://settings");', 'relay.openTab("javascript:alert(1)");', 'relay.openTab("https://user:pass@c.test/");', 'relay.openTab("https://c.test/");relay.click("e1");', 'chrome.tabs.create({});']) assert.throws(() => parser.parse(code));
  assert.throws(() => parser.validateBrowserActions(parser.parse('relay.switchTab("t2");'), {}), { code: 'UNSUPPORTED_ACTION' });
  assert.throws(() => parser.validateBrowserActions(parser.parse('relay.switchTab("t9");'), base), { code: 'UNKNOWN_TAB' });
  assert.throws(() => parser.validateBrowserActions(parser.parse('relay.openTab("https://guessed.test/");'), base), { code: 'TAB_UNAVAILABLE' });
});
test('Backend allows empty-DOM tab planning, sends advertised capabilities and enforces membership', async () => {
  validateRequest(base);
  await generateScript(base, { apiKey: 'fixture', fetchImpl: async (_url, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    assert.equal(payload.tabs.length, 2); assert.ok(payload.executorCapabilities.supportedActions.includes('openTab'));
    assert.deepEqual(payload.availableReferences, []);
    return response('relay.switchTab("t2");');
  } });
  await assert.rejects(generateScript(base, { apiKey: 'fixture', fetchImpl: async () => response('relay.switchTab("t9");') }), { code: 'UNKNOWN_TAB' });
  await assert.rejects(generateScript(base, { apiKey: 'fixture', fetchImpl: async () => response('relay.openTab("https://guess.test/");') }), { code: 'TAB_UNAVAILABLE' });
  for (const change of [{ tabs: [] }, { tabs: [...base.tabs, base.tabs[0]] }, { activeTabRef: 't9' }, { navigationTargets: [null] }, { navigationTargets: ['file:///tmp/a'] }, { tabs: [{ ...base.tabs[0], origin: 'https://a.test/path' }] }, { contextChange: 'switchTab', screenshot: image }]) assert.throws(() => validateRequest({ ...base, ...change }));
});
test('Transition images require matching dispatched history, while ordinary steps reject images', () => {
  const changed = { ...base, contextChange: 'switchTab', screenshot: image, history: [{ command: 'relay.switchTab("t2");', target: 'B', outcome: 'dispatched', url: 'https://b.test/' }] };
  validateRequest(changed);
  for (const change of [{ screenshot: undefined }, { contextChange: 'openTab' }, { history: [{ ...changed.history[0], outcome: 'unconfirmed' }] }]) assert.throws(() => validateRequest({ ...changed, ...change }));
  assert.throws(() => validateRequest({ ...changed, contextChange: undefined }), /initial request/);
});
test('Inventory is bounded, keeps raw IDs and full URLs local, excludes restricted/incognito/cross-window tabs', async () => {
  const h = await harness();
  h.tabs.push({ id: 33, windowId: 4, url: 'chrome://settings', active: false }, { id: 44, windowId: 4, url: 'https://private.test/', incognito: true }, { id: 55, windowId: 5, url: 'https://other.test/' });
  h.tabs.push(...Array.from({ length: 60 }, (_, i) => ({ id: i + 200, index: i + 5, windowId: 4, title: 'x'.repeat(200), url: `https://example.test/private-${i}` })));
  const inventory = await h.controller.snapshot([{ url: 'https://link.test/path' }, { url: 'javascript:bad' }]);
  assert.equal(inventory.tabs.length, 50); assert.equal(inventory.tabs[0].active, true);
  assert.deepEqual(Object.keys(inventory.tabs[0]).sort(), ['active', 'origin', 'ref', 'title']);
  assert.ok(inventory.tabs.every((tab) => tab.title.length <= 160));
  assert.ok(!JSON.stringify(inventory.tabs).includes('private-'));
  assert.deepEqual([...inventory.navigationTargets], ['https://c.test/', 'https://link.test/path']);
});
test('Switch revalidates destination existence, window and URL before dispatch', async () => {
  for (const mutation of [h => h.tabs.pop(), h => h.tabs[1].windowId = 5, h => h.tabs[1].url = 'https://changed.test/', h => h.tabs[1].pendingUrl = 'https://changed.test/']) {
    const h = await harness(); await h.controller.snapshot(); mutation(h);
    await assert.rejects(h.controller.execute({ action: 'switchTab', tabRef: 't2' }), error => error.code === 'TAB_UNAVAILABLE' && !error.dispatched);
    assert.equal(h.calls.length, 0);
  }
});
test('Opening validates link provenance again, rejects duplicates, creates inactive then activates exact ID', async () => {
  const h = await harness(); await h.controller.snapshot([{ url: 'https://link.test/' }]);
  await assert.rejects(h.controller.execute({ action: 'openTab', url: 'https://link.test/' }, async () => { throw Object.assign(Error('Changed link'), { code: 'TAB_UNAVAILABLE' }); }), error => !error.dispatched);
  assert.equal(h.created, 0);
  await h.controller.snapshot([{ url: 'https://b.test/' }]);
  await assert.rejects(h.controller.execute({ action: 'openTab', url: 'https://b.test/' }, async () => {}), { code: 'TAB_UNAVAILABLE' });
  const result = await h.controller.execute({ action: 'openTab', url: 'https://c.test/' });
  assert.equal(result.tab.id, 101); assert.equal(h.created, 1);
  assert.equal(h.calls[0][1].active, false); assert.equal(h.calls[1][1], 101);
});
test('Partial creation and activation failure are consumed, never classified as recoverable predispatch', async () => {
  for (const options of [{ activationFails: true }, { cancelCreate: true }, { activationNever: true }]) {
    const h = await harness(options); await h.controller.snapshot();
    await assert.rejects(h.controller.execute({ action: 'openTab', url: 'https://c.test/' }), error => error.dispatched && error.createdId === 101);
    assert.equal(h.created, 1);
  }
});
test('Access wait ignores wrong tab and content-script senders, supports abort and exact toolbar grant', async () => {
  const h = await harness(); await h.controller.snapshot(); await h.controller.execute({ action: 'switchTab', tabRef: 't2' });
  let resolved = false;
  const pending = h.controller.waitForAccess().then(() => { resolved = true; });
  const msg = { type: 'clickflow:page-access', windowId: 4, tabId: 22 };
  h.chrome.runtime.onMessage.fire({ ...msg, tabId: 11 }, { id: h.chrome.runtime.id });
  h.chrome.runtime.onMessage.fire(msg, { id: h.chrome.runtime.id, tab: {} });
  await Promise.resolve(); assert.equal(resolved, false);
  h.chrome.runtime.onMessage.fire(msg, { id: h.chrome.runtime.id }); await pending;
  const next = h.controller.waitForAccess(); h.abort.abort(); await assert.rejects(next, /cancelled/);
  assert.equal(h.chrome.runtime.onMessage.size, 0);
});
test('Orchestrator keeps task/history, refreshes document/inventory and takes transition-only screenshots', async () => {
  const h = await harness({ empty: true, actions: ['relay.switchTab("t2");', 'relay.openTab("https://c.test/");', ''], task: 'Switch to destination then open https://c.test/' });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete', h.progress.at(-1).detail);
  assert.equal(h.requests.length, 3); assert.equal(h.captures, 3);
  assert.deepEqual(h.requests.map(r => r.history.length), [0, 1, 2]);
  assert.deepEqual(h.requests.map(r => r.contextChange), [undefined, 'switchTab', 'openTab']);
  assert.ok(h.requests.every(r => r.task === h.requests[0].task && r.screenshot));
  assert.equal(h.requests[1].tabs[0].title, 'Destination');
  assert.equal(h.requests[2].tabs[0].title, 'New destination');
});
test('Orchestrator pauses without provider calls until exact destination access is granted', async () => {
  const options = { noAccess: true };
  const h = await harness(options);
  await h.run((state, { chrome }) => {
    if (state.status === 'Awaiting page access') setTimeout(() => {
      assert.equal(h.requests.length, 1);
      options.granted = true;
      chrome.runtime.onMessage.fire({ type: 'clickflow:page-access', tabId: 22, windowId: 4 }, { id: chrome.runtime.id });
    }, 0);
  });
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.requests.length, 2); assert.equal(h.progress.at(-1).completed.length, 1);
});
test('Cancellation, unexpected activation, window changes, closure and revocation stop without replay', async () => {
  const scenarios = [
    { unexpectedActivation: true },
    { noAccess: true, stop: 'user' }, { noAccess: true, stop: 'revoke' }, { noAccess: true, stop: 'close' }, { noAccess: true, stop: 'window' }, { noAccess: true, stop: 'panel' },
    { activationFails: true, actions: ['relay.openTab("https://c.test/");'], task: 'Open https://c.test/' },
  ];
  for (const options of scenarios) {
    const h = await harness(options);
    await h.run((state, { chrome, api }) => {
      if (state.status === 'Awaiting page access') setTimeout(() => {
        if (options.stop === 'user') api.stop();
        if (options.stop === 'revoke') h.revoke();
        if (options.stop === 'close') chrome.tabs.onRemoved.fire(22);
        if (options.stop === 'window') chrome.windows.onFocusChanged.fire(5);
        if (options.stop === 'panel') h.panelEvents.fire();
      }, 0);
    });
    assert.equal(h.progress.at(-1).status, 'Stopped', JSON.stringify(options));
    assert.equal(h.requests.length, 1); assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
    assert.ok(h.created <= 1);
    assert.equal(h.panelEvents.size, 0);
  }
});
test('Permission denial and feature disable preserve single-tab context; unknown tabs share two recoveries', async () => {
  for (const options of [{ permission: false }, { optedOut: true }]) {
    const h = await harness({ ...options, actions: [''] }); await h.run();
    assert.equal(h.requests[0].tabs, undefined); assert.equal(h.progress.at(-1).status, 'Model reports complete');
    assert.equal(await h.sandbox.RelayTabs.enable(), options.permission !== false);
  }
  const h = await harness({ actions: Array(4).fill('relay.switchTab("t99");') }); await h.run();
  assert.equal(h.requests.length, 3); assert.equal(h.progress.at(-1).recoveryAttempts.length, 2);
  assert.ok(h.requests.slice(1).every(r => r.recoveryContext.code === 'UNKNOWN_TAB' && Boolean(r.screenshot) === (r.recoveryContext.inputMode === 'visual') && !r.history.length));
});
test('Ten transitions and two recoveries retain the thirteen-call/capture ceiling', async () => {
  const urls = Array.from({ length: 10 }, (_, i) => `https://new${i}.test/`);
  const actions = ['relay.switchTab("t99");', 'relay.switchTab("t99");', ...urls.map(url => `relay.openTab("${url}");`), ''];
  const h = await harness({ task: `Open ${urls.join(' ')}`, actions }); await h.run();
  assert.equal(h.requests.length, 13); assert.equal(h.captures, 12); assert.equal(h.created, 10); // First recovery is DOM-only.
  assert.equal(h.progress.at(-1).completed.length, 10);
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.requests.at(-1).history.length, 10);
  const capped = await harness({ task: `Open ${urls.join(' ')}`, actions: [...actions.slice(0, -1), 'relay.switchTab("t2");'] }); await capped.run();
  assert.equal(capped.created, 10); assert.equal(capped.requests.length, 13);
  assert.match(capped.progress.at(-1).detail, /10 dispatched/);
});
test('Repeated browser actions preserve stable identities across snapshot-local references', async () => {
  const h = await harness({ actions: Array(6).fill('relay.switchTab("t2");') }); await h.run();
  assert.equal(h.progress.at(-1).completed.length, 2);
  assert.equal(h.progress.at(-1).recoveryAttempts.length, 2);
  assert.ok(h.requests.slice(3).every(r => r.recoveryContext.code === 'NO_PROGRESS'));
});
test('Ordinary same-tab follow-up stays text-only after a transition', async () => {
  const h = await harness({ actions: ['relay.switchTab("t2");', 'relay.click("e1");', ''] }); await h.run();
  assert.deepEqual(h.requests.map(r => Boolean(r.screenshot)), [true, true, false]);
  assert.equal(h.progress.at(-1).completed.length, 2);
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
});
test('Direct Gemini selection stays pinned across a tab transition and destination continuation', async () => {
  const h = await harness({ provider: 'gemini', actions: ['relay.switchTab("t2");', 'relay.click("e1");', ''] }); await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.ok(h.requests.every(item => item.provider === 'gemini'));
  assert.deepEqual(h.requests.map(item => Boolean(item.screenshot)), [true, true, false]);
  assert.equal(h.requests.at(-1).history.length, 2);
});
test('Groq selection stays pinned through tab transition and ordinary continuation', async () => {
  const h = await harness({ provider: 'groq', actions: ['relay.switchTab("t2");', 'relay.click("e1");', ''] }); await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.ok(h.requests.every(item => item.provider === 'groq'));
  assert.deepEqual(h.requests.map(item => Boolean(item.screenshot)), [true, true, false]);
});
test('Provider failures after switching retain partial results and never trigger recovery', async () => {
  const h = await harness({ duringRequest: ({ requests }) => { if (requests.length === 2) throw Error('Network unavailable'); } });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Stopped'); assert.equal(h.requests.length, 2);
  assert.equal(h.progress.at(-1).completed.length, 1); assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
});
test('Destination with DOM host access but no screenshot grant pauses and recaptures before generation', async () => {
  const options = { noScreenshotAccess: true };
  const h = await harness(options);
  await h.run((state, { chrome }) => {
    if (state.status === 'Awaiting page access') setTimeout(() => {
      assert.equal(h.requests.length, 1); options.granted = true;
      chrome.runtime.onMessage.fire({ type: 'clickflow:page-access', tabId: 22, windowId: 4 }, { id: chrome.runtime.id });
    }, 0);
  });
  assert.equal(h.requests.length, 2); assert.equal(h.captures, 3);
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
  assert.equal(h.requests[1].contextChange, 'switchTab');
});
