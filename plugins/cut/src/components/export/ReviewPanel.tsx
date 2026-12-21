/**
 * P06 审片面板：对一个已导出的成片逐帧检查画面、声音、字幕、内容，跳到每条问题的证据。
 *
 * 顶部固定检查对象、工程版本、文件指纹、检查范围；左侧按 space 筛选；中间在问题时间取一帧证据；
 * 右侧问题卡显示起止、证据、检测方式、建议和"保留这个效果 / 标记待改 / 已看 / 已听"。
 * 检测成功不自动表示看过或听过：未看、未听、未评价都显示"未完成"。重导出后旧报告只作对照。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, Loader2, RefreshCw, Volume2, X } from 'lucide-react';

import { useT } from 'bobbyfilm/editor/react';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'bobbyfilm/editor/ui';
import { filmApi, type FilmFinding, type FilmReview } from '@bobbyfilm/film/page';

const fmtTime = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
};

/** One evidence frame: a real still of the exported file at the finding's time, from Editor's local media route. */
export function EvidencePlayer({ projectId, jobId, atMs, width = 360 }: { projectId: string; jobId: string; atMs: number; width?: number }) {
  const src = `/api/plugins/film/projects/${encodeURIComponent(projectId)}/reviews/${encodeURIComponent(jobId)}/frame?ms=${Math.round(atMs)}&w=${width}`;
  return (
    <img
      data-evidence-player=""
      src={src}
      alt=""
      className="w-full rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] object-contain"
    />
  );
}

interface Props {
  projectId: string;
  jobId: string;
  file: string;
  name: string;
  onClose: () => void;
}

export function ReviewPanel({ projectId, jobId, file, name, onClose }: Props) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.review.${key}`);
  const [review, setReview] = React.useState<FilmReview | null>(null);
  const [history, setHistory] = React.useState<FilmReview[]>([]);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [space, setSpace] = React.useState<'all' | 'film' | 'sound' | 'caption' | 'content'>('all');
  const [index, setIndex] = React.useState(0);
  const [reviewer, setReviewer] = React.useState('');

  const load = React.useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await filmApi.review(projectId, { outputId: jobId });
      setReview(result.report);
      const more = await filmApi.reviews(projectId, { outputId: jobId, file });
      setHistory(more.history ?? []);
      setIndex(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId, jobId, file]);

  React.useEffect(() => { void load(); }, [load]);

  const all = review?.findings ?? [];
  const findings = all.filter((f) => space === 'all' || f.space === space);
  const current = findings[Math.min(index, Math.max(0, findings.length - 1))] ?? null;
  const mark = async (f: FilmFinding, status: string) => {
    if (!review) return;
    try {
      const updated = await filmApi.markReviewFinding(projectId, jobId, f.findingId, {
        hash: review.outputHash, status, reviewer: reviewer.trim() || undefined,
      });
      setReview(updated);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return createPortal(
    <div data-review-backdrop="" className={LARGE_DIALOG_BACKDROP}>
      <div
        role="dialog"
        aria-modal="true"
        data-review-panel=""
        aria-label={x('title')}
        className={`${LARGE_DIALOG_SURFACE} relative flex h-[min(720px,calc(100dvh-48px))] w-[min(1100px,calc(100vw-48px))] min-w-0 flex-col overflow-hidden outline-none`}
      >
        {/* header: the object, its revision, its fingerprint, the range checked */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-[var(--text)]">{x('title')}</h2>
            <p className="truncate text-[11.5px] text-[var(--text-faint)]" title={file}>
              {name} · <span data-review-hash="">{review ? review.outputHash.slice(0, 12) : '—'}</span>
              {' · '}{x('rule')} {review?.ruleVersion ?? '—'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" data-review-recheck="" onClick={() => void load()} title={x('recheck')} aria-label={x('recheck')}
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <RefreshCw size={15} />
            </button>
            <button type="button" data-review-close="" onClick={onClose} title={x('close')} aria-label={x('close')}
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <X size={16} />
            </button>
          </div>
        </header>

        {busy ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-[var(--text-muted)]">
            <Loader2 size={16} className="animate-spin" /> {x('watching')}
          </div>
        ) : error ? (
          <div className="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-[var(--danger)]">{error}</div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* left: filter by space */}
            <nav className="flex w-[140px] shrink-0 flex-col gap-1 border-r border-[var(--border)] bg-[var(--dialog-side)] p-2.5">
              {(['all', 'film', 'sound', 'caption', 'content'] as const).map((s) => (
                <button key={s} type="button" data-review-filter={s}
                  onClick={() => { setSpace(s); setIndex(0); }}
                  className={`rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition ${space === s ? 'bg-[var(--bg-hover)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                  {x(s)} <span className="text-[var(--text-faint)]">({s === 'all' ? all.length : all.filter((f) => f.space === s).length})</span>
                </button>
              ))}
              {history.length > 0 ? (
                <p className="mt-2 px-2.5 text-[11px] leading-4 text-[var(--text-faint)]" data-review-history-note="">
                  {x('historyNote').replace('{n}', String(history.length))}
                </p>
              ) : null}
            </nav>

            {/* middle: evidence at the finding's time */}
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-5">
              {current ? (
                <>
                  <EvidencePlayer projectId={projectId} jobId={jobId} atMs={current.rangeMs[0]} />
                  <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                    <button type="button" data-review-prev="" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0}
                      title={x('prev')} aria-label={x('prev')} className="rounded-md p-1 hover:bg-[var(--bg-hover)] disabled:opacity-30"><ChevronLeft size={15} /></button>
                    <span data-review-position="">{index + 1} / {findings.length}</span>
                    <button type="button" data-review-next="" onClick={() => setIndex((i) => Math.min(findings.length - 1, i + 1))} disabled={index >= findings.length - 1}
                      title={x('next')} aria-label={x('next')} className="rounded-md p-1 hover:bg-[var(--bg-hover)] disabled:opacity-30"><ChevronRight size={15} /></button>
                    <span className="ml-2">{fmtTime(current.rangeMs[0])} – {fmtTime(current.rangeMs[1])}</span>
                  </div>
                </>
              ) : (
                <p className="text-[13px] text-[var(--text-muted)]" data-review-empty="">{x('none')}</p>
              )}
            </div>

            {/* right: the finding card and human decisions */}
            <aside className="flex w-[280px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] p-4">
              {current ? (
                <div data-review-finding="" data-kind={current.kind} data-status={current.status}>
                  <div className="flex items-center gap-2">
                    {current.severity === 'risk' ? <AlertTriangle size={15} className="text-[var(--danger)]" /> : <Eye size={15} className="text-[var(--text-muted)]" />}
                    <h3 className="text-[13.5px] font-semibold text-[var(--text)]">{x(`kind.${current.kind}`)}</h3>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-5 text-[var(--text-muted)]">{current.evidence.detail}</p>
                  <p className="mt-1 text-[11px] text-[var(--text-faint)]">{x('detectedBy')} · {current.space}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button type="button" data-review-design="" onClick={() => void mark(current, 'design')}
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{x('design')}</button>
                    <button type="button" data-review-tofix="" onClick={() => void mark(current, 'to-fix')}
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{x('tofix')}</button>
                    <button type="button" data-review-watched="" onClick={() => void mark(current, 'watched')}
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]"><Eye size={11} className="mr-0.5 inline" />{x('watched')}</button>
                    <button type="button" data-review-listened="" onClick={() => void mark(current, 'listened')}
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]"><Volume2 size={11} className="mr-0.5 inline" />{x('listened')}</button>
                  </div>
                  <label className="mt-3 block text-[11px] text-[var(--text-faint)]">
                    {x('reviewer')}
                    <input data-review-reviewer="" value={reviewer} onChange={(e) => setReviewer(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-[12px] text-[var(--text)] outline-none" />
                  </label>
                </div>
              ) : null}

              {/* five columns of the report (taskbook 2.5): program check, watched, listened, evaluated, published.
                  Detection never sets a human column; unreadable/unconfirmed findings stay "未完成" for a person. */}
              <div className="mt-auto border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-faint)]" data-review-checks="">
                <div className="flex items-center justify-between py-0.5">
                  <span>{x('program')}</span>
                  <span data-check="program">{all.length}</span>
                </div>
                {(['watched', 'listened', 'evaluated', 'published'] as const).map((k) => (
                  <div key={k} className="flex items-center justify-between py-0.5">
                    <span>{x(k)}</span>
                    <span data-check={k}>{review?.checks[k] ? x('done') : x('undone')}</span>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
