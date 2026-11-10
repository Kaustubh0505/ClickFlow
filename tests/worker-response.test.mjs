import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createRelayServer } from '../server.mjs';

test('Worker receives headers before inference finishes and reads one complete decision', async context => {
  const extensionId = 'a'.repeat(32);
  let release, calls = 0;
  const inference = new Promise(resolve => { release = resolve; });
  const server = createRelayServer({ extensionId, apiKey: 'synthetic', fetchImpl: async () => {
    calls++;
    await inference;
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: {
      content: JSON.stringify({ status: 'done', action: '', reason: 'Fixture complete.' }),
    } }] }) };
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => { release(); server.closeAllConnections(); server.close(); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/llm/script`, {
    method: 'POST',
    headers: { Origin: `chrome-extension://${extensionId}`, 'Content-Type': 'application/json', Accept: 'application/vnd.clickflow.worker+json' },
    body: JSON.stringify({ task: 'Check the fixture', snapshotId: 'sample', snapshotText: '[e1] button "Check"' }),
  });
  let finished = false;
  const decision = response.json().then(body => { finished = true; return body; });
  await delay(process.env.CLICKFLOW_SLOW_TEST === '1' ? 31000 : 20);
  assert.equal(finished, false);
  release();
  assert.equal((await decision).status, 'done');
  assert.equal(calls, 1);
});
