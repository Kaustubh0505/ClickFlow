const byId = id => document.getElementById(id);
const screen = document.querySelector('.screen');
const page = document.querySelector('.page');
const cursor = document.querySelector('.cursor');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const draft = 'Hi team, our launch is confirmed for Friday at 10 AM. The launch checklist is ready for review.';
const frames = [
  ['search', 'Searching the workspace'],
  ['checklist', 'Opening launch checklist'],
  ['doc-detail', 'Found the Friday launch time'],
  ['mail-tab', 'Switching to team mail'],
  ['body-text', 'Drafting the update'],
  ['confirm', 'Waiting for your approval']
];
let phase = 'ready';
let timer;
let frame = 0;

function pointAt(id) {
  const target = byId(id).getBoundingClientRect();
  const bounds = page.getBoundingClientRect();
  const transform = 'translate(' + (target.left - bounds.left + Math.min(28, target.width / 2)) + 'px,' +
    (target.top - bounds.top + target.height * 0.6) + 'px)';
  if (window.ClickFlowSiteMotion) {
    window.ClickFlowSiteMotion.moveCursor(transform, id !== 'confirm');
  } else {
    cursor.style.transform = transform;
    cursor.style.opacity = id === 'confirm' ? '0' : '1';
  }
}

function showFrame() {
  if (phase !== 'running') return;
  const [target, label] = frames[frame];
  byId('status').textContent = label;
  if (frame === 0) byId('query').textContent = 'launch checklist';
  if (frame === 2) byId('doc-detail').hidden = false;
  if (frame === 3) {
    byId('workspace').hidden = true;
    byId('mail').hidden = false;
    window.ClickFlowSiteMotion?.enter(byId('mail'));
    byId('address').textContent = 'mail.demo / compose';
    byId('workspace-tab').classList.remove('active');
    byId('mail-tab').classList.add('active');
  }
  if (frame === 4) byId('body-text').textContent = draft;
  if (frame === frames.length - 1) {
    phase = 'approval';
    const moveFocus = screen.contains(document.activeElement);
    byId('decisions').hidden = false;
    window.ClickFlowSiteMotion?.enter(byId('decisions'), 0, 4);
    byId('run').hidden = true;
    if (moveFocus) byId('cancel').focus({ preventScroll: true });
  }
  pointAt(target);
  if (phase === 'running') {
    frame++;
    timer = setTimeout(showFrame, 1450);
  }
}

function start() {
  if (phase === 'running' || phase === 'approval') {
    screen.focus();
    return;
  }
  window.ClickFlowSiteMotion?.cancelDemo();
  phase = 'running';
  frame = 0;
  byId('workspace').hidden = false;
  byId('mail').hidden = true;
  byId('doc-detail').hidden = true;
  byId('workspace-tab').classList.add('active');
  byId('mail-tab').classList.remove('active');
  byId('address').textContent = 'workspace.demo / projects';
  byId('body-text').textContent = '';
  byId('run').textContent = 'Stop demo';
  screen.focus({ preventScroll: true });
  screen.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'nearest' });
  showFrame();
}

function finish(message) {
  clearTimeout(timer);
  phase = 'finished';
  window.ClickFlowSiteMotion?.cancelDemo();
  cursor.style.opacity = '0';
  byId('status').textContent = message;
  byId('decisions').hidden = true;
  byId('run').hidden = false;
  byId('run').textContent = 'Replay';
  byId('run').focus({ preventScroll: true });
}

byId('try').addEventListener('click', start);
byId('run').addEventListener('click', event => {
  if (event.detail > 1) return;
  if (phase === 'running') finish('Demo stopped');
  else start();
});
byId('confirm').addEventListener('click', () => {
  if (phase !== 'approval') return;
  byId('address').textContent = 'mail.demo / sent';
  finish('Message sent in demo');
  window.ClickFlowSiteMotion?.complete();
});
byId('cancel').addEventListener('click', () => {
  if (phase === 'approval') finish('Canceled · draft kept');
});


window.addEventListener('pagehide', () => {
  if (phase === 'running') finish('Demo stopped');
  else clearTimeout(timer);
});
