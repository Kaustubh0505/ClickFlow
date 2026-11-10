import { deflateSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
function chunk(type, data) {
  const name = Buffer.from(type), input = Buffer.concat([name, data]);
  let crc = 0xffffffff;
  for (const byte of input) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length); name.copy(result, 4); data.copy(result, 8); result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
  return result;
}
function rounded(x, y, left, top, width, height, radius) {
  const cx = Math.max(left + radius, Math.min(x, left + width - radius));
  const cy = Math.max(top + radius, Math.min(y, top + height - radius));
  return Math.hypot(x - cx, y - cy) <= radius;
}
function pixel(x, y) {
  if (rounded(x, y, 8, 8, 112, 112, 32)) {
    if (rounded(x, y, 27, 47, 74, 42, 17)) {
      if (rounded(x, y, 43, 59, 8, 16, 4) || rounded(x, y, 77, 59, 8, 16, 4)) return [238, 230, 255, 255];
      return [51, 36, 77, 255];
    }
    if (rounded(x, y, 21, 35, 86, 64, 25)) return [218, 204, 244, 255];
    if (Math.hypot(x - 64, y - 24) < 5 || rounded(x, y, 62, 24, 4, 15, 2)) return [220, 207, 248, 255];
    return [110, 86, 207, 255];
  }
  return [0, 0, 0, 0];
}
export async function writeIcons() {
  for (const size of [16, 32, 48, 128]) {
    const pixels = Buffer.alloc(size * (size * 4 + 1));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const totals = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const rgba = pixel((x + (sx + .5) / 4) * 128 / size, (y + (sy + .5) / 4) * 128 / size);
        rgba.forEach((value, i) => { totals[i] += value; });
      }
      totals.forEach((value, i) => { pixels[y * (size * 4 + 1) + 1 + x * 4 + i] = Math.round(value / 16); });
    }
    const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
    await writeFile(`assets/icon-${size}.png`, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]));
  }
}
