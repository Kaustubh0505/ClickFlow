const maxBytes = 1024 * 1024;
const maxSamples = 16000 * 30;
const model = '@cf/openai/whisper-large-v3-turbo';

export async function transcribeVoice(request, env, json) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'audio/wav') {
    return json({ error: 'Send a WAV recording.' }, 415);
  }
  if (!env.AI || !env.VOICE_LIMIT) return json({ error: 'Voice is unavailable on this ClickFlow Worker.' }, 503);
  if (!request.body) return json({ error: 'Record some audio first.' }, 400);
  if (Number(request.headers.get('Content-Length')) > maxBytes) return json({ error: 'Recording exceeds 1 MiB.' }, 413);

  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return json({ error: 'Recording exceeds 1 MiB.' }, 413);
      }
      chunks.push(value);
    }
  } catch {
    return json({ error: 'Could not read the recording.' }, 400);
  } finally { reader.releaseLock(); }

  const wav = Buffer.concat(chunks, size);
  const valid = size > 44 && size <= 44 + maxSamples * 2 && size % 2 === 0 &&
    wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(4) === size - 8 &&
    wav.toString('ascii', 8, 16) === 'WAVEfmt ' && wav.readUInt32LE(16) === 16 &&
    wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 &&
    wav.readUInt32LE(24) === 16000 && wav.readUInt32LE(28) === 32000 &&
    wav.readUInt16LE(32) === 2 && wav.readUInt16LE(34) === 16 &&
    wav.toString('ascii', 36, 40) === 'data' && wav.readUInt32LE(40) === size - 44;
  if (!valid) return json({ error: 'Use a 16 kHz mono WAV recording up to 30 seconds.' }, 400);

  try {
    const limit = await env.VOICE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!limit.success) return json({ error: 'Voice rate limit reached. Try again in a minute.' }, 429);
    // Avoid spending inference quota on silent clips.
    if (!wav.subarray(44).some((_, index) => index % 2 === 0 && Math.abs(wav.readInt16LE(44 + index)) > 32)) {
      return json({ text: '' });
    }
    const result = await env.AI.run(model, { audio: wav.toString('base64'), task: 'transcribe', language: 'en', vad_filter: true });
    if (typeof result?.text !== 'string') return json({ error: 'Cloudflare returned an invalid transcription.' }, 502);
    return json({ text: result.text.trim().slice(0, 2000) });
  } catch (error) {
    if (error?.status === 429 || /quota|rate limit/i.test(error?.message || '')) {
      return json({ error: 'Cloudflare voice quota or rate limit reached. Try again later.' }, 429);
    }
    return json({ error: 'Cloudflare transcription is unavailable. Try again later.' }, 503);
  }
}
