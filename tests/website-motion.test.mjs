import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = (await readFile(new URL('../website/animations.js', import.meta.url), 'utf8'))
  .replace("import { animate, inView, hover, press } from 'motion';", '');

function setup(reduced = false) {
  const elements = new Map();
  const preference = {
    matches: reduced,
    addEventListener(_event, handler) { this.change = handler; },
    removeEventListener() {},
  };
  const calls = [];
  const viewObservers = [];
  const selector = name => {
    if (!elements.has(name)) elements.set(name, { style: {} });
    return elements.get(name);
  };
  const context = {
    window: { addEventListener() {} },
    document: { querySelector: selector, querySelectorAll: () => [] },
    matchMedia: query => query.includes('reduced-motion') ? preference : { matches: true },
    animate(element, values) {
      const call = { element, values, stopped: false };
      calls.push(call);
      return { stop() { call.stopped = true; } };
    },
    inView(_element, callback) { viewObservers.push(callback); return () => {}; },
    hover: () => () => {},
    press: () => () => {},
  };
  vm.runInNewContext(source, context);
  return { api: context.window.ClickFlowSiteMotion, preference, calls, selector };
}

test('Reduced motion places the cursor and completion pose without playback', () => {
  const { api, calls, selector } = setup(true);
  api.moveCursor('translate(20px, 30px)', true);
  api.complete();
  assert.equal(calls.length, 0);
  assert.equal(selector('.cursor').style.transform, 'translate(20px, 30px)');
  assert.equal(selector('.cursor').style.opacity, 1);
  assert.equal(selector('.float img').style.transform, 'translateY(0px)');
});

test('Enabling reduced motion during cursor travel stops playback at its intended destination', () => {
  const { api, preference, calls, selector } = setup();
  api.moveCursor('translate(50px, 90px)', true);
  preference.matches = true;
  preference.change();
  assert.ok(calls.every(call => call.stopped));
  assert.equal(selector('.cursor').style.transform, 'translate(50px, 90px)');
});

test('Replacing a cursor movement and stopping a demo cancel the previous animations', () => {
  const { api, calls, selector } = setup();
  api.moveCursor('translate(10px, 20px)', true);
  const previous = calls.at(-1);
  api.moveCursor('translate(40px, 60px)', true);
  assert.equal(previous.stopped, true);
  api.enter(selector('#mail'));
  api.cancelDemo();
  assert.equal(selector('.cursor').style.opacity, '0');
  assert.equal(selector('#mail').style.opacity, 1);
  assert.ok(calls.filter(call => call.element === selector('.cursor')).every(call => call.stopped));
});
