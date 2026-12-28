import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupScope, cleanCache, pruneDeletedVersions, inCache } from './cache-scope.mjs';
import { checkoutVersion, log, saveVersion, status } from './history.mjs';
import { writeDeletedVersions } from './history-deleted.mjs';

const film = (title) => `<html><body data-bobbyfilm-page="title"><h1>${title}</h1></body></html>`;

test('cleanup lists only rebuildable cache and never touches originals, projects, captions or finals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-scope-'));
  try {
    await mkdir(join(dir, '.bobbyfilm', 'cache', 'frames'), { recursive: true });
    await mkdir(join(dir, '01_原始素材'), { recursive: true });
    await mkdir(join(dir, '05_最终成片'), { recursive: true });
    await writeFile(join(dir, '.bobbyfilm', 'cache', 'frames', 'a.jpg'), '1234');
    await writeFile(join(dir, '01_原始素材', 'raw.mp4'), 'rawfootage');
    await writeFile(join(dir, 'bobbyfilm.html'), film('a'));
    await writeFile(join(dir, '05_最终成片', 'final.mp4'), 'finalfilm');
    const scope = await cleanupScope(dir, { deleted: new Map([['a'.repeat(40), { at: Date.now() - 10 * 86400000, parents: [] }]]) });
    assert.equal(scope.total, 4);
    assert.deepEqual(scope.candidates.map((c) => c.path), ['.bobbyfilm/cache/frames/a.jpg']);
    assert.equal(scope.deletedVersions.kept, 1);
    assert.equal(scope.deletedVersions.expired, 0);
    const done = await cleanCache(dir, ['.bobbyfilm/cache/frames/a.jpg', '01_原始素材/raw.mp4', '../outside']);
    assert.equal(done.freed, 4);
    assert.equal(readFileSyncSafe(join(dir, '01_原始素材', 'raw.mp4')), 'rawfootage');
    assert.equal(readFileSyncSafe(join(dir, '05_最终成片', 'final.mp4')), 'finalfilm');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const readFileSyncSafe = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

test('deleted version records stay recoverable for 30 days, then expire', () => {
  const now = Date.now();
  const records = new Map([
    ['a'.repeat(40), { at: now - 29 * 86400000, parents: [] }],
    ['b'.repeat(40), { at: now - 31 * 86400000, parents: [] }],
  ]);
  const { kept, removed } = pruneDeletedVersions(records, { now });
  assert.equal(kept.size, 1);
  assert.deepEqual(removed, ['b'.repeat(40)]);
  assert.equal(inCache('.bobbyfilm/cache/x'), true);
  assert.equal(inCache('.bobbyfilm/history/media/x'), false);
});

test('restore with keepCurrent saves the current content before checking out an older version', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-restore-'));
  try {
    writeFileSync(join(dir, 'bobbyfilm.html'), film('one'));
    const first = await saveVersion(dir, { message: 'One' });
    writeFileSync(join(dir, 'bobbyfilm.html'), film('two'));
    const second = await saveVersion(dir, { message: 'Two' });
    writeFileSync(join(dir, 'bobbyfilm.html'), film('unsaved work'));
    await checkoutVersion(dir, first, { discard: true, keepCurrent: true });
    assert.equal(readFileSyncSafe(join(dir, 'bobbyfilm.html')), film('one'));
    const st = await status(dir);
    assert.equal(st.changes, null);
    const versions = (await log(dir)).versions;
    const backup = versions.find((v) => v.name === '恢复前备份');
    assert.ok(backup, 'a backup version was committed before restore');
    await checkoutVersion(dir, backup.commit);
    assert.equal(readFileSyncSafe(join(dir, 'bobbyfilm.html')), film('unsaved work'));
    await writeDeletedVersions(join(dir, '.bobbyfilm', 'history'), new Map());
  } finally { await rm(dir, { recursive: true, force: true }); }
});

