import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import '../relay-script.js';
import { generateScript, instruction, buildInstruction, validateRequest } from '../llm.mjs';
import { createRelayServer } from '../server.mjs';
const parse = globalThis.RelayScript.parse;
const request = { task: 'Search for headphones', snapshotId: 'test-snapshot', snapshotText: 'page "Shop"\n[e1] searchbox "Search" empty\n[e2] button "Search"' };
const result = (script, finishReason = 'stop') => ({ ok: true, json: async () => ({ choices: [{ finish_reason: finishReason, message: { content: JSON.stringify({ status: 'continue', action: script, reason: '' }) } }] }) });

test('Parser accepts only supported statements and JSON string escapes', () => {
  const commands = parse(' \nrelay.type("e1", "quote \\" and newline \\n"); relay.click("e2");\n');
  assert.equal(commands.length, 2); assert.equal(commands[0].text, 'quote " and newline \n'); assert.equal(commands[1].action, 'click');
  assert.equal(parse('relay.type("e1", "");').length, 1);
});
test('Parser rejects script injection, malformed output, limits and clicks before typing', () => {
  for (const script of ['', '```js\nrelay.click("e1");\n```', 'alert(1);', 'relay.click("e1"); fetch("https://example.com");', 'relay["click"]("e1");', "relay.click('e1');", 'relay.click("e0");', 'relay.click("e1", "x");', 'relay.type("e1");', 'relay.type("e1", "\\q");', 'relay.click("e1");relay.type("e2","x");', 'relay.type("e1","x");'.repeat(11), `relay.type("e1", "${'x'.repeat(2001)}");`, ' '.repeat(4001)]) assert.throws(() => parse(script), undefined, script);
});
test('OpenRouter request has key only in server header and returns matching snapshot script', async () => {
  const script = 'relay.type("e1", "headphones");';
  let called = 0;
  const response = await generateScript(request, { apiKey: 'fixture-key', fetchImpl: async (url, options) => {
    called++; assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions'); assert.equal(options.headers.Authorization, 'Bearer fixture-key'); assert.equal(JSON.parse(options.body).model, 'nvidia/nemotron-3.5-super-vl:free');
    assert.ok(!options.body.includes('fixture-key')); assert.ok(options.body.includes('Search for headphones'));
    return result(script);
  } });
  assert.deepEqual(response, { snapshotId: request.snapshotId, status: 'continue', reason: '', action: script, rawResponse: JSON.stringify({ status: 'continue', action: script, reason: '' }) }); assert.equal(called, 1);
});
test('OpenRouter missing credentials, blocked/truncated/invalid output and HTTP failures do not execute or retry', async () => {
  await assert.rejects(generateScript(request), /OPENROUTER_API_KEY/);
  for (const response of [result('relay.click("e1");', 'length'), result('alert(1);'), { ok: true, json: async () => ({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }) }, { ok: false, status: 429 }]) {
    let calls = 0;
    await assert.rejects(generateScript(request, { apiKey: 'fixture', fetchImpl: async () => { calls++; return response; } })); assert.equal(calls, 1);
  }
});
test('An incomplete step identifies the finish reason even when earlier actions were dispatched', async () => {
  const history = [{ command: 'relay.click("e2");', target: 'Search', outcome: 'dispatched', url: 'https://example.test/' }];
  for (const [finish_reason, expected] of [['length', /output limit.*length/], ['content_filter', /filtered.*content_filter/], ['unexpected', /incomplete.*unexpected/], [null, /incomplete.*missing/]]) {
    await assert.rejects(generateScript({ ...request, history }, { apiKey: 'fixture', fetchImpl: async () => ({
      ok: true, json: async () => ({ choices: [{ finish_reason }] })
    }) }), error => expected.test(error.message) && error.message.includes('No action ran at this step'));
  }
});
test('OpenRouter aborts timed out requests without retrying', async () => {
  let calls = 0;
  await assert.rejects(generateScript(request, { apiKey: 'fixture', timeoutMs: 5, fetchImpl: async (_url, { signal }) => {
    calls++; return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } }), /timed out/);
  assert.equal(calls, 1);
});
test('User cancellation aborts the provider request without retry', async () => {
  const controller = new AbortController();
  await assert.rejects(generateScript(request, { apiKey: 'fixture', signal: controller.signal, fetchImpl: async (_url, { signal }) => {
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      controller.abort();
    });
  } }), /request cancelled/);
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
  const server = createRelayServer({ extensionId, apiKey: 'fixture', fetchImpl: async (_url, init) => {
    const context = JSON.parse(JSON.parse(init.body).messages[1].content);
    return result(context.task === 'Request invalid command' ? 'relay.click(e2)' : 'relay.click("e2");');
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/llm/script`;
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'http://example.com' } })).status, 403);
  assert.equal((await fetch(url, { headers: { Origin: origin } })).status, 405);
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'OPTIONS', headers })).status, 204);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, task: '' }) })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: 'x'.repeat(2097153) })).status, 413);
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(request) });
  assert.equal(response.status, 200); assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), { snapshotId: request.snapshotId, status: 'continue', reason: '', action: 'relay.click("e2");', rawResponse: JSON.stringify({ status: 'continue', action: 'relay.click("e2");', reason: '' }) });
  const invalid = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, task: 'Request invalid command' }) });
  assert.equal(invalid.status, 502);
  assert.equal((await invalid.json()).code, 'INVALID_DECISION');
  const unknown = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, snapshotText: 'page "Shop"\n[e1] button "Only control"' }) });
  assert.equal(unknown.status, 422); assert.equal((await unknown.json()).code, 'UNKNOWN_REFERENCE');
  const empty = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...request, snapshotText: 'page "Empty"' }) });
  assert.equal(empty.status, 422); assert.equal((await empty.json()).code, 'NO_CONTROLS');
});

test('Extension orchestration pins document IDs and reports dispatched commands', async () => {
  const { run, progress, injections, requests } = await bridge();
  await run('search', (state) => progress.push(state));
  assert.equal(progress.at(-1).status, 'Model reports complete'); assert.equal(progress.at(-1).completed.length, 2);
  assert.ok(injections.filter((item) => item.target.documentIds).every((item) => item.target.documentIds[0] === 'document-1'));
  assert.equal(requests.length, 3);
  assert.ok(requests[0].screenshot?.startsWith('data:image/jpeg;base64,'));
  assert.ok(requests.slice(1).every((entry) => !Object.hasOwn(entry, 'screenshot')));
  assert.equal(requests[1].history[0].command, 'relay.type("e1", "headphones");');
  assert.match(requests[1].snapshotText, /\[e3\] button "Search"/);
  assert.equal(requests[2].history[1].command, 'relay.click("e3");');
  assert.ok(requests.every((entry) => entry.task === 'search'));
});
test('Manual retry observes fresh context, preserves history and consumes the retry once', async () => {
  const ctx = await bridge('temporary');
  let pause;
  const paused = new Promise(resolve => { pause = resolve; });
  const running = ctx.run('search', state => { ctx.progress.push(state); if (state.retryId) pause(state.retryId); });
  const retryId = await paused;
  assert.equal(ctx.requests.length, 2);
  assert.equal(ctx.executed.length, 1);
  assert.equal(ctx.retry('expired'), false);
  assert.equal(ctx.retry(retryId), true);
  assert.equal(ctx.retry(retryId), false);
  await running;
  assert.notEqual(ctx.requests[1].snapshotId, ctx.requests[2].snapshotId);
  assert.deepEqual(ctx.requests[1].history, ctx.requests[2].history);
  assert.equal(ctx.executed.length, 2);
  assert.equal(ctx.progress.at(-1).status, 'Model reports complete');
});
test('Loop stops on blocked output, repeats, run limit, cancellation and provider failure', async () => {
  for (const [scenario, count, message] of [['blocked', 0, /Unavailable/], ['repeat', 2, /Repeated action/], ['limit', 20, /limit of 20/], ['cancel', 0, /Stopped by user/], ['provider-error', 0, /Provider unavailable/], ['multiple', 0, /No action ran at this step/], ['access', 0, /toolbar icon/], ['stale', 0, /changed/], ['loading-timeout', 0, /15 seconds/], ['request-timeout', 0, /timed out/]]) {
    const { run, progress, executed, requests } = await bridge(scenario);
    await run('search', (state) => progress.push(state));
    assert.equal(executed.length, count, scenario);
    assert.match(progress.at(-1).detail, message, scenario);
    assert.equal(progress.at(-1).running, false);
    if (scenario === 'limit') assert.equal(requests.length, 21);
  }
});
test('Step envelope requires one action or an explicit terminal status', () => {
  for (const value of [{ status: 'done', action: '', reason: 'Observed results' }, { status: 'blocked', action: '', reason: 'No target' }, { status: 'continue', action: 'relay.click("e1");', reason: '' }]) assert.equal(RelayScript.parseDecision(JSON.stringify(value)).status, value.status);
  for (const value of [{ status: 'continue', action: '', reason: '' }, { status: 'done', action: 'relay.click("e1");', reason: '' }, { status: 'blocked', action: '', reason: '' }, { status: 'continue', action: 'relay.type("e1","x");relay.click("e2");', reason: '' }, { action: '' }]) assert.throws(() => RelayScript.parseDecision(value));
});
test('Unknown references and empty snapshots are rejected by the backend', async () => {
  assert.deepEqual(RelayScript.references('page "Shop"\n[e1] button "A [e99]"\nheading "[e98]"'), ['e1']);
  await assert.rejects(generateScript(request, { apiKey: 'fixture', fetchImpl: async () => result('relay.click("e99");') }), (error) => error.code === 'UNKNOWN_REFERENCE' && error.status === 422);
  let calls = 0;
  await assert.rejects(generateScript({ ...request, snapshotText: 'page "Empty"' }, { apiKey: 'fixture', fetchImpl: async () => { calls++; } }), (error) => error.code === 'NO_CONTROLS');
  assert.equal(calls, 0);
});
test('Recovery chooses DOM or visual context without fabricating completed history', async () => {
  for (const scenario of ['unknown-once', 'backend-unknown', 'detached', 'execute-stale', 'model-navigation', 'unsupported-once']) {
    const { run, requests, progress, executed } = await bridge(scenario);
    await run('search', (state) => progress.push(state));
    assert.equal(progress.at(-1).status, 'Model reports complete', scenario);
    assert.equal(executed.length, 2, scenario);
    assert.equal(requests[1].history.length, 0, scenario);
    assert.ok(requests[1].recoveryContext, scenario);
    assert.equal(requests[1].recoveryContext.inputMode, scenario === 'execute-stale' ? 'visual' : 'dom', scenario);
    assert.equal(Boolean(requests[1].screenshot), scenario === 'execute-stale', scenario);
    assert.equal(requests[1].recoveryContext.dispatchState, 'not_dispatched');
    assert.ok(requests.slice(2).every((entry) => !entry.screenshot), scenario);
    assert.notEqual(requests[0].snapshotId, requests[1].snapshotId);
  }
});
test('Post-edit verification runs locally and never replans a dispatched edit that failed verification', async () => {
  const failed = await bridge('verification-failed');
  await failed.run('search', (state) => failed.progress.push(state));
  assert.equal(failed.requests.length, 1); assert.equal(failed.executed.length, 1);
  assert.equal(failed.progress.at(-1).completed[0].outcome, 'unconfirmed');
  assert.equal(failed.progress.at(-1).completed[0].editVerified, false);
  assert.match(failed.progress.at(-1).detail, /Text change could not be verified/);
  assert.equal(failed.progress.at(-1).recoveryAttempts.length, 0);
  const success = await bridge();
  await success.run('search', (state) => success.progress.push(state));
  assert.equal(success.requests.length, 3);
  assert.equal(success.progress.at(-1).completed[0].editVerified, true);
  assert.ok(success.injections.some((entry) => entry.args?.[0] === 'verifyEdit'));
  const unsupported = await bridge('unsupported-always');
  await unsupported.run('search', (state) => unsupported.progress.push(state));
  assert.equal(unsupported.requests.length, 6); assert.equal(unsupported.executed.length, 0);
  assert.match(unsupported.progress.at(-1).detail, /Recovery limit/);
});
test('Fresh dialog and occlusion observations upgrade a first DOM recovery before generation', async () => {
  for (const scenario of ['dialog-upgrade', 'occlusion-upgrade']) {
    const h = await bridge(scenario); await h.run('search', state => h.progress.push(state));
    assert.equal(h.progress.at(-1).status, 'Model reports complete');
    assert.equal(h.requests[1].recoveryContext.code, 'UNKNOWN_REFERENCE'); assert.equal(h.requests[1].recoveryContext.inputMode, 'visual');
    assert.ok(h.requests[1].screenshot); assert.ok(h.requests[1].observation.events.includes(scenario === 'dialog-upgrade' ? 'dialogs_changed' : 'occlusion_increased'));
    assert.equal(h.requests[1].history.length, 0);
  }
});
test('Every new controller request passes backend validation and carries only derived current observations', async () => {
  const h = await bridge('validate-new-wire'); await h.run('search', state => h.progress.push(state));
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.requests[0].observation.lastAction, 'none'); assert.equal(h.requests[1].observation.lastAction, 'edit_verified');
  assert.equal(h.requests[2].observation.lastAction, 'dispatched');
  assert.ok(h.requests.every(sent => !JSON.stringify(sent.observation).includes('document-1')));
});
test('A first DOM recovery succeeds without attempting a recovery image capture', async () => {
  const h = await bridge('dom-recovery-no-image'); await h.run('search', state => h.progress.push(state));
  assert.equal(h.progress.at(-1).status, 'Model reports complete'); assert.equal(h.screenshots, 1);
  assert.equal(h.requests[1].recoveryContext.inputMode, 'dom'); assert.equal(h.requests[1].screenshot, undefined);
});
test('Navigation before the first request discards the old capture and preserves the initial-image requirement', async () => {
  const h = await bridge('pre-request-navigation'); await h.run('search', state => h.progress.push(state));
  assert.equal(h.progress.at(-1).status, 'Model reports complete'); assert.equal(h.requests.length, 3);
  assert.equal(h.requests[0].recoveryContext.inputMode, 'visual'); assert.equal(h.requests[0].recoveryContext.code, 'DOCUMENT_CHANGED');
  assert.deepEqual(h.requests[0].observation.events, ['initial_observation']); assert.ok(h.requests[0].screenshot); assert.equal(h.screenshots, 2);
});
test('Recovery benchmark preserves decisions and reduces images for reference and mixed failures', async () => {
  const cases = [];
  for (const scenario of ['unknown-once', 'mixed', 'blocked-once']) {
    const start = performance.now(), h = await bridge(scenario, { imageBytes: 262144 });
    await h.run('search', state => h.progress.push(state));
    assert.equal(h.progress.at(-1).status, 'Model reports complete'); assert.equal(h.executed.length, 2);
    const metrics = h.requests.map(globalThis.RelayRecovery.metrics);
    let legacyBytes = 0;
    for (const sent of h.requests) {
      const legacy = { ...sent }; delete legacy.observation;
      if (sent.recoveryContext) {
        const { code, message, action } = sent.recoveryContext;
        legacy.recoveryContext = { code, message, action }; legacy.screenshot = h.requests[0].screenshot;
      }
      validateRequest(legacy); legacyBytes += globalThis.RelayRecovery.metrics(legacy).requestBytes;
    }
    const recoveryCalls = h.requests.filter(sent => sent.recoveryContext);
    const legacyImages = 1 + recoveryCalls.length;
    assert.equal(h.screenshots, legacyImages - (scenario === 'blocked-once' ? 0 : 1));
    cases.push({ scenario, modelCalls: h.requests.length, dispatchedCommands: h.executed.length, recoveries: recoveryCalls.length, recoveryModes: recoveryCalls.map(sent => sent.recoveryContext.inputMode), screenshotCount: h.screenshots, legacyScreenshotCount: legacyImages, requestBytes: metrics.reduce((sum, value) => sum + value.requestBytes, 0), reconstructedLegacyRequestBytes: legacyBytes, fixtureLoopMilliseconds: Number((performance.now() - start).toFixed(2)) });
  }
  if (process.env.CLICKFLOW_WRITE_RECOVERY_BENCHMARK === '1') {
    let previousPromptCharacters = null; try { previousPromptCharacters = Number((await readFile('/tmp/clickflow-prompt-before.txt', 'utf8')).trim()); } catch {}
    await writeFile(new URL('../qa/adaptive-recovery-benchmark.json', import.meta.url), JSON.stringify({ baseline: 'Reconstructed legacy all-visual recovery wire policy for the same current DOM and scripted responses; not a live model accuracy or latency comparison.', fixtureImageBytes: 262144, previousPromptCharacters, promptCharacters: instruction.length, promptWithTabsCharacters: buildInstruction({ tabActions: true }).length, cases }, null, 2));
  }
});
test('Recovery limits and consumed commands never replay actions', async () => {
  const repeating = await bridge('unknown-always');
  await repeating.run('search', (state) => repeating.progress.push(state));
  assert.equal(repeating.requests.length, 6); assert.equal(repeating.executed.length, 0);
  assert.match(repeating.progress.at(-1).detail, /Recovery limit/);
  const consumed = await bridge('execute-consumed');
  await consumed.run('search', (state) => consumed.progress.push(state));
  assert.equal(consumed.requests.length, 1); assert.equal(consumed.progress.at(-1).completed[0].outcome, 'unconfirmed');
  const capped = await bridge('limit-with-recovery');
  await capped.run('search', (state) => capped.progress.push(state));
  assert.equal(capped.requests.length, 26); assert.equal(capped.executed.length, 20);
  assert.equal(capped.screenshots, 5);
});
test('Visual recovery shares its budget across blocked, stale and no-progress failures', async () => {
  for (const scenario of ['blocked-once', 'mixed', 'repeat-once']) {
    const context = await bridge(scenario);
    await context.run('search', (state) => context.progress.push(state));
    assert.equal(context.progress.at(-1).status, 'Model reports complete', scenario);
    assert.ok(context.requests.every((entry) => entry.task === 'search'));
    assert.equal(context.screenshots, 2);
    const recoveryRequests = context.requests.filter((entry) => entry.recoveryContext);
    assert.ok(recoveryRequests.every((entry) => Boolean(entry.screenshot) === (entry.recoveryContext.inputMode === 'visual') && entry.snapshotId !== context.requests[0].snapshotId));
    assert.equal(context.progress.at(-1).recoveryAttempts.length, recoveryRequests.length);
    if (scenario === 'mixed') assert.deepEqual(recoveryRequests.map((entry) => entry.recoveryContext.code), ['UNKNOWN_REFERENCE', 'MODEL_BLOCKED']);
    if (scenario === 'repeat-once') {
      assert.equal(recoveryRequests[0].recoveryContext.code, 'NO_PROGRESS');
      assert.equal(recoveryRequests[0].history.length, 2);
      assert.equal(context.executed.length, 3);
    }
  }
  const blocked = await bridge('blocked');
  await blocked.run('search', (state) => blocked.progress.push(state));
  assert.equal(blocked.requests.length, 6); assert.equal(blocked.screenshots, 6); assert.equal(blocked.executed.length, 0);
  assert.equal(blocked.progress.at(-1).status, 'Blocked'); assert.match(blocked.progress.at(-1).detail, /Recovery limit/);
});
test('Visual recovery stops if capture changes, access fails, provider fails or user cancels', async () => {
  for (const scenario of ['recovery-capture-failure', 'recovery-access', 'recovery-scroll', 'recovery-document', 'recovery-tab', 'recovery-cancel', 'recovery-provider-error']) {
    const context = await bridge(scenario);
    await context.run('search', (state) => context.progress.push(state));
    assert.equal(context.executed.length, 0, scenario);
    assert.equal(context.requests.length, scenario === 'recovery-provider-error' ? 2 : 1, scenario);
    assert.equal(context.progress.at(-1).status, 'Stopped', scenario);
  }
});
test('Backend accepts visual recovery with history, requires an image and rejects invalid recovery codes', async () => {
  const recoveryContext = { code: 'MODEL_BLOCKED', message: 'Could not locate the result', action: '' };
  const history = [{ command: 'relay.click("e2");', target: 'Search', outcome: 'unconfirmed', url: 'https://example.com' }];
  const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
  await generateScript({ ...request, history, recoveryContext, screenshot }, { apiKey: 'fixture', fetchImpl: async (_url, options) => {
    const content = JSON.parse(options.body).messages[1].content;
    const payload = JSON.parse(content[0].text);
    assert.deepEqual(payload.executionHistory, history); assert.deepEqual(payload.recoveryContext, recoveryContext);
    assert.equal(content[1].image_url.url, screenshot);
    return result('relay.click("e1");');
  } });
  assert.throws(() => validateRequest({ ...request, recoveryContext }), /fresh screenshot/);
  validateRequest({ ...request, screenshot, recoveryContext: { ...recoveryContext, code: 'UNSUPPORTED_ACTION' } });
  for (const code of ['NETWORK_ERROR', 'USER_CANCELLED', 'NOT_A_CODE']) assert.throws(() => validateRequest({ ...request, screenshot, recoveryContext: { ...recoveryContext, code } }), /Invalid recovery/);
  assert.throws(() => validateRequest({ ...request, screenshot, recoveryContext: { ...recoveryContext, extra: true } }), /Invalid recovery/);
  assert.throws(() => validateRequest({ ...request, screenshot, recoveryContext: { ...recoveryContext, message: '' } }), /Invalid recovery/);
});
test('Empty control readiness waits without calling the model, supports cancellation and late controls', async () => {
  for (const scenario of ['empty', 'empty-cancel', 'delayed']) {
    const context = await bridge(scenario);
    await context.run('search', (state) => context.progress.push(state));
    if (scenario === 'delayed') { assert.equal(context.requests.length, 3); assert.equal(context.progress.at(-1).status, 'Model reports complete'); }
    else { assert.equal(context.requests.length, 0); assert.match(context.progress.at(-1).detail, /No usable controls detected|Stopped by user/); }
  }
});
test('Screenshot capture changes and capture failures stop before any model request', async () => {
  for (const scenario of ['capture-failure', 'capture-tab', 'capture-document', 'capture-scroll', 'capture-viewport', 'capture-url']) {
    const { run, progress, requests, executed } = await bridge(scenario);
    await run('search', (state) => progress.push(state));
    assert.equal(requests.length, 0, scenario); assert.equal(executed.length, 0, scenario);
    assert.match(progress.at(-1).detail, /Screenshot capture failed|Target tab changed/);
  }
});
test('Backend sends initial image as a multipart message and validates image boundaries', async () => {
  const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
  await generateScript({ ...request, screenshot }, { apiKey: 'fixture', fetchImpl: async (_url, options) => {
    const messages = JSON.parse(options.body).messages;
    assert.equal(typeof messages[0].content, 'string');
    assert.equal(messages[1].content[0].type, 'text');
    assert.equal(JSON.parse(messages[1].content[0].text).pageSnapshot, request.snapshotText);
    assert.deepEqual(messages[1].content[1], { type: 'image_url', image_url: { url: screenshot } });
    return result('relay.click("e2");');
  } });
  for (const image of ['', null, 'https://example.com/image.jpg', 'data:image/png;base64,/9j/2Q==', 'data:image/jpeg;base64,xxxx', screenshot + '=', 'data:image/jpeg;base64,' + 'A'.repeat(1400000)]) assert.throws(() => validateRequest({ ...request, screenshot: image }), /Screenshot/);
  const bytes = Buffer.alloc(1048576); bytes[0] = 255; bytes[1] = 216; bytes[bytes.length - 2] = 255; bytes[bytes.length - 1] = 217;
  validateRequest({ ...request, screenshot: 'data:image/jpeg;base64,' + bytes.toString('base64') });
  assert.throws(() => validateRequest({ ...request, screenshot: 'data:image/jpeg;base64,' + Buffer.concat([bytes.subarray(0, -2), Buffer.from([0, 255, 217])]).toString('base64') }), /Screenshot/);
  assert.throws(() => validateRequest({ ...request, screenshot, history: [{ command: 'relay.click("e1");', target: 'Search', outcome: 'dispatched', url: 'https://example.com' }] }), /initial request/);
});
test('Screenshot resize keeps aspect ratio, JPEG quality and image size limit', async () => {
  const canvas = { getContext: () => ({ drawImage() {} }), toDataURL: (type, quality) => { assert.equal(type, 'image/jpeg'); assert.equal(quality, 0.7); return 'data:image/jpeg;base64,/9j/2Q=='; } };
  const sandbox = { Image: class { naturalWidth = 2560; naturalHeight = 1440; async decode() {} }, document: { createElement: () => canvas } };
  vm.createContext(sandbox); vm.runInContext(await readFile(new URL('../screenshot.js', import.meta.url), 'utf8'), sandbox);
  await sandbox.RelayScreenshot.resize('fixture'); assert.equal(canvas.width, 1280); assert.equal(canvas.height, 720);
  canvas.toDataURL = () => 'data:image/jpeg;base64,' + 'A'.repeat(1398104);
  await assert.rejects(sandbox.RelayScreenshot.resize('fixture'), /1 MiB/);
});
test('Backend forwards only current DOM and validated action history', async () => {
  const history = [{ command: 'relay.type("e1","headphones");', target: 'searchbox Search', outcome: 'dispatched', url: 'https://example.com' }];
  await generateScript({ ...request, history }, { apiKey: 'fixture', fetchImpl: async (_url, options) => {
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.deepEqual(payload.availableReferences, ['e1', 'e2']);
    assert.deepEqual(payload.executionHistory, history); assert.equal(payload.pageSnapshot, request.snapshotText);
    assert.equal(payload.executorCapabilities.maxCommands, 1);
    return result('relay.click("e2");');
  } });
  await assert.rejects(generateScript({ ...request, history: [{}] }, { apiKey: 'fixture' }), /Invalid execution history/);
});
test('Extension stops on tab switches, replaced documents and invalid batches', async () => {
  for (const scenario of ['switch', 'navigate', 'invalid']) {
    const { run, progress, executed } = await bridge(scenario);
    await run('search', (state) => progress.push(state));
    assert.equal(progress.at(-1).status, 'Stopped', scenario); assert.equal(executed.length, 0, scenario);
  }
});
test('Extension continues with unconfirmed history when a click loses its document', async () => {
  const { run, progress } = await bridge('click-navigation');
  await run('search', (state) => progress.push(state));
  const last = progress.at(-1); assert.equal(last.status, 'Model reports complete'); assert.equal(last.completed.length, 2); assert.equal(last.completed[1].outcome, 'unconfirmed');
});
async function bridge(scenario, { imageBytes = 5, messageOnly = false } = {}) {
  const progress = [], injections = [], executed = [], requests = [];
  let captures = 0, screenshots = 0, documentId = 'document-1', api;
  let tab = { id: 7, url: 'https://example.com', title: 'Fixture' };
  if (scenario === 'loading-timeout') tab.status = 'loading';
  const event = () => ({ addListener() {}, removeListener() {} });
  const view = { url: tab.url, width: 1000, height: 800, x: 0, y: 0 };
  const sandbox = { crypto, URL, AbortController, setTimeout, clearTimeout, console, location: { protocol: 'chrome-extension:' }, RelayScreenshot: { resize: async (source) => source }, chrome: {
    runtime: { id: 'a'.repeat(32) }, tabs: { query: async () => [tab], captureVisibleTab: async () => {
      screenshots++;
      if (scenario === 'dom-recovery-no-image' && screenshots > 1) throw new Error('Recovery screenshot must not be captured');
      if (scenario?.startsWith('recovery-') && screenshots === 2) {
        if (scenario === 'recovery-capture-failure') throw new Error('Recovery image unavailable');
        if (scenario === 'recovery-access') throw new Error('Page access unavailable');
        if (scenario === 'recovery-scroll') view.y += 50;
        if (scenario === 'recovery-document') documentId = 'new-document';
        if (scenario === 'recovery-tab') tab = { ...tab, id: 8 };
        if (scenario === 'recovery-cancel') api.stop();
      }
      if (scenario === 'capture-failure') throw new Error('Capture unavailable');
      if (scenario === 'capture-tab') tab = { ...tab, id: 8 };
      if (scenario === 'capture-document') documentId = 'document-2';
      if (scenario === 'capture-scroll') view.y = 20;
      if (scenario === 'capture-viewport') view.width = 800;
      if (scenario === 'capture-url') view.url = 'https://example.com/changed';
      const bytes = Buffer.alloc(Math.max(5, imageBytes)); bytes[0] = 255; bytes[1] = 216; bytes[2] = screenshots; bytes[bytes.length - 2] = 255; bytes[bytes.length - 1] = 217;
      return 'data:image/jpeg;base64,' + bytes.toString('base64');
    }, onActivated: event(), onRemoved: event(), onUpdated: event() },
    scripting: { executeScript: async (injection) => {
      injections.push(injection);
      if (injection.files) { if (scenario === 'access') throw new Error('Access denied'); return []; }
      if (!injection.target.documentIds) {
        if (!injection.args) return [{ documentId, result: tab.url }];
        captures++;
        if (['empty', 'delayed', 'empty-cancel'].includes(scenario) && (scenario !== 'delayed' || captures < 3)) return [{ documentId, result: { snapshotId: `snapshot-${captures}`, snapshotText: 'page "Loading"\nframe "Embedded content" [not inspected]', stats: { includedControls: 0, uninspectedFrames: 1 }, viewState: { ...view } } }];
        return [{ documentId, result: { snapshotId: `snapshot-${captures}`, viewState: { ...view }, url: tab.url, stats: { rejections: { occluded: scenario === 'occlusion-upgrade' && captures > 1 ? 2 : 0 } }, snapshotText: (captures === 1 ? request.snapshotText : 'page "Shop"\n[e1] searchbox "Search" filled\n[e2] button "Clear query"\n[e3] button "Search"') + (scenario === 'dialog-upgrade' && captures > 1 ? '\ndialog "New popup"' : '') } }];
      }
      const [operation, parameters] = injection.args;
      if (scenario === 'pre-request-navigation' && operation === 'logRequest' && captures === 1) { documentId = 'document-2'; throw new Error('Document changed before first request'); }
      if (operation === 'verifyEdit') return [{ result: { ok: true, value: { verified: scenario !== 'verification-failed' } } }];
      if (scenario === 'unsupported-once' && operation === 'validate' && captures === 1) return [{ result: { ok: false, error: 'Unsupported target action.', code: 'UNSUPPORTED_ACTION' } }];
      if (scenario === 'unsupported-always' && operation === 'validate') return [{ result: { ok: false, error: 'Unsupported target action.', code: 'UNSUPPORTED_ACTION' } }];
      if (scenario === 'detached' && operation === 'validate' && captures === 1) return [{ result: { ok: false, error: 'Target was captured but detached.', code: 'DETACHED_TARGET' } }];
      if (scenario === 'execute-stale' && operation === 'execute' && captures === 1) return [{ result: { ok: false, error: 'Target changed before dispatch.', code: 'TARGET_CHANGED', dispatched: false } }];
      if (scenario === 'execute-consumed' && operation === 'execute') return [{ result: { ok: false, error: 'Handler changed target after command started.', code: 'TARGET_CHANGED', dispatched: true } }];
      if (injection.target.documentIds[0] !== documentId) throw new Error('Document changed');
      if (operation === 'viewState') return [{ result: { ok: true, value: { ...view } } }];
      if (scenario === 'stale' && operation === 'validate') return [{ result: { ok: false, error: 'Target changed' } }];
      if (scenario === 'navigate') throw new Error('No document with id document-1');
      if (operation === 'execute') {
        if (scenario === 'click-navigation' && captures === 2) { documentId = 'document-2'; throw new Error('Document closed'); }
        executed.push(parameters[1]);
        return [{ result: { ok: true, value: { index: parameters[1], dispatched: true } } }];
      }
      return [{ result: { ok: true, value: { count: 2 } } }];
    } },
  }, fetch: async (_url, options) => {
    if (scenario === 'request-timeout') return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }));
    const sent = JSON.parse(options.body); requests.push(sent);
    if (scenario?.startsWith('live-workflow')) {
      validateRequest(sent);
      const stage = sent.history.length;
      const needsAnswer = scenario === 'live-workflow-answer' && !sent.workflow.answers.length;
      const onlyEdit = scenario !== 'live-workflow-unverified';
      const initialPlan = [{ goal: 'Enter the query', success: 'The query persists' },
        ...(!onlyEdit ? [{ goal: 'Search', success: 'Results appear' }] : [])];
      const decision = {
        snapshotId: sent.snapshotId,
        status: needsAnswer ? 'blocked' : stage >= (onlyEdit ? 1 : 2) ? 'done' : 'continue',
        action: needsAnswer ? '' : stage === 0 ? 'relay.fill("e1", "headphones");' : stage === 1 && !onlyEdit ? 'relay.click("e3");' : '',
        reason: needsAnswer ? 'Which item should I search for?' : '',
        ...(needsAnswer ? { blockKind: 'missing_information' } : {}),
        workflow: {
          verification: stage ? 'verified' : 'none',
          ...(needsAnswer ? { choices: ['headphones', 'speakers'] } : {}),
          advance: Boolean(stage && sent.workflow.checking),
          ...(sent.workflow.initial ? { remaining: initialPlan } : {}),
        },
      };
      return { ok: true, json: async () => decision };
    }
    if (scenario === 'validate-new-wire' || scenario?.startsWith('format-')) validateRequest(sent);
    if (scenario === 'format-tab' && sent.recoveryContext) tab = { ...tab, id: 8 };
    if (scenario === 'format-always' || (scenario === 'format-once' && requests.length === 2) ||
        (scenario === 'format-tab' && requests.length === 1) || scenario === 'format-typed-quota') {
      const providerName = { gemini: 'Google Gemini', openrouter: 'OpenRouter' }[sent.provider];
      const error = `${providerName} did not return a valid ClickFlow script: Invalid ClickFlow command syntax. Use raw relay commands with JSON-quoted arguments and semicolons.`;
      const code = scenario === 'format-typed-quota' ? 'RATE_LIMIT' : messageOnly ? undefined : 'INVALID_DECISION';
      const status = scenario === 'format-typed-quota' ? 429 : messageOnly ? 502 : 200;
      return { ok: status === 200, status, json: async () => ({ error, ...(code ? { code } : {}), script: 'Rejected response marker' }) };
    }
    if (scenario === 'model-navigation' && requests.length === 1) documentId = 'document-2';
    if ((scenario === 'backend-unknown' && requests.length === 1) || (scenario === 'limit-with-recovery' && requests.length <= 5)) return { ok: false, json: async () => ({ error: 'Unknown e99', code: 'UNKNOWN_REFERENCE', action: 'relay.click("e99");', script: '{}' }) };
    if (scenario === 'switch') tab = { ...tab, id: 8 };
    if (scenario === 'cancel') api.stop();
    if (scenario === 'temporary-always' || (['temporary', 'temporary-auto', 'temporary-cancel'].includes(scenario) && requests.length === 2)) {
      return { ok: true, json: async () => ({ code: 'PROVIDER_TEMPORARY', error: 'Provider temporarily unavailable.' }) };
    }
    if (scenario === 'provider-error') return { ok: false, json: async () => ({ error: 'Provider unavailable' }) };
    if (scenario === 'recovery-provider-error' && sent.recoveryContext) return { ok: false, json: async () => ({ error: 'Provider unavailable' }) };
    let action = sent.history.length === 0 ? 'relay.type("e1", "headphones");' : 'relay.click("e3");';
    let status = sent.history.length >= 2 ? 'done' : 'continue';
    if ((['unknown-once', 'dialog-upgrade', 'occlusion-upgrade', 'dom-recovery-no-image'].includes(scenario) && requests.length === 1) || scenario === 'unknown-always') action = 'relay.click("e99");';
    if (scenario === 'limit-with-recovery') { action = `relay.type("e1", "text ${requests.length}");`; status = 'continue'; }
    if (scenario === 'repeat') { action = 'relay.click("e1");'; status = 'continue'; }
    if (scenario === 'limit') { action = `relay.type("e1", "text ${captures}");`; status = 'continue'; }
    if (scenario === 'invalid') action = 'alert(1);';
    if (scenario === 'multiple') action += 'relay.click("e3");';
    if (scenario === 'blocked') status = 'blocked';
    if ((['blocked-once', 'recovery-provider-error'].includes(scenario) || scenario?.startsWith('recovery-')) && requests.length === 1) status = 'blocked';
    if (scenario === 'mixed' && requests.length === 1) action = 'relay.click("e99");';
    if (scenario === 'mixed' && requests.length === 2) status = 'blocked';
    if (scenario === 'repeat-once') {
      if (requests.length <= 2) action = 'relay.click("e1");';
      if (requests.length === 3) { action = 'relay.click("e1");'; status = 'continue'; }
      if (requests.length === 4) { action = 'relay.click("e3");'; status = 'continue'; }
    }
    const decision = { status, action: status === 'continue' ? action : '', reason: status === 'blocked' ? 'Unavailable' : '' };
    const geminiModel = scenario === 'model-mismatch' ? 'gemini-3.8-flash' : sent.geminiModel;
    return { ok: true, json: async () => ({ snapshotId: sent.snapshotId, geminiModel, ...decision, rawResponse: JSON.stringify(decision) }) };
  } };
  if (['loading-timeout', 'empty', 'delayed', 'empty-cancel'].includes(scenario)) {
    let now = 0;
    sandbox.Date = class extends Date { static now() { now += 1000; return now; } };
    sandbox.setTimeout = (fn, ms) => setTimeout(() => { if (scenario === 'empty-cancel' && ms === 500) api.stop(); fn(); }, [100, 500].includes(ms) ? 0 : ms);
  }
  if (scenario?.startsWith('temporary-')) sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms === 1000 || ms === 2000 ? 0 : ms);
  if (scenario === 'request-timeout') sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms === 125000 ? 5 : ms);
  vm.createContext(sandbox);
  vm.runInContext(await readFile(new URL('../relay-script.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(await readFile(new URL('../recovery-context.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(await readFile(new URL('../extension-client.js', import.meta.url), 'utf8'), sandbox);
  api = sandbox.RelayExtension;
  return { run: api.run, retry: api.retry, stop: api.stop, progress, injections, executed, requests, get screenshots() { return screenshots; } };
}

test('Expanded commands accept ten statements, reject unsupported actions and invalid arguments', () => {
  assert.equal(parse('relay.fill("e1", "headphones");relay.press("ENTER");')[0].action, 'fill');
  assert.equal(parse('relay.clear("e1");relay.focus("e1");relay.selectText("e1");relay.check("e2");relay.uncheck("e3");relay.selectOption("e4", "Blue");relay.hover("e5");relay.waitFor("e5");relay.type("e1", "x");relay.click("e6");').length, 10);
  assert.equal(parse('relay.scroll("down", 500);')[0].distance, 500);
  for (const script of ['relay.uploadFile("e1", "file1");', 'relay.press("CTRL+V");', 'relay.scroll("down", 99);', 'relay.fill("e1", 123);', 'relay.doubleClick("e1");relay.type("e2", "x");']) assert.throws(() => parse(script));
});
test('Chosen Gemini provider and model stay pinned across every step, recovery and same-tab navigation', async () => {
  for (const scenario of [undefined, 'unknown-once', 'click-navigation', 'limit-with-recovery']) {
    const context = await bridge(scenario), choice = { provider: 'gemini', geminiModel: 'gemini-4-hydrogen' };
    const pending = context.run('search', state => context.progress.push(state), choice);
    choice.provider = 'openrouter';
    choice.geminiModel = 'gemini-3.8-flash';
    await pending;
    assert.ok(context.requests.length > 1);
    assert.ok(context.requests.every(item => item.provider === 'gemini' && item.geminiModel === 'gemini-4-hydrogen'));
    assert.equal(context.progress.at(-1).status, scenario === 'limit-with-recovery' ? 'Stopped' : 'Model reports complete', scenario);
  }
});

test('A response that does not confirm the requested Gemini model executes no action', async () => {
  const h = await bridge('model-mismatch');
  await h.run('search', state => h.progress.push(state), { provider: 'gemini', geminiModel: 'gemini-4-hydrogen' });
  assert.equal(h.executed.length, 0);
  assert.equal(h.requests.length, 1);
  assert.match(h.progress.at(-1).detail, /did not confirm the selected Gemini model/);
});

test('LLM action envelope accepts escaped commands and empty actions, rejecting ambiguous or executable payloads', () => {
  const code = 'relay.fill("e1", "headphones");\nrelay.press("ENTER");';
  assert.equal(RelayScript.parseResponse(JSON.stringify({ action: code })).commands.length, 2);
  assert.equal(RelayScript.parseResponse('{"action":""}').commands.length, 0);
  for (const value of ['relay.click("e1");', '```json\n{"action":""}\n```', { action: 'alert(1);' }, { action: [] }, { action: '', extra: true }, null]) assert.throws(() => RelayScript.parseResponse(value));
});

test('Malformed decisions are corrected against fresh DOM while preserving dispatched history', async () => {
  for (const provider of ['gemini', 'openrouter']) for (const messageOnly of [false, true]) {
    const h = await bridge('format-once', { messageOnly });
    await h.run('search', state => {
      h.progress.push(state);
      if (state.status === 'Replanning') assert.equal(h.executed.length, 1);
    }, { provider });
    const [first, failed, repair, final] = h.requests;
    assert.equal(h.progress.at(-1).status, 'Model reports complete');
    assert.equal(h.executed.length, 2);
    assert.notEqual(repair.snapshotId, failed.snapshotId);
    assert.deepEqual(repair.history, failed.history);
    assert.equal(repair.history.length, 1);
    assert.equal(final.history.length, 2);
    if (messageOnly) assert.equal(repair.recoveryContext, undefined);
    else {
      assert.equal(repair.recoveryContext.code, 'INVALID_DECISION');
      assert.equal(repair.recoveryContext.action, '');
    }
    assert.ok(!JSON.stringify(repair).includes('Rejected response marker'));
    assert.ok(first.screenshot && !repair.screenshot);
    assert.ok(h.requests.every(item => item.provider === provider));
    assert.ok(h.progress.some(state => state.status === 'Replanning' && /Attempt 1 of 5.+corrected response/.test(state.detail)));
  }
});

test('Malformed decisions share the recovery ceiling and stop on cancellation or a tab change', async () => {
  const exhausted = await bridge('format-always');
  await exhausted.run('search', state => exhausted.progress.push(state));
  assert.equal(exhausted.requests.length, 6);
  assert.equal(exhausted.executed.length, 0);
  assert.equal(exhausted.screenshots, 1);
  assert.match(exhausted.progress.at(-1).detail, /No action ran at this step/);
  const legacy = await bridge('format-always', { messageOnly: true });
  await legacy.run('search', state => legacy.progress.push(state), { provider: 'gemini' });
  assert.equal(legacy.requests.length, 6);
  assert.equal(legacy.executed.length, 0);
  assert.equal(legacy.screenshots, 1);
  assert.ok(legacy.requests.every(request => !request.recoveryContext));
  assert.match(legacy.progress.at(-1).detail, /No action ran at this step/);
  const quota = await bridge('format-typed-quota');
  await quota.run('search', state => quota.progress.push(state));
  assert.equal(quota.requests.length, 1);
  assert.equal(quota.executed.length, 0);
  assert.equal(quota.progress.at(-1).recoveryAttempts.length, 0);
  const cancelled = await bridge('format-always');
  await cancelled.run('search', state => {
    cancelled.progress.push(state);
    if (state.status === 'Replanning') cancelled.stop();
  });
  assert.equal(cancelled.requests.length, 1);
  assert.equal(cancelled.executed.length, 0);
  assert.match(cancelled.progress.at(-1).detail, /Stopped by user/);
  const switched = await bridge('format-tab');
  await switched.run('search', state => switched.progress.push(state));
  assert.equal(switched.requests.length, 2);
  assert.equal(switched.executed.length, 0);
  assert.match(switched.progress.at(-1).detail, /Target tab changed/);
});

test('Live workflow publishes a full plan before dispatch and advances only after observing a verified edit', async () => {
  const fixture = await bridge('live-workflow-answer');
  await fixture.run('Find the item', state => {
    if (state.status === 'Plan ready') assert.equal(fixture.executed.length, 0);
    fixture.progress.push(state);
  }, { liveWorkflow: true, askInformation: async (request, choices) => {
    assert.equal(choices.map(choice => choice.title).join(','), 'headphones,speakers');
    assert.match(request.reason, /Which item/);
    assert.equal(fixture.executed.length, 0);
    return 'headphones';
  } });
  assert.equal(fixture.requests.length, 3);
  assert.equal(fixture.requests[1].workflow.answers[0].answer, 'headphones');
  assert.equal(fixture.executed.length, 1);
  assert.equal(fixture.progress.at(-1).status, 'Model reports complete');
  assert.equal(fixture.progress.at(-1).plan.done.length, 1);
  assert.equal(fixture.progress.at(-1).completed[0].verification, 'verified');
});

test('An unchanged page cannot verify a click or advance the live workflow', async () => {
  const fixture = await bridge('live-workflow-unverified');
  await fixture.run('Search', state => fixture.progress.push(state), { liveWorkflow: true });
  assert.equal(fixture.executed.length, 2);
  assert.equal(fixture.progress.at(-1).status, 'Stopped');
  assert.equal(fixture.progress.at(-1).plan.done.length, 1);
  assert.equal(fixture.requests.at(-1).workflow.effectObserved, false);
});

test('Both providers require a valid initial workflow and receive attachment metadata without file contents', async () => {
  for (const provider of ['gemini', 'openrouter']) {
    const workflow = { version: 1, initial: true, checking: false, remaining: [], answers: [],
      attachments: [{ id: 'f1', name: 'sample.txt', type: 'text/plain', size: 12 }] };
    const decision = { status: 'continue', action: 'relay.uploadFile("e1", "f1");', reason: '',
      workflow: { verification: 'none', advance: false,
        remaining: [{ goal: 'Attach the file', success: 'The file appears in the draft' }] } };
    const body = { ...request, provider, destinationSupported: true, snapshotText: 'page "Draft"\n[e1] fileinput "Attachment" actions=uploadFile', workflow };
    const call = async (output, input = body) => generateScript(input, {
      apiKey: 'test', geminiApiKey: 'test', fetchImpl: async (_url, init) => {
        const payload = JSON.parse(init.body);
        const context = JSON.parse(provider === 'gemini' ? payload.contents[0].parts[0].text : payload.messages[1].content);
        assert.deepEqual(context.workflowContext.attachments, input.workflow.attachments);
        assert.equal(context.executorCapabilities.supportedActions.includes('uploadFile'), Boolean(input.workflow.attachments.length));
        return Response.json(provider === 'gemini'
          ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output) }] } }] }
          : { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] });
      },
    });
    assert.deepEqual((await call(decision)).workflow, decision.workflow);
    const premature = { ...decision, workflow: { ...decision.workflow, verification: 'verified', advance: true } };
    assert.deepEqual((await call(premature)).workflow, decision.workflow);
    const dispatched = { ...body, history: [{ command: 'relay.click("e1");', outcome: 'dispatched', target: 'Attachment', url: 'https://example.test/' }],
      workflow: { ...workflow, initial: false, checking: true, remaining: decision.workflow.remaining,
        effectObserved: false, effect: { events: ['no_filtered_change'], details: [], lastAction: 'dispatched' } } };
    const unverified = (await call(premature, dispatched)).workflow;
    assert.equal(unverified.verification, 'unconfirmed');
    assert.equal(unverified.advance, false);
    await assert.rejects(call({ ...decision, workflow: { ...decision.workflow, remaining: [] } }), {
      code: 'INVALID_DECISION', message: /initial workflow requires a nonempty remaining plan/,
    });
    await assert.rejects(call({ ...premature, action: 'relay.click(e1)' }), { code: 'INVALID_DECISION', message: /command syntax/ });
    await assert.rejects(call({ ...decision, workflow: undefined }), { code: 'INVALID_DECISION' });
    const block = { status: 'blocked', action: '', blockKind: 'missing_information', workflow: decision.workflow };
    await assert.rejects(call({ ...block, reason: 'The current tab has no email service.' }), {
      code: 'INVALID_DECISION', message: /needs_destination/,
    });
    assert.equal((await call({ ...block, reason: 'Which date should the email mention?' })).blockKind, 'missing_information');
    const suggestion = { status: 'needs_destination', action: '', reason: 'Choose a website for email.',
      destination: { name: 'Gmail', url: 'https://mail.google.com/' }, workflow: decision.workflow };
    assert.deepEqual((await call(suggestion)).destination, suggestion.destination);
    await assert.rejects(call(decision, { ...body, workflow: { ...workflow, attachments: [] } }), { code: 'UNSUPPORTED_ACTION' });
  }
});

test('The live policy uses an associated effect or native submission to gate identical controls', () => {
  const command = { action: 'click', id: 'e1' };
  const control = (description, form = null) => ({
    localName: 'button', type: form ? 'submit' : 'button', form,
    getAttribute: name => name === 'aria-describedby' && description ? 'effect' : null,
    getRootNode: () => ({ getElementById: () => ({ innerText: description }) }),
  });
  const policy = node => RelayScript.approvalPolicy(command, node, { label: 'Continue', workflow: true }).decision;
  assert.equal(policy(control('Go to the next step')), 'AUTO_EXECUTE');
  assert.equal(policy(control('This places the order')), 'REQUIRE_APPROVAL');
  assert.equal(policy(control('', { method: 'post' })), 'REQUIRE_APPROVAL');
  assert.equal(policy(control('', { method: 'get', querySelector: () => ({}) })), 'AUTO_EXECUTE');
});

test('Temporary provider errors automatically retry the same step with fresh context and no duplicate dispatch', async () => {
  const h = await bridge('temporary-auto');
  await h.run('search', state => h.progress.push(state));
  assert.deepEqual(h.requests[1].history, h.requests[2].history);
  assert.notEqual(h.requests[1].snapshotId, h.requests[2].snapshotId);
  assert.equal(h.progress.find(state => state.retryId).step, 2);
  assert.equal(h.progress.at(-1).step, 3);
  assert.equal(h.progress.at(-1).status, 'Model reports complete');
  assert.equal(h.executed.length, 2);
  assert.equal(h.progress.at(-1).recoveryAttempts.length, 0);
});

test('An ongoing outage stops after two retries and cancellation interrupts the retry delay', async () => {
  const h = await bridge('temporary-always');
  await h.run('search', state => h.progress.push(state));
  assert.equal(h.requests.length, 3);
  assert.equal(h.executed.length, 0);
  assert.match(h.progress.at(-1).detail, /Automatic retry limit reached/);
  const cancelled = await bridge('temporary-cancel');
  await cancelled.run('search', state => {
    cancelled.progress.push(state);
    if (state.retryId) cancelled.stop();
  });
  assert.equal(cancelled.requests.length, 2);
  assert.equal(cancelled.executed.length, 1);
  assert.match(cancelled.progress.at(-1).detail, /Stopped by user/);
});
