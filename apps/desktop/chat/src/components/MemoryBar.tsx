/**
 * The chat's preview of BobbyFilm's own memory. Nothing here decides what is sent: the main process builds the
 * preview and checks the selection again when the message is sent. The page only shows and lets a person choose.
 */
import React from 'react';
import type { DesktopBridge, MemoryEntry, MemoryPreview } from '@/lib/desktop-bridge';

type Bridge = NonNullable<DesktopBridge['memory']>;

export function MemoryBar({ bridge, projectId, target, onPreview }: {
  bridge: Bridge | undefined;
  projectId: string;
  target: string;
  onPreview: (preview: MemoryPreview | null, ids: string[]) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<MemoryPreview | null>(null);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [entries, setEntries] = React.useState<MemoryEntry[]>([]);
  const [enabled, setEnabled] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState('');

  const refresh = React.useCallback(async () => {
    if (!bridge) return;
    try {
      const [list, next] = await Promise.all([
        bridge.list(),
        bridge.preview({ projectId, target, task: 'general' }),
      ]);
      setEntries(list.entries);
      setEnabled(list.enabled);
      setPreview(next);
      setPicked(next.entries.map((e) => e.id));
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [bridge, projectId, target]);

  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => { onPreview(preview, picked); }, [preview, picked, onPreview]);

  if (!bridge) return null;
  const toggle = (id: string) => setPicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));

  return (
    <div className="mb-1 rounded border border-[var(--border)] px-2 py-1 text-xs" data-memory-bar="1">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen(!open)} aria-label="本次记忆">
          本次记忆 {preview?.entries.length ?? 0} 条 · {target || '未选助手'}
        </button>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={enabled} onChange={(e) => { void bridge.setEnabled(e.target.checked).then(refresh); }} />
          启用记忆
        </label>
        {error && <span role="alert" className="text-[var(--danger)]">{error}</span>}
      </div>
      {open && (
        <div className="mt-1 max-h-48 overflow-auto">
          {(preview?.entries ?? []).map((e) => (
            <label key={e.id} className="flex items-start gap-2 py-1">
              <input type="checkbox" checked={picked.includes(e.id)} onChange={() => toggle(e.id)} />
              <span>{e.text}</span>
            </label>
          ))}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input aria-label="新偏好" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="记住这条（需本人确认）" />
            <button type="button" disabled={!draft.trim()} onClick={() => {
              void bridge.upsert({ id: `m-${Date.now()}`, scope: 'project', scopeId: projectId, category: 'general', taskKinds: [], key: `note.${Date.now()}`, value: draft.trim(), text: draft.trim(), sourceKind: 'user', enabled: true })
                .then(() => { setDraft(''); return refresh(); });
            }}>保存</button>
          </div>
          {entries.filter((e) => e.scope === 'project').map((e) => (
            <div key={e.id} className="flex justify-between py-1">
              <span className="truncate">{e.text}</span>
              <button type="button" onClick={() => { void bridge.remove(e.id, e.revision).then(refresh); }}>删除</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
