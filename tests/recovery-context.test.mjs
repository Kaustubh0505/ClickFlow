import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { buildInstruction, generateScript, instruction, validateRequest } from '../llm.mjs';
const recovery = globalThis.RelayRecovery;
const image = 'data:image/jpeg;base64,/9j/2Q==';
const base = { task: 'Fill Name', snapshotId: 's1', snapshotText: 'page "Draft"\n[e1] textbox "Name" empty editor=native actions=type,fill,clear,selectText,focus', history: [] };
const observation = { events: ['no_filtered_change'], details: [], lastAction: 'none' };
const rejected = (code = 'UNKNOWN_REFERENCE', attempt = 1, inputMode = 'dom') => ({ code, attempt, inputMode, dispatchState: 'not_dispatched', message: 'Proposal rejected before dispatch.', action: code === 'INVALID_DECISION' ? '' : 'relay.click("e99");' });
const observe = (text, document = 'doc1', url = 'https://example.test/', occluded = 0) => recovery.observe({ snapshotText: text, url, stats: { rejections: { occluded } } }, document);

test('Recovery modes escalate page failures and keep format corrections text-only', () => {
  const visual = ['TARGET_CHANGED', 'MODEL_BLOCKED', 'NO_PROGRESS'];
  for (const code of recovery.codes) {
    assert.equal(recovery.mode(rejected(code), observation), visual.includes(code) ? 'visual' : 'dom', code);
    const escalatedMode = code === 'INVALID_DECISION' ? 'dom' : 'visual';
    assert.equal(recovery.mode(rejected(code, 2), observation), escalatedMode, code);
    for (const event of ['initial_observation', 'dialogs_changed', 'occlusion_increased']) assert.equal(recovery.mode(rejected(code), { ...observation, events: [event] }), escalatedMode);
    assert.equal(recovery.mode(rejected(code), observation, true), escalatedMode);
  }
});
test('Semantic observations ignore reference/profile renumbering and inline/shared formatting', () => {
  const first = 'page "Draft"\ngroup "form" "People" members=e1,e2\n[e1] textbox "Name e1" empty editor=native actions=type,fill,clear,selectText,focus description="Shared hint"\n[e2] textbox "Email" empty editor=native actions=type,fill,clear,selectText,focus description="Shared hint"\nrelation e1 controls=e2';
  const second = 'page "Draft"\ncapability p7 editor=native actions=type,fill,clear,selectText,focus\ngroup "form" "People" members=e8,e9\n[e8] textbox "Name e1" empty profile=p7\ndescription e8,e9 "Shared hint"\n[e9] textbox "Email" empty profile=p7\nrelation e8 controls=e9\nstate e8 focused';
  assert.deepEqual(recovery.compare(observe(first), observe(second)), observation);
  const changed = recovery.compare(observe(first), observe(second.replace('Name e1', 'Name e8')));
  assert.ok(changed.events.includes('visible_controls_changed'), 'Quoted page data was rewritten');
  const a = first + '\ninstruction "Keep literal e1 and p7" for=e1,e2';
  const b = second + '\ninstruction "Keep literal e8 and p7" for=e8,e9';
  assert.ok(recovery.compare(observe(a), observe(b)).events.includes('context_changed'));
});
test('Observations describe current emitted errors/dialogs/status without leaking local IDs or URLs', () => {
  const a = observe('page "Draft"\n[e1] textbox "Name" empty', 'PRIVATE_DOCUMENT_A', 'https://example.test/?private=before');
  const b = observe('page "Draft"\ngroup "dialog" "Review" members=e7 active\ndialog "Review"\n[e7] textbox "Name" empty\nstate e7 invalid="true"\nerror e7 "A name is required."\nstatus "Draft saved"', 'PRIVATE_DOCUMENT_B', 'https://example.test/?private=after', 2);
  const summary = recovery.compare(a, b, 'unconfirmed');
  for (const event of ['document_changed', 'url_changed', 'dialogs_changed', 'validation_errors_changed', 'status_messages_changed', 'occlusion_increased']) assert.ok(summary.events.includes(event));
  assert.deepEqual(summary.details, [{ kind: 'dialog', text: 'Review' }, { kind: 'error', text: 'A name is required.' }, { kind: 'status', text: 'Draft saved' }]);
  assert.equal(summary.lastAction, 'unconfirmed');
  for (const secret of ['PRIVATE_DOCUMENT', 'private=after', 'private=before']) assert.ok(!JSON.stringify(summary).includes(secret));
  assert.ok(recovery.validObservation(summary));
});
test('Detail summaries are bounded, current-only, preserve escaping and support cleared errors', () => {
  const a = observe('page "Draft"\n[e1] textbox "Name" empty\nerror e1 "Old error"');
  const text = 'page "Draft"\n[e1] textbox "Name" filled\n' + Array.from({ length: 12 }, (_, i) => `status ${JSON.stringify(`Result ${i}: quote " and reference e1 ` + 'z'.repeat(150))}`).join('\n');
  const summary = recovery.compare(a, observe(text), 'edit_verified');
  assert.equal(summary.details.length, 6); assert.ok(summary.details.every(detail => detail.text.length <= 100));
  assert.ok(!JSON.stringify(summary).includes('Old error')); assert.ok(summary.events.includes('validation_errors_changed'));
  assert.ok(summary.details[0].text.includes('quote " and reference e1')); assert.ok(recovery.validObservation(summary));
  assert.deepEqual(recovery.compare(null, observe(text)).events, ['initial_observation']);
});
test('New DOM recovery omits images, visual recovery requires them, and legacy remains visual', () => {
  for (const code of recovery.codes) {
    const firstMode = recovery.mode(rejected(code), observation);
    const body = { ...base, observation, recoveryContext: rejected(code, 1, firstMode), ...(firstMode === 'visual' ? { screenshot: image } : {}) };
    validateRequest(body);
    if (firstMode === 'dom') assert.throws(() => validateRequest({ ...body, screenshot: image }), /DOM-only/);
    else assert.throws(() => validateRequest({ ...body, screenshot: undefined }), /fresh screenshot/);
    if (code === 'INVALID_DECISION') {
      validateRequest({ ...base, observation, recoveryContext: rejected(code, 2) });
      assert.throws(() => validateRequest({ ...base, observation, screenshot: image, recoveryContext: rejected(code, 2, 'visual') }), /input mode/);
    } else {
      validateRequest({ ...base, observation, screenshot: image, recoveryContext: rejected(code, 2, 'visual') });
      assert.throws(() => validateRequest({ ...base, observation, recoveryContext: rejected(code, 2, 'dom') }), /input mode/);
    }
  }
  const legacy = { code: 'DETACHED_TARGET', message: 'Detached', action: '' };
  validateRequest({ ...base, recoveryContext: legacy, screenshot: image });
  assert.throws(() => validateRequest({ ...base, recoveryContext: legacy }), /fresh screenshot/);
});
test('Backend enforces dialog/occlusion upgrades and rejects malformed recovery/observations before a request', () => {
  assert.throws(() => validateRequest({ ...base, observation: { ...observation, events: ['initial_observation'] } }), /screenshot/);
  for (const event of ['dialogs_changed', 'occlusion_increased']) assert.throws(() => validateRequest({ ...base, observation: { ...observation, events: [event] }, recoveryContext: rejected() }), /input mode/);
  for (const change of [{ attempt: 3 }, { attempt: '1' }, { inputMode: 'unknown' }, { dispatchState: 'dispatched' }, { approved: true }]) assert.throws(() => validateRequest({ ...base, observation, recoveryContext: { ...rejected(), ...change } }), /Invalid recovery/);
  for (const bad of [{ ...observation, secret: 'no' }, { ...observation, events: ['not_real'] }, { ...observation, events: ['no_filtered_change', 'dialogs_changed'] }, { ...observation, details: [{ kind: 'value', text: 'private' }] }, { ...observation, details: [{ kind: 'status', text: 'x'.repeat(101) }] }]) assert.throws(() => validateRequest({ ...base, observation: bad }), /Invalid observation/);
  assert.throws(() => validateRequest({ ...base, recoveryContext: rejected() }), /Invalid recovery/);
});
test('Observation outcomes cannot contradict dispatched or uncertain execution history', () => {
  const history = [{ command: 'relay.fill("e1", "test");', outcome: 'dispatched', target: 'Name', url: 'https://example.test/' }];
  validateRequest({ ...base, history, observation: { ...observation, lastAction: 'edit_verified' } });
  assert.throws(() => validateRequest({ ...base, history, observation }), /outcome/);
  assert.throws(() => validateRequest({ ...base, history: [{ ...history[0], outcome: 'unconfirmed' }], observation: { ...observation, lastAction: 'edit_verified' } }), /outcome/);
  assert.throws(() => validateRequest({ ...base, history: [{ ...history[0], command: 'relay.click("e1");' }], observation: { ...observation, lastAction: 'edit_verified' } }), /text replacement/);
});
test('Tab transitions override DOM mode and still require matching history/image', () => {
  const tabs = [{ ref: 't1', title: 'Draft', origin: 'https://example.test', active: true }];
  const body = { ...base, tabs, activeTabRef: 't1', navigationTargets: [], history: [{ command: 'relay.switchTab("t1");', target: 'Draft', outcome: 'dispatched', url: 'https://example.test/' }], contextChange: 'switchTab', observation: { ...observation, lastAction: 'dispatched' }, recoveryContext: rejected('DOCUMENT_CHANGED', 1, 'visual'), screenshot: image };
  validateRequest(body);
  assert.throws(() => validateRequest({ ...body, recoveryContext: rejected('DOCUMENT_CHANGED') }), /input mode/);
  assert.throws(() => validateRequest({ ...body, screenshot: undefined }), /fresh screenshot/);
});
test('All providers receive DOM-only and visual recovery with the same bounded observation/history', async () => {
  for (const provider of ['openrouter', 'gemini']) for (const inputMode of ['dom', 'visual']) {
    const code = inputMode === 'dom' ? 'DETACHED_TARGET' : 'TARGET_CHANGED';
    const body = { ...base, provider, observation, recoveryContext: rejected(code, 1, inputMode), ...(inputMode === 'visual' ? { screenshot: image } : {}) };
    let calls = 0;
    await generateScript(body, { apiKey: 'fixture', geminiApiKey: 'fixture', fetchImpl: async (_url, options) => {
      calls++; const payload = JSON.parse(options.body), parts = provider === 'gemini' ? payload.contents[0].parts : payload.messages[1].content;
      const sent = JSON.parse(provider === 'gemini' ? parts[0].text : Array.isArray(parts) ? parts[0].text : parts);
      assert.deepEqual(sent.observation, observation); assert.deepEqual(sent.recoveryContext, body.recoveryContext); assert.deepEqual(sent.executionHistory, []);
      assert.equal(provider === 'gemini' ? parts.length > 1 : Array.isArray(parts), inputMode === 'visual');
      const answer = JSON.stringify({ status: 'continue', action: 'relay.fill("e1", "Example");', reason: '' });
      return { ok: true, json: async () => provider === 'gemini' ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer }] } }] } : { choices: [{ finish_reason: 'stop', message: { content: answer } }] } };
    } });
    assert.equal(calls, 1);
  }
});
test('Request diagnostics measure bytes without retaining payload contents or image data', () => {
  const body = { ...base, task: 'Unicode 🐈 café', observation, screenshot: image };
  const metrics = recovery.metrics(body);
  assert.equal(metrics.requestBytes, Buffer.byteLength(JSON.stringify(body))); assert.equal(metrics.screenshotBytes, 4);
  assert.equal(metrics.inputMode, 'visual'); assert.ok(!JSON.stringify(metrics).includes('/9j/'));
  assert.equal(recovery.metrics(base).screenshotBytes, 0);
});
test('Target-console diagnostics whitelist numeric counts and omit any unexpected private payload', async () => {
  const logs = [], sandbox = { addEventListener() {}, console: { log: (...args) => logs.push(args) } }; vm.createContext(sandbox);
  vm.runInContext(await readFile(new URL('../page-runtime.js', import.meta.url), 'utf8'), sandbox);
  sandbox.RelayPage.logRequest({ inputMode: 'visual', requestBytes: 100, screenshotBytes: 4, screenshot: image, approvalToken: 'PRIVATE_APPROVAL' }, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(logs[0][1])), { inputMode: 'visual', requestBytes: 100, screenshotBytes: 4 });
  assert.ok(!JSON.stringify(logs).includes('/9j/') && !JSON.stringify(logs).includes('PRIVATE_APPROVAL'));
});
test('Prompt omits disabled tab actions, retains enabled actions and preserves safety/output rules', () => {
  assert.ok(!instruction.includes('relay.switchTab(') && !instruction.includes('relay.openTab('));
  assert.equal(buildInstruction(), instruction); assert.ok(buildInstruction({ tabActions: true }).includes('relay.openTab('));
  for (const rule of ['needs_confirmation', 'not_dispatched', 'unconfirmed', 'JSON', 'semicolon', 'CAPTCHA', 'readonly', 'profile=p1']) assert.ok(instruction.includes(rule), rule);
  assert.ok(instruction.length < 7000, 'System prompt expanded beyond the compact target');
});
