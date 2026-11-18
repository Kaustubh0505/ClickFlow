import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, MotionConfig, useReducedMotion } from 'motion/react';
import { Robot } from './robot.jsx';
import { expressionFor } from './state.mjs';
import '../launcher-layout.js';
import './style.css';

const preview = location.protocol !== 'chrome-extension:';
// Only layout messages cross into the webpage. Authentication stays inside extension messaging.
const bridge = (type, payload = {}) => { if (!preview) parent.postMessage({ type, ...payload }, '*'); };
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
  const [task, setTask] = useState(globalThis.ClickFlowStorage?.getItem('clickflow-composer-draft') || ''), [error, setError] = useState(''), [starting, setStarting] = useState(false), [voiceState, setVoiceState] = useState(''), [voiceText, setVoiceText] = useState('');
  const voiceRef = useRef(null), voiceTextRef = useRef(''), cancelVoice = useRef(false), voiceSubmitRef = useRef(false);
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
  useEffect(() => { setCelebrated(false); if (stateMood === 'happy') { const timer = setTimeout(() => setCelebrated(true), 2000); return () => clearTimeout(timer); } }, [stateMood]);
  useEffect(() => {
    if (preview) return;
    return RelayExtension.subscribe((value, settings) => { setShared(value); setConfig(settings); setTask(globalThis.ClickFlowStorage?.getItem('clickflow-composer-draft') || ''); });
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
    if (event.button !== 0 || !event.isPrimary || !event.nativeEvent.isTrusted || drag.current) return;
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
    const voiceSubmit = voiceSubmitRef.current; voiceSubmitRef.current = false;
    if ((!event.nativeEvent.isTrusted && !voiceSubmit) || !task.trim() || task.length > 2000 || busy || starting || !ready) return;
    setError(''); setStarting(true);
    try {
      if (preview) {
        setShared({ execution: { status: 'Generating next action', running: true, step: 1, detail: 'Preview only. No browser actions are running.' } });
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
  function beginVoice() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { setError('Voice input is unavailable in this Chrome session.'); return; }
    const recognition = new Recognition(); voiceRef.current = recognition; voiceTextRef.current = ''; cancelVoice.current = false;
    recognition.lang = navigator.language || 'en-US'; recognition.continuous = false; recognition.interimResults = true;
    setError(''); setVoiceText(''); setVoiceState('Listening…');
    recognition.onresult = event => { let interim=''; for(let i=event.resultIndex;i<event.results.length;i++){ const part=event.results[i][0].transcript; if(event.results[i].isFinal) voiceTextRef.current += part; else interim += part; } setVoiceText(voiceTextRef.current + interim); };
    recognition.onerror = event => { if(event.error==='not-allowed') setError('Microphone permission was denied.'); else if(event.error!=='aborted') setError('Voice recognition failed. Please try again.'); };
    recognition.onend = () => { voiceRef.current=null; setVoiceState(''); if(cancelVoice.current) return; const text=voiceTextRef.current.trim().slice(0,2000); if(!text){setVoiceText('');setError('No speech recognized.');return;} setTask(text); globalThis.ClickFlowStorage?.setItem('clickflow-composer-draft',text); setVoiceState('Starting task…'); setTimeout(()=>{voiceSubmitRef.current=true;document.getElementById('floating-task')?.form?.requestSubmit();},0); };
    try { recognition.start(); } catch { voiceRef.current=null; setVoiceState(''); setError('Could not start voice input.'); }
  }
  function cancelVoiceInput() { if(!voiceRef.current)return; cancelVoice.current=true; voiceRef.current.abort(); voiceRef.current=null; setVoiceState(''); setVoiceText(''); }
  const detail = error || config?.error || (!ready && config ? 'Set up your provider in the side panel.' : execution?.detail);
  return <MotionConfig reducedMotion="user">
    {!visible && preview ? <button className="restore-preview" onClick={() => setVisible(true)}>Show ClickFlow</button> : null}
    {visible ? <motion.section ref={shell} className={`launcher ${preview ? 'preview-launcher' : ''}`} aria-label="ClickFlow assistant"
      style={geometry ? { position: preview ? 'fixed' : 'relative', width: geometry.width, height: geometry.height,
        ...(preview ? { left: geometry.left, top: geometry.top, right: 'auto', bottom: 'auto' } : {}) } : undefined} initial={false}>
      <div className="mascot-row" style={geometry ? { left: geometry.robotLeft, top: geometry.robotTop } : undefined}>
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
      <motion.div ref={card} className="task-card" initial={false}
        style={geometry ? { left: geometry.cardLeft, top: geometry.cardTop, width: geometry.cardWidth, maxHeight: geometry.cardHeight } : undefined}
        transition={{ duration: reduced ? 0 : 0.16 }}>
        <div className="widget-topline">
          <button type="button" className="small-button" onClick={openPanel} aria-label="Open side panel and settings" title="Open side panel"><Glyph type="expand" /></button>
          {!busy && !starting ? <button type="button" className="small-button" onClick={() => { if (preview) setVisible(false); else RelayExtension.hideBot(); }} aria-label="Hide ClickFlow"><Glyph type="close" /></button> : null}
        </div>
        <form onSubmit={submit} className="floating-composer">
          <label className="sr-only" htmlFor="floating-task">Describe your browser task</label>
          <textarea id="floating-task" rows="1" maxLength={2000} placeholder="Ask ClickFlow…" value={voiceText || task} disabled={busy || starting}
            onChange={event => { setTask(event.target.value); globalThis.ClickFlowStorage?.setItem('clickflow-composer-draft', event.target.value); }} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && globalThis.ClickFlowStorage?.getItem('relay-ui-enter-to-send') !== 'false') { event.preventDefault(); event.currentTarget.form.requestSubmit(); }
            }} />
          {voiceState ? <><button type="button" className="voice-cancel-widget" onClick={cancelVoiceInput} aria-label="Cancel voice input" title="Cancel voice input">×</button><button type="button" className="voice-widget recording" onClick={()=>voiceRef.current?.stop()} aria-label="Stop listening and run task" title="Stop listening and run task">■</button></> : <button type="button" className="voice-widget" onClick={beginVoice} aria-label="Start voice input" title="Speak a task"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0m5 5v4m-4 0h8"/></svg></button>}
          {busy ? <button type="button" className="send-widget stop-widget" onClick={stop} aria-label="Stop task" title="Stop task"><Glyph type="stop" /></button> : <button className="send-widget" type="submit" disabled={!task.trim() || !ready || starting} aria-label="Run task"><Glyph type="send" /></button>}
        </form>
        {execution?.status && <div className="widget-status" role="status" aria-live="polite"><span className={`activity-dot ${busy ? 'active' : ''}`} /><span>{execution?.step ? `Step ${execution.step} · ` : ''}{phase}</span></div>}
        {voiceState && <div className="widget-status" role="status" aria-live="polite">{voiceState}</div>}
        {detail ? <p className={`widget-detail ${error || mood === 'concerned' ? 'error' : ''}`}>{detail}</p> : null}
        <FloatingReview key={execution?.confirmation?.id || shared.clarification?.id || 'none'} shared={shared}
          onError={setError} onPreview={setShared} />
        {execution?.completed?.length ? <details className="command-history"><summary>Command history ({execution.completed.length})</summary><ol>{execution.completed.map((item, index) => <li key={index}><code>{item.command}</code><p>{item.outcome}{item.editVerified ? ' · text verified' : ''}</p></li>)}</ol></details> : null}
        {!ready && config ? <button type="button" className="review-button" onClick={event => {
          if (!preview && globalThis.ClickFlowCloud && event.nativeEvent.isTrusted) {
            RelayExtension.openKeySettings().catch(failure => setError(failure.message));
          } else openPanel(event);
        }}>{globalThis.ClickFlowCloud ? 'Add API key' : 'Open settings'} <span>↗</span></button> : null}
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
