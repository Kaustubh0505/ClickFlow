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
  for (const provider of ['openrouter', 'gemini', 'groq']) {
    const answer = JSON.stringify({status:'continue',action:'relay.setValue("e1", "2.5");',reason:''});
    const response = await generateScript({provider, task:'Set the level to 2.5', snapshotId:'advanced',snapshotText:'page "Settings"\n[e1] slider "Level" filled editor=numeric actions=setValue,focus min="0" max="10" step="0.5"'}, {
      apiKey:'test', geminiApiKey:'test', groqApiKey:'test', fetchImpl:async (_url, options) => {
        for (const action of ['appendText', 'setValue', 'choose', 'scrollIn']) assert.ok(options.body.includes(action));
        return {ok:true,json:async () => provider === 'gemini' ? {candidates:[{finishReason:'STOP',content:{parts:[{text:answer}]}}]} : {choices:[{finish_reason:'stop',message:{content:answer}}]}};
      },
    });
    assert.equal(response.action, 'relay.setValue("e1", "2.5");');
  }
});
