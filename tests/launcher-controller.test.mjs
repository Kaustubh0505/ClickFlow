import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { expressionFor, constrain } from '../launcher/state.mjs';
const source = await readFile(new URL('../task-controller.js', import.meta.url), 'utf8');
async function harness(prior = {}, options = {}) {
  const data = structuredClone(prior), updates = [], intervals = new Set(), calls = [];
  let finish, progress, runOptions;
  const storage = { get: async key => ({ [key]: data[key] }), set: async value => Object.assign(data, structuredClone(value)) };
  const engine = { busy: false, run(task, fn, value) { this.busy = true; calls.push(task); progress = fn; runOptions = value; return new Promise(resolve => { finish = () => { this.busy = false; resolve(); }; }); }, stop() { if (finish) { progress({ status: 'Stopped', detail: 'Stopped by user.', running: false, completed: [] }); finish(); } }, confirm: id => id === 'review', reject: () => true };
  const sandbox = { structuredClone, crypto: webcrypto, setInterval: fn => { intervals.add(fn); return fn; }, clearInterval: fn => intervals.delete(fn),
    chrome: { runtime: { getPlatformInfo: async () => ({}) }, tabs: { get: async id => ({ id, windowId: 3, url: 'https://example.test/' }), query: async () => [{ id: 1 }] } },
    RelayDestinations: { address: value => /^https:\/\/[^\s@]+$/.test(value) ? value : null } };
  vm.createContext(sandbox); vm.runInContext(source, sandbox);
  const configuration = options.configuration || { providers: [{ id: 'openrouter', name: 'OpenRouter', configured: options.configured !== false }] };
  const controller = sandbox.ClickFlowController.create({ engine, storage, reviewAvailable: options.reviewAvailable, publish: value => updates.push(value), configuration: async () => configuration });
  await controller.ready;
  return { controller, data, updates, intervals, calls, progress: value => progress(value), finish: () => finish(), options: () => runOptions };
}
const task = { requestId: 'request-1', task: 'Fill the local form', provider: 'openrouter', tabId: 1 };
const tick = () => new Promise(resolve => setImmediate(resolve));
test('Review waits for the task window and Stop can cancel the wait', async () => {
  let openWindow;
  const h = await harness({}, { reviewAvailable: windowId => windowId === openWindow });
  await h.controller.start(task);
  const abort = new AbortController();
  const pending = h.options().onReviewSurface(abort.signal);
  openWindow = 2;
  h.controller.reviewConnected();
  assert.equal(h.controller.state().reviewSurface, true);
  openWindow = 3;
  h.controller.reviewConnected();
  await pending;
  assert.equal(h.controller.state().reviewSurface, false);
  openWindow = null;
  const next = h.options().onReviewSurface(abort.signal);
  abort.abort();
  await assert.rejects(next, /cancelled/);
  h.controller.stop();
  assert.equal(h.calls.length, 1);
});
test('Two surfaces share one task; duplicate requests and concurrent starts never execute twice', async () => {
  const h = await harness();
  const accepted = await h.controller.start(task);
  assert.ok(accepted.runId);
  assert.equal((await h.controller.start(task)).duplicate, true);
  await assert.rejects(h.controller.start({ ...task, requestId: 'request-2' }), /already running/);
  assert.equal(h.calls.length, 1); assert.equal(h.intervals.size, 1);
  h.progress({ running: true, status: 'Generating action', step: 2, completed: [{ command: 'relay.click("e1");', outcome: 'dispatched' }] });
  assert.equal(h.controller.state().execution.step, 2);
  h.finish(); await tick(); assert.equal(h.intervals.size, 0);
  assert.equal(h.controller.state().execution.running, false);
});
test('Checkpoints exclude approval data and preserve uncertain actions after worker termination without replay', async () => {
  const h = await harness(); await h.controller.start(task);
  const status = { running: true, status: 'Running', completed: [{ command: 'relay.fill("e1", "test");', outcome: 'dispatched' }], pending: { action: 'click', id: 'e2' }, confirmation: { id: 'private-review' } };
  h.progress(status); await h.options().onCheckpoint(status);
  assert.equal(h.data['clickflow-run'].execution.confirmation, null);
  const restarted = await harness(h.data);
  assert.equal(restarted.calls.length, 0);
  assert.equal(restarted.controller.state().execution.running, false);
  assert.match(restarted.controller.state().execution.detail, /unconfirmed/);
  assert.equal(restarted.controller.state().execution.completed.length, 1);
  h.controller.stop(); await tick();
});
test('Missing credentials and changed active tabs reject a task before dispatch', async () => {
  const h = await harness({}, { configured: false });
  await assert.rejects(h.controller.start(task), /Configure/); assert.equal(h.calls.length, 0);
  const ready = await harness();
  await assert.rejects(ready.controller.start({ ...task, tabId: 2 }), /authorized regular page/); assert.equal(ready.calls.length, 0);
});
test('Task setup records the selected Gemini model and passes it to the execution loop', async () => {
  const model = 'gemini-4-hydrogen';
  const configuration = {
    providers: [{ id: 'gemini', name: 'Google Gemini (direct)', model: 'gemini-3.8-flash', configured: true }],
    geminiModels: [{ id: 'gemini-3.8-flash' }, { id: model }],
  };
  const h = await harness({}, { configuration });
  await h.controller.start({ ...task, provider: 'gemini', preferredGeminiModel: model });
  assert.equal(h.options().geminiModel, model);
  assert.equal(h.controller.state().task.geminiModel, model);
  h.finish();
  await tick();
});
test('Destination clarification waits locally, validates responses, and aborts without a model request', async () => {
  const h = await harness(), abort = new AbortController();
  const pending = h.controller.askDestination({ name: 'Support' }, [], abort.signal);
  const id = h.controller.state().clarification.id;
  assert.throws(() => h.controller.answerDestination('wrong', 'https://portal.test/'), /expired/);
  assert.throws(() => h.controller.answerDestination(id, 'javascript:alert(1)'), /HTTP/);
  h.controller.answerDestination(id, 'https://portal.test/');
  assert.equal(await pending, 'https://portal.test/'); assert.equal(h.calls.length, 0);
  const next = h.controller.askDestination({ name: 'Unknown' }, [], abort.signal); abort.abort();
  await assert.rejects(next, /cancelled/); assert.equal(h.controller.state().clarification, null);
});
test('Expressions represent execution state without claiming clicks are verified success', () => {
  for (const [status, mood] of [['Generating action', 'thinking'], ['Running', 'working'], ['Awaiting confirmation', 'attentive'], ['Blocked', 'concerned'], ['Model reports complete', 'happy']]) assert.equal(expressionFor({ status, running: true }), mood);
  assert.equal(expressionFor({ status: 'Stopped', detail: 'Stopped by user.' }), 'idle');
  assert.equal(expressionFor(null), 'idle');
  assert.equal(constrain(-900, 300), -300); assert.equal(constrain(42, 300), 0);
});
