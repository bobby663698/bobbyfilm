// @ts-check
/** Regression suite for film-switch isolation, stale-plan rejection and multi-span time mapping.
 * Independent from Codex's Round-33 evidence scripts: uses the source modules in this repository. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostAutocutRoute, readHostAutocut, mapFilmTime, mergeSpans, subtractSpans } from './host-autocut.mjs';

const film = (name) => '<section><video id="v" at="0" src="assets/' + name + '.mp4#t=0,12"></video></section>';
const pause = (file, id, startMs, endMs) => ({
  file: 'assets/' + file + '.mp4', id, startMs, endMs, category: 'pause', confidence: 0.9, evidence: 'constructed',
});
const A = [pause('A', 'silence-1', 2500, 3500)];
const B = [pause('B', 'silence-1', 3000, 5000), pause('B', 'silence-2', 8000, 9000)];

/** @param {string} root @param {any} body @param {string} path */
async function post(root, body, path = 'host-autocut') {
  const res = { setHeader() {}, writeHead(s) { this.status = s; }, end(x) { this.body = JSON.parse(x); } };
  const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
  assert.equal(await hostAutocutRoute(req, res, root, path), true);
  return res.body;
}

test('mapFilmTime uses source time for every span, accumulates removed length and handles boundaries', () => {
  const spans = mergeSpans([[8000, 9000], [3000, 5000], [3000, 4000]]);
  assert.deepEqual(spans, [[3000, 5000], [8000, 9000]]);
  assert.equal(mapFilmTime(9000, spans), 6000, 'two cumulative cuts before 9000 ms');
  assert.equal(mapFilmTime(8000, spans), 6000, 'exact start boundary of second span');
  assert.equal(mapFilmTime(9000, [[3000, 5000]]), 7000, 'single cut');
  assert.equal(mapFilmTime(4000, spans), 3000, 'inside first span clamps to its film start');
  assert.equal(mapFilmTime(8500, spans), 6000, 'inside second span clamps to its film start');
  assert.equal(mapFilmTime(3000, spans), 3000, 'exact first boundary');
  assert.equal(mapFilmTime(5000, spans), 3000, 'exact first end boundary');
  assert.equal(mapFilmTime(5001, spans), 3001, 'first ms after first span');
  assert.equal(mapFilmTime(0, spans), 0, 'start of film');
  assert.equal(mapFilmTime(10000, spans), 7000, 'after all spans');
  assert.deepEqual(subtractSpans(0, 12000, spans), [[0, 3000], [5000, 8000], [9000, 12000]]);
});

test('switching film clears inherited decisions and plan-bound backup for all four Round-33 cases', async () => {
  for (const mode of ['fresh-B', 'A-pending-then-B', 'A-applied-then-B', 'A-pending-then-B-restore']) {
    const root = await mkdtemp(join(tmpdir(), 'bf-switch-'));
    try {
      const html = join(root, 'bobbyfilm.html');
      const analyze = (suggestions) => post(root, { stage: 'rough-cut', input: { suggestions } });
      await mkdir(join(root, 'assets'));
      await writeFile(join(root, 'assets/A.mp4'), 'a');
      await writeFile(join(root, 'assets/B.mp4'), 'b');
      if (mode !== 'fresh-B') {
        await writeFile(html, film('A'));
        const first = await analyze(A);
        await post(root, { planId: first.planId, pointId: 'silence-1', decision: 'accept', apply: mode === 'A-applied-then-B', export: false }, 'host-autocut/decision');
      }
      await writeFile(html, film('B'));
      const afterSwitch = await analyze(B);
      assert.equal(afterSwitch.ok, true);
      assert.deepEqual((await readHostAutocut(root)).doc.decisions, {}, mode + ' must not inherit A decisions');
      assert.equal(await readFile(html, 'utf8'), film('B'));

      const restore = mode.endsWith('restore');
      const last = await post(root, { planId: afterSwitch.planId, pointId: 'silence-2', decision: restore ? 'restore' : 'accept', export: false }, 'host-autocut/decision');
      assert.deepEqual(last.applied.spans, restore ? [] : [[8000, 9000]], mode);
      assert.equal(last.applied.removedMs, restore ? 0 : 1000, mode);
      assert.ok(last.applied.spans.every(([s, e]) => s >= 8000 && e <= 9000), 'no A span leaked');
      assert.ok(!last.applied.filmChanged || !(await readFile(html, 'utf8')).includes('assets/A.mp4'), 'no A asset in final film');
      if (restore) assert.equal(await readFile(html, 'utf8'), film('B'));

      /* Repeating the same decision on the same plan is idempotent. */
      const beforeAgain = await readFile(html, 'utf8');
      const again = await post(root, { planId: afterSwitch.planId, pointId: 'silence-2', decision: restore ? 'restore' : 'accept', export: false }, 'host-autocut/decision');
      assert.deepEqual(again.applied.spans, last.applied.spans);
      assert.equal(await readFile(html, 'utf8'), beforeAgain);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('stale decision requests are rejected with 409 and leave film, captions, locked tracks and backup intact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-stale-'));
  try {
    const html = join(root, 'bobbyfilm.html');
    const captionsDir = join(root, 'captions');
    await mkdir(captionsDir, { recursive: true });
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'assets/B.mp4'), 'b');
    const locked = '<section><video id="v" at="0" src="assets/B.mp4#t=0,12"></video></section>'
      + '<track kind="captions" src="captions/b.vtt" data-locked="true">';
    const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nline1\n\n00:00:08.000 --> 00:00:09.000\nline2\n';
    await writeFile(html, locked);
    await writeFile(join(captionsDir, 'b.vtt'), vtt);
    const plan = await post(root, { stage: 'rough-cut', input: { suggestions: B } });
    assert.equal(plan.ok, true);
    const saved = (await readHostAutocut(root)).doc;
    const planId = saved.baseline.planId;
    const backupDir = join(root, 'host-autocut-backup', 'plans', planId);
    const backupFilm = await readFile(join(backupDir, 'bobbyfilm.html'), 'utf8');
    assert.equal(backupFilm, locked);
    assert.equal(saved.baseline.assets.includes('captions/b.vtt'), true);

    /* 1. Wrong planId in the request. */
    await assert.rejects(() => post(root, { pointId: 'silence-2', decision: 'accept', planId: 'wrong' }, 'host-autocut/decision'),
      (e) => e.code === 409 || e.message === 'STALE_PLAN' || e.status === 409);
    /* 2. Film replaced externally after analysis; request carries the old plan. */
    await writeFile(html, film('B'));
    await assert.rejects(() => post(root, { pointId: 'silence-2', decision: 'accept', planId }, 'host-autocut/decision'),
      (e) => e.code === 409 || e.message === 'STALE_PLAN' || e.status === 409);
    assert.equal(await readFile(html, 'utf8'), film('B'), 'stale request must not restore old film');
    assert.equal(await readFile(join(captionsDir, 'b.vtt'), 'utf8'), vtt, 'captions untouched');
    assert.equal(await readFile(join(backupDir, 'bobbyfilm.html'), 'utf8'), backupFilm, 'backup untouched');
    assert.deepEqual((await readHostAutocut(root)).doc.decisions, {}, 'decisions untouched');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const decisionPath = 'host-autocut/decision';
const pointId = 'silence-1';
const vttA = 'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\nhello\n';
async function boundProject(t) {
  const root = await mkdtemp(join(tmpdir(), 'bf-bound-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'));
  const video = join(root, 'assets/A.mp4');
  const vtt = join(root, 'a.vtt');
  await writeFile(video, 'original');
  await writeFile(vtt, vttA);
  await writeFile(join(root, 'bobbyfilm.html'), film('A') + '<track kind="captions" src="a.vtt">');
  const analyze = async () => {
    await post(root, { stage: 'rough-cut', input: { suggestions: A } });
    return (await readHostAutocut(root)).doc.baseline.planId;
  };
  const planId = await analyze();
  return { root, video, vtt, planId, analyze };
}

async function expectConflict(root, request, route = decisionPath) {
  const snapshot = async () => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return Object.fromEntries(await Promise.all(entries.filter((e) => e.isFile()).map(async (e) => {
      const path = join(e.parentPath, e.name);
      return [path, await readFile(path)];
    })));
  };
  const before = await snapshot();
  await assert.rejects(() => post(root, request, route), { status: 409 });
  assert.deepEqual(await snapshot(), before, 'no film, captions, metadata or backups changed');
}

test('missing plan id is never inferred, even for pending decisions or imported decisions', async (t) => {
  const { root } = await boundProject(t);
  for (const decision of ['accept', 'restore', 'undo']) await expectConflict(root, { pointId, decision });
  await expectConflict(root, { pointId, decision: 'accept', apply: false });
  await expectConflict(root, { stage: 'look', input: {}, decisions: { [pointId]: 'accept' } }, 'host-autocut');
});

test('a same-path same-size replacement invalidates every old decision, including after analysis', async (t) => {
  const { root, video, planId, analyze } = await boundProject(t);
  const req = { planId, pointId, decision: 'accept', export: false };
  await post(root, { ...req, apply: false }, decisionPath);
  const before = await stat(video);
  await writeFile(video, 'replaced');
  await utimes(video, before.atime, before.mtime);
  await expectConflict(root, req);
  await post(root, { stage: 'look', input: {} });
  await expectConflict(root, req);
  const next = await analyze();
  assert.notEqual(next, planId);
  assert.deepEqual((await readHostAutocut(root)).doc.decisions, {});
  await expectConflict(root, req);
  assert.equal((await post(root, { ...req, planId: next }, decisionPath)).applied.removedMs, 1000);
});

test('reanalysis with identical inputs starts a new decision cycle', async (t) => {
  const { root, planId, analyze } = await boundProject(t);
  const next = await analyze();
  assert.notEqual(next, planId);
  await expectConflict(root, { planId, pointId, decision: 'accept' });
});

test('restoring a cut protects replacement media and user-edited captions or backups', async (t) => {
  const { root, video, vtt, planId } = await boundProject(t);
  const req = { pointId, planId, decision: 'accept', export: false };
  await post(root, req, decisionPath);
  const cutVtt = await readFile(vtt);
  await writeFile(video, 'replaced');
  await expectConflict(root, { ...req, decision: 'restore' });
  await writeFile(video, 'original');
  await writeFile(vtt, 'changed after the cut');
  await expectConflict(root, { ...req, decision: 'undo' });
  await writeFile(vtt, cutVtt);
  const backup = join(root, 'host-autocut-backup', 'plans', planId, 'a.vtt');
  await writeFile(backup, 'damaged backup');
  await expectConflict(root, { ...req, decision: 'undo' });
  await writeFile(backup, vttA);
  await post(root, { stage: 'look', input: {} });
  await post(root, { ...req, apply: false }, decisionPath);
  await post(root, { ...req, decision: 'undo' }, decisionPath);
  assert.equal(await readFile(vtt, 'utf8'), vttA);
});

test('a point naming a different file cannot cut this film', async (t) => {
  const { root } = await boundProject(t);
  await post(root, { stage: 'rough-cut', input: { suggestions: B } });
  const { planId } = (await readHostAutocut(root)).doc.baseline;
  await expectConflict(root, { planId, pointId, decision: 'accept' });
});

test('locked tracks block a valid cut without writing a partial edit', async (t) => {
  const { root, analyze } = await boundProject(t);
  await writeFile(join(root, 'bobbyfilm.html'), film('A').replace('<section>', '<section locked>'));
  await expectConflict(root, { planId: await analyze(), pointId, decision: 'accept' });
});

test('two pending decisions cannot both write from a stale snapshot', async (t) => {
  const { root, planId } = await boundProject(t);
  const req = { planId, pointId, decision: 'accept', export: false };
  const results = await Promise.allSettled([post(root, req, decisionPath), post(root, req, decisionPath)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(results.some(r => r.status === 'rejected' && r.reason.status === 409));
  await post(root, { ...req, decision: 'undo' }, decisionPath);
  assert.equal(await readFile(join(root, 'a.vtt'), 'utf8'), vttA);
});

test('a named cut must actually be covered by that clip, before shifting video or captions', async (t) => {
  const { root } = await boundProject(t);
  await writeFile(join(root, 'assets/B.mp4'), 'b');
  const one = '<video src="assets/A.mp4#t=0,4" at="0"></video>';
  const two = '<video src="assets/B.mp4#t=0,4" at="4"></video>';
  for (const [videos, file, start, end] of [
    [one + two, 'B', 1000, 2000],
    [one + two, 'A', 3000, 5000],
    [one, 'A', 4700, 5900],
    [one, 'A', 3600, 4100],
    [one.replaceAll('"', "'"), '', 1000, 2000],
    [one + '<audio locked="true" src="assets/A.mp4#t=0,4"></audio>', 'A', 1000, 2000],
  ]) {
    await writeFile(join(root, 'bobbyfilm.html'), '<section>' + videos + '</section><track kind="captions" src="a.vtt">');
    const point = { ...pause(file, pointId, start, end), file: file ? 'assets/' + file + '.mp4' : '' };
    const { planId } = await post(root, { stage: 'rough-cut', input: { suggestions: [point] } });
    await expectConflict(root, { pointId, decision: 'accept', planId });
  }
  await writeFile(join(root, 'bobbyfilm.html'), '<section>' + one + two + '</section><track kind="captions" src="a.vtt">');
  const { planId } = await post(root, { stage: 'rough-cut', input: { suggestions: [pause('B', pointId, 5000, 6000)] } });
  const accepted = await post(root, { pointId, planId, decision: 'accept' }, decisionPath);
  assert.equal(accepted.applied.removedMs, 1000);
  const edited = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
  assert.ok(edited.includes(one));
  assert.ok(edited.includes('assets/B.mp4#t=2,4'));
});
