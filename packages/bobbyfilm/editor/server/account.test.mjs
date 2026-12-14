import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { desktopAccount } from './account.mjs';
import { changeSettings } from './keys.mjs';
import { providersRoute } from './providers/index.mjs';

test('the private desktop account reads the exact Services key, account, disconnect and environment override', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-shared-account-'));
  const names = ['BOBBYFILM_HOME', 'BOBBYFILM_SHARED_HOME', 'BOBBYFILM_API_URL', 'BOBBYFILM_LOCAL_KEY'];
  const previous = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  let revoked = false;
  const requests = [];
  const catalog = { default: 'test/model', data: [{ id: 'test/model', name: 'Test model' }] };
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/bridge/media/models') return res.end(JSON.stringify({ models: {} }));
    if (req.url === '/api/desktop/profile') return res.end(JSON.stringify({ user: { name: 'Shared account' } }));
    res.statusCode = revoked ? 401 : 200;
    res.end(JSON.stringify(revoked ? { message: 'Invalid key', error: 'Unauthorized', statusCode: 401 } : catalog));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { BOBBYFILM_HOME: dir, BOBBYFILM_SHARED_HOME: dir, BOBBYFILM_API_URL: origin });
  delete process.env.BOBBYFILM_LOCAL_KEY;
  try {
    assert.equal((await desktopAccount()).key, null);
    await changeSettings((s) => { s.keys.bobbyfilm = 'ofk-shared'; s.accounts.bobbyfilm = 'shared@example.com'; });
    const settingsState = async (parts = []) => {
      let output;
      await providersRoute({ method: 'GET' }, { writeHead() {}, end(body) { output = JSON.parse(body); } }, parts, { openBrowser: () => {} });
      return output;
    };
    const quickAccount = async () => (await settingsState(['bobbyfilm', 'account'])).account;
    const local = await quickAccount();
    assert.equal(local.source, 'file');
    assert.equal(local.account, 'shared@example.com');
    assert.equal(local.profile, undefined);
    assert.ok(!JSON.stringify(local).includes('ofk-shared'));
    assert.deepEqual(requests, [], 'loading the account card makes no cloud requests');
    assert.deepEqual(await desktopAccount(), { key: 'ofk-shared', email: 'shared@example.com', baseUrl: `${origin}/bridge/agent`, connection: { status: 200, catalog, error: null }, signingIn: false, error: null });
    let shown = (await settingsState()).providers.find((p) => p.id === 'bobbyfilm');
    assert.equal(shown.source, 'file');
    assert.equal((await quickAccount()).profile?.name, 'Shared account');
    const before = requests.filter((path) => path === '/bridge/agent/models').length;
    await desktopAccount();
    assert.equal(requests.filter((path) => path === '/bridge/agent/models').length, before, 'Services and the agent reuse one validation and catalog');
    revoked = true;
    const invalid = await desktopAccount({ fresh: true });
    assert.equal(invalid.connection.status, 401);
    assert.equal(invalid.connection.error, 'Invalid key', 'Nest authentication errors use a top-level message');
    shown = (await settingsState()).providers.find((p) => p.id === 'bobbyfilm');
    assert.equal(shown.source, null, 'a revoked key is not presented as Connected in Services');
    assert.match(shown.connectionError, /Connect again/);
    assert.equal((await quickAccount()).source, null, 'the quick account respects a known credential rejection');
    revoked = false;
    await changeSettings((s) => { s.keys.bobbyfilm = 'ofk-new'; });
    assert.equal((await quickAccount()).profile, undefined, 'the previous credential’s profile does not reappear');
    assert.equal((await desktopAccount()).connection.status, 200, 'a new login invalidates the old cached rejection');
    process.env.BOBBYFILM_LOCAL_KEY = 'ofk-environment';
    assert.equal((await desktopAccount()).key, 'ofk-new', 'Services prefers the saved login to an environment key');
    await changeSettings((s) => { delete s.keys.bobbyfilm; delete s.accounts.bobbyfilm; s.off.push('bobbyfilm'); });
    assert.equal((await desktopAccount()).key, null, 'Services disconnected an environment key: Agents respects it');
    await changeSettings((s) => { s.off = []; });
    assert.equal((await desktopAccount()).key, 'ofk-environment');
    assert.equal((await desktopAccount()).email, null);
  } finally {
    for (const n of names) { if (previous[n] === undefined) delete process.env[n]; else process.env[n] = previous[n]; }
    await new Promise((done) => server.close(done));
    await rm(dir, { recursive: true, force: true });
  }
});
