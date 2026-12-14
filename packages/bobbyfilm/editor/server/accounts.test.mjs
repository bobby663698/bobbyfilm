import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* a fake 127.0.0.1:4510: the sign-in's token trade (a new key each time), revoking, each key's profile, the agent's
   models. Set before the providers load: BobbyFilm's sign-in addresses are read as it loads. */
const revoked = [];
let minted = 0;
const PEOPLE = { river: { email: 'river@example.com', name: 'River' }, bobbyfilm: { email: 'community@127.0.0.1:4510', name: 'BobbyFilm' } };
const owner = new Map();
const site = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  const key = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/connect/token') {
    const who = PEOPLE[body?.code];
    if (!who) return res.writeHead(400).end(JSON.stringify({ message: 'The sign-in expired.' }));
    const token = `ofk-${body.code}-${++minted}-${randomBytes(6).toString('hex')}`;
    owner.set(token, who);
    return res.end(JSON.stringify({ token, email: who.email }));
  }
  if (req.url === '/api/connect/revoke') { revoked.push(key); return res.end('{}'); }
  if (req.url === '/api/desktop/profile') return res.end(JSON.stringify({ user: { name: owner.get(key)?.name ?? null } }));
  if (req.url === '/bridge/media/models') return res.end(JSON.stringify({ models: {} }));
  if (req.url === '/bridge/agent/models') return res.end(JSON.stringify({ default: 'm', data: [{ id: 'm', name: 'M' }] }));
  res.writeHead(404).end('{}');
});
await new Promise((done) => site.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${site.address().port}`;
process.env.BOBBYFILM_API_URL = base;
const scratch = mkdtempSync(join(tmpdir(), 'bf-accounts-'));
process.env.BOBBYFILM_HOME = join(scratch, 'home');
process.env.BOBBYFILM_LIBRARY = join(scratch, 'library');
delete process.env.BOBBYFILM_LOCAL_KEY;

const { changeSettings, providersFile, readSettings, sealKeysWith, vaultSealer } = await import('./keys.mjs');
const { accountId, forgetAccount, signedIn, signedInAccounts, useAccount } = await import('./accounts.mjs');
const { desktopAccount } = await import('./account.mjs');
const { startEditor } = await import('./server.mjs');

let editor;
const opened = [];
before(async () => { editor = await startEditor({ port: 0, openBrowser: (url) => opened.push(url) }); });
after(async () => { await editor.close(); sealKeysWith(null); await new Promise((done) => site.close(done)); });

const blank = () => ({ keys: {}, use: {}, model: {}, off: [], custom: [], accounts: {}, others: {}, libraryOff: false });
const who = (s) => signedInAccounts(s, 'bobbyfilm').map((a) => [a.email, a.current]);

test('signing in adds the account (the one in use stays signed in) or replaces it; one account is never kept twice', () => {
  const s = blank();
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-a', email: 'a@example.com' }), []);
  assert.deepEqual([s.keys.bobbyfilm, s.accounts.bobbyfilm, s.others], ['ofk-a', 'a@example.com', {}]);
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-b', email: 'b@example.com' }, { add: true }), [], 'added: nothing to revoke');
  assert.deepEqual([s.keys.bobbyfilm, s.accounts.bobbyfilm], ['ofk-b', 'b@example.com'], 'the one signed in to is used');
  assert.deepEqual(s.others.bobbyfilm, [{ email: 'a@example.com', key: 'ofk-a' }]);
  /* the same account again, in another case: its new key in use, the old one to revoke, still one of it */
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-a2', email: 'A@Example.com' }, { add: true }), ['ofk-a']);
  assert.deepEqual(who(s), [['A@Example.com', true], ['b@example.com', false]]);
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-a3', email: 'a@example.com' }, { add: true }), ['ofk-a2'], 'the one in use signed in again');
  assert.deepEqual(who(s), [['a@example.com', true], ['b@example.com', false]]);
  /* not adding: the one in use is replaced (revoked), the others stay */
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-c', email: 'c@example.com' }), ['ofk-a3']);
  assert.deepEqual(who(s), [['c@example.com', true], ['b@example.com', false]]);
  /* an account the service names no email for is told by its key */
  assert.deepEqual(signedIn(s, 'bobbyfilm', { key: 'ofk-d', email: null }, { add: true }), []);
  assert.deepEqual([s.keys.bobbyfilm, s.accounts.bobbyfilm], ['ofk-d', undefined]);
  assert.deepEqual(who(s), [[null, true], ['c@example.com', false], ['b@example.com', false]]);
});

test('switching puts the one in use first among the others; signing out of it uses the last used', () => {
  const s = blank();
  signedIn(s, 'bobbyfilm', { key: 'ofk-a', email: 'a@example.com' });
  signedIn(s, 'bobbyfilm', { key: 'ofk-b', email: 'b@example.com' }, { add: true });
  signedIn(s, 'bobbyfilm', { key: 'ofk-c', email: 'c@example.com' }, { add: true });
  assert.deepEqual(who(s), [['c@example.com', true], ['b@example.com', false], ['a@example.com', false]]);
  assert.equal(useAccount(s, 'bobbyfilm', accountId('ofk-a')), true);
  assert.deepEqual([s.keys.bobbyfilm, s.accounts.bobbyfilm], ['ofk-a', 'a@example.com'], 'what every BobbyFilm reads is the one in use');
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false], ['b@example.com', false]]);
  assert.equal(useAccount(s, 'bobbyfilm', accountId('ofk-a')), true, 'the one in use already');
  assert.equal(useAccount(s, 'bobbyfilm', 'not-one'), false);
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false], ['b@example.com', false]]);

  assert.equal(forgetAccount(s, 'bobbyfilm', accountId('ofk-b')), 'ofk-b', 'another one: the one in use stays');
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false]]);
  assert.equal(forgetAccount(s, 'bobbyfilm', null), 'ofk-a', 'the one in use');
  assert.deepEqual(who(s), [['c@example.com', true]], 'the last used is used in its place');
  assert.equal(s.others.bobbyfilm, undefined);
  assert.equal(forgetAccount(s, 'bobbyfilm', 'not-one'), null);
  assert.equal(forgetAccount(s, 'bobbyfilm', accountId('ofk-c')), 'ofk-c');
  assert.deepEqual([s.keys, s.accounts, s.others], [{}, {}, {}], 'none left: signed out');
  assert.equal(forgetAccount(s, 'bobbyfilm', null), null);
});

test('an account\'s id says nothing of its key and stays the same while the key does', () => {
  const id = accountId('ofk-secret-0123456789');
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.equal(accountId('ofk-secret-0123456789'), id);
  assert.notEqual(accountId('ofk-secret-0123456780'), id);
});

test('the other accounts are kept in providers.json: plain for `npx bobbyfilm`, sealed in the app, each bound to its email', async () => {
  sealKeysWith(null);
  try {
    await changeSettings((s) => {
      signedIn(s, 'bobbyfilm', { key: 'ofk-file-one', email: 'one@example.com' });
      signedIn(s, 'bobbyfilm', { key: 'ofk-file-two', email: 'two@example.com' }, { add: true });
    });
    let kept = JSON.parse(readFileSync(providersFile(), 'utf8'));
    assert.deepEqual([kept.keys.bobbyfilm, kept.accounts.bobbyfilm], ['ofk-file-two', 'two@example.com'], 'the one in use where every BobbyFilm looks');
    assert.deepEqual(kept.others, { bobbyfilm: [{ email: 'one@example.com', key: 'ofk-file-one' }] });

    const vault = randomBytes(32);
    sealKeysWith(vaultSealer(vault));
    await changeSettings(() => {});
    const raw = readFileSync(providersFile(), 'utf8');
    kept = JSON.parse(raw);
    assert.ok(!raw.includes('ofk-file-one') && !raw.includes('ofk-file-two'), 'no key in the file');
    assert.deepEqual(kept.others, {});
    assert.equal(kept.sealed.others.bobbyfilm[0].email, 'one@example.com');
    assert.match(kept.sealed.others.bobbyfilm[0].key, /^v1:/);
    assert.deepEqual((await readSettings()).others, { bobbyfilm: [{ email: 'one@example.com', key: 'ofk-file-one' }] });

    /* a sealed key moved to another email opens to nothing */
    const moved = structuredClone(kept);
    moved.sealed.others.bobbyfilm[0].email = 'someone@example.com';
    writeFileSync(providersFile(), JSON.stringify(moved));
    assert.deepEqual((await readSettings()).others, {});
    writeFileSync(providersFile(), raw);

    /* without the sealer (`npx bobbyfilm`) they are not seen, and its writes leave them as they were */
    sealKeysWith(null);
    assert.deepEqual((await readSettings()).others, {});
    await changeSettings((s) => { s.use.tts = 'elevenlabs'; });
    assert.deepEqual(JSON.parse(readFileSync(providersFile(), 'utf8')).sealed.others, kept.sealed.others);
    sealKeysWith(vaultSealer(vault));
    assert.equal((await readSettings()).others.bobbyfilm[0].key, 'ofk-file-one');

    /* one written plain since (`npx bobbyfilm`) wins over the sealed one of the same account; the one in use is never
       also another */
    const plain = { ...JSON.parse(readFileSync(providersFile(), 'utf8')), others: { bobbyfilm: [
      { email: 'ONE@example.com', key: 'ofk-file-one-newer' }, { email: 'two@example.com', key: 'ofk-file-two-again' },
    ] } };
    writeFileSync(providersFile(), JSON.stringify(plain));
    assert.deepEqual((await readSettings()).others, { bobbyfilm: [{ email: 'ONE@example.com', key: 'ofk-file-one-newer' }] });
  } finally {
    sealKeysWith(null);
    await changeSettings((s) => { s.keys = {}; s.accounts = {}; s.others = {}; s.use = {}; });
  }
});

const api = (path, { method = 'GET', body } = {}) => fetch(`${editor.origin}/api/providers${path}`, {
  method, headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
});
const bobbyfilm = (state) => state.providers.find((p) => p.id === 'bobbyfilm');

/** Signing in from Editor, the browser played: the person says yes on the connect page as `person`. */
async function signInAs(person, add = false) {
  const asked = await api('/bobbyfilm/sign-in', { method: 'POST', ...(add ? { body: { add: true } } : {}) });
  assert.equal(asked.status, 200);
  assert.deepEqual((await asked.json()).signingIn, { provider: 'bobbyfilm', adding: add, error: null, errorFor: null });
  const page = new URL(opened.at(-1));
  const back = await fetch(`http://127.0.0.1:${page.searchParams.get('port')}/callback?state=${page.searchParams.get('state')}&code=${person}`, { redirect: 'manual' });
  assert.equal(back.headers.get('location'), `${base}/account/connect?result=connected`);
  return (await readSettings()).keys.bobbyfilm;
}

test('the providers API: accounts added, listed, switched and signed out of one by one; keys never come back', async () => {
  const river = await signInAs('river');
  let state = await (await api('')).json();
  assert.deepEqual([bobbyfilm(state).source, bobbyfilm(state).account, bobbyfilm(state).others], ['file', 'river@example.com', undefined]);

  /* adding: River's account stays signed in, the new one is used */
  const official = await signInAs('bobbyfilm', true);
  assert.equal((await desktopAccount()).signingIn, false, 'the agent kept working while the browser was open');
  let text = await (await api('')).text();
  assert.ok(!text.includes('ofk-'), 'no key comes back');
  state = JSON.parse(text);
  assert.equal(bobbyfilm(state).account, 'community@127.0.0.1:4510');
  assert.deepEqual(bobbyfilm(state).others, [{ id: accountId(river), account: 'river@example.com', profile: { name: 'River', avatar: null } }]);
  text = await (await api('/bobbyfilm/accounts')).text();
  assert.ok(!text.includes('ofk-'));
  assert.deepEqual(JSON.parse(text).accounts, [
    { id: accountId(official), account: 'community@127.0.0.1:4510', current: true, profile: { name: 'BobbyFilm', avatar: null } },
    { id: accountId(river), account: 'river@example.com', current: false, profile: { name: 'River', avatar: null } },
  ]);
  assert.equal((await (await api('/bobbyfilm/account')).json()).account.others[0].account, 'river@example.com', 'the quick account has them too');
  assert.deepEqual(revoked, []);

  /* switching: the one used everywhere (`bobbyfilm get`, sharing, the agent's next conversation) is River's again */
  state = await (await api(`/bobbyfilm/accounts/${accountId(river)}/use`, { method: 'POST' })).json();
  assert.deepEqual([bobbyfilm(state).account, bobbyfilm(state).others.map((a) => a.account)], ['river@example.com', ['community@127.0.0.1:4510']]);
  assert.equal((await readSettings()).keys.bobbyfilm, river);
  assert.deepEqual([(await desktopAccount()).key, (await desktopAccount()).email], [river, 'river@example.com']);
  assert.equal((await api('/bobbyfilm/accounts/0123456789abcdef/use', { method: 'POST' })).status, 404);
  assert.equal((await api('/openai/accounts')).status, 404, 'only a provider signed in to has accounts');

  /* the same account signed in again is still one account, with its new key; the old one is revoked */
  const officialAgain = await signInAs('bobbyfilm', true);
  assert.deepEqual(revoked, [official]);
  state = await (await api('')).json();
  assert.deepEqual([bobbyfilm(state).account, bobbyfilm(state).others.map((a) => a.account)], ['community@127.0.0.1:4510', ['river@example.com']]);

  /* signing out of the one not in use: revoked and forgotten; the one in use stays */
  await api(`/bobbyfilm/accounts/${accountId(river)}/use`, { method: 'POST' });
  state = await (await api(`/bobbyfilm/accounts/${accountId(officialAgain)}`, { method: 'DELETE' })).json();
  assert.deepEqual([bobbyfilm(state).account, bobbyfilm(state).others], ['river@example.com', undefined]);
  assert.deepEqual(revoked, [official, officialAgain]);
  assert.equal((await api(`/bobbyfilm/accounts/${accountId(officialAgain)}`, { method: 'DELETE' })).status, 404);

  /* signing out of the one in use (the account menu's Sign out): the last used one is used in its place */
  const third = await signInAs('bobbyfilm', true);
  state = await (await api('/bobbyfilm/key', { method: 'DELETE' })).json();
  assert.deepEqual([bobbyfilm(state).source, bobbyfilm(state).account, bobbyfilm(state).others], ['file', 'river@example.com', undefined]);
  assert.equal(revoked.at(-1), third);
  state = await (await api('/bobbyfilm/key', { method: 'DELETE' })).json();
  assert.deepEqual([bobbyfilm(state).source, bobbyfilm(state).account], [null, null], 'the last one: signed out');
  assert.equal(revoked.at(-1), river);
  assert.equal((await readSettings()).keys.bobbyfilm, undefined);

  /* signing in without adding replaces the one in use */
  const first = await signInAs('river');
  const replacing = await signInAs('bobbyfilm');
  assert.equal(revoked.at(-1), first);
  state = await (await api('')).json();
  assert.deepEqual([bobbyfilm(state).account, bobbyfilm(state).others], ['community@127.0.0.1:4510', undefined]);
  await api('/bobbyfilm/key', { method: 'DELETE' });
  assert.equal(revoked.at(-1), replacing);
});
