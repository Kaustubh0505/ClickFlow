import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { generateScript, validateRequest } from '../llm.mjs';
const parser = globalThis.RelayScript;
const decision = { status: 'needs_confirmation', action: 'relay.click("e1");', reason: 'Review the message before sending.' };
const body = { task: 'Send the prepared message', confirmationSupported: true, snapshotId: 's1', snapshotText: 'page "Fixture"\n[e1] button "Send"' };
test('Confirmation decision grammar requires one supported action and a reason, never approval fields', () => {
  assert.equal(parser.parseDecision(decision).commands.length, 1);
  for (const change of [{ action: '' }, { action: 'relay.click("e1");relay.click("e2");' }, { reason: '' }, { approved: true }, { approvalToken: 'forged' }, { action: 'relay.confirm("e1");' }]) assert.throws(() => parser.parseDecision({ ...decision, ...change }));
  assert.throws(() => validateRequest({ ...body, confirmationSupported: 'yes' }), /boolean/);
});
test('All providers advertise availability only for supported clients and share the confirmation response schema', async () => {
  for (const provider of ['openrouter', 'gemini', 'groq']) {
    await generateScript({ ...body, provider }, { apiKey: 'or-key', geminiApiKey: 'google-key', groqApiKey: 'groq-key', fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      const content = provider === 'gemini' ? request.contents[0].parts[0].text : request.messages[1].content;
      assert.equal(JSON.parse(content).executorCapabilities.confirmationAvailable, true);
      assert.ok(!options.body.includes('approvalToken'));
      if (provider === 'gemini') {
        assert.ok(request.generationConfig.responseJsonSchema.properties.status.enum.includes('needs_confirmation'));
        return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(decision) }] } }] }) };
      }
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }] }) };
    } });
  }
  for (const confirmationSupported of [false, undefined]) await assert.rejects(generateScript({ ...body, confirmationSupported, approved: true }, { apiKey: 'fixture', fetchImpl: async (_url, options) => {
    assert.equal(JSON.parse(JSON.parse(options.body).messages[1].content).executorCapabilities.confirmationAvailable, false);
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }] }) };
  } }), error => error.code === 'CONFIRMATION_UNAVAILABLE');
});
test('The shared classifier covers consequential labels/destinations and native Enter without gating search', () => {
  const node = (label, form, extra = {}) => ({ localName: 'button', type: 'submit', form, getAttribute: key => key === 'aria-label' ? label : null, ...extra });
  const form = { getAttribute: () => null, querySelector: () => null };
  for (const [label, category] of [['Send', 'send'], ['Delete draft', 'delete'], ['Publish', 'publish'], ['Buy now', 'purchase'], ['Continue', 'submit']]) assert.equal(parser.classifyAction({ action: 'click' }, node(label, form)).category, category);
  assert.equal(parser.classifyAction({ action: 'press', key: 'ENTER' }, node('Recipient', form)).category, 'submit');
  assert.equal(parser.classifyAction({ action: 'click' }, node('Search', { ...form, querySelector: () => ({}) })), null);
  assert.equal(parser.classifyAction({ action: 'click' }, node('Search', form), 'Search'), null);
  assert.equal(parser.classifyAction({ action: 'press', key: 'ENTER' }, node('Query', { ...form, querySelector: selector => selector.startsWith('button') ? { textContent: 'Search' } : null })), null);
  assert.equal(parser.classifyAction({ action: 'click' }, node('Open', null, { getAttribute: key => key === 'href' ? 'https://example.test/delete_item' : null })).category, 'delete');
  assert.equal(parser.classifyAction({ action: 'type' }, node('Send', form)), null);
});
const event = () => { const listeners = new Set(); return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn), fire: (...args) => [...listeners].forEach(fn => fn(...args)), get size() { return listeners.size; } }; };
async function harness(options = {}) {
  const progress = [], requests = [], executions = [], events = { activated: event(), removed: event(), updated: event(), permissions: event(), window: event(), page: event() };
  let api, clears = 0, checks = 0, captured = 0, documentId = 'doc1';
  const tab = { id: 7, windowId: 4, title: 'Synthetic fixture', url: 'https://example.test/demo', status: 'complete' };
  const view = { url: tab.url, width: 1000, height: 800, x: 0, y: 0 };
  const sandbox = { URL, AbortController, console: { log() {} }, location: { protocol: 'chrome-extension:' },
    setTimeout: (fn, ms) => setTimeout(fn, ms === 300000 && options.expire ? 5 : ms), clearTimeout, setInterval, clearInterval,
    addEventListener: (_type, fn) => events.page.addListener(fn), removeEventListener: (_type, fn) => events.page.removeListener(fn), RelayScreenshot: { resize: async value => value },
    chrome: { runtime: { id: 'a'.repeat(32) }, tabs: { query: async () => [tab], captureVisibleTab: async () => 'data:image/jpeg;base64,/9j/2Q==', onActivated: events.activated, onRemoved: events.removed, onUpdated: events.updated }, windows: { onFocusChanged: events.window }, permissions: { onRemoved: events.permissions },
      scripting: { executeScript: async injection => {
        if (injection.files) return [];
        if (!injection.target.documentIds) {
          if (!injection.args) return [{ documentId, result: tab.url }];
          captured++; return [{ documentId, result: { snapshotId: `s${captured}`, snapshotText: body.snapshotText, url: tab.url, viewState: { ...view } } }];
        }
        const [operation, args] = injection.args;
        if (injection.args.length === 1) { clears++; return []; }
        if (operation === 'viewState') return [{ result: { ok: true, value: { ...view } } }];
        if (operation === 'validate') return [{ result: { ok: true, value: { count: 1, confirmationRequired: options.runtimeGate !== false } } }];
        if (operation === 'prepareConfirmation') return [{ result: { ok: true, value: { token: 'private-runtime-token', category: 'send', target: 'Send', title: tab.title, origin: 'https://example.test', reason: 'Send a message' } } }];
        if (operation === 'confirmationStatus') {
          checks++;
          if (options.changed) return [{ result: { ok: false, error: 'Changed private value', code: 'CONFIRMATION_CHANGED' } }];
          return [{ result: { ok: true, value: { valid: true } } }];
        }
        if (operation === 'execute') {
          executions.push([...args]);
          if (options.preDispatchChanged) return [{ result: { ok: false, error: 'Page or details changed—review again in a new task.', code: 'CONFIRMATION_CHANGED', dispatched: false } }];
          if (options.consumedError) return [{ result: { ok: false, error: 'Handler failed after activation.', dispatched: true } }];
          if (options.navigation) { documentId = 'doc2'; throw Error('Document destroyed'); }
        }
        return [{ result: { ok: true, value: {} } }];
      } },
    },
    fetch: async (_url, init) => {
      const sent = JSON.parse(init.body); requests.push(sent);
      const selected = requests.length === 1 ? { ...decision, status: options.modelStatus || 'needs_confirmation' } : { status: 'done', action: '', reason: 'Observed a result' };
      return { ok: true, json: async () => ({ ...selected, snapshotId: sent.snapshotId, rawResponse: JSON.stringify(selected) }) };
    },
  };
  vm.createContext(sandbox); for (const file of ['relay-script.js', 'recovery-context.js', 'extension-client.js']) vm.runInContext(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), sandbox);
  api = sandbox.RelayExtension;
  return { api, progress, requests, executions, events, get clears() { return clears; }, get checks() { return checks; }, run: callback => api.run('Send the synthetic message', state => { progress.push(state); callback?.(state); }) };
}
test('Model and runtime confirmation paths pause without requests or recovery, then consume one action', async () => {
  for (const options of [{ runtimeGate: false }, { modelStatus: 'continue' }]) {
    const h = await harness(options);
    await h.run(state => {
      if (state.confirmation) {
        assert.equal(h.api.busy, true); assert.equal(h.requests.length, 1); assert.equal(h.executions.length, 0);
        assert.ok(!JSON.stringify(state).includes('private-runtime-token'));
        assert.equal(h.api.confirm('wrong-id'), false);
        assert.equal(h.api.confirm(state.confirmation.id), true); assert.equal(h.api.confirm(state.confirmation.id), false);
      }
    });
    assert.equal(h.progress.at(-1).status, 'Model reports complete'); assert.equal(h.requests.length, 2); assert.equal(h.executions.length, 1);
    assert.equal(h.executions[0][2], 'private-runtime-token'); assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
    assert.ok(h.requests.every(request => request.confirmationSupported === true && !JSON.stringify(request).includes('private-runtime-token') && !JSON.stringify(request).includes('review-')));
    assert.equal(h.requests[1].history.length, 1); assert.equal(h.progress.at(-1).confirmation, null); assert.equal(h.clears, 1);
  }
});
test('Cancellation, expiry, navigation, tab/window changes, closure, revocation and page changes discard approval', async () => {
  for (const kind of ['reject', 'stop', 'expire', 'navigation', 'tab', 'window', 'closure', 'permission', 'panel', 'details']) {
    const h = await harness({ expire: kind === 'expire', changed: kind === 'details' });
    await h.run(state => {
      if (!state.confirmation) return;
      const id = state.confirmation.id;
      if (kind === 'reject') h.api.reject(id);
      if (kind === 'stop') h.api.stop();
      if (kind === 'navigation') h.events.updated.fire(7, { status: 'loading' });
      if (kind === 'tab') h.events.activated.fire({ tabId: 8, windowId: 4 });
      if (kind === 'window') h.events.window.fire(5);
      if (kind === 'closure') h.events.removed.fire(7);
      if (kind === 'permission') h.events.permissions.fire({ origins: ['https://example.test/*'] });
      if (kind === 'panel') h.events.page.fire();
      if (kind === 'details') h.api.confirm(id);
    });
    assert.equal(h.progress.at(-1).status, 'Stopped', kind); assert.equal(h.requests.length, 1, kind); assert.equal(h.executions.length, 0, kind);
    assert.equal(h.progress.at(-1).recoveryAttempts.length, 0, kind); assert.equal(h.progress.at(-1).confirmation, null, kind);
    assert.equal(h.api.confirm(h.progress.find(state => state.confirmation)?.confirmation.id), false, kind);
    assert.equal(h.events.updated.size, 0); assert.equal(h.events.page.size, 0);
  }
});
test('Changed-before-dispatch and consumed errors never replay; navigation retains unconfirmed history', async () => {
  for (const kind of ['preDispatchChanged', 'consumedError', 'navigation']) {
    const h = await harness({ [kind]: true }); await h.run(state => { if (state.confirmation) h.api.confirm(state.confirmation.id); });
    assert.equal(h.executions.length, 1, kind); assert.equal(h.progress.at(-1).recoveryAttempts.length, 0, kind);
    if (kind === 'preDispatchChanged') { assert.equal(h.progress.at(-1).completed.length, 0); assert.equal(h.requests.length, 1); }
    else { assert.equal(h.progress.at(-1).completed[0].outcome, 'unconfirmed'); assert.equal(h.requests.length, kind === 'navigation' ? 2 : 1); }
  }
});
test('An idle confirmation wait makes no additional model call or dispatch and leaves recovery untouched', async () => {
  const h = await harness();
  let checked;
  await h.run(state => {
    if (!state.confirmation) return;
    checked = new Promise(resolve => setTimeout(() => {
      assert.equal(h.requests.length, 1); assert.equal(h.executions.length, 0);
      assert.equal(state.recoveryAttempts.length, 0); assert.equal(h.api.busy, true);
      h.api.reject(state.confirmation.id); resolve();
    }, 30));
  });
  await checked;
  assert.equal(h.requests.length, 1); assert.equal(h.executions.length, 0);
});
