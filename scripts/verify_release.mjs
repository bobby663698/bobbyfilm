#!/usr/bin/env node
/**
 * Post-build checks for a packaged Windows build. Run after release_win.py and after copying the build to its
 * install folder; the page checks need a running app started with --remote-debugging-port=9222.
 *
 *   node scripts/verify_release.mjs                         static + community checks
 *   node scripts/verify_release.mjs --pages                 also check rendered pages over CDP
 *   node scripts/verify_release.mjs --install F:/somewhere  check that install folder instead of the build output
 *
 * Exit 0 when every check passes, 1 otherwise. No dependencies beyond Node and the playwright-core shipped in
 * the build (only needed with --pages).
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const INSTALL = at('--install', join(ROOT, 'apps/desktop/.release/win-x64/out/win-unpacked'));
const PAGES = args.includes('--pages');
const CDP = at('--cdp', 'http://127.0.0.1:9222');
const COMMUNITY = at('--community', 'http://127.0.0.1:4510');

let failures = 0;
const ok = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures += 1;
};
const sha = (p) => {
  const h = createHash('sha256');
  h.update(readFileSync(p));
  return h.digest('hex');
};

console.log(`install: ${INSTALL}\n`);

// 1. packaged files
const asar = join(INSTALL, 'resources/app.asar');
const proxy = join(INSTALL, 'resources/community/community-proxy.mjs');
const ffmpegDir = join(INSTALL, 'resources/runtime/ffmpeg');
ok('app.asar exists', existsSync(asar));
if (existsSync(asar)) {
  const s = statSync(asar).size;
  const buf = readFileSync(asar);
  ok('app.asar substantial', s > 20_000_000, `${(s / 1048576).toFixed(1)} MB`);
  for (const needle of ['ensureCommunityService', 'no-sandbox', 'speechReview']) {
    ok(`asar contains ${needle}`, buf.includes(Buffer.from(needle)));
  }
}
ok('community proxy bundled', existsSync(proxy));
if (existsSync(proxy)) {
  const src = readFileSync(proxy, 'utf8');
  ok('proxy caches upstream index', src.includes('cached-index.json') && src.includes('writeCache'));
  ok('proxy survives 429/5xx', src.includes('r.status === 429') && src.includes('fallback(res, path)'));
}
ok('ffmpeg runtime bundled', existsSync(join(ffmpegDir, 'ffmpeg.exe')) && existsSync(join(ffmpegDir, 'ffprobe.exe')));

// 2. checksums, when the sums file is beside the build
const sums = join(ROOT, 'release/SHA256SUMS.txt');
if (existsSync(sums)) {
  const lines = readFileSync(sums, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const [want, name] = line.split(/\s+/);
    const candidates = [
      join(ROOT, 'release', name),
      join(ROOT, 'apps/desktop/.release/win-x64/out', name),
    ];
    const file = candidates.find(existsSync);
    ok(`sha256 ${name}`, !!file && sha(file) === want, file ? 'matches' : 'file not found');
  }
}

// 3. community service answers with the shape the editor accepts
try {
  const r = await fetch(`${COMMUNITY}/v1/community/index`, { signal: AbortSignal.timeout(5000) });
  const d = await r.json();
  ok('community HTTP 200', r.status === 200, String(r.status));
  ok('community index shape', d.version === 1 && Array.isArray(d.skills), `skills=${d.skills?.length ?? '?'}`);
} catch (e) {
  ok('community service', false, e.message);
}

// 4. rendered pages over CDP (opt-in)
if (PAGES) {
  let chromium;
  try {
    const candidate = join(INSTALL, 'resources/cli/node_modules/playwright-core/index.mjs');
    ({ chromium } = await import(new URL(`file:///${candidate.replace(/\\/g, '/')}`).href));
  } catch (e) {
    ok('playwright-core loadable', false, e.message);
  }
  if (chromium) {
    try {
      const browser = await chromium.connectOverCDP(CDP);
      let pages = [];
      for (const c of browser.contexts()) pages = pages.concat(c.pages());
      ok('CDP has pages', pages.length > 0, `${pages.length} page(s)`);
      for (const p of pages) {
        const url = p.url();
        const errors = [];
        p.on('pageerror', (e) => errors.push(e.message));
        const info = await p.evaluate(() => ({
          root: document.getElementById('root')?.children?.length ?? -1,
          text: document.body?.innerText ?? '',
        }));
        ok(`page mounted: ${url.slice(0, 70)}`, info.root > 0, `root=${info.root}`);
        ok(`no community banner: ${url.slice(0, 50)}`, !/现在读不到社区|读不到社区的插件和技能/.test(info.text));
        ok(`no raw i18n key: ${url.slice(0, 50)}`, !/plugin\.cut\.speechReview\./.test(info.text));
        ok(`no page errors: ${url.slice(0, 50)}`, errors.length === 0, errors.join(' | '));
      }
      await browser.close();
    } catch (e) {
      ok('CDP connection', false, e.message);
    }
  }
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
