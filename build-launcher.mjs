import { mkdir, copyFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeIcons } from './icon-art.mjs';
await writeIcons();
const output = 'dist/clickflow';
await rm(output, { recursive: true, force: true });
// Package only extension runtime files. Server credentials, tests and dependencies stay in the project.
const files = [
  'action-visuals.js', 'automatic-access.js', 'manifest.json', 'background.js', 'task-controller.js', 'extension-client.js', 'tabs-controller.js',
  'recovery-context.js', 'provider-settings.js', 'destinations.js', 'relay-script.js', 'screenshot.js',
  'shared-storage.js', 'ui-client.js', 'dom-extractor.js', 'page-runtime.js',
  'index.html', 'styles.css', 'app.js',
  ...[16, 32, 48, 128].map(size => `assets/icon-${size}.png`),
];
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
}
console.log('Built the side-panel extension in dist/clickflow.');
