(() => {
  let context, player, epoch = 0;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('background.js') || message?.target !== 'clickflow:audio') return;
    const stamp = ++epoch;
    if (message.type === 'stop') { player?.stop(); respond({ played: false }); return; }
    if (message.type !== 'play' || !ClickFlowSoundSynth.cues.includes(message.cue) || !Number.isFinite(message.volume) || message.volume < 0 || message.volume > 1) return;
    (async () => {
      context ||= new AudioContext(); player ||= ClickFlowSoundSynth.create(context);
      let timeout;
      try {
        await Promise.race([context.resume(), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Audio suspended.')), 2000); })]);
      } finally { clearTimeout(timeout); }
      const played = stamp === epoch && context.state === 'running';
      if (played) player.play(message.cue, message.volume);
      respond({ played });
    })().catch(() => respond({ played: false }));
    return true;
  });
  addEventListener('pagehide', () => { epoch++; player?.stop(); context?.close().catch(() => {}); });
})();
