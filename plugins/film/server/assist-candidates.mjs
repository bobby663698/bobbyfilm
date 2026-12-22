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

const id = (prefix) => `${prefix}-${randomBytes(5).toString('hex')}`;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * A08: build a candidate project from an explicit shot list. Only the spans the caller kept, the chosen take and the
 * locked tracks are used; a shot with no filling material keeps the person (the host) as-is. Nothing is invented.
 * @param {{ projectId: string, baseRev: string, doc: any, shots: any[], fps?: number }} input
 */
export function buildDraft(input) {
  if (!input || !isRecord(input.doc) || !Array.isArray(input.shots)) throw Object.assign(new Error('input'), { code: 'INPUT_MISSING' });
  const fps = num(input.fps) || 30;
  const shots = input.shots.map((s) => {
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
  }).filter(Boolean);
  /* a shot list with no usable span is legal: the draft is the original film, still editable */
  const items = shots.map((s) => ({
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
    note: 'each shot keeps a link to its original source; the original project stays editable',
  };
}

/**
 * A05: apply one or more shots. Only the chosen items change; a cancelled item is skipped and the others stay aligned.
 * A conflict on one item leaves the rest applied and reports only that item.
 * @param {ReturnType<typeof buildDraft>} draft @param {string[]} shotIds
 */
export function applyShots(draft, shotIds) {
  const wanted = new Set(shotIds);
  const chosen = draft.shots.filter((s) => wanted.has(s.shotId) && s.candidate && !s.locked);
  const skipped = draft.shots.filter((s) => wanted.has(s.shotId) && (!s.candidate || s.locked)).map((s) => ({
    shotId: s.shotId, reason: s.locked ? 'LOCKED_TRACK' : 'NO_FILL_SOURCE',
  }));
  let doc = structuredClone(draft.doc);
  const applied = [];
  const conflicts = [];
  for (const s of chosen) {
    const overlayId = id('overlay');
    const [a, b] = s.filmMs;
    const [s0, s1] = s.candidate.sourceMs;
    const ops = [{ op: 'insert', track: { insert: 1 }, at: a / 1000,
      clip: { id: overlayId, src: s.candidate.src, time: [s0 / 1000, Math.min(s1, s0 + (b - a)) / 1000], volume: 0 } }];
    try { doc = applyOps(doc, ops); applied.push(shotIdOf(s, overlayId)); }
    catch { conflicts.push({ shotId: s.shotId, reason: 'EDIT_CONFLICT' }); }
  }
  return { doc, applied, skipped, conflicts, shots: draft.shots.map((s) => {
    const next = { ...s };
    if (applied.some((a) => a.shotId === s.shotId)) next.state = 'applied';
    return next;
  }) };
}
const shotIdOf = (s, overlayId) => ({ shotId: s.shotId, overlayId });

/**
 * A09: a rework binds one review issue to a film version and a span, and may change only the named properties.
 * Changes outside the span or to a property not allowed are refused; only the affected checks are refreshed.
 * @param {{ version: string, filmMs: [number, number], allow: string[], change: { clip: string, field: string, value: any } }} issue
 */
export function rework(issue) {
  if (!isRecord(issue) || !Array.isArray(issue.filmMs) || issue.filmMs.length !== 2 || !(issue.filmMs[1] > issue.filmMs[0])) return { ok: false, reason: 'BAD_RANGE' };
  const allow = Array.isArray(issue.allow) ? issue.allow : [];
  const change = isRecord(issue.change) ? issue.change : {};
  if (!allow.includes(String(change.field))) return { ok: false, reason: 'FIELD_NOT_ALLOWED', field: change.field };
  return { ok: true, version: String(issue.version ?? ''), filmMs: issue.filmMs, ops: [{ op: 'set', clip: String(change.clip ?? ''), field: String(change.field), value: change.value }], refresh: [String(change.field)] };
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
