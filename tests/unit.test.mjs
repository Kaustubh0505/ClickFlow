import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import '../relay-script.js';
import { generateScript } from '../llm.mjs';
import { createRelayServer } from '../server.mjs';
const parse = globalThis.RelayScript.parse;
const request = { task: 'Search for headphones', snapshotId: 'test-snapshot', snapshotText: 'page "Shop"\n[e1] searchbox "Search" empty\n[e2] button "Search"' };
const result = (script, finishReason = 'stop') => ({ ok: true, json: async () => ({ choices: [{ finish_reason: finishReason, message: { content: JSON.stringify({ action: script }) } }] }) });

test('Parser accepts only supported statements and JSON string escapes', () => {
  const commands = parse(' \nrelay.type("e1", "quote \\" and newline \\n"); relay.click("e2");\n');
  assert.equal(commands.length, 2); assert.equal(commands[0].text, 'quote " and newline \n'); assert.equal(commands[1].action, 'click');
  assert.equal(parse('relay.type("e1", "");').length, 1);
});
test('Parser rejects script injection, malformed output, limits and clicks before typing', () => {
  for (const script of ['', '```js\nrelay.click("e1");\n```', 'alert(1);', 'relay.click("e1"); fetch("https://example.com");', 'relay["click"]("e1");', "relay.click('e1');", 'relay.click("e0");', 'relay.click("e1", "x");', 'relay.type("e1");', 'relay.type("e1", "\\q");', 'relay.click("e1");relay.type("e2","x");', 'relay.type("e1","x");'.repeat(11), `relay.type("e1", "${'x'.repeat(2001)}");`, ' '.repeat(4001)]) assert.throws(() => parse(script), undefined, script);
});
test('OpenRouter request has key only in server header and returns matching snapshot script', async () => {
  const script = 'relay.type("e1", "headphones");relay.click("e2");';
  let called = 0;
  const response = await generateScript(request, { apiKey: 'fixture-key', fetchImpl: async (url, options) => {
    called++; assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions'); assert.equal(options.headers.Authorization, 'Bearer fixture-key'); assert.equal(JSON.parse(options.body).model, 'nvidia/nemotron-3.5-lightning:free');
    assert.ok(!options.body.includes('fixture-key')); assert.ok(options.body.includes('Search for headphones'));
    return result(script);
  } });
  assert.deepEqual(response, { snapshotId: request.snapshotId, action: script, rawResponse: JSON.stringify({ action: script }) }); assert.equal(called, 1);
});
test('OpenRouter missing credentials, blocked/truncated/invalid output and HTTP failures do not execute or retry', async () => {
  await assert.rejects(generateScript(request), /OPENROUTER_API_KEY/);
  for (const response of [result('relay.click("e1");', 'length'), result('alert(1);'), { ok: true, json: async () => ({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }) }, { ok: false, status: 429 }]) {
    let calls = 0;
    await assert.rejects(generateScript(request, { apiKey: 'fixture', fetchImpl: async () => { calls++; return response; } })); assert.equal(calls, 1);
  }
});
test('OpenRouter aborts timed out requests without retrying', async () => {
  let calls = 0;
  await assert.rejects(generateScript(request, { apiKey: 'fixture', timeoutMs: 5, fetchImpl: async (_url, { signal }) => {
    calls++; return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } }), /timed out/);
  assert.equal(calls, 1);
});
test('OpenRouter distinguishes body timeouts, malformed JSON, and interrupted responses', async () => {
  await assert.rejects(generateScript(request, { apiKey: 'fixture', timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => ({ ok: true, json: () => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }) }),
  }), (error) => error.status === 504 && /complete response/.test(error.message));
  for (const [failure, expected] of [[new SyntaxError('Unexpected end of JSON input'), /invalid or incomplete JSON/], [new TypeError('terminated'), /connection.*interrupted/]]) {
    await assert.rejects(generateScript(request, { apiKey: 'fixture', fetchImpl: async () => ({ ok: true, json: async () => { throw failure; } }) }), expected);
  }
  for (const data of [null, [], { error: { code: 429 } }]) {
    await assert.rejects(generateScript(request, { apiKey: 'fixture', fetchImpl: async () => ({ ok: true, json: async () => data }) }), /invalid response object|rate limit/);
  }
});
test('Local API enforces extension origin, methods, body validation and response shape', async (t) => {
  const extensionId = 'a'.repeat(32); const origin = `chrome-extension://${extensionId}`;
  const server = createRelayServer({ extensionId, apiKey: 'fixture', fetchImpl: async () => result('relay.click("e2");') });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/llm/script`;
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'http://example.com' } })).status, 403);
  assert.equal((await fetch(url, { headers: { Origin: origin } })).status, 405);
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'OPTIONS', headers })).status, 204);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, task: '' }) })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: 'x'.repeat(100001) })).status, 413);
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(request) });
  assert.equal(response.status, 200); assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), { snapshotId: request.snapshotId, action: 'relay.click("e2");', rawResponse: JSON.stringify({ action: 'relay.click("e2");' }) });
});

test('Extension orchestration pins document IDs and reports dispatched commands', async () => {
  const { run, progress, injections } = await bridge();
  await run('search', (state) => progress.push(state));
  assert.equal(progress.at(-1).status, 'Commands dispatched'); assert.equal(progress.at(-1).completed.length, 2);
  assert.ok(injections.filter((item) => item.args).every((item) => item.target.documentIds[0] === 'document-1'));
});
test('Extension stops on tab switches, replaced documents and invalid batches', async () => {
  for (const scenario of ['switch', 'navigate', 'invalid']) {
    const { run, progress, executed } = await bridge(scenario);
    await run('search', (state) => progress.push(state));
    assert.equal(progress.at(-1).status, 'Stopped', scenario); assert.equal(executed.length, 0, scenario);
  }
});
test('Extension reports partial dispatch when a final click loses its document', async () => {
  const { run, progress } = await bridge('click-navigation');
  await run('search', (state) => progress.push(state));
  const last = progress.at(-1); assert.equal(last.status, 'Stopped'); assert.equal(last.completed.length, 1); assert.match(last.detail, /outcome is unconfirmed/);
});
async function bridge(scenario) {
  const progress = [], injections = [], executed = [];
  let tab = { id: 7, url: 'https://example.com', title: 'Fixture' };
  const event = () => ({ addListener() {}, removeListener() {} });
  const sandbox = { AbortController, setTimeout, clearTimeout, console, location: { protocol: 'chrome-extension:' }, chrome: {
    runtime: { id: 'a'.repeat(32) }, tabs: { query: async () => [tab], onActivated: event(), onRemoved: event(), onUpdated: event() },
    scripting: { executeScript: async (injection) => {
      injections.push(injection);
      if (injection.files) return [];
      if (!injection.args) return [{ documentId: 'document-1', result: { snapshotId: 'snapshot-1', snapshotText: request.snapshotText } }];
      const [operation, parameters] = injection.args;
      if (scenario === 'navigate') throw new Error('No document with id document-1');
      if (operation === 'execute') {
        if (scenario === 'click-navigation' && parameters[1] === 1) throw new Error('Document closed');
        executed.push(parameters[1]);
        return [{ result: { ok: true, value: { index: parameters[1], dispatched: true } } }];
      }
      return [{ result: { ok: true, value: { count: 2 } } }];
    } },
  }, fetch: async () => {
    if (scenario === 'switch') tab = { ...tab, id: 8 };
    return { ok: true, json: async () => ({ snapshotId: 'snapshot-1', action: scenario === 'invalid' ? 'alert(1);' : 'relay.type("e1", "headphones");relay.click("e2");' }) };
  } };
  vm.createContext(sandbox);
  vm.runInContext(await readFile(new URL('../relay-script.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(await readFile(new URL('../extension-client.js', import.meta.url), 'utf8'), sandbox);
  return { run: sandbox.RelayExtension.run, progress, injections, executed };
}

test('Expanded commands accept ten statements, reject unsupported actions and invalid arguments', () => {
  assert.equal(parse('relay.fill("e1", "headphones");relay.press("ENTER");')[0].action, 'fill');
  assert.equal(parse('relay.clear("e1");relay.focus("e1");relay.selectText("e1");relay.check("e2");relay.uncheck("e3");relay.selectOption("e4", "Blue");relay.hover("e5");relay.waitFor("e5");relay.type("e1", "x");relay.click("e6");').length, 10);
  assert.equal(parse('relay.scroll("down", 500);')[0].distance, 500);
  for (const script of ['relay.uploadFile("e1", "file1");', 'relay.press("CTRL+V");', 'relay.scroll("down", 99);', 'relay.fill("e1", 123);', 'relay.doubleClick("e1");relay.type("e2", "x");']) assert.throws(() => parse(script));
});

test('LLM action envelope accepts escaped commands and empty actions, rejecting ambiguous or executable payloads', () => {
  const code = 'relay.fill("e1", "headphones");\nrelay.press("ENTER");';
  assert.equal(RelayScript.parseResponse(JSON.stringify({ action: code })).commands.length, 2);
  assert.equal(RelayScript.parseResponse('{"action":""}').commands.length, 0);
  for (const value of ['relay.click("e1");', '```json\n{"action":""}\n```', { action: 'alert(1);' }, { action: [] }, { action: '', extra: true }, null]) assert.throws(() => RelayScript.parseResponse(value));
});
