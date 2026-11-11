(() => {
  const cues = ['start', 'thinking', 'click', 'edit', 'scroll', 'attention', 'complete', 'error', 'stop'];
  function observe(play) {
    let run, seen = new Set(), completed = 0;
    return view => {
      const id = view.task?.id, execution = view.execution;
      if (!id || !execution) return;
      if (id !== run) {
        run = id; seen = new Set(); completed = execution.completed?.length || 0;
        if (!execution.running) { seen.add('terminal'); return; }
        seen.add('start'); play('start');
      }
      const once = (key, cue) => { if (!seen.has(key)) { seen.add(key); play(cue); } };
      const status = execution.status || '';
      if (/^(Generating|Replanning)/.test(status)) once('thinking:' + execution.step, 'thinking');
      const entries = execution.completed || [];
      for (let index = completed; index < entries.length; index++) {
        const entry = entries[index];
        if (entry.outcome !== 'dispatched') continue;
        if (['click', 'doubleClick', 'check', 'uncheck', 'choose'].includes(entry.action)) once('action:' + index, 'click');
        else if (entry.editVerified === true) once('action:' + index, 'edit');
        else if (['scroll', 'scrollIn'].includes(entry.action) && entry.target?.endsWith('scroll moved')) once('action:' + index, 'scroll');
      }
      completed = entries.length;
      if (view.clarification) once('question:' + view.clarification.id, 'attention');
      else if (execution.confirmation) once('review:' + execution.confirmation.id, 'attention');
      else if (/Awaiting page access/.test(status)) once('access:' + view.task.tabId + ':' + execution.step, 'attention');
      if (/^(Model reports complete|Destination opened)$/.test(status)) once('terminal', 'complete');
      if (!execution.running && /^(Stopped|Blocked)$/.test(status)) once('terminal', /Stopped by user|Cancelled before|Task cancelled/i.test(execution.detail || '') ? 'stop' : 'error');
    };
  }
  globalThis.ClickFlowSoundEvents = Object.freeze({ cues, observe });
})();
