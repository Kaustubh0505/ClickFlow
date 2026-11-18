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
      assert.equal(new URL(url).hostname, gemini ? 'generativelanguage.googleapis.com' : 'openrouter.ai');
      assert.equal(init.headers[gemini ? 'x-goog-api-key' : 'Authorization'], gemini ? 'sample-key' : 'Bearer sample-key');
      assert.equal(init.body.includes('sample-key'), false);
      return Response.json(gemini ? { candidates: [{finishReason:'STOP', content:{parts:[{text:script}]}}] } :
        { choices: [{finish_reason:'stop',message:{content:script}}] });
    });
    const response = await worker.fetch(request({...task, provider}), env);
    assert.equal((await response.json()).status, 'done');
  });
}
