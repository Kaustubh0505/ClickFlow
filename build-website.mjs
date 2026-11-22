import { build } from 'esbuild';

await build({
  entryPoints: ['website/animations.js'],
  outfile: 'website/assets/site-motion.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome116', 'safari16'],
  legalComments: 'inline',
});
console.log('Built website/assets/site-motion.js');
