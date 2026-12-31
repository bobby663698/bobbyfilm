import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gitBinary, gitRun, openRepo, readBlobs } from './history-store.mjs';

const portable = process.env.BOBBYFILM_GIT ?? fileURLToPath(new URL(
  '../../../../apps/desktop/.release/win-x64/runtime/git/cmd/git.exe', import.meta.url));

test('gitBinary prefers an explicit packaged git and ignores a missing override', (t) => {
  if (!existsSync(portable)) return t.skip('no portable Git in this checkout');
  const old = process.env.BOBBYFILM_GIT;
  try {
    process.env.BOBBYFILM_GIT = portable;
    assert.equal(gitBinary(), portable);
    process.env.BOBBYFILM_GIT = join(process.cwd(), 'no-such-git.exe');
    assert.equal(typeof gitBinary(), 'string');
  } finally {
    if (old === undefined) delete process.env.BOBBYFILM_GIT;
    else process.env.BOBBYFILM_GIT = old;
  }
});

test('version history runs with an empty PATH when the app ships its own git', async (t) => {
  if (!existsSync(portable)) return t.skip('no portable Git in this checkout');
  const oldGit = process.env.BOBBYFILM_GIT;
  const oldPath = process.env.PATH;
  try {
    process.env.BOBBYFILM_GIT = portable;
    process.env.PATH = '';
    const version = await gitRun(process.cwd(), join(process.cwd(), '.bobbyfilm', 'history'), ['--version']);
    assert.match(version, /git version \d/);
    const repo = openRepo(process.cwd(), join(process.cwd(), '.bobbyfilm', 'history'));
    const blobs = await readBlobs(repo, []);
    assert.equal(blobs.size, 0);
  } finally {
    if (oldGit === undefined) delete process.env.BOBBYFILM_GIT;
    else process.env.BOBBYFILM_GIT = oldGit;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});
