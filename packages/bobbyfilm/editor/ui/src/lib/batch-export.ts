/**
 * Cross-project batch export (the Projects library's "Export selected").
 *
 * The film plugin's export engine is one queue for the whole machine, but its routes are per project. A batch is
 * simply one video export queued on each of the picked projects; the engine runs them one after another. This module
 * only builds those requests and reads the state back — the dialog does the asking (lib/api `call`) and the showing.
 *
 * It deliberately knows nothing about export settings' UI: a batch uses a plain, safe delivery (H.264, source frame
 * rate, no size target) so it works for any film without opening each project's export dialog.
 */

/** The preset choices a batch offers, in every language's own words supplied by the caller. */
export const BATCH_PRESETS = ['default', 'sd', 'hd'] as const;
export type BatchPreset = (typeof BATCH_PRESETS)[number];

/** A video export request, as the film server takes it (plugins/film/server/exports.mjs validateAsk). */
export interface BatchVideoRequest {
  kind: 'video';
  codec: 'h264';
  frame: 'native';
  fill: 'contain';
  shortEdge: number;
  fps: number;
  quality: 'standard' | 'high';
  audio: true;
  label: string;
  name?: string;
}

/** The safe, fixed fields of a batch request; only `shortEdge`, `fps`, `quality` and `label` vary. */
export function batchRequest(preset: BatchPreset, fps: number, label: string, name?: string): BatchVideoRequest {
  const shortEdge = preset === 'sd' ? 720 : 1080;
  const quality: BatchVideoRequest['quality'] = preset === 'sd' ? 'standard' : 'high';
  // The server requires fps between 1 and 120. A project that reports no usable rate exports at 30.
  const rate = Number.isFinite(fps) && fps >= 1 && fps <= 120 ? fps : 30;
  return {
    kind: 'video', codec: 'h264', frame: 'native', fill: 'contain',
    shortEdge, fps: rate, quality, audio: true, label,
    ...(name ? { name } : {}),
  };
}

/** A project's state in a batch, mirrored from the film plugin's ExportJob. */
export interface BatchJob {
  id: string;
  project: string;
  name: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  error?: string;
  outputs: string[];
}

/** What the batch dialog shows while it runs. */
export interface BatchSummary {
  total: number;
  waiting: number;
  running: number;
  done: number;
  failed: number;
  cancelled: number;
  /** Overall fraction, 0 to 1: done and cancelled count as finished, a running job by its own progress. */
  progress: number;
  /** True once nothing is waiting or running. */
  finished: boolean;
}

export function summarize(jobs: readonly BatchJob[]): BatchSummary {
  const count = (status: BatchJob['status']) => jobs.filter((j) => j.status === status).length;
  const total = jobs.length;
  const waiting = count('waiting');
  const running = count('running');
  const done = count('done');
  const failed = count('failed');
  const cancelled = count('cancelled');
  const finished = total > 0 && waiting === 0 && running === 0;
  const progress = total === 0 ? 0
    : finished ? 1
      : Math.min(1, jobs.reduce((sum, j) => sum + (j.status === 'done' ? 1
        : j.status === 'running' && Number.isFinite(j.progress) ? Math.max(0, Math.min(1, j.progress)) : 0), 0) / total);
  return { total, waiting, running, done, failed, cancelled, progress, finished };
}

/** Merge live job updates into the batch list without losing jobs the server has not reported again yet. */
export function mergeJobs(prev: readonly BatchJob[], incoming: readonly BatchJob[]): BatchJob[] {
  const known = new Map(prev.map((j) => [j.id, j]));
  const next = incoming.map((j) => known.has(j.id) ? { ...known.get(j.id)!, ...j } : j);
  const ids = new Set(next.map((j) => j.id));
  return [...next, ...prev.filter((j) => !ids.has(j.id))];
}
