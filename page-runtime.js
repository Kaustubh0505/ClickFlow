/* Injected in Chrome's isolated world, never the website's main JS world. */
(() => {
  'use strict';
  if (globalThis.RelayPage) return;
  let retained = null;
  const controlLine = (text, id) => text.split('\n').find((line) => line.startsWith(`[${id}] `));
  // Typing is expected to change empty/filled; other role/name/state changes invalidate a target.
  const identity = (line) => line?.replace(/^\[e\d+\] /, '').replace(/\s(?:empty|filled)(?=\s|$)/g, '');
  const failure = (code, message) => Object.assign(new Error(message), { code });
  function capture(step = 1) {
    const snapshot = globalThis.RelayDOM.capture();
    const snapshotId = crypto.randomUUID();
    retained = { snapshotId, snapshot, href: location.href, commands: null, next: 0, finished: false };
    console.log(`[ClickFlow step ${step}] Filtered DOM snapshot:\n` + snapshot.text);
    console.log(`[ClickFlow step ${step}] DOM diagnostics:`, snapshot.stats);
    return { snapshotId, snapshotText: snapshot.text, stats: snapshot.stats, viewState: viewState(snapshotId), url: location.href, focusedTarget: document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || document.activeElement?.tagName || '' };
  }
  function viewState(snapshotId) {
    session(snapshotId);
    return { url: location.href, width: innerWidth, height: innerHeight, x: scrollX, y: scrollY, scale: visualViewport?.scale || 1, visualX: visualViewport?.offsetLeft || 0, visualY: visualViewport?.offsetTop || 0 };
  }
  function session(snapshotId) {
    if (document.visibilityState !== 'visible') throw new Error('Target tab is no longer visible. Start a new task.');
    if (!retained || retained.snapshotId !== snapshotId || retained.href !== location.href || retained.finished) throw failure('SNAPSHOT_CHANGED', 'The page or snapshot changed.');
    return retained;
  }
  function target(run, command) {
    if (!controlLine(run.snapshot.text, command.id)) throw failure('UNKNOWN_REFERENCE', `Reference ${command.id} was not present in the captured snapshot.`);
    const node = run.snapshot.getElement(command.id);
    if (!node) throw failure('DETACHED_TARGET', `Target ${command.id} was captured but has since been detached.`);
    const fresh = globalThis.RelayDOM.capture();
    let freshId = null;
    for (let i = 1; i <= fresh.stats.includedControls; i++) {
      if (fresh.getElement(`e${i}`) === node) { freshId = `e${i}`; break; }
    }
    if (!freshId || identity(controlLine(fresh.text, freshId)) !== identity(controlLine(run.snapshot.text, command.id))) throw failure('TARGET_CHANGED', `Target ${command.id} changed or is no longer visible.`);
    if (node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true') throw new Error(`Target ${command.id} is disabled.`);
    if (['type', 'fill', 'clear', 'selectText'].includes(command.action)) {
      const supported = node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && ['text', 'search', 'email', 'url', 'tel'].includes(node.type));
      if (!supported || node.readOnly || node.getAttribute('aria-readonly') === 'true') throw new Error(`Target ${command.id} is not a supported editable text field.`);
    } else if (['check', 'uncheck'].includes(command.action)) {
      if (!(node instanceof HTMLInputElement) || node.type !== 'checkbox') throw new Error('check/uncheck require a native checkbox.');
    } else if (command.action === 'selectOption') {
      if (!(node instanceof HTMLSelectElement) || !Array.from(node.options).some((option) => !option.disabled && !option.closest('optgroup[disabled]') && (option.value === command.text || option.label === command.text))) throw new Error('The requested native dropdown option is unavailable.');
    } else if (['click', 'doubleClick'].includes(command.action) && typeof node.click !== 'function') throw new Error(`Target ${command.id} cannot be clicked.`);
    return node;
  }
  function validate(snapshotId, script) {
    const run = session(snapshotId);
    const commands = globalThis.RelayScript.parse(script);
    // Resolve and validate the WHOLE batch before the first write.
    for (const command of commands) if (command.id) target(run, command);
    run.commands = commands;
    return { count: commands.length };
  }
  function execute(snapshotId, index) {
    const before = retained?.next;
    try { return executeCommand(snapshotId, index); }
    catch (error) { error.dispatched = retained?.next !== before; throw error; }
  }
  function executeCommand(snapshotId, index) {
    const run = session(snapshotId);
    if (!run.commands || index !== run.next) throw new Error('Invalid or repeated command sequence.');
    const command = run.commands[index];
    const node = command.id ? target(run, command) : null;
    // Consume before dispatch: a handler may navigate or throw; a command is never retried.
    run.next++;
    if (run.next === run.commands.length) run.finished = true;
    if (['type', 'fill', 'clear'].includes(command.action)) {
      node.focus();
      target(run, command); // A focus handler may replace, hide or disable the control.
      const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, command.action === 'clear' ? '' : command.text);
      node.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: command.text }));
      node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else if (command.action === 'click') node.click();
    else if (command.action === 'doubleClick') {
      node.click(); node.click(); node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true, detail: 2 }));
    } else if (command.action === 'focus' || command.action === 'selectText') {
      node.focus(); target(run, command);
      if (command.action === 'selectText') node.select();
    } else if (['check', 'uncheck'].includes(command.action)) {
      if (node.checked !== (command.action === 'check')) node.click();
    } else if (command.action === 'selectOption') {
      const matches = Array.from(node.options).filter((option) => !option.disabled && !option.closest('optgroup[disabled]') && (option.value === command.text || option.label === command.text));
      if (matches.length !== 1) throw new Error('Dropdown option is ambiguous.');
      node.value = matches[0].value;
      node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else if (command.action === 'hover') {
      for (const type of ['mouseover', 'mousemove']) node.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    } else if (command.action === 'scroll') {
      window.scrollBy({ top: command.direction === 'down' ? command.distance : -command.distance, behavior: 'instant' });
    } else if (command.action === 'press') press(run, command.key);
    // waitFor asserts the referenced element is visible and available in this snapshot.

    return { index, action: command.action, id: command.id, dispatched: true };
  }
  function press(run, key) {
    let node = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    const id = Array.from({ length: run.snapshot.stats.includedControls }, (_, index) => `e${index + 1}`).find((ref) => run.snapshot.getElement(ref) === node);
    if (!id) throw new Error('Focus an element from the snapshot before using press.');
    target(run, { action: 'focus', id });
    const editable = node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && ['text', 'search', 'email', 'url', 'tel'].includes(node.type));
    if (editable && (node.readOnly || node.getAttribute('aria-readonly') === 'true')) throw new Error('Focused field is readonly.');
    if (key === 'CTRL+A' || key === 'META+A') { if (!editable) throw new Error('Select-all requires an editable text field.'); node.select(); return; }
    if (key === 'TAB' || key === 'SHIFT+TAB') {
      const fresh = RelayDOM.capture();
      const focusable = Array.from({ length: fresh.stats.includedControls }, (_, index) => fresh.getElement(`e${index + 1}`)).filter((el) => el && el.tabIndex >= 0 && !el.matches(':disabled'));
      const current = focusable.indexOf(node);
      if (!focusable.length || current < 0) throw new Error('No supported focus target.');
      focusable[(current + (key === 'TAB' ? 1 : -1) + focusable.length) % focusable.length].focus(); return;
    }
    const names = { ENTER: 'Enter', ESC: 'Escape', BACKSPACE: 'Backspace', DELETE: 'Delete', ARROWDOWN: 'ArrowDown', ARROWUP: 'ArrowUp', ARROWLEFT: 'ArrowLeft', ARROWRIGHT: 'ArrowRight' };
    const allowed = node.dispatchEvent(new KeyboardEvent('keydown', { key: names[key], bubbles: true, composed: true, cancelable: true }));
    if (allowed && key === 'ENTER') {
      target(run, { action: 'focus', id });
      if (editable && node.form) node.form.requestSubmit();
      else if (node.matches('button,a[href],input[type=submit]')) node.click();
      else throw new Error('ENTER has no supported default action on this element.');
    } else if (allowed && editable && ['BACKSPACE', 'DELETE', 'ARROWLEFT', 'ARROWRIGHT', 'ARROWUP', 'ARROWDOWN'].includes(key)) {
      const start = node.selectionStart, end = node.selectionEnd;
      if (start === null || end === null) throw new Error('This input does not support text selection.');
      if (key === 'BACKSPACE' || key === 'DELETE') {
        const from = start === end && key === 'BACKSPACE' ? Math.max(0, start - 1) : start;
        const to = start === end && key === 'DELETE' ? Math.min(node.value.length, end + 1) : end;
        node.setRangeText('', from, to, 'end'); node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      } else {
        const position = key === 'ARROWUP' ? 0 : key === 'ARROWDOWN' ? node.value.length : key === 'ARROWLEFT' ? Math.max(0, start - 1) : Math.min(node.value.length, end + 1);
        node.setSelectionRange(position, position);
      }
    }
    node.dispatchEvent(new KeyboardEvent('keyup', { key: names[key], bubbles: true, composed: true }));
  }
  function logResponse(text, step = 1) {
    console.log(`[ClickFlow step ${step}] Raw LLM response:\n` + text);
  }
  function settle() {
    return new Promise((resolve) => {
      const start = performance.now();
      let lastMutation = start;
      const observed = new WeakSet();
      // ClickFlow operates in an isolated world and inserts no page markup. Logs,
      // snapshot registries, and observers therefore do not trigger this observer.
      const observe = (root) => {
        if (!observed.has(root)) {
          observed.add(root);
          observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
        }
        for (const node of root.querySelectorAll('*')) if (node.shadowRoot) observe(node.shadowRoot);
      };
      const observer = new MutationObserver(() => { lastMutation = performance.now(); observe(document); });
      observe(document);
      const timer = setInterval(() => {
        const now = performance.now();
        if ((now - start >= 500 && now - lastMutation >= 300) || now - start >= 2000) {
          clearInterval(timer); observer.disconnect(); resolve();
        }
      }, 50);
    });
  }
  globalThis.RelayPage = Object.freeze({ capture, validate, execute, logResponse, settle, viewState });
})();
