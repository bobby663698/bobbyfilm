// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('./main.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * A port free now, below every system's range for outgoing connections (Linux's starts at 32768, macOS's and Windows's
 * at 49152): one the system picked from that range can be taken by another connection the moment it is let go.
 */
async function freePort() {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const free = await new Promise((done) => {
      const s = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true)));
    });
    if (free) return port;
  }
}

/** run.json once it names a Editor that answers and `ok(run)` holds, within `ms`. */
async function until(home, ok, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8'));
      const health = await (await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(1000) })).json();
      if (health?.product === 'bobbyfilm-editor' && ok(run)) return run;
    } catch { /* not yet */ }
    await sleep(200);
  }
  throw new Error('Editor did not come up');
}

test('a Editor that ends unexpectedly is started again on the same address; one asked to quit is not', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'bf-main-'));
  const port = await freePort();
  const supervisor = spawn(process.execPath, [MAIN], {
    env: { ...process.env, BOBBYFILM_HOME: home, BOBBYFILM_EDITOR_PORT: String(port), BOBBYFILM_NO_UPDATE_CHECK: '1', BOBBYFILM_NO_BROWSER: '1' },
    stdio: 'ignore',
  });
  const ended = new Promise((done) => supervisor.once('exit', (code) => done(code)));
  try {
    const first = await until(home, (run) => run.supervisor === supervisor.pid);
    assert.equal(first.origin, `http://127.0.0.1:${port}`);
    assert.notEqual(first.pid, supervisor.pid);

    /* the system ends it: it comes back, same address and key, a new process */
    process.kill(first.pid, 'SIGKILL');
    const again = await until(home, (run) => run.pid !== first.pid);
    assert.equal(again.origin, first.origin);
    assert.equal(again.key, first.key);
    assert.equal(again.supervisor, supervisor.pid);

    /* asked to quit (as a newer bobbyfilm does): it stops, and so does its supervisor */
    const res = await fetch(`${again.origin}/api/quit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-editor-key': again.key }, body: '{}' });
    assert.equal(res.status, 200);
    assert.equal(await Promise.race([ended, sleep(15_000).then(() => 'still running')]), 0);
  } finally {
    if (supervisor.exitCode === null) supervisor.kill('SIGKILL');
    /* its Editor too, when the test failed before it quit: a killed supervisor leaves it running */
    try { process.kill(JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')).pid, 'SIGKILL'); } catch { /* gone */ }
    rmSync(home, { recursive: true, force: true });
  }
});

test('a worker whose supervisor was killed leaves and frees the port', { timeout: 60_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'bf-main-orphan-'));
  const port = await freePort();
  const supervisor = spawn(process.execPath, [MAIN], {
    env: { ...process.env, BOBBYFILM_HOME: home, BOBBYFILM_EDITOR_PORT: String(port), BOBBYFILM_NO_UPDATE_CHECK: '1', BOBBYFILM_NO_BROWSER: '1' },
    stdio: 'ignore',
  });
  try {
    const run = await until(home, (r) => r.supervisor === supervisor.pid);
    const worker = run.pid;
    supervisor.kill('SIGKILL');
    let gone = false;
    for (let i = 0; i < 40 && !gone; i += 1) {
      try { process.kill(worker, 0); } catch { gone = true; }
      if (!gone) await sleep(250);
    }
    assert.ok(gone, 'the worker left on its own after its supervisor died');
    const free = await new Promise((done) => {
      const s = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true)));
    });
    assert.ok(free, 'the port is free for the next Editor');
  } finally {
    if (supervisor.exitCode === null) supervisor.kill('SIGKILL');
    try { process.kill(JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')).pid, 'SIGKILL'); } catch { /* gone */ }
    rmSync(home, { recursive: true, force: true });
  }
});
