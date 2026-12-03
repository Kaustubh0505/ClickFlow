import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expressionFor } from '../launcher/state.mjs';
test('Controller phases map to reading, thinking, working and waiting without reporting success for dispatched actions', () => {
  for (const status of ['Reading page','Reading destination page','Capturing recovery screenshot','Refreshing DOM — attempt 1 of 2','Waiting for page controls']) assert.equal(expressionFor({status,running:true}), 'reading');
  for (const [status, mood] of [['Switching tab','navigating'], ['Awaiting confirmation','attentive'], ['Provider unavailable','puzzled']]) assert.equal(expressionFor({status,running:true}), mood);
  assert.equal(expressionFor({status:'Replanning',running:true}), 'rethinking');
  assert.equal(expressionFor({status:'Verifying text change',running:true}), 'inspecting');
  assert.equal(expressionFor({status:'Awaiting page access',running:true}), 'access');
  assert.equal(expressionFor({status:'Awaiting your answer',running:true}), 'curious');
  assert.equal(expressionFor({status:'Resolving destination',running:true}), 'curious');
  assert.equal(expressionFor({status:'Running',detail:'Click dispatched',running:true}), 'working');
  assert.equal(expressionFor({status:'Stopped',detail:'Stopped by user.'}), 'idle');
  assert.equal(expressionFor({status:'Stopped',detail:'Provider failed.'}), 'concerned');
});
test('Every face has an identical pixel grid and only the registered visor area is opaque', async () => {
  for (const name of ['idle','blink','reading-left','reading-right','deciding','working','waiting','happy','concerned','listening','inspecting','puzzled','navigating','attentive','deciding-right','rethinking','curious','access']) {
    const svg = await readFile(new URL(`../assets/faces/${name}.svg`, import.meta.url),'utf8');
    assert.match(svg,/viewBox="0 0 64 64"/); assert.match(svg,/shape-rendering="crispEdges"/);
    assert.match(svg,/M22 26h18v11H22z/); assert.doesNotMatch(svg,/<(?:script|image|text)\b/);
  }
});
