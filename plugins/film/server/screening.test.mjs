import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveFilter, filterItems, upsertNote, validNote, revisionSheet, compareVersions, incrementalTargets, pinQueueVersion, readScreening, writeScreening, screeningRoute,
} from './screening.mjs';

test('three quick filters map to the five internal states', () => {
  assert.deepEqual(resolveFilter('todo').states, ['pending', 'recheck']);
  assert.deepEqual(resolveFilter('working').states, ['needsFix', 'fixing']);
  assert.deepEqual(resolveFilter('done').states, ['approved']);
  assert.equal(resolveFilter('todo').label, '待审核');
  assert.equal(resolveFilter('working').label, '需返修');
  assert.equal(resolveFilter('recheck').label, '待复查');
  const items = [
    { id: 'a', state: 'pending' }, { id: 'b', state: 'needsFix' },
    { id: 'c', state: 'fixing' }, { id: 'd', state: 'recheck' }, { id: 'e', state: 'approved' },
  ];
  assert.deepEqual(filterItems(items, 'todo').map((x) => x.id), ['a', 'd']);
  assert.deepEqual(filterItems(items, 'working').map((x) => x.id), ['b', 'c']);
  assert.deepEqual(filterItems(items, 'done').map((x) => x.id), ['e']);
  assert.equal(filterItems(items, 'all').length, 5);
});

test('notes keep author, source version and result; a selected revision sheet is readable', () => {
  let store = upsertNote({ notes: [] }, { itemId: 'cut-12', author: '小林', sourceVersion: 'v3', state: 'needsFix', note: '包扣遮挡', frameMs: 3400, rangeMs: [3400, 4800] });
  store = upsertNote(store, { itemId: 'cut-13', author: '阿明', sourceVersion: 'v3', state: 'approved', result: '已重剪', note: '字幕对齐' });
  assert.equal(store.notes.length, 2);
  assert.equal(store.notes[0].sourceVersion, 'v3');
  assert.equal(store.notes[0].author, '小林');
  const sheet = revisionSheet(store, ['cut-12']);
  assert.match(sheet, /返修单/);
  assert.match(sheet, /3\.40s–4\.80s/);
  assert.match(sheet, /来源版本：v3/);
  assert.match(sheet, /包扣遮挡/);
  assert.doesNotMatch(sheet, /字幕对齐/);
});

test('comparison exists only for two versions and maps duration changes; incremental export skips unchanged', () => {
  assert.equal(compareVersions({ id: 'v1', durationMs: 10000 }, null).canCompare, false);
  assert.equal(compareVersions({ id: 'v1', durationMs: 10000 }, { id: 'v1', durationMs: 10000 }).canCompare, false);
  const cmp = compareVersions({ id: 'v1', durationMs: 10000 }, { id: 'v2', durationMs: 15000 });
  assert.equal(cmp.canCompare, true);
  assert.equal(cmp.mapPosition(2000), 3000);
  const jobs = incrementalTargets([
    { id: 'a', version: 'v2' }, { id: 'a', version: 'v2' },
    { id: 'b', version: 'v2' }, { id: 'c', version: 'v2' }, { id: 'd', version: 'v3' },
  ], [
    { id: 'a', version: 'v2', status: 'done' },
    { id: 'b', version: 'v1', status: 'done' },
    { id: 'c', version: 'v2', status: 'failed' },
  ]);
  assert.deepEqual(jobs.map((j) => [j.id, j.reason]), [['b', 'changed'], ['c', 'broken'], ['d', 'new']]);
  assert.equal(pinQueueVersion({ id: 'a' }, 'v2').queuedVersion, 'v2');
  assert.equal(pinQueueVersion({ id: 'a', queuedVersion: 'v1' }, 'v2').queuedVersion, 'v1');
});

test('screening records persist in the project and survive a reload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-screen-'));
  try {
    const store = upsertNote(await readScreening(dir), { itemId: 'clip-1', author: '质检', sourceVersion: 'v5', note: '首帧偏暗' });
    await writeScreening(dir, store);
    const back = JSON.parse(await readFile(join(dir, '.bobbyfilm', 'screening.json'), 'utf8'));
    assert.equal(back.notes[0].sourceVersion, 'v5');
    assert.equal((await readScreening(dir)).notes.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('single-version comparison never throws; a 9.1 s note keeps its text, film, time and revision sheet', async () => {
  const cmp = compareVersions({ id: 'v1', durationMs: 9100 }, null);
  assert.equal(cmp.canCompare, false);
  assert.equal(cmp.mapPosition(9100), 9100);
  assert.equal(validNote({ text: '', filmId: '06', time: 9100 }), false);
  assert.equal(validNote({ text: '包扣遮挡', filmId: '06', time: 0 }), true);
  assert.equal(validNote({ text: '包扣遮挡', filmId: '06', time: 9100 }), true);

  const dir = await mkdtemp(join(tmpdir(), 'bf-screen-route-'));
  try {
    const call = async (body) => {
      const res = { status: 0, payload: null, writeHead(s) { this.status = s; }, end(t) { this.payload = JSON.parse(t); } };
      const req = { method: 'POST', url: '/api/screening' };
      assert.equal(await screeningRoute(req, res, dir, 'screening', async () => body), true);
      return res;
    };
    const saved = await call({ text: '9.1秒处英文重复字幕', filmId: '06', time: 9100, projectId: 'p1', version: 'v2', author: '质检' });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.note.note, '9.1秒处英文重复字幕');
    assert.equal(saved.payload.note.frameMs, 9100);
    assert.equal(saved.payload.note.itemId, '06');
    assert.equal(saved.payload.note.projectId, 'p1');
    assert.equal(saved.payload.note.sourceVersion, 'v2');
    const bad = await call({ text: '', filmId: '06', time: 9100 });
    assert.equal(bad.status, 422);
    const compared = await call({ action: 'compare', original: { id: 'v1', durationMs: 9100 }, modified: null, atMs: 9100 });
    assert.equal(compared.status, 200);
    assert.equal(compared.payload.canCompare, false);
    assert.equal(compared.payload.mappedMs, 9100);
    const sheet = await call({ action: 'sheet', ids: ['06'] });
    assert.match(sheet.payload.sheet, /9\.10s/);
    assert.match(sheet.payload.sheet, /9\.1秒处英文重复字幕/);
    assert.match(sheet.payload.sheet, /项目：p1/);
    assert.match(sheet.payload.sheet, /来源版本：v2/);
    const again = await readScreening(dir);
    assert.equal(again.notes.length, 1);
    assert.equal(again.notes[0].frameMs, 9100);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
