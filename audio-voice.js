(() => {
  let owner;
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'clickflow:voice' || port.sender?.id !== chrome.runtime.id ||
        port.sender.tab || port.sender.url !== chrome.runtime.getURL('background.js')) return;
    if (owner) { port.disconnect(); return; }
    owner = port;
    const post = data => { if (owner === port) port.postMessage(data); };
    let phase = 'idle';
    let voice;
    const recorder = base => ClickFlowVoice.create({
      base,
      onState(state) {
        phase = state.phase;
        post({ type: 'state', ...state });
      },
      onText(text) { post({ type: 'text', text }); },
    });
    port.onMessage.addListener(message => {
      if (message.type === 'start' && !voice) {
        voice = recorder(message.base);
        voice.start();
      }
      if (message.type === 'stop' && voice) {
        if (phase === 'recording') voice.stop();
        else if (phase === 'requesting') voice.cancel();
      }
    });
    port.onDisconnect.addListener(() => {
      if (owner !== port) return;
      owner = null;
      voice?.cancel();
    });
  });
})();
