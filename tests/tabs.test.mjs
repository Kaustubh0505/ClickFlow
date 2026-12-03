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
  let permission = options.permission !== false, api, createCount = 0, captures = 0, viewportX = 0;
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
        if (options.shiftingViewport && captures >= 2 && (captures === 2 || options.shiftingViewport === 'always')) viewportX++;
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
      const viewState = { url: tab.url, width: 1000, height: 800, x: viewportX, y: 0 };
      if (options.linkFlow) {
        const start = 'https://a.test/', destination = 'https://a.test/details';
        const linked = tab.url === destination, home = tab.url === start;
        const doc = linked ? 'details-doc' : home ? 'home-doc' : 'unexpected-doc';
        const key = linked ? 'details-key' : home ? 'home-key' : 'unexpected-key';
        const state = { url: tab.url, key, previousKey: linked ? 'home-key' : undefined, previousUrl: linked ? start : undefined };
        if (!injection.target.documentIds) {
          if (!injection.args?.length) return [{ documentId: doc, result: { ...state, ready: true } }];
          return [{ documentId: doc, result: {
            snapshotId: `snapshot-${requests.length}`, snapshotText: home ? 'page "Start"\n[e1] link "Details"' : 'page "Details"\n[e1] button "Close"',
            url: tab.url, blockingOverlay: false, viewState,
            navigationTargets: home ? [{ url: destination, elementRef: 'e1', label: 'Details' }] : [],
          } }];
        }
        const [operation] = injection.args;
        if (operation === 'linkTransition') return [{ result: { ok: true, value: home && { ...state, expected: destination } } }];
        if (operation === 'historyState') return [{ result: { ok: true, value: state } }];
        if (operation === 'traverseBack') {
          calls.push(['back', tab.id]);
          tab.url = options.backLanding || start;
        }
        if (operation === 'execute' && home) tab.url = destination;
        return [{ result: { ok: true, value: operation === 'viewState' ? viewState : { dispatched: true } } }];
      }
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
      const decision = options.decisions?.[requests.length - 1] || { status: action ? 'continue' : 'done', action, reason: '' };
      return { ok: true, json: async () => ({ ...decision, snapshotId: body.snapshotId, rawResponse: JSON.stringify(decision) }) };
    },
  };
  if (options.activationNever) sandbox.Date = class extends Date { static now() { return (this.tick = (this.tick || 0) + 6000); } };
  vm.createContext(sandbox);
  for (const file of ['relay-script.js', 'recovery-context.js', 'tabs-controller.js', 'extension-client.js']) vm.runInContext(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), sandbox);
  if (options.resolveDestinations) vm.runInContext(await readFile(new URL('../destinations.js', import.meta.url), 'utf8'), sandbox);
  if (options.ask) sandbox.ClickFlowAskDestination = options.ask;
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
test('Permission denial and feature disable preserve single-tab context; unknown tabs share five recoveries', async () => {
  for (const options of [{ permission: false }, { optedOut: true }]) {
    const h = await harness({ ...options, actions: [''] }); await h.run();
    assert.equal(h.requests[0].tabs, undefined); assert.equal(h.progress.at(-1).status, 'Model reports complete');
    assert.equal(await h.sandbox.RelayTabs.enable(), options.permission !== false);
  }
  const h = await harness({ actions: Array(6).fill('relay.switchTab("t99");') }); await h.run();
  assert.equal(h.requests.length, 6); assert.equal(h.progress.at(-1).recoveryAttempts.length, 5);
  assert.ok(h.requests.slice(1).every(r => r.recoveryContext.code === 'UNKNOWN_TAB' && Boolean(r.screenshot) === (r.recoveryContext.inputMode === 'visual') && !r.history.length));
});
test('Twenty transitions and five replans retain the decision and dispatch limits', async () => {
  const urls = Array.from({ length: 20 }, (_, i) => `https://new${i}.test/`);
  const actions = [...Array(5).fill('relay.switchTab("t99");'), ...urls.map(url => `relay.openTab("${url}");`), ''];
  const h = await harness({ task: `Open ${urls.join(' ')}`, actions }); await h.run();
  assert.equal(h.requests.length, 26); assert.equal(h.captures, 25); assert.equal(h.created, 20); // First recovery is DOM-only.
  assert.equal(h.progress.at(-1).completed.length, 20);
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.requests.at(-1).history.length, 20);
  const capped = await harness({ task: `Open ${urls.join(' ')}`, actions: [...actions.slice(0, -1), 'relay.switchTab("t2");'] }); await capped.run();
  assert.equal(capped.created, 20); assert.equal(capped.requests.length, 26);
  assert.match(capped.progress.at(-1).detail, /20 dispatched/);
});
test('Repeated browser actions preserve stable identities across snapshot-local references', async () => {
  const h = await harness({ actions: Array(8).fill('relay.switchTab("t2");') }); await h.run();
  assert.equal(h.progress.at(-1).completed.length, 2);
  assert.equal(h.progress.at(-1).recoveryAttempts.length, 5);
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

test('Adapts to a shifting destination viewport without replaying the tab switch or sending stale context', async () => {
  const h = await harness({ shiftingViewport: true, actions: ['relay.switchTab("t2");', 'relay.click("e1");', ''] });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.calls.filter(([type]) => type === 'activate').length, 1);
  assert.equal(h.captures, 3);
  assert.equal(h.requests[1].contextChange, 'switchTab');
  assert.equal(h.requests[1].history.length, 1);
  assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
});

test('Destination capture retries are bounded and keep the completed switch in history', async () => {
  const h = await harness({ shiftingViewport: 'always' });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Stopped');
  assert.match(h.progress.at(-1).detail, /Page viewport changed during capture/);
  assert.equal(h.progress.at(-1).completed.length, 1);
  assert.equal(h.requests.length, 1);
  assert.equal(h.captures, 4);
});

test('Recaptures a newly opened destination and continues without creating a duplicate tab', async () => {
  const h = await harness({
    task: 'Open https://c.test/ and click Ready.',
    resolveDestinations: true,
    shiftingViewport: true,
    actions: ['relay.click("e1");', ''],
  });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete', h.progress.at(-1).detail);
  assert.equal(h.created, 1);
  assert.equal(h.requests[0].contextChange, 'openTab');
  assert.match(h.requests[0].snapshotText, /New destination/);
  assert.deepEqual(h.progress.at(-1).completed.map(entry => entry.action).join(','), 'openTab,click');
});

const propose = (name, url = '') => ({ status: 'needs_destination', action: '', reason: 'This page cannot do that task.', destination: { name, url } });
test('Implicit email, calendar and dashboard tasks wait for a choice and resume on the approved website', async () => {
  for (const [task, name, url] of [
    ['Write a leave email', 'Gmail', 'https://mail.google.com/'],
    ['Find the JavaScript types guide', 'MDN', 'https://developer.mozilla.org/'],
    ['Report this month’s sales', 'Sales dashboard', 'https://sales.example.test/'],
  ]) {
    let answer, ready;
    const asked = new Promise(resolve => { ready = resolve; });
    const h = await harness({ task, resolveDestinations: true, decisions: [propose(name, name === 'Sales dashboard' ? '' : url)], actions: ['', 'relay.click("e1");', ''],
      ask: (_question, choices) => new Promise(resolve => { answer = resolve; ready(choices); }) });
    const operation = h.run();
    const choices = await asked;
    assert.equal(h.created, 0);
    assert.ok(!h.requests[0].navigationTargets.includes(url));
    assert.equal(choices.length, name === 'Sales dashboard' ? 0 : 1, 'Unrelated tabs should stay out of the picker');
    const suggestion = choices.findIndex(choice => choice.url === url);
    assert.equal(suggestion >= 0, name !== 'Sales dashboard');
    answer(suggestion < 0 ? url : suggestion);
    await operation;
    assert.equal(h.created, 1);
    assert.equal(h.tabs.at(-1).url, url);
    assert.equal(h.requests[1].contextChange, 'openTab');
    assert.equal(h.requests[1].history[0].url, url);
    assert.equal(h.progress.at(-1).status, 'Model reports complete');
  }
});
test('Destination choices respect exact tab identity even when two tabs share a URL', async () => {
  const h = await harness({ task: 'Open https://b.test/ and click Ready.', resolveDestinations: true,
    actions: ['relay.click("e1");', ''],
    ask: async (question, choices) => {
      assert.equal(question.selectTab, true);
      assert.equal(choices.length, 2);
      return 1;
    } });
  h.tabs.push({ ...h.tabs[1], id: 33, index: 2 });
  await h.run();
  assert.deepEqual(h.calls.filter(([type]) => type === 'activate').map(([, id]) => id), [33]);
  assert.equal(h.requests[0].contextChange, 'switchTab');
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
});
test('Unavailable, cancelled or repeated destination requests never create an extra tab', async () => {
  const disabled = await harness({ permission: false, decisions: [propose('Calendar')], resolveDestinations: true });
  await disabled.run();
  assert.match(disabled.progress.at(-1).detail, /Enable Tab actions/);
  assert.equal(disabled.created, 0);
  const cancelled = await harness({ task: 'Write a leave email', resolveDestinations: true, decisions: [propose('Gmail')],
    ask: async () => { throw new Error('Task cancelled.'); } });
  await cancelled.run();
  assert.equal(cancelled.created, 0);
  let prompts = 0;
  const repeated = await harness({ task: 'Write a leave email', resolveDestinations: true, decisions: [propose('Gmail'), propose('Gmail')],
    ask: async (_question, choices) => { prompts++; return choices.findIndex(item => item.url === 'https://mail.google.com/'); } });
  await repeated.run();
  assert.equal(repeated.created, 1);
  assert.equal(prompts, 1);
  assert.match(repeated.progress.at(-1).detail, /already asked/);
});
test('Only destination-aware clients can receive a website proposal, and suggestions never authorize an open command', async () => {
  const proposal = propose('Calendar', 'https://calendar.google.com/');
  const mock = async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(proposal) } }] }) });
  await assert.rejects(generateScript(base, { apiKey: 'fixture', fetchImpl: mock }), /unavailable for this client/);
  const accepted = await generateScript({ ...base, destinationSupported: true }, { apiKey: 'fixture', fetchImpl: mock });
  assert.deepEqual(accepted.destination, proposal.destination);
  assert.equal(accepted.action, '');
  assert.throws(() => parser.parseDecision(propose('Bad', 'javascript:alert(1)')), /Invalid proposed website/);
  await assert.rejects(generateScript({ ...base, destinationSupported: true }, { apiKey: 'fixture', fetchImpl: async () => response('relay.openTab("https://calendar.google.com/");') }), { code: 'TAB_UNAVAILABLE' });
});

test('Back is advertised once after an observed same-tab link and refreshes page context', async () => {
  const h = await harness({ linkFlow: true, optedOut: true, actions: ['relay.click("e1");', 'relay.back();', ''] });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete', h.progress.at(-1).detail);
  assert.deepEqual(h.requests.map(body => body.pageRecovery.back), [false, true, false]);
  assert.deepEqual(h.requests.map(body => body.snapshotText.split('\n')[0]), ['page "Start"', 'page "Details"', 'page "Start"']);
  assert.equal(h.requests.at(-1).history.at(-1).target, 'Returned to previous page');
  assert.deepEqual(h.calls.filter(([type]) => type === 'back'), [['back', 11]]);
});

test('Back stops without replay after unexpected landing or activation', async () => {
  for (const change of ['landing', 'activation']) {
    const h = await harness({ linkFlow: true, optedOut: true, actions: ['relay.click("e1");', 'relay.back();', ''],
      ...(change === 'landing' ? { backLanding: 'https://a.test/wrong' } : {
        duringRequest: ({ requests, chrome }) => {
          if (requests.length === 2) chrome.tabs.onActivated.fire({ tabId: 22, windowId: 4 });
        },
      }),
    });
    await h.run();
    assert.equal(h.progress.at(-1).status, 'Stopped');
    assert.equal(h.requests.length, 2);
    assert.equal(h.calls.filter(([type]) => type === 'back').length, change === 'landing' ? 1 : 0);
    if (change === 'landing') {
      assert.match(h.progress.at(-1).detail, /did not return to the expected page/);
      assert.equal(h.progress.at(-1).completed.at(-1).outcome, 'unconfirmed');
    }
  }
});

test('Format correction after a tab transition uses fresh text without replay or another screenshot', async () => {
  const invalid = { error: 'Invalid ClickFlow command syntax.', code: 'INVALID_DECISION', script: 'Untrusted malformed response' };
  const h = await harness({ provider: 'gemini',
    actions: ['relay.switchTab("t2");', '', 'relay.click("e1");', ''],
    decisions: [undefined, invalid],
    duringRequest: ({ body }) => validateRequest(body),
  });
  await h.run();
  assert.equal(h.progress.at(-1).status, 'Model reports complete', h.progress.at(-1).detail);
  assert.equal(h.calls.filter(([type]) => type === 'activate').length, 1);
  assert.equal(h.captures, 2);
  assert.equal(h.requests[1].contextChange, 'switchTab');
  assert.equal(h.requests[2].contextChange, undefined);
  assert.equal(h.requests[2].recoveryContext.code, 'INVALID_DECISION');
  assert.equal(h.requests[2].screenshot, undefined);
  assert.deepEqual(h.requests[2].history, h.requests[1].history);
  assert.notEqual(h.requests[2].snapshotId, h.requests[1].snapshotId);
  assert.match(h.requests[2].snapshotText, /page "Destination"/);
  assert.equal(h.progress.at(-1).completed.length, 2);
});
