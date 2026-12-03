import { transcribeVoice } from './voice.mjs';
import { APIError, generateScript, providerConfiguration, validateModelSelection } from '../llm.mjs';

async function readPayload(request) {
  const chunks = [];
  let size = 0;
  if (!request.body) throw new APIError(400, 'Missing request.');
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > 2097152) throw new APIError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(await new Blob(chunks).text()); }
  catch { throw new APIError(400, 'Invalid JSON request.'); }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');

    // Allow any installed Chrome extension by default.
    // If RELAY_EXTENSION_ID is set in env, restrict to that specific extension ID only.
    const allowedOrigin = (() => {
      const id = env.RELAY_EXTENSION_ID?.trim();
      if (id) {
        // Env var is set: validate it and require exact match (original strict mode).
        if (!/^[a-z]{32}$/.test(id)) return null; // misconfigured var – deny all
        return 'chrome-extension://' + id;
      }
      // No env var set: accept any chrome-extension:// origin so every
      // user who installs the extension from the Web Store can use it.
      if (origin && /^chrome-extension:\/\/[a-z]{32}$/.test(origin)) return origin;
      return null;
    })();

    if (!allowedOrigin || origin !== allowedOrigin) {
      return Response.json({ error: 'Extension origin unavailable or unauthorized.' }, { status: 403 });
    }
    const headers = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' };
    const json = (value, status = 200) => Response.json(value, { headers, status });
    const { pathname: path, searchParams } = new URL(request.url);
    if (!['/api/llm/config', '/api/llm/script', '/api/voice/transcribe'].includes(path)) return json({ error: 'Unknown endpoint.' }, 404);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers,
      'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' } });
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
    if (path === '/api/voice/transcribe') return transcribeVoice(request, env, json);
    const models = { model: env.OPENROUTER_MODEL, geminiModel: env.GEMINI_MODEL };
    if (path.endsWith('/config')) return json(providerConfiguration({ ...models, includeGeminiModels: searchParams.get('version') === '3' }));
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'Use application/json.' }, 415);
    const key = /^Bearer ([!-~]{1,2048})$/.exec(request.headers.get('Authorization') || '')?.[1];
    if (!key) return json({ error: 'Add your provider key in Settings.' }, 401);
    if (!(await env.REQUEST_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })).success)
      return json({ error: 'Too many requests. Try again in a minute.' }, 429);
    const errorBody = error => error instanceof APIError
      ? { error: error.message, code: error.code, action: error.action, script: error.script }
      : { error: 'ClickFlow could not process this request.' };
    try {
      const body = await readPayload(request);
      const credential = { gemini: 'geminiApiKey', openrouter: 'apiKey' };
      if (!Object.hasOwn(credential, body?.provider)) throw new APIError(400, 'Select a provider.');
      validateModelSelection(body, models.geminiModel);
      const options = { [credential[body.provider]]: key };
      // Send a first byte immediately for long model requests from Chrome workers.
      const bytes = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue(bytes.encode('\n'));
          let result;
          try { result = await generateScript(body, { ...options, ...models, signal: request.signal }); }
          catch (error) { result = errorBody(error); }
          controller.enqueue(bytes.encode(JSON.stringify(result)));
          controller.close();
        }
      });
      return new Response(stream, { headers: { ...headers, 'Content-Type': 'application/json' } });
    } catch (error) { return json(errorBody(error), error.status || 500); }
  }
};
