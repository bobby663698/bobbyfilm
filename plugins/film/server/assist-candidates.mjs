// @ts-check
/**
 * A05/A08/A09/A10: a shot list (target span + candidates + dependencies) that can be ticked, applied per item or as a
 * batch, reviewed, and delivered in bulk. Every change still goes through the same editor write path (applyOps) and the
 * same protections as a single controlled edit: the host voice, other tracks, captions and locked tracks are untouched.
 * A cancelled item leaves the others aligned; a conflict recomputes only the affected item; a changed version sends
 * an approval back to pending. This module decides; it writes nothing to disk.
 */
import { randomBytes } from 'node:crypto';
import { applyOps } from './ops.mjs';
import { levelAt } from '../lib/film-doc.mjs';

const id = (/** @type {any} */ prefix) => `${prefix}-${randomBytes(5).toString('hex')}`;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * A08: build a candidate project from an explicit shot list. Only the spans the caller kept, the chosen take and the
 * locked tracks are used; a shot with no filling material keeps the person (the host) as-is. Nothing is invented.
 * @param {{ projectId: string, baseRev: string, doc: any, shots: any[], fps?: number }} input
 */
export function buildDraft(input) {
  if (!input || !isRecord(input.doc) || !Array.isArray(input.shots)) throw Object.assign(new Error('input'), { code: 'INPUT_MISSING' });
  const fps = num(input.fps) || 30;
  const shots = /** @type {Array<Record<string, any>>} */ (input.shots.map((/** @type {any} */ s) => {
    if (!isRecord(s)) return null;
    const span = Array.isArray(s.filmMs) ? s.filmMs.map(num) : [];
    if (span.length !== 2 || !(span[1] > span[0])) return null;
    return {
      shotId: typeof s.shotId === 'string' ? s.shotId : id('shot'),
      filmMs: span,
      reason: typeof s.reason === 'string' ? s.reason : '',
      source: isRecord(s.source) ? { src: String(s.source.src ?? ''), sourceMs: Array.isArray(s.source.sourceMs) ? s.source.sourceMs.map(num) : [] } : null,
      take: typeof s.take === 'string' ? s.take : '',
      locked: s.locked === true,
    };
  }).filter(Boolean));
  /* a shot list with no usable span is legal: the draft is the original film, still editable */
  const items = shots.map((/** @type {any} */ s) => ({
    ...s,
    // no filling source -> the host picture stays; there is no fake overlay
    candidate: s.source && s.source.src && s.source.sourceMs.length === 2 && s.source.sourceMs[1] > s.source.sourceMs[0]
      ? { src: s.source.src, sourceMs: s.source.sourceMs } : null,
    selected: false,
    state: 'pending',
  }));
  return {
    projectId: String(input.projectId ?? ''), baseRev: String(input.baseRev ?? ''), fps,
    draftId: id('draft'), kind: 'candidate', doc: structuredClone(input.doc),
    shots: items,
    note: '每个镜头都保留原素材链接，原工程仍可继续编辑',
  };
}

/**
 * A05: apply one or more shots. Only the chosen items change; a cancelled item is skipped and the others stay aligned.
 * A conflict on one item leaves the rest applied and reports only that item.
 * @param {any} draft @param {string[]} shotIds
 */
export function applyShots(draft, shotIds) {
  const wanted = new Set(shotIds);
  const chosen = draft.shots.filter((/** @type {any} */ s) => wanted.has(s.shotId) && s.candidate && !s.locked);
  const skipped = draft.shots.filter((/** @type {any} */ s) => wanted.has(s.shotId) && (!s.candidate || s.locked)).map((/** @type {any} */ s) => ({
    shotId: s.shotId, reason: s.locked ? 'LOCKED_TRACK' : 'NO_FILL_SOURCE',
  }));
  let doc = structuredClone(draft.doc);
  const /** @type {any[]} */ applied = [];
  const conflicts = [];
  for (const s of chosen) {
    const overlayId = id('overlay');
    const [a, b] = s.filmMs;
    const [s0, s1] = s.candidate.sourceMs;
    const ops = [{ op: 'insert', track: { insert: 1 }, at: a / 1000,
      clip: { id: overlayId, src: s.candidate.src, time: [s0 / 1000, Math.min(s1, s0 + (b - a)) / 1000], volume: 0 } }];
    try { doc = applyOps(doc, /** @type {any} */ (ops)); applied.push(shotIdOf(s, overlayId)); }
    catch { conflicts.push({ shotId: s.shotId, reason: 'EDIT_CONFLICT' }); }
  }
  return { doc, applied, skipped, conflicts, shots: draft.shots.map((/** @type {any} */ s) => {
    const next = { ...s };
    if (applied.some((a) => a.shotId === s.shotId)) next.state = 'applied';
    return next;
  }) };
}
const shotIdOf = (/** @type {any} */ s, /** @type {any} */ overlayId) => ({ shotId: s.shotId, overlayId });

/**
 * A09: a rework binds one review issue to a film version and a span, and may change only the named properties.
 * Changes outside the span or to a property not allowed are refused; only the affected checks are refreshed.
 *
 * A volume rework MUST touch only the requested span. A whole-clip `set volume` would make "lower this one line"
 * silence the entire 10-second clip, so volume becomes a reversible volumeKeys envelope: the original level is held
 * before and after the span, the new level only inside it. A field that cannot be applied locally (it has no envelope
 * form) is refused with NEEDS_SPLIT rather than silently changing the whole clip. A stale base version, a missing
 * clip or a locked target is refused.
 *
 * @param {{ version: string, baseRev?: string, expectedRev?: unknown, filmMs: [number, number], allow: string[], change: { clip: string, field: string, value: any }, doc?: any, clipInfo?: { at:number, time:[number,number], srcIn:number, srcOut:number, locked?:boolean, volumeKeys?:any[], volume?:number, speed?:number } }} issue
 */
export function rework(issue) {
  if (!isRecord(issue) || !Array.isArray(issue.filmMs) || issue.filmMs.length !== 2
      || !(num(issue.filmMs[0]) >= 0) || !(num(issue.filmMs[1]) > num(issue.filmMs[0]))) return { ok: false, reason: 'BAD_RANGE' };
  const allow = Array.isArray(issue.allow) ? issue.allow.map(String) : [];
  /** @type {any} */
  const change = isRecord(issue.change) ? issue.change : {};
  const field = String(change.field ?? '');
  if (!allow.includes(field)) return { ok: false, reason: 'FIELD_NOT_ALLOWED', field };
  const clip = String(change.clip ?? '');
  if (!clip) return { ok: false, reason: 'NO_CLIP' };

  // version binding: a rework applied to a stale base is refused, never silently merged
  if (isRecord(issue.expectedRev) && issue.baseRev !== undefined && String(issue.baseRev) !== String(issue.expectedRev)) {
    return { ok: false, reason: 'STALE_VERSION', baseRev: String(issue.baseRev), expectedRev: String(issue.expectedRev) };
  }

  // Find the target clip's real geometry so the film span can be mapped to the clip's own file time.
  const info = locateClip(issue, clip);
  if (info?.locked) return { ok: false, reason: 'LOCKED_TRACK', clip };
  const [loMs, hiMs] = issue.filmMs.map(num);
  const at = info ? num(info.at) : 0;
  const time = info && Array.isArray(info.time) && info.time.length === 2 ? info.time.map(num) : [0, Infinity];
  const speed = info ? (num(info.speed) || 1) : 1;
  // film time -> this clip's file time: file = time[0] + (film - at) * speed
  const from = num(time[0]) + (loMs / 1000 - at) * speed;
  const to = num(time[0]) + (hiMs / 1000 - at) * speed;
  const clipEnd = Number.isFinite(num(time[1])) ? num(time[1]) : Math.max(to, from);
  if (from >= clipEnd || to <= num(time[0])) return { ok: false, reason: 'SPAN_OUTSIDE_CLIP', clip, span: [from, to] };

  if (field === 'volume') {
    const level = num(change.value);
    if (!(level >= 0)) return { ok: false, reason: 'BAD_VALUE', field };
    const base = Array.isArray(info?.volumeKeys) && info.volumeKeys.length
      ? info.volumeKeys.map((/** @type {any} */ p) => [num(p[0]), num(p[1]), ...(p[2] ? [String(p[2])] : [])])
      : [[num(time[0]), num(info?.volume ?? 1)], [clipEnd, num(info?.volume ?? 1)]];
    const a = Math.max(num(time[0]), Math.min(from, clipEnd));
    const b = Math.max(num(time[0]), Math.min(to, clipEnd));
    const env = buildVolumeEnvelope(base, a, b, level);
    return { ok: true, version: String(issue.version ?? ''), filmMs: issue.filmMs, clip, field,
      ops: [{ op: 'props', edits: [{ clip, prop: 'volumeKeys', value: env }] }], refresh: ['volume'],
      local: true, span: [a, b],
      note: '只在指定区间改音量，音量线可撤销，区间外的点不变' };
  }

  // Caption text is addressed by its own cue time, so a scoped set does not leak across the film like a clip-wide
  // audio property would. Keep it local and reversible.
  if (field === 'text' || field === 'caption') {
    return { ok: true, version: String(issue.version ?? ''), filmMs: issue.filmMs, clip, field,
      ops: [{ op: 'set', clip, field, value: change.value }], refresh: [field], local: true,
      note: '改字幕只绑定该句自己的时间，不影响整段片段' };
  }

  // Any other field has no reversible per-span envelope here: splitting the clip would be required. Refuse rather
  // than write a whole-clip set that would leak outside the requested range.
  return { ok: false, reason: 'NEEDS_SPLIT', field, clip,
    note: `${field} cannot be applied to a sub-span without splitting; the whole clip was left unchanged` };
}

/** Find a clip in the supplied doc (or an explicit clipInfo), returning its real geometry. */
function locateClip(/** @type {any} */ issue, /** @type {any} */ id) {
  if (isRecord(issue.clipInfo) && issue.clipInfo.id === undefined) {
    return { ...issue.clipInfo };
  }
  const doc = issue.doc;
  if (!isRecord(doc) || !Array.isArray(doc.tracks)) return null;
  for (const track of doc.tracks) {
    const c = (track.clips ?? []).find((/** @type {any} */ x) => isRecord(x) && x.id === id);
    if (c) {
      const keys = Array.isArray(c.overrides) ? c.overrides.find((/** @type {any} */ o) => isRecord(o) && o.at === undefined)?.volume : null;
      return { at: c.at ?? 0, time: c.time, speed: c.speed, locked: track.locked === true || c.locked === true,
        volume: c.volume, volumeKeys: Array.isArray(keys) ? keys : null };
    }
  }
  return null;
}

/**
 * Insert two boundary points at `a` and `b` into an existing volume key list, set the new level inside [a,b], and
 * keep every outside point at its original level. Points already inside the span are re-levelled; those outside keep
 * their time, level and easing, so the change is exactly reversible and never bleeds past the span.
 * @param {number[][]} keys @param {number} a @param {number} b @param {number} level
 */
function buildVolumeEnvelope(keys, a, b, level) {
  /** @type {Array<[number, number, string?]>} */
  const sorted = keys.map((p) => /** @type {[number, number, string?]} */ ([num(p[0]), num(p[1]), ...(p[2] ? [String(p[2])] : [])])).sort((x, y) => x[0] - y[0]);
  /** @type {Array<[number, number, string?]>} */
  const out = [];
  for (const p of sorted) {
    const t = p[0];
    if (t < a) out.push(p);
    else if (t > b) out.push(p);
    // points inside the span are dropped; the boundary pair below defines the plateau
  }
  // A 1 ms step at each edge keeps the level outside the span exactly as it was while avoiding two points at the same
  // millisecond (the film format keeps only one point per ms). Before `a` and after `b` hold the incoming level; inside
  // the span they hold the new level. levelAt() then reads 1 / 0.5 / 1 at 2 / 5 / 8s with no bleed.
  const eps = 0.001;
  const levelBefore = levelAt(sorted, a);
  const levelAfter = levelAt(sorted, b);
  out.push([a - eps, levelBefore], [a, level], [b, level], [b + eps, levelAfter]);
  /** @type {Map<number, any>} */
  const uniq = new Map();
  for (const p of out.sort((x, y) => x[0] - y[0])) {
    const k = Math.round(p[0] * 1000) / 1000;
    if (!uniq.has(k)) uniq.set(k, p); // first at a given ms wins; the step is on distinct ms
  }
  return [...uniq.values()].sort((x, y) => x[0] - y[0]);
}

/**
 * A10: candidates enter review. Only the ticked ones are submitted; an approval is bound to a work version, preset and
 * destination. If any of the three changes, the affected approval returns to pending and cannot be exported.
 * @param {Array<{ id: string, version: string, preset: string, destination: string }>} candidates
 * @param {string[]} approvedIds
 * @param {{ version: string, preset: string, destination: string }} context
 */
export function reviewBatch(candidates, approvedIds, context) {
  const approved = new Set(approvedIds);
  const rows = candidates.map((c) => {
    const bound = approved.has(c.id);
    const valid = bound && c.version === context.version && c.preset === context.preset && c.destination === context.destination;
    return { ...c, state: !bound ? 'pending' : valid ? 'approved' : 'stale', exportable: valid };
  });
  return {
    rows,
    submit: rows.filter((r) => r.exportable).map((r) => ({ id: r.id, version: r.version, preset: r.preset, destination: r.destination })),
    pending: rows.filter((r) => r.state === 'pending').map((r) => r.id),
    stale: rows.filter((r) => r.state === 'stale').map((r) => r.id),
  };
}
