(async () => {
  const results = document.querySelector('#results');
  function check(ok, message) {
    if (!ok) throw new Error(message);
    const row = document.createElement('li'); row.textContent = 'PASS: ' + message; results.append(row);
  }
  async function until(lookup) {
    const deadline = performance.now() + 8000;
    do { const value = lookup(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 30)); } while (performance.now() < deadline);
    throw new Error('Rendering check timed out.');
  }
  function frame(setup = '') {
    const element = document.createElement('iframe');
    element.srcdoc = '<base href="/"><link rel="stylesheet" href="build/launcher.css"><div id="launcher-root"></div><script>' + setup + '</script><script src="build/launcher.js"></script>';
    document.body.append(element); return element;
  }
  try {
    const reduced = frame(`const original = matchMedia.bind(window); window.matchMedia = query => query.includes('prefers-reduced-motion') ? original('all') : original(query);`);
    await until(() => reduced.contentDocument.querySelector('.pixel-face')?.naturalWidth);
    for (const [status, expression] of [['Reading page','reading'],['Generating next action','thinking'],['Running','working'],['Awaiting confirmation','waiting'],['Model reports complete','happy'],['Blocked','concerned'],['Stopped','idle']]) {
      reduced.contentWindow.dispatchEvent(new reduced.contentWindow.CustomEvent('clickflow:preview-state', { detail: { status, running: !['Stopped','Blocked','Model reports complete'].includes(status), detail: status === 'Stopped' ? 'Stopped by user.' : '' } }));
      await until(() => reduced.contentDocument.querySelector('.robot-pose')?.dataset.expression === expression);
      await until(() => reduced.contentDocument.querySelector('.pixel-face')?.complete);
      const pose = reduced.contentDocument.querySelector('.robot-pose');
      check(!pose.getAnimations().some(animation => animation.playState === 'running'), expression + ' retains a still reduced-motion pose.');
    }
    const missing = frame(`const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'); Object.defineProperty(HTMLImageElement.prototype, 'src', { get: imageSrc.get, set(value) { imageSrc.set.call(this, String(value).includes('/faces/') ? '/missing-face.svg' : value); } });`);
    await until(() => missing.contentDocument.querySelector('.pixel-robot')?.naturalWidth);
    await until(() => !missing.contentDocument.querySelector('.pixel-face'));
    check(!missing.contentDocument.querySelector('textarea').disabled, 'A missing face leaves the original mascot and task controls available.');
    const animated = frame();
    await until(() => animated.contentDocument.querySelector('.pixel-face')?.naturalWidth);
    animated.contentWindow.dispatchEvent(new animated.contentWindow.MessageEvent('message', {source:window,origin:'https://fixture.test',data:{type:'clickflow:visibility',visible:false}}));
    await new Promise(resolve => setTimeout(resolve, 100));
    check(!animated.contentDocument.querySelector('.robot-pose').getAnimations().some(animation => animation.playState === 'running'), 'Hiding the host pauses body animation.');
    for (const status of ['Idle','Reading page','Generating next action','Running','Awaiting confirmation','Model reports complete','Blocked','Stopped']) {
      const button = document.createElement('button'); button.textContent = status;
      button.onclick = () => {
        animated.contentWindow.dispatchEvent(new animated.contentWindow.MessageEvent('message', {source:window,origin:'https://fixture.test',data:{type:'clickflow:visibility',visible:true}}));
        animated.contentWindow.dispatchEvent(new animated.contentWindow.CustomEvent('clickflow:preview-state', {detail: {status, running: !['Idle','Model reports complete','Blocked','Stopped'].includes(status), detail:status === 'Stopped' ? 'Stopped by user.' : ''}}));
        animated.scrollIntoView({block:'center'});
      };
      document.querySelector('#expression-controls').append(button);
    }
    document.title = 'PASS: Launcher rendering checks';
  } catch (error) { results.append('FAIL: ' + error.message); document.title = 'FAIL: Launcher rendering checks'; }
})();
