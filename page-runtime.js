/* Injected in Chrome's isolated world, never the website's main JS world. */
(() => {
  'use strict';
  if (globalThis.RelayPage) return;
  let retained = null;
  const ownUI = node => Boolean(globalThis.ClickFlowPageUI?.owns?.(node));
  const pageFocus = () => globalThis.ClickFlowPageUI?.activeElement?.() || document.activeElement;
  const controlLine = (text, id) => text.split('\n').find((line) => line.startsWith(`[${id}] `));
  // Typing is expected to change empty/filled; other role/name/state changes invalidate a target.
  const identity = (line) => line?.replace(/^\[e\d+\] /, '').replace(/\s(?:empty|filled)(?=\s|$)/g, '');
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const confirmationChanged = () => failure('CONFIRMATION_CHANGED', 'Page or details changed—review again in a new task.');
  function clearConfirmation(snapshotId) {
    if (snapshotId && retained?.snapshotId !== snapshotId) return;
    if (retained?.approval) { clearTimeout(retained.approval.timer); retained.approval = null; }
  }
  function capture(step = 1) {
    clearConfirmation();
    const captureDOM = () => globalThis.RelayDOM.capture();
    const snapshot = globalThis.ClickFlowPageUI?.captureWithoutUI?.(captureDOM) ?? captureDOM();
    const snapshotId = crypto.randomUUID();
    retained = { snapshotId, snapshot, href: location.href, commands: null, next: 0, finished: false, edits: new Map() };
    retained.navigationTargets = [];
    for (let i = 1; i <= snapshot.stats.includedControls && retained.navigationTargets.length < 50; i++) {
      const elementRef = `e${i}`, node = snapshot.getElement(elementRef);
      const url = node?.localName === 'a' ? RelayScript.safeURL(node.href) : null;
      if (url) retained.navigationTargets.push({ elementRef, url, label: node.getAttribute('aria-label') || node.textContent.trim().slice(0, 160) });
    }
    console.log(`[ClickFlow step ${step}] Filtered DOM snapshot:\n` + snapshot.text);
    console.log(`[ClickFlow step ${step}] DOM diagnostics:`, snapshot.stats);
    const focus = pageFocus();
    return { snapshotId, snapshotText: snapshot.text, navigationTargets: retained.navigationTargets, stats: snapshot.stats, viewState: viewState(snapshotId), url: location.href, focusedTarget: focus?.getAttribute('aria-label') || focus?.id || focus?.tagName || '' };
  }
  function viewState(snapshotId, checkCapture = false) {
    session(snapshotId);
    if (checkCapture && globalThis.ClickFlowPageUI?.concealed?.() === false) throw new Error('The launcher became visible during capture.');
    return { url: location.href, width: innerWidth, height: innerHeight, x: scrollX, y: scrollY, scale: visualViewport?.scale || 1, visualX: visualViewport?.offsetLeft || 0, visualY: visualViewport?.offsetTop || 0 };
  }
  function session(snapshotId) {
    if (document.visibilityState !== 'visible') throw new Error('Target tab is no longer visible. Start a new task.');
    if (!retained || retained.snapshotId !== snapshotId || retained.href !== location.href || retained.finished) throw failure('SNAPSHOT_CHANGED', 'The page or snapshot changed.');
    return retained;
  }
  function target(run, command, afterFocus = false) {
    if (!controlLine(run.snapshot.text, command.id)) throw failure('UNKNOWN_REFERENCE', `Reference ${command.id} was not present in the captured snapshot.`);
    const node = run.snapshot.getElement(command.id);
    if (!node) throw failure('DETACHED_TARGET', `Target ${command.id} was captured but has since been detached.`);
    const fresh = globalThis.RelayDOM.capture();
    let freshId = null;
    for (let i = 1; i <= fresh.stats.includedControls; i++) {
      if (fresh.getElement(`e${i}`) === node) { freshId = `e${i}`; break; }
    }
    const comparable = (line) => afterFocus ? identity(line)?.replace(/\s(?:expanded|collapsed)(?=\s|$)/g, '') : identity(line);
    const localIdentity = Boolean(run.snapshot.getControlIdentity && fresh.getControlIdentity);
    const originalIdentity = localIdentity ? run.snapshot.getControlIdentity(command.id, { ignoreExpansion: afterFocus }) : controlLine(run.snapshot.text, command.id);
    const freshIdentity = localIdentity ? fresh.getControlIdentity(node, { ignoreExpansion: afterFocus }) : freshId && controlLine(fresh.text, freshId);
    const waiting = command.action === 'waitFor' && command.condition;
    if (waiting) {
      const condition = command.condition;
      const supported = condition === 'enabled' || (['checked', 'unchecked'].includes(condition) && (node.matches('input[type=checkbox],input[type=radio]') || node.hasAttribute('aria-checked'))) || (condition === 'selected' && (node.localName === 'option' || node.hasAttribute('aria-selected'))) || (['expanded', 'collapsed'].includes(condition) && node.hasAttribute('aria-expanded')) || (['empty', 'filled'].includes(condition) && ['native', 'numeric', 'contenteditable'].includes(RelayDOM.getCapabilities(node).editor));
      if (!supported) throw failure('UNSUPPORTED_ACTION', 'This target cannot expose the requested wait condition.');
    }
    const same = waiting ? freshId && fresh.getWaitIdentity(freshId) === run.snapshot.getWaitIdentity(command.id) : localIdentity ? freshIdentity === originalIdentity : comparable(freshIdentity) === comparable(originalIdentity);
    if (!freshIdentity || !same) throw failure('TARGET_CHANGED', `Target ${command.id} changed or is no longer visible.`);
    if (!waiting && (node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true')) throw new Error(`Target ${command.id} is disabled.`);
    if (['type', 'fill', 'clear', 'selectText', 'appendText', 'setValue', 'choose', 'scrollIn'].includes(command.action)) {
      const capabilities = RelayDOM.getCapabilities(node);
      if (capabilities.readonly) throw new Error(`Target ${command.id} is readonly.`);
      if (!capabilities.actions.includes(command.action)) throw failure('UNSUPPORTED_ACTION', `Target ${command.id} does not support ${command.action}. Use its advertised editing actions.`);
      if (command.action === 'setValue') numericValue(node, command.text);
      if (command.action === 'scrollIn' && !capabilities.directions.includes(command.direction)) throw failure('UNSUPPORTED_ACTION', 'This panel does not support the requested scrolling direction.');
    } else if (['check', 'uncheck'].includes(command.action)) {
      if (!(node instanceof HTMLInputElement) || node.type !== 'checkbox') throw new Error('check/uncheck require a native checkbox.');
    } else if (command.action === 'selectOption') {
      if (!(node instanceof HTMLSelectElement) || !Array.from(node.options).some((option) => !option.disabled && !option.closest('optgroup[disabled]') && (option.value === command.text || option.label === command.text))) throw new Error('The requested native dropdown option is unavailable.');
    } else if (['click', 'doubleClick'].includes(command.action) && typeof node.click !== 'function') throw new Error(`Target ${command.id} cannot be clicked.`);
    return node;
  }
  function focusedTarget(run) {
    let node = pageFocus();
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    for (let i = 1; i <= run.snapshot.stats.includedControls; i++) if (run.snapshot.getElement(`e${i}`) === node) return target(run, { action: 'focus', id: `e${i}` });
    throw failure('UNSUPPORTED_ACTION', 'Focus a current snapshot control before using the keyboard.');
  }
  function commandNode(run, command) { return command.id ? target(run, command) : command.action === 'press' ? focusedTarget(run) : null; }
  function targetLabel(run, node) {
    for (let i = 1; i <= run.snapshot.stats.includedControls; i++) if (run.snapshot.getElement(`e${i}`) === node) {
      const match = controlLine(run.snapshot.text, `e${i}`)?.match(/^\[e\d+\] \S+ ("(?:[^"\\]|\\.)*")/);
      if (match) return JSON.parse(match[1]);
    }
    return 'Page';
  }
  function actionRisk(run, command, node) {
    const detected = RelayScript.classifyAction(command, node, targetLabel(run, node));
    const risk = detected || (run.confirmationRequested ? { category: 'action', reason: 'The model requested review before this action.' } : null);
    if (risk && command.action === 'doubleClick') throw failure('CONFIRMATION_UNSUPPORTED', 'Consequential double-clicks are not supported. Use one activation.');
    return risk;
  }
  function confirmationScope(node) {
    if (node?.form) return node.form;
    for (let current = node; current; current = current.assignedSlot || current.parentElement || current.getRootNode()?.host) {
      if (current.matches?.('form,dialog,[role="dialog"],[role="alertdialog"]')) return current;
    }
    return document.body || document.documentElement;
  }
  function checkpoint(node, scope) {
    const nodes = [], text = [], seen = new Set(), stack = [scope, ...Array.from(scope.elements || [])];
    while (stack.length) {
      const current = stack.pop(); if (!current || seen.has(current) || ownUI(current)) continue; seen.add(current);
      if (current.nodeType === Node.TEXT_NODE) text.push(current.data);
      if (current.nodeType === 1) {
        nodes.push(current);
        if (current.shadowRoot) stack.push(current.shadowRoot);
      }
      stack.push(...Array.from(current.childNodes || []));
    }
    // Values stay in this isolated-world closure, never in logs/model payloads.
    const fields = nodes.map(current => [Array.from(current.attributes).filter(attr => /^(id|name|role|type|href|action|method|form|formaction|aria-.+|disabled|readonly|required|contenteditable)$/.test(attr.name)).map(attr => [attr.name, attr.value]),
      ['input', 'textarea', 'select'].includes(current.localName) ? current.value : null,
      current.checked ?? null, current.readOnly ?? null, current.disabled ?? null,
      current.localName === 'select' ? Array.from(current.options, option => [option.value, option.selected, option.disabled]) : null,
      current.isContentEditable ? current.textContent : null]);
    return { nodes, state: JSON.stringify([location.href, document.title, scrollX, scrollY, text, fields]), node };
  }
  function matchesCheckpoint(saved, node, scope) {
    if (saved.node !== node || !node?.isConnected || node.ownerDocument !== document || confirmationScope(node) !== scope) return false;
    const current = checkpoint(node, scope);
    return current.state === saved.state && current.nodes.length === saved.nodes.length && current.nodes.every((item, index) => item === saved.nodes[index]);
  }
  function prepareConfirmation(snapshotId) {
    const run = session(snapshotId);
    if (run.commands?.length !== 1 || run.next !== 0) throw failure('CONFIRMATION_UNAVAILABLE', 'Only one validated page command can be reviewed.');
    const command = run.commands[0], node = commandNode(run, command), risk = actionRisk(run, command, node);
    if (!risk) throw failure('CONFIRMATION_UNAVAILABLE', 'This action did not request confirmation.');
    if (!node) throw failure('CONFIRMATION_UNAVAILABLE', 'This action has no supported review target.');
    clearConfirmation(snapshotId);
    const scope = confirmationScope(node), token = crypto.randomUUID();
    const approval = { token, command: JSON.stringify(command), node, scope, saved: checkpoint(node, scope), expires: Date.now() + 300000 };
    approval.timer = setTimeout(() => { if (retained === run && run.approval === approval) run.approval = null; }, 300000);
    run.approval = approval;
    return { token, category: risk.category, target: targetLabel(run, node), title: document.title, origin: location.origin, reason: risk.reason };
  }
  function confirmationStatus(snapshotId, token) {
    const run = session(snapshotId), approval = run.approval;
    if (!approval || approval.token !== token) throw failure('INVALID_APPROVAL', 'Confirmation is unavailable, expired or already used.');
    if (Date.now() >= approval.expires) { clearConfirmation(snapshotId); throw failure('CONFIRMATION_EXPIRED', 'Confirmation expired. Start a new task to review again.'); }
    if (!matchesCheckpoint(approval.saved, approval.node, approval.scope)) { clearConfirmation(snapshotId); throw confirmationChanged(); }
    return { valid: true };
  }
  function consumeApproval(run, command, node, token) {
    if (!token) throw failure('CONFIRMATION_REQUIRED', 'This action requires your confirmation before execution.');
    confirmationStatus(run.snapshotId, token);
    const approval = run.approval;
    clearConfirmation(run.snapshotId); // Consume before any focus, event or mutation.
    if (approval.node !== node || approval.command !== JSON.stringify(command)) throw confirmationChanged();
    return () => { if (!matchesCheckpoint(approval.saved, node, approval.scope)) throw confirmationChanged(); };
  }
  function validate(snapshotId, script, options = {}) {
    const run = session(snapshotId);
    const commands = globalThis.RelayScript.parse(script);
    if (commands.some((command) => ['switchTab', 'openTab'].includes(command.action))) throw failure('UNSUPPORTED_ACTION', 'Tab actions must run through the extension controller.');
    // Resolve and validate the WHOLE batch before the first write.
    for (const command of commands) if (command.id) target(run, command);
    clearConfirmation(snapshotId);
    run.commands = commands;
    run.confirmationRequested = options.confirmationRequested === true;
    const command = commands.length === 1 ? commands[0] : null;
    const risk = command ? actionRisk(run, command, commandNode(run, command)) : null;
    return { count: commands.length, confirmationRequired: Boolean(risk) };
  }
  function validateNavigation(snapshotId, url) {
    const run = session(snapshotId);
    const link = run.navigationTargets.find((entry) => entry.url === url && run.snapshot.getElement(entry.elementRef)?.href === url);
    if (!link) throw failure('TAB_UNAVAILABLE', 'Captured link destination changed or disappeared.');
    try { target(run, { id: link.elementRef, action: 'waitFor' }); }
    catch { throw failure('TAB_UNAVAILABLE', 'Captured link is no longer an available control.'); }
    return { valid: true };
  }
  function execute(snapshotId, index, approvalToken) {
    if (globalThis.ClickFlowVisuals) return executeAnimated(snapshotId, index, approvalToken);
    return executePlain(snapshotId, index, approvalToken);
  }
  let animating = false;
  async function executeAnimated(snapshotId, index, approvalToken) {
    if (animating) throw Object.assign(new Error('An action is already being prepared.'), { dispatched:false });
    animating = true;
    const visuals = globalThis.ClickFlowVisuals;
    try {
      const run = session(snapshotId);
      if (!run.commands || index !== run.next) throw new Error('Invalid or repeated command sequence.');
      const command = run.commands[index], node = commandNode(run, command);
      if (actionRisk(run, command, node) || approvalToken) confirmationStatus(snapshotId, approvalToken);
      await visuals.before(node, command);
      session(snapshotId);
      if (node && commandNode(run, command) !== node) throw failure('TARGET_CHANGED', 'The action target changed during animation.');
      const result = await executePlain(snapshotId, index, approvalToken);
      visuals.dispatched(node, command);
      return result;
    } catch (error) {
      visuals.hide();
      if (error.dispatched === undefined) error.dispatched = retained?.next > index;
      throw error;
    } finally { animating = false; }
  }
  function executePlain(snapshotId, index, approvalToken) {
    const before = retained?.next;
    try { return executeCommand(snapshotId, index, approvalToken); }
    catch (error) {
      if (approvalToken && retained?.next === before && !/^(CONFIRMATION_|INVALID_APPROVAL)/.test(error.code || '')) { clearConfirmation(snapshotId); error = confirmationChanged(); }
      error.dispatched = retained?.next !== before; throw error;
    }
  }
  function numericValue(node, text) {
    if (!/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(Number(text))) throw failure('UNSUPPORTED_ACTION', 'A finite numeric value is required.');
    const probe = node.cloneNode(false); probe.value = text;
    probe.removeAttribute('disabled'); probe.removeAttribute('readonly');
    if (!probe.checkValidity() || Number(probe.value) !== Number(text)) throw failure('UNSUPPORTED_ACTION', 'The numeric value violates this control’s bounds or step.');
    return probe.value;
  }
  let cancelPendingWait = null;
  function cancelWait() { globalThis.ClickFlowVisuals?.cancel(); cancelPendingWait?.(); }
  function waitForState(run, command) {
    return new Promise((resolve, reject) => {
      const started = Date.now(); let timer;
      const finish = error => { clearTimeout(timer); cancelPendingWait = null; error ? reject(Object.assign(error, { dispatched: true })) : resolve({ dispatched: true, conditionMet: true }); };
      cancelPendingWait = () => finish(new Error('Wait cancelled.'));
      const poll = () => {
        try {
          if (retained !== run || location.href !== run.href || document.visibilityState !== 'visible') throw new Error('Page or tab changed during wait.');
          const node = target(run, command), condition = command.condition;
          const checked = node.localName === 'input' ? node.checked : node.getAttribute('aria-checked') === 'true';
          const conditions = { enabled: !node.matches(':disabled') && node.getAttribute('aria-disabled') !== 'true', checked, unchecked: !checked, selected: node.selected === true || node.getAttribute('aria-selected') === 'true', expanded: node.getAttribute('aria-expanded') === 'true', collapsed: node.getAttribute('aria-expanded') === 'false', empty: RelayDOM.getCapabilities(node).editor === 'contenteditable' ? !plainText(node) : 'value' in node && !node.value };
          conditions.filled = !conditions.empty;
          if (conditions[condition]) return finish();
          if (Date.now() - started >= command.timeout) throw new Error(`Waiting for ${condition} timed out after ${command.timeout} milliseconds.`);
          timer = setTimeout(poll, 50);
        } catch (error) { finish(error); }
      };
      poll();
    });
  }
  function executeCommand(snapshotId, index, approvalToken) {
    const run = session(snapshotId);
    if (!run.commands || index !== run.next) throw new Error('Invalid or repeated command sequence.');
    const command = run.commands[index];
    const node = command.id ? target(run, command) : command.action === 'press' ? focusedTarget(run) : null;
    if (command.action === 'scroll' && run.snapshot.scrollBoundary !== RelayDOM.capture().scrollBoundary) {
      throw failure('TARGET_CHANGED', 'The active scrolling area changed before dispatch.');
    }
    const risk = actionRisk(run, command, node);
    const approvedGuard = risk || approvalToken ? consumeApproval(run, command, node, approvalToken) : () => {};
    // Consume before dispatch: a handler may navigate or throw; a command is never retried.
    run.next++;
    if (run.next === run.commands.length) run.finished = true;
    if (command.action === 'waitFor' && command.condition) return waitForState(run, command);
    if (['type', 'fill', 'clear', 'appendText', 'setValue'].includes(command.action)) {
      const editor = RelayDOM.getCapabilities(node).editor;
      const current = editor === 'contenteditable' ? plainText(node) : node.value;
      const expected = normalize(command.action === 'clear' ? '' : command.action === 'appendText' ? current + command.text : command.action === 'setValue' ? numericValue(node, command.text) : command.text);
      node.focus();
      target(run, command, true); // Focus may expand a combobox, but must not replace/hide/disable it.
      approvedGuard();
      const eventOptions = { bubbles: true, composed: true, inputType: command.action === 'clear' ? 'deleteContentBackward' : 'insertText', data: expected };
      if (!node.dispatchEvent(new InputEvent('beforeinput', { ...eventOptions, cancelable: true }))) throw failure('EDIT_CANCELLED', 'The page canceled the requested edit.');
      target(run, command, true);
      approvedGuard();
      run.edits.set(index, { node, expected, editor });
      if (editor === 'contenteditable') {
        const fragment = document.createDocumentFragment();
        expected.split('\n').forEach((line, position) => {
          if (position) fragment.append(document.createElement('br'));
          fragment.append(document.createTextNode(line));
        });
        node.replaceChildren(fragment);
      } else {
        const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, expected);
      }
      node.dispatchEvent(new InputEvent('input', eventOptions));
      if (editor !== 'contenteditable') node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else if (command.action === 'choose') {
      if (!node.checked) node.click();
      run.edits.set(index, { node, expected: true, editor: 'radio' });
    } else if (command.action === 'scrollIn') {
      const beforeX = node.scrollLeft, beforeY = node.scrollTop;
      const amount = ['up', 'left'].includes(command.direction) ? -command.distance : command.distance;
      node.scrollBy({ [['up', 'down'].includes(command.direction) ? 'top' : 'left']: amount, behavior: 'instant' });
      return { index, dispatched: true, moved: beforeX !== node.scrollLeft || beforeY !== node.scrollTop };
    } else if (command.action === 'click') node.click();
    else if (command.action === 'doubleClick') {
      node.click(); node.click(); node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true, detail: 2 }));
    } else if (command.action === 'focus' || command.action === 'selectText') {
      node.focus(); target(run, command, true);
      if (command.action === 'selectText') {
        if (RelayDOM.getCapabilities(node).editor === 'contenteditable') {
          const range = document.createRange(); range.selectNodeContents(node);
          const selection = node.getRootNode().getSelection?.() || window.getSelection();
          selection.removeAllRanges(); selection.addRange(range);
        } else node.select();
      }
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
      const boundary = run.snapshot.scrollBoundary;
      let start = pageFocus();
      while (start?.shadowRoot?.activeElement) start = start.shadowRoot.activeElement;
      const ancestors = [];
      for (let current = start; current; current = current.assignedSlot || current.parentElement || current.getRootNode().host) {
        ancestors.push(current);
        if (current === boundary) break;
      }
      if (boundary && !ancestors.includes(boundary)) ancestors.splice(0, ancestors.length, boundary);
      const distance = command.direction === 'down' ? command.distance : -command.distance;
      let moved = false;
      for (const element of ancestors) {
        if (element === document.scrollingElement || !/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) continue;
        const before = element.scrollTop;
        element.scrollBy({ top: distance, behavior: 'instant' });
        moved = before !== element.scrollTop;
        if (moved) break;
      }
      if (!moved && !boundary) {
        const before = window.scrollY;
        window.scrollBy({ top: distance, behavior: 'instant' });
        moved = before !== window.scrollY;
      }
      return { index, action: command.action, dispatched: true, moved };
    } else if (command.action === 'press') press(run, command.key, approvedGuard);
    // waitFor asserts the referenced element is visible and available in this snapshot.

    return { index, action: command.action, id: command.id, dispatched: true };
  }
  const normalize = (text) => text.replace(/\r\n?/g, '\n');
  function plainText(node) {
    let text = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.data;
      else if (child.nodeType === 1) {
        if (child.localName === 'br') { text += '\n'; continue; }
        const block = ['div', 'p', 'li', 'pre', 'section'].includes(child.localName);
        if (block && text && !text.endsWith('\n')) text += '\n';
        text += plainText(child);
        if (block && child.nextSibling && !text.endsWith('\n')) text += '\n';
      }
    }
    return text;
  }
  function verifyEdit(snapshotId, index) {
    const run = retained;
    const edit = run?.edits.get(index);
    if (!edit || run.snapshotId !== snapshotId || run.href !== location.href || document.visibilityState !== 'visible' || !edit.node.isConnected || edit.node.ownerDocument !== document) return { verified: false };
    const capabilities = RelayDOM.getCapabilities(edit.node);
    if (edit.editor === 'radio') return { verified: !capabilities.disabled && !capabilities.readonly && edit.node.checked === true };
    if (!capabilities.canEdit || capabilities.editor !== edit.editor) return { verified: false };
    const actual = edit.editor === 'contenteditable' ? plainText(edit.node) : edit.node.value;
    const verified = normalize(actual) === edit.expected;
    if (verified) globalThis.ClickFlowVisuals?.verified(edit.node);
    return { verified };
  }
  function press(run, key, approvedGuard = () => {}) {
    globalThis.ClickFlowPageUI?.restoreFocus?.();
    let node = pageFocus();
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    const id = Array.from({ length: run.snapshot.stats.includedControls }, (_, index) => `e${index + 1}`).find((ref) => run.snapshot.getElement(ref) === node);
    if (!id) throw new Error('Focus an element from the snapshot before using press.');
    target(run, { action: 'focus', id });
    if (RelayDOM.getCapabilities(node).editor === 'contenteditable' && !['TAB', 'SHIFT+TAB', 'ESC'].includes(key)) throw failure('UNSUPPORTED_ACTION', 'Use advertised text actions for contenteditable editors; keyboard editing is native-field-only.');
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
      approvedGuard();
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
  function logRequest(metrics, step = 1) {
    const safe = { inputMode: metrics?.inputMode === 'visual' ? 'visual' : 'dom' };
    for (const key of ['domCharacters', 'observationCharacters', 'historyEntries', 'screenshotBytes', 'requestBytes']) if (Number.isFinite(metrics?.[key]) && metrics[key] >= 0) safe[key] = metrics[key];
    console.log(`[ClickFlow step ${step}] Request diagnostics:`, safe);
  }
  function settle() {
    return new Promise((resolve) => {
      const start = performance.now();
      let lastMutation = start;
      const observed = new WeakSet();
      const observe = (root) => {
        if (!observed.has(root)) {
          observed.add(root);
          observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
        }
        for (const node of root.querySelectorAll('*')) if (!ownUI(node) && node.shadowRoot) observe(node.shadowRoot);
      };
      const observer = new MutationObserver(records => {
        const external = records.some(record => !ownUI(record.target) && (record.type !== 'childList' || [...record.addedNodes, ...record.removedNodes].some(node => !ownUI(node))));
        if (external) { lastMutation = performance.now(); observe(document); }
      });
      observe(document);
      const timer = setInterval(() => {
        const now = performance.now();
        if ((now - start >= 500 && now - lastMutation >= 300) || now - start >= 2000) {
          clearInterval(timer); observer.disconnect(); resolve();
        }
      }, 50);
    });
  }
  addEventListener('pagehide', () => clearConfirmation());
  async function setUIHidden(hidden) {
    globalThis.ClickFlowPageUI?.setHidden?.(hidden);
    if (hidden && globalThis.ClickFlowPageUI) await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The visible page did not repaint for screenshot capture.')), 1500);
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
    });
  }
  globalThis.RelayPage = Object.freeze({ capture, validate, validateNavigation, prepareConfirmation, confirmationStatus, clearConfirmation, cancelWait, execute, verifyEdit, logResponse, logRequest, settle, viewState, setUIHidden });
})();
