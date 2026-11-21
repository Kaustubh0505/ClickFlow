import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

async function setup(entries = {}) {
  const storage = new Map([['clickflow-websites', JSON.stringify(entries)]]);
  const context = vm.createContext({ URL, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } });
  for (const file of ['relay-script.js', 'destinations.js']) vm.runInContext(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), context);
  return { ...context.RelayDestinations, context, storage };
}
test('Navigation intent accepts generic domains and deep links without treating draft text as navigation', async () => {
  const resolver = await setup();
  assert.equal(resolver.intent('Open docs.example.com/guide in a new tab').url, 'https://docs.example.com/guide');
  assert.equal(resolver.intent('Open our support portal in a new tab').name, 'support portal');
  assert.equal(resolver.intent('write an email saying open gmail'), null);
  assert.equal(resolver.intent('Fill the body with https://example.com'), null);
  assert.equal(resolver.intent('Open Gmail and write a draft').only, false);
  for (const value of ['javascript:alert(1)', 'https://user:password@example.com', '[https://example.com](https://example.com)', 'name@example.com']) assert.equal(resolver.address(value), null);
});
test('Unknown and ambiguous names pause for an address or choice and abort cleanly', async () => {
  const resolver = await setup();
  const nodes = [];
  resolver.context.document = {
    body: { append() {} },
    createElement(tag) {
      const node = {
        tag, children: [], checked: false, value: '', events: {}, attributes: {},
        append(...children) { this.children.push(...children); },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(name, callback) { this.events[name] = callback; },
        showModal() {}, focus() {}, remove() { this.removed = true; },
      };
      nodes.push(node); return node;
    },
  };
  const controller = new AbortController();
  const pending = resolver.resolve(resolver.intent('Open Project Portal'), [], [], controller.signal);
  const dialog = nodes.find(node => node.tag === 'dialog');
  assert.ok(dialog && !dialog.removed);
  assert.equal(nodes.find(node => node.type === 'checkbox').checked, false);
  nodes.find(node => node.type === 'text').value = 'portal.example.test/team';
  nodes.find(node => node.type === 'checkbox').checked = true;
  const form = nodes.find(node => node.tag === 'form');
  form.events.submit({ preventDefault() {} });
  assert.equal((await pending).url, 'https://portal.example.test/team');
  assert.equal(JSON.parse(resolver.storage.get('clickflow-websites'))['project portal'], 'https://portal.example.test/team');
  const another = resolver.resolve(resolver.intent('Open Unknown Project'), [], [], controller.signal);
  controller.abort(); await assert.rejects(another, /cancelled/);
  const choices = resolver.resolve(resolver.intent('Open Dashboard'), [{title:'Dashboard A', url:'https://a.example.test/'}, {title:'Dashboard B',url:'https://b.example.test/'}], [], new AbortController().signal);
  nodes.find(node => node.className === 'destination-option' && node.children[0].children[0].textContent === 'Dashboard B').onclick();
  assert.equal((await choices).url, 'https://b.example.test/');
  const section = { children: [], append(...children) { this.children.push(...children); } };
  resolver.settings(section);
  const row = section.children[1];
  row.children[0].value = 'Team Portal'; row.children[2].onclick(); row.children[3].onclick();
  assert.deepEqual(JSON.parse(resolver.storage.get('clickflow-websites')), {});
});
test('Saved sites, familiar names, tabs and visible links share destination resolution', async () => {
  const resolver = await setup({ 'support portal': 'https://support.example.test/team' });
  const signal = new AbortController().signal;
  for (const [task, tabs, links, expected] of [
    ['Open Support Portal', [], [], 'https://support.example.test/team'],
    ['Open Gmail', [], [], 'https://mail.google.com/'],
    ['Go back to the dashboard tab', [{title:'Dashboard', url:'https://dash.example.test/'}], [], 'https://dash.example.test/'],
    ['Open the help link', [], [{label:'Help',url:'https://docs.example.test/help'}], 'https://docs.example.test/help'],
  ]) assert.equal((await resolver.resolve(resolver.intent(task), tabs, links, signal)).url, expected);
});
