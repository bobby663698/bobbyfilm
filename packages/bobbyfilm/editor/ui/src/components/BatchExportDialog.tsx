/**
 * Export several projects at once (the Projects library's "Export selected").
 *
 * One H.264 delivery is saved for each picked project as one batch (`POST /batches`); the film plugin runs them one
 * after another through its single export queue, from its own saved list: closing this window stops only the watching.
 * The dialog reads the batch back (`GET /batches/:id`) and shows every task's state, paused reasons, the failed list
 * to retry, and another destination folder for a full drive.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, Download, Film, FolderOpen, Loader2, PauseCircle, SkipForward, X } from 'lucide-react';

import { BatchRefinePanel } from './BatchRefinePanel';
import { pluginApi } from '@/lib/plugin-api';
import { useT } from '@/i18n';
import { CHILD_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from './dialog-chrome';
import {
  BATCH_PRESETS, blockKind, failuresCsv, newBatchId, summarizeBatch, taskProgress,
  type Batch, type BatchPreset, type BatchSummary, type BatchTask,
} from '@/lib/batch-export';

export interface BatchTarget {
  id: string;
  name: string;
}

const PRESET_LABEL: Record<BatchPreset, string> = {
  sd: 'batchExport.presetSd',
  hd: 'batchExport.presetHd',
  default: 'batchExport.presetDefault',
};

/** The film plugin's batches, called by route through its own public name (`pluginApi`), never by a hard-wired path. */
const film = pluginApi('film');

async function readBatch(id: string, signal: AbortSignal): Promise<Batch> {
  const r = await film.request<{ batch: Batch }>(`batches/${encodeURIComponent(id)}`, { signal, cache: 'no-store' });
  return r.batch;
}

/** Bytes as a short size a person reads ("1.4 GB"). */
function sizeText(bytes: number | undefined): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function timeText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`;
}

export function BatchExportDialog({ open, targets, onClose, resumeBatchId = null }: {
  open: boolean;
  targets: readonly BatchTarget[];
  onClose: () => void;
  /** a saved batch to show again (the queue button in the projects page): its progress, paused tasks and failures */
  resumeBatchId?: string | null;
}) {
  const t = useT();
  const [refinePending, setRefinePending] = React.useState(false);
  const [refineBusy, setRefineBusy] = React.useState(false);
  const [preset, setPreset] = React.useState<BatchPreset>('hd');
  const [batch, setBatch] = React.useState<Batch | null>(null);
  const [phase, setPhase] = React.useState<'pick' | 'running' | 'error'>('pick');
  const [error, setError] = React.useState('');
  const [folder, setFolder] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const dialog = React.useRef<HTMLDivElement>(null);
  const life = React.useRef<AbortController | null>(null);
  const starting = React.useRef(false);
  const batchId = React.useRef('');
  const incoming = React.useRef(targets);
  incoming.current = targets;
  /* the selection is frozen when the window opens: the parent cannot change what this batch will export */
  const [frozen, setFrozen] = React.useState<readonly BatchTarget[]>([]);

  React.useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    setFrozen(incoming.current.map((x) => ({ id: x.id, name: x.name })));
    setRefineBusy(false);
    setPreset('hd');
    setBatch(null);
    setPhase('pick');
    setError('');
    setBusy('');
    starting.current = false;
    batchId.current = '';
    const raf = requestAnimationFrame(() => dialog.current?.focus({ preventScroll: true }));
    const controller = new AbortController();
    life.current?.abort();
    life.current = controller;
    if (resumeBatchId) {
      setPhase('running');
      void (async () => {
        try {
          const r = await film.request<{ batch: Batch }>(`batches/${encodeURIComponent(resumeBatchId)}`, { signal: controller.signal, cache: 'no-store' });
          if (controller.signal.aborted) return;
          setBatch(r.batch);
          setFolder(r.batch.folder);
          watch(r.batch.id, controller);
        } catch (e) {
          if (!controller.signal.aborted) {
            setError(e instanceof Error ? e.message : String(e));
            setPhase('error');
          }
        }
      })();
    }
    return () => {
      cancelAnimationFrame(raf);
      controller.abort();
      if (life.current === controller) life.current = null;
      starting.current = false;
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [open, resumeBatchId]);

  const watch = (id: string, controller: AbortController) => {
    const tick = async () => {
      if (controller.signal.aborted) return;
      try {
        const next = await readBatch(id, controller.signal);
        setBatch(next);
        setFolder((current) => current || next.folder);
        const s = summarizeBatch(next.tasks);
        if (s.finished) { setPhase('running'); return; }
      } catch {
        // a transient read failure keeps what is shown; the next tick tries again
      }
      if (!controller.signal.aborted) window.setTimeout(() => void tick(), 1000);
    };
    window.setTimeout(() => void tick(), 300);
  };

  const start = async () => {
    if (refineBusy || refinePending || phase !== 'pick' || !frozen.length || starting.current) return;
    starting.current = true;
    setError('');
    life.current?.abort();
    const controller = new AbortController();
    life.current = controller;
    /* one ID for this dialog's whole lifetime: even a repeated POST reuses the same saved batch */
    if (!batchId.current) batchId.current = newBatchId();
    try {
      const r = await film.request<{ batch: Batch }>('batches', {
        method: 'POST', signal: controller.signal,
        json: { batchId: batchId.current, preset, label: t(PRESET_LABEL[preset]), targets: frozen.map((x) => ({ id: x.id, name: x.name })) },
      });
      setBatch(r.batch);
      setFolder(r.batch.folder);
      setPhase('running');
      watch(r.batch.id, controller);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    } finally {
      starting.current = false;
    }
  };

  /** Run a change on the saved batch and show what it answers. */
  const act = async (label: string, path: string, init: RequestInit & { json?: unknown }, after?: (b: Batch) => void) => {
    if (!batch || busy) return;
    const controller = new AbortController();
    life.current?.abort();
    life.current = controller;
    setBusy(label);
    setError('');
    try {
      /* the batch itself when `path` is empty (PATCH /batches/:id: another folder); a trailing slash is another route */
      const url = `batches/${encodeURIComponent(batch.id)}${path ? `/${path}` : ''}`;
      const r = await film.request<{ batch: Batch }>(url, { ...init, signal: controller.signal });
      setBatch(r.batch);
      after?.(r.batch);
      const s = summarizeBatch(r.batch.tasks);
      if (!s.finished) watch(r.batch.id, controller);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : String(e));
        /* an action's failure must not silently end progress monitoring of the batch still running */
        if (batch && !summarizeBatch(batch.tasks).finished) watch(batch.id, controller);
      }
    } finally { setBusy(''); }
  };

  if (!open || typeof document === 'undefined') return null;
  const tasks = batch?.tasks ?? [];
  const summary: BatchSummary = summarizeBatch(tasks);
  const x = (key: string) => t(`batchExport.${key}`);
  const anySpace = tasks.some((task) => { const k = blockKind(task); return k === 'space' || k === 'unknown'; });
  const anyChanged = tasks.some((task) => blockKind(task) === 'changed');
  const anyOtherBlocked = tasks.some((task) => { const k = blockKind(task); return k !== null && k !== 'changed' && k !== 'space' && k !== 'unknown'; });
  const progressPct = summary.total ? Math.round((summary.processed / summary.total) * 100) : 0;
  const statusText = (task: BatchTask): string => {
    switch (task.status) {
      case 'waiting': return x('queued');
      case 'running': return `${x('running')} ${Math.round(taskProgress(task) * 100)}%`;
      case 'done': return x('done');
      case 'exists': return x('exists');
      case 'failed': return x('failed');
      case 'cancelled': return x('cancelled');
      default: return x('blocked');
    }
  };
  const blockText = (task: BatchTask): string => {
    const kind = blockKind(task);
    const r = task.reason ?? {};
    switch (kind) {
      case 'space': return x('lowSpace').replace('{volume}', r.volume ?? '?').replace('{short}', sizeText(r.shortBytes))
        + ' · ' + x('lowSpaceDetail').replace('{need}', sizeText(r.needBytes)).replace('{free}', sizeText(r.freeBytes));
      case 'unknown': return x('spaceUnknown').replace('{volume}', r.volume ?? '?');
      case 'changed': return r.code === 'media-changed' ? x('mediaChanged') : x('sourceChanged');
      case 'missing': return r.code === 'no-film' ? x('noFilm') : x('missingProject');
      default: return r.message ? x('otherBlocked').replace('{reason}', r.message) : x('unknownReason');
    }
  };
  const downloadFailures = () => {
    if (!batch) return;
    const blob = new Blob([failuresCsv(batch)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bobbyfilm-export-failures-${batch.id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onDialogKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      if (!refineBusy) onClose();
      return;
    }
    if (e.key === 'Tab') {
      const root = dialog.current;
      if (!root) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || document.activeElement === root)) {
        e.preventDefault(); first.focus();
      }
    }
  };

  return createPortal(
    <div className={CHILD_DIALOG_BACKDROP}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={x('title')}
        tabIndex={-1}
        className={LARGE_DIALOG_SURFACE}
        style={{ display: 'flex', flexDirection: 'column', width: 'min(560px, calc(100vw - 32px))', maxHeight: 'min(720px, calc(100vh - 48px))', overflow: 'hidden', outline: 'none' }}
        onKeyDown={onDialogKey}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Film size={17} className="shrink-0 text-[var(--accent)]" />
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--text)]">{x('title')}</h2>
          <button type="button" aria-label={t('confirm.cancel')} disabled={refineBusy} onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={16} /></button>
        </header>

        <div className="min-h-0 flex-auto max-h-[480px] overflow-y-auto px-4 py-3">
          {phase === 'pick' ? (
            <>
              <p className="mb-3 text-[12.5px] leading-snug text-[var(--text-muted)]">
                {x('intro').replace('{n}', String(frozen.length))}
              </p>
              <BatchRefinePanel targets={frozen} onBusy={setRefineBusy} onPending={setRefinePending} />
              <div className="text-[12px] font-medium text-[var(--text-muted)]">{x('presetLabel')}</div>
              <div className="mt-1.5 flex gap-1.5">
                {BATCH_PRESETS.map((id) => (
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
                  <span className="text-[var(--text-muted)]">{x('processed')} <span className="text-[var(--text)]">{summary.processed} / {summary.total}</span></span>
                  <span className="text-[var(--text-muted)]">{x('succeeded')} <span className="text-[var(--text)]">{summary.succeeded}</span></span>
                </div>
                <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-[var(--bg-field)]">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${progressPct}%` }} />
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                  {summary.done ? <span>{x('done')} {summary.done}</span> : null}
                  {summary.exists ? <span>{x('exists')} {summary.exists}</span> : null}
                  {summary.running ? <span>{x('running')} {summary.running}</span> : null}
                  {summary.waiting ? <span>{x('queued')} {summary.waiting}</span> : null}
                  {summary.blocked ? <span className="text-[var(--err)]">{x('blocked')} {summary.blocked}</span> : null}
                  {summary.failed ? <span className="text-[var(--err)]">{x('failed')} {summary.failed}</span> : null}
                  {summary.cancelled ? <span>{x('cancelled')} {summary.cancelled}</span> : null}
                  {summary.elapsedMs ? <span>{x('elapsed')} {timeText(summary.elapsedMs)}</span> : null}
                </div>
                {batch ? <div className="mt-1 break-all text-[11px] text-[var(--text-faint)]">{x('folderLabel')}: {batch.folder}</div> : null}
              </div>

              {anySpace ? (
                <div className="mb-2 rounded-[7px] border border-[var(--border)] bg-[var(--bg-field)] p-2.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                    <FolderOpen size={13} className="shrink-0 text-[var(--accent)]" />
                    {x('changeFolderHint')}
                  </div>
                  <div className="flex gap-1.5">
                    <input value={folder} onChange={(e) => setFolder(e.target.value)} aria-label={x('folderLabel')}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input,var(--bg-field))] px-2 text-[12px] text-[var(--text)] outline-none" />
                    <button type="button" disabled={!folder.trim() || !!busy}
                      onClick={() => void act('folder', '', { method: 'PATCH', json: { folder: folder.trim() } })}
                      className="h-8 shrink-0 rounded-lg bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-ink)] disabled:opacity-50">
                      {x('folderApply')}
                    </button>
                  </div>
                  <div className="mt-1.5">
                    <button type="button" disabled={!batch || !!busy}
                      onClick={() => void act('retry', 'retry-blocked', { method: 'POST', json: {} })}
                      className="h-7 rounded-md border border-[var(--border)] px-2.5 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                      {x('retryBlocked')}
                    </button>
                  </div>
                </div>
              ) : null}

              <ul className="flex flex-col gap-1">
                {tasks.map((task) => {
                  const kind = blockKind(task);
                  const running = task.status === 'running';
                  const cancellable = task.status === 'waiting' || task.status === 'running' || kind !== null;
                  return (
                    <li key={task.taskId} className="rounded-[7px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px]">
                      <div className="flex items-center gap-2">
                        {task.status === 'done' || task.status === 'exists' ? <Check size={14} className="shrink-0 text-[var(--ok)]" />
                          : task.status === 'failed' ? <CircleAlert size={14} className="shrink-0 text-[var(--err)]" />
                            : task.status === 'blocked' ? <PauseCircle size={14} className="shrink-0 text-[var(--err)]" />
                              : task.status === 'cancelled' ? <SkipForward size={14} className="shrink-0 text-[var(--text-faint)]" />
                                : task.status === 'running' ? <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />
                                  : <Loader2 size={14} className="shrink-0 text-[var(--text-faint)]" />}
                        <span className="min-w-0 flex-1 truncate text-[var(--text)]" title={task.project.name}>{task.project.name}</span>
                        <span className="shrink-0 tabular-nums text-[11.5px] text-[var(--text-faint)]">{statusText(task)}</span>
                        {kind === 'changed' ? (
                          <button type="button" disabled={!!busy}
                            onClick={() => void act('rebase', `tasks/${encodeURIComponent(task.taskId)}/rebase`, { method: 'POST', json: {} })}
                            className="h-6 shrink-0 rounded-md border border-[var(--border)] px-2 text-[11px] text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                            {x('rebase')}
                          </button>
                        ) : null}
                        {cancellable ? (
                          <button type="button" disabled={!!busy}
                            aria-label={x('cancelTask')} title={x('cancelTask')}
                            onClick={() => void act('cancel', `tasks/${encodeURIComponent(task.taskId)}/cancel`, { method: 'POST', json: {} })}
                            className="rounded p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50">
                            <X size={13} />
                          </button>
                        ) : null}
                      </div>
                      {task.status === 'blocked' ? <p className="mt-1 text-[11.5px] leading-snug text-[var(--err)]">{blockText(task)}</p> : null}
                      {task.status === 'failed' && task.error ? <p className="mt-1 break-words text-[11.5px] leading-snug text-[var(--err)]">{task.error}</p> : null}
                      {task.status !== 'failed' && task.lastError && (running || task.status === 'waiting') ? (
                        <p className="mt-1 break-words text-[11px] leading-snug text-[var(--text-faint)]">{x('lastError')}: {task.lastError}</p>
                      ) : null}
                      {running && task.live?.etaMs != null && task.live.etaMs > 0 ? (
                        <p className="mt-1 text-[11px] text-[var(--text-faint)]">≈ {timeText(task.live.etaMs)}</p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {error ? <p role="alert" className="mt-2 break-words text-[12px] text-[var(--err)]">{error}</p> : null}
            </>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
          {phase === 'pick' ? (
            <>
              <button type="button" disabled={refineBusy} onClick={onClose}
                className="h-8 rounded-lg px-3 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">{t('confirm.cancel')}</button>
              <button type="button" onClick={() => void start()} disabled={refineBusy || refinePending || !frozen.length}
                className="h-8 rounded-lg bg-[var(--accent)] px-4 text-[12.5px] font-medium text-[var(--accent-ink)] transition enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
                {x('start').replace('{n}', String(frozen.length))}
              </button>
            </>
          ) : (
            <>
              {phase === 'error' && error ? (
                <button type="button" onClick={() => { setPhase('pick'); setError(''); }}
                  className="h-8 rounded-lg px-3 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">{t('confirm.cancel')}</button>
              ) : null}
              <span className="mr-auto text-[11.5px] text-[var(--text-faint)]">{summary.finished ? '' : x('backgroundHint')}</span>
              {summary.failed ? (
                <button type="button" disabled={!batch || !!busy}
                  onClick={() => void act('retry', 'retry', { method: 'POST', json: {} })}
                  className="h-8 rounded-lg border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                  {x('retryFailed')}
                </button>
              ) : null}
              {anySpace || anyChanged || anyOtherBlocked ? (
                <button type="button" disabled={!batch || !!busy}
                  onClick={() => void act('retryBlocked', 'retry-blocked', { method: 'POST', json: {} })}
                  className="h-8 rounded-lg border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                  {x('recheck')}
                </button>
              ) : null}
              {summary.failed || summary.cancelled ? (
                <button type="button" onClick={downloadFailures}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  <Download size={13} /> {x('downloadFailures')}
                </button>
              ) : null}
              <button type="button" disabled={refineBusy} onClick={onClose}
                className="h-8 rounded-lg px-3 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">
                {x('close')}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
