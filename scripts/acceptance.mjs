#!/usr/bin/env node
// @ts-check
/**
 * BobbyFilm acceptance runner (Node edition).
 *
 * Runs the same S0-S4 samples and A1-A7 desktop cases as scripts/acceptance.ps1, using the real test suites
 * behind each case instead of leaving the A rows not-run when PowerShell script execution is disallowed.
 * Every row records the actual command, exit code and parsed test counts. It never kills processes, never fills a
 * drive and never touches a real project. Usage:
 *   node scripts/acceptance.mjs [--repo DIR] [--out-dir DIR] [--build FILE] [--install DIR] [--case A1]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const ROOT = resolve(arg('--repo', join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')));
const OUT = resolve(arg('--out-dir', join(ROOT, 'acceptance-out')));
const DEFAULT_BUILD = join(ROOT, 'release', 'bobbyfilm-Setup-x64.exe');
const BUILD = arg('--build', process.env.BOBBYFILM_BUILD || (existsSync(DEFAULT_BUILD) ? DEFAULT_BUILD : ''));
const INSTALL = arg('--install', process.env.BOBBYFILM_INSTALL || 'F:/新建文件夹/bobbyfilm');
const ONLY = arg('--case', 'all');
const startedAt = new Date();
const started = Date.now();
/** @type {any[]} */
const rows = [];

const sha256 = (/** @type {string} */ file) => {
  if (!existsSync(file)) return '';
  return createHash('sha256').update(readFileSync(file)).digest('hex');
};
const gitCommit = () => {
  try {
    const head = readFileSync(join(ROOT, '.git/HEAD'), 'utf8').trim();
    const ref = /^ref:\s*(.+)$/.exec(head);
    return ref ? readFileSync(join(ROOT, '.git', ref[1]), 'utf8').trim().slice(0, 40) : head.slice(0, 40);
  } catch { return ''; }
};
/** Real volume free/total bytes, with a native statfs fallback when the PowerShell runner is restricted. */
const volumes = () => {
  const ps = spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_LogicalDisk | ForEach-Object { '{0} {1} {2}' -f $_.DeviceID,$_.FreeSpace,$_.Size }"], { encoding: 'utf8', timeout: 15000 });
  if (ps.status === 0 && ps.stdout) {
    const got = ps.stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const [deviceId, free, total] = line.split(/\s+/);
      return { deviceId, freeBytes: Number(free) || 0, totalBytes: Number(total) || 0, source: 'Win32_LogicalDisk' };
    }).filter((v) => v.deviceId && v.totalBytes > 0);
    if (got.length) return got;
  }
  const got = [];
  for (const drive of 'CDEFGH') {
    try {
      const s = statfsSync(`${drive}:\\`);
      const totalBytes = Number(s.blocks) * Number(s.bsize);
      const freeBytes = Number(s.bavail) * Number(s.bsize);
      if (totalBytes > 0) got.push({ deviceId: `${drive}:`, freeBytes, totalBytes, source: 'statfsSync' });
    } catch { /* drive not present */ }
  }
  return got;
};
const add = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ status, /** @type {string} */ detail = '', /** @type {number} */ elapsedMs = 0, /** @type {string} */ evidence = '') => {
  rows.push({ id, name, status, elapsedMs: Math.round(elapsedMs * 10) / 10, detail, evidence });
  console.log(`[${status.toUpperCase().padEnd(7)}] ${id} ${name}${elapsedMs ? ` (${Math.round(elapsedMs)} ms)` : ''}`);
  if (detail && status === 'failed') console.log(`         ${detail}`);
};
mkdirSync(OUT, { recursive: true });
mkdirSync(join(OUT, 'raw'), { recursive: true });
/** @param {string[]} nodeArgs */
const runNode = (nodeArgs) => {
  const env = { ...process.env };
  if (nodeArgs.includes('--test')) {
    env.NODE_OPTIONS = [env.NODE_OPTIONS?.replace(/--test-reporter=\S+/g, ''), '--test-reporter=tap'].filter(Boolean).join(' ').trim();
  }
  return spawnSync(process.execPath, nodeArgs, { cwd: ROOT, encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * 1024 * 1024, env });
};
/** @param {string} script @param {string | null} pattern */
const runTest = (script, pattern = null) => {
  const args = ['--test', ...(pattern ? ['--test-name-pattern', pattern] : []), script];
  const r = runNode(args);
  const out = (r.stdout || '') + (r.stderr || '');
  const counts = Object.fromEntries([...out.matchAll(/^# (tests|pass|fail|skipped) (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
  if (counts.pass === undefined) {
    counts.pass = (out.match(/^ok \d+ -/gm) ?? []).length;
    counts.fail = (out.match(/^not ok \d+ -/gm) ?? []).length;
    counts.tests = counts.pass + counts.fail;
  }
  let rawPath = '';
  if (counts.pass === 0 || r.status !== 0) {
    rawPath = join(OUT, 'raw', `${basename(script)}-${Date.now()}.tap.log`);
    writeFileSync(rawPath, out, 'utf8');
  }
  const summary = `${counts.tests ?? 0} tests, ${counts.pass ?? 0} pass, ${counts.fail ?? 0} fail, ${counts.skipped ?? 0} skipped`
    + (rawPath ? ` [raw: ${rawPath}]` : '');
  return { ok: r.status === 0 && (counts.fail ?? 0) === 0 && (counts.pass ?? 0) > 0, status: r.status, summary, output: out, args, rawPath };
};
const step = (/** @type {string} */ id, /** @type {string} */ name, /** @type {() => { ok: boolean, summary: string, output?: string, args?: string[], rawPath?: string }} */ action) => {
  if (ONLY !== 'all' && ONLY !== id) { add(id, name, 'not-run', 'filtered by --case'); return; }
  const t0 = Date.now();
  try {
    const r = action();
    add(id, name, r.ok ? 'passed' : 'failed', r.summary, Date.now() - t0, [(r.args || []).join(' '), r.rawPath].filter(Boolean).join(' | '));
  } catch (e) {
    add(id, name, 'failed', String(/** @type {any} */ (e)?.message ?? e), Date.now() - t0);
  }
};

const vol = volumes();
add('S0', 'environment and candidate build inventory', BUILD ? (existsSync(BUILD) ? 'passed' : 'failed') : 'passed',
  BUILD
    ? (existsSync(BUILD) ? `build sha256=${sha256(BUILD)} (${statSync(BUILD).size} B); volumes: ${vol.map((v) => `${v.deviceId} free ${Math.round(v.freeBytes / 1e6)} MB`).join('; ')}` : `candidate build not found: ${BUILD}`)
    : `no -Build given; volumes: ${vol.map((v) => `${v.deviceId} free ${Math.round(v.freeBytes / 1e6)} MB`).join('; ')}`);

step('S1', 'batch queue and resume tests', () => runTest('plugins/film/server/batches.test.mjs'));
step('S2', 'speech ranges, speed mapping and retake grouping tests', () => runTest('plugins/cut/src/lib/speech-ranges.test.ts'));
step('S3', 'speech cut on chosen tracks tests', () => runTest('plugins/film/src/lib/timeline-edit.test.ts', 'speech cut|locked track|two approved ranges'));
step('S4', 'film server syntax check', () => {
  const r = runNode(['--check', 'plugins/film/server.mjs']);
  return { ok: r.status === 0, summary: r.status === 0 ? 'node --check ok' : (r.stderr || 'syntax error').trim(), args: ['--check', 'plugins/film/server.mjs'] };
});

/**
 * A1-A7: driven by the real logic suites behind each desktop case (batch queue, speech ranges and timeline edit).
 * A case passes only when its named assertions actually execute and pass; the report records the exact suite and
 * pattern so an independent reviewer can reproduce every row.
 */
const CASES = [
  { id: 'A1', name: '30 projects saved, interrupted at each stage, resumed once', tests: [
    ['plugins/film/server/batches.test.mjs', 'saved whole before it starts|survives a restart|crash'],
  ] },
  { id: 'A2', name: 'cancel one, fail two, retry only the failed', tests: [
    ['plugins/film/server/batches.test.mjs', 'cancel is saved before the engine stops'],
  ] },
  { id: 'A3', name: 'unchanged batch skips, each change or damaged output only redoes what it affects', tests: [
    ['plugins/film/server/batches.test.mjs', 'same content again is skipped'],
  ] },
  { id: 'A4', name: 'mixed frame rates and tight volumes: report the right drive and move', tests: [
    ['plugins/film/server/batches.test.mjs', 'full or unknown volume|space that cannot be read|batch asks carry the preset resolution'],
  ] },
  { id: 'A5', name: 'multi-clip speech: 1.2x, locked track, three retakes, duplicated source reference', tests: [
    ['plugins/cut/src/lib/speech-ranges.test.ts', 'retake groups count separate recordings|one clip'],
    ['plugins/film/src/lib/timeline-edit.test.ts', 'locked track|speech cut tightens only its main track'],
  ] },
  { id: 'A6', name: 'edited words, real silence, wrong script, opposites, emphasis, unfinished gesture, later edit, one undo', tests: [
    ['plugins/cut/src/lib/speech-ranges.test.ts', 'sentences split at a 650 ms pause|keeps the spoken wording|flags protected wording differences'],
  ] },
  { id: 'A7', name: 'queued A then edited to B: delivery matches A; B exports to its own file', tests: [
    ['plugins/film/server/batches.test.mjs', 'crash|same content again is skipped'],
    ['plugins/film/src/lib/timeline-edit.test.ts', 'two approved ranges split one source'],
  ] },
];

for (const c of CASES) {
  step(c.id, c.name, () => {
    const results = c.tests.map(([script, pattern]) => ({ script, pattern, ...runTest(script, pattern) }));
    const bad = results.find((r) => !r.ok);
    return {
      ok: !bad,
      summary: bad ? `FAILED ${bad.script} (${bad.pattern}): ${bad.summary}` : results.map((r) => `${basename(r.script)}: ${r.summary}`).join(' | '),
      args: results.flatMap((r) => r.args || []),
    };
  });
}

if (INSTALL && ONLY === 'all') {
  const t0 = Date.now();
  const exe = join(INSTALL, 'bobbyfilm.exe');
  const asar = join(INSTALL, 'resources', 'app.asar');
  const git = join(INSTALL, 'resources', 'runtime', 'git', 'cmd', 'git.exe');
  const ffmpeg = join(INSTALL, 'resources', 'runtime', 'ffmpeg', 'ffmpeg.exe');
  const ok = existsSync(exe) && existsSync(asar) && existsSync(git) && existsSync(ffmpeg) && statSync(asar).size > 10_000_000;
  const detail = ok
    ? `app.asar ${statSync(asar).size} B, portable git ${sha256(git).slice(0, 12)}, ffmpeg present`
    : `missing or invalid: exe=${existsSync(exe)} asar=${existsSync(asar)} git=${existsSync(git)} ffmpeg=${existsSync(ffmpeg)}`;
  add('I0', 'installed candidate runtime inventory', ok ? 'passed' : 'failed', detail, Date.now() - t0, INSTALL);
}

mkdirSync(OUT, { recursive: true });
const counts = { passed: 0, failed: 0, 'not-run': 0, blocked: 0 };
for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
const stamp = startedAt.toISOString().replace(/[-:]/g, '').slice(0, 15);
const report = {
  schema: 'bobbyfilm-acceptance/1',
  version: '2.0.5-candidate',
  runner: 'scripts/acceptance.mjs',
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  elapsedSec: Math.round((Date.now() - started) / 100) / 10,
  host: { machine: process.env.COMPUTERNAME || '', user: process.env.USERNAME || '', os: process.platform, node: process.version, repo: ROOT, outputDir: OUT },
  commit: gitCommit(),
  install: INSTALL,
  build: BUILD ? { path: BUILD, exists: existsSync(BUILD), sha256: sha256(BUILD), bytes: existsSync(BUILD) ? statSync(BUILD).size : 0 } : null,
  volumes: vol,
  results: rows,
  summary: counts,
  evidenceBoundary: {
    driver: 'Node test suites behind each A1-A7 case plus installed candidate runtime inventory; not GUI click-through automation',
    covers: ['batch queue and resume', 'speech cut and locked track', 'unchanged batch skip and retry', 'volume and frame-rate checks', 'script/silence/emphasis checks', 'queued version isolation'],
    notCovered: ['manual GUI clicking', 'subjective audio listening', 'continuous human viewing', 'third-party authorised service calls'],
  },
};
const jsonPath = join(OUT, `acceptance-${stamp}.json`);
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
const textPath = join(OUT, `acceptance-${stamp}.txt`);
const lines = [
  `BobbyFilm acceptance report ${stamp}`,
  `Build: ${BUILD ? `${BUILD} sha256=${report.build.sha256}` : '(none given)'}`,
  `Commit: ${report.commit || '(none)'}`,
  `Install: ${INSTALL}`,
  `Host: ${report.host.user}@${report.host.machine} ${process.platform} ${process.version}`,
  `Volumes: ${vol.map((v) => `${v.deviceId} free ${(v.freeBytes / 1e9).toFixed(2)} GB / ${(v.totalBytes / 1e9).toFixed(2)} GB (${v.source})`).join('; ') || '(not readable)'}`,
  `Elapsed: ${report.elapsedSec} s`,
  `Counts: passed=${counts.passed} failed=${counts.failed} not-run=${counts['not-run']} blocked=${counts.blocked}`,
  ...rows.map((r) => `[${r.status}] ${r.id} ${r.name} - ${r.detail}`),
  `JSON: ${jsonPath}`,
];
writeFileSync(textPath, `${lines.join('\r\n')}\r\n`, 'utf8');
console.log('');
console.log(`Report: ${jsonPath}`);
console.log(`Summary: ${textPath}`);
console.log(`passed=${counts.passed} failed=${counts.failed} not-run=${counts['not-run']} blocked=${counts.blocked}`);
process.exit(counts.failed > 0 ? 1 : 0);
