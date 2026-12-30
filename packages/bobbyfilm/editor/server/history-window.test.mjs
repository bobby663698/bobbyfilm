import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HISTORY_WINDOW_MS, checkoutVersion, log, saveVersion } from './history.mjs';

test('versions older than 30 days leave the recovery window and cannot be checked out', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-history-window-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html><title>old</title>', 'utf8');
  const old = new Date(Date.now() - HISTORY_WINDOW_MS - 60_000).toISOString().replace('Z', '+00:00');
  process.env.GIT_AUTHOR_DATE = old;
  process.env.GIT_COMMITTER_DATE = old;
  let expired;
  try { expired = await saveVersion(root, { message: 'old version' }); }
  finally { delete process.env.GIT_AUTHOR_DATE; delete process.env.GIT_COMMITTER_DATE; }
  assert.ok(expired);

  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html><title>inside</title>', 'utf8');
  const fresh = await saveVersion(root, { message: 'inside window' });
  assert.ok(fresh);
  const listed = await log(root);
  assert.equal(listed.versions.length, 1, 'only the version inside the 30-day window is listed');
  assert.equal(listed.versions[0].commit, fresh);

  await assert.rejects(checkoutVersion(root, expired), (e) => e.status === 410 && e.code === 'expired');
  const checked = await checkoutVersion(root, fresh);
  assert.equal(checked.commit, fresh);
});
