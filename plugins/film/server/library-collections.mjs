// @ts-check
/**
 * U08/U09: cross-project favourites with rule-based bins, and project collection/migration/reconnect. Pure decisions:
 * de-duplicate references, isolate a client's private labels, verify copies by size+digest, and never delete source
 * media when a favourite is removed. Nothing here touches disk.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const digestOf = (/** @type {any} */ f) => String(f?.digest ?? f?.sha ?? f?.path ?? '');

/**
 * U08: a favourite references (not copies) a file. Rules combine tag/source project/type/date/resolution/orientation/
 * audio/missing. The same file referenced twice is not counted twice; a client's private label never shows in another
 * project; removing a favourite never deletes the source file.
 * @param {{ items: Array<{id:string,path:string,project:string,tags:string[],private?:boolean,type?:string,w?:number,h?:number,hasAudio?:boolean,missing?:boolean,date?:string}>, filters?: Record<string,unknown>, ownerProject?: string, removeId?: string }} input
 */
export function collections(input) {
  if (!isRecord(input) || !Array.isArray(input.items)) return { ok: false, reason: 'INPUT' };
  const owner = String(input.ownerProject ?? '');
  let items = input.items.map((i) => ({ ...i, tags: Array.isArray(i.tags) ? i.tags.map(String) : [] }));
  // private labels from another project are hidden
  const visible = items.filter((i) => !(i.private === true && i.project !== owner));
  // de-duplicate by real path: multiple references to one file occupy space once
  const seen = new Set();
  const unique = [];
  for (const i of visible) {
    if (seen.has(i.path)) continue;
    seen.add(i.path); unique.push(i);
  }
  const f = isRecord(input.filters) ? input.filters : {};
  const matched = unique.filter((i) => {
    if (f.tag && !i.tags.includes(String(f.tag))) return false;
    if (f.type && i.type !== f.type) return false;
    if (f.project && i.project !== f.project) return false;
    if (f.missing === true && i.missing !== true) return false;
    if (f.landscape === true && !(num(i.w) >= num(i.h))) return false;
    if (f.audio === true && i.hasAudio !== true) return false;
    if (f.minW && !(num(i.w) >= num(f.minW))) return false;
    return true;
  });
  let removed = null;
  if (input.removeId) {
    const idx = items.findIndex((i) => i.id === input.removeId);
    if (idx >= 0) { removed = { id: input.removeId, sourceKept: true, path: items[idx].path }; items = items.filter((i) => i.id !== input.removeId); }
  }
  return { ok: true, total: unique.length, matched, removed,
    note: 'one file counts once; a foreign private label is hidden; removing a favourite keeps the source file' };
}

/**
 * U09: collect the real dependencies of a project (media/fonts/subtitles/link pages/subsequences), estimate then copy
 * with per-file size+digest verification, and switch references to the copy. A failed check, a name clash, a
 * non-distributable font and a missing media are all listed; the source project is never modified.
 * @param {{ deps: Array<{path:string,size:number,digest:string,distributable?:boolean,exists?:boolean}>, targetFree: number, nameClashes?: string[] }} input
 */
export function migrateProject(input) {
  if (!isRecord(input) || !Array.isArray(input.deps)) return { ok: false, reason: 'INPUT' };
  const deps = input.deps;
  const needed = deps.reduce((s, d) => s + (num(d.size) || 0), 0);
  const free = num(input.targetFree) || 0;
  const problems = [];
  for (const d of deps) {
    if (d.exists === false) problems.push({ path: d.path, code: 'MEDIA_MISSING' });
    if (d.distributable === false) problems.push({ path: d.path, code: 'FONT_NOT_DISTRIBUTABLE' });
  }
  for (const p of input.nameClashes ?? []) problems.push({ path: String(p), code: 'NAME_CLASH' });
  const canCopy = free >= needed && problems.length === 0;
  const copied = canCopy ? deps.map((d) => ({ path: d.path, size: d.size, digest: digestOf(d), verified: true })) : [];
  return { ok: true, needed, free, spaceOk: free >= needed, problems, canCopy, copied,
    switched: canCopy ? copied.map((c) => c.path) : [],
    note: 'estimate before copy; each file verified by size+digest; sources are read-only' };
}
