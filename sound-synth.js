(() => {
  const notes = {
    start: [[440, 0, .09], [660, .09, .11]],
    thinking: [[520, 0, .08], [620, .11, .1]],
    click: [[900, 0, .045]],
    edit: [[1100, 0, .055]],
    scroll: [[280, 0, .12, 440]],
    attention: [[620, 0, .1], [780, .12, .13]],
    complete: [[520, 0, .12], [660, .14, .12], [880, .28, .19]],
    error: [[440, 0, .1], [330, .12, .13]],
    stop: [[360, 0, .1]],
  };
  function create(context) {
    let nodes = [];
    function stop() {
      for (const node of nodes) {
        try {
          node.gain.gain.cancelScheduledValues(context.currentTime);
          node.gain.gain.setTargetAtTime(0, context.currentTime, .003);
          node.oscillator.stop(context.currentTime + .015);
        } catch { /* Already ended. */ }
      }
      nodes = [];
    }
    function play(cue, volume) {
      if (!notes[cue] || !Number.isFinite(volume) || volume < 0 || volume > 1) return;
      stop();
      if (!volume) return;
      const start = context.currentTime + .01;
      for (const [frequency, delay, duration, endFrequency] of notes[cue]) {
        const oscillator = context.createOscillator(), gain = context.createGain();
        const time = start + delay, peak = .12 * volume;
        oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(frequency, time);
        if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, time + duration);
        gain.gain.setValueAtTime(0, time); gain.gain.linearRampToValueAtTime(peak, time + .008);
        gain.gain.exponentialRampToValueAtTime(.00001, time + duration);
        gain.gain.setValueAtTime(0, time + duration + .005);
        oscillator.connect(gain); gain.connect(context.destination);
        const node = { oscillator, gain }; nodes.push(node);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); nodes = nodes.filter(item => item !== node); };
        oscillator.start(time); oscillator.stop(time + duration + .01);
      }
    }
    return Object.freeze({ play, stop });
  }
  globalThis.ClickFlowSoundSynth = Object.freeze({ cues: Object.keys(notes), create });
})();
