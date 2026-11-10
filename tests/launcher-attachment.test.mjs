import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../launcher-attachment.js', import.meta.url), 'utf8');
function harness(options = {}) {
  let clock = 0, ready = false, injections = 0, probes = 0;
  const chrome = {
    tabs: { query: async () => [{ id: options.switched ? 2 : 1 }] },
    scripting: { executeScript: async script => {
      if (options.denied) throw new Error('Cannot access contents. Missing host permission.');
      if (script.files) { injections++; return []; }
      probes++;
      return [{ documentId: 'document-one', result: 'https://destination.test/' }];
    } },
  };
  const context = vm.createContext({ setTimeout });
  vm.runInContext(source, context);
  const instance = context.ClickFlowLauncherAttachment.create({ chrome, connected: () => ready,
    now: () => clock, sleep: async () => { clock += 50; if (!options.timeout) ready = true; await new Promise(resolve => setImmediate(resolve)); } });
  return { instance, get injections() { return injections; }, get probes() { return probes; } };
}
const tab = { id: 1, windowId: 3 };
test('Concurrent load event and controller attachment share one injection and authenticate the document', async () => {
  const h = harness();
  const [a,b] = await Promise.all([h.instance.attach(tab),h.instance.attach(tab)]);
  assert.equal(a.documentId,'document-one'); assert.equal(b.documentId,a.documentId);
  assert.equal(h.injections,1); assert.ok(h.probes >= 4);
});
test('Permission denial and launcher handshake timeout have distinct errors', async () => {
  await assert.rejects(harness({denied:true}).instance.attach(tab), {code:'PAGE_ACCESS_REQUIRED'});
  await assert.rejects(harness({timeout:true}).instance.attach(tab), {code:'LAUNCHER_CONNECTION_FAILED'});
});
test('Cancellation and unexpected activation prevent attachment completion', async () => {
  const abort = new AbortController(); abort.abort();
  await assert.rejects(harness().instance.attach(tab,{signal:abort.signal}),/cancelled/);
  await assert.rejects(harness({switched:true}).instance.attach(tab),/tab changed/);
});
const accessSource = await readFile(new URL('../automatic-access.js', import.meta.url), 'utf8');
test('Automatic access requires opt-in and real permission, and denial/revocation stay disabled', async () => {
  const values = new Map(); let permission = false, requests = 0, removals = 0;
  const context = vm.createContext({ ClickFlowStorage: { ready: Promise.resolve(), getItem:k=>values.get(k), setItem:(k,v)=>values.set(k,v) },
    chrome: { permissions: { contains:async()=>permission, request:async()=>{requests++;return permission;},remove:async()=>{permission=false;removals++;} } } });
  vm.runInContext(accessSource,context);
  const access = context.ClickFlowAutomaticAccess;
  assert.equal(await access.enabled(),false); assert.equal(await access.enable(),false);
  permission=true; assert.equal(await access.enabled(),false);
  assert.equal(await access.enable(),true); assert.equal(await access.enabled(),true);
  permission=false; assert.equal(await access.enabled(),false);
  permission=true; await access.disable(); assert.equal(await access.enabled(),false);
  assert.equal(requests,2); assert.equal(removals,1);
});
