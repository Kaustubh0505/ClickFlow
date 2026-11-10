import test from 'node:test';
import assert from 'node:assert/strict';
import { generateScript, instruction } from '../llm.mjs';

const snapshotText = 'page "Workshop"\ncapability p1 editor=native actions=type,fill,clear,selectText,focus\ngroup "form" "Workshop" members=e1,e2\n[e1] textbox "Name" empty profile=p1\ndescription e1,e2 "Use synthetic data."\n[e2] textbox "Email" empty profile=p1';
const fixtureResponse = (provider, answer) => ({ ok: true, json: async () => provider === 'gemini' ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer }] } }] } : { choices: [{ finish_reason: 'stop', message: { content: answer } }] } });

test('All providers receive compact profiles and shared descriptions verbatim without new action references', async () => {
  for (const provider of ['openrouter', 'gemini', 'groq']) {
    const answer = JSON.stringify({ status: 'continue', action: 'relay.fill("e1", "Example");', reason: '' });
    const result = await generateScript({ provider, confirmationSupported: true, task: 'Fill the Name field', snapshotId: 'compact1', snapshotText, history: [] }, {
      apiKey: 'fixture', geminiApiKey: 'fixture', groqApiKey: 'fixture', fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        const context = JSON.parse(provider === 'gemini' ? payload.contents[0].parts[0].text : payload.messages[1].content);
        assert.equal(context.pageSnapshot, snapshotText); assert.deepEqual(context.availableReferences, ['e1', 'e2']);
        assert.ok(instruction.includes('Profile names are snapshot-local metadata, never action targets'));
        return fixtureResponse(provider, answer);
      },
    });
    assert.equal(result.action, 'relay.fill("e1", "Example");');
  }
});
test('Provider output cannot use a capability profile as an element reference', async () => {
  await assert.rejects(generateScript({ task: 'Fill Name', snapshotId: 'compact2', snapshotText }, { apiKey: 'fixture', fetchImpl: async () => fixtureResponse('openrouter', JSON.stringify({ status: 'continue', action: 'relay.fill("p1", "Example");', reason: '' })) }), /Invalid snapshot element ID/);
});
