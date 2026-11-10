import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
const id = 'a'.repeat(32);
const origin = 'chrome-extension://' + id;
function event() {
  const callbacks = new Set();
  return {
    addListener: fn => callbacks.add(fn),
    async emit(...args) { for (const callback of callbacks) await callback(...args); },
  };
}

async function setup(options = {}) {
  const localTab = { id: 11, windowId: 2 };
  const token = 'fixture-only';
  const session = { 'clickflow-grants': [[11, { token, windowId: 2, documentId: 'site-document' }]] };
  const injections = [], starts = [], approvals = [], surfaceUpdates = [];
  const chrome = {
    runtime: { id, onConnect: event(), onMessage: event(), sendMessage: async () => {} },
    action: { onClicked: event(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    commands: { onCommand: event() },
    storage: { session: { get: async () => structuredClone(session), setAccessLevel: async () => {}, set: async value => Object.assign(session, structuredClone(value)) } },
    tabs: { query: async () => [{id:11}], onUpdated: event(), onRemoved: event() },
    scripting: { executeScript: async script => { injections.push(script.target); if (script.args) surfaceUpdates.push(script.args[0]); return []; } },
  };
  const controller = {
    ready: Promise.resolve(), state: () => ({ task: { id: 'shared-run', tabId: 11, windowId: 2 }, execution: { running: true, step: 3, completed: [{ command: 'relay.click("e1");', outcome: 'dispatched' }] } }), reviewConnected() {},
    start: async args => { starts.push(args); return { runId: 'fixture-run' }; },
    confirm: key => { approvals.push(key); return true; },
  };
  const ctx = { chrome, console, importScripts() {}, RelayExtension: {}, ClickFlowController: { create: () => controller },
    RelayProviders: { create: () => ({ refresh: options.configuration || (async () => ({ providers: [] })) }) },
    ClickFlowStorage: { ready: Promise.resolve(), getItem: () => 'openrouter', subscribe() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(await readFile(new URL('../launcher-attachment.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(source, ctx);
  function connect(sender) {
    const messages = [];
    const port = { name: 'clickflow:ui', sender, postMessage: value => messages.push(value), onMessage: event(), onDisconnect: event() };
    chrome.runtime.onConnect.emit(port);
    const send = async (type, fields = {}) => {
      const requestId = String(messages.length);
      await port.onMessage.emit({ type, id: requestId, ...fields });
      return messages.find(msg => msg.id === requestId && msg.type === 'reply');
    };
    send.messages = messages;
    send.disconnect = () => port.onDisconnect.emit();
    return send;
  }
  return { connect, token, starts, approvals, injections, surfaceUpdates, launcher: { tab: localTab, id, frameId: 4, documentId: 'widget-document', url: origin + '/launcher.html' } };
}

test('Removed launcher and webpage clients cannot subscribe or start tasks', async () => {
  const h = await setup();
  for (const sender of [h.launcher, { ...h.launcher, url: 'https://example.test/' }]) {
    const client = h.connect(sender);
    assert.match((await client('subscribe', { token: h.token })).error, /not authorized/);
    assert.match((await client('start', { task: 'Click', requestId: 'one' })).error, /Subscribe/);
  }
  assert.equal(h.starts.length, 0);
});

test('Only the panel in the task window can review', async () => {
  const h = await setup();
  for (const windowId of [5, 2]) {
    const panel = h.connect({ id, url: origin + '/index.html' });
    await panel('subscribe', { windowId });
    const reply = await panel('confirm', { reviewId: 'approval' });
    if (windowId === 5) assert.match(reply.error, /another window/);
    else assert.equal(reply.value, true);
  }
  assert.deepEqual(h.approvals, ['approval']);
});

test('Opening the panel receives live progress before provider metadata without starting another task', async () => {
  let release;
  const configuration = new Promise(resolve => { release = resolve; });
  const h = await setup({ configuration: () => configuration });
  try {
    const panel = h.connect({ id, url: origin + '/index.html' });
    const subscribed = await panel('subscribe', { windowId: 2 });
    assert.equal(subscribed.value.windowId, 2);
    const live = panel.messages.find(message => message.type === 'state').state;
    assert.equal(live.task.id, 'shared-run');
    assert.equal(live.execution.step, 3);
    assert.equal(live.execution.completed.length, 1);
    assert.equal(h.starts.length, 0);
  } finally { release({ providers: [] }); }
});

test('Last panel disconnect disables page visuals; reopening enables them',async()=>{
 const h=await setup();const panel=h.connect({id,url:origin+'/index.html'});await panel('subscribe',{windowId:2});
 assert.equal(h.surfaceUpdates.at(-1),true);await panel.disconnect();assert.equal(h.surfaceUpdates.at(-1),false);
 const reopened=h.connect({id,url:origin+'/index.html'});await reopened('subscribe',{windowId:2});assert.equal(h.surfaceUpdates.at(-1),true);
});
