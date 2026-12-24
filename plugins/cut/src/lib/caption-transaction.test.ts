import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeCaptionBatch, writeCaptionBatchAll } from './caption-transaction.ts';

/* CUT10: a failed multi-file write must only roll back files it actually wrote, and must report rollback failures */
test('a failed batch reports both the primary error and any rollback failure, and never writes untouched files', async () => {
  const calls: string[] = [];
  const disk = new Map<string, string>([['A', 'WEBVTT\nA0'], ['B', 'WEBVTT\nB0']]);
  const put = async (src: string, text: string): Promise<string | null> => {
    calls.push(`${src}=${text}`);
    if (text === 'WEBVTT\nB1') return 'disk full';
    if (src === 'A' && text === 'WEBVTT\nA0') return 'read-only';
    disk.set(src, text);
    return null;
  };
  const res = await writeCaptionBatch([
    { src: 'A', before: 'WEBVTT\nA0', after: 'WEBVTT\nA1' },
    { src: 'B', before: 'WEBVTT\nB0', after: 'WEBVTT\nB1' },
  ], put);
  assert.deepEqual(calls, ['A=WEBVTT\nA1', 'B=WEBVTT\nB1', 'A=WEBVTT\nA0']);
  assert.equal(res.error, 'disk full');
  assert.deepEqual(res.rollbackErrors, [{ src: 'A', error: 'read-only' }]);
  assert.deepEqual([...disk.entries()], [['A', 'WEBVTT\nA1'], ['B', 'WEBVTT\nB0']]);
});

test('a successful batch returns the written files, and full-side writes aggregate failures', async () => {
  const calls: string[] = [];
  const put = async (src: string, text: string): Promise<string | null> => {
    calls.push(`${src}=${text}`);
    return src === 'C' && text === 'WEBVTT\nC1' ? 'offline' : null;
  };
  const ok = await writeCaptionBatch([
    { src: 'A', before: 'WEBVTT\nA0', after: 'WEBVTT\nA1' },
    { src: 'B', before: null, after: 'WEBVTT\nB1' },
  ], put);
  assert.deepEqual(ok.written, ['A', 'B']);
  assert.equal(ok.error, null);
  assert.deepEqual(ok.rollbackErrors, []);

  const failed = await writeCaptionBatchAll([
    { src: 'A', before: 'WEBVTT\nA0', after: 'WEBVTT\nA1' },
    { src: 'C', before: 'WEBVTT\nC0', after: 'WEBVTT\nC1' },
    { src: 'B', before: null, after: 'WEBVTT\nB1' },
  ], put);
  assert.match(failed, /C: offline/);
  assert.equal(calls.filter((c) => c.startsWith('B=')).length, 2, 'a failure on one file does not skip the rest');
});
