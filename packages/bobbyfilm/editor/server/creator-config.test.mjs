import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('private Editor settings reach creator routes only, and the private shelf stays local', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-creator-config-'));
  const dirs = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'LIBRARY_CACHE'].map(k => 'BOBBYFILM_' + k);
  const previous = dirs.map(k => [k, process.env[k]]);
  t.after(() => {
    for (const [k, value] of previous) {
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  for (const k of dirs) process.env[k] = join(root, k);

  const base = 'https://creators.invalid';
  const key = 'offline-test-'.repeat(3);
  const requests = [];
  const loopback = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!String(url).startsWith(base + '/')) throw new Error('Offline test');
    requests.push([url, options.headers.authorization, options.redirect]);
    if (url.includes('/media/')) return new Response(null, { status: 404 });
    return Response.json({ posts: [], following: [], notifications: [] });
  });
  const { startEditor } = await import('./server.mjs');
  const creatorConfig = { BOBBYFILM_CREATORS_URL: base, BOBBYFILM_CREATOR_KEY: key };
  const editor = await startEditor({ port: 0, creatorConfig, openBrowser: () => {} });
  try {
    assert.equal(new URL(editor.origin).hostname, '127.0.0.1');
    const read = path => loopback(editor.origin + '/api/' + path, { headers: { 'x-editor-key': editor.key }, redirect: 'error' });
    assert.equal((await (await read('creator-hub?local=1')).json()).local, true);
    assert.equal(requests.length, 0);
    const shared = await (await read('creator-hub')).json();
    assert.equal(shared.local, false);
    assert.equal(JSON.stringify(shared).includes(key), false);
    const id = '00000000-0000-0000-0000-000000000001';
    assert.equal((await read('creator-media/' + id)).status, 404);
    assert.deepEqual(requests, ['', '/media/' + id].map(path => [base + '/v1/creators' + path, 'Bearer ' + key, 'error']));
  } finally {
    await editor.close();
  }
});
