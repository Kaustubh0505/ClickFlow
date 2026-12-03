/* Shared strict command parser. No generated JavaScript is evaluated. */
(() => {
  'use strict';
  const recoveryActions = Object.freeze(['waitForPage', 'findControl', 'back']);
  const supportedActions = Object.freeze(['type', 'fill', 'clear', 'appendText', 'setValue', 'choose', 'scrollIn', 'click', 'doubleClick', 'focus', 'selectText', 'check', 'uncheck', 'selectOption', 'hover', 'scroll', 'waitFor', 'press', 'uploadFile', 'switchTab', 'openTab', ...recoveryActions]);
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
      const two = ['type', 'fill', 'appendText', 'setValue', 'selectOption', 'scroll', 'uploadFile'].includes(action);
      const count = action === 'back' ? 0 : action === 'waitForPage' ? 2 : ['findControl', 'scrollIn'].includes(action) || (action === 'waitFor' && args.length !== 1) ? 3 : two ? 2 : 1;
      if (args.length !== count) throw new Error(`relay.${action} requires ${count} arguments.`);
      const command = { action };
      if (action === 'back') {
        // The runtime binds Back to an observed entry in the current tab.
      } else if (action === 'waitForPage') {
        if (!['changed', 'settled', 'overlayGone'].includes(args[0]) || !Number.isInteger(args[1]) || args[1] < 500 || args[1] > 5000) throw new Error('Invalid page wait condition or timeout.');
        [command.condition, command.timeout] = args;
      } else if (action === 'findControl') {
        if (typeof args[0] !== 'string' || !args[0].trim() || args[0].length > 160 || typeof args[1] !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(args[1]) || !Number.isInteger(args[2]) || args[2] < 0 || args[2] > 3) throw new Error('Find requires an exact accessible name, role, and up to three scrolls.');
        [command.name, command.role, command.maxScrolls] = args;
      } else if (action === 'switchTab') {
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
          if (action === 'uploadFile') {
            if (!/^f[1-4]$/.test(args[1])) throw new Error('Use a current task attachment ID.');
            command.fileId = args[1];
          } else command.text = args[1];
        }
      }
      commands.push(Object.freeze(command));
      if (commands.length > 10) throw new Error('A script can contain at most ten commands.');
      offset = statement.lastIndex;
    }
    if (commands.some((c, i) => (['click', 'doubleClick', 'scroll', 'switchTab', 'openTab', ...recoveryActions].includes(c.action) || (c.action === 'press' && c.key === 'ENTER')) && i !== commands.length - 1)) throw new Error('Context-changing commands must be final: obtain a fresh snapshot afterward.');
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
  function validPlan(steps) {
    return Array.isArray(steps) && steps.length <= 20 && steps.every(step =>
      step && Object.keys(step).sort().join(',') === 'goal,success' &&
      [step.goal, step.success].every(text => typeof text === 'string' && text.trim() && text.length <= 240));
  }
  function parseWorkflow(value, initial, checking, remaining, effectObserved = true) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Include a workflow object alongside status, action and reason.');
    }
    if (Object.keys(value).some(key => !['remaining', 'advance', 'verification', 'choices'].includes(key))) {
      throw new Error('Use only remaining, advance, verification and choices in workflow.');
    }
    if (typeof value.advance !== 'boolean') throw new Error('Set workflow.advance to a JSON boolean.');
    if (!['none', 'verified', 'unconfirmed'].includes(value.verification)) {
      throw new Error('Set workflow.verification to none, verified or unconfirmed.');
    }
    if (value.remaining !== undefined && !validPlan(value.remaining)) {
      throw new Error('Use up to 20 workflow.remaining entries with only nonempty goal and success strings of up to 240 characters each.');
    }
    if (initial && !value.remaining?.length) {
      throw new Error('The initial workflow requires a nonempty remaining plan with goal and success for each step.');
    }
    if (value.choices !== undefined && (!Array.isArray(value.choices) ||
        value.choices.length < 2 || value.choices.length > 5 ||
        value.choices.some(choice => typeof choice !== 'string' || !choice.trim() || choice.trim().length > 160) ||
        new Set(value.choices.map(choice => choice.trim().toLowerCase())).size !== value.choices.length)) {
      throw new Error('Use two to five distinct, concise options in workflow.choices.');
    }
    // The observation controls bookkeeping. Correcting it can never confirm an unsupported effect.
    const verification = !checking ? 'none' : effectObserved && value.verification === 'verified' ? 'verified' : 'unconfirmed';
    return { ...value, verification, advance: value.advance && verification === 'verified' && remaining > 0 };
  }
  function approvalPolicy(command, node, { label = '', requested = false, reason = '', missing = false, workflow = false } = {}) {
    if (missing) return { decision: 'ASK_USER' };
    const risk = workflow ? consequence(command, node) : classifyAction(command, node, label);
    const requestedReview = requested && (workflow ? canCommitAction(command) || command.action === 'uploadFile' : !isPreparation(command, node, label));
    if (workflow && requestedReview && (!risk || risk.category === 'submit')) {
      const category = classifyAction({ action: 'click' }, null, reason)?.category;
      if (category) return { decision: 'REQUIRE_APPROVAL', category, reason: 'Review the consequence before continuing.' };
    }
    if (risk) return { decision: 'REQUIRE_APPROVAL', ...risk };
    if (requestedReview) return { decision: 'REQUIRE_APPROVAL', category: 'action', reason: 'Review the consequence before continuing.' };
    return { decision: 'AUTO_EXECUTE' };
  }
  function consequence(command, node) {
    if (!canCommitAction(command) && command.action !== 'uploadFile') return null;
    const linked = attribute => (node?.getAttribute?.(attribute) || '').split(/\s+/).filter(Boolean)
      .map(id => node.getRootNode?.().getElementById?.(id)?.innerText || '').join(' ');
    const destination = node?.getAttribute?.('formaction') || node?.getAttribute?.('href') ||
      command.url || (submitsForm(command, node) ? node?.form?.getAttribute?.('action') : '');
    let targetPath = '';
    if (destination) {
      try { targetPath = decodeURIComponent(new URL(destination, 'https://local.invalid/').pathname); } catch {}
    }
    const effect = [linked('aria-describedby'), node?.getAttribute?.('title'), targetPath].filter(Boolean).join(' ');
    const commitment = effect.replace(/\b(places|sends|publishes|deletes)\b/gi, word => word.slice(0, -1))
      .replace(/\b(place|confirm) the (order|payment)\b/gi, '$1 $2');
    const category = classifyAction({ action: 'click' }, null, commitment)?.category;
    if (category) return { category, reason: 'The associated page details indicate a consequential action.' };
    if (submitsForm(command, node)) {
      const form = node.form;
      const method = node.getAttribute?.('formmethod') || form.method || 'get';
      const search = method.toLowerCase() === 'get' &&
        (form.getAttribute?.('role') === 'search' || Boolean(form.querySelector?.('input[type="search"]')));
      if (!search && method.toLowerCase() !== 'dialog') {
        return { category: 'submit', reason: 'This control submits the form.' };
      }
    }
    if (command.action === 'uploadFile' && !node?.form) {
      return { category: 'action', reason: 'Selecting a file here may transmit it immediately.' };
    }
    return null;
  }
  function parseDecision(response) {
    let value = response;
    if (typeof value === 'string') {
      if (value.length > 32000) throw new Error('LLM response is too large.');
      try { value = JSON.parse(value); } catch { throw new Error('Expected a JSON step decision.'); }
    }
    const requestingDestination = value?.status === 'needs_destination';
    const hasBlockKind = value?.blockKind !== undefined;
    const keys = requestingDestination ? 'action,destination,reason,status' : hasBlockKind ? 'action,blockKind,reason,status' : 'action,reason,status';
    if (hasBlockKind && (value.status !== 'blocked' || !['missing_context', 'missing_information'].includes(value.blockKind))) throw new Error('Invalid blocked reason category.');
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== keys || !['continue', 'needs_confirmation', 'done', 'blocked', 'needs_destination'].includes(value.status) || typeof value.action !== 'string' || typeof value.reason !== 'string' || value.reason.length > 500) throw new Error('Invalid ClickFlow decision fields.');
    const commands = value.action ? parse(value.action) : [];
    if (['continue', 'needs_confirmation'].includes(value.status) ? commands.length !== 1 : value.action !== '') throw new Error('Expected exactly one command for an action and an empty action for other decisions.');
    if (['blocked', 'needs_confirmation', 'needs_destination'].includes(value.status) && !value.reason.trim()) throw new Error(`${value.status} requires a reason.`);
    let destination;
    if (requestingDestination) {
      const candidate = value.destination;
      if (!candidate || Object.keys(candidate).sort().join(',') !== 'name,url' || typeof candidate.name !== 'string' || !candidate.name.trim() || candidate.name.length > 100 || typeof candidate.url !== 'string' || (candidate.url && !safeURL(candidate.url))) throw new Error('Invalid proposed website.');
      destination = { name: candidate.name.trim(), url: candidate.url ? safeURL(candidate.url) : '' };
    }
    return Object.freeze({ status: value.status, action: value.action, reason: value.reason, commands: Object.freeze(commands), ...(destination ? { destination } : {}), ...(hasBlockKind ? { blockKind: value.blockKind } : {}) });
  }
  function validateClarification(decision) {
    if (decision.status !== 'blocked' || decision.blockKind !== 'missing_information') return;
    const question = decision.reason.trim();
    const asksForWebsite = /^(?:which|what) (?:[\w-]+ ){0,3}(?:website|site|url|tab|app|service) (?:should|can) (?:i|clickflow) (?:open|visit|use|switch to)\b/i.test(question);
    if (asksForWebsite || !question.endsWith('?') || question.slice(0, -1).includes('?') || /[\r\n]/.test(question)) {
      throw new Error('Ask one direct question for a missing task detail. Use needs_destination when another website is needed.');
    }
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
  function canCommitAction(command) {
    return ['click', 'doubleClick', 'check', 'uncheck', 'choose', 'setValue', 'openTab'].includes(command.action) ||
      (command.action === 'press' && command.key === 'ENTER');
  }
  function submitsForm(command, node) {
    if (!node?.form) return false;
    const activate = ['click', 'doubleClick'].includes(command.action) || (command.action === 'press' && command.key === 'ENTER');
    const submitControl = (node.localName === 'button' && node.type === 'submit') ||
      (node.localName === 'input' && ['submit', 'image'].includes(node.type));
    const enterInField = command.action === 'press' && command.key === 'ENTER' &&
      (node.localName === 'textarea' || (node.localName === 'input' && ['text', 'search', 'email', 'url', 'tel'].includes(node.type)));
    return (activate && submitControl) || enterInField;
  }
  function isPreparation(command, node, label = '') {
    if (!canCommitAction(command)) return true;
    if (submitsForm(command, node)) {
      const form = node.form;
      const submit = form.querySelector?.('button[type="submit"],button:not([type]),input[type="submit"]');
      const submitLabel = submit?.getAttribute?.('aria-label') || submit?.value || submit?.textContent || '';
      return form.getAttribute?.('role') === 'search' ||
        /^(?:search|find)$/i.test((submitLabel || label).trim()) ||
        (command.action === 'press' && node.type === 'search');
    }
    if (!['click', 'doubleClick'].includes(command.action) && !(command.action === 'press' && command.key === 'ENTER')) return false;
    if (command.action === 'click' && !node?.hasAttribute?.('href') && !node?.hasAttribute?.('formaction')) {
      const role = node?.getAttribute?.('role')?.trim().split(/\s+/)[0];
      if (role === 'option' || (role === 'combobox' && ['input', 'select'].includes(node.localName))) return true;
    }
    return /^(?:compose|new (?:message|email|draft)|reply(?: all)?|forward|edit(?: draft)?|preview(?: draft)?|next(?: step)?|back|previous(?: step)?|review(?: (?:order|details|draft|message))?|add to cart|search|find)$/i.test(label.trim());
  }
  function classifyAction(command, node, label = '') {
    if (!canCommitAction(command)) return null;
    const submits = submitsForm(command, node);
    const form = node?.form;
    let destination = command.url || node?.getAttribute?.('formaction') || node?.getAttribute?.('href') || (submits ? form?.getAttribute?.('action') : '') || '';
    try { const url = new URL(destination, 'https://local.invalid/'); destination = decodeURIComponent(url.pathname + url.hash); } catch { destination = ''; }
    const words = `${label} ${node?.getAttribute?.('aria-label') || ''} ${destination}`.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_/\-]+/g, ' ').toLowerCase();
    for (const [category, expression] of [
      ['delete', /\b(delete|remove|erase|discard|destroy|purge)\b/],
      ['purchase', /\b(buy|purchase|pay|checkout|subscribe|transfer)\b|\b(place|confirm)\s+(order|payment)\b/],
      ['publish', /\b(publish|post|share)\b/],
      ['send', /\bsend\b/],
    ]) if (expression.test(words)) return { category, reason: `This action may ${category === 'purchase' ? 'make a purchase or payment' : category === 'delete' ? 'delete content' : category === 'publish' ? 'publish or share content' : 'send a message'}.` };
    const name = (label || node?.getAttribute?.('aria-label') || '').trim();
    const explicitSubmit = (['click', 'doubleClick'].includes(command.action) || command.action === 'press') && /^(?:submit(?: (?:form|application|request|response))?|save changes)$/i.test(name);
    return explicitSubmit || (submits && !isPreparation(command, node, name))
      ? { category: 'submit', reason: 'This action submits the current form or commits its changes.' } : null;
  }
  function progressLabel(command, target, completed = false) {
    const name = /^\w+\s+("(?:[^"\\]|\\.)*")/.exec(target || '')?.[1];
    const field = name ? name.slice(1, -1) : (target || 'page').split(' · ')[0].slice(0, 80);
    const verbs = { click: ['Clicking', 'Clicked'], doubleClick: ['Double-clicking', 'Double-clicked'],
      type: ['Typing in', 'Edited'], fill: ['Filling', 'Filled'], appendText: ['Adding text to', 'Edited'],
      clear: ['Clearing', 'Cleared'], setValue: ['Setting', 'Set'], choose: ['Selecting', 'Selected'],
      uploadFile: ['Attaching to', 'Selected file in'], press: ['Pressing', 'Pressed'], focus: ['Focusing', 'Focused'], selectText: ['Selecting text in', 'Selected text in'],
      check: ['Checking', 'Checked'], uncheck: ['Unchecking', 'Unchecked'], selectOption: ['Selecting in', 'Selected in'],
      hover: ['Hovering over', 'Hovered over'], scroll: ['Scrolling', 'Scrolled'], scrollIn: ['Scrolling', 'Scrolled'],
      waitFor: ['Waiting for', 'Checked'], switchTab: ['Switching to', 'Switched to'], openTab: ['Opening', 'Opened'] };
    if (['waitForPage', 'findControl', 'back'].includes(command.action)) {
      if (command.outcome === 'unconfirmed') return 'Navigation or recovery outcome unconfirmed';
      if (completed && target) return target;
      return ({ waitForPage: 'Waiting for page', findControl: `Finding ${command.name}`, back: 'Going back' })[command.action];
    }
    const verb = verbs[command.action]?.[completed ? 1 : 0] || 'Action on';
    if (command.outcome === 'unconfirmed' || command.verification === 'unconfirmed') return `Outcome unconfirmed · ${field}`;
    if (completed && target?.endsWith(' · scroll did not move')) return `Scroll position unchanged · ${field}`;
    return `${verb} ${command.action === 'press' ? command.key : field}` + (command.editVerified || command.verification === 'verified' ? ' · verified' : '');
  }
  function displayMessage(text, fallback) {
    return /\brelay\s*\.\s*[a-zA-Z]/i.test(text || '') ? fallback : text || '';
  }
  globalThis.RelayScript = Object.freeze({ displayMessage, progressLabel, validPlan, parseWorkflow, validateClarification, approvalPolicy, classifyAction, isPreparation, safeURL, taskURLs, validateBrowserActions, recoveryActions, references, validateReferences, parseDecision, parseResponse, parse, supportedActions, supportedKeys, maxCommands: 10 });
})();
