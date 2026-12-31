// @ts-check
/**
 * Screening (第 4 批 12): one project's screening records shared between the editor and the independent screening
 * window. Five internal states map to three quick filters; notes keep their author, source version and result;
 * a revision sheet is made from the selected entries; original/modified comparison only exists when two versions
 * really are present; incremental export only redoes outputs whose version changed or that are broken, and a queued
 * job stays pinned to the version it was queued with.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, lstat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { inProject } from 'bobbyfilm/kernel/server/files';
import { transcriptPath, translationsOf } from 'bobbyfilm/kernel/server/transcripts';
import { writeAtomic } from 'bobbyfilm/kernel/server/atomic';

const FILE = '.bobbyfilm/screening.json';
export const SCREEN_STATES = /** @type {const} */ (['pending', 'needsFix', 'fixing', 'recheck', 'approved']);
export const SCREEN_FILTERS = /** @type {const} */ (['todo', 'working', 'done']);
/** Three quick filters → the five internal states (任务书：待审核=待审核+待复查，需返修=需返修+返修中，已通过=已通过). */
export const FILTER_STATES = /** @type {Record<string, readonly string[]>} */ ({
  todo: ['pending', 'recheck'],
  working: ['needsFix', 'fixing'],
  done: ['approved'],
});
const LABELS = /** @type {Record<string, string>} */ ({
  pending: '待审核', needsFix: '需返修', fixing: '返修中', recheck: '待复查', approved: '已通过',
  todo: '待审核', working: '需返修', done: '已通过',
});

/** @param {unknown} v @returns {v is Record<string, unknown>} */
/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (/** @type {unknown} */ v) => typeof v === 'string' ? v.trim() : '';
const ms = (/** @type {unknown} */ v) => Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0;

/** Resolve a quick filter or an exact state; anything else means all states. */
/** @param {unknown} value */
export function resolveFilter(value) {
  const key = text(value).toLowerCase();
  if (key in FILTER_STATES) return { filter: key, states: [...FILTER_STATES[key]], label: LABELS[key] };
  if (SCREEN_STATES.includes(/** @type {any} */ (key))) return { filter: key, states: [key], label: LABELS[key] };
  return { filter: 'all', states: [...SCREEN_STATES], label: '全部' };
}

/** Filter items by a quick filter or state; keep order and never mutate the input. */
/** @param {unknown} items @param {unknown} filter */
export function filterItems(items, filter) {
  const { states } = resolveFilter(filter);
  return (Array.isArray(items) ? items : []).filter((item) => states.includes(String(item?.state ?? 'pending')));
}

/** Add or update a note: project, film, version, time, author and result are kept with the item. */
/** @param {any} store @param {any} input */
export function upsertNote(store, input) {
  const id = text(input?.id) || `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const state = SCREEN_STATES.includes(/** @type {any} */ (input?.state)) ? input.state : 'needsFix';
  const body = text(input?.note) || text(input?.text) || text(input?.body) || text(input?.comment);
  const timeRaw = input?.frameMs ?? input?.timeMs ?? input?.time ?? input?.atMs ?? input?.positionMs;
  const range = Array.isArray(input?.rangeMs) && input.rangeMs.length === 2
    ? [ms(input.rangeMs[0]), ms(input.rangeMs[1])]
    : (Number.isFinite(Number(input?.startMs)) && Number.isFinite(Number(input?.endMs))
      ? [ms(input.startMs), ms(input.endMs)] : null);
  const note = {
    id,
    projectId: text(input?.projectId) || text(input?.project) || null,
    itemId: text(input?.itemId) || text(input?.filmId) || text(input?.film) || text(input?.targetId) || id,
    author: text(input?.author) || '审片人',
    sourceVersion: text(input?.sourceVersion) || text(input?.version) || text(input?.projectVersion) || null,
    state,
    result: text(input?.result) || text(input?.status) || null,
    note: body,
    at: Number.isFinite(Number(input?.at)) ? Number(input.at) : Date.now(),
    frameMs: ms(timeRaw),
    rangeMs: range,
    ...(isRecord(input?.box) ? { box: input.box } : {}),
  };
  /** @type {any[]} */
  const list = Array.isArray(store?.notes) ? /** @type {any[]} */ (store.notes).filter((n) => n?.id !== id) : [];
  list.push(note);
  return { ...(isRecord(store) ? store : {}), notes: list };
}
/** Whether a note carries the minimum fields needed for a real revision sheet. */
/** @param {unknown} input */
export function validNote(input) {
  if (!isRecord(input)) return false;
  const body = text(input.note) || text(input.text) || text(input.body) || text(input.comment);
  const item = text(input.itemId) || text(input.filmId) || text(input.film) || text(input.targetId);
  const time = input.frameMs ?? input.timeMs ?? input.time ?? input.atMs ?? input.positionMs;
  return Boolean(body && item && Number.isFinite(Number(time)) && Number(time) >= 0);
}

/** One readable revision sheet from the selected notes, with version, author, time and result. */
/** @param {any} store @param {any} [ids] */
export function revisionSheet(store, ids = null) {
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  const notes = (Array.isArray(store?.notes) ? /** @type {any[]} */ (store.notes) : [])
    .filter((n) => isRecord(n) && (!wanted || wanted.has(String(n.itemId)) || wanted.has(String(n.id))));
  const lines = ['返修单', `生成时间：${new Date().toISOString()}`, `条目数：${notes.length}`, ''];
  notes.forEach((n, i) => {
    lines.push(`${i + 1}. [${LABELS[n.state] ?? n.state}] ${n.itemId}  ${n.rangeMs ? `${(n.rangeMs[0] / 1000).toFixed(2)}s–${(n.rangeMs[1] / 1000).toFixed(2)}s` : `${(n.frameMs / 1000).toFixed(2)}s`}`);
    lines.push(`   项目：${n.projectId ?? '当前项目'}　来源版本：${n.sourceVersion ?? '未记录'}　作者：${n.author}　处理结果：${n.result ?? '未处理'}`);
    if (n.note) lines.push(`   意见：${n.note}`);
  });
  return lines.join('\n') + '\n';
}

const anchorsOf = (/** @type {any} */ v) => (/** @type {any[]} */ (Array.isArray(v?.anchors) ? v.anchors : []))
  .filter(isRecord)
  .map((x) => ({ atMs: ms(x.atMs), label: text(x.label) || text(x.id), actionStartMs: ms(x.actionStartMs), actionEndMs: ms(x.actionEndMs) }))
  .filter((x) => x.label && x.atMs >= 0)
  .sort((x, y) => x.atMs - y.atMs);

/**
 * Original/modified comparison exists only when two distinct versions are present.
 * When both versions carry labelled action anchors (or deletion spans), align by the matching action
 * instead of only scaling by total duration; otherwise fall back to proportional mapping.
 */
/** @param {unknown} original @param {unknown} modified */
export function compareVersions(original, modified) {
  const a = isRecord(original) ? original : null;
  const b = isRecord(modified) ? modified : null;
  if (!a || !b || !text(a.id) || !text(b.id) || text(a.id) === text(b.id)) {
    return {
      canCompare: false, reason: 'single-version', original: a, modified: b, alignment: 'none',
      mapPosition: (/** @type {number} */ atMs) => ms(atMs),
    };
  }
  const ad = ms(a.durationMs), bd = ms(b.durationMs);
  const aa = anchorsOf(a), ba = anchorsOf(b);
  const byLabel = new Map(ba.map((x) => [x.label, x]));
  /** @type {{ from: (typeof aa)[number], to: (typeof ba)[number] }[]} */
  const pairs = [];
  for (const x of aa) { const to = byLabel.get(x.label); if (to) pairs.push({ from: x, to }); }
  const deletedA = Array.isArray(a.deletedSpans) ? a.deletedSpans : [];
  const deletedB = Array.isArray(b.deletedSpans) ? b.deletedSpans : [];
  const useAnchors = pairs.length >= 2;
  const useDeletions = !useAnchors && (deletedA.length > 0 || deletedB.length > 0);
  const shiftSpans = (/** @type {any[]} */ spans) => spans
    .map((s) => Array.isArray(s) ? [ms(s[0]), ms(s[1])] : [ms(s?.startMs), ms(s?.endMs)])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && y > x)
    .sort((x, y) => x[0] - y[0]);
  return {
    canCompare: true,
    original: a,
    modified: b,
    alignment: useAnchors ? 'anchors' : useDeletions ? 'deleted-spans' : (ad === bd ? 'identity' : 'proportional'),
    anchorPairs: pairs,
    mapPosition: (/** @type {number} */ atMs) => {
      const t = ms(atMs);
      if (useAnchors) {
        let prev = pairs[0], next = pairs.at(-1);
        for (let i = 0; i < pairs.length; i++) {
          if (pairs[i].from.atMs <= t) prev = pairs[i];
          if (pairs[i].from.atMs >= t) { next = pairs[i]; break; }
        }
        if (!prev || !next) return Math.min(bd, t);
        if (prev === next && t >= prev.from.atMs) {
          const w = prev.from.actionEndMs - prev.from.actionStartMs;
          if (w > 0 && t <= prev.from.actionEndMs) {
            const rel = clamp01((t - prev.from.actionStartMs) / w);
            return Math.min(bd, Math.round(prev.to.actionStartMs + rel * Math.max(1, prev.to.actionEndMs - prev.to.actionStartMs)));
          }
          return Math.min(bd, Math.round(prev.to.atMs + (t - prev.from.atMs)));
        }
        if (prev.from.atMs === next.from.atMs) return Math.min(bd, next.to.atMs);
        const rel = clamp01((t - prev.from.atMs) / Math.max(1, next.from.atMs - prev.from.atMs));
        return Math.min(bd, Math.round(prev.to.atMs + rel * (next.to.atMs - prev.to.atMs)));
      }
      if (useDeletions) {
        const spans = [...shiftSpans(deletedA), ...shiftSpans(deletedB)].sort((x, y) => x[0] - y[0]);
        /** @type {number[][]} */
        const merged = [];
        for (const [x, y] of spans) {
          const last = merged.at(-1);
          if (last && x <= last[1]) last[1] = Math.max(last[1], y);
          else merged.push([x, y]);
        }
        const removed = merged.reduce((n, [x, y]) => n + (t >= y ? y - x : t > x ? t - x : 0), 0);
        return Math.min(bd, Math.max(0, Math.round(t - removed)));
      }
      if (!ad || !bd || ad === bd) return Math.min(bd || t, t);
      return Math.min(bd, Math.round(t * bd / ad));
    },
  };
}
const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x));

/** Choose which outputs need to be redone: changed version, broken output, or no output yet. */
/** @param {unknown} targets @param {unknown} [made] */
export function incrementalTargets(targets, made = []) {
  const done = new Map((Array.isArray(made) ? made : []).filter(isRecord).map((m) => [String(m.id ?? m.targetId), m]));
  /** @type {{ id: string, version: string, reason: string }[]} */
  const out = [];
  const seen = new Set();
  for (const t of (Array.isArray(targets) ? targets : []).filter(isRecord)) {
    const id = String(t.id ?? t.targetId ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const prev = done.get(id);
    const version = text(t.version) || text(t.versionHash) || '';
    const broken = prev && (prev.status === 'failed' || prev.status === 'broken' || prev.missing === true);
    if (!prev || broken || (version && prev.version !== version)) out.push({ id, version, reason: !prev ? 'new' : broken ? 'broken' : 'changed' });
  }
  return out;
}

/** Pin a queued job to its version at queue time, so later edits cannot change what it exports. */
/** @param {unknown} job @param {unknown} currentVersion */
export function pinQueueVersion(job, currentVersion) {
  /** @type {Record<string, any>} */
  const base = isRecord(job) ? job : {};
  return { ...base, queuedVersion: text(base.queuedVersion) || text(currentVersion) || null };
}

/** Read the saved evidence-only host review suggestions bound to this project's screening entry. */
/** @param {string} root */
export async function readReviewSuggestions(root) {
  try {
    const raw = JSON.parse(await readFile(join(root, 'host-autocut.json'), 'utf8'));
    const rec = raw?.result?.['review-suggestions'] ?? (raw?.stage === 'review-suggestions' ? raw.result : null);
    if (!isRecord(rec)) return null;
    return {
      project: rec.project ?? null, media: rec.media ?? null, sha256: rec.sha256 ?? null,
      transcriptSha256: rec.transcriptSha256 ?? null, transcriptBinding: rec.transcriptBinding ?? 'none',
      timeline: rec.timeline ?? 'seconds_on_input', precision: rec.precision ?? 'none',
      allowAutoCut: false, pointWords: rec.pointWords ?? 0, coverage: rec.coverage ?? {},
      items: Array.isArray(rec.items) ? rec.items : [],
      cueLayout: Array.isArray(rec.cueLayout) ? rec.cueLayout : [],
      protection: rec.protection ?? null, savedAt: raw.savedAt ?? null,
    };
  } catch { return null; }
}

/** Read the project's screening store. */
/** @param {string} root @returns {Promise<Record<string, any>>} */
export async function readScreening(root) {
  try {
    const raw = JSON.parse(await readFile(join(root, FILE), 'utf8'));
    return isRecord(raw) ? { filter: 'all', notes: [], ...raw } : { filter: 'all', notes: [] };
  } catch { return { filter: 'all', notes: [] }; }
}

/** Write the project's screening store atomically. */
/** @param {string} root @param {any} store */
export async function writeScreening(root, store) {
  const file = join(root, FILE);
  await mkdir(join(root, '.bobbyfilm'), { recursive: true });
  await writeAtomic(file, JSON.stringify(store, null, 2) + '\n');
  return store;
}

/** @typedef {{project:string,jobs:any[],captions?:()=>Promise<readonly any[]>}} ScreeningContext */

/**
 * Caption edits can leave the HTML unchanged. Include declared tracks and, when no track is
 * declared, the media transcripts and translations used by the export reader. An ambiguous
 * path only disables borrowed cues, never playback, notes or the original approval.
 * @param {string} root
 */
async function captionMtime(root) {
  const path = join(root, 'bobbyfilm.html');
  const film = await readFile(path, 'utf8');
  const declared = new Set(/** @type {string[]} */ ([]));
  const media = new Set(/** @type {string[]} */ ([]));
  for (const match of film.matchAll(/<(track|video|audio)\b/gi)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = film.indexOf('>', start);
    if (end < 0) return Infinity;
    const attributes = film.slice(start, end);
    const sources = [...attributes.matchAll(/(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi)];
    if (sources.length !== 1) return Infinity;
    const src = sources[0][1] ?? sources[0][2] ?? sources[0][3];
    if (!src || /&(?:#\w+|\w+);/i.test(src) || attributes.includes('<')) return Infinity;
    if (match[1].toLowerCase() === 'track') {
      if (!/\.(vtt|srt)$/i.test(src)) return Infinity;
      declared.add(src);
    } else media.add(src.split('#')[0]);
  }
  let modified = (await lstat(path)).mtimeMs;
  if (!declared.size) {
    for (const src of media) {
      const rel = transcriptPath(src);
      const file = inProject(root, rel);
      if (!file) return Infinity;
      const st = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
      if (!st) continue;
      if (!st.isFile()) return Infinity;
      modified = Math.max(modified, st.mtimeMs);
      for (const language of await translationsOf(root, src)) declared.add(transcriptPath(src, language));
    }
  }
  for (const rel of declared) {
    const file = inProject(root, rel);
    if (!file) return Infinity;
    const st = await lstat(file);
    if (!st.isFile() || !st.size) return Infinity;
    modified = Math.max(modified, st.mtimeMs);
  }
  return modified;
}

/** Re-identify the file at serve time, using the same version as notes and approvals. @param {any} job */
export async function screeningVersion(job) {
  const file = job.outputs?.[0] ?? job.out;
  if (typeof file !== 'string' || !isAbsolute(file) || /^(?:\\\\|\/\/)|\0/.test(file) ||
    !/\.(?:mp4|mov|webm|m4v|mkv)$/i.test(file) || file.split(/[\\/]/).includes('..')) return null;
  const info = await lstat(file, { bigint: true }).catch(() => null);
  if (!info?.isFile() || !info.ino || info.size <= 0n || (job.bytes > 0 && Number(info.size) !== job.bytes)) return null;
  const version = createHash('sha256').update(JSON.stringify([job.project, job.id, file, job.at, job.finishedAt,
    String(info.dev), String(info.ino), String(info.size), String(info.mtimeNs), String(info.ctimeNs)])).digest('hex');
  return version;
}

/** @param {string} root */
export async function screeningTimeline(root) {
  const film = await readFile(join(root, 'bobbyfilm.html'));
  return createHash('sha256').update(film).digest('hex');
}

/** Only server-side queue jobs can name a file. Never return the path or make a stale approval playable.
 * @param {string} root @param {any} saved @param {ScreeningContext} source */
async function registered(root, saved, source, checkCaptions = false) {
  const old = /** @type {any[]} */ (Array.isArray(saved.items) ? saved.items : []);
  const items = old.filter(item => item?.registeredExport !== true);
  const known = new Map(old.filter(item => item?.registeredExport === true).map(item => [item.id, item]));
  const seen = new Set();
  const modified = checkCaptions && source.jobs.length
    ? await captionMtime(root).catch(() => Infinity) : Infinity;
  const timeline = Number.isFinite(modified) && source.jobs.some(job => job?.screeningTimeline)
    ? await screeningTimeline(root).catch(() => null) : null;
  for (const job of source.jobs) {
    if (job?.project !== source.project || job.status !== 'done' || job.kind !== 'video' ||
        typeof job.id !== 'string' || !/^[\w-]{1,128}$/.test(job.id) || seen.has(job.id)) continue;
    seen.add(job.id);
    const file = job.outputs?.[0] ?? job.out;
    const version = await screeningVersion(job);
    if (!version || ((job.previousSession || job.screeningVersion) && job.screeningVersion !== version)) continue;
    const id = 'export:' + job.id + ':' + version;
    const prior = known.get(id);
    known.delete(id);
    const state = prior?.version === version && prior?.outputId === job.id ? prior.state : 'pending';
    const full = !job.ask?.range && !job.ask?.ranges && !job.ask?.clip && modified <= job.at;
    const matches = !job.screeningTimeline || timeline === job.screeningTimeline;
    items.push({ id, registeredExport: true, outputId: job.id, title: basename(file), state, version,
      // Never put the current whole-film transcript on a different range or a later edit.
      canRefine: Boolean(full && job.screeningTimeline && timeline && matches), useProjectCues: full && matches });
  }
  // The original records survive later saves, but cannot be selected as the replacement's approval.
  return { items, history: [...known.values()] };
}

/** FilmSubtitleCue times are milliseconds even during the first second. @param {readonly any[]} values */
function screeningCues(values) {
  return values.flatMap((cue, i) => {
    if (!Number.isFinite(cue?.startMs) || !Number.isFinite(cue?.durMs) || cue.durMs <= 0 || !text(cue.text)) return [];
    const translation = text(cue.translation) || Object.values(cue.alt ?? {}).map(text).find(Boolean);
    return [{ id: 'cue-' + i, startMs: ms(cue.startMs), endMs: ms(cue.startMs + cue.durMs), text: cue.text,
      ...(translation ? { translation } : {}) }];
  });
}

/**
 * Screening route: GET reads the store (with optional `?filter=`), POST saves a note or asks for the revision sheet.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 * @param {string} root @param {string} rest @param {(req: import('node:http').IncomingMessage) => Promise<any>} readJson
 * @param {ScreeningContext} [source]
 */
export async function screeningRoute(req, res, root, rest, readJson, source) {
  if (rest !== 'screening' && !rest.startsWith('screening/')) return false;
  /** @param {number} status @param {unknown} data */
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const store = await readScreening(root);
  const cues = req.method === 'GET' ? await source?.captions?.().then(screeningCues).catch(() => undefined) : undefined;
  const linked = source ? await registered(root, store, source, req.method !== 'GET' || !source.captions || cues !== undefined) : null;
  if (linked) store.items = linked.items;
  const persist = (/** @type {any} */ next) => writeScreening(root, linked ? { ...next, items: [...next.items, ...linked.history] } : next);
  if (req.method === 'GET') {
    const filter = url.searchParams.get('filter') ?? store.filter;
    send(200, { ...store, filter, visible: filterItems(store.items ?? [], filter), suggestions: await readReviewSuggestions(root), cues });
    return true;
  }
  if (req.method === 'POST') {
    const body = await readJson(req) ?? {};
    if (body.action === 'suggestions') {
      send(200, { ok: true, suggestions: await readReviewSuggestions(root) });
      return true;
    }
    if (body.action === 'sheet') {
      send(200, { ok: true, sheet: revisionSheet(store, body.ids) });
      return true;
    }
    if (body.action === 'filter') {
      store.filter = text(body.filter) || 'all';
      await persist(store);
      send(200, { ok: true, filter: store.filter, visible: filterItems(store.items ?? [], store.filter) });
      return true;
    }
    if (body.action === 'state') {
      const id = text(body.id);
      const state = SCREEN_STATES.includes(/** @type {any} */ (text(body.state))) ? text(body.state) : null;
      const item = (/** @type {any[]} */ (store.items ?? [])).find((x) => String(x.id) === id);
      if (!item || !state) { send(422, { ok: false, error: 'unknown item or state' }); return true; }
      item.state = state;
      await persist(store);
      send(200, { ok: true, item, visible: filterItems(store.items ?? [], store.filter) });
      return true;
    }
    if (body.action === 'selection') {
      store.selection = Array.isArray(body.ids) ? body.ids.map(String) : [];
      store.rangeMs = Array.isArray(body.rangeMs) && body.rangeMs.length === 2 ? [ms(body.rangeMs[0]), ms(body.rangeMs[1])] : null;
      await persist(store);
      send(200, { ok: true, selection: store.selection, rangeMs: store.rangeMs, targets: incrementalTargets((/** @type {any[]} */ (store.items ?? [])).filter((x) => store.selection.includes(String(x.id))), store.made ?? []) });
      return true;
    }
    if (body.action === 'compare') {
      const compared = compareVersions(body.original ?? null, body.modified ?? null);
      const { mapPosition, ...rest } = compared;
      const atMs = Number(body.atMs);
      send(200, { ok: true, ...rest, ...(Number.isFinite(atMs) ? { atMs, mappedMs: mapPosition(atMs) } : {}) });
      return true;
    }
    if (body.action === 'incremental') {
      const made = Array.isArray(body.made) ? body.made : store.made ?? [];
      send(200, { ok: true, targets: incrementalTargets(Array.isArray(body.targets) ? body.targets : store.items ?? [], made) });
      return true;
    }
    if (body.note || body.text || body.filmId) {
      const input = isRecord(body.note) ? body.note : body;
      if (!validNote(input)) {
        send(422, { ok: false, error: 'a note needs text, film/item id and a non-negative timecode' });
        return true;
      }
      const itemId = text(input?.itemId) || text(input?.filmId);
      const current = linked?.items.find(item => item?.id === itemId);
      if (linked && itemId.startsWith('export:') && !current) {
        send(409, { ok: false, error: 'export changed' }); return true;
      }
      const next = upsertNote(store, {
        ...input,
        projectId: input.projectId ?? store.projectId ?? null,
        sourceVersion: (current?.registeredExport ? current.version : undefined) ?? input.sourceVersion ?? store.version ?? input.version ?? null,
      });
      await persist(next);
      send(200, { ok: true, note: next.notes.at(-1) });
      return true;
    }
  }
  send(400, { ok: false, error: 'unknown screening action' });
  return true;
}
