import { mkdir, copyFile, rm } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { writeIcons } from './icon-art.mjs';
await writeIcons();
const output = 'dist/clickflow';
await rm(output, { recursive: true, force: true });
// Package only extension runtime files. Server credentials, tests and dependencies stay in the project.
const files = [
  'sound-events.js', 'sound-controller.js', 'sound-synth.js', 'audio.html', 'audio.js', 'page-ui.js', 'launcher.html', 'launcher-host.js', 'launcher-layout.js', 'launcher-attachment.js', 'assets/pixel-bot.png', 'action-visuals.js', 'automatic-access.js', 'manifest.json', 'background.js', 'task-controller.js', 'extension-client.js', 'tabs-controller.js',
  'recovery-context.js', 'provider-settings.js', 'destinations.js', 'relay-script.js', 'screenshot.js',
  'shared-storage.js', 'ui-client.js', 'dom-extractor.js', 'page-runtime.js',
  'index.html', 'styles.css', 'app.js',
  ...(await readdir('assets/faces')).map(name => `assets/faces/${name}`),
  ...[16, 32, 48, 128].map(size => `assets/icon-${size}.png`),
];
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
}
console.log('Built the side-panel extension in dist/clickflow.');

await build({ entryPoints: ['launcher/main.jsx'], bundle: true, outfile: 'build/launcher.js', minify: true });

for (const name of ['launcher.js', 'launcher.css']) {
  await mkdir(output + '/build', { recursive: true });
  await copyFile('build/' + name, output + '/build/' + name);
}
