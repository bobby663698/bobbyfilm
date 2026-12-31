import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchHostedProject, manifestOf } from './fetch-hosted.mjs';
import { isProjectFolder } from '../../src/project-folder.mjs';
import { exampleFolder, forgetIndex, listExamples, refreshIndex, reusableExample } from './examples.mjs';

function isolatedService(t, port) {
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:' + port;
  forgetIndex();
  t.after(() => {
    forgetIndex();
    if (before === undefined) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
  });
}

const shared = name => ({ name, owner: 'mira', via: 'openfilm', title: name,
  hosted: { manifest: 'a'.repeat(64), remixable: true } });
const deniedOffline = { status: 503, code: 'network', message: /connection.*try again/i };

test('an offline index can show a film, never grant its sources, even from a previously downloaded folder', async t => {
  isolatedService(t, 4160);
  const home = await mkdtemp(join(tmpdir(), 'bf-import-offline-'));
  const film = shared('scene');
  let reply = 'fresh', files = 0, checks = 0;
  const options = {
    source: 'bobbyfilm', home,
    fetchImpl: async () => {
      checks++;
      if (reply === 'offline') throw new Error('offline');
      if (reply === 'stale') return Response.json({ version: 1, skills: [], examples: [film] }, { headers: { 'x-openfilm-edge': 'stale' } });
      if (reply === 'unchanged') return new Response(null, { status: 304, headers: { etag: '"initial"' } });
      return Response.json({ version: 1, skills: [], examples: [film] }, { headers: { etag: '"initial"' } });
    },
    fetchFolder: async (_url, into) => {
      files++;
      const folder = join(into, 'scene');
      await mkdir(folder);
      await writeFile(join(folder,'bobbyfilm.html'), '<html><title>Test import</title></html>');
      return folder;
    },
  };
  assert.ok((await refreshIndex(options)).revision);
  const cached = await exampleFolder('mira.scene', options);
  assert.equal(checks, 2, 'copy revalidates even if the catalog was just displayed');
  reply = 'stale';
  assert.equal((await refreshIndex(options)).revision, undefined);
  assert.equal((await listExamples(options))[0].id, 'mira.scene');
  await assert.rejects(reusableExample('mira.scene', options), deniedOffline);
  await assert.rejects(exampleFolder('mira.scene', options), deniedOffline);
  forgetIndex();
  reply = 'offline';
  assert.equal((await listExamples(options))[0].id, 'mira.scene', 'the disk copy remains browsable');
  await assert.rejects(exampleFolder('mira.scene', options), deniedOffline);
  reply = 'unchanged';
  assert.equal(await exampleFolder('mira.scene', options), cached, 'a fresh 304 permits using the same files');
  film.hosted.remixable = false;
  reply = 'fresh';
  await assert.rejects(exampleFolder('mira.scene', options), { status: 403, code: 'access' });
  assert.equal(files, 1);
});

test('a film beyond the head needs a successful catalog check and a fresh permission on its own page', async t => {
  isolatedService(t, 4161);
  const home = await mkdtemp(join(tmpdir(), 'bf-import-feed-'));
  const film = shared('older');
  let mode = 'fresh', pages = 0;
  const options = { home, source: 'bobbyfilm', fetchImpl: async url => {
    if (new URL(url).pathname.endsWith('/index')) {
      if (mode === 'offline-index') throw new Error('offline');
      return Response.json({ version: 1, skills: [], examples: [shared('newer')], more: { examples: 2, head: 1 } });
    }
    pages++;
    if (mode === 'offline-page') throw new Error('offline');
    return Response.json({ items: [film], total: 1 }, { headers: mode === 'stale-page' ? { 'x-bobbyfilm-edge': 'stale' } : {} });
  } };
  assert.equal((await reusableExample('mira.older', options)).id, 'mira.older');
  mode = 'offline-index';
  await assert.rejects(reusableExample('mira.older', options), deniedOffline);
  assert.equal(pages, 1, 'an unavailable index is not an invitation to ask the previous page');
  for (mode of ['offline-page', 'stale-page']) await assert.rejects(reusableExample('mira.older', options), deniedOffline);
  mode = 'fresh';
  film.hosted.remixable = false;
  await assert.rejects(reusableExample('mira.older', options), { status: 403 });
});

test('a page arriving after the catalog was replaced cannot return the old permission', async t => {
  isolatedService(t, 4162);
  const home = await mkdtemp(join(tmpdir(), 'bf-import-delayed-'));
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const options = { home, source: 'bobbyfilm', fetchImpl: async url => {
    if (new URL(url).pathname.endsWith('/index')) {
      return Response.json({ version: 1, skills: [], examples: [shared('newer')], more: { examples: 2, head: 1 } });
    }
    entered.resolve();
    await release.promise;
    return Response.json({ items: [shared('older')], total: 1 });
  } };
  const pending = reusableExample('mira.older', options);
  await entered.promise;
  forgetIndex();
  release.resolve();
  await assert.rejects(pending, deniedOffline);
});

test('an authorized film.html maps to the installed editor after verifying the original manifest, and withdrawn reuse stops before files', async () => {
  const library = await mkdtemp(join(tmpdir(), 'bf-import-public-'));
  const input = '<!doctype html><title>Test import</title>';
  const files = [{ path: 'film.html', url: 'https://example.test/demo',
    bytes: Buffer.byteLength(input), sha256: createHash('sha256').update(input).digest('hex') }];
  const entry = { owner: 'mira', name: 'demo', manifest: manifestOf(files) };
  let remixable = true, requested = 0;
  const get = async url => {
    if (url === files[0].url) { requested++; return new Response(input); }
    return Response.json({ film: { ...entry, files, remixable } });
  };
  const options = { library, fetch: get };
  const folder = await fetchHostedProject(entry, options);
  assert.equal(isProjectFolder(folder), true);
  assert.equal(await readFile(join(folder, 'bobbyfilm.html'), 'utf8'), input);
  assert.equal(requested, 1);
  await assert.rejects(fetchHostedProject({ ...entry, manifest: '0'.repeat(64) }, options), /not the one/);
  remixable = false;
  await assert.rejects(fetchHostedProject(entry, options), { status: 403 });
  assert.equal(requested, 1);
});
