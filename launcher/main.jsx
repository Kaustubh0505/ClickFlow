import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { animate, motion, MotionConfig, useReducedMotion } from 'motion/react';
import { createBotVoice } from './bot-voice.mjs';
import { Robot } from './robot.jsx';
import { expressionFor } from './state.mjs';
import '../launcher-layout.js';
import '../voice-input.js';
import './style.css';

const preview = location.protocol !== 'chrome-extension:';
// Only layout messages cross into the webpage. Authentication stays inside extension messaging.
const bridge = (type, payload = {}) => { if (!preview) parent.postMessage({ type, ...payload }, '*'); };
function Glyph({ type }) {
  const paths = { expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 16l8-8M8 8h8v8', send: 'M12 19V5m-5 5 5-5 5 5', close: 'm6 6 12 12M6 18 18 6', stop: 'M6 6h12v12H6z', settings: 'M12 8v8m-4-4h8M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0' };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[type]} /></svg>;
}
function FloatingReview({ shared, onError, onPreview }) {
  const [pendingAttempt, setPending] = useState(null), [url, setURL] = useState(''), [remember, setRemember] = useState(false);
  const review = shared.execution?.confirmation, question = shared.clarification;
  const attempt = review?.attempt || 0, pending = pendingAttempt === attempt;
  async function respond(kind, value) {
    if (pending && kind !== 'cancel') return;
    setPending(attempt); onError('');
    try {
      if (preview) { onPreview({ execution: { running: false, status: kind === 'confirm' ? 'Demo action dispatched' : kind === 'answer' ? 'Destination selected' : 'Stopped', detail: 'Simulated preview result.' } }); return; }
      if (kind === 'confirm') {
        if (!(await RelayExtension.confirm(review.id))) throw new Error('This approval has already been resolved.');
      } else if (kind === 'answer') await RelayExtension.answerDestination(question.id, typeof value === 'number' ? undefined : value, remember, typeof value === 'number' ? value : undefined);
      else if (review) await RelayExtension.reject(review.id);
      else await RelayExtension.stop();
    } catch (error) { onError(error.message); setPending(null); }
  }
  if (review) return <section className="floating-review approval-review" aria-label="Review proposed action">
    <div className="approval-content" tabIndex={0} role="region" aria-label="Approval details">
      <h3>Approval required</h3><p className="review-origin">{review.title} · {review.origin}</p>
      <p><strong>{review.target}</strong></p><p>{RelayScript.displayMessage(review.reason, 'Review this action before continuing.')}</p>
      <p>Review the details on the website before approving.</p>
    </div>
    <div className="approval-footer">
      {review.notice && <p className="approval-notice" role="status">{review.notice}</p>}
      <div className="review-actions"><button type="button" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) respond('confirm'); }}>
        {({ send: 'Confirm and send', delete: 'Confirm deletion', publish: 'Confirm publishing', purchase: 'Confirm purchase', submit: 'Confirm submission' })[review.category] || 'Confirm action'}
      </button><button type="button" onClick={event => { if (event.nativeEvent.isTrusted) respond('cancel'); }}>Cancel</button></div>
    </div>
  </section>;
  if (question?.request.information) return <section className="floating-review" aria-label="Choose an option">
    <h3>{RelayScript.displayMessage(question.request.reason, 'Choose an option.')}</h3>
    {question.choices.map((choice, index) => <button type="button" className="destination-choice" disabled={pending} key={index}
      onClick={event => { if (event.nativeEvent.isTrusted) respond('answer', index); }}>{choice.title}</button>)}
    <div className="review-actions"><button type="button" onClick={event => { if (event.nativeEvent.isTrusted) respond('cancel'); }}>Cancel</button></div>
  </section>;
  if (question) return <section className="floating-review" aria-label="Choose website destination">
    <h3>{question.request.selectTab ? 'Where should ClickFlow continue?' : `Which website is “${question.request.name}”?`}</h3>
    {question.request.reason && <p>{RelayScript.displayMessage(question.request.reason, 'Choose where to continue this task.')}</p>}
    <div>
      {question.choices.map((choice, index) => <button type="button" className="destination-choice" disabled={pending} key={index}
        onClick={event => { if (event.nativeEvent.isTrusted) respond('answer', question.request.selectTab ? index : choice.url); }}>{choice.suggested && 'Suggested · '}{choice.title}<small>{choice.url}</small></button>)}
      {(!question.request.selectTab || question.request.allowAddress) && <details className="destination-alternate" open={!question.choices.length || undefined}>
        <summary>{question.choices.length ? 'Enter another address' : 'Enter a website address'}</summary>
        <form onSubmit={event => { event.preventDefault(); if (event.nativeEvent.isTrusted && url.trim()) respond('answer', url.trim()); }}>
          <label>Website address<input type="text" inputMode="url" required value={url} onChange={event => setURL(event.target.value)} placeholder="https://example.com" disabled={pending} /></label>
          <label className="remember-choice"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={pending} />Remember this name on this device</label>
          <button disabled={pending} type="submit">Continue</button>
        </form>
      </details>}
      <div className="review-actions"><button type="button" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) respond('cancel'); }}>Cancel</button></div>
    </div>
  </section>;
  return null;
}
function Launcher() {
  const [shared, setShared] = useState({}), [config, setConfig] = useState(null);
  const [task, setTask] = useState(globalThis.ClickFlowStorage?.getItem('clickflow-composer-draft') || ''), [error, setError] = useState(''), [starting, setStarting] = useState(false), [voiceState, setVoiceState] = useState({ phase: 'idle', message: '' });
  const voiceRef = useRef(null), inputRef = useRef(null);
  const [visible, setVisible] = useState(true), [dragging, setDragging] = useState(false), [previewPanel, setPreviewPanel] = useState(false), [celebrated, setCelebrated] = useState(false);
  const card = useRef(null), mascotRow = useRef(null);
  const [opening, setOpening] = useState(preview ? 1 : 0);
  const direction = useRef('below'), entrance = useRef(null);

  const [geometry, setGeometry] = useState(null);
  const [cardHeight, setCardHeight] = useState(160);
  const anchor = useRef({ x: innerWidth - 80, y: innerHeight - 210 });
  const shell = useRef(null), drag = useRef(null), lastDrag = useRef(0);
  const reduced = useReducedMotion(), execution = shared.execution;
  const reviewing = Boolean(execution?.confirmation);
  const busy = Boolean(execution?.running), stateMood = voiceState.phase === 'recording' ? 'listening' : expressionFor(execution), mood = stateMood === 'happy' && celebrated ? 'idle' : stateMood;
  const providerId = (busy && shared.task?.provider) || globalThis.ClickFlowStorage?.getItem('clickflow-provider') || 'openrouter';
  const provider = config?.providers?.find(item => item.id === providerId);
  const ready = preview || Boolean(provider?.configured && !config?.error);
  const generating = ['Generating action', 'Generating next action'].includes(execution?.status);
  const phase = generating ? 'Generate action' : execution?.status || 'Ready';
  const showThinkingDots = busy && (generating || phase === 'Replanning');
  const voiceActive = ['requesting', 'recording', 'transcribing'].includes(voiceState.phase);
  const recording = voiceState.phase === 'recording';
  useEffect(() => {
    if (preview) return;
    const voice = createBotVoice({
      extension: RelayExtension,
      onState: setVoiceState,
      onText(text) {
        const input = inputRef.current;
        if (!input) return;
        const draft = ClickFlowVoice.appendDraft(input.value, text);
        setTask(draft);
        globalThis.ClickFlowStorage?.setItem('clickflow-composer-draft', draft);
        input.focus();
      },
    });
    voiceRef.current = voice;
    const unbindShortcut = voice.bindShortcut(() => !preview && !RelayExtension.busy && inputRef.current && !inputRef.current.disabled);
    const close = () => voice.cancel();
    const hide = event => {
      if (event.source === parent && event.data?.type === 'clickflow:visibility' && event.data.visible === false) close();
    };
    addEventListener('pagehide', close);
    addEventListener('message', hide);
    return () => { unbindShortcut(); close(); voice.dispose(); removeEventListener('pagehide', close); removeEventListener('message', hide); };
  }, []);
  useEffect(() => { if (busy) voiceRef.current?.cancel(); }, [busy]);
  useEffect(() => { setCelebrated(false); if (stateMood === 'happy') { const timer = setTimeout(() => setCelebrated(true), 2000); return () => clearTimeout(timer); } }, [stateMood]);
  useEffect(() => {
    if (preview) return;
    const storage = globalThis.ClickFlowStorage;
    const syncDraft = () => setTask(storage.getItem('clickflow-composer-draft') || '');
    storage.ready.then(syncDraft);
    const unsubscribeDraft = storage.subscribe(keys => { if (keys.includes('clickflow-composer-draft')) syncDraft(); });
    const unsubscribe = RelayExtension.subscribe((value, settings) => { setShared(value); setConfig(settings); });
    return () => { unsubscribe(); unsubscribeDraft(); };
  }, []);
  useEffect(() => {
    bridge('busy', { value: busy });
    if (!card.current) return;
    const observer = new ResizeObserver(() => {
      const detail = card.current.querySelector('.approval-content');
      const overflow = detail ? detail.scrollHeight - detail.clientHeight : 0;
      const height = Math.min(650, card.current.scrollHeight + overflow + 8);
      setCardHeight(height); bridge('size', { height });
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [busy, visible, shared.clarification, execution?.confirmation, execution?.completed]);
  useEffect(() => {
    const update = event => {
      if (event.source === parent && event.data?.type === 'clickflow:layout' && event.origin !== location.origin) {
        setGeometry(event.data.geometry);
        setOpening(event.data.opening || 0);
      }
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
  const placed = Boolean(geometry);
  useLayoutEffect(() => { direction.current = geometry?.direction; }, [geometry]);
  useLayoutEffect(() => {
    if (!opening || !visible || !placed || reduced) return;
    const enter = (node, offset, duration, delay) => animate(node,
      { opacity: [0, 1], transform: [`translateY(${offset}px)`, 'translateY(0px)'] },
      { duration, delay, ease: 'easeOut' });
    const mascot = enter(mascotRow.current, 6, .16, 0);
    const box = enter(card.current, direction.current === 'above' ? 4 : -4, .18, .04);
    entrance.current = () => { mascot.cancel(); box.cancel(); };
    return () => { entrance.current?.(); entrance.current = null; };
  }, [opening, visible, placed, reduced]);
  function openPanel(event) {
    if (event && !event.nativeEvent.isTrusted) return;
    voiceRef.current?.cancel();
    if (preview) { setPreviewPanel(true); return; }
    RelayExtension.openPanel().catch(failure => setError(failure.message));
  }
  function pointerDown(event) {
    if (event.button !== 0 || !event.isPrimary || !event.nativeEvent.isTrusted || drag.current) return;
    entrance.current?.();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.screenX, y: event.screenY, moved: false, anchor: { ...anchor.current } };
    if (!preview) bridge('drag-start', { x: event.screenX, y: event.screenY });
  }
  function pointerMove(event) {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (!start.moved && Math.hypot(event.screenX - start.x, event.screenY - start.y) >= 6) {
      start.moved = true; setDragging(true);
    }
    if (!start.moved) return;
    if (preview) {
      const next = ClickFlowLayout.layout({ x: start.anchor.x + event.screenX - start.x,
        y: start.anchor.y + event.screenY - start.y, width: innerWidth, height: innerHeight, cardHeight });
      anchor.current = { x: next.x, y: next.y }; setGeometry(next);
    } else bridge('drag-move', { x: event.screenX, y: event.screenY });
  }
  function pointerUp(event) {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (start.moved) lastDrag.current = Date.now();
    drag.current = null; setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    bridge('drag-end');
  }
  async function submit(event) {
    event.preventDefault();
    if (!event.nativeEvent.isTrusted || !task.trim() || task.length > 2000 || busy || starting || voiceActive || !ready) return;
    setError(''); setStarting(true);
    try {
      if (preview) {
        setShared({ execution: { status: 'Generating action', running: true, step: 1, detail: 'Preview only. No browser actions are running.' } });
      } else {
        await RelayExtension.start(task);
      }
      setTask(''); globalThis.ClickFlowStorage?.setItem('clickflow-composer-draft', '');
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
      <div ref={mascotRow} className="mascot-row" style={geometry ? { left: geometry.robotLeft, top: geometry.robotTop } : undefined}>
        <span className="mascot-glow" />
        <motion.button type="button" className="mascot-handle" aria-label="Open ClickFlow side panel. Drag to move; use arrow keys to reposition."
          title="Drag to move · Double-click to open panel" animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 26 }}
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={pointerUp} onDragStart={event => event.preventDefault()}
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
          }}><Robot mood={mood} dragging={dragging} /></motion.button>

      </div>
      <motion.div ref={card} className={`task-card${reviewing ? ' is-reviewing' : ''}`} initial={false}
        style={geometry ? { left: geometry.cardLeft, top: geometry.cardTop, width: geometry.cardWidth, maxHeight: geometry.cardHeight } : undefined}
        transition={{ duration: reduced ? 0 : 0.16 }}>
        <div className="widget-topline">
          <label className="widget-wordmark" htmlFor={reviewing ? undefined : "floating-task"}>ClickFlow<span>.</span></label>
          <button type="button" className="small-button" onClick={openPanel} aria-label="Open side panel and settings" title="Open side panel"><Glyph type="expand" /></button>
          {reviewing && <button type="button" className="small-button" onClick={stop} aria-label="Stop task" title="Stop task"><Glyph type="stop" /></button>}
          {!busy && !starting ? <button type="button" className="small-button" onClick={() => { voiceRef.current?.cancel(); if (preview) setVisible(false); else RelayExtension.hideBot(); }} aria-label="Hide ClickFlow"><Glyph type="close" /></button> : null}
        </div>
        {!reviewing && <>
        <form onSubmit={submit} className="floating-composer">
          <textarea ref={inputRef} id="floating-task" rows="2" maxLength={2000} placeholder="What should I do?" value={task} disabled={busy || starting}
            onPointerDown={event => { event.currentTarget.dataset.pointerFocus = "true"; }}
            onBlur={event => { delete event.currentTarget.dataset.pointerFocus; }}
            onChange={event => { setTask(event.target.value); globalThis.ClickFlowStorage?.setItem('clickflow-composer-draft', event.target.value); }} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && globalThis.ClickFlowStorage?.getItem('relay-ui-enter-to-send') !== 'false') { event.preventDefault(); if (!event.repeat) submit(event); }
            }} />
          {voiceActive && <button type="button" className="voice-cancel-widget" onClick={() => voiceRef.current?.cancel()} aria-label="Cancel voice input" title="Cancel voice input">×</button>}
          <button type="button" className={`voice-widget${recording ? ' recording' : ''}`}
            disabled={preview || (!recording && (voiceActive || busy || starting))} aria-pressed={recording}
            onClick={event => {
              if (!event.nativeEvent.isTrusted) return;
              if (recording) voiceRef.current?.stop();
              else voiceRef.current?.start();
            }} aria-label={recording ? 'Stop recording' : 'Start voice input'} title={recording ? 'Stop recording' : ClickFlowVoice.micTitle()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0m5 5v4m-4 0h8"/></svg>
          </button>
          {busy ? <button type="button" className="send-widget stop-widget" onClick={stop} aria-label="Stop task" title="Stop task"><Glyph type="stop" /></button> : <button className="send-widget" type="submit" disabled={!task.trim() || !ready || starting || voiceActive} aria-label="Run task"><Glyph type="send" /></button>}
        </form>
        {execution?.plan && <details className="execution-plan"><summary>Task plan</summary>
          <ol>{[...execution.plan.done, ...execution.plan.remaining].map((step, index) =>
            <li key={index}>{index < execution.plan.done.length ? 'Verified · ' : ''}{step.goal}<small>{step.success}</small></li>)}</ol>
        </details>}
        {execution?.status && <div className="widget-status" role="status" aria-live="polite">{!showThinkingDots && <span className={`activity-dot ${busy ? 'active' : ''}`} />}<span>{execution?.step ? `Step ${execution.step} · ` : ''}{phase}{showThinkingDots && <span className="bot-thinking-dots" aria-hidden="true"><i /><i /><i /></span>}</span></div>}
        {execution?.status === 'Tab actions required' && <button type="button" className="review-button" onClick={event => {
          if (event.nativeEvent.isTrusted) RelayExtension.openTabSettings().catch(error => setError(error.message));
        }}>Open Tab actions settings</button>}
        {busy && execution?.retryId && <button type="button" className="review-button" onClick={() => RelayExtension.retry(execution.retryId).catch(e => setError(e.message))}>Retry now</button>}
        {voiceState.message && <div className="widget-status" role="status" aria-live="polite">{voiceState.message}</div>}
        {voiceState.phase === 'microphone-error' && !preview && <button type="button" className="review-button" onClick={() => RelayExtension.voicePermission().catch(failure => setError(failure.message))}>Enable microphone</button>}
        {detail ? <p className={`widget-detail ${error || mood === 'concerned' ? 'error' : ''}`}>{RelayScript.displayMessage(detail, execution?.status || 'The action could not run.')}</p> : null}
        {!ready && config ? <button type="button" className="review-button" onClick={event => {
          if (!preview && !config.error && globalThis.ClickFlowCloud && event.nativeEvent.isTrusted) {
            RelayExtension.openKeySettings().catch(failure => setError(failure.message));
          } else openPanel(event);
        }}>{config.error ? 'Open side panel' : globalThis.ClickFlowCloud ? 'Add API key' : 'Open settings'} <span>↗</span></button> : null}
        </>}
        {reviewing && error && <p className="widget-detail error" role="alert">{error}</p>}
        <FloatingReview key={execution?.confirmation?.id || shared.clarification?.id || 'none'} shared={shared}
          onError={setError} onPreview={setShared} />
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
