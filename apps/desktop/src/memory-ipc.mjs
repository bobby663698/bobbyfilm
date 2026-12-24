// @ts-check
/**
 * The desktop bridge for the product's own AI memory. Every action is checked against the calling window and
 * the owner the main process assigned it; a page cannot name another person's identity or read their entries.
 * Previews are short-lived and tied to the window, owner, project, target, task and permission generation.
 */
import { randomUUID } from 'node:crypto';
import { createMemoryStore } from './memory-store.mjs';
import { selectMemory, memoryBlock } from './memory-select.mjs';

const PREVIEW_TTL = 5 * 60 * 1000;

/**
 * @param {{ dataDir: string, fromPage: (event: any) => boolean, now?: () => number,
 *   ownerOf?: (event: any) => string, log?: (line: string) => void }} options
 */
export function registerMemoryIpc({ dataDir, fromPage, now: clock = () => Date.now(), ownerOf = () => 'local-machine', log = () => {} }) {
  const store = createMemoryStore({ dataDir, now: clock, log });
  /** @type {Map<string, any>} previewId → record */
  const previews = new Map();
  /** @type {Map<string, string>} previewId → webContents id that made it */
  const previewOwner = new Map();

  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const owner = (event) => ownerOf(event) || store.localOwnerId;
  const id = (v) => (typeof v === 'string' && v ? v.slice(0, 300) : '');

  /** @param {any} event @param {any} opts */
  const list = (event, opts) => {
    const o = owner(event);
    const snap = store.snapshot(o);
    const projectId = id(opts?.projectId);
    /* Ordinary chat may only read this person's entries for the current project and its bound profile.
       Everything else (another project's private entries, other profiles) is visible only in the management
       view, which asks for it explicitly. The page cannot widen its own scope by naming a project. */
    const manage = opts?.manage === true;
    let entries = snap.entries;
    if (!manage && projectId) {
      const profileId = snap.bindings[projectId] ?? '';
      entries = snap.entries.filter((e) => e.scope === 'general'
        || (e.scope === 'project' && e.scopeId === projectId)
        || (e.scope === 'profile' && profileId && e.scopeId === profileId));
    }
    return { enabled: snap.enabled, targets: snap.targets, bindings: snap.bindings, entries, revision: snap.revision };
  };
  /** @param {any} event @param {any} opts */
  const preview = (event, opts) => {
    const o = owner(event);
    const snap = store.snapshot(o);
    const target = id(opts?.target);
    const projectId = id(opts?.projectId);
    const task = id(opts?.task);
    const result = selectMemory({
      ownerId: o, enabled: snap.enabled, projectId, task, target,
      profileId: snap.bindings[projectId] ?? '',
      allowedTargets: snap.targets,
      override: opts?.override && typeof opts.override === 'object' ? opts.override : {},
      appliesTo: opts?.appliesTo && typeof opts.appliesTo === 'object' ? opts.appliesTo : {},
      entries: snap.entries,
    });
    const previewId = `mp-${randomUUID()}`;
    const record = {
      previewId, owner: o, target, projectId, task,
      revision: snap.revision, generation: snap.targets[target]?.generation ?? 0,
      entries: result.entries, skipped: result.skipped, chars: result.chars,
      block: memoryBlock(result), createdAt: clock(),
    };
    previews.set(previewId, record);
    previewOwner.set(previewId, event.sender.id);
    for (const [key, value] of previews) if (clock() - value.createdAt > PREVIEW_TTL) { previews.delete(key); previewOwner.delete(key); }
    return { previewId, entries: record.entries, skipped: result.skipped, chars: result.chars, block: record.block, generation: record.generation };
  };
  /** @param {any} event @param {any} opts */
  const consume = (event, opts) => {
    const previewId = id(opts?.previewId);
    let record = previews.get(previewId);
    if (record && clock() - record.createdAt > PREVIEW_TTL) { previews.delete(previewId); previewOwner.delete(previewId); record = null; }
    if (!record) fail('PREVIEW_EXPIRED', 'the memory preview is no longer available');
    if (previewOwner.get(previewId) !== event.sender.id || record.owner !== owner(event)) fail('NO_PERMISSION', 'this preview belongs to another window');
    const snap = store.snapshot(record.owner);
    if (snap.revision !== record.revision || (snap.targets[record.target]?.generation ?? 0) !== record.generation) fail('PREVIEW_STALE', 'permissions or preferences changed; preview again');
    const picked = Array.isArray(opts?.ids) ? opts.ids.slice(0, 64).map(id) : [];
    const entries = record.entries.filter((e) => picked.includes(e.id));
    const chosen = opts?.clear === true ? [] : entries;
    const block = memoryBlock({ entries: chosen });
    /* a preview is used once: a later send cannot silently attach the same block again */
    previews.delete(previewId);
    previewOwner.delete(previewId);
    return { block, ids: chosen.map((e) => e.id), generation: record.generation };
  };

  return {
    store,
    /** Register all channels; returns a function to remove them. */
    register(handle) {
      const off = [];
      off.push(handle('desktop:memory:list', (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return list(event, opts); }));
      off.push(handle('desktop:memory:settings', (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return store.settings(owner(event)); }));
      off.push(handle('desktop:memory:set-enabled', async (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); await store.setEnabled(owner(event), opts?.enabled === true); return store.settings(owner(event)); }));
      off.push(handle('desktop:memory:upsert', async (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return store.upsert(owner(event), opts?.entry, opts?.revision); }));
      off.push(handle('desktop:memory:remove', async (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return store.remove(owner(event), id(opts?.id), Number(opts?.revision)); }));
      off.push(handle('desktop:memory:bind-profile', async (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return store.bindProfile(owner(event), id(opts?.projectId), id(opts?.profileId)); }));
      off.push(handle('desktop:memory:allow-target', async (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return store.allowTarget(owner(event), id(opts?.target), opts?.allowed === true); }));
      off.push(handle('desktop:memory:preview', (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return preview(event, opts); }));
      off.push(handle('desktop:memory:consume', (event, opts) => { if (!fromPage(event)) fail('NO_PERMISSION', 'not the window page'); return consume(event, opts); }));
      return () => off.forEach((f) => f());
    },
  };
}
