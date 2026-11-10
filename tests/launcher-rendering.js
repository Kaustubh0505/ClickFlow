(async () => {
  const results = document.querySelector('#results');
  function check(ok, message) {
    if (!ok) throw new Error(message);
    const row = document.createElement('li');
    row.textContent = 'PASS: ' + message;
    results.append(row);
  }
  async function until(lookup) {
    const deadline = performance.now() + 12000;
    do {
      const result = lookup();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (performance.now() < deadline);
    throw new Error('The rendering fixture timed out.');
  }
  function frame(setup) {
    const iframe = document.createElement('iframe');
    iframe.srcdoc = '<base href="/"><link rel="stylesheet" href="build/launcher.css"><div id="launcher-root"></div>' +
      '<script>' + setup + '</script><script src="build/launcher.js"></script>';
    document.body.append(iframe);
    return iframe;
  }
  try {
    const reduced = frame(`const original = matchMedia.bind(window);
      window.matchMedia = query => query.includes('prefers-reduced-motion') ? original('all') : original(query);`);
    const canvas = await until(() => reduced.contentDocument.querySelector('.rive-art.loaded canvas'));
    await new Promise(resolve => setTimeout(resolve, 400));
    const pose = canvas.toDataURL();
    await new Promise(resolve => setTimeout(resolve, 600));
    check(pose.length > 500 && canvas.toDataURL() === pose, 'Reduced motion retains a static, rendered Rive pose.');
    const missing = frame(`const original = fetch.bind(window);
      window.fetch = (url, ...rest) => String(url?.url || url).endsWith('.riv')
        ? Promise.reject(new Error('Synthetic asset failure')) : original(url, ...rest);`);
    const image = await until(() => {
      const img = missing.contentDocument.querySelector('.robot-fallback');
      return img?.naturalWidth && !missing.contentDocument.querySelector('.rive-art') && img;
    });
    check(image.complete, 'A failed Rive download leaves a visible packaged icon.');
    check(!missing.contentDocument.querySelector('textarea').disabled && !!missing.contentDocument.querySelector('button[aria-label="Open side panel and settings"]'), 'Task entry and panel expansion remain available.');
    document.title = 'PASS: Launcher rendering checks';
  } catch (error) {
    results.append('FAIL: ' + error.message);
    document.title = 'FAIL: Launcher rendering checks';
  }
})();
