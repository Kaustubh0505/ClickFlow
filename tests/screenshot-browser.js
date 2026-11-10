(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); const row = document.createElement('li'); row.textContent = `PASS: ${message}`; document.querySelector('#results').append(row); };
  try {
    const source = document.createElement('canvas'); source.width = 2560; source.height = 1440;
    const context = source.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, source.width, source.height);
    context.fillStyle = 'black'; context.font = '50px sans-serif'; context.fillText('Shop: Search products', 80, 120); context.strokeRect(80, 180, 800, 100); context.fillText('Search', 950, 250);
    const jpeg = await RelayScreenshot.resize(source.toDataURL());
    const decoded = new Image(); decoded.src = jpeg; await decoded.decode();
    check(decoded.naturalWidth === 1280 && decoded.naturalHeight === 720, 'Landscape image resizes to 1280 × 720');
    check(jpeg.startsWith('data:image/jpeg;base64,') && atob(jpeg.split(',')[1]).length <= 1048576, 'Output is a decodable JPEG under 1 MiB');
    const worker = new Worker('screenshot-worker.js');
    try {
      const result = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message));
        worker.postMessage(source.toDataURL('image/jpeg'));
      });
      if (result.error) throw new Error(result.error);
      const workerImage = new Image();
      workerImage.src = result.jpeg;
      await workerImage.decode();
      check(workerImage.naturalWidth === 1280 && workerImage.naturalHeight === 720, 'Worker produces a matching JPEG using OffscreenCanvas');
    } finally { worker.terminate(); }
    document.querySelector('#synthetic').value = jpeg;
    source.width = 800; source.height = 1600;
    const portrait = new Image(); portrait.src = await RelayScreenshot.resize(source.toDataURL()); await portrait.decode();
    check(portrait.naturalWidth === 640 && portrait.naturalHeight === 1280, 'Portrait aspect ratio is preserved');
    source.width = 320; source.height = 200;
    const small = new Image(); small.src = await RelayScreenshot.resize(source.toDataURL()); await small.decode();
    check(small.naturalWidth === 320 && small.naturalHeight === 200, 'Small images are not enlarged');
    let failed = false; try { await RelayScreenshot.resize('data:image/jpeg;base64,invalid'); } catch { failed = true; }
    check(failed, 'Invalid images fail decoding');
    document.title = 'PASS: ClickFlow screenshot checks';
  } catch (error) { document.querySelector('#results').textContent += `FAIL: ${error.message}`; document.title = 'FAIL: ClickFlow screenshot checks'; }
})();
