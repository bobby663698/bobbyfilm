/**
 * The chat's preview of BobbyFilm's own memory. Nothing here decides what is sent: the main process builds the
 * preview and checks the selection again when the message is sent. This bar is the ordinary person's way in:
 * switch memory on, authorise the assistant and service actually connected, bind this project's style profile,
 * confirm a preference from their own words, edit or disable one, and see exactly what this turn carries.
 */
import React from 'react';
import type { DesktopBridge, MemoryEntry, MemoryPreview } from '@/lib/desktop-bridge';
import { useT } from '@/i18n';
import { readUiPrefs, writeUiPrefs } from '@/lib/ui-prefs';

type Bridge = NonNullable<DesktopBridge['memory']>;

export function MemoryBar({ bridge, projectId, target, onPreview, onRemember }: {
  bridge: Bridge | undefined;
  projectId: string;
  target: string;
  onPreview: (preview: MemoryPreview | null, ids: string[]) => void;
  /** The user's own last message, offered as "remember this". The bar never reads model text. */
  onRemember?: () => string;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(() => readUiPrefs().memoryOpen === true);
  const [preview, setPreview] = React.useState<MemoryPreview | null>(null);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [entries, setEntries] = React.useState<MemoryEntry[]>([]);
  const [enabled, setEnabled] = React.useState(false);
  const [targets, setTargets] = React.useState<Record<string, { allowed: boolean; generation: number }>>({});
  const [bindings, setBindings] = React.useState<Record<string, string>>({});
  const [draft, setDraft] = React.useState('');
  const [profile, setProfile] = React.useState('');
  const [editing, setEditing] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState('');
  const [error, setError] = React.useState('');

  /* Ordinary chat sees only this project's own entries and its bound profile. The management section below
     asks for the whole list explicitly, and is the only place another project's private entry may be shown. */
  const refresh = React.useCallback(async () => {
    if (!bridge) return;
    try {
      const [list, all, settings, next] = await Promise.all([
        bridge.list({ projectId }),
        bridge.list({ projectId, manage: true }),
        bridge.settings(),
        bridge.preview({ projectId, target, task: 'general' }),
      ]);
      setEntries(all.entries);
      setEnabled(list.enabled);
      setTargets(settings.targets ?? {});
      setBindings(settings.bindings ?? {});
      setProfile(settings.bindings?.[projectId] ?? '');
      setPreview(next);
      setPicked(next.entries.map((e) => e.id));
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [bridge, projectId, target]);

  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => { onPreview(preview, picked); }, [preview, picked, onPreview]);

  if (!bridge) return null;
  const toggle = (id: string) => setPicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
  const act = (work: Promise<unknown>) => work.then(
    () => { setError(''); void refresh(); return true; },
    (e) => { setError(e instanceof Error ? e.message : String(e)); return false; },
  );
  const allowed = targets[target]?.allowed === true;

  /** Remember a line from the person's own message. Model text and captions never reach this call. */
  const remember = async (text: string) => {
    const line = text.trim().slice(0, 400);
    if (!line) return;
    const ok = await act(bridge.upsert({ id: `m-${Date.now()}`, scope: 'project', scopeId: projectId, category: 'general', taskKinds: [], key: `note.${Date.now()}`, value: line, text: line, sourceKind: 'user', enabled: true }));
    if (ok) setDraft('');
  };

  return (
    <div className="mb-1 rounded border border-[var(--border)] px-2 py-1 text-xs" data-memory-bar="1">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => { const next = !open; setOpen(next); writeUiPrefs({ memoryOpen: next }); }} aria-label={t('memory.title')} data-memory-open="1"
          title={target || t('memory.noAgent')}
          className="inline-flex items-center rounded px-1 hover:bg-[var(--bg-hover)]">
          {open ? '▾' : '▸'} {t('memory.title')} {preview?.entries.length ?? 0} {t('memory.count')}
        </button>
        {open && <label className="flex items-center gap-1">
          <input type="checkbox" checked={enabled} data-memory-enabled="1" onChange={(e) => act(bridge.setEnabled(e.target.checked))} />
          {t('memory.enable')}
        </label>}
        {error && <span role="alert" className="text-[var(--danger)]">{error}</span>}
      </div>
      {open && (
        <div className="mt-1 max-h-72 overflow-auto">
          <div className="py-1" data-memory-authorize="1">
            <div className="flex items-center gap-2">
              <span>{t('memory.authorize')}: {target || t('memory.noAgent')}</span>
              {allowed ? <span className="text-[var(--ok)]" data-memory-granted="1">{t('memory.granted')}</span> : null}
              <button type="button" data-memory-allow="1" onClick={() => act(bridge.allowTarget(target, true))} disabled={!target}>{t('memory.allow')}</button>
              {allowed ? <button type="button" data-memory-revoke="1" onClick={() => act(bridge.allowTarget(target, false))}>{t('memory.revoke')}</button> : null}
            </div>
            {!allowed ? <p className="opacity-70">{t('memory.needGrant')}</p> : null}
          </div>

          <div className="flex items-center gap-2 py-1" data-memory-profile="1">
            <input aria-label={t('memory.profile')} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder={t('memory.profileHint')} />
            <button type="button" data-memory-bind="1" disabled={!profile.trim()} onClick={() => act(bridge.bindProfile(projectId, profile.trim()))}>{t('memory.bind')}</button>
            {bindings[projectId] ? <button type="button" data-memory-unbind="1" onClick={() => { setProfile(''); act(bridge.bindProfile(projectId, '')); }}>{t('memory.unbind')}</button> : null}
          </div>

          <div className="py-1">
            <p className="opacity-70">{(preview?.entries ?? []).length ? t('memory.thisTurn') : t('memory.noneThisTurn')}</p>
            {(preview?.entries ?? []).map((e) => (
              <label key={e.id} className="flex items-start gap-2 py-1">
                <input type="checkbox" checked={picked.includes(e.id)} onChange={() => toggle(e.id)} />
                <span>{e.text}</span>
              </label>
            ))}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2" data-memory-add="1">
            <input aria-label={t('memory.new')} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('memory.newHint')} />
            <button type="button" data-memory-save="1" disabled={!draft.trim()} onClick={() => void remember(draft)}>{t('memory.save')}</button>
            {onRemember ? <button type="button" data-memory-remember="1" onClick={() => { remember(onRemember()); }}>{t('memory.rememberLast')}</button> : null}
          </div>

          <div className="mt-1" data-memory-manage="1">
            <p className="opacity-70">{t('memory.manage')}</p>
            {entries.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center gap-1 py-1" data-memory-entry={e.id}>
                {editing === e.id ? (
                  <>
                    <input aria-label={t('memory.edit')} value={editText} onChange={(ev) => setEditText(ev.target.value)} />
                    <button type="button" disabled={!editText.trim()} onClick={() => { void act(bridge.upsert({ ...e, text: editText.trim() }, e.revision)).then((ok) => { if (ok) setEditing(null); }); }}>{t('memory.saveEdit')}</button>
                    <button type="button" onClick={() => setEditing(null)}>{t('memory.cancelEdit')}</button>
                  </>
                ) : (
                  <>
                    <span className="truncate">{e.text}</span>
                    <span className="opacity-60">[{e.scope}{e.scopeId ? ` ${e.scopeId}` : ''}]</span>
                    <button type="button" onClick={() => { setEditing(e.id); setEditText(e.text); }}>{t('memory.edit')}</button>
                    <button type="button" onClick={() => act(bridge.upsert({ ...e, enabled: !e.enabled }, e.revision))}>{e.enabled ? t('memory.disable') : t('memory.enableEntry')}</button>
                    <button type="button" onClick={() => act(bridge.remove(e.id, e.revision))}>{t('memory.delete')}</button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
