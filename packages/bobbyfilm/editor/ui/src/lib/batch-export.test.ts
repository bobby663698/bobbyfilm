import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { batchRequest, mergeJobs, summarize, type BatchJob } from './batch-export.ts';

describe('batchRequest', () => {
  it('uses a safe H.264 delivery at the project rate', () => {
    const r = batchRequest('default', 25, 'H.264');
    assert.equal(r.kind, 'video');
    assert.equal(r.codec, 'h264');
    assert.equal(r.frame, 'native');
    assert.equal(r.fps, 25);
    assert.equal(r.shortEdge, 1080);
    assert.equal(r.quality, 'high');
    assert.equal(r.audio, true);
  });

  it('SD uses 720p standard quality', () => {
    const r = batchRequest('sd', 30, 'SD');
    assert.equal(r.shortEdge, 720);
    assert.equal(r.quality, 'standard');
  });

  it('falls back to 30 fps for a missing or invalid rate', () => {
    assert.equal(batchRequest('hd', 0, 'x').fps, 30);
    assert.equal(batchRequest('hd', Number.NaN, 'x').fps, 30);
    assert.equal(batchRequest('hd', 200, 'x').fps, 30);
    assert.equal(batchRequest('hd', 29.97, 'x').fps, 29.97);
  });

  it('names the file when a name is given', () => {
    assert.equal(batchRequest('hd', 30, 'x', '成片').name, '成片');
    assert.equal('name' in batchRequest('hd', 30, 'x'), false);
  });
});

const job = (id: string, status: BatchJob['status'], progress = 0): BatchJob => ({
  id, project: id, name: id, status, progress, outputs: [],
});

describe('summarize', () => {
  it('is empty with no jobs', () => {
    const s = summarize([]);
    assert.equal(s.total, 0);
    assert.equal(s.progress, 0);
    assert.equal(s.finished, false);
  });

  it('counts each state and finishes when nothing is active', () => {
    const s = summarize([job('a', 'done'), job('b', 'failed'), job('c', 'cancelled')]);
    assert.equal(s.total, 3);
    assert.equal(s.done, 1);
    assert.equal(s.failed, 1);
    assert.equal(s.cancelled, 1);
    assert.equal(s.finished, true);
    assert.equal(s.progress, 1);
  });

  it('weighs a running job by its progress', () => {
    const s = summarize([job('a', 'done'), job('b', 'running', 0.5)]);
    assert.equal(s.finished, false);
    assert.equal(s.progress, 0.75);
  });

  it('a failed job still lets the batch finish', () => {
    const s = summarize([job('a', 'waiting'), job('b', 'failed')]);
    assert.equal(s.finished, false);
    assert.equal(summarize([job('a', 'done'), job('b', 'failed')]).finished, true);
  });
});

describe('mergeJobs', () => {
  it('updates known jobs and keeps unseen ones', () => {
    const prev = [job('a', 'waiting'), job('b', 'waiting')];
    const next = mergeJobs(prev, [job('a', 'running', 0.3)]);
    assert.equal(next.length, 2);
    assert.equal(next.find((j) => j.id === 'a')!.status, 'running');
    assert.equal(next.find((j) => j.id === 'b')!.status, 'waiting');
  });

  it('adds a brand new job', () => {
    const next = mergeJobs([], [job('x', 'running')]);
    assert.equal(next.length, 1);
    assert.equal(next[0].id, 'x');
  });
});
