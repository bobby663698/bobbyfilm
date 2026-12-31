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
import { readFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
/* where the app is looked at: the build as it was made, or the copy that is installed (when the build is not there) */
const built = join(ROOT, 'apps/desktop/.release/win-x64/out/win-unpacked');
const INSTALL = at('--install', existsSync(built) ? built : at('--installed', 'F:/新建文件夹/bobbyfilm'));
const PAGES = args.includes('--pages');
const CDP = at('--cdp', process.env.BOBBYFILM_CDP || 'http://127.0.0.1:9222');
const COMMUNITY = at('--community', process.env.BOBBYFILM_COMMUNITY_CHECK || 'http://127.0.0.1:4510');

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

/* the ffmpeg must be new enough to export with: -fps_mode came with 5.1, and an older build says
   "Unrecognized option" and every export fails */
if (existsSync(join(ffmpegDir, 'ffmpeg.exe'))) {
  const { spawnSync } = await import('node:child_process');
  const run = (args) => spawnSync(join(ffmpegDir, 'ffmpeg.exe'), args, { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  const version = run(['-hide_banner', '-version']);
  const m = /^ffmpeg version n?(\d+)(?:\.(\d+))?/m.exec(String(version.stdout ?? ''));
  ok('ffmpeg says its version', !!m, m ? `${m[1]}.${m[2] ?? '0'}` : String(version.stdout ?? '').slice(0, 80));
  ok('ffmpeg is 5.1 or newer', !!m && (Number(m[1]) > 5 || (Number(m[1]) === 5 && Number(m[2] ?? 0) >= 1)),
    m ? `${m[1]}.${m[2] ?? '0'}` : 'unknown');
  /* the export's own options, run for real: the version alone does not say they are there */
  const scratch = mkdtempSync(join(tmpdir(), 'bf-smoke-'));
  const out = join(scratch, 'ffmpeg-smoke.mp4');
  const smoke = run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=0.3',
    '-fps_mode', 'passthrough', '-enc_time_base', 'demux', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', out]);
  const said = String(smoke.stderr ?? '');
  ok('ffmpeg exports with the options the export uses', smoke.status === 0 && existsSync(out),
    said ? said.split('\n')[0].slice(0, 90) : 'the file was written');
  rmSync(scratch, { recursive: true, force: true });
}

// 2. checksums, when the sums file is beside the build
const release = resolve(process.env.BOBBYFILM_RELEASE_DIR || join(ROOT, 'release'));
const sums = join(release, 'SHA256SUMS.txt');
if (process.env.BOBBYFILM_RELEASE_DIR) ok('explicit release manifest', existsSync(sums) && readFileSync(sums,'utf8').trim().length > 0);
if (existsSync(sums)) {
  const lines = readFileSync(sums, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const match = line.match(/^([0-9a-f]{64})\s+(.+)$/i);
    if (!match) { ok('valid checksum line', false); continue; }
    const [, want, rawName] = match;
    /* sha256sum writes `hash *file` for a file read in binary mode */
    const name = (rawName ?? '').replace(/^\*/, '');
    const candidates = process.env.BOBBYFILM_RELEASE_DIR ? [resolve(release, name)] : [
      join(ROOT, 'release', name),
      join(ROOT, 'apps/desktop/.release/win-x64/out', name),
      /* sha256sum may write paths relative to ROOT (`release/...`) or absolute paths */
      join(ROOT, name), isAbsolute(name) ? name : resolve(ROOT, '..', name),
    ];
    const file = candidates.find(existsSync);
    ok(`sha256 ${name}`, !!file && sha(file) === want.toLowerCase(), file ? 'matches' : 'file not found');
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
        const url = p.url().split(/[?#]/)[0];
        const errors = [];
        p.on('pageerror', (e) => errors.push(e.message));
        const info = await p.evaluate(() => ({
          root: document.getElementById('root')?.children?.length ?? -1,
          text: document.body?.innerText ?? '',
        }));
        ok(`page mounted: ${url.slice(0, 70)}`, info.root > 0, `root=${info.root}`);
        ok(`no community banner: ${url.slice(0, 50)}`, !/现在读不到社区|读不到社区的插件和技能/.test(info.text));
        /* any word the interface shows that looks like a dotted path is a word that is missing from the tables
           (a key shown as itself); the ones that are meant to be there are not */
        const raw = info.text.match(/\b[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+){1,4}\b/g) ?? [];
        const allowed = ['bobbyfilm.com', 'bobbyfilm.dev', 'bobbyfilm://', '127.0.0.1', 'localhost', 'example.com',
          'dev.bobbyfilm', 'plugin.cut', 'file.name', 'README.md', 'package.json', 'plugin.json'];
        /* a real project's clip names (voice.wav, 0759.mp4, canvas.json) are files, not untranslated keys */
        const FILE_EXT = /\.(?:json|html?|mjs|js|tsx?|css|md|txt|srt|vtt|mp4|mov|mkv|webm|mp3|wav|m4a|aac|png|jpe?g|webp|gif|svg|cube|ya?ml|csv|xml|zip|exe)$/i;
        const rawKeys = [...new Set(raw)].filter((k) => !allowed.some((a) => k.startsWith(a) || k === a))
          .filter((k) => /^[a-z]/.test(k) && k.includes('.') && !FILE_EXT.test(k));
        ok(`no raw i18n key: ${url.slice(0, 50)}`, rawKeys.length === 0, rawKeys.slice(0, 5).join(', '));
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
