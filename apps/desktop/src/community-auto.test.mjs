import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { ensureCommunityService, stopCommunityService, watchCommunityService } from './community-auto.mjs';

const node = { command: process.execPath, env: { BOBBYFILM_COMMUNITY_UPSTREAM: 'http://127.0.0.1:1' } };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fixture(t, log = () => {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  const resources = mkdtempSync(join(tmpdir(), 'bf-comm-res-'));
  t.after(() => rmSync(resources, { recursive: true, force: true, maxRetries: 4 }));
  mkdirSync(join(resources, 'community'));
  for (const name of ['community-proxy.mjs', 'community-server.mjs']) {
    copyFileSync(join(here, '..', 'scripts', 'community-service', name), join(resources, 'community', name));
  }
  const probe = createServer();
  await new Promise(ok => probe.listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise(ok => probe.close(ok));
  return { address: 'http://127.0.0.1:' + port, node, resources, dataDir: join(resources, 'data'), log };
}

function exited(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timeout); resolve(true); };
    const timeout = setTimeout(() => { child.off('exit', finish); resolve(false); }, 5000);
    child.once('exit', finish);
  });
}

async function healthy(address) {
  try {
    const reply = await fetch(address + '/health', { signal: AbortSignal.timeout(750) });
    const body = await reply.json();
    return reply.ok && ['bobbyfilm-community-proxy', 'bobbyfilm-community'].includes(body.product);
  } catch { return false; }
}

test('a remote address starts no local service', async () => {
  const r = await ensureCommunityService({ address: 'http://192.168.1.77:4510', node });
  assert.equal(r.started, false);
  assert.equal(r.why, 'remote');
});

test('a service already answering is left alone', async () => {
  const srv = createServer((req, res) => res.end('{}'));
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = srv.address().port;
  try {
    const r = await ensureCommunityService({ address: `http://127.0.0.1:${port}`, node });
    assert.equal(r.started, false);
    assert.equal(r.why, 'already-listening');
  } finally {
    await new Promise((ok) => srv.close(ok));
  }
});

test('a local address with no script says not-bundled, never throws', async t => {
  const options = await fixture(t);
  const r = await ensureCommunityService({ ...options, resources: join(options.resources, 'missing') });
  assert.equal(r.started, false);
  assert.ok(['not-bundled', 'no-answer'].includes(r.why));
});


test('the bundled dir has the proxy as the default script', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const bundled = join(here, '..', 'scripts', 'community-service');
  const { existsSync } = await import('node:fs');
  assert.ok(existsSync(join(bundled, 'community-proxy.mjs')), 'official proxy is bundled');
  assert.ok(existsSync(join(bundled, 'community-server.mjs')), 'offline service is still bundled');
});

test('a service that died is started again while the app runs', async t => {
  const logs = [];
  const options = await fixture(t, line => logs.push(line));
  const first = await ensureCommunityService(options);
  try {
    assert.equal(first.started, true, 'the service is started');
    const watch = watchCommunityService(options, { intervalMs: 150 });
    try {
      first.child.kill();
      assert.ok(await exited(first.child), 'the first service really exited');
      // HTTP can be ready one probe before the watcher has registered its replacement.
      let answered = false;
      for (let i = 0; i < 80 && !answered; i += 1) {
        await wait(100);
        if (watch.child) answered = await healthy(options.address);
      }
      assert.ok(answered, 'the service answers again after it died');
      assert.notEqual(watch.child, first.child);
      assert.ok(logs.some((l) => /not answering/.test(l)), 'it said so');
    } finally {
      const own = watch.child;
      watch.stop();
      assert.ok(await exited(own), 'the restarted child exited');
    }
  } finally {
    stopCommunityService(first.child);
    assert.ok(await exited(first.child));
  }
});

test('stopping while a replacement is being registered cannot leave a late child', async t => {
  let stopping = false;
  const options = await fixture(t, line => {
    if (!line.startsWith('community: service on ')) return;
    // ensureCommunityService saw its new child, but has not returned it to the watcher yet.
    stopping = true;
    watch.stop();
  });
  const watch = watchCommunityService(options, { intervalMs: 50 });
  try {
    for (let i = 0; i < 80 && !stopping; i++) await wait(100);
    assert.ok(stopping, 'the new service really listened');
    assert.equal(watch.child?.pid, undefined, 'the stopped watch did not claim the late child');
    for (let i = 0; i < 50 && await healthy(options.address); i++) await wait(50);
    assert.equal(await healthy(options.address), false, 'the late child no longer answers');
  } finally {
    const late = watch.child;
    watch.stop();
    assert.ok(await exited(late));
  }
});

test('the watch stops when it is told to, and does not start anything after that', async () => {
  const logs = [];
  const watch = watchCommunityService({ address: 'http://192.168.1.77:4510', node, log: (l) => logs.push(l) }, { intervalMs: 50 });
  watch.stop();
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(logs, [], 'a remote address is nobody\'s to watch');
});

test('the service the watch started does not outlive it', async t => {
  const options = await fixture(t);
  const first = await ensureCommunityService(options);
  let watch;
  try {
    assert.equal(first.started, true);
    watch = watchCommunityService(options, { intervalMs: 100 });
    first.child.kill();
    assert.ok(await exited(first.child), 'the first service really exited');
    for (let i = 0; i < 60 && !watch.child; i++) await wait(100);
    const own = watch.child;
    assert.ok(own, 'the watch has a service of its own');
    watch.stop();
    const gone = await exited(own);
    assert.ok(gone, 'the service the watch started was stopped with it');
  } finally {
    watch?.stop();
    stopCommunityService(first.child);
    assert.ok(await exited(first.child));
  }
});
