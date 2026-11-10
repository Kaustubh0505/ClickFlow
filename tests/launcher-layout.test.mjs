import test from 'node:test';
import assert from 'node:assert/strict';
import '../launcher-layout.js';
const layout = globalThis.ClickFlowLayout.layout;
test('All corner positions keep the robot anchored and the review card within the viewport', () => {
  for (const [width, height] of [[1280,850],[390,844],[320,480]]) {
    for (const x of [0,width]) for (const y of [0,height]) {
      const first = layout({x,y,width,height,cardHeight:150});
      const review = layout({x:first.x,y:first.y,width,height,cardHeight:600});
      assert.equal(review.x,first.x); assert.equal(review.y,first.y);
      assert.ok(review.left>=8 && review.top>=8);
      assert.ok(review.left+review.width<=width-8);
      assert.ok(review.top+review.height<=height-8);
      assert.equal(review.direction, y===0?'below':'above');
    }
  }
});
