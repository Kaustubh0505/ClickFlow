(() => {
  const priorities = { start: 0, thinking: 0, click: 1, edit: 1, scroll: 1, attention: 3, complete: 4, error: 4, stop: 4 };
  function create({ chrome, storage, visible = () => true, now = Date.now }) {
    let creating, epoch = 0, priority = -1, until = 0;
    const enabled = () => storage.getItem('clickflow-sounds') !== 'false';
    const volume = () => {
      const saved = storage.getItem('clickflow-sound-volume');
      const number = saved === null ? 20 : Number(saved);
      return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) / 100 : 0.2;
    };
    async function ensure() {
      if (!chrome.offscreen) throw new Error('Audio unavailable.');
      const url = chrome.runtime.getURL('audio.html');
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
      if (contexts.length) return;
      if (!creating) creating = chrome.offscreen.createDocument({ url: 'audio.html', reasons: ['AUDIO_PLAYBACK', 'USER_MEDIA'], justification: 'Play task sounds and record voice drafts requested from the floating bot.' }).finally(() => { creating = null; });
      await creating;
    }
    function stop() {
      epoch++; priority = -1; until = 0;
      chrome.runtime.sendMessage({ target: 'clickflow:audio', type: 'stop' }).catch(() => {});
    }
    async function play(cue, preview = false) {
      if (!(cue in priorities) || !enabled() || !volume() || (!preview && !visible())) return;
      const time = now(), nextPriority = priorities[cue];
      if (time < until && nextPriority < priority) return;
      // Routine cues are dropped during another cue rather than queued for later playback.
      if (time < until && nextPriority === priority && nextPriority < 3) return;
      const stamp = ++epoch;
      priority = nextPriority; until = time + (cue === 'complete' ? 550 : 280);
      try {
        await ensure();
        if (stamp !== epoch || !enabled() || !volume() || (!preview && !visible())) return;
        const result = await chrome.runtime.sendMessage({ target: 'clickflow:audio', type: 'play', cue, volume: volume() });
        return result?.played === true;
      } catch { /* Audio failure never interrupts the task. */ }
    }
    storage.subscribe(keys => {
      if (keys.includes('clickflow-sounds') || keys.includes('clickflow-sound-volume')) stop();
    });
    return Object.freeze({ play, stop, ensure });
  }
  globalThis.ClickFlowSounds = Object.freeze({ create });
})();
