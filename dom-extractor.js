/* ClickFlow DOM snapshotter. Load in the page being inspected; no network or DOM writes. */
(() => {
  'use strict';

  const DEFAULTS = Object.freeze({ maxElements: 80, maxChars: 6000 });
  const NAME_LIMIT = 100;
  const DESCRIPTION_LIMIT = 60;
  const ID_LIMIT = 80;
  const CONTEXT_LINES = 8;
  const CONTEXT_CHARS = 600;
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
    const geometry = new WeakMap();
    const bounds = new WeakMap();
    const rejection = new WeakMap();
    const rejected = { hidden: 0, offscreen: 0, ancestorClipped: 0, occluded: 0, outsideModal: 0, budget: 0 };
    const registry = new Map();
    let clippedFields = 0;
    const style = (node) => {
      if (!styles.has(node)) styles.set(node, view.getComputedStyle(node));
      return styles.get(node);
    };
    const clip = (value, limit, normalize = true) => {
      const text = normalize ? clean(value) : String(value);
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

    const viewport = view.visualViewport;
    const viewportBox = { left: viewport?.offsetLeft || 0, top: viewport?.offsetTop || 0,
      right: Math.min(view.innerWidth, (viewport?.offsetLeft || 0) + (viewport?.width || view.innerWidth)),
      bottom: Math.min(view.innerHeight, (viewport?.offsetTop || 0) + (viewport?.height || view.innerHeight)) };
    const contains = (parent, child) => {
      for (let current = child; current; current = composedParent(current)) if (current === parent) return true;
      return false;
    };
    function clippedRect(rect, node) {
      if (rect.width <= 0 || rect.height <= 0) return { reason: 'offscreen' };
      let left = Math.max(viewportBox.left, rect.left), top = Math.max(viewportBox.top, rect.top);
      let right = Math.min(viewportBox.right, rect.right), bottom = Math.min(viewportBox.bottom, rect.bottom);
      if (right <= left || bottom <= top) return { reason: 'offscreen' };
      for (let ancestor = composedParent(node); ancestor && right > left && bottom > top; ancestor = composedParent(ancestor)) {
        const css = style(ancestor), root = doc.documentElement, rootCSS = style(root);
        // Propagated document overflow clips at the viewport, including zero-height bodies.
        if (css.display === 'contents' || ancestor === root || (ancestor === doc.body && rootCSS.overflowX === 'visible' && rootCSS.overflowY === 'visible')) continue;
        if (!bounds.has(ancestor)) bounds.set(ancestor, ancestor.getBoundingClientRect());
        const box = bounds.get(ancestor);
        if (/^(hidden|clip|scroll|auto|overlay)$/.test(css.overflowX)) {
          left = Math.max(left, box.left + ancestor.clientLeft); right = Math.min(right, box.left + ancestor.clientLeft + ancestor.clientWidth);
        }
        if (/^(hidden|clip|scroll|auto|overlay)$/.test(css.overflowY)) {
          top = Math.max(top, box.top + ancestor.clientTop); bottom = Math.min(bottom, box.top + ancestor.clientTop + ancestor.clientHeight);
        }
      }
      return right > left && bottom > top ? { left, top, right, bottom } : { reason: 'ancestorClipped' };
    }
    function hitAt(x, y) {
      let hit = doc.elementFromPoint(x, y);
      const seen = new Set();
      while (hit?.shadowRoot && !seen.has(hit)) {
        seen.add(hit);
        const inner = hit.shadowRoot.elementFromPoint?.(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    }
    function exposure(box, node, textRoot) {
      const dx = Math.min(1, (box.right - box.left) / 4), dy = Math.min(1, (box.bottom - box.top) / 4);
      const points = [[(box.left + box.right) / 2, (box.top + box.bottom) / 2],
        [box.left + dx, box.top + dy], [box.right - dx, box.top + dy],
        [box.left + dx, box.bottom - dy], [box.right - dx, box.bottom - dy]];
      return points.map(([x, y]) => {
        const hit = hitAt(x, y);
        // Text can be painted by a pointer-events:none span inside its hit-testable root.
        return contains(node, hit) || Boolean(textRoot && contains(hit, node) && contains(textRoot, hit));
      });
    }
    function geometryOf(node) {
      if (geometry.has(node)) return geometry.get(node);
      const css = style(node), boxes = [];
      let reason = 'offscreen';
      if (suppressed(node) || css.visibility === 'hidden' || css.visibility === 'collapse') reason = 'hidden';
      else for (const rect of node.getClientRects()) {
        const box = clippedRect(rect, node);
        if (box.reason) { if (box.reason === 'ancestorClipped') reason = box.reason; }
        else boxes.push(box);
      }
      const result = { boxes, reason }; geometry.set(node, result); return result;
    }
    function visible(node, checkOcclusion = true) {
      const measured = geometryOf(node);
      if (!checkOcclusion) return measured.boxes.length > 0;
      if (visibility.has(node)) return visibility.get(node);
      const result = measured.boxes.some(box => exposure(box, node).some(Boolean));
      visibility.set(node, result);
      if (!result) rejection.set(node, measured.boxes.length ? 'occluded' : measured.reason);
      return result;
    }

    function visibleText(node, root, limit) {
      const range = doc.createRange(), value = node.textContent || '';
      // Divide partially clipped ranges so one large text node cannot leak offscreen text.
      function read(start, end, remaining) {
        if (start >= end || remaining <= 0) return '';
        range.setStart(node, start); range.setEnd(node, end);
        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
        let any = false, full = rects.length > 0;
        for (const rect of rects) {
          const box = clippedRect(rect, node);
          if (box.reason) { full = false; continue; }
          const hits = exposure(box, node.parentElement || root, root);
          any ||= hits.some(Boolean);
          full &&= box.left === rect.left && box.top === rect.top && box.right === rect.right && box.bottom === rect.bottom && hits.every(Boolean);
        }
        if (!any) return '';
        if (full || end - start === 1) return value.slice(start, end).replace(/\s+/gu, ' ').slice(0, remaining);
        const middle = start + Math.floor((end - start) / 2);
        const left = read(start, middle, remaining);
        return left + read(middle, end, remaining - left.length);
      }
      return read(0, value.length, limit);
    }

    // Hidden text explicitly referenced by ARIA can still supply a name/description.
    function textOf(root, includeHidden = false, limit = NAME_LIMIT) {
      const parts = [];
      const stack = [root];
      const seen = new Set();
      let length = 0;
      const append = (text) => { const part = clean(text).slice(0, Math.max(0, limit + 1 - length)); parts.push(part); length += part.length; };
      while (stack.length) {
        if (length > limit) break;
        const node = stack.pop();
        if (!node || seen.has(node)) continue;
        seen.add(node);
        if (node.nodeType === 3) { append(includeHidden ? node.textContent : visibleText(node, root, limit + 1 - length)); continue; }
        if (node.nodeType !== 1) continue;
        if (IGNORE.has(node.tagName) || ['input', 'textarea', 'select'].includes(node.localName) || node.isContentEditable || ['textbox', 'searchbox', 'spinbutton'].includes(explicitRole(node))) continue;
        if (!includeHidden) {
          const css = style(node);
          if (suppressed(node) || css.visibility === 'hidden' || css.visibility === 'collapse') continue;
        }
        if (node.localName === 'img') { if (includeHidden || visible(node)) append(node.getAttribute('alt') || ''); continue; }
        if (node.localName === 'svg') {
          if (includeHidden || visible(node)) append(node.getAttribute('aria-label') || node.querySelector('title')?.textContent || '');
          continue;
        }
        const list = children(node);
        for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
      }
      return clip(parts.join(' '), limit);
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
        const labels = clean(Array.from(node.labels, (label) => textOf(label) || textOf(label, true)).join(' '));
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
      return clean(refs.map((target) => nameOfReference(target, next)).join(' ')) || clean(node.getAttribute('aria-label')) || textOf(node) || textOf(node, true);
    }

    function descriptionOf(node, name) {
      const refs = references(node, 'aria-describedby');
      let description = clean(refs.map((target) => textOf(target, false, DESCRIPTION_LIMIT) || textOf(target, true, DESCRIPTION_LIMIT)).join(' ')) || clean(node.getAttribute('aria-description'));
      if (!description) {
        const parent = composedParent(node);
        if (parent && !['body', 'html'].includes(parent.localName)) {
          const neighbor = [node.previousElementSibling, node.nextElementSibling].find((sibling) => sibling && /^(P|SMALL)$/.test(sibling.tagName) && visible(sibling));
          if (neighbor) description = textOf(neighbor, false, DESCRIPTION_LIMIT);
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
        const options = node.selectedOptions, labels = [];
        for (let i = 0; i < options.length && labels.length < 3; i++) {
          if (node.multiple || node.size > 1) { if (!visible(options[i], false)) continue; }
          labels.push(clip(options[i].label || options[i].textContent, DESCRIPTION_LIMIT));
        }
        if (labels.length) states.push(`selected=${quote(labels.join(', '), DESCRIPTION_LIMIT)}`);
        if (options.length > 1 || (!labels.length && options.length)) states.push(`selectedCount=${options.length}`);
        if (!options.length) states.push('empty');
      } else if (['textbox', 'searchbox', 'spinbutton', 'fileinput'].includes(role) || getCapabilities(node).editor === 'native' || node.isContentEditable) {
        const filled = 'value' in node ? Boolean(node.value?.length) : Boolean(node.textContent?.trim());
        states.push(filled ? 'filled' : 'empty');
      }
      return states;
    }

    const nativeModals = nodes.filter((node) => {
      try { return node.matches('dialog:modal') && visible(node, false); } catch { return false; }
    });
    const ariaModals = nodes.filter((node) => ['dialog', 'alertdialog'].includes(explicitRole(node)) && node.getAttribute('aria-modal') === 'true' && visible(node, false));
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
        if (domId) tail.push(`id=${JSON.stringify(clip(domId, ID_LIMIT, false)).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}`);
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
    let contextChars = 0;
    for (const entry of contexts) {
      if (includedContext >= CONTEXT_LINES || contextChars + entry.line.length + 1 > CONTEXT_CHARS || used + entry.line.length + 1 > available) { dropped++; continue; }
      selected.push(entry); used += entry.line.length + 1; includedContext++;
      contextChars += entry.line.length + 1;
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
