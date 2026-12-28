/**
 * Independent screening window (batch 4 · 12): shares `.bobbyfilm/screening.json` with the editor.
 * Three quick filters map onto five internal states; notes keep author, source version, frame and range; a revision
 * sheet is generated from selected items; original/modified comparison exists only when two distinct versions are
 * present; incremental export only redoes changed or broken outputs.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ClipboardList, Columns2, Download, RefreshCw, X } from 'lucide-react';

import { useT } from 'bobbyfilm/editor/react';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'bobbyfilm/editor/ui';
import { filmApi } from '@bobbyfilm/film/page';

type Store = {
  filter: string;
  items: any[];
  notes: any[];
  visible: any[];
  selection?: string[];
};

const FILTERS = ['all', 'todo', 'working', 'done'] as const;
const STATES = ['pending', 'needsFix', 'fixing', 'recheck', 'approved'] as const;
const fmt = (ms: unknown) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const s = Math.round(n) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};

export function ScreeningWindow({ projectId, onClose, onIncremental }: {
  projectId: string;
  onClose: () => void;
  onIncremental?: (ids: string[]) => void;
}) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.screening.${key}`);
  const [store, setStore] = React.useState<Store | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');
  const [info, setInfo] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [note, setNote] = React.useState('');
  const [author, setAuthor] = React.useState('');
  const [frameMs, setFrameMs] = React.useState('');
  const [range, setRange] = React.useState('');
  const [sheet, setSheet] = React.useState('');

  const load = React.useCallback(async () => {
    setBusy(true); setError('');
    try {
      const got = await filmApi.screening(projectId);
      setStore(got as Store);
      setSelected(got.selection ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [projectId]);
  React.useEffect(() => { void load(); }, [load]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const post = async (body: Record<string, unknown>) => {
    const r = await filmApi.screeningPost(projectId, body);
    setInfo(x('saved'));
    return r;
  };
  const setFilter = async (filter: string) => {
    const r = await post({ action: 'filter', filter });
    setStore((s) => s ? { ...s, filter, visible: r.visible ?? s.visible } : s);
  };
  const setState = async (id: string, state: string) => {
    const r = await post({ action: 'state', id, state });
    setStore((s) => s ? { ...s, items: (s.items ?? []).map((it) => String(it.id) === String(id) ? r.item : it), visible: r.visible ?? s.visible } : s);
  };
  const persistSelection = async (ids: string[]) => {
    setSelected(ids);
    await post({ action: 'selection', ids });
  };
  const addNote = async () => {
    if (!note.trim() || selected.length === 0) { setError(x('noSelection')); return; }
    const [a, b] = range.split(',').map((v) => Number(v.trim()));
    await post({
      author: author.trim() || undefined,
      note: note.trim(),
      itemId: selected[0],
      frameMs: Number(frameMs) || 0,
      rangeMs: Number.isFinite(a) && Number.isFinite(b) && b > a ? [a, b] : null,
    });
    setNote(''); setFrameMs(''); setRange('');
    await load();
  };
  const makeSheet = async () => {
    const r = await post({ action: 'sheet', ids: selected });
    setSheet(String(r.sheet ?? ''));
  };
  const compare = async (item: any) => {
    const r = await post({ action: 'compare', original: item?.originalVersion, modified: item?.modifiedVersion, atMs: Number(frameMs) || 0 });
    setInfo(r.canCompare ? `${x('compare')}: ${fmt(r.atMs)} → ${fmt(r.mappedMs)}` : x('noCompare'));
  };
  const incremental = async () => {
    if (selected.length === 0) { setError(x('noSelection')); return; }
    const r = await post({ action: 'incremental', targets: (store?.items ?? []).filter((it) => selected.includes(String(it.id))) });
    setInfo(`${x('incremental')}: ${(r.targets ?? []).length}`);
    onIncremental?.(selected);
  };

  const items = store?.visible ?? [];
  const notes = store?.notes ?? [];
  const stateLabel = (state: string) => x(`state${state.charAt(0).toUpperCase()}${state.slice(1)}`);

  return createPortal(
    <div className={LARGE_DIALOG_BACKDROP} data-screening-window>
      <div className={`${LARGE_DIALOG_SURFACE} flex max-h-[88vh] w-[min(1060px,94vw)] flex-col gap-3 overflow-hidden p-5`}>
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

        <div className="min-h-[180px] flex-1 overflow-auto rounded-lg border border-[var(--border)]">
          {busy ? <div className="p-4 text-[12px] text-[var(--muted)]">{x('loading') ?? '…'}</div>
            : items.length === 0 ? <div className="p-4 text-[12px] text-[var(--muted)]">{x('empty')}</div>
              : <table className="w-full text-left text-[12px]">
                <thead className="sticky top-0 bg-[var(--surface)] text-[var(--muted)]">
                  <tr><th className="p-2" /><th className="p-2">{x('statePending')} / {x('results')}</th><th className="p-2">{x('frameMs')}</th><th className="p-2">{x('author')}</th><th className="p-2">{x('revisionSheet')}</th></tr>
                </thead>
                <tbody>
                  {items.map((it) => {
                    const id = String(it.id ?? '');
                    return (
                      <tr key={id} className="border-t border-[var(--border)]" data-screening-item={id}>
                        <td className="p-2"><input type="checkbox" checked={selected.includes(id)} onChange={() => void persistSelection(selected.includes(id) ? selected.filter((k) => k !== id) : [...selected, id])} /></td>
                        <td className="p-2">
                          <div className="font-medium">{String(it.title ?? it.file ?? id)}</div>
                          <div className="flex flex-wrap gap-1 pt-1">
                            {STATES.map((s) => (
                              <button key={s} type="button" data-screening-state={s}
                                className={`rounded px-1.5 py-0.5 text-[10px] ${String(it.state ?? 'pending') === s ? 'bg-[var(--accent)] text-white' : 'border border-[var(--border)]'}`}
                                onClick={() => void setState(id, s)}>{stateLabel(s)}</button>
                            ))}
                          </div>
                        </td>
                        <td className="p-2">{fmt(it.frameMs ?? it.rangeMs?.[0])}</td>
                        <td className="p-2">{String(it.author ?? '—')}</td>
                        <td className="p-2"><button type="button" className="rounded border border-[var(--border)] px-2 py-0.5" onClick={() => void compare(it)} title={x('compare')}><Columns2 size={12} /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>}
        </div>

        <div className="grid gap-2 rounded-lg border border-[var(--border)] p-3 md:grid-cols-4">
          <input className="rounded border border-[var(--border)] bg-transparent px-2 py-1 text-[12px]" placeholder={x('author')} value={author} onChange={(e) => setAuthor(e.target.value)} data-screening-author />
          <input className="rounded border border-[var(--border)] bg-transparent px-2 py-1 text-[12px]" placeholder={x('frameMs')} value={frameMs} onChange={(e) => setFrameMs(e.target.value)} data-screening-frame />
          <input className="rounded border border-[var(--border)] bg-transparent px-2 py-1 text-[12px]" placeholder={x('rangeMs')} value={range} onChange={(e) => setRange(e.target.value)} data-screening-range />
          <button type="button" className="rounded bg-[var(--accent)] px-3 py-1 text-[12px] text-white" onClick={() => void addNote()} data-screening-add-note>{x('addNote')}</button>
          <textarea className="rounded border border-[var(--border)] bg-transparent px-2 py-1 text-[12px] md:col-span-4" rows={2} placeholder={x('note')} value={note} onChange={(e) => setNote(e.target.value)} data-screening-note />
        </div>

        {notes.length > 0 ? (
          <div className="max-h-24 overflow-auto rounded-lg border border-[var(--border)] p-2 text-[12px]">
            {notes.slice(-6).map((n) => (
              <div key={String(n.id)} className="border-b border-[var(--border)] py-1 last:border-0">
                <span className="text-[var(--muted)]">{String(n.author ?? '')} · {fmt(n.frameMs)} · {String(n.state ?? '')}</span> {String(n.note ?? '')}
              </div>
            ))}
          </div>
        ) : null}

        {sheet ? <pre className="max-h-28 overflow-auto rounded-lg border border-[var(--border)] p-2 text-[11px] whitespace-pre-wrap" data-screening-sheet>{sheet}</pre> : null}
        {(error || info) && <div className={`text-[12px] ${error ? 'text-red-400' : 'text-[var(--muted)]'}`}>{error || info}</div>}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px]" onClick={() => void makeSheet()} data-screening-sheet-btn><ClipboardList size={13} />{x('revisionSheet')}</button>
          <button type="button" className="flex items-center gap-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px]" onClick={() => void incremental()} data-screening-incremental><Download size={13} />{x('incremental')}</button>
          <button type="button" className="flex items-center gap-1 rounded-md px-3 py-1.5 text-[12px] bg-[var(--accent)] text-white" onClick={onClose}><Check size={13} />{x('close')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
