/**
 * Independent screening window (batch 4 · 12): one project's screening records shared between the editor and the
 * independent window. Left: film thumbnails; middle: 9:16 continuous player with prev/next; right: captions and notes.
 * Notes bind to the current playhead automatically, keep project/film/version/time/author/state, and survive reopen.
 * The original drives comparison through the server time map. Optional actions require a connected handler.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronUp, ClipboardList, Columns2, Download, RefreshCw, Sparkles, X } from 'lucide-react';

import { useLanguage, useT } from 'bobbyfilm/editor/react';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'bobbyfilm/editor/ui';
import { boxAtFrame, boxBetween, pictureArea, type ScreenBox } from './screening-box.ts';
import { filmApi } from '@bobbyfilm/film/page';

type Store = {
  filter: string;
  items: any[];
  notes: any[];
  cues?: Caption[];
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
  const s = Math.round(n / 10) / 100;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
const fileOf = (item: any) => String(item?.file ?? item?.src ?? item?.path ?? '');
const idOf = (item: any) => String(item?.id ?? '');
const mediaUrl = (projectId: string, path: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}`;
const exportUrl = (projectId: string, item: any, type: 'media' | 'frame') =>
  '/api/plugins/film/projects/' + encodeURIComponent(projectId) + '/reviews/' + encodeURIComponent(item.outputId) +
  '/' + type + '?v=' + encodeURIComponent(item.version) + (type === 'frame' ? '&ms=0&w=96' : '');
const posterUrl = (projectId: string, path: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`;

type Draft = {note: string; range: string; manualMs: string; mark?: {at: number; box: ScreenBox}};

function PictureMarks({ player, drawing, boxes, onDraw }: {
  player: React.RefObject<HTMLVideoElement | null>;
  drawing: boolean;
  boxes: ScreenBox[];
  onDraw: (box: ScreenBox) => void;
}) {
  const [area, setArea] = React.useState<ReturnType<typeof pictureArea>>(null);
  const [preview, setPreview] = React.useState<ScreenBox | null>(null);
  const start = React.useRef<{x: number; y: number; pointer: number} | null>(null);
  React.useLayoutEffect(() => {
    const v = player.current;
    if (!v) return;
    const measure = () => {
      const rect = v.getBoundingClientRect();
      setArea(pictureArea(rect.width, rect.height, v.videoWidth, v.videoHeight));
      start.current = null; setPreview(null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(v); v.addEventListener('resize', measure);
    return () => { observer.disconnect(); v.removeEventListener('resize', measure); };
  }, [player]);
  const update = (e: React.PointerEvent<HTMLDivElement>, finish: boolean) => {
    const from = start.current;
    if (!drawing || !from || from.pointer !== e.pointerId) return;
    const box = boxBetween(e.currentTarget.getBoundingClientRect(), from, { x: e.clientX, y: e.clientY });
    if (!finish) { setPreview(box); return; }
    start.current = null; setPreview(null);
    if (box) onDraw(box);
  };
  return area ? <div aria-hidden data-screening-picture="" className="absolute"
    style={{ ...area, touchAction: 'none', cursor: drawing ? 'crosshair' : undefined, pointerEvents: drawing ? 'auto' : 'none' }}
    onPointerDown={e => {
      if (!drawing || !e.isPrimary || e.button !== 0) return;
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
      start.current = {x: e.clientX, y: e.clientY, pointer: e.pointerId};
    }}
    onPointerMove={e => update(e, false)} onPointerUp={e => update(e, true)}
    onLostPointerCapture={() => { start.current = null; setPreview(null); }}>
    {(preview ? [preview] : boxes).map(({ x, y, w, h }, i) =>
      <div key={i} data-screening-box="" className="pointer-events-none absolute rounded-sm" style={{
        left: x*100+'%', top: y*100+'%', width: w*100+'%', height: h*100+'%',
        border: '2px solid #ffd36a', boxSizing: 'border-box', boxShadow: '0 0 0 1px #0009, inset 0 0 0 1px #0008',
      }} />)}
  </div> : null;
}


export function ScreeningWindow({ projectId, onClose, onIncremental, onAiReview }: {
  projectId: string;
  onClose: () => void;
  onIncremental?: (ids: string[]) => void;
  onAiReview?: (scope: 'clip' | 'film' | 'selected' | 'batch', ids: string[], rangeMs: [number, number] | null) => void;
}) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.screening.${key}`);
  const lang = useLanguage();
  const messages: Record<string, string[]> = {
    'zh-CN':['转到返修','当前版本与批注不匹配，请重新检查','勾选两条成片进行同步对比'],
    en:['Open for revision','This note no longer matches the current version.','Select two exports to compare in sync'],
    es:['Ir a la revisión','Esta nota ya no coincide con la versión actual.','Selecciona dos vídeos para compararlos en sincronía'],
    ja:['修正に移動','現在のバージョンとコメントが一致しません。','動画を2本選んで同期比較'],
    ko:['수정으로 이동','현재 버전과 메모가 일치하지 않습니다.','동기화 비교할 영상 두 개 선택'],
  };
  const [refineLabel, staleLabel, pairLabel] = messages[lang] ?? messages.en;
  const boxLabels: Record<string, string[]> = {
    'zh-CN':['画框','取消画框','移除框','在画面上拖动标出位置','查看画框批注'],
    en:['Draw box','Cancel drawing','Remove box','Drag on the picture to mark an area','Show frame annotation'],
    es:['Marcar zona','Cancelar dibujo','Quitar marco','Arrastra sobre el vídeo para marcar una zona','Ver anotación del fotograma'],
    ja:['枠を描く','描画を中止','枠を外す','映像上をドラッグして範囲を指定','枠付きコメントを表示'],
    ko:['영역 표시','그리기 취소','영역 지우기','영상 위를 드래그하여 영역을 표시하세요','영역 메모 보기'],
  };
  const [drawLabel, cancelLabel, clearLabel, drawHint, showLabel] = boxLabels[lang] ?? boxLabels.en;
  const stateLabel = (value: string) => {
    const state = STATES.find(s => s === value) ?? 'pending';
    return x('state' + state.charAt(0).toUpperCase() + state.slice(1));
  };
  const [store, setStore] = React.useState<Store | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [info, setInfo] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [currentId, setCurrentId] = React.useState('');
  const [currentMs, setCurrentMs] = React.useState(0);
  const [bindTime, setBindTime] = React.useState(true);
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [drawingOn, setDrawingOn] = React.useState('');
  const [playNext, setPlayNext] = React.useState(true);
  const [bilingual, setBilingual] = React.useState(true);
  const autoNext = React.useRef('');
  const compareSeq = React.useRef(0);
  const compareControl = React.useRef<HTMLButtonElement>(null);
  const sourceVideo = React.useRef<HTMLVideoElement>(null);
  const [author, setAuthor] = React.useState('');
  const [sheet, setSheet] = React.useState('');
  const [compareOpen, setCompareOpen] = React.useState(false);
  const video = React.useRef<HTMLVideoElement>(null);
  const modifiedVideo = React.useRef<HTMLVideoElement>(null);

  // A bookmark can only select the identical export, never a replacement with the same title.
  const bookmarkKey = 'bobbyfilm.screening.resume.v1.' + projectId;
  const bookmark = React.useMemo(() => {
    try { return JSON.parse(localStorage.getItem(bookmarkKey) ?? 'null'); } catch { return null; }
  }, [bookmarkKey]);
  const restored = React.useRef(false);
  const load = React.useCallback(async () => {
    setBusy(true); setError('');
    try {
      const got = await filmApi.screening(projectId) as Store;
      setStore(got);
      setSelected(got.selection ?? []);
      setCurrentId((was) => {
        const items = got.visible ?? got.items ?? [];
        if (items.some((it) => idOf(it) === was)) return was;
        const last = !was && items.find(it => it.registeredExport && it.id === bookmark?.id && it.version === bookmark?.version);
        return idOf(last || items[0] || {});
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId, bookmark]);
  React.useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, unknown>) => {
    const r = await filmApi.screeningPost(projectId, body);
    setInfo(x('saved'));
    return r;
  };
  const items = store?.visible ?? [];
  const current = items.find((it) => idOf(it) === currentId) ?? items[0] ?? null;
  const version = String(current?.version ?? current?.sourceVersion ?? '');
  const draftKey = JSON.stringify([projectId, idOf(current), version]);
  const { note, range, manualMs, mark } = drafts[draftKey] ?? { note: '', range: '', manualMs: '' };
  const editDraft = (patch: Partial<Draft>) =>
    setDrafts(all => ({ ...all, [draftKey]: { ...(all[draftKey] ?? {note, range, manualMs}), ...patch } }));
  const notes = (store?.notes ?? []).filter(n => current && String(n.itemId) === idOf(current) &&
    (!n.sourceVersion || !current.version || String(n.sourceVersion) === String(current.version)));
  const currentFile = fileOf(current);
  React.useEffect(() => {
    setCurrentMs(0);
    setCompareOpen(false);
    setSheet('');
    compareSeq.current++;
  }, [draftKey]);
  const captions = current?.registeredExport && !current.useProjectCues ? [] : (store?.cues ?? []);
  const playback = current?.registeredExport ? exportUrl(projectId, current, 'media') :
    (currentFile ? mediaUrl(projectId, currentFile) : undefined);
  const pair = selected.map(id => items.find(it => it.id === id && it.registeredExport)).filter(Boolean);
  const paired = pair.length === 2 && selected.length === 2 && pair.some(it => it.id === current?.id) && pair[0].id !== pair[1].id;
  // Keep the selected film's player, controls, focus and playhead when B joins it.
  const other = paired ? pair.find(it => it.id !== current?.id) : null;
  const originalFile = fileOf(current?.originalVersion) || currentFile;
  const modifiedFile = fileOf(current?.modifiedVersion) || currentFile;
  const canCompare = paired || Boolean(
    current?.originalVersion && current?.modifiedVersion &&
    String(current.originalVersion.id ?? current.originalVersion) !== String(current.modifiedVersion.id ?? current.modifiedVersion),
  );
  const comparing = canCompare && compareOpen;
  const legacyCompare = comparing && !paired;
  const playerBox = {height:'min(100%, 177.777778cqw, 54vh)',width:'min(100%, 56.25cqh, 30.375vh)'};
  const drawing = drawingOn === draftKey && !comparing;
  const marks = notes.map(n => boxAtFrame(n, projectId, idOf(current), version, currentMs)).filter((b): b is ScreenBox => b !== null);
  const activeMark = mark?.at === currentMs ? mark : undefined;
  const clearMark = () => {
    setDrawingOn('');
    if (mark) editDraft({mark: undefined});
  };
  const toggleDrawing = () => {
    if (drawing || mark) { clearMark(); return; }
    const v = video.current;
    if (!v || !version || !v.videoWidth || v.seeking || v.ended) { setError(x('failed')); return; }
    setError(''); v.pause(); setBindTime(true);
    setCurrentMs(Math.round(v.currentTime * 1000)); setDrawingOn(draftKey);
  };
  React.useEffect(() => { setDrawingOn(''); }, [draftKey, comparing]);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      e.stopPropagation();
      if (drawing || (mark && !compareOpen)) { clearMark(); return; }
      if (compareOpen) { setCompareOpen(false); compareControl.current?.focus(); }
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, compareOpen, drawing, mark, draftKey]);

  const frameMs = bindTime ? Math.round(currentMs) : (Number(manualMs) || 0);

  const remember = (at: number) => {
    if (!current?.registeredExport || !Number.isFinite(at)) return;
    try { localStorage.setItem(bookmarkKey, JSON.stringify({id:current.id, version:current.version, at})); } catch { /* storage disabled */ }
  };
  const pick = (item: any, autoplay = false) => {
    autoNext.current = autoplay ? idOf(item) : '';
    setCurrentId(idOf(item));
    setCurrentMs(0);
    setCompareOpen(false);
    if (video.current) { video.current.pause(); if (item.id === current?.id) video.current.currentTime = 0; }
  };
  const step = (delta: number) => {
    const at = items.findIndex((it) => idOf(it) === idOf(current));
    const next = items[Math.min(items.length - 1, Math.max(0, at + delta))];
    if (next) pick(next);
  };
  const advance = () => {
    if (!playNext || !current || compareOpen) return;
    const at = items.indexOf(current);
    if (at >= 0 && items[at + 1]) pick(items[at + 1], true);
  };
  const ready = (el: HTMLVideoElement) => {
    if (!restored.current && current?.registeredExport && current.id === bookmark?.id && current.version === bookmark?.version &&
        Number.isFinite(bookmark?.at) && bookmark.at > 0 && bookmark.at < el.duration * 1000) {
      el.currentTime = bookmark.at / 1000;
      setCurrentMs(bookmark.at);
    }
    restored.current = true;
    remember(Math.round(el.currentTime * 1000));
    if (current && autoNext.current === idOf(current)) {
      autoNext.current = '';
      void el.play().catch(() => { /* The player remains available if autoplay is blocked. */ });
    }
  };
  const seek = (ms: number) => {
    clearMark();
    if (video.current) video.current.currentTime = Math.max(0, ms) / 1000;
    setCurrentMs(Math.max(0, ms)); remember(ms);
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
    setCompareOpen(false);
    setSelected(ids);
    await post({ action: 'selection', ids });
    setInfo('');
  };
  const addNote = async () => {
    if (!note.trim() || !current) { setError(x('noSelection')); return; }
    const [a, b] = range.split(/[,，]/).map((v) => v.trim() ? Number(v.trim()) : NaN);
    if ((range.trim() && (!Number.isFinite(a) || a < 0 || !Number.isFinite(b) || b <= a || range.split(/[,，]/).length !== 2)) ||
        (!bindTime && (!manualMs.trim() || !Number.isFinite(Number(manualMs)) || Number(manualMs) < 0))) {
      setError(x('invalidTime')); return;
    }
    setError('');
    const rangeMs = Number.isFinite(a) && Number.isFinite(b) && b > a
      ? [Math.round(a * 1000), Math.round(b * 1000)] : null;
    if (drawing || (mark && (!activeMark || !bindTime || !video.current?.paused ||
        Math.round(video.current.currentTime * 1000) !== mark.at))) { setError(staleLabel); return; }
    const r = await post({
      ...(activeMark ? {box: activeMark.box} : {}),
      note: note.trim(), text: note.trim(),
      itemId: idOf(current), filmId: currentFile || idOf(current),
      frameMs, rangeMs, author: author.trim() || undefined,
      projectId, version: current.version ?? current.sourceVersion ?? null,
      state: 'needsFix',
    });
    if (r?.ok === false) { setError(String(r.error ?? x('failed'))); return; }
    editDraft({note: '', range: '', manualMs: '', mark: undefined}); setInfo(x('saved'));
    await load();
  };
  const makeSheet = async () => {
    const ids = selected.length ? selected : (current ? [idOf(current)] : []);
    if (!ids.length) { setError(x('noSelection')); return; }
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
    if (!ids.length) { setError(x('noSelection')); return; }
    const [a, b] = range.split(',').map(v => Number(v.trim()));
    const rangeMs: [number, number] | null = scope === 'clip' && a >= 0 && Number.isFinite(b) && b > a
      ? [Math.round(a * 1000), Math.round(b * 1000)] : null;
    onAiReview?.(scope, ids, rangeMs);
  };
  const onPlayTime = () => {
    if (video.current) {
      const at = Math.round(video.current.currentTime * 1000);
      if (mark && at !== mark.at) clearMark();
      setCurrentMs(at); remember(at);
    }
  };
  const canForward = (item:any, n:any) => item?.registeredExport && item.canRefine && item.state !== 'approved' &&
    n.projectId === projectId && n.itemId === item.id && n.sourceVersion === item.version &&
    n.state !== 'approved' && Number.isSafeInteger(n.frameMs) && n.frameMs >= 0 && Boolean(n.note?.trim());
  const forward = async (n:any) => {
    const active = video.current;
    if (!active || busy) return;
    setBusy(true);
    try {
      const latest = await filmApi.screening(projectId) as Store;
      const item = latest.items.find(it => it.id === current?.id);
      const saved = latest.notes.find(note => note.id === n.id);
      if (active !== video.current || !saved || !canForward(item,saved) || saved.note !== n.note ||
          saved.frameMs !== n.frameMs || !(saved.frameMs < active.duration * 1000)) throw new Error(staleLabel);
      active.pause();
      onClose();
      window.dispatchEvent(new CustomEvent('bobbyfilm:refine-note', {
        detail:{projectId,atMs:saved.frameMs,text:saved.note},
      }));
    } catch { setError(staleLabel); } finally { setBusy(false); }
  };
  const syncComparison = async () => {
    const first = paired ? video.current : sourceVideo.current, second = modifiedVideo.current;
    if (!first || !second || !canCompare || !compareOpen || !second.readyState) return;
    const seq = ++compareSeq.current;
    try {
      if (paired) {
        // Explicitly selected files share wall-clock time, without inventing cut anchors.
        const at = Math.min(first.currentTime, second.duration);
        if (Math.abs(second.currentTime - at) > 0.06 || first.paused) second.currentTime = at;
        if (first.paused || at >= second.duration) second.pause();
        else {
          second.playbackRate = first.playbackRate;
          if (second.paused) await second.play();
        }
        return;
      }
      const mapped = await filmApi.screeningPost(projectId, { action: 'compare', original: current.originalVersion,
        modified: current.modifiedVersion, atMs: Math.round(first.currentTime * 1000) });
      if (compareSeq.current !== seq || second !== modifiedVideo.current) return;
      if (!mapped.canCompare || !Number.isFinite(mapped.mappedMs)) throw new Error(x('failed'));
      const at = Math.max(0, mapped.mappedMs) / 1000;
      if (Math.abs(second.currentTime - at) > 0.04 || first.paused) second.currentTime = at;
      if (!first.paused && second.paused && at < second.duration) await second.play();
      if (first.paused) second.pause();
    } catch (e) {
      if (compareSeq.current === seq && second === modifiedVideo.current) {
        first.pause(); second.pause(); setError(e instanceof Error ? e.message : x('failed'));
      }
    }
  };

  return createPortal(
    <div className={LARGE_DIALOG_BACKDROP} data-screening-window>
      <div className={`${LARGE_DIALOG_SURFACE} flex h-[90vh] max-h-[90vh] w-[min(1200px,96vw)] flex-col gap-2 overflow-auto p-4`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold">{x('title')}</h2>

          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="rounded-md border border-[var(--border)] px-2 py-1 text-[12px]" onClick={() => void load()} title={x('reload')} aria-label={x('reload')}><RefreshCw size={13} /></button>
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

        <div className="grid min-h-[335px] flex-1 gap-2 md:grid-cols-[190px_minmax(0,1fr)_290px]">
          {/* Left: film thumbnails */}
          <div className="flex min-h-[320px] flex-col overflow-auto rounded-lg border border-[var(--border)]" data-screening-films>
            {busy ? <div className="p-3 text-[12px] text-[var(--muted)]">{x('loading')}</div>
              : items.length === 0 ? <div className="p-3 text-[12px] text-[var(--muted)]">{x('empty')}</div>
                : items.map((it) => {
                  const id = idOf(it), file = fileOf(it);
                  const poster = it.registeredExport ? exportUrl(projectId, it, 'frame') : (file ? posterUrl(projectId, file) : null);
                  return (
                    <button key={id} type="button" data-screening-item={id}
                      className={`flex items-center gap-2 border-b border-[var(--border)] p-1.5 text-left text-[12px] ${id === idOf(current) ? 'bg-[var(--bg-hover)]' : ''}`}
                      onClick={() => pick(it)}>
                      <span className="flex h-16 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-[var(--bg-subtle)]">
                        {poster ? <img loading="lazy" src={poster} alt="" className="h-full w-full object-cover" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{String(it.title ?? file ?? id)}</span>
                        <span className="block text-[11px] text-[var(--muted)]">{x(`state${String(it.state ?? 'pending').charAt(0).toUpperCase()}${String(it.state ?? 'pending').slice(1)}`)}</span>
                      </span>
                      <input type="checkbox" title={pairLabel} checked={selected.includes(id)} onClick={(e) => e.stopPropagation()}
                        onChange={() => void persistSelection(selected.includes(id) ? selected.filter((k) => k !== id) : [...selected, id])} />
                    </button>
                  );
                })}
          </div>

          {/* Middle: 9:16 continuous player */}
          <div className="flex min-h-[320px] flex-col items-center gap-2 rounded-lg border border-[var(--border)] p-2" data-screening-player>
            <div className="flex w-full items-center justify-between gap-2">
              <button type="button" className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px]" onClick={() => step(-1)} disabled={items.indexOf(current) <= 0}><ChevronUp size={12} />{x('prev')}</button>
              <span className="truncate text-[12px] font-medium">{current ? String(current.title ?? currentFile ?? idOf(current)) : '—'}</span>
              <button type="button" className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px]" onClick={() => step(1)} disabled={!current || items.indexOf(current) >= items.length - 1}><ChevronDown size={12} />{x('next')}</button>
            </div>
            <div className={`grid min-h-0 w-full flex-1 gap-2 ${comparing ? 'grid-cols-2' : 'grid-cols-1'}`}
              data-screening-compare={comparing ? '' : undefined}>
              <div className="flex min-h-0 min-w-0 flex-col gap-1">
                {comparing && <div className="truncate text-center text-[11px] text-[var(--muted)]">{paired ? current?.title : x('compareSync')}</div>}
                <div className="flex min-h-0 flex-1 items-center justify-center" style={{containerType:'size'}}>
                  <div style={playerBox} className={legacyCompare ? 'hidden' : 'relative'}>
                  <video key={draftKey} ref={video} onEnded={advance} onLoadedMetadata={e => ready(e.currentTarget)}
                    className="block h-full w-full rounded-md bg-black object-contain" src={playback}
                    controls={!drawing} playsInline preload="metadata"
                    onTimeUpdate={() => {onPlayTime(); if (paired && comparing) void syncComparison();}}
                    onSeeked={() => {onPlayTime(); if (paired && comparing) void syncComparison();}}
                    onPlay={() => {clearMark(); if (paired && comparing) void syncComparison();}}
                    onRateChange={() => {if (paired && comparing) void syncComparison();}}
                    onPause={() => {if (paired && comparing) {modifiedVideo.current?.pause(); void syncComparison();}}} />
                  {!comparing && (drawing || activeMark || marks.length > 0) &&
                    <PictureMarks key={draftKey + String(drawing)} player={video} drawing={drawing}
                      boxes={drawing ? [] : activeMark ? [activeMark.box] : marks}
                      onDraw={box => {
                        const el = video.current;
                        if (!el || !el.paused || el.seeking) return;
                        const at = Math.round(el.currentTime * 1000);
                        setCurrentMs(at); editDraft({mark: {at, box}}); setDrawingOn('');
                      }} />}
                  </div>
                  {legacyCompare && <video ref={sourceVideo} onTimeUpdate={() => void syncComparison()} onSeeked={() => void syncComparison()}
                    onPlay={() => void syncComparison()} onRateChange={() => void syncComparison()} onPause={() => { modifiedVideo.current?.pause(); void syncComparison(); }}
                    className="h-full w-full rounded-md bg-black object-contain"
                    src={originalFile ? mediaUrl(projectId, originalFile) : undefined} controls playsInline preload="metadata" />}
                </div>
              </div>
              {comparing && <div className="flex min-h-0 min-w-0 flex-col gap-1">
                <div className="truncate text-center text-[11px] text-[var(--muted)]">{paired ? other?.title : x('compare')}</div>
                <div className="flex min-h-0 flex-1 items-center justify-center" style={{containerType:'size'}}>
                  <video ref={modifiedVideo} muted onLoadedMetadata={() => void syncComparison()}
                    style={paired ? playerBox : {height:'100%',width:'100%'}}
                    className="rounded-md bg-black object-contain"
                    src={paired ? exportUrl(projectId,other,'media') : modifiedFile ? mediaUrl(projectId, modifiedFile) : undefined} playsInline preload="metadata" />
                </div>
              </div>}
            </div>
            <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
              <label className="flex items-center gap-1"><input type="checkbox" disabled={drawing || !!mark} checked={bindTime} onChange={(e) => setBindTime(e.target.checked)} />{x('bindTime')}</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={playNext} onChange={e => setPlayNext(e.target.checked)} />{x('playNext')}</label>
              <span>{fmt(frameMs)}</span>
              {canCompare ? <button data-screening-compare-toggle="" type="button" ref={compareControl} aria-pressed={comparing}
                className="flex max-w-full items-center gap-1 rounded border border-[var(--border)] px-2 py-0.5 aria-pressed:bg-[var(--accent)] aria-pressed:text-white" onClick={() => { video.current?.pause(); setCompareOpen(v => !v); }}><Columns2 size={12} />{x('compare')}</button> : null}
            </div>
          </div>

          {/* Right: captions + notes + state */}
          <div className="flex min-h-[320px] min-w-0 flex-col gap-2 overflow-y-auto overflow-x-hidden rounded-lg border border-[var(--border)] p-2">
            <div className="flex justify-between text-[12px] font-medium" title={x('subtitlesJump')}>{x('captions')}
              {captions.some(c => c.translation) && <label><input type="checkbox" checked={bilingual} onChange={e => setBilingual(e.target.checked)} /> {x('dualCaptions')}</label>}
            </div>
            <div className="max-h-36 min-h-8 overflow-y-auto overflow-x-hidden rounded border border-[var(--border)] text-[12px] [overflow-wrap:anywhere]" data-screening-captions>
              {captions.map((cue) => (
                <button key={cue.id} type="button" className="flex w-full gap-2 border-b border-[var(--border)] px-1.5 py-1 text-left last:border-0 hover:bg-[var(--bg-hover)]"
                  onClick={() => seek(cue.startMs)}>
                  <span className="shrink-0 font-mono text-[var(--muted)]">{fmt(cue.startMs)}</span>
                  <span className="min-w-0 flex-1">{cue.text}{bilingual && cue.translation ? <span className="block text-[var(--muted)]">{cue.translation}</span> : null}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {STATES.map((s) => (
                <button key={s} type="button" data-screening-state={s} disabled={!current || busy}
                  className={`rounded px-1.5 py-0.5 text-[11px] ${String(current?.state ?? 'pending') === s ? 'bg-[var(--accent)] text-white' : 'border border-[var(--border)]'}`}
                  onClick={() => current && void setState(idOf(current), s)}>{x(`state${s.charAt(0).toUpperCase()}${s.slice(1)}`)}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium">
              {x('notes')} <span className="text-[var(--muted)]">{fmt(frameMs)}</span>
              {!comparing && current && playback && version &&
                <button type="button" data-screening-box-toggle="" aria-pressed={drawing || !!mark}
                  className="ml-auto rounded border border-[var(--border)] px-2 py-0.5 text-[11px] aria-pressed:bg-[var(--accent)] aria-pressed:text-white"
                  onClick={toggleDrawing} title={drawHint}>{drawing ? cancelLabel : mark ? clearLabel : drawLabel}</button>}
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px]">
              <input className="min-w-0 rounded border border-[var(--border)] bg-transparent px-1.5 py-1" placeholder={x('author')} value={author} onChange={(e) => setAuthor(e.target.value)} data-screening-author />
              {bindTime ? <span className="self-center font-mono text-[var(--muted)]">{fmt(frameMs)}</span>
                : <input className="min-w-0 rounded border border-[var(--border)] bg-transparent px-1.5 py-1" placeholder={x('frameMs')} value={manualMs} onChange={(e) => editDraft({manualMs: e.target.value})} data-screening-frame />}
            </div>
            <input className="min-w-0 rounded border border-[var(--border)] bg-transparent px-1.5 py-1 text-[11px]" placeholder={x('timeRange')} value={range} onChange={(e) => editDraft({range: e.target.value})} data-screening-range />
            <textarea className="min-w-0 rounded border border-[var(--border)] bg-transparent px-1.5 py-1 text-[11px] md:col-span-4" rows={2} placeholder={x('note')} value={note} onChange={(e) => editDraft({note: e.target.value})} data-screening-note />
            <button type="button" className="rounded bg-[var(--accent)] px-2 py-1 text-[11px] text-white" onClick={() => void addNote()} disabled={busy || drawing || !current || !note.trim()} data-screening-add-note>{x('addNote')}</button>
            <div className="min-h-16 min-w-0 flex-1 overflow-y-auto overflow-x-hidden rounded border border-[var(--border)] p-1.5 text-[11px]">
              {notes.map((n) => (
                <div key={String(n.id)} className="border-b border-[var(--border)] py-1 last:border-0">
                  <button type="button" className="block w-full min-w-0 text-left [overflow-wrap:anywhere]" data-screening-recall={n.id}
                    title={n.box ? showLabel : undefined}
                    onClick={() => { video.current?.pause(); seek(Number(n.frameMs ?? n.rangeMs?.[0] ?? 0)); }}>
                    <span className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--muted)]">
                      <span className="shrink-0 font-mono tabular-nums">{n.box ? '▣ ' : ''}{fmt(n.frameMs)}</span>
                      <span className="min-w-0 flex-1 truncate">{!n.author || n.author === '审片人' ? x('author') : String(n.author)}</span>
                      <span className="shrink-0">{stateLabel(n.state)}</span>
                    </span>
                    <span className="mt-1 block whitespace-pre-wrap text-[12px]">{String(n.note ?? '')}</span>
                  </button>
                  {canForward(current,n) && <button type="button" data-screening-refine-note={n.id}
                    className="mt-1 rounded border border-[var(--border)] px-2 py-1 text-[11px]" disabled={busy}
                    onClick={() => void forward(n)}>{refineLabel}</button>}
                </div>
              ))}
            </div>
          </div>
        </div>

        {sheet ? <pre className="max-h-24 overflow-auto rounded-lg border border-[var(--border)] p-2 text-[11px] whitespace-pre-wrap [overflow-wrap:anywhere]" data-screening-sheet>{sheet}</pre> : null}
        {(error || info) && <div className={`text-[12px] ${error ? 'text-red-400' : 'text-[var(--muted)]'}`}>{error || info}</div>}

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {onAiReview && <>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('clip')}><Sparkles size={12} />{x('aiClip')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('film')}>{x('aiFilm')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('selected')}>{x('aiSelected')}</button>
          <button type="button" className="rounded border border-[var(--border)] px-2 py-1 text-[11px]" onClick={() => ai('batch')}>{x('aiBatch')}</button>
          </>}
          <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[12px]" onClick={() => void makeSheet()} data-screening-sheet-btn><ClipboardList size={13} />{x('revisionSheet')}</button>
          {onIncremental && <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[12px]" onClick={() => void incremental()} data-screening-incremental><Download size={13} />{x('incremental')}</button>}
          <button type="button" className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] bg-[var(--accent)] text-white" onClick={onClose}><Check size={13} />{x('close')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
