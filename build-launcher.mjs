import { mkdir, copyFile, rm, readFile, writeFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { writeIcons } from './icon-art.mjs';
await writeIcons();
const local = process.argv.includes('--local');
const output = local ? 'dist/clickflow-local' : 'dist/clickflow';
await rm(output, { recursive: true, force: true });
// Package only extension runtime files. Server credentials, tests and dependencies stay in the project.
const files = [
  'cloud-client.js', 'sound-events.js', 'sound-controller.js', 'sound-synth.js', 'audio.html', 'audio.js', 'audio-voice.js', 'microphone.html', 'microphone.js', 'page-ui.js', 'launcher.html', 'launcher-host.js', 'launcher-layout.js', 'launcher-attachment.js', 'assets/pixel-bot.png', 'action-visuals.js', 'automatic-access.js', 'manifest.json', 'background.js', 'task-controller.js', 'extension-client.js', 'tabs-controller.js',
  'recovery-context.js', 'provider-settings.js', 'destinations.js', 'relay-script.js', 'screenshot.js',
  'shared-storage.js', 'ui-client.js', 'dom-extractor.js', 'page-runtime.js',
  'index.html', 'styles.css', 'app.js', 'voice-input.js',
  ...(await readdir('assets/faces')).map(name => `assets/faces/${name}`),
  ...[16, 32, 48, 128].map(size => `assets/icon-${size}.png`),
];
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
}


await build({ entryPoints: ['launcher/main.jsx'], bundle: true, outfile: 'build/launcher.js', minify: true });

for (const name of ['launcher.js', 'launcher.css']) {
  await mkdir(output + '/build', { recursive: true });
  await copyFile('build/' + name, output + '/build/' + name);
}

if (local || process.env.CLICKFLOW_WORKER_URL) {
  const url = new URL(local ? 'http://127.0.0.1:3000' : process.env.CLICKFLOW_WORKER_URL);
  if (!local && (!/^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(url.origin) || url.href !== url.origin + '/'))
    throw new Error('Set CLICKFLOW_WORKER_URL to your HTTPS workers.dev origin.');
  const path = join(output, 'manifest.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  const defaultOrigin = new URL(manifest.host_permissions[0]).origin;
  manifest.host_permissions = [url.origin + '/*'];
  manifest.content_security_policy.extension_pages = manifest.content_security_policy.extension_pages.replace(defaultOrigin, url.origin);
  await writeFile(path, JSON.stringify(manifest, null, 2));
}
console.log(`Built the side-panel extension in ${output}.`);
