// Browser-only UI fixture. Production index.html never loads this controller.
(() => {
  let busy = false, finish;
  const noopEvent = { addListener() {} };
  globalThis.chrome = { tabs: { onActivated: noopEvent, onUpdated: noopEvent }, permissions: { onRemoved: noopEvent } };
  globalThis.RelayTabs = { enabled: async () => false, enable: async () => false };
  globalThis.RelayProviders = { create: () => ({ state: () => ({ selected: 'openrouter', loading: false, preview: false }), selection: () => ({ id: 'openrouter', name: 'Mock provider', model: 'UI fixture only', configured: true }), refresh() {}, get ready() { return true; } }) };
  globalThis.RelayExtension = {
    get busy() { return busy; }, activeTab: async () => ({ title: 'Synthetic message draft', url: 'http://127.0.0.1:3000/tests/confirmation-demo.html' }),
    run: async (_task, progress) => {
      busy = true;
      const approved = await new Promise(resolve => {
        finish = resolve;
        progress({ step: 1, status: 'Awaiting confirmation', running: true, script: 'relay.click("e4");', completed: [], detail: 'Review the prepared draft on the website before sending.', confirmation: { id: 'mock-review', category: 'send', title: 'Synthetic message draft', origin: 'http://127.0.0.1:3000', target: 'Send message', reason: 'Send the prepared synthetic message.' } });
      });
      finish = null; busy = false;
      parent.postMessage(approved ? 'mock-approved' : 'mock-cancelled', new URL(document.baseURI).origin);
      progress({ step: 1, status: approved ? 'Mock action dispatched' : 'Stopped', running: false, confirmation: null, completed: [], detail: approved ? 'UI fixture only. No message was sent.' : 'Cancelled before dispatch.' });
    },
    confirm(id) { if (id !== 'mock-review' || !finish) return false; const resolve = finish; finish = null; resolve(true); return true; },
    reject() { finish?.(false); finish = null; }, stop() { this.reject(); },
  };
})();
