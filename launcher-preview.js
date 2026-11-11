const states = {
  idle: null,
  destination: { execution: { status: 'Resolving destination', running: true }, clarification: { id: 'demo-question', request: { name: 'Support Portal' }, choices: [{ title: 'Local test portal', url: 'http://127.0.0.1:3000/demo.html' }] } },
  reading: { status: 'Reading page', running: true, step: 1 },
  thinking: { status: 'Generating next action', running: true, step: 1 },
  working: { status: 'Running', running: true, step: 2, detail: 'Dispatching one validated action.' },
  waiting: { status: 'Awaiting confirmation', running: true, step: 3, confirmation: { id: 'demo-review', category: 'send', target: 'Send demo message', title: 'Local draft', origin: 'http://127.0.0.1:3000', reason: 'Send this synthetic message.', command: 'relay.click("e4");' }, needsReview: true, detail: 'Review the details on the website before approving.' },
  happy: { status: 'Model reports complete', running: false, step: 4 },
  concerned: { status: 'Stopped', running: false, step: 2, detail: 'The page changed. Earlier results remain available in the side panel.' },
};
document.querySelectorAll('[data-state]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-state]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  dispatchEvent(new CustomEvent('clickflow:preview-state', { detail: states[button.dataset.state] }));
}));
document.querySelector('#fixture-form').addEventListener('submit', event => { event.preventDefault(); document.querySelector('#fixture-result').textContent = 'Saved in this page only.'; });
