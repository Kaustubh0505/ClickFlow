/* ClickFlow DOM snapshotter. Load in the page being inspected; no network or DOM writes. */
(() => {
  'use strict';

  const DEFAULTS = Object.freeze({ maxElements: 150, maxChars: 12000 });
  const NAME_LIMIT = 160;
  const DESCRIPTION_LIMIT = 100;
  const NOTICE = '[truncated: output limits reached]';
  const IGNORE = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD']);
  const CONTROL_ROLES = new Set([
    'button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox',
    'combobox', 'listbox', 'option', 'menuitem', 'menuitemcheckbox',
    'menuitemradio', 'tab', 'slider', 'spinbutton', 'scrollbar', 'treeitem',
  ]);
  const CONTEXT_ROLES = new Set(['heading', 'alert', 'status', 'dialog', 'alertdialog']);
  const KNOWN_ROLES = new Set([...CONTROL_ROLES, ...CONTEXT_ROLES]);
  const clean = (value) => String(value ?? '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/gu, ' ').trim();

  function composedParent(node) {
    return node.assignedSlot || node.parentElement || node.getRootNode()?.host || null;
  }

  function children(node) {
    if (node.nodeType === 1) {
      if (IGNORE.has(node.tagName)) return [];
      if (node.localName === 'slot') {
        const assigned = node.assignedNodes({ flatten: true });
        if (assigned.length) return assigned;
      }
      if (node.shadowRoot) return node.shadowRoot.childNodes;
    }
    return node.childNodes || [];
  }

  function collectElements(doc) {
    const result = [];
    const seen = new Set();
    const stack = [doc.documentElement];
    while (stack.length) {
      const node = stack.pop();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (node.nodeType === 1) {
        if (IGNORE.has(node.tagName)) continue;
        result.push(node);
      }
      const list = children(node);
      for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
    }
    return result;
  }

  function explicitRole(node) {
    return (node.getAttribute('role') || '').toLowerCase().split(/\s+/).find((role) => KNOWN_ROLES.has(role)) || '';
  }

  function nativeRole(node) {
    switch (node.localName) {
      case 'input': {
        if (node.type === 'hidden') return '';
        return ({ search: 'searchbox', checkbox: 'checkbox', radio: 'radio',
          range: 'slider', number: 'spinbutton', button: 'button', submit: 'button',
          reset: 'button', image: 'button', file: 'fileinput' })[node.type] || 'textbox';
      }
      case 'button': case 'summary': return 'button';
      case 'textarea': return 'textbox';
      case 'select': return node.multiple || node.size > 1 ? 'listbox' : 'combobox';
      case 'a': return node.hasAttribute('href') ? 'link' : '';
      default: return '';
    }
  }

  function controlRole(node) {
    if (node.localName === 'input' && node.type === 'hidden') return '';
    // Inline formatting/textbox descendants belong to their outer editing host.
    if (!nativeRole(node) && node.isContentEditable && composedParent(node)?.isContentEditable) return '';
    const role = explicitRole(node);
    if (CONTROL_ROLES.has(role)) return role;
    const native = nativeRole(node);
    if (native) return native;
    if (node.isContentEditable && !composedParent(node)?.isContentEditable) return 'textbox';
    if (node.hasAttribute('onclick') || (node.hasAttribute('tabindex') && node.tabIndex >= 0)) return 'control';
    return '';
  }

  function getCapabilities(node) {
    const native = node.localName === 'textarea' || (node.localName === 'input' && ['text', 'search', 'email', 'url', 'tel'].includes(node.type));
    const host = node.isContentEditable && !composedParent(node)?.isContentEditable;
    let protectedContent = false;
    if (host) {
      const stack = Array.from(children(node));
      while (stack.length) {
        const child = stack.pop();
        if (child.nodeType !== 1) continue;
        if (child.getAttribute('contenteditable') === 'false' || nativeRole(child) || CONTROL_ROLES.has(explicitRole(child)) || child.hasAttribute('onclick') || child.hasAttribute('tabindex')) { protectedContent = true; break; }
        stack.push(...children(child));
      }
    }
    const disabled = node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true';
    const readonly = Boolean(node.readOnly) || node.getAttribute('aria-readonly') === 'true';
    const editor = native ? 'native' : host && !protectedContent ? 'contenteditable' : host || ['textbox', 'searchbox', 'combobox'].includes(explicitRole(node)) || node.localName === 'input' ? 'unsupported' : 'none';
    const canEdit = !disabled && !readonly && (editor === 'native' || editor === 'contenteditable');
    const actions = canEdit ? ['type', 'fill', 'clear', 'selectText'] : [];
    if (!disabled && typeof node.focus === 'function') actions.push('focus');
    return Object.freeze({ editor, canEdit, disabled, readonly, actions: Object.freeze(actions) });
  }

  function capture(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('capture options must be an object');
    const maxElements = options.maxElements ?? DEFAULTS.maxElements;
    const maxChars = options.maxChars ?? DEFAULTS.maxChars;
    if (!Number.isSafeInteger(maxElements) || maxElements < 1) throw new RangeError('maxElements must be a positive integer');
    if (!Number.isSafeInteger(maxChars) || maxChars < 128) throw new RangeError('maxChars must be an integer of at least 128');

    const doc = window.document;
    const view = doc.defaultView;
    const nodes = collectElements(doc);
    const styles = new WeakMap();
    const visibility = new WeakMap();
    const rejection = new WeakMap();
    const rejected = { hidden: 0, offscreen: 0, ancestorClipped: 0, outsideModal: 0, budget: 0 };
    const registry = new Map();
    let clippedFields = 0;
    const style = (node) => {
      if (!styles.has(node)) styles.set(node, view.getComputedStyle(node));
      return styles.get(node);
    };
    const clip = (value, limit) => {
      const text = clean(value);
      if (text.length <= limit) return text;
      clippedFields++;
      let end = limit - 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1] || '')) end--;
      return text.slice(0, end) + '…';
    };
    const quote = (value, limit = NAME_LIMIT) => JSON.stringify(clip(value, limit));

    function suppressed(node) {
      for (let current = node; current; current = composedParent(current)) {
        if (IGNORE.has(current.tagName) || current.hasAttribute('hidden') || current.hasAttribute('inert') || current.getAttribute('aria-hidden') === 'true') return true;
        const parent = composedParent(current);
        if (parent?.localName === 'details' && !parent.open && current !== Array.from(parent.children).find((child) => child.localName === 'summary')) return true;
        const css = style(current);
        if (css.display === 'none' || Number(css.opacity) === 0 || css.contentVisibility === 'hidden') return true;
      }
      return false;
    }

    function visible(node) {
      if (visibility.has(node)) return visibility.get(node);
      const css = style(node);
      let result = false;
      let reason = 'offscreen';
      if (suppressed(node) || css.visibility === 'hidden' || css.visibility === 'collapse') reason = 'hidden';
      if (reason !== 'hidden') {
        for (const rect of node.getClientRects()) {
          if (rect.width <= 0 || rect.height <= 0) continue;
          let left = Math.max(0, rect.left);
          let top = Math.max(0, rect.top);
          let right = Math.min(view.innerWidth, rect.right);
          let bottom = Math.min(view.innerHeight, rect.bottom);
          if (right <= left || bottom <= top) continue;
          reason = 'ancestorClipped';
          for (let ancestor = composedParent(node); ancestor && right > left && bottom > top; ancestor = composedParent(ancestor)) {
            const ancestorCSS = style(ancestor);
            if (ancestorCSS.display === 'contents') continue;
            // Root overflow clips at the viewport, not the root's content box.
            // In HTML, body overflow is propagated when root overflow is visible;
            // a zero-height body can still paint an entire visible application.
            const root = doc.documentElement;
            const rootCSS = style(root);
            if (ancestor === root || (ancestor === doc.body && rootCSS.overflowX === 'visible' && rootCSS.overflowY === 'visible')) continue;
            const bounds = ancestor.getBoundingClientRect();
            // Axis-aligned clipping approximation; rotated clips and occlusion need visual evidence.
            if (/^(hidden|clip|scroll|auto|overlay)$/.test(ancestorCSS.overflowX)) {
              left = Math.max(left, bounds.left + ancestor.clientLeft);
              right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth);
            }
            if (/^(hidden|clip|scroll|auto|overlay)$/.test(ancestorCSS.overflowY)) {
              top = Math.max(top, bounds.top + ancestor.clientTop);
              bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight);
            }
          }
          if (right > left && bottom > top) { result = true; break; }
        }
      }
      visibility.set(node, result);
      if (!result) rejection.set(node, reason);
      return result;
    }

    // Hidden text explicitly referenced by ARIA can still supply a name/description.
    function textOf(root, includeHidden = false) {
      const parts = [];
      const stack = [root];
      const seen = new Set();
      while (stack.length) {
        const node = stack.pop();
        if (!node || seen.has(node)) continue;
        seen.add(node);
        if (node.nodeType === 3) { parts.push(node.textContent); continue; }
        if (node.nodeType !== 1) continue;
        if (IGNORE.has(node.tagName) || ['input', 'textarea', 'select'].includes(node.localName) || node.isContentEditable || ['textbox', 'searchbox', 'spinbutton'].includes(explicitRole(node))) continue;
        if (!includeHidden) {
          const css = style(node);
          if (suppressed(node) || css.visibility === 'hidden' || css.visibility === 'collapse') continue;
        }
        if (node.localName === 'img') { parts.push(node.getAttribute('alt') || ''); continue; }
        if (node.localName === 'svg') {
          parts.push(node.getAttribute('aria-label') || node.querySelector('title')?.textContent || '');
          continue;
        }
        const list = children(node);
        for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
      }
      return clean(parts.join(' '));
    }

    function references(node, attribute) {
      const root = node.getRootNode();
      const seen = new Set();
      return (node.getAttribute(attribute) || '').trim().split(/\s+/).filter(Boolean).flatMap((id) => {
        const target = root.getElementById?.(id);
        if (!target || seen.has(target)) return [];
        seen.add(target);
        return [target];
      });
    }

    function nameOf(node, visited = new Set()) {
      if (visited.has(node)) return '';
      const next = new Set(visited); next.add(node);
      const refs = references(node, 'aria-labelledby').filter((target) => !next.has(target));
      const referenced = clean(refs.map((target) => nameOfReference(target, next)).join(' '));
      if (referenced) return referenced;
      const ariaLabel = clean(node.getAttribute('aria-label'));
      if (ariaLabel) return ariaLabel;
      if (node.labels?.length) {
        const labels = clean(Array.from(node.labels, (label) => textOf(label, true)).join(' '));
        if (labels) return labels;
      }
      if (node.localName === 'input') {
        if (node.type === 'image') return clean(node.alt) || clean(node.title) || 'Image button';
        if (['button', 'submit', 'reset'].includes(node.type)) return clean(node.value) || (node.type === 'submit' ? 'Submit' : node.type === 'reset' ? 'Reset' : '') || clean(node.title);
      }
      const text = textOf(node);
      return text || clean(node.getAttribute('title')) || clean(node.getAttribute('placeholder')) || clean(node.getAttribute('name')) || '';
    }

    function nameOfReference(node, visited) {
      // Reference traversal is bounded by visited elements; it never reads form values.
      if (visited.has(node)) return '';
      const next = new Set(visited); next.add(node);
      const refs = references(node, 'aria-labelledby').filter((target) => !next.has(target));
      return clean(refs.map((target) => nameOfReference(target, next)).join(' ')) || clean(node.getAttribute('aria-label')) || textOf(node, true);
    }

    function descriptionOf(node, name) {
      const refs = references(node, 'aria-describedby');
      let description = clean(refs.map((target) => textOf(target, true)).join(' ')) || clean(node.getAttribute('aria-description'));
      if (!description) {
        const parent = composedParent(node);
        if (parent && !['body', 'html'].includes(parent.localName)) {
          const neighbor = [node.previousElementSibling, node.nextElementSibling].find((sibling) => sibling && /^(P|SMALL)$/.test(sibling.tagName) && visible(sibling));
          if (neighbor) description = textOf(neighbor);
        }
      }
      return description && description !== name ? description : '';
    }

    function statesOf(node, role) {
      const states = [];
      if (node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true') states.push('disabled');
      if (node.required || node.getAttribute('aria-required') === 'true') states.push('required');
      if (node.readOnly || node.getAttribute('aria-readonly') === 'true') states.push('readonly');
      const ariaChecked = node.getAttribute('aria-checked');
      if (['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'].includes(role)) {
        const checked = node.localName === 'input' && ['checkbox', 'radio'].includes(node.type)
          ? (node.indeterminate ? 'mixed' : String(node.checked))
          : ariaChecked ?? 'false';
        states.push(checked === 'mixed' ? 'mixed' : checked === 'true' ? 'checked' : 'unchecked');
      }
      if (node.hasAttribute('aria-selected')) states.push(node.getAttribute('aria-selected') === 'true' ? 'selected' : 'selected=false');
      else if (node.localName === 'option' && node.selected) states.push('selected');
      if (node.hasAttribute('aria-expanded')) states.push(node.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed');
      else if (node.localName === 'summary') states.push(node.parentElement?.open ? 'expanded' : 'collapsed');
      if (node.hasAttribute('aria-pressed')) states.push(`pressed=${node.getAttribute('aria-pressed') === 'mixed' ? 'mixed' : node.getAttribute('aria-pressed') === 'true'}`);
      if (node.localName === 'select') {
        const selected = Array.from(node.selectedOptions, (option) => clean(option.label || option.textContent)).join(', ');
        if (selected) states.push(`selected=${quote(selected)}`);
        else states.push('empty');
      } else if (['textbox', 'searchbox', 'spinbutton', 'fileinput'].includes(role) || getCapabilities(node).editor === 'native' || node.isContentEditable) {
        const filled = 'value' in node ? Boolean(node.value?.length) : Boolean(node.textContent?.trim());
        states.push(filled ? 'filled' : 'empty');
      }
      return states;
    }

    const nativeModals = nodes.filter((node) => {
      try { return node.matches('dialog:modal') && visible(node); } catch { return false; }
    });
    const ariaModals = nodes.filter((node) => ['dialog', 'alertdialog'].includes(explicitRole(node)) && node.getAttribute('aria-modal') === 'true' && visible(node));
    // Focus identifies the active top-layer modal even when dialogs opened out of DOM order.
    let focus = doc.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    let focusedModal = null;
    for (let current = focus; current; current = composedParent(current)) {
      if (nativeModals.includes(current)) { focusedModal = current; break; }
    }
    const activeModal = focusedModal || nativeModals.at(-1) || ariaModals.at(-1);
    const inModal = (node) => {
      if (!activeModal) return true;
      for (let current = node; current; current = composedParent(current)) if (current === activeModal) return true;
      return false;
    };

    const controls = [];
    const contexts = [];
    const contextKeys = new Set();
    let candidates = 0;
    let frameCount = 0;
    for (let order = 0; order < nodes.length; order++) {
      const node = nodes[order];
      const role = controlRole(node);
      if (role) candidates++;
      let kind = '';
      const explicit = explicitRole(node);
      if (/^h[1-6]$/.test(node.localName) || explicit === 'heading') kind = 'heading';
      else if (node.localName === 'legend') kind = 'legend';
      else if (CONTEXT_ROLES.has(explicit)) kind = explicit;
      else if (node.localName === 'dialog' && node.open) kind = 'dialog';
      else if (node.localName === 'iframe') kind = 'frame';
      if (!role && !kind) continue;
      if (!inModal(node)) { if (role) rejected.outsideModal++; continue; }
      if (!visible(node)) { if (role) rejected[rejection.get(node) || 'offscreen']++; continue; }
      if (role) {
        const name = nameOf(node);
        const description = descriptionOf(node, name);
        const tail = [role, quote(name || '(unlabeled)'), ...statesOf(node, role)];
        const capabilities = getCapabilities(node);
        if (capabilities.editor !== 'none') tail.push(`editor=${capabilities.editor}`, `actions=${capabilities.actions.join(',') || 'none'}`);
        const domId = node.getAttribute('id');
        if (domId) tail.push(`id=${JSON.stringify(domId).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}`);
        if (description) tail.push(`description=${quote(description, DESCRIPTION_LIMIT)}`);
        controls.push({ order, node, tail: tail.join(' ') });
        continue;
      }
      if (kind) {
        if (kind === 'frame') frameCount++;
        const name = kind === 'frame' ? clean(node.title) || '(untitled)' : nameOf(node);
        if (!name && kind !== 'dialog' && kind !== 'alertdialog') continue;
        const limit = ['alert', 'status'].includes(kind) ? DESCRIPTION_LIMIT : NAME_LIMIT;
        const line = `${kind} ${quote(name, limit)}${kind === 'frame' ? ' [not inspected]' : ''}`;
        // Frames represent separate boundaries, even when their titles match.
        if (kind !== 'frame' && contextKeys.has(line)) continue;
        contextKeys.add(line); contexts.push({ order, line });
      }
    }

    // Reserve room for a truncation notice, then allocate controls before optional context.
    const available = maxChars - NOTICE.length - 1;
    let title = clip(doc.title || '(untitled)', NAME_LIMIT);
    let header = `page ${JSON.stringify(title)}`;
    let titleEscapesClipped = false;
    while (header.length > available) {
      title = Array.from(title).slice(0, -2).join('') + '…';
      header = `page ${JSON.stringify(title)}`;
      titleEscapesClipped = true;
    }
    if (titleEscapesClipped) clippedFields++;
    let used = header.length;
    const selected = [];
    let dropped = 0;
    let includedControls = 0;
    for (const entry of controls) {
      const id = `e${includedControls + 1}`;
      const line = `[${id}] ${entry.tail}`;
      if (includedControls >= maxElements || used + line.length + 1 > available) { dropped++; rejected.budget++; continue; }
      selected.push({ order: entry.order, line }); registry.set(id, entry.node);
      includedControls++; used += line.length + 1;
    }
    let includedContext = 0;
    for (const entry of contexts) {
      if (used + entry.line.length + 1 > available) { dropped++; continue; }
      selected.push(entry); used += entry.line.length + 1; includedContext++;
    }
    selected.sort((a, b) => a.order - b.order);
    const truncated = dropped > 0 || clippedFields > 0;
    const text = [header, ...selected.map((entry) => entry.line), ...(truncated ? [NOTICE] : [])].join('\n');
    return {
      text,
      stats: Object.freeze({
        scannedElements: nodes.length,
        rejections: Object.freeze(rejected),
        candidateControls: candidates,
        includedControls,
        omittedCandidates: candidates - includedControls,
        includedContext,
        omittedByBudget: dropped,
        clippedFields,
        uninspectedFrames: frameCount,
        outputChars: text.length,
        truncated,
      }),
      getElement(id) {
        const node = registry.get(id);
        return node?.isConnected && node.ownerDocument === doc ? node : null;
      },
    };
  }

  window.RelayDOM = Object.freeze({ capture, getCapabilities, defaults: DEFAULTS, version: '0.2.0' });
})();
