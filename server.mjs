import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APIError, defaultModels, generateScript, providerConfiguration } from './llm.mjs';
const root = dirname(fileURLToPath(import.meta.url));
const files = new Map(['index.html', 'styles.css', 'app.js', 'dom-extractor.js', 'relay-script.js', 'extension-client.js', 'demo.html', 'demo.js', 'tests/extractor.html', 'tests/extractor-tests.js', 'tests/actions.html', 'tests/actions-tests.js', 'page-runtime.js'].map((file) => [`/${file}`, file]));
for (const file of ['cloud-client.js', 'voice-input.js', 'shared-storage.js', 'ui-client.js', 'tests/screenshot-worker.js']) files.set('/' + file, file);
files.set('/', 'index.html');
files.set('/automatic-access.js', 'automatic-access.js');
files.set('/tabs-controller.js', 'tabs-controller.js');
files.set('/destinations.js', 'destinations.js');
files.set('/provider-settings.js', 'provider-settings.js');
files.set('/recovery-context.js', 'recovery-context.js');
for (const file of ['tests/adaptive-recovery.html', 'tests/adaptive-recovery-browser.js']) files.set(`/${file}`, file);
for (const file of ['tests/compaction.html', 'tests/compaction-browser.js']) files.set(`/${file}`, file);
for (const file of ['tests/large-page.html', 'tests/large-page.css', 'tests/large-page.js']) files.set(`/${file}`, file);
for (const file of ['tests/context.html', 'tests/context-browser.js', 'tests/context-demo.html', 'tests/context-demo.js']) files.set(`/${file}`, file);
for (const file of ['tests/viewport.html', 'tests/viewport-browser.js']) files.set(`/${file}`, file);
for (const file of ['tests/confirmation.html', 'tests/confirmation-browser.js', 'tests/confirmation-demo.html', 'tests/confirmation-demo.js']) files.set(`/${file}`, file);
for (const file of ['tests/confirmation-panel.html', 'tests/confirmation-panel.js', 'tests/confirmation-panel-mock.js']) files.set(`/${file}`, file);
for (const file of ['tests/tabs-start.html', 'tests/tabs-destination.html', 'tests/tabs-destination.js']) files.set(`/${file}`, file);
for (const file of ['tests/editing.html', 'tests/editing-browser.js', 'tests/compose-demo.html', 'tests/compose-demo.js']) files.set(`/${file}`, file);
for (const file of ['tests/recovery-demo.html', 'tests/recovery-demo.js']) files.set(`/${file}`, file);
for (const file of ['tests/root-overflow.html', 'tests/root-overflow.js']) files.set(`/${file}`, file);
for (const file of ['screenshot.js', 'tests/screenshot.html', 'tests/screenshot-browser.js', 'tests/loop.html', 'tests/loop-browser.js']) files.set(`/${file}`, file);
for (const file of ['sound-synth.js', 'tests/sounds.html', 'tests/sounds-preview.js', 'launcher.html', 'launcher-preview.js', 'tests/launcher-rendering.html', 'tests/launcher-rendering.js', 'build/launcher.js', 'build/launcher.css', 'assets/pixel-bot.png', 'assets/icon-128.png', ...['idle', 'blink', 'reading-left', 'reading-right', 'deciding', 'working', 'waiting', 'happy', 'concerned', 'listening', 'inspecting', 'puzzled', 'navigating', 'attentive', 'deciding-right'].map(name => `assets/faces/${name}.svg`)]) files.set('/' + file, file);
const types = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8' };
Object.assign(types, { wasm: 'application/wasm', riv: 'application/octet-stream', svg: 'image/svg+xml', png: 'image/png', md: 'text/plain; charset=utf-8' });
export function createRelayServer({ apiKey = process.env.OPENROUTER_API_KEY, model = process.env.OPENROUTER_MODEL || defaultModels.openrouter, geminiApiKey = process.env.GEMINI_API_KEY, geminiModel = process.env.GEMINI_MODEL || defaultModels.gemini, groqApiKey = process.env.GROQ_API_KEY, groqModel = process.env.GROQ_MODEL || defaultModels.groq, extensionId = process.env.RELAY_EXTENSION_ID, fetchImpl = fetch } = {}) {
  const origin = /^[a-p]{32}$/.test(extensionId || '') ? `chrome-extension://${extensionId}` : null;
  let generating = false;
  const json = (response, status, body) => {
    if (!response.headersSent) response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  };
  return createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    if (['/api/llm/script', '/api/llm/config'].includes(pathname)) {
      if (!origin) { json(response, 503, { error: 'Set RELAY_EXTENSION_ID to the ID shown in chrome://extensions, then restart the server.' }); return; }
      if (request.headers.origin !== origin) { json(response, 403, { error: 'This origin is not authorized to use the ClickFlow API.' }); return; }
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'Access-Control-Allow-Methods': pathname.endsWith('/config') ? 'GET, POST' : 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }); response.end(); return;
      }
      if (pathname === '/api/llm/config') {
        // Chrome can omit Origin on extension GET requests. The panel uses a read-only
        // POST so the browser supplies Origin; both methods enforce the same exact ID.
        if (!['GET', 'POST'].includes(request.method)) { json(response, 405, { error: 'Use GET or POST.' }); return; }
        json(response, 200, providerConfiguration({ apiKey, model, geminiApiKey, geminiModel, groqApiKey, groqModel, includeGroq: searchParams.get('version') === '2' })); return;
      }
      if (request.method !== 'POST') { json(response, 405, { error: 'Use POST.' }); return; }
      if (!request.headers['content-type']?.startsWith('application/json')) { json(response, 415, { error: 'Use application/json.' }); return; }
      if (generating) { json(response, 429, { error: 'Another model request is in progress.' }); return; }
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 2097152) throw new APIError(413, 'Request body is too large.');
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new APIError(400, 'Invalid JSON request.'); }
        if (generating) throw new APIError(429, 'Another model request is in progress.');
        generating = true;
        const controller = new AbortController();
        const disconnected = () => { if (!response.writableEnded) controller.abort(); };
        response.once('close', disconnected);
        if (request.headers.accept === 'application/vnd.clickflow.worker+json') {
          // Send headers to Chrome immediately. The decision arrives as one complete JSON object.
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          response.write('\n');
        }
        try { json(response, 200, await generateScript(body, { apiKey, model, geminiApiKey, geminiModel, groqApiKey, groqModel, fetchImpl, signal: controller.signal })); }
        finally { generating = false; response.removeListener('close', disconnected); }
      } catch (error) { json(response, error.status || 500, { error: error instanceof APIError ? error.message : 'ClickFlow could not process this request.', ...(error instanceof APIError && error.code ? { code: error.code } : {}), ...(typeof error.action === 'string' ? { action: error.action } : {}), ...(typeof error.script === 'string' ? { script: error.script } : {}) }); }
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const file = files.get(pathname);
    if (!file) { response.writeHead(404); response.end('Not found'); return; }
    try {
      const data = await readFile(join(root, file));
      response.writeHead(200, { 'Content-Type': types[file.split('.').pop()], 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch { response.writeHead(500); response.end('Unable to read file'); }
  });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = createRelayServer();
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Port is in use. Stop the existing preview server before restarting ClickFlow.' : `Unable to start preview: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log(`ClickFlow preview and API: http://127.0.0.1:${server.address().port}`));
}
