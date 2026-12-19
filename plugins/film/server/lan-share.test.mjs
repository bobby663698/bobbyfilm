import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { contentType, lanAddresses, newToken, openShare, parseRange } from './lan-share.mjs';

describe('contentType', () => {
  it('maps media extensions for inline play', () => {
    assert.equal(contentType('a.mp4'), 'video/mp4');
    assert.equal(contentType('a.MOV'), 'video/quicktime');
    assert.equal(contentType('a.webm'), 'video/webm');
    assert.equal(contentType('a.srt'), 'text/plain; charset=utf-8');
    assert.equal(contentType('a.unknown'), 'application/octet-stream');
  });
});

describe('parseRange', () => {
  it('parses a closed range', () => {
    assert.deepEqual(parseRange('bytes=10-20', 100), { start: 10, end: 20 });
  });
  it('parses an open-ended range', () => {
    assert.deepEqual(parseRange('bytes=10-', 100), { start: 10, end: 99 });
  });
  it('parses a suffix range', () => {
    assert.deepEqual(parseRange('bytes=-20', 100), { start: 80, end: 99 });
  });
  it('clamps an end past the file', () => {
    assert.deepEqual(parseRange('bytes=10-999', 100), { start: 10, end: 99 });
  });
  it('rejects bad ranges', () => {
    assert.equal(parseRange('', 100), null);
    assert.equal(parseRange('bytes=20-10', 100), null);
    assert.equal(parseRange('bytes=100-', 100), null);
    assert.equal(parseRange('bytes=-0', 100), null);
    assert.equal(parseRange('nonsense', 100), null);
  });
});

describe('newToken', () => {
  it('is random and unguessable', () => {
    const a = newToken(), b = newToken();
    assert.notEqual(a, b);
    assert.match(a, /^[0-9a-f]{32}$/);
  });
});

describe('lanAddresses', () => {
  it('returns an array of strings', () => {
    const list = lanAddresses();
    assert.ok(Array.isArray(list));
    assert.ok(list.every((x) => typeof x === 'string'));
  });
});

describe('openShare', () => {
  it('serves only the token path, with Range support', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bf-share-'));
    const file = join(dir, 'clip.mp4');
    const body = Buffer.from('0123456789ABCDEFGHIJ');
    writeFileSync(file, body);
    const share = await openShare({ file, name: 'clip.mp4', port: 0 });
    try {
      const base = `http://127.0.0.1:${share.port}`;
      const wrong = await fetch(`${base}/f/wrong`);
      assert.equal(wrong.status, 404);

      const full = await fetch(`${base}${new URL(share.url).pathname}`);
      assert.equal(full.status, 200);
      assert.equal(full.headers.get('content-type'), 'video/mp4');
      assert.equal(full.headers.get('accept-ranges'), 'bytes');
      assert.deepEqual(Buffer.from(await full.arrayBuffer()), body);

      const part = await fetch(`${base}${new URL(share.url).pathname}`, { headers: { Range: 'bytes=10-19' } });
      assert.equal(part.status, 206);
      assert.equal(part.headers.get('content-range'), 'bytes 10-19/20');
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), body.subarray(10, 20));

      const bad = await fetch(`${base}${new URL(share.url).pathname}`, { headers: { Range: 'bytes=100-' } });
      assert.equal(bad.status, 416);
    } finally {
      share.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
