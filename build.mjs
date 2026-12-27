import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, 'src', 'entry.mjs');
const outfile = path.join(here, 'main.js');

const manifest = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
const notices = fs.readFileSync(path.join(here, 'THIRD_PARTY_NOTICES.md'), 'utf8');
const banner = `/*
 * study-ai-assistant ${manifest.version}
 * Bundles html2canvas 1.4.1 (MIT, https://github.com/niklasvh/html2canvas)
${notices.split(/\r?\n/).map((line) => ` * ${line}`).join('\n')}
 */`;

const footer = `module.exports = module.exports && module.exports.default ? module.exports.default : module.exports;`;

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2018'],
  external: ['obsidian'],
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: banner },
  footer: { js: footer },
});

const size = fs.statSync(outfile).size;
console.log(`[study-ai-assistant] built ${path.relative(process.cwd(), outfile)} (${(size / 1024).toFixed(1)} KB)`);
