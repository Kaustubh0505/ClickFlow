import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { generateScript, providerConfiguration } from '../llm.mjs';
const request = { provider: 'groq', task: 'Click Ready once', snapshotId: 'groq-fixture', snapshotText: 'page "Fixture"\n[e1] button "Ready"', history: [] };
const image = 'data:image/jpeg;base64,/9j/2Q==';
const raw = ' {"status":"continue","action":"relay.click(\\"e1\\");","reason":""} ';
const result = (content = raw, finish_reason = 'stop', extra = {}) => ({ ok: true, json: async () => ({ choices: [{ finish_reason, message: { content, ...extra } }] }) });
test('Groq sends only its own credential to the direct endpoint and preserves image/context/JSON output', async () => {
  for (const screenshot of [image, undefined]) {
    let calls = 0;
    const response = await generateScript({ ...request, screenshot }, { apiKey: 'openrouter-secret', geminiApiKey: 'google-secret', groqApiKey: 'groq-secret', fetchImpl: async (url, options) => {
      calls++; assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer groq-secret'); assert.equal(options.headers['x-goog-api-key'], undefined);
      assert.ok(!options.body.includes('secret')); assert.ok(!url.includes('secret'));
      const payload = JSON.parse(options.body);
      assert.equal(payload.model, 'qwen/qwen3.8-27b'); assert.deepEqual(payload.response_format, { type: 'json_object' });
      assert.equal(payload.max_completion_tokens, 4096); assert.equal(payload.stream, false);
      const content = payload.messages[1].content;
      const context = JSON.parse(screenshot ? content[0].text : content);
      assert.equal(context.task, request.task); assert.equal(context.pageSnapshot, request.snapshotText);
      assert.deepEqual(context.availableReferences, ['e1']); assert.equal(context.executorCapabilities.confirmationAvailable, false);
      if (screenshot) assert.equal(content[1].image_url.url, image);
      return result();
    } });
    assert.equal(calls, 1); assert.equal(response.rawResponse, raw); assert.equal(response.action, 'relay.click("e1");');
  }
});
test('Groq missing key never borrows another provider key; custom model comes only from backend configuration', async () => {
  await assert.rejects(generateScript(request, { apiKey: 'other', geminiApiKey: 'other' }), /GROQ_API_KEY/);
  await assert.rejects(generateScript(request, { groqApiKey: 'fixture', groqModel: 'bad model?key=x' }), /GROQ_MODEL/);
  await generateScript(request, { groqApiKey: 'fixture', groqModel: 'configured/vision-model', fetchImpl: async (_url, options) => {
    assert.equal(JSON.parse(options.body).model, 'configured/vision-model'); return result();
  } });
  const metadata = providerConfiguration({ groqApiKey: 'private', groqModel: 'configured/vision-model' });
  assert.deepEqual(metadata.providers.find(item => item.id === 'groq'), { id: 'groq', name: 'Groq (direct)', model: 'configured/vision-model', configured: true });
  assert.ok(!JSON.stringify(metadata).includes('private'));
});
test('Groq rejects invalid/invented actions, incomplete and tool responses before execution', async () => {
  const invalid = [result(raw, 'length'), result(raw, 'content_filter'), result(raw, 'stop', { tool_calls: [{}] }), result(raw, 'stop', { function_call: {} }), result(''), result('```json\n{}\n```'), result('{"status":"continue","action":"alert(1);","reason":""}')];
  for (const response of invalid) {
    let calls = 0;
    await assert.rejects(generateScript(request, { groqApiKey: 'fixture', fetchImpl: async () => { calls++; return response; } }), /Groq/);
    assert.equal(calls, 1);
  }
  await assert.rejects(generateScript(request, { groqApiKey: 'fixture', fetchImpl: async () => result('{"status":"continue","action":"relay.click(\\"e999\\");","reason":""}') }), error => error.code === 'UNKNOWN_REFERENCE');
});
test('Groq quota, connection, malformed JSON and timeout errors never retry or switch providers', async () => {
  for (const [fetchImpl, pattern] of [
    [async () => ({ ok: false, status: 429 }), /Groq rate limit/],
    [async () => ({ ok: false, status: 401 }), /Groq returned HTTP 401/],
    [async () => ({ ok: true, json: async () => { throw SyntaxError('Private upstream detail'); } }), /Groq returned invalid or incomplete JSON/],
    [async () => { throw Error('Private upstream detail'); }, /Could not connect to Groq/],
  ]) {
    let calls = 0;
    await assert.rejects(generateScript(request, { groqApiKey: 'fixture', apiKey: 'configured', fetchImpl: async (...args) => { calls++; return fetchImpl(...args); } }), pattern);
    assert.equal(calls, 1);
  }
  await assert.rejects(generateScript(request, { groqApiKey: 'fixture', timeoutMs: 5, fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true })) }), error => error.status === 504 && /Groq/.test(error.message));
});
test('Groq preference persists and configured/missing-key readiness uses the third provider descriptor', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  let configured = false, busy = false;
  const sandbox = { AbortController, setTimeout, clearTimeout, localStorage: storage, fetch: async () => ({ ok: true, json: async () => providerConfiguration({ groqApiKey: configured ? 'key' : '' }) }) };
  vm.createContext(sandbox); vm.runInContext(await readFile(new URL('../provider-settings.js', import.meta.url), 'utf8'), sandbox);
  const manager = sandbox.RelayProviders.create({ isBusy: () => busy }); manager.select('groq'); await manager.refresh();
  assert.equal(manager.ready, false); assert.equal(manager.selection().model, 'qwen/qwen3.8-27b');
  configured = true; await manager.refresh(); assert.equal(manager.ready, true);
  const next = sandbox.RelayProviders.create(); assert.equal(next.selection().id, 'groq');
  busy = true; assert.throws(() => manager.select('openrouter'), /locked/);
});
