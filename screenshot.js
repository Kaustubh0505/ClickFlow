/* In-memory viewport image preparation; no page markup or storage. */
(() => {
  async function resize(source) {
    if (typeof document === 'undefined') {
      const prefix = 'data:image/jpeg;base64,';
      if (typeof source !== 'string' || !source.startsWith(prefix)) throw new Error('Expected a JPEG viewport capture.');
      const binarySource = atob(source.slice(prefix.length));
      const blob = new Blob([Uint8Array.from(binarySource, char => char.charCodeAt(0))], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(blob);
      try {
        if (!bitmap.width || !bitmap.height) throw new Error('Screenshot is empty.');
        const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * ratio)), Math.max(1, Math.round(bitmap.height * ratio)));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
        if (jpeg.type !== 'image/jpeg' || jpeg.size > 1048576) throw new Error('Screenshot exceeds the 1 MiB limit or JPEG encoding failed.');
        const bytes = new Uint8Array(await jpeg.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return `data:image/jpeg;base64,${btoa(binary)}`;
      } finally { bitmap.close(); }
    }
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
