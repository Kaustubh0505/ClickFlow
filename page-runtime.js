/* Injected in Chrome's isolated world, never the website's main JS world. */
(() => {
  'use strict';
  if (globalThis.RelayPage) return;
  let retained = null, searchMatch = null;
  const ownUI = node => Boolean(globalThis.ClickFlowPageUI?.owns?.(node));
  const pageFocus = () => globalThis.ClickFlowPageUI?.activeElement?.() || document.activeElement;
  const controlLine = (text, id) => text.split('\n').find((line) => line.startsWith(`[${id}] `));
  // Typing is expected to change empty/filled; other role/name/state changes invalidate a target.
  const identity = (line) => line?.replace(/^\[e\d+\] /, '').replace(/\s(?:empty|filled)(?=\s|$)/g, '');
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const confirmationChanged = () => failure('CONFIRMATION_CHANGED', 'The action details changed while you were reviewing. Review them in a new task.');
  const confirmationTargetChanged = () => failure('CONFIRMATION_TARGET_CHANGED', 'The original action target changed or is unavailable. Review it in a new task.');
  function clearConfirmation(snapshotId) {
    if (snapshotId && retained?.snapshotId !== snapshotId) return;
    if (retained?.approval) { clearTimeout(retained.approval.timer); retained.approval = null; }
  }
  function capture(step = 1) {
    clearConfirmation();
    const captureDOM = () => globalThis.RelayDOM.capture({ preferredControl: searchMatch });
    if (searchMatch && !searchMatch.isConnected) searchMatch = null;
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
    return { snapshotId, blockingOverlay: Boolean(snapshot.blockingOverlay), snapshotText: snapshot.text, navigationTargets: retained.navigationTargets, stats: snapshot.stats, viewState: viewState(snapshotId), url: location.href, focusedTarget: focus?.getAttribute('aria-label') || focus?.id || focus?.tagName || '' };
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
    if (['type', 'fill', 'clear', 'selectText', 'appendText', 'setValue', 'choose', 'scrollIn', 'uploadFile'].includes(command.action)) {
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
  function snapshotRef(run, node) {
    if (!node) return;
    for (let i = 1; i <= run.snapshot.stats.includedControls; i++) {
      if (run.snapshot.getElement(`e${i}`) === node) return `e${i}`;
    }
  }
  function focusedTarget(run) {
    let node = pageFocus();
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    const id = snapshotRef(run, node);
    if (id) return target(run, { action: 'focus', id });
    throw failure('UNSUPPORTED_ACTION', 'Focus a current snapshot control before using the keyboard.');
  }
  function commandNode(run, command) { return command.id ? target(run, command) : command.action === 'press' ? focusedTarget(run) : null; }
  function effectiveCommand(run, command) {
    if (command.action !== 'press' || command.key !== 'ENTER') return command;
    const field = focusedTarget(run);
    const fieldRef = snapshotRef(run, field);
    const expanded = field.getAttribute('aria-expanded') === 'true';
    if (!field.matches?.('[role~="combobox"]') || !expanded) {
      if (run.enterChoice) throw failure('TARGET_CHANGED', 'The suggestion field lost focus or closed before selection.');
      return command;
    }

    // Resolve the choice from the current snapshot and live ARIA relationship.
    // An open suggestions list must never fall through to requestSubmit().
    const root = field.getRootNode();
    const active = root.getElementById?.(field.getAttribute('aria-activedescendant'));
    const id = active && snapshotRef(run, active);
    const ownsChoice = ['aria-controls', 'aria-owns'].some(attribute => (field.getAttribute(attribute) || '').split(/\s+/)
      .some(name => name && root.getElementById?.(name)?.contains(active)));
    const binding = `relation ${fieldRef} activeDescendant=${id}`;
    if (run.enterChoice && run.enterChoice !== id) throw failure('TARGET_CHANGED', 'The highlighted suggestion changed before selection.');
    if (!id || !ownsChoice || !active.matches('[role~="option"]') || !run.snapshot.text.split('\n').includes(binding)) {
      throw failure('UNSUPPORTED_ACTION', 'Click the visible suggestion by its current reference. Enter cannot safely select a suggestion here.');
    }
    return { action: 'click', id };
  }
  function targetLabel(run, node) {
    const match = controlLine(run.snapshot.text, snapshotRef(run, node))?.match(/^\[e\d+\] \S+ ("(?:[^"\\]|\\.)*")/);
    return match ? JSON.parse(match[1]) : 'Page';
  }
  function actionRisk(run, command, node) {
    const label = targetLabel(run, node);
    if (run.workflow && node?.localName === 'input' && node.type === 'file' &&
        ['click', 'doubleClick', 'press'].includes(command.action)) {
      throw failure('UNSUPPORTED_ACTION', 'Use an attached file with the file selection command.');
    }
    const policy = RelayScript.approvalPolicy(command, node, { label, requested: run.confirmationRequested, reason: run.confirmationReason, workflow: run.workflow });
    const risk = policy.decision === 'REQUIRE_APPROVAL' ? policy : null;
    if (risk && command.action === 'doubleClick') throw failure('CONFIRMATION_UNSUPPORTED', 'Consequential double-clicks are not supported. Use one activation.');
    return risk;
  }
  function confirmationScope(node) {
    if (node?.form) return node.form;
    for (let current = node; current; current = current.assignedSlot || current.parentElement || current.getRootNode()?.host) {
      if (current.matches?.('form,dialog,[role="form"],[role="dialog"],[role="alertdialog"]')) return current;
    }
    return document.body || document.documentElement;
  }
  const detailAttribute = /^(id|name|role|type|href|action|method|target|enctype|novalidate|form|formaction|formmethod|formtarget|formenctype|formnovalidate|aria-.+|disabled|hidden|inert|readonly|required|contenteditable|for|alt|title|value|download|email|data-hovercard-id|data-file-?name|data-(?:email|address|recipient|attachment)(?:-.+)?)$/;
  function isAutosaveStatus(node) {
    if (node.isContentEditable || !node.matches('[role="status"],[aria-live="polite"]') ||
        !/^(?:saving(?: (?:draft|changes))?|saved|draft saved|(?:all )?changes saved)(?:\.{1,3}|…)?$/i.test(node.textContent.trim())) return false;
    const statusAttrs = /^(id|class|style|hidden|role|aria-(?:live|atomic|relevant|busy|hidden))$/;
    const content = [node];
    while (content.length) {
      const item = content.pop();
      if (item.shadowRoot || Array.from(item.attributes).some(attr => !statusAttrs.test(attr.name))) return false;
      if (item !== node && (!['div', 'span'].includes(item.localName) || item.hasAttribute('role'))) return false;
      if (!['div', 'span', 'p', 'output'].includes(item.localName)) return false;
      content.push(...item.children);
    }
    return true;
  }
  function checkpoint(node, scope) {
    const scoped = scope !== document.body && scope !== document.documentElement;
    const nodes = [], files = [], text = [], hiddenText = [], fields = [], seen = new Set();
    const styles = new WeakMap(), suppressed = new WeakMap();
    const parentOf = current => current.assignedSlot || current.parentElement || current.getRootNode().host;
    const css = current => {
      if (!styles.has(current)) styles.set(current, getComputedStyle(current));
      return styles.get(current);
    };
    function isSuppressed(current) {
      if (!current) return false;
      if (!suppressed.has(current)) {
        const style = css(current);
        suppressed.set(current, style.display === 'none' || Number(style.opacity) === 0 ||
          style.contentVisibility === 'hidden' || isSuppressed(parentOf(current)));
      }
      return suppressed.get(current);
    }
    const rendered = current => Boolean(current && !isSuppressed(current) && css(current).visibility === 'visible');
    const stack = [...Array.from(scope.elements || []).reverse(), scope];
    while (stack.length) {
      const current = stack.pop();
      if (!current || seen.has(current) || ownUI(current)) continue;
      seen.add(current);
      if (current.nodeType === Node.TEXT_NODE) {
        const bucket = scoped && !rendered(parentOf(current)) ? hiddenText : text;
        bucket.push(current.data);
      }
      if (current.nodeType === 1) {
        if (scoped && current !== node && current !== scope && isAutosaveStatus(current)) continue;
        const attrs = Array.from(current.attributes);
        const semanticAttrs = attrs.filter(attr => detailAttribute.test(attr.name));
        const layoutOnly = scoped && current !== node && current !== scope && !current.shadowRoot && !semanticAttrs.length &&
          ['div', 'span'].includes(current.localName) &&
          attrs.every(attr => /^(class|style|data-.+)$/.test(attr.name));
        if (!layoutOnly) {
          // Only the document-wide fallback relies on unrelated node identities.
          if (!scoped) nodes.push(current);
          const shown = scoped ? rendered(current) : null;
          if (scoped) (shown ? text : hiddenText).push(' ');
          if (current.localName === 'input' && current.type === 'file') files.push(...Array.from(current.files || []));
          fields.push([current.localName, shown, semanticAttrs.map(attr => [attr.name, attr.value]).sort(([a], [b]) => a.localeCompare(b)),
            ['input', 'textarea', 'select'].includes(current.localName) ? current.value : null,
            current.checked ?? null, current.readOnly ?? null, current.disabled ?? null,
            current.localName === 'select' ? Array.from(current.options, option => [option.value, option.selected, option.disabled]) : null,
            current.isContentEditable ? current.textContent : null]);
        }
        if (current.shadowRoot) stack.push(current.shadowRoot);
      }
      stack.push(...Array.from(current.childNodes || []).reverse());
    }
    // Review data stays local. Scrolling can change representation, so compare the
    // text and fields across the full scope independently of viewport clipping.
    const normalize = parts => parts.join('').replace(/\s+/g, ' ').trim();
    const content = scoped ? [normalize(text), normalize(hiddenText)] : text;
    return { nodes, files, state: JSON.stringify([location.href, scope.baseURI, content, fields]) };
  }
  function assertApprovalTarget(approval, node) {
    if (approval.node !== node || !node?.isConnected || node.ownerDocument !== document || confirmationScope(node) !== approval.scope) {
      throw confirmationTargetChanged();
    }
  }
  function checkpointMatches(saved, current) {
    return current.state === saved.state && current.nodes.length === saved.nodes.length &&
      current.nodes.every((item, index) => item === saved.nodes[index]) && current.files.length === saved.files.length &&
      current.files.every((file, index) => file === saved.files[index]);
  }
  function assertCheckpoint(approval, node) {
    assertApprovalTarget(approval, node);
    if (!checkpointMatches(approval.saved, checkpoint(node, approval.scope))) throw confirmationChanged();
  }
  function prepareConfirmation(snapshotId) {
    const run = session(snapshotId);
    if (run.commands?.length !== 1 || run.next !== 0) throw failure('CONFIRMATION_UNAVAILABLE', 'Only one validated page command can be reviewed.');
    const command = effectiveCommand(run, run.commands[0]), node = commandNode(run, command), risk = actionRisk(run, command, node);
    if (!risk) throw failure('CONFIRMATION_UNAVAILABLE', 'This action did not request confirmation.');
    if (!node) throw failure('CONFIRMATION_UNAVAILABLE', 'This action has no supported review target.');
    clearConfirmation(snapshotId);
    const scope = confirmationScope(node), token = crypto.randomUUID();
    const approval = { token, category: risk.category, command: JSON.stringify(command), node, scope, saved: checkpoint(node, scope), expires: Date.now() + 300000 };
    approval.timer = setTimeout(() => { if (retained === run && run.approval === approval) run.approval = null; }, 300000);
    run.approval = approval;
    return { token, category: risk.category, target: targetLabel(run, node), title: document.title, origin: location.origin, reason: risk.reason };
  }
  function confirmationStatus(snapshotId, token, requireVisible = false, refreshChangedDraft = false) {
    const run = session(snapshotId), approval = run.approval;
    if (!approval || approval.token !== token) throw failure('INVALID_APPROVAL', 'Confirmation is unavailable, expired or already used.');
    if (Date.now() >= approval.expires) { clearConfirmation(snapshotId); throw failure('CONFIRMATION_EXPIRED', 'Confirmation expired. Start a new task to review again.'); }
    try {
      const node = approval.node;
      assertApprovalTarget(approval, node);
      const current = checkpoint(node, approval.scope);
      const changed = !checkpointMatches(approval.saved, current);
      if (changed && !(requireVisible && refreshChangedDraft && approval.category === 'send')) throw confirmationChanged();
      if (requireVisible) {
        const visibility = RelayDOM.capture().getVisibilityRejection?.(node);
        const rect = node.getBoundingClientRect();
        if ((visibility === 'offscreen' || visibility === 'ancestorClipped') && rect.width > 0 && rect.height > 0) {
          return { valid: false, needsView: true };
        }
        try {
          const command = effectiveCommand(run, run.commands[0]);
          if (approval.command !== JSON.stringify(command) || commandNode(run, command) !== node ||
              actionRisk(run, command, node)?.category !== approval.category) throw confirmationTargetChanged();
        } catch { throw confirmationTargetChanged(); }
      }
      if (changed) {
        // Rotate the token in place so the original expiry still applies.
        approval.token = crypto.randomUUID();
        approval.saved = current;
        return { valid: false, replacementToken: approval.token };
      }
    } catch (error) { clearConfirmation(snapshotId); throw error; }
    return { valid: true };
  }
  function consumeApproval(run, command, node, token) {
    if (!token) throw failure('CONFIRMATION_REQUIRED', 'This action requires your confirmation before execution.');
    confirmationStatus(run.snapshotId, token);
    const approval = run.approval;
    clearConfirmation(run.snapshotId); // Consume before any focus, event or mutation.
    if (approval.node !== node || approval.command !== JSON.stringify(command)) throw confirmationTargetChanged();
    return () => assertCheckpoint(approval, node);
  }

  function validate(snapshotId, script, options = {}) {
    const run = session(snapshotId);
    const commands = globalThis.RelayScript.parse(script);
    if (commands.some((command) => ['switchTab', 'openTab', 'back'].includes(command.action))) throw failure('UNSUPPORTED_ACTION', 'Tab actions must run through the extension controller.');
    if (commands.some(command => command.action === 'waitForPage' && command.condition === 'overlayGone') && !run.snapshot.blockingOverlay) {
      throw failure('UNSUPPORTED_ACTION', 'The current snapshot has no recognized blocking overlay.');
    }
    // Resolve and validate the WHOLE batch before the first write.
    for (const command of commands) if (command.id) target(run, command);
    clearConfirmation(snapshotId);
    run.commands = commands;
    run.confirmationRequested = options.confirmationRequested === true;
    run.workflow = options.workflow === true;
    run.confirmationReason = typeof options.reason === 'string' ? options.reason.slice(0, 500) : '';
    run.enterChoice = undefined;
    const command = commands.length === 1 ? effectiveCommand(run, commands[0]) : null;
    if (command && command !== commands[0]) run.enterChoice = command.id;
    const risk = command ? actionRisk(run, command, commandNode(run, command)) : null;
    return { count: commands.length, confirmationRequired: Boolean(risk) };
  }
  function validateNavigation(snapshotId, url, workflow = false) {
    const run = session(snapshotId);
    const link = run.navigationTargets.find((entry) => entry.url === url && run.snapshot.getElement(entry.elementRef)?.href === url);
    if (!link) throw failure('TAB_UNAVAILABLE', 'Captured link destination changed or disappeared.');
    let node;
    try { node = target(run, { id: link.elementRef, action: 'waitFor' }); }
    catch { throw failure('TAB_UNAVAILABLE', 'Captured link is no longer an available control.'); }
    if (workflow && RelayScript.approvalPolicy({ action: 'openTab', url }, node, { workflow }).decision === 'REQUIRE_APPROVAL') {
      throw failure('TAB_UNAVAILABLE', 'This link may commit a change. Review its activation on the current page.');
    }
    return { valid: true };
  }
  function execute(snapshotId, index, approvalToken, attachment) {
    if (globalThis.ClickFlowVisuals) return executeAnimated(snapshotId, index, approvalToken, attachment);
    return executePlain(snapshotId, index, approvalToken, attachment);
  }
  let animating = false;
  async function executeAnimated(snapshotId, index, approvalToken, attachment) {
    if (animating) throw Object.assign(new Error('An action is already being prepared.'), { dispatched:false });
    animating = true;
    const visuals = globalThis.ClickFlowVisuals;
    try {
      const run = session(snapshotId);
      if (!run.commands || index !== run.next) throw new Error('Invalid or repeated command sequence.');
      const planned = run.commands[index], command = effectiveCommand(run, planned), node = commandNode(run, command);
      if (actionRisk(run, command, node) || approvalToken) confirmationStatus(snapshotId, approvalToken);
      await visuals.before(node, command);
      session(snapshotId);
      const current = effectiveCommand(run, planned);
      if (node && (command.action !== current.action || command.id !== current.id || commandNode(run, current) !== node)) {
        throw failure('TARGET_CHANGED', 'The action target changed during animation.');
      }
      const result = await executePlain(snapshotId, index, approvalToken, attachment);
      visuals.dispatched(node, command);
      return result;
    } catch (error) {
      visuals.hide();
      if (approvalToken && ['TARGET_CHANGED', 'DETACHED_TARGET', 'UNKNOWN_REFERENCE'].includes(error.code)) {
        clearConfirmation(snapshotId);
        error = confirmationTargetChanged();
      }
      if (error.dispatched === undefined) error.dispatched = retained?.next > index;
      throw error;
    } finally { animating = false; }
  }
  function executePlain(snapshotId, index, approvalToken, attachment) {
    const before = retained?.next;
    try { return executeCommand(snapshotId, index, approvalToken, attachment); }
    catch (error) {
      if (approvalToken && retained?.next === before && !/^(CONFIRMATION_|INVALID_APPROVAL)/.test(error.code || '')) { clearConfirmation(snapshotId); error = confirmationTargetChanged(); }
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
  function pollPage(run, timeout, inspect, timeoutMessage = 'Page wait timed out') {
    return new Promise((resolve, reject) => {
      const start = performance.now();
      let timer;
      const finish = (error, recoveryResult) => {
        clearTimeout(timer);
        cancelPendingWait = null;
        if (error) reject(Object.assign(error, { dispatched: true }));
        else resolve({ dispatched: true, recoveryResult });
      };
      cancelPendingWait = () => finish(new Error('Wait cancelled.'));
      const poll = () => {
        try {
          if (retained !== run || document.visibilityState !== 'visible') throw new Error('Page or tab changed during recovery.');
          const elapsed = performance.now() - start;
          const result = inspect(elapsed);
          if (result || elapsed >= timeout) return finish(null, result || timeoutMessage);
          timer = setTimeout(poll, Math.min(200, Math.max(0, timeout - elapsed)));
        } catch (error) { finish(error); }
      };
      poll();
    });
  }
  function waitForPage(run, command) {
    const initial = run.snapshot.text;
    let previous = initial, lastChange = 0, previousUrl = run.href;
    return pollPage(run, command.timeout, elapsed => {
      if (command.condition === 'changed' && location.href !== run.href) return 'Page URL changed';
      const snapshot = RelayDOM.capture({ preferredControl: searchMatch });
      if (command.condition === 'overlayGone' && !snapshot.blockingOverlay) return 'Blocking overlay disappeared';
      if (command.condition === 'changed' && snapshot.text !== initial) return 'Visible page context changed';
      if (command.condition === 'settled') {
        if (previous !== snapshot.text || previousUrl !== location.href) {
          previous = snapshot.text; previousUrl = location.href; lastChange = elapsed;
        }
        if (elapsed >= 500 && elapsed - lastChange >= 300 && document.readyState === 'complete') return 'Page settled';
      }
    });
  }
  function findControl(run, command) {
    let scrolls = 0, lastScroll = -Infinity;
    return pollPage(run, 3500, elapsed => {
      if (location.href !== run.href) return 'Page changed during control search';
      const snapshot = RelayDOM.capture();
      if (snapshot.scrollBoundary !== run.snapshot.scrollBoundary) return 'Active scroll area changed during search';
      const matches = snapshot.findVisibleControls(command.name, command.role);
      if (matches.length > 1) return `Multiple matches for ${command.name}`;
      if (matches.length === 1) {
        searchMatch = matches[0];
        return `Found ${command.name}`;
      }
      if (elapsed - lastScroll < 400) return;
      if (scrolls >= command.maxScrolls) return `Reached search limit for ${command.name}`;
      if (!scrollPage(run.snapshot.scrollBoundary, 'down')) {
        return `Reached end of scroll area without finding ${command.name}`;
      }
      scrolls++;
      lastScroll = elapsed;
    }, 'Control search timed out');
  }
  function historyState(snapshotId) {
    if (snapshotId) session(snapshotId);
    const api = globalThis.navigation;
    const current = typeof api?.traverseTo === 'function' ? api.currentEntry : null;
    const previous = current && api.entries()[current.index - 1];
    return { url: location.href, key: current?.key, previousKey: previous?.key, previousUrl: previous?.url };
  }
  function traverseBack(snapshotId, from, to) {
    const run = session(snapshotId);
    const state = historyState(snapshotId);
    if (state.url !== from.url || state.key !== from.key || state.previousKey !== to.key || state.previousUrl !== to.url) {
      throw Object.assign(failure('UNSUPPORTED_ACTION', 'The browser history changed before Back.'), { dispatched: false });
    }
    run.finished = true;
    // An exact history key keeps Chrome from skipping over the verified destination.
    const { committed, finished } = globalThis.navigation.traverseTo(to.key);
    committed.catch(() => {});
    finished.catch(() => {});
    return { dispatched: true };
  }
  function linkTransition(snapshotId, id) {
    const run = session(snapshotId);
    const node = target(run, { action: 'click', id });
    if (node.localName !== 'a' || node.hasAttribute('download') || node.hasAttribute('ping')) return null;
    const targetName = node.getAttribute('target') || document.querySelector('base[target]')?.getAttribute('target');
    if (targetName && targetName !== '_self') return null;
    const expected = RelayScript.safeURL(node.href), from = historyState(snapshotId);
    if (!expected || !from.key || expected === from.url || new URL(expected).origin !== location.origin ||
        !run.navigationTargets.some(link => link.elementRef === id && link.url === expected)) return null;
    return { ...from, expected };
  }
  function executeCommand(snapshotId, index, approvalToken, attachment) {
    const run = session(snapshotId);
    if (!run.commands || index !== run.next) throw new Error('Invalid or repeated command sequence.');
    const command = effectiveCommand(run, run.commands[index]);
    const node = commandNode(run, command);
    if (command.action === 'scroll' && run.snapshot.scrollBoundary !== RelayDOM.capture().scrollBoundary) {
      throw failure('TARGET_CHANGED', 'The active scrolling area changed before dispatch.');
    }
    let selection;
    if (command.action === 'uploadFile') {
      if (!run.workflow || attachment?.id !== command.fileId || attachment.origin !== location.origin ||
          typeof attachment.data !== 'string' || attachment.data.length > 5592408) {
        throw failure('UNSUPPORTED_ACTION', 'This file is unavailable on the current website.');
      }
      if (node.files.length) throw failure('UNSUPPORTED_ACTION', 'The file input already contains a selection.');
      const bytes = Uint8Array.from(atob(attachment.data), character => character.charCodeAt(0));
      if (bytes.length !== attachment.size) throw failure('UNSUPPORTED_ACTION', 'File attachment data is incomplete.');
      const file = new File([bytes], attachment.name, { type: attachment.type });
      const accept = node.accept.toLowerCase().split(',').map(item => item.trim()).filter(Boolean);
      if (accept.length && !accept.some(item => item.startsWith('.') ? file.name.toLowerCase().endsWith(item) :
          item.endsWith('/*') ? file.type.toLowerCase().startsWith(item.slice(0, -1)) : file.type.toLowerCase() === item)) {
        throw failure('UNSUPPORTED_ACTION', 'The attached file does not match the input’s accepted types.');
      }
      selection = new DataTransfer();
      selection.items.add(file);
    }
    const risk = actionRisk(run, command, node);
    const approvedGuard = risk || approvalToken ? consumeApproval(run, command, node, approvalToken) : () => {};
    // Consume before dispatch: a handler may navigate or throw; a command is never retried.
    run.next++;
    if (run.next === run.commands.length) run.finished = true;
    if (command.action === 'waitFor' && command.condition) return waitForState(run, command);
    if (command.action === 'waitForPage') return waitForPage(run, command);
    if (command.action === 'findControl') {
      searchMatch = null;
      return findControl(run, command);
    }
    searchMatch = null;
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
    } else if (command.action === 'uploadFile') {
      approvedGuard();
      node.files = selection.files;
      run.edits.set(index, { node, expected: node.files[0], editor: 'file' });
      node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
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
      const checked = command.action === 'check';
      if (node.checked !== checked) node.click();
      if (run.workflow) run.edits.set(index, { node, expected: checked, editor: 'checkbox' });
    } else if (command.action === 'selectOption') {
      const matches = Array.from(node.options).filter((option) => !option.disabled && !option.closest('optgroup[disabled]') && (option.value === command.text || option.label === command.text));
      if (matches.length !== 1) throw new Error('Dropdown option is ambiguous.');
      node.value = matches[0].value;
      if (run.workflow) run.edits.set(index, { node, expected: matches[0], editor: 'select' });
      node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else if (command.action === 'hover') {
      for (const type of ['mouseover', 'mousemove']) node.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    } else if (command.action === 'scroll') {
      return { index, action: command.action, dispatched: true, moved: scrollPage(run.snapshot.scrollBoundary, command.direction, command.distance) };
    } else if (command.action === 'press') press(run, command.key, approvedGuard);
    // waitFor asserts the referenced element is visible and available in this snapshot.

    return { index, action: command.action, id: command.id, dispatched: true };
  }
  function scrollPage(boundary, direction, pixels) {
    let start = pageFocus();
    while (start?.shadowRoot?.activeElement) start = start.shadowRoot.activeElement;
    const ancestors = [];
    for (let current = start; current; current = current.assignedSlot || current.parentElement || current.getRootNode().host) {
      ancestors.push(current);
      if (current === boundary) break;
    }
    if (boundary && !ancestors.includes(boundary)) ancestors.splice(0, ancestors.length, boundary);
    // Search steps overlap the previous view so small nested scroll areas do not skip rows.
    const distance = height => (direction === 'down' ? 1 : -1) * (pixels ?? Math.max(1, Math.min(600, Math.floor(height * 0.8))));
    let moved = false;
    for (const element of ancestors) {
      if (element === document.scrollingElement || !/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) continue;
      const before = element.scrollTop;
      element.scrollBy({ top: distance(element.clientHeight), behavior: 'instant' });
      moved = before !== element.scrollTop;
      if (moved) break;
    }
    if (!moved && !boundary) {
      const before = window.scrollY;
      window.scrollBy({ top: distance(innerHeight), behavior: 'instant' });
      moved = before !== window.scrollY;
    }
    return moved;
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
    if (edit.editor === 'file') return { verified: Boolean(edit.expected && edit.node.files.length === 1 && edit.node.files[0] === edit.expected) };
    if (edit.editor === 'checkbox') return { verified: edit.node.checked === edit.expected };
    if (edit.editor === 'select') return { verified: edit.node.selectedOptions[0] === edit.expected };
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
  globalThis.RelayPage = Object.freeze({ capture, validate, validateNavigation, prepareConfirmation, confirmationStatus, clearConfirmation, cancelWait, execute, verifyEdit, historyState, linkTransition, traverseBack, logResponse, logRequest, settle, viewState, setUIHidden });
})();
