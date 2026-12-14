// 构建 bobbyfilm 桌面壳的静态产物到 dist/
// 用法: node scripts/build_shell.mjs
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let esbuild;
try {
  esbuild = require('esbuild');
} catch {
  const dir = readdirSync(resolve(ROOT, 'node_modules/.pnpm'))
    .find(d => d.startsWith('esbuild@'));
  esbuild = require(resolve(ROOT, 'node_modules/.pnpm', dir, 'node_modules/esbuild'));
}
const { build } = esbuild;
const DIST = resolve(ROOT, 'dist');
const ASSETS = resolve(DIST, 'assets');
mkdirSync(ASSETS, { recursive: true });
mkdirSync(resolve(DIST, 'icons'), { recursive: true });

await build({
  entryPoints: [resolve(ROOT, 'src/main.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  outfile: resolve(ASSETS, 'main.js'),
  logLevel: 'warning',
});

for (const name of ['tokens.css', 'shell.css']) {
  cpSync(resolve(ROOT, 'src/styles', name), resolve(ASSETS, name));
}

let html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
html = html
  .replace('/icons/icon.ico', './icons/icon.ico')
  .replace('/src/styles/tokens.css', './assets/tokens.css')
  .replace('/src/styles/shell.css', './assets/shell.css')
  .replace('/src/main.ts', './assets/main.js');
writeFileSync(resolve(DIST, 'index.html'), html);

const ico = resolve(ROOT, 'icons/icon.ico');
if (existsSync(ico)) cpSync(ico, resolve(DIST, 'icons/icon.ico'));

console.log('dist/ 构建完成');
