/* Records one short dictation and returns editable text to the composer. */
(() => {
  const sampleRate = 16000;
  const maxSeconds = 30;
  function appendDraft(draft, text) {
    return (draft + (draft && !/\s$/.test(draft) ? ' ' : '') + text).slice(0, 2000);
  }
  async function encodeWav(blob) {
    const context = new OfflineAudioContext(1, 1, sampleRate);
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = audio.getChannelData(0).subarray(0, sampleRate * maxSeconds);
    const data = new ArrayBuffer(44 + samples.length * 2);
    const bytes = new Uint8Array(data), view = new DataView(data);
    const label = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
    label(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true);
    label(8, 'WAVEfmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    label(36, 'data'); view.setUint32(40, samples.length * 2, true);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
    for (let index = 0; index < samples.length; index++) {
      const mono = channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length;
      const clipped = Math.max(-1, Math.min(1, mono));
      view.setInt16(44 + index * 2, clipped * (clipped < 0 ? 32768 : 32767), true);
    }
    return data;
  }

  const isMac = () => /^mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  function micTitle() {
    return isMac() ? 'Speak a task · Hold ⌥ + ⌘ to record' : 'Speak a task';
  }

  function create({ base, onState, onText }) {
    let current;
    const update = (phase, message) => onState({ phase, message });
    const release = run => run.stream?.getTracks().forEach(track => track.stop());
    function finish(run, phase, message) {
      if (current !== run) return;
      current = null;
      clearTimeout(run.timer);
      run.controller.abort();
      if (run.recorder?.state === 'recording') run.recorder.stop();
      release(run);
      run.parts.length = 0;
      update(phase, message);
    }
    function cancel() {
      if (current) finish(current, 'idle', 'Recording cancelled.');
    }
    function stop(run = current) {
      if (current !== run || run?.recorder?.state !== 'recording') return;
      clearTimeout(run.timer);
      run.recorder.stop();
      release(run);
      update('transcribing', 'Transcribing…');
    }
    async function transcribe(run) {
      if (current !== run) return;
      release(run);
      const blob = new Blob(run.parts, { type: run.recorder.mimeType });
      run.parts.length = 0;
      if (!blob.size) return finish(run, 'idle', 'No speech detected.');
      try {
        const wav = await encodeWav(blob);
        if (current !== run) return;
        if (wav.byteLength === 44) return finish(run, 'idle', 'No speech detected.');
        run.timer = setTimeout(() => finish(run, 'idle', 'Transcription timed out. Try again.'), 30000);
        const response = await fetch(base + '/api/voice/transcribe', {
          method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav,
          signal: run.controller.signal, redirect: 'error', cache: 'no-store',
        });
        if (response.status === 404) throw new Error('Voice input requires an updated ClickFlow Worker.');
        const body = await response.json();
        if (current !== run) return;
        if (!response.ok) throw new Error(body.error || 'Transcription failed. Try again.');
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (text) onText(text);
        finish(run, 'idle', text ? 'Transcript added. Review it before sending.' : 'No speech detected.');
      } catch (error) {
        finish(run, 'idle', error instanceof TypeError || error instanceof SyntaxError ? 'Could not reach the voice service. Try again.' : error.message);
      }
    }
    async function start(source = 'button') {
      if (current) return;
      if (!base) return update('idle', 'Voice input requires the Cloudflare build of ClickFlow.');
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder || !globalThis.OfflineAudioContext) {
        return update('microphone-error', 'Microphone access is unavailable here.');
      }
      const run = { source, controller: new AbortController(), parts: [] };
      current = run;
      update('requesting', 'Allow microphone access to record.');
      try {
        run.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (current !== run) { release(run); return; }
        run.recorder = new MediaRecorder(run.stream);
        run.recorder.ondataavailable = event => { if (current === run && event.data.size) run.parts.push(event.data); };
        run.recorder.onerror = () => finish(run, 'microphone-error', 'Could not record from the microphone.');
        run.recorder.onstop = () => transcribe(run);
        for (const track of run.stream.getAudioTracks()) track.addEventListener('ended', () => stop(run), { once: true });
        run.recorder.start();
        update('recording', 'Mic on · Listening…');
        run.timer = setTimeout(() => stop(run), maxSeconds * 1000);
      } catch (error) {
        finish(run, 'microphone-error', error.name === 'NotAllowedError' ? 'Microphone access was denied or blocked.' : 'Could not start the microphone.');
      }
    }
    return { start, stop, cancel, bindShortcut: canStart => bindShortcut(() => !current && canStart(), {
      start: () => start('shortcut'),
      release: () => {
        if (current?.source !== 'shortcut') return;
        if (!current.recorder) cancel();
        else stop(current);
      },
      cancel: () => { if (current?.source === 'shortcut') cancel(); },
    }) };
  }
  function bindShortcut(canStart, { start, release, cancel }) {
    if (!isMac()) return () => {};
    const modifiers = new Set(['AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);
    let chordHeld = false;
    const press = event => {
      if (!event.isTrusted || !modifiers.has(event.code) ||
          !event.altKey || !event.metaKey || event.ctrlKey || event.shiftKey ||
          chordHeld || event.repeat || event.isComposing || !canStart()) return;
      event.preventDefault();
      chordHeld = true;
      start();
    };
    const releaseKey = event => {
      if (!event.isTrusted || !chordHeld || !modifiers.has(event.code)) return;
      if (event.altKey && event.metaKey) return;
      chordHeld = false;
      release();
    };
    const loseFocus = () => {
      chordHeld = false;
      cancel();
    };
    window.addEventListener('keydown', press, true);
    window.addEventListener('keyup', releaseKey, true);
    window.addEventListener('blur', loseFocus);
    return () => {
      window.removeEventListener('keydown', press, true);
      window.removeEventListener('keyup', releaseKey, true);
      window.removeEventListener('blur', loseFocus);
      loseFocus();
    };
  }
  globalThis.ClickFlowVoice = Object.freeze({ create, appendDraft, micTitle, bindShortcut });
})();
