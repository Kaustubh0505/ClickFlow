/* Runs only in the top-frame isolated world after activeTab authorization. */
(() => {
  if (globalThis.ClickFlowLauncherHost) return;
  const host = document.createElement('div'), shadow = host.attachShadow({ mode: 'closed' });
  host.setAttribute('popover', 'manual');
  host.style.cssText = 'all:initial;position:fixed;inset:auto;margin:0;padding:0;border:0;background:transparent;overflow:visible;z-index:2147483647;width:284px;height:218px;display:block;color-scheme:light;';
  const frame = document.createElement('iframe');
  frame.title = 'ClickFlow browser assistant';
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:light;';
  shadow.append(frame);
  frame.addEventListener('load', place);
  let x = 0, y = 0, height = 218, dismissed = true, hidden = false, token, drag = null, busy = false;
  let opening = 0;
  let lastFocus = document.activeElement, restoreTimer;
  const owns = node => Boolean(node && (node === host || node === shadow || node === frame || node.getRootNode?.() === shadow));
  const area = () => ({ left: visualViewport?.offsetLeft || 0, top: visualViewport?.offsetTop || 0,
    width: Math.min(innerWidth, visualViewport?.width || innerWidth), height: Math.min(innerHeight, visualViewport?.height || innerHeight) });
  function place() {
    const bounds = area();
    const geometry = ClickFlowLayout.layout({ x, y, ...bounds, cardHeight: height });
    x = geometry.x; y = geometry.y;
    host.style.width = geometry.width + 'px'; host.style.height = geometry.height + 'px';
    host.style.left = geometry.left + 'px'; host.style.top = geometry.top + 'px';
    host.style.setProperty('visibility', hidden || dismissed ? 'hidden' : 'visible', 'important');
    frame.contentWindow?.postMessage({ type: 'clickflow:visibility', visible: !hidden && !dismissed && host.isConnected }, new URL(chrome.runtime.getURL('/')).origin);
    frame.contentWindow?.postMessage({ type: 'clickflow:layout', geometry, opening: dismissed ? 0 : opening }, new URL(chrome.runtime.getURL('/')).origin);
  }

  function mount() {
    if (!host.isConnected) document.documentElement.append(host);
    try { if (!host.matches(':popover-open')) host.showPopover(); } catch { /* Fixed-position fallback for older hosts. */ }
    place();
  }
  function show() { if (dismissed) opening++; dismissed = false; mount(); }
  function restoreFocus() {
    if (owns(document.activeElement) && lastFocus?.isConnected && !owns(lastFocus)) lastFocus.focus?.({ preventScroll: true });
  }
  function setHidden(value) {
    clearTimeout(restoreTimer);
    hidden = Boolean(value);
    place();
    if (hidden) restoreTimer = setTimeout(() => setHidden(false), 15000);
  }
  globalThis.ClickFlowLauncherHost = Object.freeze({ owns, show, setHidden, restoreFocus, dismiss() { dismissed = true; place(); restoreFocus(); },
    concealed: () => !host.isConnected || getComputedStyle(host).visibility === 'hidden',
    captureWithoutUI(capture) {
      const previous = host.style.visibility;
      host.style.setProperty('visibility', 'hidden', 'important');
      try { return capture(); } finally { host.style.setProperty('visibility', previous, 'important'); }
    },
    activeElement: () => owns(document.activeElement) ? (lastFocus?.isConnected ? lastFocus : document.body) : document.activeElement,
  });
  ClickFlowUIRegistry.register('launcher', ClickFlowLauncherHost);
  document.addEventListener('focusin', event => { if (!owns(event.target)) lastFocus = event.target; }, true);
  addEventListener('resize', place);
  visualViewport?.addEventListener('resize', place); visualViewport?.addEventListener('scroll', place);
  addEventListener('message', event => {
    const message = event.data;
    if (!event.isTrusted || event.source !== frame.contentWindow || event.origin !== `chrome-extension://${chrome.runtime.id}` || !message) return;
    if (message.type === 'size' && Number.isFinite(message.height)) { height = Math.max(110, Math.min(650, message.height)); place(); }
    if (message.type === 'busy') busy = message.value === true;
    if (message.type === 'hide' && (!busy || message.force === true)) { dismissed = true; place(); restoreFocus(); }
    if (message.type === 'drag-start' && Number.isFinite(message.x) && Number.isFinite(message.y)) drag = { x, y, screenX: message.x, screenY: message.y };
    if (message.type === 'drag-move' && drag && Number.isFinite(message.x) && Number.isFinite(message.y)) {
      x = drag.x + message.x - drag.screenX; y = drag.y + message.y - drag.screenY; place();
    }
    if (message.type === 'move-key' && ['left', 'right', 'up', 'down'].includes(message.direction)) {
      x += message.direction === 'left' ? -24 : message.direction === 'right' ? 24 : 0;
      y += message.direction === 'up' ? -24 : message.direction === 'down' ? 24 : 0; place();
    }
    if (message.type === 'drag-end' || message.type === 'move-key') {
      drag = null;
      const bounds = area();
      chrome.storage.local.set({ 'clickflow-launcher-position': { version: 2, x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height } }).catch(() => {});
    }
  });
  (async () => {
    const result = await chrome.runtime.sendMessage({ type: 'clickflow:register-host' });
    if (!result?.token) throw new Error(result?.error || 'Unable to authorize ClickFlow launcher.');
    token = result.token;
    const saved = (await chrome.storage.local.get('clickflow-launcher-position'))['clickflow-launcher-position'];
    const bounds = area();
    x = Number.isFinite(saved?.x) ? bounds.left + saved.x * bounds.width + (saved.version === 2 ? 0 : 142) : bounds.left + bounds.width - 70;
    y = Number.isFinite(saved?.y) ? bounds.top + saved.y * bounds.height + (saved.version === 2 ? 0 : 52) : bounds.top + bounds.height - 210;
    frame.src = chrome.runtime.getURL(`launcher.html#token=${encodeURIComponent(token)}`);
    mount();
  })().catch(error => { host.remove(); console.warn('[ClickFlow] Launcher unavailable:', error.message); });
})();
