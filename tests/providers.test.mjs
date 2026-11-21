import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { generateScript, instruction, providerConfiguration, validateRequest } from '../llm.mjs';
import { createRelayServer } from '../server.mjs';

const request = { provider: 'gemini', task: 'Click Ready', snapshotId: 's1', snapshotText: 'page "Fixture"\n[e1] button "Ready"', history: [] };
const image = 'data:image/jpeg;base64,/9j/2Q==';
const answer = ' {"status":"continue","action":"relay.click(\\"e1\\");","reason":""} ';
const result = (text = answer) => ({ ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }) });
const metadata = providerConfiguration({ apiKey: 'openrouter-secret', geminiApiKey: 'google-secret' });

test('Gemini uses Google REST, header-only credentials, shared context and a strict JSON schema', async () => {
  let calls = 0;
  const decision = await generateScript({ ...request, screenshot: image }, { apiKey: 'must-not-leak', geminiApiKey: 'google-secret', fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    assert.equal(options.headers['x-goog-api-key'], 'google-secret'); assert.equal(options.headers.Authorization, undefined);
    assert.ok(!url.includes('google-secret')); assert.ok(!options.body.includes('secret'));
    const body = JSON.parse(options.body);
    assert.equal(body.systemInstruction.parts[0].text, instruction);
    assert.deepEqual(body.contents[0].parts[1], { inlineData: { mimeType: 'image/jpeg', data: image.slice(23) } });
    const context = JSON.parse(body.contents[0].parts[0].text);
    assert.equal(context.task, request.task); assert.equal(context.pageSnapshot, request.snapshotText); assert.deepEqual(context.availableReferences, ['e1']);
    assert.equal(context.executorCapabilities.confirmationAvailable, false);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.responseJsonSchema.additionalProperties, false);
    return result();
  } });
  assert.equal(calls, 1); assert.equal(decision.rawResponse, answer); assert.equal(decision.action, 'relay.click("e1");');
});
test('Gemini preserves image lifecycle across initial, recovery and tab changes, with text-only continuations', async () => {
  const history = [{ command: 'relay.click("e1");', target: 'Ready', outcome: 'dispatched', url: 'https://example.test/' }];
  const tabs = [{ ref: 't1', title: 'Destination', origin: 'https://example.test', active: true }];
  const cases = [
    { ...request, screenshot: image },
    { ...request, history },
    { ...request, history, screenshot: image, recoveryContext: { code: 'NO_PROGRESS', message: 'Repeated action', action: 'relay.click("e1");' } },
    { ...request, screenshot: image, contextChange: 'switchTab', tabs, activeTabRef: 't1', navigationTargets: [], history: [{ ...history[0], command: 'relay.switchTab("t2");' }] },
  ];
  for (const body of cases) await generateScript(body, { geminiApiKey: 'fixture', fetchImpl: async (_url, options) => {
    const parts = JSON.parse(options.body).contents[0].parts, context = JSON.parse(parts[0].text);
    assert.equal(parts.length, body.screenshot ? 2 : 1);
    assert.deepEqual(context.executionHistory, body.history); assert.deepEqual(context.recoveryContext, body.recoveryContext || null);
    assert.deepEqual(context.contextChange, body.contextChange || null);
    return result('{"status":"done","action":"","reason":"Observed complete"}');
  } });
});
test('Gemini excludes thought text and retains exact final answer text', async () => {
  const response = await generateScript(request, { geminiApiKey: 'fixture', fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'Do not log this thought' }, { text: answer.slice(0, 20) }, { text: answer.slice(20), thoughtSignature: 'opaque' }] } }] }) }) });
  assert.equal(response.rawResponse, answer); assert.ok(!JSON.stringify(response).includes('thought'));
});
test('Gemini rejects blocked, truncated, empty, function-call and malformed output without retries', async () => {
  const cases = [
    { promptFeedback: { blockReason: 'SAFETY' }, candidates: [] },
    { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: answer }] } }] },
    { candidates: [{ finishReason: 'STOP', safetyRatings: [{ blocked: true }], content: { parts: [{ text: answer }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'click' } }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer, functionCall: {} }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer, thought: true }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```json\n{}\n```' }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"status":"continue","action":"alert(1);","reason":""}' }] } }] },
    null, [],
  ];
  for (const data of cases) {
    let calls = 0;
    await assert.rejects(generateScript(request, { geminiApiKey: 'fixture', fetchImpl: async () => { calls++; return { ok: true, json: async () => data }; } }));
    assert.equal(calls, 1);
  }
});
test('Gemini validates current references and tab destinations through the common validator', async () => {
  for (const [action, code] of [['relay.click("e99");', 'UNKNOWN_REFERENCE'], ['relay.switchTab("t99");', 'UNKNOWN_TAB'], ['relay.openTab("https://guessed.test/");', 'TAB_UNAVAILABLE']]) {
    await assert.rejects(generateScript({ ...request, tabs: [{ ref: 't1', title: 'Current', origin: 'https://example.test', active: true }], activeTabRef: 't1', navigationTargets: [] }, { geminiApiKey: 'fixture', fetchImpl: async () => result(JSON.stringify({ status: 'continue', action, reason: '' })) }), error => error.status === 422 && error.code === code);
  }
  for (const status of ['done', 'blocked']) {
    const response = await generateScript(request, { geminiApiKey: 'fixture', fetchImpl: async () => result(JSON.stringify({ status, action: '', reason: 'Observed state' })) });
    assert.equal(response.status, status);
  }
});
test('Provider validation, missing credentials and invalid model names do not invoke either provider', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; throw Error('Must not call'); };
  for (const provider of ['unknown', null, 2]) assert.throws(() => validateRequest({ ...request, provider }), /Unknown provider/);
  await assert.rejects(generateScript(request, { apiKey: 'openrouter-only', fetchImpl }), /GEMINI_API_KEY/);
  await assert.rejects(generateScript({ ...request, provider: 'openrouter' }, { geminiApiKey: 'google-only', fetchImpl }), /OPENROUTER_API_KEY/);
  await assert.rejects(generateScript(request, { geminiApiKey: 'fixture', geminiModel: '../models/other?key=bad', fetchImpl }), /GEMINI_MODEL/);
  assert.equal(calls, 0);
});
test('Backend retains the 12000-character compatibility ceiling for older snapshot clients', () => {
  validateRequest({ ...request, snapshotText: request.snapshotText + ' '.repeat(7000) });
  assert.throws(() => validateRequest({ ...request, snapshotText: request.snapshotText + ' '.repeat(12001) }), /12,000 characters/);
});
test('Gemini HTTP, quota, network and JSON errors are provider-specific and never fall back', async () => {
  for (const [response, message] of [
    [{ ok: false, status: 429 }, /Google Gemini rate limit/],
    [{ ok: false, status: 403 }, /Google Gemini returned HTTP 403/],
    [{ ok: true, json: async () => ({ error: { code: 429, message: 'secret upstream detail' } }) }, /Google Gemini rate limit/],
    [{ ok: true, json: async () => { throw SyntaxError('secret upstream detail'); } }, /Google Gemini returned invalid or incomplete JSON/],
  ]) {
    let calls = 0;
    await assert.rejects(generateScript(request, { apiKey: 'also-configured', geminiApiKey: 'fixture', fetchImpl: async (url) => { calls++; assert.ok(url.includes('googleapis')); return response; } }), message);
    assert.equal(calls, 1);
  }
  await assert.rejects(generateScript(request, { geminiApiKey: 'fixture', fetchImpl: async () => { throw Error('secret'); } }), /Could not connect to Google Gemini/);
});
test('Gemini request/body timeout and user cancellation abort without retry', async () => {
  for (const readingBody of [false, true]) {
    let calls = 0;
    await assert.rejects(generateScript(request, { geminiApiKey: 'fixture', timeoutMs: 5, fetchImpl: async (_url, { signal }) => {
      calls++;
      const pending = () => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true }));
      return readingBody ? { ok: true, json: pending } : pending();
    } }), error => error.status === 504 && /Google Gemini/.test(error.message));
    assert.equal(calls, 1);
  }
  const controller = new AbortController();
  await assert.rejects(generateScript(request, { geminiApiKey: 'fixture', signal: controller.signal, fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true }); controller.abort();
  }) }), error => error.status === 499);
});
test('Configuration API restricts origins/methods, never returns credentials and routes the selected provider', async () => {
  const origin = `chrome-extension://${'a'.repeat(32)}`;
  const server = createRelayServer({ apiKey: 'openrouter-secret', geminiApiKey: 'google-secret', extensionId: 'a'.repeat(32), fetchImpl: async (url, options) => {
    assert.ok(url.includes('googleapis')); assert.equal(options.headers['x-goog-api-key'], 'google-secret'); return result();
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/llm`;
  try {
    for (const supplied of [undefined, 'http://127.0.0.1:3000', 'chrome-extension://' + 'b'.repeat(32)]) {
      const response = await fetch(`${base}/config`, { headers: supplied ? { Origin: supplied } : {} }); assert.equal(response.status, 403);
    }
    const response = await fetch(`${base}/config`, { headers: { Origin: origin } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin); assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = await response.json(); assert.deepEqual(body, metadata); assert.ok(!JSON.stringify(body).includes('secret'));
    assert.equal((await fetch(`${base}/config`, { method: 'PUT', headers: { Origin: origin } })).status, 405);
    assert.equal((await fetch(`${base}/config`, { method: 'POST', headers: { Origin: origin } })).status, 200);
    assert.equal((await fetch(`${base}/config`, { method: 'POST' })).status, 403);
    assert.equal((await fetch(`${base}/config`, { method: 'OPTIONS', headers: { Origin: origin } })).headers.get('Access-Control-Allow-Methods'), 'GET, POST');
    assert.equal((await fetch(`${base}/script`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(request) })).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

async function settings(options = {}, globals = {}) {
  const sandbox = { AbortController, setTimeout: (fn, ms) => setTimeout(fn, ms === 5000 ? 5 : ms), clearTimeout, localStorage: { getItem: () => null, setItem() {} }, fetch: async () => ({ ok: true, json: async () => metadata }) };
  Object.assign(sandbox, globals);
  vm.createContext(sandbox); vm.runInContext(await readFile(new URL('../provider-settings.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.RelayProviders.create(options);
}
test('Provider preference defaults to OpenRouter, persists selection, and locks during tasks/access waits', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  let busy = false;
  const first = await settings({ storage, isBusy: () => busy });
  assert.equal(first.selection().id, 'openrouter'); assert.equal(first.ready, false);
  await first.refresh(); assert.equal(first.ready, true);
  first.select('gemini'); assert.equal(first.selection().id, 'gemini');
  const next = await settings({ storage }); assert.equal(next.selection().id, 'gemini');
  busy = true; assert.throws(() => first.select('openrouter'), /locked/); assert.equal(first.selection().id, 'gemini');
  busy = false; assert.throws(() => first.select('unknown'), /Unknown/);
});
test('Missing keys/backend errors prevent readiness and refreshing Settings restores it without changing provider', async () => {
  let available = false;
  const manager = await settings({ fetchImpl: async () => ({ ok: true, json: async () => providerConfiguration({ geminiApiKey: available ? 'key' : '' }) }) });
  manager.select('gemini'); await manager.refresh(); assert.equal(manager.ready, false); assert.equal(manager.selection().configured, false);
  available = true; await manager.refresh(); assert.equal(manager.ready, true); assert.equal(manager.selection().id, 'gemini');
  const broken = await settings({ fetchImpl: async () => { throw Error('Offline'); } }); await broken.refresh(); assert.equal(broken.ready, false); assert.match(broken.state().error, /port 3000/);
  const preview = await settings({ preview: true, fetchImpl: async () => { throw Error('Must not call'); } }); await preview.refresh(); assert.equal(preview.ready, true);
  const malformed = await settings({ fetchImpl: async () => ({ ok: true, json: async () => ({ providers: [{ apiKey: 'must-not-render' }] }) }) }); await malformed.refresh(); assert.equal(malformed.ready, false); assert.ok(!JSON.stringify(malformed.state()).includes('must-not-render'));
});
test('Hosted settings retries transport failures once and identifies explicit origin denial', async () => {
  const globals = { ClickFlowCloud: { base: 'https://fixture.workers.dev', hasKey: async id => id === 'gemini' },
    chrome: { runtime: { id: 'a'.repeat(32) } } };
  let calls = 0;
  const transient = await settings({ fetchImpl: async () => {
    if (++calls === 1) throw TypeError('Failed to fetch');
    return Response.json(metadata);
  } }, globals);
  transient.select('gemini');
  await transient.refresh();
  assert.equal(calls, 2);
  assert.equal(transient.ready, true);
  calls = 0;
  const offline = await settings({ fetchImpl: async () => { calls++; throw TypeError('Failed to fetch'); } }, globals);
  await offline.refresh();
  assert.equal(calls, 2);
  assert.equal(offline.ready, false);
  assert.match(offline.state().error, /after two attempts/);
  calls = 0;
  const denied = await settings({ fetchImpl: async () => { calls++; return new Response(null, { status: 403 }); } }, globals);
  await denied.refresh();
  assert.equal(calls, 1);
  assert.equal(denied.ready, false);
  assert.match(denied.state().error, /RELAY_EXTENSION_ID.*a{32}/);
});
test('Provider metadata timeout blocks readiness, and stale refreshes cannot overwrite newer status', async () => {
  const timed = await settings({ fetchImpl: async (_url, { method, signal }) => {
    assert.equal(method, 'POST');
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true }));
  } });
  await timed.refresh(); assert.equal(timed.ready, false); assert.match(timed.state().error, /5 seconds/);
  let finish, calls = 0;
  const manager = await settings({ fetchImpl: async () => ++calls === 1 ? new Promise(resolve => { finish = resolve; }) : { ok: true, json: async () => metadata } });
  const old = manager.refresh(); await manager.refresh();
  finish({ ok: false, json: async () => ({ error: 'Stale failure' }) }); await old;
  assert.equal(manager.ready, true); assert.equal(manager.state().error, '');
});

test('A panel opened during execution loads provider metadata while keeping provider changes locked', async () => {
  const storage = { ready: Promise.resolve(), getItem: () => 'gemini', setItem() {} };
  const manager = await settings({ storage, isBusy: () => true });
  await manager.refresh();
  assert.equal(manager.selection().id, 'gemini');
  assert.equal(manager.state().loading, false);
  assert.throws(() => manager.select('openrouter'), /locked/);
});

 test('Unsupported providers are rejected before any provider request', async () => {
   let calls = 0;
   await assert.rejects(generateScript({ provider: 'unsupported', task: 'Click', snapshotId: 'removed', snapshotText: '[e1] button "Go"' }, {
     apiKey: 'fixture', fetchImpl: async () => { calls++; throw Error('Must not call'); },
   }), /Unknown provider/);
   assert.equal(calls, 0);
 });

test('Groq uses its own credential, JSON mode, and the common decision validator', async () => {
  for (const screenshot of [undefined, image]) {
    const decision = await generateScript({ ...request, provider: 'groq', screenshot }, {
      groqApiKey: 'groq-fixture', geminiApiKey: 'gemini-fixture', apiKey: 'router-fixture',
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
        assert.equal(init.headers.Authorization, 'Bearer groq-fixture');
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'qwen/qwen3.8-27b');
        assert.deepEqual(body.response_format, { type: 'json_object' });
        const content = body.messages.at(-1).content;
        if (screenshot) assert.equal(content[1].image_url.url, screenshot);
        else assert.equal(typeof content, 'string');
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: answer } }] });
      }
    });
    assert.equal(decision.action, 'relay.click("e1");');
  }
  const invoke = fetchImpl => generateScript({ ...request, provider: 'groq' }, { groqApiKey: 'fixture', fetchImpl });
  await assert.rejects(invoke(async () => new Response(null, { status: 503 })), { code: 'PROVIDER_TEMPORARY' });
  await assert.rejects(invoke(async () => new Response(null, { status: 429 })), /Groq rate limit/);
  await assert.rejects(invoke(async () => new Response(null, { status: 401 })), /Groq rejected the API key/);
  await assert.rejects(invoke(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] })), /Groq did not return a valid/);
});

test('Settings preserve a Groq preference while an older backend still serves Gemini', async () => {
  let saved = 'groq';
  const storage = { ready: Promise.resolve(), getItem: () => saved, setItem: (_key, value) => { saved = value; } };
  let upgraded = false;
  const manager = await settings({ storage, fetchImpl: async url => {
    assert.match(url, /config\?version=2$/);
    return Response.json(providerConfiguration({ groqApiKey: 'fixture', geminiApiKey: 'fixture', includeGroq: upgraded }));
  } });
  await manager.refresh();
  assert.equal(manager.selection().unavailable, true);
  assert.equal(manager.ready, false);
  manager.select('gemini');
  assert.equal(manager.ready, true);
  manager.select('groq');
  upgraded = true;
  await manager.refresh();
  assert.equal(manager.selection().id, 'groq');
  assert.equal(manager.ready, true);
});
