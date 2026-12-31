import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('reading the share queue without an account returns an empty list and makes no network requests', async t => {
  const root = mkdtempSync(join(tmpdir(), 'bf-share-read-'));
  const keys = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'LIBRARY_CACHE', 'COMMUNITY_URL'];
  const old = new Map(keys.map(k => [k, process.env['BOBBYFILM_' + k]]));
  const real = globalThis.fetch;
  const calls = [];
  let origin;
  globalThis.fetch = async (url, options) => {
    const target = new URL(url.url ?? url);
    // The Editor probes its catalogs on boot. Block even loopback traffic outside this test server.
    if (origin) calls.push(target.pathname);
    if (!origin || target.origin !== origin) throw new Error('Offline test');
    return real(url, options);
  };
  t.after(() => {
    globalThis.fetch = real;
    for (const [k, v] of old) {
      if (v === undefined) delete process.env['BOBBYFILM_' + k];
      else process.env['BOBBYFILM_' + k] = v;
    }
    rmSync(root, {recursive:true, force:true});
  });
  for (const k of keys.slice(0, -1)) process.env['BOBBYFILM_' + k] = join(root, k);
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  const { startEditor } = await import('./server.mjs');
  const editor = await startEditor({port:0, openBrowser: () => {}});
  origin = editor.origin;
  try {
    const headers = { 'x-editor-key': editor.key };
    const response = await fetch(editor.origin + '/api/community/share', { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { shares: [] });
    assert.equal((await fetch(editor.origin + '/api/community/share/missing', { headers })).status, 404);
    assert.deepEqual(calls, ['/api/community/share', '/api/community/share/missing']);
  } finally {
    await editor.close();
  }
});
