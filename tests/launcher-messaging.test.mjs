import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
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
  const session = { 'clickflow-grants': [[11, { token, windowId: 2, documentId: 'site-document' }]], ...options.session };
  const injections = [], starts = [], approvals = [], surfaceUpdates = [];
  const chrome = {
    runtime: { id, onConnect: event(), onMessage: event(), sendMessage: async () => {} },
    action: { onClicked: event(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    commands: { onCommand: event() },
    sidePanel: {onClosed:event(),onOpened:event()},
    storage: { session: { get: async () => structuredClone(session), setAccessLevel: async () => {}, set: async value => Object.assign(session, structuredClone(value)) } },
    tabs: { query: async () => [options.activeTab?.() || { id: 11 }], onActivated: event(), onUpdated: event(), onRemoved: event() },
    scripting: { executeScript: async script => { injections.push(script.target); if (script.args) surfaceUpdates.push(script.args[0]); return [{ result: script.args?.[0] === true }]; } },
  };
  const controller = {
    ready: Promise.resolve(), state: () => ({ task: { id: 'shared-run', tabId: 11, windowId: 2 }, execution: { running: true, step: 3, completed: [{ command: 'relay.click("e1");', outcome: 'dispatched' }] } }), reviewConnected() {},
    start: async args => { starts.push(args); return { runId: 'fixture-run' }; },
    confirm: key => { approvals.push(key); return true; },
  };
  const ctx = { chrome, crypto: webcrypto, console, AbortController, ClickFlowAutomaticAccess: { enabled: async () => options.enabled?.() ?? false }, importScripts() {}, RelayExtension: {}, ClickFlowController: { create: () => controller },
    RelayProviders: { create: () => ({ refresh: options.configuration || (async () => ({ providers: [] })) }) },
    ClickFlowStorage: { ready: Promise.resolve(), getItem: () => 'openrouter', subscribe() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(await readFile(new URL('../launcher-attachment.js', import.meta.url), 'utf8'), ctx);
  if (options.attachment) ctx.ClickFlowLauncherAttachment = { create: () => options.attachment };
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
  return { chrome, connect, token, starts, approvals, injections, surfaceUpdates, launcher: { tab: localTab, id, frameId: 4, documentId: 'widget-document', url: origin + '/launcher.html' } };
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

test('Provider errors reach the connected panel and clear when a new surface reconnects', async () => {
  const unavailable = { error: 'Worker temporarily unavailable', providers: [] };
  const available = { error: '', providers: [{ id: 'gemini', configured: true }] };
  let calls = 0;
  const h = await setup({ configuration: async () => ++calls < 3 ? unavailable : available });
  const panel = h.connect({ id, url: origin + '/index.html' });
  await panel('subscribe', { windowId: 2 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.messages.at(-1).config.error, unavailable.error);
  assert.equal((await panel('refresh-config')).value, true);
  assert.ok(panel.messages.some(message => message.type === 'state' && message.config?.error === unavailable.error));

  const reopened = h.connect({ id, url: origin + '/index.html' });
  await reopened('subscribe', { windowId: 2 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reopened.messages.at(-1).config.error, '');
  assert.equal(panel.messages.at(-1).config.providers[0].configured, true);
  assert.equal(calls, 3);
});

test('Last panel disconnect disables page visuals; reopening enables them',async()=>{
 const h=await setup();const panel=h.connect({id,url:origin+'/index.html'});await panel('subscribe',{windowId:2});
 assert.equal(h.surfaceUpdates.at(-1),true);await panel.disconnect();assert.equal(h.surfaceUpdates.at(-1),false);
 const reopened=h.connect({id,url:origin+'/index.html'});await reopened('subscribe',{windowId:2});assert.equal(h.surfaceUpdates.at(-1),true);
});

test('Registered bot authenticates with a private host token and receives the same task', async () => {
  const h = await setup();
  let receive;
  const response = new Promise(resolve => { receive = resolve; });
  await h.chrome.runtime.onMessage.emit({type:'clickflow:register-host'}, {id,frameId:0,documentId:'site-document',tab:{id:11,windowId:2},url:'https://example.test/'}, receive);
  const registered = await response;
  assert.ok(registered.token);
  const wrong=h.connect(h.launcher);
  assert.match((await wrong('subscribe',{token:'forged'})).error,/not authorized/);
  const bot=h.connect(h.launcher);
  assert.equal((await bot('subscribe',{token:registered.token})).value.tabId,11);
  assert.equal(bot.messages.find(message=>message.type==='state').state.task.id,'shared-run');
  assert.equal(h.starts.length,0);
});

test('Native panel close disables the cursor while the panel port stays connected',async()=>{
 const h=await setup();
 const panel=h.connect({id,url:origin+'/index.html'});
 await panel('subscribe',{windowId:2});
 assert.equal(h.surfaceUpdates.at(-1),true);
 await h.chrome.sidePanel.onClosed.emit({windowId:2});
 assert.equal(h.surfaceUpdates.at(-1),false);
 await h.chrome.sidePanel.onOpened.emit({windowId:2});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.surfaceUpdates.at(-1),true);
});

test('Toolbar activation attaches the bot first without opening the panel or starting a task',async()=>{
 let attached;
 const attachedSignal=new Promise(resolve=>{attached=resolve;});
 const h=await setup({attachment:{attach:async tab=>{attached(tab.id); return { documentId: 'site-document' };}}});
 let opened=0, closed=0;
 h.chrome.sidePanel.open=async()=>{opened++;};
 h.chrome.sidePanel.close=async()=>{closed++;};
 await h.chrome.action.onClicked.emit({id:11,windowId:2,url:'https://example.test/'});
 assert.equal(await attachedSignal,11);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(opened,0);assert.equal(closed,1);assert.equal(h.starts.length,0);
});

test('Tab following skips ungranted or loading pages and drops stale attachment results', async () => {
  let active = { id: 11, windowId: 2, status: 'complete', url: 'https://first.test/' };
  let enabled = false, release, started;
  const startedAttachment = new Promise(resolve => { started = resolve; });
  const attached = [];
  const h = await setup({
    activeTab: () => active, enabled: () => enabled,
    session: { 'clickflow-ui-modes': [[2, 'bot']], 'clickflow-hidden-bots': [14] },
    attachment: { async attach(tab) {
      attached.push(tab.id);
      if (tab.id === 11) await new Promise(resolve => { release = resolve; started(); });
      return { tabId: tab.id, documentId: 'document-' + tab.id };
    } },
  });
  await h.chrome.tabs.onActivated.emit({ tabId: 11, windowId: 2 });
  assert.deepEqual(attached, []);
  enabled = true;
  const previous = h.chrome.tabs.onActivated.emit({ tabId: 11, windowId: 2 });
  await startedAttachment;
  active = { ...active, id: 12, url: 'https://second.test/', status: 'loading' };
  await h.chrome.tabs.onActivated.emit({ tabId: 12, windowId: 2 });
  release();
  await previous;
  assert.deepEqual(attached, [11]);
  assert.ok(!h.injections.some(({ documentIds }) => documentIds?.includes('document-11')));
  active = { ...active, status: 'complete' };
  await h.chrome.tabs.onUpdated.emit(12, { status: 'complete' }, { ...active, active: true });
  assert.deepEqual(attached, [11, 12]);
  assert.ok(h.injections.some(({ documentIds }) => documentIds?.includes('document-12')));
  for (const [id, url] of [[13, 'chrome://settings/'], [14, 'https://hidden.test/']]) {
    active = { ...active, id, url };
    await h.chrome.tabs.onActivated.emit({ tabId: id, windowId: 2 });
  }
  assert.deepEqual(attached, [11, 12]);
});
