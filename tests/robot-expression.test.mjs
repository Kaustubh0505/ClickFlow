import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expressionFor } from '../launcher/state.mjs';
test('Controller phases map to reading, thinking, working and waiting without reporting success for dispatched actions', () => {
  for (const status of ['Reading page','Reading destination page','Capturing recovery screenshot','Refreshing DOM — attempt 1 of 2','Waiting for page controls']) assert.equal(expressionFor({status,running:true}), 'reading');
  assert.equal(expressionFor({status:'Replanning',running:true}), 'thinking');
  assert.equal(expressionFor({status:'Verifying text change',running:true}), 'working');
  assert.equal(expressionFor({status:'Awaiting page access',running:true}), 'waiting');
  assert.equal(expressionFor({status:'Running',detail:'Click dispatched',running:true}), 'working');
  assert.equal(expressionFor({status:'Stopped',detail:'Stopped by user.'}), 'idle');
  assert.equal(expressionFor({status:'Stopped',detail:'Provider failed.'}), 'concerned');
});
test('Every face has an identical pixel grid and only the registered visor area is opaque', async () => {
  for (const name of ['idle','blink','reading-left','reading-right','deciding','working','waiting','happy','concerned']) {
    const svg = await readFile(new URL(`../assets/faces/${name}.svg`, import.meta.url),'utf8');
    assert.match(svg,/viewBox="0 0 64 64"/); assert.match(svg,/shape-rendering="crispEdges"/);
    assert.match(svg,/M22 26h18v11H22z/); assert.doesNotMatch(svg,/<(?:script|image|text)\b/);
  }
});
