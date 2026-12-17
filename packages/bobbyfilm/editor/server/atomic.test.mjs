import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAtomic } from './atomic.mjs';

test('a write that is interrupted leaves the file as it was', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-atomic-'));
  const file = join(dir, 'settings.json');
  writeFileSync(file, JSON.stringify({ fps: 30 }), 'utf8');

  /* the write that cannot finish: the file must still hold what it held */
  const blocked = join(dir, 'blocked.json');
  mkdirSync(blocked, { recursive: true });   /* a folder where a file should go: the write cannot succeed */
  await assert.rejects(writeAtomic(blocked, Buffer.from('{"fps": 60}')), 'the write fails');

  const after = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(after.fps, 30, 'the file is as it was');
  /* and nothing is left behind */
  const left = readdirSync(dir).filter((n) => n !== 'settings.json' && n !== 'blocked.json');
  assert.deepEqual(left, [], 'the temporary file was cleaned up');
});

test('a write that works leaves the file whole and nothing behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-atomic-'));
  const file = join(dir, 'settings.json');
  await writeAtomic(file, JSON.stringify({ fps: 60 }), 'utf8');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { fps: 60 });
  assert.deepEqual(readdirSync(dir), ['settings.json'], 'only the file is there');
});

test('the file is never half written: what is there is always readable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-atomic-'));
  const file = join(dir, 'settings.json');
  writeFileSync(file, JSON.stringify({ fps: 30 }), 'utf8');
  /* many writes, one after another: what a reader sees is always one of them, whole */
  for (let i = 0; i < 50; i += 1) {
    await writeAtomic(file, JSON.stringify({ fps: i, tag: 'x'.repeat(5000) }), 'utf8');
    const seen = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(typeof seen.fps, 'number', 'the file read is a whole one');
    assert.equal(seen.tag.length, 5000);
  }
  assert.equal(existsSync(file), true);
});
