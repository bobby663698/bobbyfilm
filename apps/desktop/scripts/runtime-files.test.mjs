import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyRuntime, checkRuntime } from './runtime-files.mjs';

test('runtime copies omit diagnostic logs and packaging rejects newly created logs', () => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-stage-'));
  const from = join(root, 'local'), to = join(root, 'stage');
  try {
    mkdirSync(join(from, 'browser'), { recursive: true });
    for (const file of ['debug.log', 'DEBUG.LOG.2', 'chrome_debug.log', 'headless.exe', 'icudtl.dat']) {
      writeFileSync(join(from, 'browser', file), 'fixture');
    }
    copyRuntime(from, to);
    assert.deepEqual(readdirSync(join(to, 'browser')).sort(), ['headless.exe', 'icudtl.dat']);
    assert.equal(readdirSync(join(from, 'browser')).length, 5);
    checkRuntime(to);
    writeFileSync(join(to, 'browser/debug.log'), 'local only');
    assert.throws(() => checkRuntime(to), /debug.log/);
  } finally { rmSync(root, {recursive:true, force:true}); }
});
