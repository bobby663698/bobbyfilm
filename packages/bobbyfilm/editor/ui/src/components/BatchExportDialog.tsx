/**
 * Export several projects at once (the Projects library's "Export selected").
 *
 * One H.264 delivery is queued on each picked project; the film plugin's single machine-wide queue runs them in turn.
 * The dialog starts them, then polls each project's queue until every job has ended, showing one line per film.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, Film, Loader2, X } from 'lucide-react';

import { call } from '@/api';
import { useT } from '@/i18n';
import { LARGE_DIALOG, LARGE_DIALOG_SURFACE } from './dialog-chrome';
import {
  batchRequest, mergeJobs, summarize,
  type BatchJob, type BatchPreset, type BatchSummary,
} from '@/lib/batch-export';

export interface BatchTarget {
  id: string;
  name: string;
  /** The project's frame rate, when known. */
  fps?: number;
}

const PRESET_LABEL: Record<BatchPreset, string> = {
  sd: 'batchExport.presetSd',
  hd: 'batchExport.presetHd',
  default: 'batchExport.presetDefault',
};

/** Read the queue of one project, as the film plugin keeps it. */
async function readQueue(projectId: string, signal: AbortSignal): Promise<BatchJob[]> {
  const r = await call<{ exports?: BatchJob[] }>(
    `plugins/film/projects/${encodeURIComponent(projectId)}/exports?view=queue`, { signal, cache: 'no-store' },
  );
  return r.exports ?? [];
}

export function BatchExportDialog({ open, targets, onClose }: {
  open: boolean;
  targets: readonly BatchTarget[];
  onClose: () => void;
}) {
  const t = useT();
  const [preset, setPreset] = React.useState<BatchPreset>('hd');
  const [jobs, setJobs] = React.useState<BatchJob[]>([]);
  const [phase, setPhase] = React.useState<'pick' | 'running' | 'done' | 'error'>('pick');
  const [error, setError] = React.useState('');
  const dialog = React.useRef<HTMLDivElement>(null);
  const life = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setPreset('hd');
    setJobs([]);
    setPhase('pick');
    setError('');
    const raf = requestAnimationFrame(() => dialog.current?.focus({ preventScroll: true }));
    return () => { cancelAnimationFrame(raf); life.current?.abort(); life.current = null; };
  }, [open]);

  const start = async () => {
    if (phase !== 'pick' || !targets.length) return;
    setPhase('running');
    setError('');
    life.current?.abort();
    const controller = new AbortController();
    life.current = controller;
    try {
      const queued: BatchJob[] = [];
      for (const target of targets) {
        if (controller.signal.aborted) return;
        const request = batchRequest(preset, target.fps ?? 30, t(PRESET_LABEL[preset]), target.name);
        const r = await call<{ exports?: BatchJob[] }>(
          `plugins/film/projects/${encodeURIComponent(target.id)}/exports`,
          { method: 'POST', json: { jobs: [request] }, signal: controller.signal },
        );
        queued.push(...(r.exports ?? []));
      }
      setJobs(queued);
      // Poll every project's queue until all jobs have ended.
      const watch = async () => {
        if (controller.signal.aborted) return;
        try {
          const lists = await Promise.all(targets.map((x) => readQueue(x.id, controller.signal)));
          const wanted = new Set(queued.map((j) => j.id));
          const live = lists.flat().filter((j) => wanted.has(j.id));
          setJobs((prev) => mergeJobs(prev, live));
          if (summarize(mergeJobs(queued, live)).finished) { setPhase('done'); return; }
        } catch {
          // A transient read failure keeps the last state; the next tick tries again.
        }
        if (!controller.signal.aborted) window.setTimeout(() => void watch(), 1000);
      };
      window.setTimeout(() => void watch(), 1000);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const summary: BatchSummary = summarize(jobs);
  const x = (key: string) => t(`batchExport.${key}`);

  return createPortal(
    <div className={LARGE_DIALOG} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={x('title')}
        tabIndex={-1}
        className={LARGE_DIALOG_SURFACE}
        style={{ width: 'min(520px, calc(100vw - 32px))', maxHeight: 'min(680px, calc(100vh - 48px))', overflow: 'hidden', outline: 'none' }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}
      >
        <header className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Film size={17} className="shrink-0 text-[var(--accent)]" />
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--text)]">{x('title')}</h2>
          <button type="button" aria-label={t('confirm.cancel')} onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={16} /></button>
        </header>

        <div className="max-h-[420px] overflow-y-auto px-4 py-3">
          {phase === 'pick' ? (
            <>
              <p className="mb-3 text-[12.5px] leading-snug text-[var(--text-muted)]">
                {x('intro').replace('{n}', String(targets.length))}
              </p>
              <div className="mb-3 flex flex-col gap-1">
                {targets.map((target) => (
                  <div key={target.id} className="flex items-center gap-2 rounded-[7px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)]">
                    <Film size={14} className="shrink-0 text-[var(--text-faint)]" />
                    <span className="min-w-0 flex-1 truncate">{target.name}</span>
                  </div>
                ))}
              </div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">{x('presetLabel')}</div>
              <div className="mt-1.5 flex gap-1.5">
                {(['sd', 'hd', 'default'] as const).map((id) => (
                  <button key={id} type="button" onClick={() => setPreset(id)}
                    className={`h-8 flex-1 rounded-lg border px-2 text-[12.5px] transition ${preset === id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}>
                    {t(PRESET_LABEL[id])}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="mb-3">
                <div className="flex items-baseline justify-between text-[12px] tabular-nums">
                  <span className="text-[var(--text-muted)]">{x('phase')}</span>
                  <span className="text-[var(--text)]">{summary.done + summary.failed + summary.cancelled} / {summary.total}</span>
                </div>
                <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-[var(--bg-field)]">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${Math.round(summary.progress * 100)}%` }} />
                </div>
              </div>
              <ul className="flex flex-col gap-1">
                {jobs.map((job) => (
                  <li key={job.id} className="flex items-center gap-2 rounded-[7px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px]">
                    {job.status === 'done' ? <Check size={14} className="shrink-0 text-[var(--ok)]" />
                      : job.status === 'failed' ? <CircleAlert size={14} className="shrink-0 text-[var(--err)]" />
                        : <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />}
                    <span className="min-w-0 flex-1 truncate text-[var(--text)]" title={job.name}>{job.name}</span>
                    <span className="shrink-0 tabular-nums text-[11.5px] text-[var(--text-faint)]">
                      {job.status === 'running' ? `${Math.round(job.progress * 100)}%`
                        : job.status === 'waiting' ? x('queued')
                          : job.status === 'done' ? x('done')
                            : job.status === 'failed' ? x('failed') : x('cancelled')}
                    </span>
                  </li>
                ))}
              </ul>
              {error ? <p role="alert" className="mt-2 break-words text-[12px] text-[var(--err)]">{error}</p> : null}
            </>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
          {phase === 'pick' ? (
            <>
              <button type="button" onClick={onClose}
                className="h-8 rounded-lg px-3 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">{t('confirm.cancel')}</button>
              <button type="button" onClick={() => void start()} disabled={!targets.length}
                className="h-8 rounded-lg bg-[var(--accent)] px-4 text-[12.5px] font-medium text-[var(--accent-ink)] transition enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
                {x('start').replace('{n}', String(targets.length))}
              </button>
            </>
          ) : (
            <button type="button" onClick={onClose} disabled={phase === 'running'}
              className="h-8 rounded-lg px-3 text-[12.5px] text-[var(--text-muted)] transition enabled:hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-50">
              {phase === 'running' ? x('runningHint') : x('close')}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
