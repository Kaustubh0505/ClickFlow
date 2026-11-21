import test from 'node:test';
import assert from 'node:assert/strict';
import '../relay-script.js';
import { generateScript } from '../llm.mjs';

test('Advanced grammar validates references, numeric arguments, wait bounds and scrolling directions', () => {
  for (const script of ['relay.appendText("e1", "🐱\\ntext");', 'relay.setValue("e2", "1.5");', 'relay.choose("e3");', 'relay.scrollIn("e4", "left", 500);', 'relay.waitFor("e5", "enabled", 5000);', 'relay.waitFor("e1");']) assert.equal(RelayScript.parse(script).length, 1);
  for (const script of ['relay.waitFor("e1", "enabled", 5001);', 'relay.waitFor("e1", "enabled");', 'relay.waitFor("e1", "secret", 500);', 'relay.scrollIn("e1", "forward", 500);', 'relay.scrollIn("e1", "right", 1);', 'relay.appendText("e1", "' + 'x'.repeat(2001) + '");']) assert.throws(() => RelayScript.parse(script));
  for (const action of ['choose', 'setValue']) assert.equal(RelayScript.classifyAction({action}, null, 'Confirm purchase').category, 'purchase');
});
test('Each provider accepts a single advanced decision and advertises the command syntax', async () => {
  for (const provider of ['openrouter', 'gemini']) {
    const answer = JSON.stringify({status:'continue',action:'relay.setValue("e1", "2.5");',reason:''});
    const response = await generateScript({provider, task:'Set the level to 2.5', snapshotId:'advanced',snapshotText:'page "Settings"\n[e1] slider "Level" filled editor=numeric actions=setValue,focus min="0" max="10" step="0.5"'}, {
      apiKey:'test', geminiApiKey:'test', fetchImpl:async (_url, options) => {
        for (const action of ['appendText', 'setValue', 'choose', 'scrollIn']) assert.ok(options.body.includes(action));
        return {ok:true,json:async () => provider === 'gemini' ? {candidates:[{finishReason:'STOP',content:{parts:[{text:answer}]}}]} : {choices:[{finish_reason:'stop',message:{content:answer}}]}};
      },
    });
    assert.equal(response.action, 'relay.setValue("e1", "2.5");');
  }
});

test('Page recovery commands enforce strict bounds and one action per decision', () => {
  assert.deepEqual(RelayScript.parse('relay.waitForPage("settled", 500);'), [
    { action: 'waitForPage', condition: 'settled', timeout: 500 },
  ]);
  assert.deepEqual(RelayScript.parse('relay.findControl("Load more", "button", 3);'), [
    { action: 'findControl', name: 'Load more', role: 'button', maxScrolls: 3 },
  ]);
  assert.deepEqual(RelayScript.parse('relay.back();'), [{ action: 'back' }]);
  for (const script of [
    'relay.waitForPage("ready", 500);', 'relay.waitForPage("changed", 499);',
    'relay.waitForPage("overlayGone", 5001);', 'relay.waitForPage("changed", "500");',
    'relay.findControl("", "button", 2);', 'relay.findControl("Load more", 1, 2);',
    'relay.findControl("Load more", "button", 4);',
    'relay.back("https://example.com");', 'relay.back();relay.click("e1");',
  ]) assert.throws(() => RelayScript.parse(script));
  assert.throws(() => RelayScript.parseDecision({
    status: 'continue', action: 'relay.focus("e1"); relay.back();', reason: '',
  }));
});

test('The provider gates page recovery, overlay waits, and Back on client capabilities', async () => {
  const base = { task: 'Recover the current view', snapshotId: 'recovery',
    snapshotText: 'page "Local fixture"\n[e1] button "Retry"' };
  async function request(action, pageRecovery, snapshotText = base.snapshotText) {
    let seen;
    const result = await generateScript({ ...base, snapshotText, pageRecovery }, {
      apiKey: 'test',
      fetchImpl: async (_url, options) => {
        const messages = JSON.parse(options.body).messages;
        seen = messages;
        const content = JSON.stringify({ status: 'continue', action, reason: '' });
        return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content } }] }) };
      },
    });
    return { result, instruction: seen[0].content, caps: JSON.parse(seen[1].content).executorCapabilities };
  }
  const unsupported = { code: 'UNSUPPORTED_ACTION' };
  await assert.rejects(request('relay.waitForPage("changed", 500);'), unsupported);
  await assert.rejects(request('relay.back();', { back: false, overlay: true }), unsupported);
  await assert.rejects(request('relay.waitForPage("overlayGone", 500);', { back: false, overlay: false }), unsupported);
  const old = await request('relay.click("e1");');
  assert.ok(!old.caps.supportedActions.includes('findControl'));
  assert.ok(!old.instruction.includes('relay.waitForPage'));
  const waiting = await request('relay.waitForPage("overlayGone", 500);', { back: false, overlay: true }, 'page "Loading"');
  assert.ok(waiting.caps.supportedActions.includes('findControl'));
  assert.equal(waiting.caps.blockingOverlay, true);
  assert.ok(!waiting.instruction.includes('relay.back'));
  const back = await request('relay.back();', { back: true, overlay: false });
  assert.ok(back.caps.supportedActions.includes('back'));
  assert.match(back.instruction, /relay.back\(\)/);
});
