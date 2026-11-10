import test from 'node:test';
import assert from 'node:assert/strict';
import { generateScript, instruction } from '../llm.mjs';

test('Every provider receives the exact rich context with only actual actionable references', async () => {
  const snapshotText = 'page "Workshop"\ngroup "form" "Workshop" members=e1,e2 active\ninstruction "Choose a session." for=e1,e2\n[e1] combobox "Session" expanded\nstate e1 focused invalid="true"\nerror e1 "A session is required."\nrelation e1 controls=e2\n[e2] listbox "Choices"';
  for (const provider of ['openrouter', 'gemini', 'groq']) {
    const answer = JSON.stringify({ status: 'continue', action: 'relay.click("e1");', reason: '' });
    const decision = await generateScript({ provider, task: 'Choose a Workshop session', snapshotId: 'context1', snapshotText, history: [] }, {
      apiKey: 'fixture', geminiApiKey: 'fixture', groqApiKey: 'fixture', fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        const context = JSON.parse(provider === 'gemini' ? payload.contents[0].parts[0].text : payload.messages[1].content);
        assert.equal(context.pageSnapshot, snapshotText);
        assert.deepEqual(context.availableReferences, ['e1', 'e2']);
        assert.ok(instruction.includes('context lines are NOT additional action targets'));
        return { ok: true, json: async () => provider === 'gemini' ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer }] } }] } : { choices: [{ finish_reason: 'stop', message: { content: answer } }] } };
      },
    });
    assert.equal(decision.action, 'relay.click("e1");');
  }
});
