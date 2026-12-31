import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HISTORY_WINDOW_MS, checkoutVersion, deleteVersions, log, recoverVersions, saveVersion, versionFilesChanged } from './history.mjs';
import { readDeletedVersions, writeDeletedVersions } from './history-deleted.mjs';
import { TOOL_DIR } from './projects.mjs';

const portable = 'F:/新建文件夹/bobbyfilm/resources/runtime/git/cmd/git.exe';
if (existsSync(portable)) process.env.BOBBYFILM_GIT = portable;

/** @param {string} root @param {string} label @param {number} daysAgo */
async function save(root, label, daysAgo) {
  writeFileSync(join(root, 'bobbyfilm.html'), `<!doctype html><title>${label}</title>`, 'utf8');
  const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  process.env.GIT_AUTHOR_DATE = date;
  process.env.GIT_COMMITTER_DATE = date;
  try { return await saveVersion(root, { message: label }); }
  finally { delete process.env.GIT_AUTHOR_DATE; delete process.env.GIT_COMMITTER_DATE; }
}
const active = async (root) => (await log(root, { limit: 100 })).versions.map((v) => v.commit);
const trash = async (root) => (await log(root, { deleted: true, limit: 100 })).versions.map((v) => v.commit);

test('normal history is kept permanently; the 30-day window starts at deletion time', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-history-window-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const old = await save(root, '45 days old', 45);
  const recent = await save(root, '1 day old', 1);
  const head = await save(root, 'current', 0);
  assert.ok(old && recent && head);
  assert.deepEqual(await active(root), [head, recent, old], 'a 45-day-old normal version is never hidden');
  const files = await versionFilesChanged(root, old);
  assert.ok(files.length >= 1);
  assert.equal((await checkoutVersion(root, old)).commit, old, 'a 45-day-old normal version can be checked out');
  assert.equal((await checkoutVersion(root, head)).commit, head);

  /* Deleting old + recent: both must immediately appear in the trash list and be recoverable. */
  await deleteVersions(root, [old, recent]);
  assert.deepEqual(await active(root), [head]);
  assert.deepEqual(await trash(root), [recent, old], 'just-deleted old version is visible in trash');
  assert.equal((await log(root, { includeDeletedCount: true })).deletedCount, 2);
  await recoverVersions(root, [old, recent]);
  assert.deepEqual(await active(root), [head, recent, old]);
  assert.deepEqual(await trash(root), []);
  assert.equal((await checkoutVersion(root, old)).commit, old, 'recovered 45-day-old version checks out cleanly');
});

test('deleted versions expire 30 days after deletion, including the 29/30-day boundary', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-history-expiry-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const retained = await save(root, 'unchanged', 48);
  const v29 = await save(root, 'deleted 29 days ago', 40);
  const v30 = await save(root, 'deleted 30 days ago', 39);
  const v31 = await save(root, 'deleted 31 days ago', 38);
  const head = await save(root, 'current', 0);
  await deleteVersions(root, [v29, v30, v31]);
  const gitDir = join(root, TOOL_DIR, 'history');
  const records = await readDeletedVersions(gitDir);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  records.set(v29, { ...records.get(v29), at: now - 29 * 86_400_000 });
  records.set(v30, { ...records.get(v30), at: now - HISTORY_WINDOW_MS });
  records.set(v31, { ...records.get(v31), at: now - 31 * 86_400_000 });
  await writeDeletedVersions(gitDir, records);

  assert.deepEqual(await trash(root), [v30, v29], 'day 29 and exactly day 30 stay recoverable');
  assert.equal((await log(root, { includeDeletedCount: true })).deletedCount, 2);
  const listing = await log(root, { limit: 2, includeDeletedCount: true });
  assert.deepEqual(listing.versions.map(v => v.commit), [head, retained], 'expired records stay out of ordinary history');
  assert.deepEqual(listing.versions[0].parents, [retained], 'history graph skips all removed ancestors');
  assert.equal(listing.more, false);
  assert.deepEqual(await active(root), [head, retained]);
  await assert.rejects(versionFilesChanged(root, v31), (e) => e.status === 410);
  await assert.rejects(checkoutVersion(root, v31), (e) => e.status === 410 && e.code === 'expired');
  await assert.rejects(recoverVersions(root, [v31]), (e) => e.status === 410 && e.code === 'expired');
  await recoverVersions(root, [v30]);
  assert.equal((await checkoutVersion(root, v30)).commit, v30, 'the 30-day boundary is recoverable');
  assert.equal((await checkoutVersion(root, head)).commit, head);
  assert.ok(HISTORY_WINDOW_MS === 30 * 24 * 3600 * 1000);
});
