/* In-memory viewport image preparation; no page markup or storage. */
(() => {
  async function resize(source) {
    const image = new Image();
    image.src = source; await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Screenshot is empty.');
    const ratio = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.7);
    const encoded = jpeg.split(',')[1] || '';
    const bytes = encoded.length * 3 / 4 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
    if (!jpeg.startsWith('data:image/jpeg;base64,') || bytes > 1048576) throw new Error('Screenshot exceeds the 1 MiB limit or JPEG encoding failed.');
    return jpeg;
  }
  globalThis.RelayScreenshot = Object.freeze({ resize });
})();
