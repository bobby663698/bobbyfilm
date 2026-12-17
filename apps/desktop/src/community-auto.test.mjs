import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { ensureCommunityService, stopCommunityService, watchCommunityService } from './community-auto.mjs';

const node = { command: process.execPath, env: {} };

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

test('a local address with no script says not-bundled, never throws', async () => {
  const r = await ensureCommunityService({ address: 'http://127.0.0.1:4599', node, resources: mkdtempSync(join(tmpdir(), 'bf-comm-')) });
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

test('a service that died is started again while the app runs', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  /* the service is looked for at <resources>/community/community-proxy.mjs, as it is in an installed app: the
     build puts the community-service folder there under that name */
  const resources = mkdtempSync(join(tmpdir(), 'bf-comm-res-'));
  mkdirSync(join(resources, 'community'), { recursive: true });
  copyFileSync(join(here, '..', 'scripts', 'community-service', 'community-proxy.mjs'), join(resources, 'community', 'community-proxy.mjs'));
  const data = mkdtempSync(join(tmpdir(), 'bf-comm-data-'));
  /* a port of our own */
  const probe = createServer();
  await new Promise((ok) => probe.listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise((ok) => probe.close(ok));

  const logs = [];
  const options = { address: `http://127.0.0.1:${port}`, node, resources, dataDir: data, log: (l) => logs.push(l) };
  const first = await ensureCommunityService(options);
  assert.equal(first.started, true, 'the service is started');
  try {
    const watch = watchCommunityService(options, { intervalMs: 150 });
    try {
      /* the service is stopped the way a crash would stop it */
      first.child.kill();
      /* the watch starts it again */
      let answered = false;
      for (let i = 0; i < 80 && !answered; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        /* asked the way the editor asks: does the address answer? */
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health`);
          if (r.ok) answered = true;
        } catch { /* not answering yet */ }
      }
      assert.ok(answered, 'the service answers again after it died');
      assert.ok(logs.some((l) => /not answering/.test(l)), 'it said so');
    } finally {
      watch.stop();
    }
  } finally {
    stopCommunityService(first.child);
  }
});

test('the watch stops when it is told to, and does not start anything after that', async () => {
  const logs = [];
  const watch = watchCommunityService({ address: 'http://192.168.1.77:4510', node, log: (l) => logs.push(l) }, { intervalMs: 50 });
  watch.stop();
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(logs, [], 'a remote address is nobody\'s to watch');
});

test('the service the watch started does not outlive it', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const resources = mkdtempSync(join(tmpdir(), 'bf-comm-res-'));
  mkdirSync(join(resources, 'community'), { recursive: true });
  copyFileSync(join(here, '..', 'scripts', 'community-service', 'community-proxy.mjs'), join(resources, 'community', 'community-proxy.mjs'));
  const data = mkdtempSync(join(tmpdir(), 'bf-comm-data-'));
  const probe = createServer();
  await new Promise((ok) => probe.listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise((ok) => probe.close(ok));

  const options = { address: `http://127.0.0.1:${port}`, node, resources, dataDir: data, log: () => {} };
  const first = await ensureCommunityService(options);
  assert.equal(first.started, true);
  const watch = watchCommunityService(options, { intervalMs: 100 });
  try {
    /* the service dies, and the watch starts one of its own */
    first.child.kill();
    let own = null;
    for (let i = 0; i < 60 && !own; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      own = watch.child;
    }
    assert.ok(own, 'the watch has a service of its own');
    /* when the watch stops, that service stops with it */
    watch.stop();
    const gone = await new Promise((done) => {
      if (own.exitCode !== null) return done(true);
      own.once('exit', () => done(true));
      setTimeout(() => done(own.exitCode !== null), 5000);
    });
    assert.ok(gone, 'the service the watch started was stopped with it');
  } finally {
    watch.stop();
    stopCommunityService(first.child);
  }
});
