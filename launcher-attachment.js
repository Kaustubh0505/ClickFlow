/* One attachment per document, shared by the task loop and load-complete events. */
(() => {
  const changed = error => /document.*(?:removed|not found|unavailable|not exist)|No document|frame.*removed/i.test(error.message);
  const denied = error => !changed(error) && /Cannot access|host permission|activeTab|No host access|Missing permission/i.test(error.message);
  const failure = (code, text) => Object.assign(new Error(text), { code });
  function create({ chrome, connected, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now }) {
    const pending = new Map();
    async function attach(tab, { signal } = {}) {
      const check = async () => {
        if (signal?.aborted) throw new Error('Task cancelled.');
        const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
        if (active?.id !== tab.id) throw new Error('Target tab changed. Task stopped.');
      };
      await check();
      let probe;
      try { [probe] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href }); }
      catch (error) {
        if (denied(error)) throw failure('PAGE_ACCESS_REQUIRED', 'Page access is unavailable. Click ClickFlow’s toolbar icon on this tab.');
        throw failure('LAUNCHER_INJECTION_FAILED', 'Unable to inspect the launcher destination. ' + error.message);
      }
      if (!probe?.documentId) throw failure('LAUNCHER_INJECTION_FAILED', 'The destination document could not be identified.');
      if (connected(tab.id, probe.documentId)) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [probe.documentId] }, func: () => globalThis.ClickFlowPageUI?.show() });
        return { tabId: tab.id, documentId: probe.documentId };
      }
      const key = tab.id + ':' + probe.documentId;
      if (!pending.has(key)) {
        const operation = (async () => {
          try {
            await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [probe.documentId] }, files: ['page-ui.js', 'launcher-layout.js', 'launcher-host.js'] });
          } catch (error) {
            throw failure(changed(error) ? 'DOCUMENT_CHANGED' : denied(error) ? 'PAGE_ACCESS_REQUIRED' : 'LAUNCHER_INJECTION_FAILED', 'Launcher injection failed. ' + error.message);
          }
          const deadline = now() + 8000;
          while (!connected(tab.id, probe.documentId)) {
            // Cancellation belongs to each caller. The shared observation is bounded.
            if (now() >= deadline) throw failure('LAUNCHER_CONNECTION_FAILED', 'The page loaded, but the ClickFlow launcher did not connect within 8 seconds.');
            await sleep(50);
          }
          return { tabId: tab.id, documentId: probe.documentId };
        })();
        pending.set(key, operation);
        operation.finally(() => pending.delete(key)).catch(() => {});
      }
      let stopped = false;
      const abort = () => { stopped = true; };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        const operation = pending.get(key);
        while (true) {
          await check();
          const result = await Promise.race([operation, sleep(50).then(() => null)]);
          if (stopped) throw new Error('Task cancelled.');
          if (result) {
            // Re-probe the exact document after the iframe handshake.
            try { await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [result.documentId] }, func: () => true }); }
            catch (error) { throw failure(changed(error) ? 'DOCUMENT_CHANGED' : 'LAUNCHER_INJECTION_FAILED', 'Destination changed during launcher connection. ' + error.message); }
            return result;
          }
        }
      } finally { signal?.removeEventListener('abort', abort); }
    }
    return Object.freeze({ attach });
  }
  globalThis.ClickFlowLauncherAttachment = Object.freeze({ create });
})();
