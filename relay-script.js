/* Shared strict command parser. No generated JavaScript is evaluated. */
(() => {
  'use strict';
  const supportedActions = Object.freeze(['type', 'fill', 'clear', 'appendText', 'setValue', 'choose', 'scrollIn', 'click', 'doubleClick', 'focus', 'selectText', 'check', 'uncheck', 'selectOption', 'hover', 'scroll', 'waitFor', 'press', 'switchTab', 'openTab']);
  const supportedKeys = Object.freeze(['ENTER', 'TAB', 'SHIFT+TAB', 'ESC', 'BACKSPACE', 'DELETE', 'ARROWDOWN', 'ARROWUP', 'ARROWLEFT', 'ARROWRIGHT', 'CTRL+A', 'META+A']);
  function parse(script) {
    if (typeof script !== 'string' || !script.trim() || script.length > 4000) throw new Error('Expected a nonempty ClickFlow script of at most 4,000 characters.');
    const commands = [];
    const statement = /\s*relay\.([A-Za-z]+)\s*\(\s*((?:"(?:[^"\\\x00-\x1f]|\\[^\r\n])*"|[0-9]+)(?:\s*,\s*(?:"(?:[^"\\\x00-\x1f]|\\[^\r\n])*"|[0-9]+))*)?\s*\)\s*;/y;
    let offset = 0;
    while (offset < script.length) {
      if (!script.slice(offset).trim()) break;
      statement.lastIndex = offset;
      const match = statement.exec(script);
      if (!match) throw new Error('Invalid ClickFlow command syntax. Use raw relay commands with JSON-quoted arguments and semicolons.');
      const action = match[1];
      if (!supportedActions.includes(action)) throw new Error(`relay.${action} is not implemented by this executor.`);
      let args;
      try { args = JSON.parse('[' + (match[2] || '') + ']'); } catch { throw new Error('Command arguments must use valid JSON quoting.'); }
      const two = ['type', 'fill', 'appendText', 'setValue', 'selectOption', 'scroll'].includes(action);
      const count = action === 'scrollIn' || (action === 'waitFor' && args.length !== 1) ? 3 : two ? 2 : 1;
      if (args.length !== count) throw new Error(`relay.${action} requires ${count} arguments.`);
      const command = { action };
      if (action === 'switchTab') {
        if (typeof args[0] !== 'string' || !/^t[1-9]\d*$/.test(args[0])) throw new Error('Invalid current tab reference.');
        command.tabRef = args[0];
      } else if (action === 'openTab') {
        command.url = safeURL(args[0]);
        if (!command.url) throw new Error('openTab requires an HTTP(S) URL without credentials, up to 2,048 characters.');
      } else if (action === 'scroll') {
        if (!['up', 'down'].includes(args[0]) || !Number.isInteger(args[1]) || args[1] < 100 || args[1] > 1500) throw new Error('Scroll requires up/down and an integer distance between 100 and 1500.');
        command.direction = args[0]; command.distance = args[1];
      } else if (action === 'press') {
        if (!supportedKeys.includes(args[0])) throw new Error(`Unsupported key: ${args[0]}.`);
        command.key = args[0];
      } else {
        if (typeof args[0] !== 'string' || !/^e[1-9]\d*$/.test(args[0])) throw new Error('Invalid snapshot element ID.');
        command.id = args[0];
        if (action === 'scrollIn') {
          if (!['up', 'down', 'left', 'right'].includes(args[1]) || !Number.isInteger(args[2]) || args[2] < 100 || args[2] > 1500) throw new Error('Invalid scroll direction or distance.');
          command.direction = args[1]; command.distance = args[2];
        }
        if (action === 'waitFor' && count === 3) {
          if (!['enabled', 'checked', 'unchecked', 'selected', 'expanded', 'collapsed', 'empty', 'filled'].includes(args[1]) || !Number.isInteger(args[2]) || args[2] < 500 || args[2] > 5000) throw new Error('Invalid wait condition or timeout.');
          command.condition = args[1]; command.timeout = args[2];
        }
        if (two) {
          if (typeof args[1] !== 'string' || args[1].length > 2000) throw new Error('Text arguments must be strings of at most 2,000 characters.');
          command.text = args[1];
        }
      }
      commands.push(Object.freeze(command));
      if (commands.length > 10) throw new Error('A script can contain at most ten commands.');
      offset = statement.lastIndex;
    }
    if (commands.some((c, i) => (['click', 'doubleClick', 'scroll', 'switchTab', 'openTab'].includes(c.action) || (c.action === 'press' && c.key === 'ENTER')) && i !== commands.length - 1)) throw new Error('Context-changing commands must be final: obtain a fresh snapshot afterward.');
    return Object.freeze(commands);
  }
  function parseResponse(response) {
    let value;
    if (typeof response === 'string') {
      if (response.length > 32000) throw new Error('LLM response is too large.');
      try { value = JSON.parse(response); } catch { throw new Error('LLM must return a JSON object with an action string.'); }
    } else value = response;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || typeof value.action !== 'string') throw new Error('Expected exactly {"action":"ClickFlow commands"}.');
    if (!value.action.trim()) return Object.freeze({ action: '', commands: Object.freeze([]) });
    return Object.freeze({ action: value.action, commands: parse(value.action) });
  }
  function parseDecision(response) {
    let value = response;
    if (typeof value === 'string') {
      if (value.length > 32000) throw new Error('LLM response is too large.');
      try { value = JSON.parse(value); } catch { throw new Error('Expected a JSON step decision.'); }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'action,reason,status' || !['continue', 'needs_confirmation', 'done', 'blocked'].includes(value.status) || typeof value.action !== 'string' || typeof value.reason !== 'string' || value.reason.length > 500) throw new Error('Expected {status, action, reason} with a valid status and a reason of at most 500 characters.');
    const commands = value.action ? parse(value.action) : [];
    if (['continue', 'needs_confirmation'].includes(value.status) ? commands.length !== 1 : value.action !== '') throw new Error('continue/needs_confirmation require exactly one command; done/blocked require an empty action.');
    if (['blocked', 'needs_confirmation'].includes(value.status) && !value.reason.trim()) throw new Error(`${value.status} requires a reason.`);
    return Object.freeze({ status: value.status, action: value.action, reason: value.reason, commands: Object.freeze(commands) });
  }
  function references(snapshotText) {
    return Array.from(snapshotText.matchAll(/^\[(e[1-9]\d*)\] /gm), (match) => match[1]);
  }
  function validateReferences(commands, snapshotText) {
    const available = new Set(references(snapshotText));
    for (const command of commands) if (command.id && !available.has(command.id)) {
      const error = new Error(`Reference ${command.id} was not present in the current snapshot.`);
      error.code = 'UNKNOWN_REFERENCE'; throw error;
    }
  }
  function safeURL(value) {
    if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value)) return null;
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048 ? url.href : null; } catch { return null; }
  }
  function taskURLs(task) {
    return [...new Set((task.match(/https?:\/\/[^\s<>"']+/g) || []).map(safeURL).filter(Boolean))].slice(0, 50);
  }
  function validateBrowserActions(commands, context) {
    for (const command of commands) {
      if (!['switchTab', 'openTab'].includes(command.action)) continue;
      if (!context.tabs?.length) throw Object.assign(new Error('Tab actions are not enabled.'), { code: 'UNSUPPORTED_ACTION' });
      if (command.action === 'switchTab' && !context.tabs.some((tab) => tab.ref === command.tabRef)) throw Object.assign(new Error('Tab reference was not present in the current inventory.'), { code: 'UNKNOWN_TAB' });
      if (command.action === 'openTab' && !context.navigationTargets?.includes(command.url)) throw Object.assign(new Error('URL was not supplied by the task or current captured links.'), { code: 'TAB_UNAVAILABLE' });
    }
  }
  function classifyAction(command, node, label = '') {
    if (!['click', 'doubleClick', 'check', 'uncheck', 'choose', 'setValue', 'openTab'].includes(command.action) && !(command.action === 'press' && command.key === 'ENTER')) return null;
    const form = node?.form;
    let destination = command.url || node?.getAttribute?.('formaction') || node?.getAttribute?.('href') || form?.getAttribute?.('action') || '';
    try { const url = new URL(destination, 'https://local.invalid/'); destination = decodeURIComponent(url.pathname + url.hash); } catch { destination = ''; }
    const words = `${label} ${node?.getAttribute?.('aria-label') || ''} ${destination}`.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_/\-]+/g, ' ').toLowerCase();
    for (const [category, expression] of [
      ['delete', /\b(delete|remove|erase|discard|destroy|purge)\b/],
      ['purchase', /\b(buy|purchase|pay|checkout|subscribe|transfer)\b|\b(place|confirm)\s+(order|payment)\b/],
      ['publish', /\b(publish|post|share)\b/],
      ['send', /\b(send|email|reply|forward)\b/],
    ]) if (expression.test(words)) return { category, reason: `This action may ${category === 'purchase' ? 'make a purchase or payment' : category === 'delete' ? 'delete content' : category === 'publish' ? 'publish or share content' : 'send a message'}.` };
    const submits = form && ((command.action === 'press' && command.key === 'ENTER') || (node?.localName === 'button' && node.type === 'submit') || (node?.localName === 'input' && ['submit', 'image'].includes(node.type)));
    const submitControl = form?.querySelector?.('button[type="submit"],button:not([type]),input[type="submit"]');
    const submitLabel = submitControl?.getAttribute?.('aria-label') || submitControl?.value || submitControl?.textContent || '';
    const search = form && (form.getAttribute?.('role') === 'search' || Boolean(form.querySelector?.('input[type="search"],[role="searchbox"]')) || /\b(search|find)\b/i.test(`${label} ${submitLabel}`));
    return submits && !search ? { category: 'submit', reason: 'This action submits the current form.' } : null;
  }
  globalThis.RelayScript = Object.freeze({ classifyAction, safeURL, taskURLs, validateBrowserActions, references, validateReferences, parseDecision, parseResponse, parse, supportedActions, supportedKeys, maxCommands: 10 });
})();
