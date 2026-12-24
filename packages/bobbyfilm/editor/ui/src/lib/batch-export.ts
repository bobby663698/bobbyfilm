/**
 * Cross-project batch exports, as the Projects library's "Export selected" makes them.
 *
 * A batch is saved whole by the film plugin before any of its exports starts (`POST /batches`: one video export per
 * picked project, one project after another through the film plugin's single export queue). The dialog then reads the
 * saved batch (`GET /batches/:id`): every task keeps its own state on the film plugin's disk, so closing the window
 * only stops the watching, and an app restarted goes on with the tasks that were still waiting.
 */

/** The preset choices a batch offers, in every language's own words supplied by the caller. */
export const BATCH_PRESETS = ['default', 'sd', 'hd'] as const;
export type BatchPreset = (typeof BATCH_PRESETS)[number];

export type BatchTaskStatus = 'waiting' | 'running' | 'done' | 'exists' | 'failed' | 'cancelled' | 'blocked';

/** Why a paused task is paused: a nearly full drive (with the room it needs), or a source that changed. */
export interface BatchBlockReason {
  code?: string;
  volume?: string;
  folder?: string;
  needBytes?: number;
  freeBytes?: number;
  shortBytes?: number;
  estimateBytes?: number;
  name?: string;
  message?: string;
}

export interface BatchTask {
  taskId: string;
  project: { id: string; name: string };
  status: BatchTaskStatus;
  reason?: BatchBlockReason | null;
  error?: string | null;
  lastError?: string | null;
  estimateBytes?: number;
  target?: { path: string; bytes: number; sha256: string } | null;
  elapsedMs?: number;
  live?: { status: string; progress: number; phase?: string | null; etaMs?: number | null } | null;
}

export interface Batch {
  id: string;
  createdAt: number;
  folder: string;
  preset: string;
  tasks: BatchTask[];
}

export interface BatchSummary {
  total: number;
  waiting: number;
  running: number;
  blocked: number;
  done: number;
  exists: number;
  failed: number;
  cancelled: number;
  /** True once nothing is waiting, running or paused. */
  finished: boolean;
  /** Tasks that have ended (including failed and cancelled) and will not move by themselves. */
  processed: number;
  /** Tasks that produced an output (done or already delivered). */
  succeeded: number;
  /** Overall fraction, 0 to 1: done, already delivered and cancelled count as finished, a running task by its progress. */
  progress: number;
  /** Time spent exporting so far, ms: the sum of finished tasks' and the running one's elapsed time. */
  elapsedMs: number;
}

/** Whether a task has ended and will not move by itself. */
export const isTerminal = (task: BatchTask): boolean =>
  task.status === 'done' || task.status === 'exists' || task.status === 'failed' || task.status === 'cancelled';

/** How far a task is, 0 to 1, from its own state and the engine's live progress. */
export function taskProgress(task: BatchTask): number {
  if (task.status === 'done' || task.status === 'exists' || task.status === 'cancelled') return 1;
  if (task.status === 'running') {
    const p = Number(task.live?.progress);
    return Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
  }
  return 0;
}

export function summarizeBatch(tasks: readonly BatchTask[]): BatchSummary {
  const count = (status: BatchTaskStatus) => tasks.filter((t) => t.status === status).length;
  const total = tasks.length;
  const waiting = count('waiting');
  const running = count('running');
  const blocked = count('blocked');
  const done = count('done');
  const exists = count('exists');
  const failed = count('failed');
  const cancelled = count('cancelled');
  const finished = total > 0 && waiting === 0 && running === 0 && blocked === 0;
  const processed = done + exists + failed + cancelled;
  const succeeded = done + exists;
  const progress = total === 0 ? 0 : tasks.reduce((sum, t) => sum + taskProgress(t), 0) / total;
  const elapsedMs = tasks.reduce((sum, t) => sum + (Number(t.elapsedMs) || 0) + (t.status === 'running' ? 0 : 0), 0);
  return { total, waiting, running, blocked, done, exists, failed, cancelled, processed, succeeded, finished, progress, elapsedMs };
}

/** The paused task's reason in the caller's words: what is missing, on which drive, and where it goes. */
export function blockKind(task: BatchTask): 'space' | 'unknown' | 'changed' | 'missing' | 'other' | null {
  if (task.status !== 'blocked') return null;
  const code = task.reason?.code;
  if (code === 'low-space') return 'space';
  if (code === 'space-unknown') return 'unknown';
  if (code === 'source-changed' || code === 'media-changed') return 'changed';
  if (code === 'project-missing' || code === 'no-film') return 'missing';
  return 'other';
}

/** A CSV of what failed or paused, one line per task: the project, its state and why. */
export function failuresCsv(batch: Batch): string {
  const quote = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['project', 'status', 'reason', 'error', 'output'].join(',')];
  for (const t of batch.tasks) {
    if (t.status !== 'failed' && t.status !== 'blocked' && t.status !== 'cancelled') continue;
    const reason = t.reason?.code ? `${t.reason.code}${t.reason.volume ? ' ' + t.reason.volume : ''}` : '';
    rows.push([quote(t.project.name), quote(t.status), quote(reason), quote(t.error ?? t.reason?.message ?? ''), quote(t.target?.path ?? '')].join(','));
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

/** A new batch id for this request: sending the same one twice returns the same saved batch. */
export function newBatchId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return 'b-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
