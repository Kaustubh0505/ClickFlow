/* Isolated-world action feedback. Never supplies targets or dispatches website events. */
(() => {
  if (globalThis.ClickFlowVisuals) return;
  let active = globalThis.ClickFlowVisualsActive !== false;
  let enabled = true, host, root, pointer, last, timer, epoch = 0, concealed = false;
  const owned = new WeakSet();
  const owns = node => Boolean(node && (owned.has(node) || (root && node.getRootNode?.() === root)));
  function hide() { clearTimeout(timer); if (host) host.style.setProperty('visibility', 'hidden', 'important'); }
  function cancel() { epoch++; hide(); }
  function init() {
    if (host?.isConnected) return;
    host = document.createElement('div'); owned.add(host);
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;border:0!important;margin:0!important;padding:0!important;width:100vw!important;height:100vh!important;background:transparent!important;pointer-events:none!important;z-index:2147483647!important;';
    host.setAttribute('aria-hidden', 'true'); host.setAttribute('popover', 'manual');
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>:host,*{pointer-events:none!important}*{box-sizing:border-box}.pointer{position:absolute;left:0;top:0;width:28px;height:34px;filter:drop-shadow(0 0 3px #a78bfa) drop-shadow(0 0 8px #8b5cf6aa) drop-shadow(0 0 14px #7c3aed66)}</style><svg class="pointer" viewBox="0 0 28 34"><defs><linearGradient id="glow" x2="1" y2="1"><stop stop-color="#ede9fe"/><stop offset=".45" stop-color="#a78bfa"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><path d="M3 3 8 27 13 19 24 17Z" fill="url(#glow)" stroke="#f5f3ff" stroke-width="1.4" stroke-linejoin="round"/><path d="m23 2 1.2 3.8L28 7l-3.8 1.2L23 12l-1.2-3.8L18 7l3.8-1.2Z" fill="#ddd6fe"/></svg>`;
    pointer = root.querySelector('.pointer');
    document.documentElement.append(host);
    try { host.showPopover(); } catch { /* Fixed overlay fallback. */ }
    hide();
  }
  function rect(node) {
    if (node && globalThis.RelayDOM?.capture) return RelayDOM.capture().getVisibleRect?.(node) || null;
    const r = node?.getBoundingClientRect?.();
    const v = globalThis.visualViewport;
    const left = Math.max(r?.left ?? innerWidth - 48, v?.offsetLeft || 0, 0), top = Math.max(r?.top ?? innerHeight - 48, v?.offsetTop || 0, 0);
    const right = Math.min(r?.right ?? innerWidth - 16, innerWidth, (v?.offsetLeft || 0) + (v?.width || innerWidth));
    const bottom = Math.min(r?.bottom ?? innerHeight - 16, innerHeight, (v?.offsetTop || 0) + (v?.height || innerHeight));
    return right > left && bottom > top ? { left, top, width: right-left, height: bottom-top, x:(left+right)/2, y:(top+bottom)/2 } : null;
  }
  function show(node) {
    init(); const r = rect(node); if (!r || concealed || !active) return null;
    host.style.setProperty('visibility', 'visible', 'important'); pointer.style.display = 'block';
    pointer.style.transform = `translate(${r.x}px,${r.y}px)`; return r;
  }
  async function before(node, command) {
    const stamp = epoch;
    if (!enabled || !active || !['click','doubleClick','check','uncheck','choose','type','fill','clear','appendText','setValue','selectText','focus','scroll','scrollIn','waitFor','press'].includes(command.action)) return;
    try {
      const r = show(node); if (!r) return;
      const start = last || { x: innerWidth-36, y: innerHeight-36 }; last = { x:r.x, y:r.y };
      const end = `translate(${r.x}px,${r.y}px)`;
      pointer.style.transform = end;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const animation = pointer.animate([{transform:`translate(${start.x}px,${start.y}px)`},{transform:end}], {duration:280,easing:'cubic-bezier(.2,.7,.3,1)'});
        await animation.finished.catch(() => {});
      }
    } catch { hide(); }
    if (epoch !== stamp) throw Object.assign(new Error('Action animation cancelled.'), { dispatched:false });
  }
  function dispatched(node, command) {
    if (!enabled || !active) return;
    try {
      const r = show(node); if (!r) return;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches && ['click','doubleClick','check','uncheck','choose','press'].includes(command.action)) pointer.animate([{opacity:1},{opacity:.55},{opacity:1}],{duration:280});
      timer = setTimeout(hide, 420);
    } catch { hide(); }
  }
  function verified() { hide(); }
  const setActive = value => { active=Boolean(value); if (!active) hide(); };
  const setHidden = value => { concealed=Boolean(value); if (concealed) hide(); };
  globalThis.ClickFlowVisuals = Object.freeze({ before, dispatched, verified, hide, cancel, owns, setHidden, setActive, get epoch(){return epoch;} });
  // Reuse the registered UI exclusion hook for extraction, settling and approvals.
  const surface = Object.freeze({ owns, activeElement:()=>document.activeElement, setHidden, concealed:()=>!host || host.style.visibility==='hidden', captureWithoutUI(fn){hide();return fn();} });
  if (globalThis.ClickFlowUIRegistry) ClickFlowUIRegistry.register('cursor', surface); else globalThis.ClickFlowPageUI = surface;
  chrome.storage.local.get('clickflow-action-animations').then(value => { enabled=value['clickflow-action-animations']!=='false'; if (!enabled) cancel(); }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local' && changes['clickflow-action-animations']) {enabled=changes['clickflow-action-animations'].newValue!=='false';if(!enabled) cancel();}});
  try {
    const lifetime = chrome.runtime.connect({ name:'clickflow:visual-lifetime' });
    lifetime.onDisconnect.addListener(() => setActive(false));
  } catch { /* Runtime fixtures or an unavailable context need no persistent visual. */ }
  addEventListener('pagehide',cancel); document.addEventListener('visibilitychange',()=>{if(document.hidden) cancel();});
})();
