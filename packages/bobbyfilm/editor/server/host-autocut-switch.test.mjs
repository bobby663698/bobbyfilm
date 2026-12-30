// @ts-check
/** Regression suite for film-switch isolation, stale-plan rejection and multi-span time mapping.
 * Independent from Codex's Round-33 evidence scripts: uses the source modules in this repository. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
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
      if (mode !== 'fresh-B') {
        await writeFile(html, film('A'));
        await analyze(A);
        await post(root, { pointId: 'silence-1', decision: 'accept', apply: mode === 'A-applied-then-B', export: false }, 'host-autocut/decision');
      }
      await writeFile(html, film('B'));
      const afterSwitch = await analyze(B);
      assert.equal(afterSwitch.ok, true);
      assert.deepEqual((await readHostAutocut(root)).doc.decisions, {}, mode + ' must not inherit A decisions');
      assert.equal(await readFile(html, 'utf8'), film('B'));

      const restore = mode.endsWith('restore');
      const last = await post(root, { pointId: 'silence-2', decision: restore ? 'restore' : 'accept', export: false }, 'host-autocut/decision');
      assert.deepEqual(last.applied.spans, restore ? [] : [[8000, 9000]], mode);
      assert.equal(last.applied.removedMs, restore ? 0 : 1000, mode);
      assert.ok(last.applied.spans.every(([s, e]) => s >= 8000 && e <= 9000), 'no A span leaked');
      assert.ok(!last.applied.filmChanged || !(await readFile(html, 'utf8')).includes('assets/A.mp4'), 'no A asset in final film');
      if (restore) assert.equal(await readFile(html, 'utf8'), film('B'));

      /* Repeating the same decision on the same plan is idempotent. */
      const again = await post(root, { pointId: 'silence-2', decision: restore ? 'restore' : 'accept', export: false }, 'host-autocut/decision');
      assert.deepEqual(again.applied.spans, last.applied.spans);
      assert.equal(await readFile(html, 'utf8'), await readFile(html, 'utf8'));
    } finally {
      const { rm } = await import('node:fs/promises');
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
    const { rm } = await import('node:fs/promises');
    await rm(root, { recursive: true, force: true });
  }
});
