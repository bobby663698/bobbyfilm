/**
 * 批量审片中心：一个人能看懂的跨版本审片表。
 *
 * 单点审片（ReviewPanel）一次只看一个导出成片；这里把某工程所有导出版本、各自的审片报告拼成一张表：
 * 版本 / 最早问题时间 / 待改 / 已确认 / 是否入队 / 失败原因。点一行进入已有 ReviewPanel 做连续看听、
 * 回时间线、逐条标记——本组件只做汇总与导航，不重复实现判定，也不写工程。
 *
 * 数据：filmApi.reviews(projectId) 的 reports（全部输出）+ listExports(projectId) 的导出任务状态。
 * 聚合逻辑在 lib/review-center.ts，纯函数、有反例测试。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ClipboardList, Clock3, Loader2, RefreshCw, X } from 'lucide-react';

import { useLanguage, useProject, useT } from 'bobbyfilm/editor/react';
import { reviewText, clock, type LocateReview } from './source-review';
import { BatchRefinePanel, LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'bobbyfilm/editor/ui';
import { filmApi, listExports, type FilmReview } from '@bobbyfilm/film/page';
import { aggregateReviews, summarize, type ReviewRow } from '../../lib/review-center';
import { ReviewPanel } from './ReviewPanel';
import { ScreeningWindow } from './ScreeningWindow';

const SourceReview=React.lazy(()=>import('./SourceReview'));
type NoteRequest={ projectId:string; atMs:number; text:string; };
type Job = { id: string; name: string; file: string; project?: string };
type Filter = 'all' | 'tofix' | 'unconfirmed' | 'failed' | 'history';

const fmt = (ms: number | null) => {
  if (ms == null) return '—';
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
};

export function ReviewCenter({ projectId, onClose, onLocate }: { projectId: string; onClose: () => void; onLocate?: LocateReview }) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.reviewCenter.${key}`);
  const [rows, setRows] = React.useState<ReviewRow[]>([]);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [open, setOpen] = React.useState<Job | null>(null);
  const [screeningOpen, setScreeningOpen] = React.useState(false);

  const [sourceMode,setSourceMode] = React.useState(false);
  const [note,setNote] = React.useState<NoteRequest|null>(null);
  const [changing,setChanging] = React.useState(false);
  const [pending,setPending] = React.useState(false);
  const w=reviewText[useLanguage()];
  const frame=useProject(projectId);
  const targets=React.useMemo(()=>[{id:projectId,name:frame?.name || projectId}], [projectId,frame?.name]);
  React.useEffect(()=>{
    if(!screeningOpen) return;
    const handoff=(event:Event)=>{
      const d=(event as CustomEvent<NoteRequest>).detail;
      if(!d || d.projectId!==projectId || typeof d.text!=='string' || !d.text.trim()
          || !Number.isSafeInteger(d.atMs) || d.atMs<0) return;
      setNote(d); setSourceMode(false); setScreeningOpen(false);
    };
    window.addEventListener('bobbyfilm:refine-note',handoff);
    return ()=>window.removeEventListener('bobbyfilm:refine-note',handoff);
  },[projectId,screeningOpen]);

  const load = React.useCallback(async () => {
    setBusy(true); setError('');
    try {
      const [reviews, exports] = await Promise.all([
        filmApi.reviews(projectId),
        listExports(projectId, true),
      ]);
      const reports = (reviews.reports ?? {}) as Record<string, FilmReview[]>;
      setRows(aggregateReviews(reports, exports.exports));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId]);

  React.useEffect(() => { void load(); }, [load]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || open || screeningOpen) return;
      e.stopPropagation();
      if (changing) return;
      if (note) { setNote(null); setScreeningOpen(true); }
      else if (sourceMode) setSourceMode(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, screeningOpen, changing, note, sourceMode, onClose]);

  const summary = React.useMemo(() => summarize(rows), [rows]);
  const shown = React.useMemo(() => rows.filter((r) => {
    switch (filter) {
      case 'tofix': return r.toFix > 0 && !r.isHistory;
      case 'unconfirmed': return r.problems > 0 && r.confirmed === 0 && !r.isHistory;
      case 'failed': return Boolean(r.failure) && !r.isHistory;
      case 'history': return r.isHistory;
      default: return true;
    }
  }), [rows, filter]);

  const openReview = (r: ReviewRow) => {
    if (!r.file) return;
    setOpen({ id: r.outputId, name: r.name, file: r.file, project: projectId });
  };

  const tabs: Array<{ key: Filter; label: string; n: number }> = [
    { key: 'all', label: x('all'), n: rows.length },
    { key: 'tofix', label: x('tofix'), n: rows.filter((r) => r.toFix > 0 && !r.isHistory).length },
    { key: 'unconfirmed', label: x('unconfirmed'), n: rows.filter((r) => r.problems > 0 && r.confirmed === 0 && !r.isHistory).length },
    { key: 'failed', label: x('failed'), n: rows.filter((r) => Boolean(r.failure) && !r.isHistory).length },
    { key: 'history', label: x('history'), n: summary.history },
  ];

  return createPortal(
    <>
      <div data-review-center-backdrop="" className={LARGE_DIALOG_BACKDROP}>
        <div role="dialog" aria-modal="true" data-review-center="" aria-label={x('title')}
          className={`${LARGE_DIALOG_SURFACE} relative flex h-[min(720px,calc(100dvh-48px))] w-[min(1040px,calc(100vw-48px))] min-w-0 flex-col overflow-hidden outline-none`}>
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
            <div className="min-w-0">
              <h2 className="truncate text-[14px] font-semibold text-[var(--text)]" title={x('intro')}>{note ? w[17] : sourceMode ? w[0] : x('title')}</h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {note ? <button type="button" data-note-back="" disabled={changing} onClick={()=>{setNote(null);setScreeningOpen(true);}}
                className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px]">{w[18]}</button> : <>
              <button data-review-source-mode="" type="button" aria-pressed={sourceMode} onClick={()=>setSourceMode(!sourceMode)}
                className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px] hover:bg-[var(--bg-hover)]">{sourceMode?w[1]:w[0]}</button>
              <button type="button" data-review-center-screening=""  onClick={() => {setSourceMode(false); setScreeningOpen(true);}} title={t('plugin.cut.screening.title')} aria-label={t('plugin.cut.screening.title')}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <ClipboardList size={13} /> {t('plugin.cut.screening.title')}
              </button>
              {!sourceMode && <button type="button" data-review-center-reload="" onClick={() => void load()} title={x('reload')} aria-label={x('reload')}
                className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><RefreshCw size={15} /></button>}</>}
              <button type="button" data-review-center-close="" disabled={changing} onClick={onClose} title={x('close')} aria-label={x('close')}
                className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={16} /></button>
            </div>
          </header>

          {note ? <section className="min-h-0 flex-1 overflow-y-auto p-4" data-review-refine="">
            <div className="mb-3 flex items-center gap-3 text-[12px]"><b>{targets[0].name}</b><span>{clock(note.atMs/1000)}</span>
              {pending && <span className="text-[var(--warn)]">{w[24]}</span>}</div>
            <BatchRefinePanel key={JSON.stringify(note)} targets={targets} initialAtMs={note.atMs} initialCommand={note.text} onBusy={setChanging} onPending={setPending}/>
          </section> : sourceMode ? <React.Suspense fallback={<Loader2 className="m-auto animate-spin" size={20}/>}>
            <SourceReview projectId={projectId} onLocate={onLocate}/>
          </React.Suspense> : <>
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border)] px-4 py-2 text-[11.5px] text-[var(--text-muted)]" data-review-center-summary="">
            <span>{x('versions')} <b className="tabular-nums text-[var(--text)]">{summary.versions}</b></span>
            <span>{x('tofix')} <b className="tabular-nums text-[var(--text)]">{summary.toFix}</b></span>
            <span>{x('confirmed')} <b className="tabular-nums text-[var(--text)]">{summary.confirmed}</b></span>
            <span>{x('queued')} <b className="tabular-nums text-[var(--text)]">{summary.queued}</b></span>
            <span>{x('failed')} <b className="tabular-nums text-[var(--text)]">{summary.failed}</b></span>
          </div>

          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] px-4 py-2" data-review-center-tabs="">
            {tabs.map((tab) => (
              <button key={tab.key} type="button" data-review-center-tab={tab.key} onClick={() => setFilter(tab.key)} aria-pressed={filter === tab.key}
                className={`shrink-0 rounded-md px-2.5 py-1 text-[12px] transition ${filter === tab.key ? 'bg-[var(--bg-hover)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {tab.label} <span className="text-[var(--text-faint)]">({tab.n})</span>
              </button>
            ))}
          </nav>

          {busy ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-[var(--text-muted)]"><Loader2 size={16} className="animate-spin" /> {x('loading')}</div>
          ) : error ? (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-[var(--danger)]">{error}</div>
          ) : shown.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-[var(--text-muted)]">
              <ClipboardList size={22} className="text-[var(--text-faint)]" />
              <p>{x(filter === 'all' ? 'empty' : 'noMatch')}</p>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full border-collapse text-[12.5px]" data-review-center-table="">
                <thead className="sticky top-0 z-10 bg-[var(--bg-raised)] text-left text-[11px] text-[var(--text-faint)]">
                  <tr>
                    <th className="border-b border-[var(--border)] px-4 py-2 font-normal">{x('col.version')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.time')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.problems')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.tofix')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.confirmed')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.status')}</th>
                    <th className="border-b border-[var(--border)] px-3 py-2 font-normal">{x('col.open')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={`${r.outputId}-${r.hash}-${i}`} data-review-row="" data-history={r.isHistory ? 'true' : 'false'}
                      className={`border-b border-[var(--border)] ${r.isHistory ? 'opacity-60' : 'hover:bg-[var(--bg-hover)]'}`}>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="max-w-[220px] truncate font-medium text-[var(--text)]" title={r.name}>{r.name}</span>
                          {r.isHistory ? <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-faint)]">{x('historyBadge')}</span> : null}
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-[var(--text-faint)]">{r.hash} · r{r.ruleVersion}</div>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]"><span className="inline-flex items-center gap-1"><Clock3 size={12} />{fmt(r.firstProblemMs)}</span></td>
                      <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">{r.problems}</td>
                      <td className="px-3 py-2 tabular-nums">{r.toFix > 0 ? <span className="inline-flex items-center gap-1 text-[var(--danger)]"><AlertTriangle size={12} />{r.toFix}</span> : <span className="text-[var(--text-faint)]">0</span>}</td>
                      <td className="px-3 py-2 tabular-nums">{r.confirmed > 0 ? <span className="inline-flex items-center gap-1 text-[var(--ok)]"><Check size={12} />{r.confirmed}</span> : <span className="text-[var(--text-faint)]">0</span>}</td>
                      <td className="px-3 py-2">
                        {r.failure ? <span className="text-[var(--danger)]" title={r.failure}>{x('failed')}</span>
                          : r.queued ? <span className="text-[var(--warn)]">{x('queued')}</span>
                          : <span className="text-[var(--text-faint)]">{r.isHistory ? x('historyBadge') : x('done')}</span>}
                      </td>
                      <td className="px-3 py-2">
                        <button type="button" data-review-center-open="" disabled={!r.file}
                          onClick={() => openReview(r)} title={r.file ? x('open') : x('noFile')}
                          className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] transition enabled:hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                          {x('open')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </>}
        </div>
      </div>
      {open ? <ReviewPanel projectId={open.project ?? projectId} jobId={open.id} file={open.file} name={open.name} onClose={() => setOpen(null)}
        onLocate={(ms) => onLocate?.(open.project ?? projectId, ms)} /> : null}
      {screeningOpen ? <ScreeningWindow projectId={projectId} onClose={() => setScreeningOpen(false)} /> : null}
    </>,
    document.body,
  );
}
