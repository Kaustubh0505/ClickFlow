import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../launcher/main.jsx', import.meta.url), 'utf8');
const handlers = source.slice(source.indexOf('  function pointerDown(event)'), source.indexOf('  async function submit(event)'));
function setup() {
  const messages = [], captured = new Set();
  let entranceCancellations = 0;
  const target = { focus() {}, setPointerCapture: id => captured.add(id), hasPointerCapture: id => captured.has(id), releasePointerCapture: id => captured.delete(id) };
  const context = vm.createContext({ preview: false, drag: { current: null }, anchor: { current: { x: 100, y: 100 } }, lastDrag: { current: 0 },
    entrance: { current: () => { entranceCancellations++; } },
    setDragging() {}, bridge: (type, data) => messages.push({ type, data }) });
  vm.runInContext(handlers, context);
  const event = (x, y, id = 1) => ({ button: 0, isPrimary: true, nativeEvent: { isTrusted: true }, pointerId: id, screenX: x, screenY: y, currentTarget: target });
  return { context, messages, captured, event, get entranceCancellations() { return entranceCancellations; } };
}
test('Dragging captures the pointer and moves only after six pixels, beyond widget bounds', () => {
  const h = setup();
  h.context.pointerDown(h.event(100, 100));
  assert.ok(h.captured.has(1));
  assert.equal(h.entranceCancellations, 1);
  h.context.pointerMove(h.event(103, 100));
  assert.equal(h.messages.length, 1);
  h.context.pointerMove(h.event(106, 100));
  h.context.pointerMove(h.event(1000, 700));
  assert.equal(h.messages.at(-1).type, 'drag-move');
  assert.equal(h.messages.at(-1).data.x, 1000);
  h.context.pointerUp(h.event(1000, 700));
  assert.equal(h.captured.size, 0);
  assert.ok(h.context.lastDrag.current > 0);
});
test('Other pointers cannot move or end a drag; cancellation and lost capture end it once', () => {
  const h = setup();
  h.context.pointerDown(h.event(100, 100));
  h.context.pointerMove(h.event(300, 300, 2));
  h.context.pointerUp(h.event(300, 300, 2));
  assert.ok(h.context.drag.current);
  h.context.pointerUp(h.event(100, 100));
  h.context.pointerUp(h.event(100, 100));
  assert.equal(h.messages.filter(m => m.type === 'drag-end').length, 1);
  assert.equal(h.context.lastDrag.current, 0);
});
