import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, MotionConfig, useReducedMotion } from 'motion/react';
import { useRive, Layout, Fit, Alignment, RuntimeLoader } from '@rive-app/react-canvas';
import { expressionFor } from './state.mjs';
import '../launcher-layout.js';
import './style.css';

const preview = location.protocol !== 'chrome-extension:';
// Only layout messages cross into the webpage. Authentication stays inside extension messaging.
const bridge = (type, payload = {}) => { if (!preview) parent.postMessage({ type, ...payload }, '*'); };
RuntimeLoader.setWasmUrl(new URL('assets/rive.wasm', document.baseURI).href);
RuntimeLoader.setWasmFallbackUrl(null);
const expressions = { idle: 0, thinking: 4, working: 0, waiting: 4, happy: 1, concerned: 2 };

function Robot({ mood }) {
  const reduced = useReducedMotion(), [failed, setFailed] = useState(false);
  const { rive, RiveComponent } = useRive({
    src: new URL('assets/clickflow-robot.riv', document.baseURI).href,
    artboard: 'Artboard', stateMachine: 'State Machine 1', autoplay: !reduced,
    layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
    onLoadError: () => setFailed(true),
  });
  useEffect(() => {
    if (!rive) return;
    const inputs = rive.stateMachineInputs('State Machine 1') || [];
    const expression = inputs.find(input => input.name === 'Expressions');
    const tracking = inputs.find(input => input.name === 'IsTracking');
    if (tracking) tracking.value = false;
    if (expression) expression.value = expressions[mood];
    const visibility = () => {
      if (document.hidden || reduced) { rive.pause(); rive.drawFrame(); }
      else rive.play('State Machine 1');
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [rive, mood, reduced]);
  return <div className={`robot-portrait mood-${mood}`} aria-hidden="true">
    <img className="robot-fallback" src="assets/robot-3d.png" alt="" /><span className={"static-eyes " + mood}>● ●</span>
    {!failed && <div className="rive-face"><div className={`rive-art ${rive ? 'loaded' : ''}`}><RiveComponent /></div></div>}
  </div>;
}
function Glyph({ type }) {
  const paths = { expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 16l8-8M8 8h8v8', send: 'M12 19V5m-5 5 5-5 5 5', close: 'm6 6 12 12M6 18 18 6', stop: 'M6 6h12v12H6z', settings: 'M12 8v8m-4-4h8M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0' };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[type]} /></svg>;
}
function FloatingReview({ shared, onError, onPreview }) {
  const [pending, setPending] = useState(false), [url, setURL] = useState(''), [remember, setRemember] = useState(false);
  const review = shared.execution?.confirmation, question = shared.clarification;
  async function respond(kind, value) {
    if (pending) return;
    setPending(true); onError('');
    try {
      if (preview) { onPreview({ execution: { running: false, status: kind === 'confirm' ? 'Demo action dispatched' : kind === 'answer' ? 'Destination selected' : 'Stopped', detail: 'Simulated preview result.' } }); return; }
      if (kind === 'confirm') {
        if (!(await RelayExtension.confirm(review.id))) throw new Error('This approval has already been resolved.');
      } else if (kind === 'answer') await RelayExtension.answerDestination(question.id, value, remember);
      else if (review) await RelayExtension.reject(review.id);
      else await RelayExtension.stop();
    } catch (error) { onError(error.message); setPending(false); }
  }
  if (review) return <section className="floating-review" aria-label="Review proposed action">
    <h3>Approval required</h3><p className="review-origin">{review.title} · {review.origin}</p>
    <p><strong>{review.target}</strong></p><p>{review.reason}</p>
    <p>Review the details on the website before approving.</p>
    <details><summary>Details</summary><code>{review.command}</code></details>
    <div className="review-actions"><button type="button" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) respond('confirm'); }}>
      {({ send: 'Confirm and send', delete: 'Confirm deletion', publish: 'Confirm publishing', purchase: 'Confirm purchase' })[review.category] || 'Confirm action'}
    </button><button type="button" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) respond('cancel'); }}>Cancel</button></div>
  </section>;
  if (question) return <section className="floating-review" aria-label="Choose website destination">
    <h3>Which website is “{question.request.name}”?</h3>
    <form onSubmit={event => { event.preventDefault(); if (event.nativeEvent.isTrusted) respond('answer', url); }}>
      {question.choices.map((choice, index) => <button type="button" className="destination-choice" disabled={pending} key={index}
        onClick={event => { if (event.nativeEvent.isTrusted) respond('answer', choice.url); }}>{choice.title}<small>{choice.url}</small></button>)}
      <label>Website URL<input type="url" required value={url} onChange={event => setURL(event.target.value)} placeholder="https://example.com" disabled={pending} /></label>
      <label className="remember-choice"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={pending} />Remember this name on this device</label>
      <div className="review-actions"><button disabled={pending} type="submit">Continue</button><button type="button" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) respond('cancel'); }}>Cancel</button></div>
    </form>
  </section>;
  return null;
}
function Launcher() {
  const [shared, setShared] = useState({}), [config, setConfig] = useState(null);
  const [task, setTask] = useState(''), [error, setError] = useState(''), [starting, setStarting] = useState(false);
  const [visible, setVisible] = useState(true), [dragging, setDragging] = useState(false), [previewPanel, setPreviewPanel] = useState(false), [celebrated, setCelebrated] = useState(false);
  const card = useRef(null);
  const [geometry, setGeometry] = useState(null);
  const [cardHeight, setCardHeight] = useState(160);
  const anchor = useRef({ x: innerWidth - 80, y: innerHeight - 210 });
  const shell = useRef(null), drag = useRef(null), lastDrag = useRef(0);
  const reduced = useReducedMotion(), execution = shared.execution;
  const busy = Boolean(execution?.running), stateMood = expressionFor(execution), mood = stateMood === 'happy' && celebrated ? 'idle' : stateMood;
  const providerId = globalThis.ClickFlowStorage?.getItem('clickflow-provider') || 'openrouter';
  const provider = config?.providers?.find(item => item.id === providerId);
  const ready = preview || Boolean(provider?.configured && !config?.error);
  const phase = execution?.status || 'Ready';
  useEffect(() => { setCelebrated(false); if (stateMood === 'happy') { const timer = setTimeout(() => setCelebrated(true), 2400); return () => clearTimeout(timer); } }, [stateMood]);
  useEffect(() => {
    if (preview) return;
    return RelayExtension.subscribe((value, settings) => { setShared(value); setConfig(settings); });
  }, []);
  useEffect(() => {
    bridge('busy', { value: busy });
    if (!card.current) return;
    const observer = new ResizeObserver(() => {
      const height = Math.min(650, card.current.scrollHeight + 8);
      setCardHeight(height); bridge('size', { height });
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [busy, visible, shared.clarification, execution?.confirmation, execution?.completed]);
  useEffect(() => {
    const update = event => {
      if (event.source === parent && event.data?.type === 'clickflow:layout' && event.origin !== location.origin) setGeometry(event.data.geometry);
    };
    if (!preview) { addEventListener('message', update); return () => removeEventListener('message', update); }
    const place = () => setGeometry(ClickFlowLayout.layout({ ...anchor.current, width: innerWidth, height: innerHeight, cardHeight }));
    place(); addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [cardHeight]);
  useEffect(() => {
    if (!preview) return;
    const change = event => { setVisible(true); setShared(event.detail?.clarification ? event.detail : { execution: event.detail }); setError(''); };
    addEventListener('clickflow:preview-state', change);
    return () => removeEventListener('clickflow:preview-state', change);
  }, []);
  function openPanel(event) {
    if (event && !event.nativeEvent.isTrusted) return;
    if (preview) { setPreviewPanel(true); return; }
    RelayExtension.openPanel().catch(failure => setError(failure.message));
  }
  function pointerDown(event) {
    if (event.button !== 0 || !event.nativeEvent.isTrusted) return;
    drag.current = { x: event.screenX, y: event.screenY, moved: false };
    if (preview) { event.currentTarget.setPointerCapture(event.pointerId); drag.current.anchor = { ...anchor.current }; } else {
      event.currentTarget.setPointerCapture(event.pointerId);
      bridge('drag-start', { x: event.screenX, y: event.screenY });
    }
  }
  function pointerMove(event) {
    const start = drag.current; if (!start) return;
    if (!start.moved && Math.hypot(event.screenX - start.x, event.screenY - start.y) > 6) { start.moved = true; setDragging(true); }
    if (start.moved) {
      if (preview) {
        anchor.current = { x: start.anchor.x + event.screenX - start.x, y: start.anchor.y + event.screenY - start.y };
        const next = ClickFlowLayout.layout({ ...anchor.current, width: innerWidth, height: innerHeight, cardHeight });
        anchor.current = { x: next.x, y: next.y }; setGeometry(next);
      } else bridge('drag-move', { x: event.screenX, y: event.screenY });
    }
  }
  function pointerUp() {
    if (drag.current?.moved) lastDrag.current = Date.now();
    drag.current = null; setDragging(false); bridge('drag-end');
  }
  async function submit(event) {
    event.preventDefault();
    if (!event.nativeEvent.isTrusted || !task.trim() || task.length > 2000 || busy || starting || !ready) return;
    setError(''); setStarting(true);
    try {
      if (preview) {
        setShared({ execution: { status: 'Generating next action', running: true, step: 1, detail: 'Preview only. No browser actions are running.' } });
      } else {
        await RelayExtension.start(task);
      }
      setTask('');
    } catch (failure) { setError(failure.message); }
    finally { setStarting(false); }
  }
  function stop(event) {
    if (!event.nativeEvent.isTrusted) return;
    if (preview) setShared({ execution: { status: 'Stopped', detail: 'Stopped by user.', running: false } });
    else RelayExtension.stop();
  }
  const detail = error || config?.error || (!ready && config ? 'Set up your provider in the side panel.' : execution?.detail);
  return <MotionConfig reducedMotion="user">
    {!visible && preview ? <button className="restore-preview" onClick={() => setVisible(true)}>Show ClickFlow</button> : null}
    {visible ? <motion.section ref={shell} className={`launcher ${preview ? 'preview-launcher' : ''}`} aria-label="ClickFlow assistant"
      style={geometry ? { position: preview ? 'fixed' : 'relative', width: geometry.width, height: geometry.height,
        ...(preview ? { left: geometry.left, top: geometry.top, right: 'auto', bottom: 'auto' } : {}) } : undefined} initial={false}>
      <div className="mascot-row" style={geometry ? { left: geometry.robotLeft, top: geometry.robotTop } : undefined}>
        <span className="mascot-glow" />
        <motion.button type="button" className="mascot-handle" aria-label="Open ClickFlow side panel. Drag to move; use arrow keys to reposition."
          title="Drag to move · Double-click to open panel" animate={{ scale: dragging && !reduced ? 1.06 : 1, rotate: dragging && !reduced ? -4 : 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 26 }}
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}
          onDoubleClick={event => { if (Date.now() - lastDrag.current > 450) openPanel(event); }}
          onKeyDown={event => {
            if (['Enter', ' '].includes(event.key)) { event.preventDefault(); openPanel(event); }
            if (event.key.startsWith('Arrow')) {
              event.preventDefault(); const direction = event.key.slice(5).toLowerCase();
              if (preview) {
                anchor.current.x += direction === 'left' ? -24 : direction === 'right' ? 24 : 0;
                anchor.current.y += direction === 'up' ? -24 : direction === 'down' ? 24 : 0;
                setGeometry(ClickFlowLayout.layout({ ...anchor.current, width: innerWidth, height: innerHeight, cardHeight }));
              }
              else bridge('move-key', { direction });
            }
          }}><Robot mood={mood} /></motion.button>
        {mood !== 'idle' && <span className={`mood-signal ${mood}`} aria-hidden="true">{{ thinking: '···', working: '↗', waiting: '?', happy: '✓', concerned: '!' }[mood]}</span>}
      </div>
      <motion.div ref={card} className="task-card" initial={false}
        style={geometry ? { left: geometry.cardLeft, top: geometry.cardTop, width: geometry.cardWidth, maxHeight: geometry.cardHeight } : undefined}
        transition={{ duration: reduced ? 0 : 0.16 }}>
        <div className="widget-topline"><span className="widget-wordmark">clickflow<span>.</span></span><span className="widget-provider">{preview ? 'PREVIEW' : provider?.name?.replace(' (direct)', '') || 'Connecting'}</span>
          <button type="button" className="small-button" onClick={openPanel} aria-label="Open side panel and settings" title="Open side panel"><Glyph type="expand" /></button>
          {!busy && !starting ? <button type="button" className="small-button" onClick={() => { if (preview) setVisible(false); else bridge('hide'); }} aria-label="Hide ClickFlow"><Glyph type="close" /></button> : null}
        </div>
        <form onSubmit={submit} className="floating-composer">
          <label className="sr-only" htmlFor="floating-task">Describe your browser task</label>
          <textarea id="floating-task" rows="1" maxLength={2000} placeholder="Ask ClickFlow to do something…" value={task} disabled={busy || starting}
            onChange={event => setTask(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && globalThis.ClickFlowStorage?.getItem('relay-ui-enter-to-send') !== 'false') { event.preventDefault(); event.currentTarget.form.requestSubmit(); }
            }} />
          {busy ? <button type="button" className="send-widget stop-widget" onClick={stop} aria-label="Stop task" title="Stop task"><Glyph type="stop" /></button> : <button className="send-widget" type="submit" disabled={!task.trim() || !ready || starting} aria-label="Run task"><Glyph type="send" /></button>}
        </form>
        <div className="widget-status" role="status" aria-live="polite"><span className={`activity-dot ${busy ? 'active' : ''}`} /><span>{execution?.step ? `Step ${execution.step} · ` : ''}{phase}</span></div>
        {detail ? <p className={`widget-detail ${error || mood === 'concerned' ? 'error' : ''}`}>{detail}</p> : null}
        <FloatingReview key={execution?.confirmation?.id || shared.clarification?.id || 'none'} shared={shared}
          onError={setError} onPreview={setShared} />
        {execution?.completed?.length ? <details className="command-history"><summary>Command history ({execution.completed.length})</summary><ol>{execution.completed.map((item, index) => <li key={index}><code>{item.command}</code><p>{item.outcome}{item.editVerified ? ' · text verified' : ''}</p></li>)}</ol></details> : null}
        {!ready && config ? <button type="button" className="review-button" onClick={openPanel}>Open settings <span>↗</span></button> : null}
      </motion.div>
    </motion.section> : null}
    {previewPanel && <motion.aside className="preview-panel" aria-label="Side panel preview"
      initial={reduced ? false : { x: 12, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: reduced ? 0 : 0.16 }}>
      <button className="small-button" onClick={() => setPreviewPanel(false)} aria-label="Close preview panel"><Glyph type="close" /></button>
      <h2>Side panel preview</h2>
      <p>The installed panel shows your task history, provider settings and actions awaiting approval.</p>
      <a href="index.html">Explore the full panel ↗</a>
    </motion.aside>}
  </MotionConfig>;
}
createRoot(document.getElementById('launcher-root')).render(<Launcher />);
