// One-command check of the 0.5.7 upgrade state. Run: node scripts/verify-upgrade.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const rows = [];
const check = (name, ok, detail = '') => rows.push({ name, ok, detail });

// 1. Acceptance scripts
for (const script of ['verify_features.py', 'verify_app.py']) {
  try {
    const out = execFileSync('python', [script, ROOT], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '' } });
    const line = out.trim().split('\n').find((l) => l.includes('合计'));
    check(script, line?.includes('失败 0') ?? false, line?.trim() ?? 'no summary');
  } catch (e) {
    check(script, false, String(e).slice(0, 100));
  }
}

// 2. TypeScript: plugins must be clean; chat has a known baseline
const tsc = (cwd, config) => {
  try {
    const out = execFileSync('corepack', ['pnpm', 'exec', 'tsc', '--noEmit', '-p', config], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '' } });
    return (out.match(/error TS/g) || []).length;
  } catch (e) {
    const out = (e.stdout || '') + (e.stderr || '');
    return (out.match(/error TS/g) || []).length;
  }
};
const pluginsErrors = tsc(join(ROOT, 'packages/bobbyfilm'), '../../plugins/tsconfig.json');
check('plugins tsc = 0', pluginsErrors === 0, `${pluginsErrors} errors`);
const chatErrors = tsc(join(ROOT, 'apps/desktop'), 'chat');
check('chat tsc <= baseline', chatErrors <= 11, `${chatErrors} errors`);

// 3. Key upgraded files present and branded
const markers = [
  ['plugins/film/server/exports.mjs', 'flacEncoderChoice|encoderChoice|hardware'],
  ['plugins/film/server/community-film.mjs', 'FILM_FILE'],
  ['plugins/film/server/timelines.mjs', 'createTimeline'],
  ['plugins/cut/src/components/TimelineTabs.tsx', 'setPartTabs'],
  ['apps/desktop/src/tray.mjs', 'trayMenuTemplate'],
  ['packages/bobbyfilm/src/encoders.mjs', 'ENCODER'],
];
for (const [file, pattern] of markers) {
  const p = join(ROOT, file);
  const ok = existsSync(p) && new RegExp(pattern, 'i').test(readFileSync(p, 'utf8'));
  check(`marker ${file}`, ok, ok ? '' : 'missing or no expected symbol');
}

// 4. ffmpeg compatibility: no parameters unsupported by the bundled 2018 ffmpeg
const ffmpegFiles = ['packages/bobbyfilm/src/media-tools.mjs', 'plugins/film/server/exports.mjs', 'plugins/film/server/draft-audio-slice.mjs'];
const badParams = ['stats_period', 'all=1', 'normalize=0', 'whole_dur', 'pad_dur'];
let bad = [];
for (const f of ffmpegFiles) {
  const p = join(ROOT, f);
  if (!existsSync(p)) continue;
  const s = readFileSync(p, 'utf8');
  for (const b of badParams) if (s.includes(b)) bad.push(`${f}: ${b}`);
}
check('ffmpeg params compatible', bad.length === 0, bad.join(', '));

// 5. FILM_FILE used instead of hardcoded film.html in production code
let hardcoded = [];
for (const f of ['plugins/film/server/community-film.mjs', 'plugins/film/lib/look.mjs']) {
  const p = join(ROOT, f);
  if (!existsSync(p)) continue;
  const s = readFileSync(p, 'utf8').split('\n').filter((l) => !l.trim().startsWith('*') && !l.trim().startsWith('//'));
  if (s.some((l) => l.includes("'film.html'") || l.includes('"film.html"'))) hardcoded.push(f);
}
check('FILM_FILE convention', hardcoded.length === 0, hardcoded.join(', '));

// 6. Deliverables
for (const f of ['apps/desktop/.release/win-x64/out/bobbyfilm-Setup-x64.exe', 'release/bobbyfilm-win-x64-v1.0.0.zip']) {
  check(`deliverable ${f.split('/').pop()}`, existsSync(join(ROOT, f)));
}

let pass = 0;
for (const r of rows) {
  console.log(`  [${r.ok ? 'PASS' : 'FAIL'}] ${r.name}${r.detail ? ' -> ' + r.detail.slice(0, 90) : ''}`);
  if (r.ok) pass++;
}
console.log('='.repeat(70));
console.log(`  合计 ${rows.length} 项：通过 ${pass}，失败 ${rows.length - pass}`);
process.exit(pass === rows.length ? 0 : 1);
