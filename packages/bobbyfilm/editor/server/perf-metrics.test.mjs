// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pushLatency, markFirstSearchable, summarize, readMetrics, writeMetrics } from './perf-metrics.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('P1: latency samples roll, average and max are computed', () => {
  let m = pushLatency({}, 10);
  m = pushLatency(m, 20);
  m = pushLatency(m, 30);
  assert.equal(m.searchCount, 3);
  assert.equal(m.avgLatencyMs, 20);
  assert.equal(m.maxLatencyMs, 30);
  assert.equal(m.latencyMs.length, 3);
});

test('P2: first searchable is recorded once with elapsed time', () => {
  let m = markFirstSearchable({}, { at: 10000, startedAt: 3000, count: 1 });
  m = markFirstSearchable(m, { at: 12000, startedAt: 3000, count: 1 });
  assert.equal(m.firstSearchableMs, 7000);
  assert.equal(m.firstSearchableAt, 10000, 'the first timestamp is kept');
  assert.equal(m.indexedCount, 2);
});

test('P3: summarize is human-readable and content-free', () => {
  const m = { indexedCount: 100, firstSearchableMs: 4200, searchCount: 5, avgLatencyMs: 12, maxLatencyMs: 40, failedCount: 2, machine: { cpus: 8 } };
  const s = summarize(m);
  assert.equal(s.indexedCount, 100);
  assert.equal(s.machine.cpus, 8);
  assert.ok(!('latencyMs' in s), 'raw samples are not part of the summary');
});

test('P4: metrics persist under the project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-perf-'));
  try {
    await writeMetrics(root, { indexedCount: 3 });
    assert.equal((await readMetrics(root)).indexedCount, 3);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
