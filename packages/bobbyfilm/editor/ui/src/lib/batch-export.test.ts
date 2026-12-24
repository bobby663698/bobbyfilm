import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BATCH_PRESETS,
  blockKind,
  failuresCsv,
  isTerminal,
  newBatchId,
  summarizeBatch,
  taskProgress,
  type Batch,
  type BatchTask,
  type BatchTaskStatus,
} from './batch-export.ts';

const task = (id: string, status: BatchTaskStatus, extra: Partial<BatchTask> = {}): BatchTask => ({
  taskId: id,
  project: { id, name: id },
  status,
  ...extra,
});

describe('BATCH_PRESETS', () => {
  it('offers the three preset choices the dialog shows', () => {
    assert.deepEqual([...BATCH_PRESETS], ['default', 'sd', 'hd']);
  });
});

describe('isTerminal', () => {
  it('done, exists, failed and cancelled end; waiting, running and blocked do not', () => {
    for (const s of ['done', 'exists', 'failed', 'cancelled'] as const) assert.equal(isTerminal(task('t', s)), true, s);
    for (const s of ['waiting', 'running', 'blocked'] as const) assert.equal(isTerminal(task('t', s)), false, s);
  });
});

describe('taskProgress', () => {
  it('counts done, exists and cancelled as fully done', () => {
    for (const s of ['done', 'exists', 'cancelled'] as const) assert.equal(taskProgress(task('t', s)), 1, s);
  });

  it('weighs a running task by the engine progress, clamped to 0..1', () => {
    assert.equal(taskProgress(task('t', 'running', { live: { status: 'running', progress: 0.5 } })), 0.5);
    assert.equal(taskProgress(task('t', 'running', { live: { status: 'running', progress: 2 } })), 1);
    assert.equal(taskProgress(task('t', 'running', { live: { status: 'running', progress: -1 } })), 0);
    assert.equal(taskProgress(task('t', 'running', { live: { status: 'running', progress: Number.NaN } })), 0);
    assert.equal(taskProgress(task('t', 'running')), 0);
  });

  it('waiting, blocked and failed have no progress of their own', () => {
    for (const s of ['waiting', 'blocked', 'failed'] as const) assert.equal(taskProgress(task('t', s)), 0, s);
  });
});

describe('summarizeBatch', () => {
  it('is empty and not finished with no tasks', () => {
    const s = summarizeBatch([]);
    assert.equal(s.total, 0);
    assert.equal(s.progress, 0);
    assert.equal(s.finished, false);
    assert.equal(s.elapsedMs, 0);
  });

  it('counts every state, including skipped and blocked', () => {
    const s = summarizeBatch([
      task('w', 'waiting'),
      task('r', 'running', { live: { status: 'running', progress: 0.5 } }),
      task('b', 'blocked'),
      task('d', 'done'),
      task('e', 'exists'),
      task('f', 'failed'),
      task('c', 'cancelled'),
    ]);
    assert.equal(s.total, 7);
    assert.equal(s.waiting, 1);
    assert.equal(s.running, 1);
    assert.equal(s.blocked, 1);
    assert.equal(s.done, 1);
    assert.equal(s.exists, 1);
    assert.equal(s.failed, 1);
    assert.equal(s.cancelled, 1);
    assert.equal(s.finished, false);
  });

  it('finishes when nothing is waiting, running or blocked, even with failures and skips', () => {
    const s = summarizeBatch([task('d', 'done'), task('e', 'exists'), task('f', 'failed'), task('c', 'cancelled')]);
    assert.equal(s.finished, true);
    // done, exists and cancelled count as delivered; a failed task stays undelivered, so 3 of 4.
    assert.equal(s.progress, 0.75);
  });

  it('a failed task still lets the batch finish, a waiting one does not', () => {
    assert.equal(summarizeBatch([task('d', 'done'), task('f', 'failed')]).finished, true);
    assert.equal(summarizeBatch([task('w', 'waiting'), task('f', 'failed')]).finished, false);
  });

  it('separates processed tasks from delivered outputs', () => {
    const empty = summarizeBatch([]);
    assert.equal(empty.processed, 0);
    assert.equal(empty.succeeded, 0);
    const s = summarizeBatch([task('d', 'done'), task('e', 'exists'), task('f', 'failed'), task('c', 'cancelled'), task('w', 'waiting')]);
    assert.equal(s.processed, 4, 'failed and cancelled are processed, waiting is not');
    assert.equal(s.succeeded, 2, 'only done and exists produced an output');
    assert.equal(s.progress, 0.6, 'delivered fraction (including cancelled) stays separate from processing');
  });

  it('sums elapsed time from every task', () => {
    const s = summarizeBatch([task('a', 'done', { elapsedMs: 1200 }), task('b', 'failed', { elapsedMs: 300 })]);
    assert.equal(s.elapsedMs, 1500);
  });
});

describe('blockKind', () => {
  it('is null unless the task is blocked', () => {
    for (const s of ['waiting', 'running', 'done', 'exists', 'failed', 'cancelled'] as const) {
      assert.equal(blockKind(task('t', s, { reason: { code: 'low-space' } })), null, s);
    }
  });

  it('maps each pause reason to the caller-facing kind', () => {
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'low-space' } })), 'space');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'space-unknown' } })), 'unknown');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'source-changed' } })), 'changed');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'media-changed' } })), 'changed');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'project-missing' } })), 'missing');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'no-film' } })), 'missing');
    assert.equal(blockKind(task('t', 'blocked', { reason: { code: 'something-else' } })), 'other');
    assert.equal(blockKind(task('t', 'blocked')), 'other');
  });
});

describe('failuresCsv', () => {
  const batch = (tasks: BatchTask[]): Batch => ({ id: 'b-1', createdAt: 1, folder: '/out', preset: 'hd', tasks });

  it('writes a header and nothing else when no task failed, paused or cancelled', () => {
    const csv = failuresCsv(batch([task('d', 'done'), task('e', 'exists')]));
    assert.equal(csv, '\uFEFFproject,status,reason,error,output\r\n');
  });

  it('lists failed, blocked and cancelled tasks with their reason, error and output', () => {
    const csv = failuresCsv(batch([
      task('d', 'done'),
      task('f', 'failed', { error: 'boom', target: { path: '/out/a.mp4', bytes: 1, sha256: 'x' } }),
      task('b', 'blocked', { reason: { code: 'low-space', volume: 'D:' }, error: null }),
      task('c', 'cancelled'),
    ]));
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[0], 'project,status,reason,error,output');
    assert.ok(lines[1].includes('"failed"'));
    assert.ok(lines[1].includes('"boom"'));
    assert.ok(lines[1].includes('"/out/a.mp4"'));
    assert.ok(lines[2].includes('"blocked"'));
    assert.ok(lines[2].includes('"low-space D:"'));
    assert.ok(lines[3].includes('"cancelled"'));
  });

  it('escapes quotes and falls back to the pause message when there is no error', () => {
    const csv = failuresCsv(batch([
      task('a"b', 'blocked', { reason: { code: 'space-unknown', message: 'drive "gone"' } }),
    ]));
    assert.ok(csv.includes('"a""b"'));
    assert.ok(csv.includes('"drive ""gone"""'));
  });
});

describe('newBatchId', () => {
  it('makes distinct, well-formed ids', () => {
    const a = newBatchId();
    const b = newBatchId();
    assert.match(a, /^b-[0-9a-f]{16}$/);
    assert.notEqual(a, b);
  });
});
