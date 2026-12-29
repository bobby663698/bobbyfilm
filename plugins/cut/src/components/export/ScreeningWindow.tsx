/**
 * Independent screening window (batch 4 · 12): one project's screening records shared between the editor and the
 * independent window. Left: film thumbnails; middle: 9:16 continuous player with prev/next; right: captions and notes.
 * Notes bind to the current playhead automatically, keep project/film/version/time/author/state, and survive reopen.
 * A/B picture comparison exists only when two distinct versions are present and syncs both players; incremental export
 * only queues selected, non-approved items, leaving unselected films and confirmed versions untouched.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronUp, ClipboardList, Columns2, Download, RefreshCw, Sparkles, X } from 'lucide-react';

import { useT } from 'bobbyfilm/editor/react';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'bobbyfilm/editor/ui';
import { fetchFilmCaptions, filmApi } from '@bobbyfilm/film/page';

type Store = {
  filter: string;
  items: any[];
  notes: any[];
  visible: any[];
  selection?: string[];
  rangeMs?: [number, number] | null;
  made?: any[];
};
type Caption = { id: string; startMs: number; endMs: number; text: string; translation?: string };

const FILTERS = ['all', 'todo', 'working', 'done'] as const;
const STATES = ['pending', 'needsFix', 'fixing', 'recheck', 'approved'] as const;
const fmt = (ms: unknown) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '—';
  const s = Math.round(n) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
const fileOf = (item: any) => String(item?.file ?? item?.src ?? item?.path ?? '');
const idOf = (item: any) => String(item?.id ?? '');
const mediaUrl = (projectId: string, path: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}`;
const posterUrl = (projectId: string, path: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`;

export function ScreeningWindow({ projectId, onClose, onIncremental, onAiReview }: {
  projectId: string;
  onClose: () => void;
  onIncremental?: (ids: string[]) => void;
  onAiReview?: (scope: 'clip' | 'film' | 'selected' | 'batch', ids: string[], rangeMs: [number, number] | null) => void;
}) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.screening.${key}`);
  const [store, setStore] = React.useState<Store | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [info, setInfo] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [currentId, setCurrentId] = React.useState('');
  const [currentMs, setCurrentMs] = React.useState(0);
  const [bindTime, setBindTime] = React.useState(true);
  const [manualMs, setManualMs] = React.useState('');
  const [note, setNote] = React.useState('');
  const [author, setAuthor] = React.useState('');
  const [range, setRange] = React.useState('');
  const [sheet, setSheet] = React.useState('');
  const [captions, setCaptions] = React.useState<Caption[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const video = React.useRef<HTMLVideoElement>(null);
  const modifiedVideo = React.useRef<HTMLVideoElement>(null);

  const load = React.useCallback(async () => {
    setBusy(true); setError('');
    try {
      const got = await filmApi.screening(projectId) as Store;
      setStore(got);
      setSelected(got.selection ?? []);
      setCurrentId((was) => {
        const items = got.visible ?? got.items ?? [];
        return items.some((it) => idOf(it) === was) ? was : idOf(items[0] ?? {});
      });
      fetchFilmCaptions(projectId).then((c) => {
        const cues = (c?.cues ?? []) as any[];
        setCaptions(cues.map((cue, i) => ({
          id: String(cue.id ?? `cue-${i + 1}`),
          startMs: Number(cue.startMs ?? cue.start ?? 0) * (Number(cue.startMs ?? cue.start ?? 0) < 1000 ? 1000 : 1),
          endMs: Number(cue.endMs ?? cue.end ?? 0) * (Number(cue.endMs ?? cue.end ?? 0) < 1000 ? 1000 : 1),
          text: String(cue.text ?? ''),
          translation: cue.translation ? String(cue.translation) : undefined,
        })));
      }).catch(() => setCaptions([]));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId]);
  React.useEffect(() => { void load(); }, [load]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !compareOpen) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, compareOpen]);

  const post = async (body: Record<string, unknown>) => {
    const r = await filmApi.screeningPost(projectId, body);
    setInfo(x('saved'));
    return r;
  };
  const items = store?.visible ?? [];
  const notes = store?.notes ?? [];
  const current = items.find((it) => idOf(it) === currentId) ?? items[0] ?? null;
  const currentFile = fileOf(current);
  const originalFile = fileOf(current?.originalVersion) || currentFile;
  const modifiedFile = fileOf(current?.modifiedVersion) || currentFile;
  const canCompare = Boolean(
    current?.originalVersion && current?.modifiedVersion &&
    String(current.originalVersion.id ?? current.originalVersion) !== String(current.modifiedVersion.id ?? current.modifiedVersion),
  );
  const frameMs = bindTime ? Math.round(currentMs) : (Number(manualMs) || 0);

  const pick = (item: any) => {
    setCurrentId(idOf(item));
    setCurrentMs(0);
    setCompareOpen(false);
    if (video.current) { video.current.pause(); video.current.currentTime = 0; }
  };
  const step = (delta: number) => {
    const at = items.findIndex((it) => idOf(it) === idOf(current));
    const next = items[Math.min(items.length - 1, Math.max(0, at + delta))];
    if (next) pick(next);
  };
  const seek = (ms: number) => {
    if (video.current) video.current.currentTime = Math.max(0, ms) / 1000;
    setCurrentMs(Math.max(0, ms));
  };
  const setFilter = async (filter: string) => {
    const r = await post({ action: 'filter', filter });
    setStore((s) => s ? { ...s, filter, visible: r.visible ?? s.visible } : s);
    setInfo('');
  };
  const setState = async (id: string, state: string) => {
    const r = await post({ action: 'state', id, state });
    setStore((s) => s ? { ...s, items: (s.items ?? []).map((it) => String(it.id) === String(id) ? r.item : it), visible: r.visible ?? s.visible } : s);
    setInfo('');
  };
  const persistSelection = async (ids: string[]) => {
    setSelected(ids);
    await post({ action: 'selection', ids });
    setInfo('');
  };
  const addNote = async () => {
    if (!note.trim() || !current) { setError(x('noSelection')); return; }
    const [a, b] = range.split(',').map((v) => Number(v.trim()));
    const rangeMs = Number.isFinite(a) && Number.isFinite(b) && b > a
      ? [Math.round(a * 1000), Math.round(b * 1000)] : null;
    const r = await post({
      note: note.trim(), text: note.trim(),
      itemId: idOf(current), filmId: currentFile || idOf(current),
      frameMs, rangeMs, author: author.trim() || undefined,
      projectId, version: current.version ?? current.sourceVersion ?? null,
      state: 'needsFix',
    });
    if (r?.ok === false) { setError(String(r.error ?? x('failed'))); return; }
    setNote(''); setRange(''); setInfo(x('saved'));
    await load();
  };
  const makeSheet = async () => {
    const ids = selected.length ? selected : (current ? [idOf(current)] : []);
    const r = await post({ action: 'sheet', ids });
    setSheet(String(r.sheet ?? ''));
  };
  const incremental = async () => {
    /* Only selected films that are not already approved enter the render queue. */
    const targets = items.filter((it) => selected.includes(idOf(it)) && it.state !== 'approved');
    if (!targets.length) { setError(x('protected')); return; }
    const r = await post({ action: 'incremental', targets, made: store?.made ?? [] });
    setInfo(`${x('incremental')}: ${(r.targets ?? []).length}`);
    onIncremental?.((r.targets ?? []).map((it: any) => String(it.id)));
  };
  const ai = (scope: 'clip' | 'film' | 'selected' | 'batch') => {
    const ids = scope === 'clip' || scope === 'film' ? (current ? [idOf(current)] : [])
      : scope === 'selected' ? selected : items.map(idOf);
    const rangeMs: [number, number] | null = scope === 'clip'
      ? (range.split(',').map((v) => Number(v.trim())) as [number, number]) : null;
    if (onAiReview) onAiReview(scope, ids, Number.isFinite(rangeMs?.[0]) && Number.isFinite(rangeMs?.[1]) ? rangeMs : null);
    else setInfo(`${x(scope === 'clip' ? 'aiClip' : scope === 'film' ? 'aiFilm' : scope === 'selected' ? 'aiSelected' : 'aiBatch')}: ${ids.length}`);
  };
  const onPlayTime = () => {
    if (!video.current) return;
    const ms = Math.round(video.current.currentTime * 1000);
    setCurrentMs(ms);
    if (modifiedVideo.current && canCompare) {
      const a = current?.originalVersion?.durationMs, b = current?.modifiedVersion?.durationMs;
      const mapped = a && b && a !== b ? Math.min(b, Math.round(ms * b / a)) : ms;
      modifiedVideo.current.currentTime = mapped / 1000;
    }
  };

  return createPortal(
    <div className={LARGE_DIALOG_BACKDROP} data-screening-window>
      <div className={`${LARGE_DIALOG_SURFACE} flex max-h-[90vh] w-[min(1200px,96vw)] flex-col gap-2 overflow-hidden p-4`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold">{x('title')}</h2>
            <p className="text-[12px] text-[var(--muted)]">{x('intro')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px]" onClick={() => void load()} title={x('reload') ?? '重新读取'}><RefreshCw size={13} /></button>
            <button type="button" className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px]" onClick={onClose} title={x('close')}><X size={14} /></button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map((f) => (
            <button key={f} type="button" data-screening-filter={f}
              className={`rounded-md px-3 py-1 text-[12px] ${(store?.filter ?? 'all') === f ? 'bg-[var(--accent)] text-white' : 'border border-[var(--border)]'}`}
              onClick={() => void setFilter(f)}>{x(f)}</button>
          ))}
          <span className="ml-auto text-[12px] text-[var(--muted)]">{x('selected')}: {selected.length}</span>
          <button type="button" className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px]" onClick={() => void persistSelection([])}>{x('clearSelection')}</button>
        </div>

        <div className="grid min-h-0 flex-1 gap-2 md:grid-cols-[190px_minmax(0,1fr)_290px]">
          {/* Left: film thumbnails */}
          <div className="flex min-h-[320px] flex-col overflow-auto rounded-lg border border-[var(--border)]" data-screening-films>
            {busy ? <div className="p-3 text-[12px] text-[var(--muted)]">{x('loading') ?? '…'}</div>
              : items.length === 0 ? <div className="p-3 text-[12px] text-[var(--muted)]">{x('empty')}</div>
                : items.map((it) => {
                  const id = idOf(it), file = fileOf(it);
                  return (
                    <button key={id} type="button" data-screening-item={id}
                      className={`flex items-center gap-2 border-b border-[var(--border)] p-1.5 text-left text-[11.5px] ${id === idOf(current) ? 'bg-[var(--bg-hover)]' : ''}`}
                      onClick={() => pick(it)}>
                      <span className="flex h-14 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-[var(--bg-subtle)]">
                        {file ? <img src={posterUrl(projectId, file)} alt="" className="h-full w-full object-cover" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{String(it.title ?? file ?? id)}</span>
                        <span className="block text-[10px] text-[var(--muted)]">{x(`state${String(it.state ?? 'pending').charAt(0).toUpperCase()}${String(it.state ?? 'pending').slice(1)}`)}</span>
                      </span>
                      <input type="checkbox" checked={selected.includes(id)} onClick={(e) => e.stopPropagation()}
                        onChange={() => void persistSelection(selected.includes(id) ? selected.filter((k) => k !== id) : [...selected, id])} />
                    </button>
                  );
                })}
          </div>

          {/* Middle: 9:16 continuous player */}
          <div className="flex min-h-[320px] flex-col items-center gap-2 rounded-lg border border-[var(--border)] p-2" data-screening-player>
            <div className="flex w-full items-center justify-between gap-2">
              <button type="button" className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px]" onClick={() => step(-1)} disabled={!items.length}><ChevronUp size={12} />{x('prev')}</button>
              <span className="truncate text-[12px] font-medium">{current ? String(current.title ?? currentFile ?? idOf(current)) : '—'}</span>
              <button type="button" className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px]" onClick={() => step(1)} disabled={!items.length}><ChevronDown size={12} />{x('next')}</button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <div className="aspect-[9/16] max-h-[54vh] w-auto max-w-full overflow-hidden rounded-md bg-black">
                <video ref={video} className="h-full w-full object-contain" src={currentFile ? mediaUrl(projectId, currentFile) : undefined}
                  controls playsInline preload="metadata" onTimeUpdate={onPlayTime} />
              </div>
            </div>
            <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
              <label className="flex items-center gap-1"><input type="checkbox" checked={bindTime} onChange={(e) => setBindTime(e.target.checked)} />{x('bindTime')}</label>
              <span>{fmt(frameMs)}</span>
              {canCompare ? <button type="button" className="flex items-center gap-1 rounded border border-[var(--border)] px-2 py-0.5" onClick={() => setCompareOpen((v) => !v)}><Columns2 size={12} />{x('compare')}</button> : null}
            </div>
          </div>

          {/* Right: captions + notes + state */}
          <div className="flex min-h-[320px] flex-col gap-2 overflow-auto rounded-lg border border-[var(--border)] p-2">
            <div className="text-[12px] font-medium">{x('captions')} <span className="text-[var(--muted)]">· {x('subtitlesJump')}</span></div>
            <div className="max-h-28 overflow-auto rounded border border-[var(--border)] text-[11px]" data-screening-captions>
              {captions.map((cue) => (
                <button key={cue.id} type="button" className="flex w-full gap-2 border-b border-[var(--border)] px-1.5 py-1 text-left last:border-0 hover:bg-[var(--bg-hover)]"
                  onClick={() => seek(cue.startMs)}>
                  <span className="shrink-0 font-mono text-[var(--muted)]">{fmt(cue.startMs)}</span>
                  <span className="min-w-0 flex-1">{cue.text}{cue.translation ? <span className="block text-[var(--muted)]">{cue.translation}</span> : null}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {STATES.map((s) => (
                <button key={s} type="button" data-screening-state={s}
                  className={`rounded px-1.5 py-0.5 text-[10px] ${String(current?.state ?? 'pending') === s ? 'bg-[var(--accent)] text-white' : 'border border-[var(--border)]'}`}
                  onClick={() => current && void setState(idOf(current), s)}>{x(`state${s.charAt(0).toUpperCase()}${s.slice(1)}`)}</button>
              ))}
            </div>
            <div className="text-[12px] font-medium">{x('notes')} <span className="text-[var(--muted)]">{fmt(frameMs)}</span></div>
            <div className="grid grid-cols-2 gap-1 text-[11px]">
              <input className="rounded border border-[var(--border)] bg-transparent px-1.5 py-1" placeholder={x('author')} value={author} onChange={(e) => setAuthor(e.target.value)} data-screening-author />
              {bindTime ? <span className="self-center font-mono text-[var(--muted)]">{fmt(frameMs)}</span>
                : <input className="rounded border border-[var(--border)] bg-transparent px-1.5 py-1" placeholder={x('frameMs')} value={manualMs} onChange={(e) => setManualMs(e.target.value)} data-screening-frame />}
            </div>
            <input className="rounded border border-[var(--border)] bg-transparent px-1.5 py-1 text-[11px]" placeholder={`${x('frame')}（0.0, 9.1）`} value={range} onChange={(e) => setRange(e.target.value)} data-screening-range />
            <textarea className="rounded border border-[var(--border)] bg-transparent px-1.5 py-1 text-[11px] md:col-span-4" rows={2} placeholder={x('note')} value={note} onChange={(e) => setNote(e.target.value)} data-screening-note />
            <button type="button" className="rounded bg-[var(--accent)] px-2 py-1 text-[11px] text-white" onClick={() => void addNote()} data-screening-add-note>{x('addNote')}</button>
            <div className="max-h-28 overflow-auto rounded border border-[var(--border)] p-1 text-[11px]">
              {notes.slice(-8).map((n) => (
                <div key={String(n.id)} className="border-b border-[var(--border)] py-1 last:border-0">
                  <button type="button" className="text-left" onClick={() => seek(Number(n.frameMs ?? n.rangeMs?.[0] ?? 0))}>
                    <span className="text-[var(--muted)]">{String(n.projectId ?? '')} · {String(n.itemId ?? '')} · {String(n.author ?? '')} · {fmt(n.frameMs)} · {String(n.state ?? '')}</span>{' '}
                    {String(n.note ?? '')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {compareOpen && canCompare ? (
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border)] p-2" data-screening-compare>
            <div className="text-center text-[11px] text-[var(--muted)]">{x('compareSync')}</div>
            <div className="text-center text-[11px] text-[var(--muted)]">{x('compare')}</div>
            <video className="aspect-[9/16] max-h-[34vh] w-full bg-black object-contain"
              src={originalFile ? mediaUrl(projectId, originalFile) : undefined} controls playsInline preload="metadata" />
            <video ref={modifiedVideo} className="aspect-[9/16] max-h-[34vh] w-full bg-black object-contain"
              src={modifiedFile ? mediaUrl(projectId, modifiedFile) : undefined} controls playsInline preload="metadata" />
          </div>
        ) : null}

        {sheet ? <pre className="max-h-24 overflow-auto rounded-lg border border-[var(--border)] p-2 text-[11px] whitespace-pre-wrap" data-screening-sheet>{sheet}</pre> : null}
        {(error || info) && <div className={`text-[12px] ${error ? 'text-red-400' : 'text-[var(--muted)]'}`}>{error || info}</div>}

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('clip')}><Sparkles size={12} />{x('aiClip')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('film')}>{x('aiFilm')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('selected')}>{x('aiSelected')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('batch')}>{x('aiBatch')}</button>
          <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[12px]" onClick={() => void makeSheet()} data-screening-sheet-btn><ClipboardList size={13} />{x('revisionSheet')}</button>
          <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[12px]" onClick={() => void incremental()} data-screening-incremental><Download size={13} />{x('incremental')}</button>
          <button type="button" className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] bg-[var(--accent)] text-white" onClick={onClose}><Check size={13} />{x('close')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
