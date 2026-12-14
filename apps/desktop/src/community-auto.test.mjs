import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { ensureCommunityService } from './community-auto.mjs';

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
