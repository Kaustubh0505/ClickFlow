export function createBotVoice({ extension, onState, onText }) {
  let current;
  const update = (phase, message) => onState({ phase, message });
  const unsubscribe = extension.subscribeVoice(message => {
    if (!current) return;
    if (message.phase === 'disconnected') {
      current = null;
      update('idle', 'Microphone disconnected. Try again.');
      return;
    }
    if (message.voiceId !== current.id) return;
    if (typeof message.text === 'string') { onText(message.text); return; }
    current.phase = message.phase;
    if (message.phase === 'idle' || message.phase === 'microphone-error') current = null;
    update(message.phase, message.message);
  });
  function start(source = 'button') {
    if (current) return;
    const run = current = { id: crypto.randomUUID(), source, phase: 'requesting' };
    update('requesting', 'Opening microphone…');
    extension.voiceStart(run.id).catch(error => {
      if (current !== run) return;
      current = null;
      update('microphone-error', error.message);
      extension.voiceCancel(run.id);
    });
  }
  function stop() {
    if (current?.phase !== 'recording') return;
    const run = current;
    run.phase = 'transcribing';
    update('transcribing', 'Transcribing…');
    extension.voiceStop(run.id).catch(error => {
      if (current !== run) return;
      cancel();
      update('idle', error.message);
    });
  }
  function cancel() {
    if (!current) return;
    const { id } = current;
    current = null;
    extension.voiceCancel(id);
    update('idle', 'Recording cancelled.');
  }
  const bindShortcut = canStart => ClickFlowVoice.bindShortcut(() => !current && canStart(), {
    start: () => start('shortcut'),
    release: () => {
      if (current?.source !== 'shortcut') return;
      if (current.phase === 'requesting') cancel();
      else stop();
    },
    cancel: () => { if (current?.source === 'shortcut') cancel(); },
  });
  return { start, stop, cancel, bindShortcut, dispose: unsubscribe };
}
