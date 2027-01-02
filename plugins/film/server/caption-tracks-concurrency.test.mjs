import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { tellWrites, writingFor } from 'bobbyfilm/kernel/server/atomic';
import { filmHtml } from '../lib/film-doc.mjs';
import { captionTrackRoutes } from './caption-tracks.mjs';

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'bf-new-caption-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function post(root, action, body, options) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST' });
  let result;
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { assert.equal(status, 200); },
    end(bytes) { result = JSON.parse(bytes); },
  });
  const path = 'caption-tracks/' + action;
  assert.equal(await captionTrackRoutes(req, res, root, path, new URL('/' + path, 'http://localhost'), options), true);
  return result;
}

const cue = (word) => 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n' + word + '\n';

test('parallel caption imports and translations each keep their own bytes, including on name collisions', async (t) => {
  const root = await project(t);
  const dir = join(root, 'captions');
  await mkdir(dir);
  await writeFile(join(dir, 'track.vtt'), 'existing manual edits');
  await writeFile(join(dir, 'track-3.vtt'), '');
  const requests = Array.from({ length: 20 }, (_, i) => {
    const body = { name: 'track', text: cue('line ' + i) };
    return i % 2 ? post(root, 'new', body) :
      post(root, 'translate', { ...body, language: 'en' }, {
        translate: async () => async ({ lines }) => lines.map(line => 'translated ' + line),
      });
  });
  const results = await Promise.all(requests);
  assert.equal(new Set(results.map(r => r.src)).size, requests.length);
  assert.equal(await readFile(join(dir, 'track.vtt'), 'utf8'), 'existing manual edits');
  assert.equal(await readFile(join(dir, 'track-3.vtt'), 'utf8'), '');
  for (const [i, { src, text }] of results.entries()) {
    assert.ok(text.includes((i % 2 ? '' : 'translated ') + 'line ' + i + '\n'));
    assert.equal(await readFile(join(root, src), 'utf8'), text);
  }
  const names = Array.from({ length: requests.length + 2 }, (_, i) => i ? 'track-' + (i + 1) + '.vtt' : 'track.vtt');
  assert.deepEqual((await readdir(dir)).sort(), names.sort());
});

test('a name claimed while a speech track is being saved survives and the journal sees the final name', async (t) => {
  const root = await project(t);
  await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
  const occupied = join(root, 'captions', 'speech.vtt');
  const placed = [];
  const writes = new Map();
  let claimed = false;
  tellWrites({
    wants: path => path.endsWith('.vtt'),
    async wrote(path, bytes, { session }) {
      writes.set(path, { text: bytes.toString(), session });
      if (!claimed && path === occupied) {
        claimed = true;
        await writeFile(path, 'created by a different writer', { flag: 'wx' });
      }
    },
    placed: path => { placed.push(path); },
  });
  t.after(() => tellWrites(null));
  const result = await writingFor('test-session', () => post(root, 'from-subtitles', { name: 'speech' }));
  assert.equal(result.src, 'captions/speech-2.vtt');
  assert.equal(await readFile(occupied, 'utf8'), 'created by a different writer');
  const path = join(root, result.src);
  assert.equal(await readFile(path, 'utf8'), result.text);
  assert.deepEqual(placed, [path]);
  assert.deepEqual(writes.get(path), { text: result.text, session: 'test-session' });
});

test('a non-collision failure is returned without leaving any partial drafts or retrying under another name', async (t) => {
  const root = await project(t);
  let count = 0;
  tellWrites({
    wants: () => true,
    wrote() { count++; throw Object.assign(new Error('quota exceeded'), { code: 'ENOSPC' }); },
  });
  t.after(() => tellWrites(null));
  await assert.rejects(post(root, 'new', { name: 'draft', text: cue('line') }), { code: 'ENOSPC' });
  assert.equal(count, 1);
  assert.deepEqual(await readdir(join(root, 'captions')), []);
});

test('the exclusive-copy fallback also retries a name taken after selection on volumes without hard links', async (t) => {
  const root = await project(t);
  const occupied = join(root, 'captions', 'draft.vtt');
  const original = fs.link;
  const unavailable = t.mock.method(fs, 'link', async (part, dest) => {
    if (!dest.startsWith(root)) return original(part, dest);
    if (dest === occupied) await writeFile(occupied, 'writer one', { flag: 'wx' });
    throw Object.assign(new Error('no hard links on this volume'), { code: 'ENOTSUP' });
  });
  syncBuiltinESMExports();
  try {
    const result = await post(root, 'new', { name: 'draft', text: cue('writer two') });
    assert.equal(result.src, 'captions/draft-2.vtt');
    assert.equal(await readFile(occupied, 'utf8'), 'writer one');
    assert.equal(await readFile(join(root, result.src), 'utf8'), cue('writer two'));
  } finally {
    unavailable.mock.restore();
    syncBuiltinESMExports();
  }
});
