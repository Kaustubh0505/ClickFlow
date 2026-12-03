/* ClickFlow DOM snapshotter. Load in the page being inspected; no network or DOM writes. */
(() => {
  'use strict';

  const DEFAULTS = Object.freeze({ maxElements: 80, maxChars: 9000 });
  const NAME_LIMIT = 100;
  const DESCRIPTION_LIMIT = 60;
  const CONTEXT_LINES = 20;
  const CONTEXT_CHARS = 2500;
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
  const ownUI = node => Boolean(globalThis.ClickFlowPageUI?.owns?.(node));

  function composedParent(node) {
    return node.assignedSlot || node.parentElement || node.getRootNode()?.host || null;
  }

  function children(node) {
    if (ownUI(node)) return [];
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
      if (!node || seen.has(node) || ownUI(node)) continue;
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
    const numeric = node.localName === 'input' && ['number', 'range'].includes(node.type);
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
    const editor = numeric ? 'numeric' : native ? 'native' : host && !protectedContent ? 'contenteditable' : host || ['textbox', 'searchbox', 'combobox'].includes(explicitRole(node)) || node.localName === 'input' ? 'unsupported' : 'none';
    const canEdit = !disabled && !readonly && ['native', 'contenteditable', 'numeric'].includes(editor);
    const actions = canEdit ? numeric ? ['setValue'] : ['type', 'fill', 'clear', 'selectText'] : [];
    if (!disabled && !readonly && node.localName === 'input' && node.type === 'radio') actions.push('choose');
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    const directions = [];
    if (/^(auto|scroll|overlay)$/.test(style.overflowY) && node.scrollHeight > node.clientHeight) directions.push('up', 'down');
    if (/^(auto|scroll|overlay)$/.test(style.overflowX) && node.scrollWidth > node.clientWidth) directions.push('left', 'right');
    if (directions.length) actions.push('scrollIn');
    if (!disabled && typeof node.focus === 'function') actions.push('focus');
    if (canEdit && !numeric) actions.push('appendText');
    if (node.localName === 'input' && node.type === 'file' && !disabled) actions.push('uploadFile');
    return Object.freeze({ editor, canEdit, disabled, readonly, directions, actions: Object.freeze(actions) });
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
    const clip = (value, limit, normalize = true, countClipping = true) => {
      const text = normalize ? clean(value) : String(value);
      if (text.length <= limit) return text;
      if (countClipping) clippedFields++;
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
      if (ownUI(hit)) hit = doc.elementsFromPoint(x, y).find(node => !ownUI(node));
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
          if (neighbor) { const text = textOf(neighbor, false, DESCRIPTION_LIMIT); if (!isGenericStatusText(neighbor, text)) description = text; }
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
      if (node.getAttribute('aria-pressed') === 'true') states.push('selected');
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
      } else if (['textbox', 'searchbox', 'spinbutton', 'fileinput'].includes(role) || ['native', 'numeric'].includes(getCapabilities(node).editor) || node.isContentEditable) {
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
    let focus = globalThis.ClickFlowPageUI?.activeElement?.() || doc.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    let focusedModal = null;
    for (let current = focus; current; current = composedParent(current)) {
      if (nativeModals.includes(current) || (!nativeModals.length && ariaModals.includes(current))) { focusedModal = current; break; }
    }
    const activeModal = focusedModal || nativeModals.at(-1) || ariaModals.at(-1);
    const isGroup = node => node?.matches?.('form,dialog,fieldset,section,[role="radiogroup"],[role="group"],[role="form"],[role="dialog"],[role="alertdialog"],[role="region"]');
    const nearestGroup = node => {
      for (let current = composedParent(node); current; current = composedParent(current)) if (isGroup(current)) return current;
      return null;
    };
    let surface = activeModal, form = null;
    for (let current = focus; current; current = composedParent(current)) {
      if (!surface && current.matches('dialog[open],[role="dialog"],[role="alertdialog"],:popover-open')) surface = current;
      if (!form && current.matches('form,[role="form"]')) form = current;
    }
    const workingArea = surface || form;
    const owners = workingArea ? nodes.filter(node => contains(workingArea, node)) : focus ? [focus] : [];
    const ownedRoots = owners.flatMap(node => [...references(node, 'aria-controls'), ...references(node, 'aria-owns')]);
    const inWork = node => Boolean((workingArea && contains(workingArea, node)) || ownedRoots.some(root => contains(root, node)) || node === focus);
    const inModal = node => !activeModal || inWork(node);
    const associatedStatuses = new Set();
    for (const node of nodes) if (controlRole(node)) for (const attribute of ['aria-labelledby', 'aria-describedby', 'aria-errormessage', 'aria-controls', 'aria-owns', 'aria-activedescendant']) {
      for (const related of references(node, attribute)) associatedStatuses.add(related);
    }
    const genericStatuses = new Set(nodes.filter(node => explicitRole(node) === 'status' && !controlRole(node) && ![...associatedStatuses].some(related => contains(related, node)) && inModal(node) && visible(node) && ['ready', 'idle', 'standing by'].includes(clean(nameOf(node)).toLowerCase())));
    function isGenericStatusText(node, text) { return genericStatuses.has(node) || [...genericStatuses].some(status => contains(node, status) && clean(nameOf(status)) === text); }

    const controls = [];
    const occludedControls = [];
    const contexts = [];
    const groupRecords = [], independentGroups = new Set(), descriptionContexts = new Map();
    const identities = new Map();
    const waitIdentities = new Map();
    const orders = new Map(nodes.map((node, order) => [node, order]));
    const contextKeys = new Set();
    const addContext = (node, key, render, priority = inWork(node) ? 1 : 3) => {
      if (contextKeys.has(key)) return;
      const entry = { order: orders.get(node) ?? 0, priority, render };
      contextKeys.add(key); contexts.push(entry); return entry;
    };
    let candidates = 0;
    let frameCount = 0;
    for (let order = 0; order < nodes.length; order++) {
      const node = nodes[order];
      const capabilities = getCapabilities(node);
      const role = controlRole(node) || (capabilities.directions.length && (inWork(node) || node.hasAttribute('aria-label') || node.hasAttribute('aria-labelledby')) ? 'region' : '');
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
      if (!visible(node)) {
        if (role) {
          const reason = rejection.get(node) || 'offscreen';
          rejected[reason]++;
          if (reason === 'occluded') occludedControls.push(node);
        }
        continue;
      }
      if (role) {
        const name = nameOf(node);
        const description = descriptionOf(node, name);
        const states = statesOf(node, role);
        const base = [role, quote(name || '(unlabeled)'), ...states].join(' ');
        const numericMetadata = capabilities.editor === 'numeric' ? ['min', 'max', 'step'].filter(attr => node.hasAttribute(attr)).map(attr => `${attr}=${quote(node.getAttribute(attr), 40)}`).join(' ') : '';
        const capability = capabilities.editor !== 'none' || capabilities.actions.includes('choose') || capabilities.directions.length ? [`editor=${capabilities.editor} actions=${capabilities.actions.join(',') || 'none'}`, numericMetadata, capabilities.directions.length ? `directions=${capabilities.directions.join(',')}` : ''].filter(Boolean).join(' ') : '';
        const domId = node.getAttribute('id');
        // Full IDs stay local. Profile labels and descriptions never enter identity.
        identities.set(node, { role, name: name || '(unlabeled)', states: states.filter(state => !['empty', 'filled'].includes(state)), capability, domId });
        waitIdentities.set(node, JSON.stringify([role, name, domId, node.localName, node.getAttribute('type'), node.getAttribute('readonly'), node.getAttribute('aria-readonly')]));
        const descriptionToken = description ? quote(description, DESCRIPTION_LIMIT) : '';
        controls.push({ order, node, description, descriptionToken, base, capability, domId, labelKey: JSON.stringify([role, name]), priority: node === options.preferredControl ? -3 : node === focus ? -2 : !inWork(node) ? 2 : capabilities.canEdit || role === 'option' || (role === 'button' && name) ? -1 : 0 });
        continue;
      }
      if (kind) {
        if (genericStatuses.has(node)) continue;
        if (kind === 'frame') frameCount++;
        const name = kind === 'frame' ? clean(node.title) || '(untitled)' : nameOf(node);
        if (!name && kind !== 'dialog' && kind !== 'alertdialog') continue;
        const limit = ['alert', 'status'].includes(kind) ? DESCRIPTION_LIMIT : NAME_LIMIT;
        const line = `${kind} ${quote(name, limit)}${kind === 'frame' ? ' [not inspected]' : ''}`;
        // Frames represent separate boundaries, even when their titles match.
        addContext(node, kind === 'frame' ? node : line, () => line);
      }
    }

    const candidatesByNode = new Map(controls.map(entry => [entry.node, entry]));
    const groupNames = new Map(), clippedGroupNames = new Set();
    const groupName = node => {
      if (groupNames.has(node)) return groupNames.get(node);
      const named = clean(node.getAttribute('aria-label')) || clean(references(node, 'aria-labelledby').map(ref => nameOfReference(ref, new Set([node]))).join(' ')) || clean(node.title);
      if (named) {
        if (named.length > NAME_LIMIT) clippedGroupNames.add(node);
        const result = clip(named, NAME_LIMIT, true, false); groupNames.set(node, result); return result;
      }
      // A section heading/legend supplies a name without copying the whole form.
      const heading = nodes.find(child => contains(node, child) && child !== node && child.matches('legend,h1,h2,h3,h4,h5,h6,[role="heading"]') && (() => {
        for (let current = composedParent(child); current && current !== node; current = composedParent(current)) if (isGroup(current)) return false;
        return true;
      })() && inModal(child) && visible(child));
      const result = heading ? textOf(heading) : ''; groupNames.set(node, result); return result;
    };
    for (const group of nodes.filter(isGroup)) {
      if (!inModal(group) || suppressed(group)) continue;
      const members = controls.filter(entry => contains(group, entry.node));
      if (!members.length) continue;
      const name = groupName(group);
      const mandatory = group.matches('form,fieldset,dialog,[role="form"],[role="dialog"],[role="alertdialog"]');
      if (!name && group !== workingArea && !mandatory) continue;
      const kind = group.getAttribute('role') || group.localName;
      const record = { node: group, members, mandatory };
      groupRecords.push(record);
      const contextEntry = addContext(group, group, refs => {
        const ids = members.map(entry => refs.get(entry.node)).filter(Boolean);
        return ids.length && !omitGroup(record, refs) ? `group ${quote(kind)} ${quote(name || '(unnamed)')} members=${ids.join(',')}${group === workingArea ? ' active' : ''}` : '';
      }, group === workingArea ? 0 : inWork(group) ? 1 : 3);
      if (contextEntry) contextEntry.groupNode = group;
    }
    const associatedText = new Set();
    for (const entry of controls) {
      const node = entry.node;
      const invalid = node.getAttribute('aria-invalid');
      const invalidState = invalid && invalid !== 'false' ? invalid : node.willValidate && !node.validity.valid ? 'true' : '';
      if (invalidState) independentGroups.add(nearestGroup(node));
      const facts = [node === focus ? 'focused' : '', invalidState ? `invalid=${quote(invalidState, 20)}` : ''].filter(Boolean).join(' ');
      if (facts) addContext(node, `state:${entry.order}`, refs => refs.has(node) ? `state ${refs.get(node)} ${facts}` : '', inWork(node) ? 0 : 2);
      for (const [attribute, kind] of [['aria-errormessage', 'error'], ['aria-describedby', 'description']]) {
        for (const related of references(node, attribute)) {
          associatedText.add(related);
          if (!inModal(related) || !visible(related)) continue;
          const text = textOf(related, false, 160);
          if (text) independentGroups.add(nearestGroup(node));
          if (kind === 'description' && text === entry.description) continue;
          if (text && kind === 'description') {
            const key = text.endsWith('…') ? related : text;
            if (!descriptionContexts.has(key)) descriptionContexts.set(key, { related, textToken: quote(text, 160), members: new Set(), priority: 2 });
            const shared = descriptionContexts.get(key); shared.members.add(node); shared.priority = Math.min(shared.priority, inWork(node) ? 0 : 2);
          } else if (text) addContext(related, `${kind}:${entry.order}:${orders.get(related)}`, refs => refs.has(node) ? `${kind} ${refs.get(node)} ${quote(text, 160)}` : '', inWork(node) ? 0 : 2);
        }
      }
      for (const [attribute, kind] of [['aria-controls', 'controls'], ['aria-owns', 'owns'], ['aria-activedescendant', 'activeDescendant']]) {
        const endpoints = references(node, attribute).filter(other => candidatesByNode.has(other));
        if (endpoints.length) independentGroups.add(nearestGroup(node));
        if (endpoints.length) addContext(node, `${kind}:${entry.order}`, refs => {
          const ids = endpoints.map(other => refs.get(other)).filter(Boolean);
          return refs.has(node) && ids.length ? `relation ${refs.get(node)} ${kind}=${ids.join(',')}` : '';
        }, inWork(node) ? 0 : 2);
      }
    }
    for (const shared of descriptionContexts.values()) addContext(shared.related, shared, refs => {
      const ids = [...shared.members].map(node => refs.get(node)).filter(Boolean);
      return ids.length ? `description ${ids.join(',')} ${shared.textToken}` : '';
    }, shared.priority);
    // Brief prose belongs to a nearby named group/working area, never a page wrapper.
    for (const node of nodes) {
      if (!node.matches('p,small,[role="note"]') || CONTEXT_ROLES.has(explicitRole(node)) || genericStatuses.has(node) || associatedText.has(node) || !inModal(node) || !visible(node)) continue;
      const group = nearestGroup(node);
      if (!group || (!inWork(node) && !groupName(group))) continue;
      // Avoid duplicate prose wrappers; only the innermost candidate contributes text.
      if (node.querySelector('p,small,[role="note"]')) continue;
      const text = textOf(node, false, 160);
      if (isGenericStatusText(node, text)) continue;
      const members = controls.filter(entry => contains(group, entry.node));
      if (text && members.length) independentGroups.add(group);
      if (text) addContext(node, `instruction:${orders.get(node)}`, refs => {
        const ids = members.map(entry => refs.get(entry.node)).filter(Boolean);
        return ids.length ? `instruction ${quote(text, 160)} for=${ids.join(',')}` : '';
      }, inWork(node) ? 0 : 3);
    }
    function usefulGroup(record, refs) {
      return record.mandatory || (contains(record.node, focus) && refs.has(focus)) || independentGroups.has(record.node) || record.members.some(entry => refs.has(entry.node) && controls.some(other => refs.has(other.node) && !contains(record.node, other.node) && other.labelKey === entry.labelKey));
    }
    function omitGroup(record, refs) {
      if (record.mandatory) return false;
      if (!usefulGroup(record, refs)) return true;
      if (independentGroups.has(record.node)) return false;
      const members = record.members.filter(entry => refs.has(entry.node));
      return groupRecords.some(child => child !== record && contains(record.node, child.node) && usefulGroup(child, refs) && child.members.filter(entry => refs.has(entry.node)).length === members.length && members.every(entry => contains(child.node, entry.node)));
    }

    // Select the working area first, reserving a bounded, soft context allowance.
    const budgetNote = (total, active) => `[visible controls omitted: ${total}, in active area: ${active}]`;
    let available = maxChars - NOTICE.length - 1;
    let title = clip(doc.title || '(untitled)', NAME_LIMIT);
    let header = `page ${JSON.stringify(title)}`;
    let titleEscapesClipped = false;
    function fitHeader() {
      while (header.length > available) {
        title = Array.from(title).slice(0, -2).join('') + '…';
        header = `page ${JSON.stringify(title)}`;
        titleEscapesClipped = true;
      }
    }
    fitHeader();
    const rankedControls = [...controls].sort((a, b) => a.priority - b.priority || a.order - b.order);
    const rankedContexts = [...contexts].sort((a, b) => a.priority - b.priority || a.order - b.order);
    function bindings(picked) { return new Map(picked.map((entry, index) => [entry.node, `e${index + 1}`])); }
    function serializeControls(picked) {
      const entries = [...picked].sort((a, b) => a.order - b.order), refs = bindings(entries);
      const capabilities = new Map(), descriptions = new Map(), profileNames = new Map(), sharedDescriptions = new Set();
      const definitions = [], metadata = [];
      for (const entry of entries) {
        if (entry.capability) { if (!capabilities.has(entry.capability)) capabilities.set(entry.capability, []); capabilities.get(entry.capability).push(entry); }
        if (entry.description) {
          // Equal truncated prefixes are not evidence of equal complete descriptions.
          const key = entry.description.endsWith('…') ? entry.node : entry.description;
          if (!descriptions.has(key)) descriptions.set(key, []); descriptions.get(key).push(entry);
        }
      }
      for (const [capability, members] of capabilities) {
        const name = `p${definitions.length + 1}`, definition = `capability ${name} ${capability}`;
        const inlineCost = members.length * (capability.length + 1);
        const profileCost = definition.length + 1 + members.length * (` profile=${name}`).length;
        if (members.length < 2 || profileCost >= inlineCost) continue;
        profileNames.set(capability, name); definitions.push(definition);
      }
      for (const members of descriptions.values()) {
        const token = members[0].descriptionToken;
        const line = `description ${members.map(entry => refs.get(entry.node)).join(',')} ${token}`;
        if (members.length < 2 || line.length + 1 >= members.reduce((sum, entry) => sum + (` description=${entry.descriptionToken}`).length, 0)) continue;
        for (const entry of members) sharedDescriptions.add(entry);
        metadata.push({ order: members[0].order + 0.1, line });
      }
      const rows = entries.map(entry => {
        const profile = profileNames.get(entry.capability);
        const capability = profile ? `profile=${profile}` : entry.capability;
        const description = entry.description && !sharedDescriptions.has(entry) ? `description=${entry.descriptionToken}` : '';
        return { order: entry.order, line: [`[${refs.get(entry.node)}]`, entry.base, capability, description].filter(Boolean).join(' ') };
      });
      const size = [...definitions, ...rows.map(row => row.line), ...metadata.map(row => row.line)].reduce((sum, line) => sum + line.length + 1, 0);
      const inlineSize = entries.reduce((sum, entry) => sum + [`[${refs.get(entry.node)}]`, entry.base, entry.capability, entry.description ? `description=${entry.descriptionToken}` : ''].filter(Boolean).join(' ').length + 1, 0);
      return { entries, refs, definitions, metadata, rows, size, encodingCharactersSaved: inlineSize - size, sharedDescriptionCount: metadata.length };
    }
    function selectControls(reserve, pinned = []) {
      let serialized = serializeControls(pinned);
      const picked = new Set(pinned);
      for (const entry of rankedControls) {
        if (picked.has(entry) || picked.size >= maxElements) continue;
        const proposed = serializeControls([...picked, entry]);
        if (header.length + proposed.size > available - reserve) continue;
        picked.add(entry); serialized = proposed;
      }
      return serialized;
    }
    function selectContexts(refs, allowance, entries = rankedContexts) {
      let used = 0; const picked = [];
      for (const entry of entries) {
        const line = entry.render(refs);
        if (!line || picked.some(item => item.line === line) || picked.length >= CONTEXT_LINES || used + line.length + 1 > Math.min(CONTEXT_CHARS, allowance)) continue;
        picked.push({ ...entry, line }); used += line.length + 1;
      }
      return { picked, used };
    }
    // Estimate useful context with all candidate bindings, then return unused space.
    function initialSelection() {
      const provisional = selectContexts(bindings(controls), Math.max(0, available - header.length), rankedContexts.filter(entry => entry.priority < 2));
      return selectControls(Math.min(provisional.used, Math.max(0, available - header.length - 200)));
    }
    let serialized = initialSelection();
    if (serialized.entries.length < controls.length) {
      available -= budgetNote(controls.length, controls.length).length + 1;
      fitHeader();
      serialized = initialSelection();
    }
    if (titleEscapesClipped) clippedFields++;
    let context = selectContexts(serialized.refs, available - header.length - serialized.size);
    // Only add controls on the second pass: never evict controls whose context was chosen.
    serialized = selectControls(context.used, serialized.entries);
    const { entries: pickedControls, refs } = serialized;
    context = selectContexts(refs, Math.max(0, available - header.length - serialized.size));
    for (const entry of pickedControls) registry.set(refs.get(entry.node), entry.node);
    const selected = [...serialized.rows, ...serialized.metadata];
    selected.push(...context.picked);
    clippedFields += context.picked.filter(entry => entry.groupNode && clippedGroupNames.has(entry.groupNode)).length;
    const includedControls = pickedControls.length, includedContext = context.picked.length;
    const omittedGroups = groupRecords.filter(record => record.members.some(entry => refs.has(entry.node)) && omitGroup(record, refs)).length;
    const seenContext = new Set(); let duplicateContexts = 0;
    for (const entry of contexts) { const line = entry.render(refs); if (!line) continue; if (seenContext.has(line)) duplicateContexts++; else seenContext.add(line); }
    const candidateContext = contexts.length - omittedGroups - duplicateContexts;
    const omittedContext = candidateContext - includedContext;
    const dropped = controls.length - includedControls + omittedContext;
    rejected.budget = controls.length - includedControls;
    selected.sort((a, b) => a.order - b.order);
    const truncated = dropped > 0 || clippedFields > 0;
    const activeOmitted = controls.filter(entry => !refs.has(entry.node) && inWork(entry.node)).length;
    const note = budgetNote(rejected.budget, activeOmitted);
    const text = [header, ...serialized.definitions, ...selected.map((entry) => entry.line), ...(rejected.budget ? [note] : []), ...(truncated ? [NOTICE] : [])].join('\n');
    function blockingMask() {
      if (!occludedControls.length) return null;
      const { left, top, right, bottom } = viewportBox;
      const hits = [[.5, .5], [.15, .15], [.85, .15], [.15, .85], [.85, .85]]
        .map(([x, y]) => hitAt(left + (right - left) * x, top + (bottom - top) * y));
      // A full-screen mask may have no accessible role. Require hit-test evidence
      // that it covers the viewport and that controls outside it are occluded.
      for (let node = hits[0]; node && node !== doc.body; node = composedParent(node)) {
        if (style(node).position === 'fixed' && hits.filter(hit => hit && contains(node, hit)).length >= 4 &&
            occludedControls.some(control => !contains(node, control))) return node;
      }
      return null;
    }
    return {
      text,
      scrollBoundary: surface,
      blockingOverlay: activeModal || blockingMask(),
      stats: Object.freeze({
        scannedElements: nodes.length,
        rejections: Object.freeze(rejected),
        candidateControls: candidates,
        includedControls,
        omittedCandidates: candidates - includedControls,
        includedContext,
        candidateContext,
        omittedContext,
        workingArea: workingArea ? Object.freeze({ kind: workingArea.getAttribute('role') || workingArea.localName, name: groupName(workingArea) || '(unnamed)' }) : null,
        omittedVisibleControls: rejected.budget,
        omittedActiveControls: activeOmitted,
        omittedByBudget: dropped,
        clippedFields,
        uninspectedFrames: frameCount,
        outputChars: text.length,
        truncated,
        compaction: Object.freeze({ removedHTMLIds: pickedControls.filter(entry => entry.domId).length, suppressedStatuses: genericStatuses.size, omittedGroups, duplicateContexts, sharedCapabilityProfiles: serialized.definitions.length, sharedDescriptions: serialized.sharedDescriptionCount, sharedContextDescriptions: [...descriptionContexts.values()].reduce((sum, shared) => sum + Math.max(0, [...shared.members].filter(node => refs.has(node)).length - 1), 0), encodingCharactersSaved: serialized.encodingCharactersSaved }),
      }),
      getElement(id) {
        const node = registry.get(id);
        return node?.isConnected && node.ownerDocument === doc ? node : null;
      },
      getVisibilityRejection(node) {
        if (!inModal(node)) return 'outsideModal';
        return visible(node) ? null : rejection.get(node);
      },
      getVisibleRect(node) {
        if (!refs.has(node) || !node.isConnected) return null;
        for (const box of geometryOf(node).boxes) {
          const exposed = exposure(box, node);
          const dx = Math.min(1, (box.right-box.left)/4), dy = Math.min(1, (box.bottom-box.top)/4);
          const points = [[(box.left+box.right)/2,(box.top+box.bottom)/2],[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy]];
          const point = points[exposed.indexOf(true)];
          if (point) return { left:box.left, top:box.top, width:box.right-box.left, height:box.bottom-box.top, x:point[0], y:point[1] };
        }
        return null;
      },
      findVisibleControls(name, role) {
        return controls.filter(({ node }) => {
          const identity = identities.get(node);
          return identity?.name === name && identity.role === role;
        }).map(({ node }) => node);
      },
      getWaitIdentity(id) {
        return waitIdentities.get(registry.get(id)) || null;
      },
      // Local identity only; a DOM node lookup never registers an omitted reference.
      getControlIdentity(elementOrId, { ignoreExpansion = false } = {}) {
        const value = identities.get(typeof elementOrId === 'string' ? registry.get(elementOrId) : elementOrId);
        return value ? JSON.stringify({ ...value, states: ignoreExpansion ? value.states.filter(state => !['expanded', 'collapsed'].includes(state)) : value.states }) : null;
      },
    };
  }

  window.RelayDOM = Object.freeze({ capture, getCapabilities, defaults: DEFAULTS, version: '0.2.0' });
})();
