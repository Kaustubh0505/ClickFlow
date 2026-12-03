import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/worker.mjs';

const id = 'a'.repeat(32);
const headers = { Origin: 'chrome-extension://' + id, Authorization: 'Bearer sample-key', 'Content-Type': 'application/json' };
const env = { RELAY_EXTENSION_ID: id, REQUEST_LIMIT: { limit: async () => ({success: true}) } };
const task = { task: 'Check the fixture', snapshotId: 's', snapshotText: '[e1] button "Check"' };
const request = (payload, init = headers) => new Request('https://example.test/api/llm/script', {
  method: 'POST', headers: init, body: JSON.stringify(payload),
});

test('hosted route rejects invalid origin, missing key and exhausted quota before inference', async () => {
  assert.equal((await worker.fetch(request(task, { ...headers, Origin: 'https://other.test' }), env)).status, 403);
  assert.equal((await worker.fetch(request(task, { ...headers, Authorization: '' }), env)).status, 401);
  assert.equal((await worker.fetch(request(task), { ...env, REQUEST_LIMIT: { limit: async () => ({success: false}) } })).status, 429);
});

for (const provider of ['openrouter', 'gemini']) {
  test('hosted route forwards a request-scoped key to ' + provider, async t => {
    const script = JSON.stringify({status: 'done', action: '', reason: 'Checked'});
    const gemini = provider === 'gemini';
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      assert.equal(new URL(url).hostname, ({ gemini: 'generativelanguage.googleapis.com', openrouter: 'openrouter.ai' })[provider]);
      assert.equal(init.headers[gemini ? 'x-goog-api-key' : 'Authorization'], gemini ? 'sample-key' : 'Bearer sample-key');
      assert.equal(init.body.includes('sample-key'), false);
      return Response.json(gemini ? { candidates: [{finishReason:'STOP', content:{parts:[{text:script}]}}] } :
        { choices: [{finish_reason:'stop',message:{content:script}}] });
    });
    const response = await worker.fetch(request({...task, provider}), env);
    assert.equal((await response.json()).status, 'done');
  });
}

test('Every provider surfaces invalid completed decisions and gets the shared correction prompt', async t => {
  const invalid = JSON.stringify({ status: 'continue', action: 'relay.click(e1)', reason: '' });
  const valid = JSON.stringify({ status: 'continue', action: 'relay.click("e1");', reason: '' });
  let provider, calls;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const prompt = JSON.parse(init.body), direct = provider === 'gemini';
    const correction = calls++ > 0;
    const system = direct ? prompt.systemInstruction.parts[0].text : prompt.messages[0].content;
    const context = JSON.parse(direct ? prompt.contents[0].parts[0].text : prompt.messages[1].content);
    if (correction) {
      assert.match(system, /FORMAT CORRECTION/);
      assert.equal(context.recoveryContext.code, 'INVALID_DECISION');
      assert.equal(context.recoveryContext.action, '');
      assert.ok(!init.body.includes('relay.click(e1)'));
    }
    const text = correction ? valid : invalid;
    return Response.json(direct ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] } :
      { choices: [{ finish_reason: 'stop', message: { content: text } }] });
  });
  for (provider of ['gemini', 'openrouter']) {
    calls = 0;
    const first = await worker.fetch(request({ ...task, provider }), env);
    const error = await first.json();
    assert.equal(error.code, 'INVALID_DECISION');
    assert.equal(error.script, invalid);
    assert.equal(calls, 1);
    const retry = { ...task, provider, snapshotId: 'fresh', observation: { events: ['no_filtered_change'], details: [], lastAction: 'none' },
      recoveryContext: { code: 'INVALID_DECISION', message: 'Correct the response.', action: '', attempt: 5, dispatchState: 'not_dispatched', inputMode: 'dom' } };
    const corrected = await worker.fetch(request(retry), env);
    assert.equal((await corrected.json()).action, 'relay.click("e1");');
    const leaked = await worker.fetch(request({ ...retry, recoveryContext: { ...retry.recoveryContext, action: invalid } }), env);
    assert.match((await leaked.json()).error, /Format correction requires/);
    const overLimit = await worker.fetch(request({ ...retry, recoveryContext: { ...retry.recoveryContext, attempt: 6 } }), env);
    assert.match((await overLimit.json()).error, /Invalid recovery context/);
    assert.equal(calls, 2);
  }
});

test('hosted configuration exposes supported providers to all clients', async () => {
  for (const [query, ids] of [['', ['openrouter', 'gemini']], ['?version=2', ['openrouter', 'gemini']]]) {
    const result = await worker.fetch(new Request('https://example.test/api/llm/config' + query, { method: 'POST', headers }), env);
    assert.deepEqual((await result.json()).providers.map(item => item.id), ids);
  }
});

test('hosted Gemini choices route to the selected Google model and reject unsupported IDs', async t => {
  const options = { ...env, GEMINI_MODEL: 'gemini-3.8-flash' };
  const configResponse = await worker.fetch(new Request('https://example.test/api/llm/config?version=3', { method: 'POST', headers }), options);
  const { geminiModels } = await configResponse.json();
  assert.deepEqual(geminiModels.map(item => item.id), ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const routed = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    routed.push(new URL(url).pathname);
    assert.equal(init.headers['x-goog-api-key'], 'sample-key');
    const { contents, generationConfig } = JSON.parse(init.body);
    assert.equal(contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
    assert.equal(generationConfig.responseMimeType, 'application/json');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"status":"done","action":"","reason":"Checked"}' }] } }] });
  });
  for (const { id: geminiModel } of geminiModels) {
    const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
    const response = await worker.fetch(request({ ...task, provider: 'gemini', geminiModel, screenshot }), options);
    assert.equal((await response.json()).geminiModel, geminiModel);
    assert.equal(routed.at(-1), `/v1beta/models/${geminiModel}:generateContent`);
  }
  for (const invalid of [
    { provider: 'gemini', geminiModel: '../other' },
    { provider: 'gemini', geminiModel: 'gemini-unsupported' },
    { provider: 'openrouter', geminiModel: geminiModels[0].id },
  ]) {
    assert.equal((await worker.fetch(request({ ...task, ...invalid }), options)).status, 400);
  }
  assert.equal(routed.length, geminiModels.length);
});

test('voice route validates audio, limits requests, and returns only transcript text', async t => {
  const speech = Buffer.alloc(48);
  speech.write('RIFF', 0); speech.writeUInt32LE(40, 4);
  speech.write('WAVEfmt ', 8); speech.writeUInt32LE(16, 16);
  speech.writeUInt16LE(1, 20); speech.writeUInt16LE(1, 22);
  speech.writeUInt32LE(16000, 24); speech.writeUInt32LE(32000, 28);
  speech.writeUInt16LE(2, 32); speech.writeUInt16LE(16, 34);
  speech.write('data', 36); speech.writeUInt32LE(4, 40);
  speech.writeInt16LE(512, 44);
  const run = t.mock.fn(async (model, options) => {
    assert.equal(model, '@cf/openai/whisper-large-v3-turbo');
    assert.equal(options.audio, speech.toString('base64'));
    assert.equal(options.vad_filter, true);
    assert.equal(options.language, 'en');
    return { text: ' Check the fixture. ', extra: 'ignored' };
  });
  const bindings = { ...env, AI: { run }, VOICE_LIMIT: { limit: async () => ({ success: true }) } };
  const upload = (body, origin = headers.Origin) => new Request('https://example.test/api/voice/transcribe', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'audio/wav' }, body,
  });
  assert.equal((await worker.fetch(upload(speech, 'https://site.test'), bindings)).status, 403);
  assert.equal((await worker.fetch(upload(Buffer.alloc(48)), bindings)).status, 400);
  assert.equal((await worker.fetch(upload(Buffer.alloc(1024 * 1024 + 1)), bindings)).status, 413);
  assert.equal((await worker.fetch(upload(speech), { ...bindings, VOICE_LIMIT: { limit: async () => ({success: false}) } })).status, 429);
  const silent = Buffer.from(speech);
  silent.writeInt16LE(0, 44);
  assert.deepEqual(await (await worker.fetch(upload(silent), bindings)).json(), { text: '' });
  assert.equal(run.mock.callCount(), 0);
  const response = await worker.fetch(upload(speech), bindings);
  assert.deepEqual(await response.json(), { text: 'Check the fixture.' });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(run.mock.callCount(), 1);
});

test('Hosted provider outages have a retryable code for both HTTP and JSON errors', async t => {
  const replies = [new Response(null, { status: 503 }), Response.json({ error: { code: 503 } })];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => replies[calls++]);
  for (const provider of ['openrouter', 'gemini']) {
    const result = await worker.fetch(request({ ...task, provider }), env);
    assert.equal((await result.json()).code, 'PROVIDER_TEMPORARY');
  }
  assert.equal(calls, 2);
});
