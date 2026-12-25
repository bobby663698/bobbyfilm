/**
 * P06 审片面板：对一个已导出的成片逐帧检查画面、声音、字幕、内容，跳到每条问题的证据。
 *
 * 顶部固定检查对象、工程版本、文件指纹、检查范围；左侧按 space 筛选；中间在问题时间取一帧证据；
 * 右侧问题卡显示起止、证据、检测方式、建议和"保留这个效果 / 标记待改 / 已看 / 已听"。
 * 检测成功不自动表示看过或听过：未看、未听、未评价都显示"未完成"。重导出后旧报告只作对照。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, GitBranch, Loader2, RefreshCw, Volume2, X } from 'lucide-react';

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

/** Continuous playback of the real exported film around a finding, with loop / frame-step / sound (CUT19). */
export function ClipPlayer({ projectId, jobId, fromMs, toMs, fps = 30, durationMs = 0 }: { projectId: string; jobId: string; fromMs: number; toMs: number; fps?: number; durationMs?: number }) {
  const t = useT();
  const ref = React.useRef<HTMLVideoElement>(null);
  const [loop, setLoop] = React.useState(true);
  const [muted, setMuted] = React.useState(false);
  const [totalMs, setTotalMs] = React.useState(Math.max(0, durationMs));
  const [playError, setPlayError] = React.useState('');
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const start = Math.max(0, fromMs - 1000) / 1000;
  const fileEnd = totalMs > 0 ? totalMs / 1000 : Infinity;
  const end = Math.max(start + 0.1, Math.min(fileEnd, (Math.max(fromMs, toMs) + 1000) / 1000));
  const src = `/api/plugins/film/projects/${encodeURIComponent(projectId)}/reviews/${encodeURIComponent(jobId)}/media`;
  React.useEffect(() => { setTotalMs(Math.max(0, durationMs)); }, [durationMs]);
  const seek = React.useCallback((sec: number, v = ref.current) => {
    if (!v) return;
    const limit = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : fileEnd;
    try { v.currentTime = Math.max(0, Math.min(Number.isFinite(limit) ? limit : sec, sec)); } catch { /* not seekable yet */ }
  }, [fileEnd]);
  const playRange = () => {
    const v = ref.current;
    if (!v) return;
    setPlayError('');
    seek(start, v);
    try {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => setPlayError(t('plugin.cut.review.playFailed')));
    } catch { setPlayError(t('plugin.cut.review.playFailed')); }
  };
  const step = (dir: number) => {
    const v = ref.current;
    if (!v) return;
    v.pause();
    const limit = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (totalMs > 0 ? totalMs / 1000 : Infinity);
    const cur = Number.isFinite(v.currentTime) ? v.currentTime : start;
    seek(Math.max(0, Math.min(limit, cur + dir / rate)), v);
  };
  /* keep playback inside the problem's window; at the file's real end a loop restarts at the chosen start */
  React.useEffect(() => {
    const v = ref.current;
    if (!v) return undefined;
    const onTime = () => {
      if ((v.currentTime || 0) + 0.004 >= end) {
        if (loop) seek(start, v);
        else v.pause();
      }
    };
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, [end, start, loop, seek]);
  const loopLabel = `${t('plugin.cut.review.clipLoop')} · ${loop ? t('plugin.cut.review.clipOn') : t('plugin.cut.review.clipOff')}`;
  const soundLabel = `${t('plugin.cut.review.clipSound')} · ${muted ? t('plugin.cut.review.clipOff') : t('plugin.cut.review.clipOn')}`;
  return (
    <div data-review-clip="" data-review-clip-fps={String(rate)} className="flex w-full flex-col gap-2">
      <video ref={ref} src={src} muted={muted} playsInline preload="metadata"
        className="w-full rounded-md border border-[var(--border)] bg-[var(--bg-subtle)]"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) setTotalMs(Math.round(v.duration * 1000));
          seek(start, v);
        }} />
      <div className="flex flex-wrap items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
        <button type="button" data-review-clip-play="" onClick={playRange} title={t('plugin.cut.review.clipPlay')} aria-label={t('plugin.cut.review.clipPlay')} className="rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)]">▶</button>
        <button type="button" data-review-clip-pause="" onClick={() => ref.current?.pause()} title={t('plugin.cut.review.clipPause')} aria-label={t('plugin.cut.review.clipPause')} className="rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)]">❚❚</button>
        <button type="button" data-review-clip-prev-frame="" onClick={() => step(-1)} title={t('plugin.cut.review.clipPrevFrame')} aria-label={t('plugin.cut.review.clipPrevFrame')} className="rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)]">◀|</button>
        <button type="button" data-review-clip-next-frame="" onClick={() => step(1)} title={t('plugin.cut.review.clipNextFrame')} aria-label={t('plugin.cut.review.clipNextFrame')} className="rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)]">|▶</button>
        <button type="button" data-review-clip-loop="" onClick={() => setLoop((x) => !x)} aria-pressed={loop} aria-label={loopLabel} title={loopLabel}
          className={`rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)] ${loop ? 'text-[var(--text)]' : 'opacity-50'}`}>↻ {loop ? 'ON' : 'OFF'}</button>
        <button type="button" data-review-clip-sound="" onClick={() => setMuted((x) => !x)} aria-pressed={!muted} aria-label={soundLabel} title={soundLabel}
          className={`rounded-md border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)] ${muted ? 'opacity-50' : 'text-[var(--text)]'}`}>{muted ? '🔇' : '🔊'}</button>
        <span data-review-clip-range="">{fmtTime(start * 1000)} → {fmtTime(end * 1000)}{totalMs > 0 ? ` · ${Math.round(rate * 100) / 100} fps` : ''}</span>
      </div>
      {playError ? <p role="alert" data-review-play-error="" className="text-center text-[11.5px] text-[var(--err)]">{playError}</p> : null}
    </div>
  );
}

interface Props {
  projectId: string;
  jobId: string;
  file: string;
  name: string;
  onClose: () => void;
  /** CUT16: go to the project and time (ms) the current finding maps back to; absent: only switch the player mode. */
  onLocate?: (projectMs: number) => void;
}

export function ReviewPanel({ projectId, jobId, file, name, onClose, onLocate }: Props) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.review.${key}`);
  const [review, setReview] = React.useState<FilmReview | null>(null);
  const [history, setHistory] = React.useState<FilmReview[]>([]);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [space, setSpace] = React.useState<'all' | 'film' | 'sound' | 'caption' | 'content'>('all');
  const [index, setIndex] = React.useState(0);
  const [reviewer, setReviewer] = React.useState('');
  const [mode, setMode] = React.useState<'frame' | 'clip'>('frame');
  const [mapping, setMapping] = React.useState<{ canJump: boolean; reason: string; offsetMs: number | null } | null>(null);
  const [linkMsg, setLinkMsg] = React.useState('');
  const [linkState, setLinkState] = React.useState<'idle' | 'checking' | 'not-ready' | 'checked' | 'added' | 'failed'>('idle');
  const [linkBusy, setLinkBusy] = React.useState(false);
  const [linkSources, setLinkSources] = React.useState<Array<{ rel: string; fromMs: number; toMs: number; label: string }>>([]);

  const load = React.useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await filmApi.review(projectId, { outputId: jobId });
      setReview(result.report);
      const more = await filmApi.reviews(projectId, { outputId: jobId, file });
      setHistory(more.history ?? []);
      /* a mapping that cannot be read is a refusal with its own reason, never "still checking" for ever */
      const mp = await filmApi.reviewMapping(projectId, jobId, file).catch(() => null);
      setMapping(mp ? { canJump: mp.canJump, reason: mp.reason, offsetMs: mp.offsetMs } : { canJump: false, reason: 'read-failed', offsetMs: null });
      setIndex(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId, jobId, file]);

  React.useEffect(() => { void load(); }, [load]);

  const all = review?.findings ?? [];
  const findings = all.filter((f) => space === 'all' || f.space === space);
  const current = findings[Math.min(index, Math.max(0, findings.length - 1))] ?? null;
  const runLink = async () => {
    if (!review || linkBusy) return;
    setLinkBusy(true);
    setLinkState('checking');
    setLinkMsg(x('linkChecking'));
    setLinkSources([]);
    try {
      /* CUT17: evidence comes from the reviewed project and is aligned to the output by the export offset. Without a
         verified version/range mapping, or without the project's shot/duplicate evidence, say so and do not guess. */
      if (!mapping?.canJump || mapping.offsetMs == null) {
        setLinkState('not-ready');
        setLinkMsg(x('linkNotReady'));
        return;
      }
      const offset = mapping.offsetMs;
      const wordHits = all.filter((f) => f.kind === 'content-missing').map((f) => ({ text: f.evidence.detail, sourceMs: f.rangeMs }));
      const captionCues = all.filter((f) => f.space === 'caption').map((f) => ({
        startMs: Math.max(0, f.rangeMs[0] - offset), endMs: Math.max(0, f.rangeMs[1] - offset), text: f.evidence.detail,
      }));
      const ACTION = /clasp|zipper|unzip|open|包扣|拉链|打开/gi;
      const terms = [...new Set((wordHits.map((w) => w.text).join(' ').match(ACTION) ?? []).map((s) => s.toLowerCase()))];
      let shotsIndexed = terms.length ? 0 : 1;
      type ShotHit = { rel?: string; manual?: string; action?: string; itemId?: string; itemRelation?: string; sourceMs?: number[] };
      const shotGroups = await Promise.all(terms.map(async (term) => {
        const q = new URLSearchParams({ query: term, limit: '50' });
        const r = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/search?${q}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`${r.status}`);
        const body = await r.json() as { picture?: ShotHit[]; indexed?: number };
        shotsIndexed += Number(body.indexed) || 0;
        return body.picture ?? [];
      }));
      const pics = shotGroups.flat();
      /* duplicates are their own evidence source; a failed scan is not "none found" */
      const dr = await fetch(`/api/projects/${encodeURIComponent(projectId)}/duplicates`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', cache: 'no-store' });
      if (!dr.ok) throw new Error(`${dr.status}`);
      const dupBody = await dr.json() as { groups?: { exact?: unknown[]; similar?: unknown[]; rerecord?: unknown[] } };
      if (terms.length && shotsIndexed === 0) {
        setLinkState('not-ready');
        setLinkMsg(x('linkNotReady'));
        return;
      }
      const pictureHits = pics.map((p) => {
        const s0 = Math.max(0, Math.round(Number(p.sourceMs?.[0]) || 0) - offset);
        const s1 = Math.max(s0, Math.round(Number(p.sourceMs?.[1]) || 0) - offset);
        return {
          ...(p.manual ? { manual: p.manual } : {}), ...(p.action ? { action: p.action } : {}),
          ...(p.itemId ? { itemId: p.itemId } : {}), ...(p.itemRelation ? { itemRelation: p.itemRelation } : {}),
          sourceMs: [s0, s1],
        };
      });
      const duplicates = [
        ...(dupBody.groups?.similar ?? []).map((g) => ({ ...(g as Record<string, unknown>), kind: 'similar' })),
        ...(dupBody.groups?.rerecord ?? []).map((g) => ({ ...(g as Record<string, unknown>), kind: 'rerecord' })),
      ];
      setLinkSources(pics.map((p) => ({
        rel: p.rel ?? '', fromMs: Math.round(Number(p.sourceMs?.[0]) || 0), toMs: Math.round(Number(p.sourceMs?.[1]) || 0),
        label: [p.manual, p.action, p.itemId].filter(Boolean).join(' · ') || '—',
      })));
      const res = await filmApi.linkReview(projectId, jobId, {
        hash: review.outputHash, wordHits, captionCues, pictureHits, duplicates,
      });
      setReview(res.report);
      if (res.added > 0) { setLinkState('added'); setLinkMsg(x('linkDone').replace('{n}', String(res.added))); }
      else { setLinkState('checked'); setLinkMsg(x('linkCheckedNone')); }
    } catch (e) {
      setLinkState('failed');
      setLinkMsg(x('linkFailed').replace('{e}', e instanceof Error ? e.message : String(e)));
    } finally { setLinkBusy(false); }
  };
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
            <button type="button" data-review-link="" onClick={() => void runLink()} disabled={linkBusy || busy} title={x('linkCheck')} aria-label={x('linkCheck')}
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <GitBranch size={15} />
            </button>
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

        {linkMsg ? (
          <div className="shrink-0 border-b border-[var(--border)] px-4 py-1 text-[11px] text-[var(--text-muted)]" data-review-link-msg="" data-review-link-state={linkState} role="status">
            {linkMsg}
            {linkSources.length ? (
              <span className="ml-2 inline-flex flex-wrap items-center gap-2" data-review-link-sources="">
                <span className="text-[var(--text-faint)]">{x('linkSources')}</span>
                {linkSources.map((s, i) => (
                  <a key={`${s.rel}-${i}`} data-review-link-source="" target="_blank" rel="noreferrer"
                    href={`/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(s.rel)}#t=${(s.fromMs / 1000).toFixed(2)}`}
                    className="underline decoration-dotted underline-offset-2 hover:text-[var(--text)]">
                    {s.label} · {fmtTime(s.fromMs)}–{fmtTime(s.toMs)}
                  </a>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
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
                  {mode === 'clip' ? (
                    <ClipPlayer key={`${current.findingId}`} projectId={projectId} jobId={jobId}
                      fromMs={current.rangeMs[0]} toMs={current.rangeMs[1]}
                      fps={review?.output?.fps ?? current.evidence.fps}
                      durationMs={review?.output?.durationMs ?? current.evidence.durationMs ?? 0} />
                  ) : (
                    <EvidencePlayer projectId={projectId} jobId={jobId} atMs={current.rangeMs[0]} />
                  )}
                  <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                    <button type="button" data-review-prev="" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0}
                      title={x('prev')} aria-label={x('prev')} className="rounded-md p-1 hover:bg-[var(--bg-hover)] disabled:opacity-30"><ChevronLeft size={15} /></button>
                    <span data-review-position="">{index + 1} / {findings.length}</span>
                    <button type="button" data-review-next="" onClick={() => setIndex((i) => Math.min(findings.length - 1, i + 1))} disabled={index >= findings.length - 1}
                      title={x('next')} aria-label={x('next')} className="rounded-md p-1 hover:bg-[var(--bg-hover)] disabled:opacity-30"><ChevronRight size={15} /></button>
                    <span className="ml-2">{fmtTime(current.rangeMs[0])} – {fmtTime(current.rangeMs[1])}</span>
                  </div>
                  <div className="flex items-center gap-1" data-review-mode="">
                    <button type="button" data-review-mode-frame="" onClick={() => setMode('frame')} aria-pressed={mode === 'frame'}
                      className={`rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] ${mode === 'frame' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{x('frameMode')}</button>
                    <button type="button" data-review-mode-clip="" onClick={() => setMode('clip')} aria-pressed={mode === 'clip'}
                      className={`rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] ${mode === 'clip' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{x('clipMode')}</button>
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
                  <div className="mt-3 border-t border-[var(--border)] pt-2" data-review-back-to-timeline="">
                    <button type="button" data-review-goto="" disabled={!mapping?.canJump || !current}
                      title={mapping ? x(`map.${mapping.reason}`) : ''}
                      onClick={() => {
                        if (!current || !mapping?.canJump || mapping.offsetMs == null) return;
                        /* CUT16: the finding's output time plus the export's offset is the project time */
                        const projectMs = Math.max(0, current.rangeMs[0] + mapping.offsetMs);
                        if (onLocate) { onLocate(projectMs); onClose(); } else setMode('clip');
                      }}
                      className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-40">
                      {x('backToTimeline')}
                    </button>
                    <p className="mt-1 text-[11px] text-[var(--text-faint)]">
                      {mapping ? x(`map.${mapping.reason}`) : x('map.checking')}
                    </p>
                  </div>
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
