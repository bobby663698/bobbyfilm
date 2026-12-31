// @ts-check
/**
 * P1-17: AI batch refinement across four explicit scopes (current clip, single clip, selected clips, whole batch),
 * driven by capability choices or review annotations. The model suggests; this module decides. It writes nothing:
 * preview returns ops + a candidate + exact counts, confirm re-checks the film's current revision and returns ops for
 * the ordinary edit route (one undo step), retry re-plans only failed items, and undo restores the exact snapshot.
 * Locked tracks, unselected clips and confirmed versions are protected byte-for-byte.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { clipEnd, clipSpeed, kindOf } from '../lib/film-doc.mjs';
import { applyOps } from './ops.mjs';
import { APPLYABLE, clipsOf, planApply } from './capability-apply.mjs';

export const REFINE_SCOPES = Object.freeze(['current-clip', 'single', 'selected', 'batch']);
export const REFINE_CAPABILITIES = APPLYABLE;

/** @param {string} code @param {string} message */
function refineError(code, message) {
  return Object.assign(new Error(message), { code });
}
const isRec = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);

/* The request echoes the full preview. Bind its ops, scope, protected/failed IDs and candidate to
 * what this Editor actually issued. On service restart a fresh preview is required. No project data is cached. */
const planKey = randomBytes(32);
// A signed preview must also be outstanding. An exact undo can bring its old document revision back.
// Keep only proof IDs, never project data. An evicted preview needs to be made again.
/** @type {Set<string>} */
const outstanding = new Set();
const MAX_OUTSTANDING = 4096;
/** @param {unknown} value */
const proofOf = (value) => createHmac('sha256', planKey).update(JSON.stringify(value)).digest('hex');
/** @template {object} T @param {T} value */
const issue = (value) => ({ ...value, proof: proofOf(value) });
/** @param {any} record */
function issued(record) {
  if (!isRec(record)) return false;
  const { proof, ...fields } = record;
  return typeof proof === 'string' && proof === proofOf(fields);
}

/** @param {NonNullable<ReturnType<typeof confirmRefine>['receipt']>} receipt @param {string} appliedRev */
export const appliedRefineReceipt = (receipt, appliedRev) => issue({ ...receipt, appliedRev });

/**
 * Use Film's authored end, including its frame grid and exact millisecond trims.
 * Without a known out point, the clip might cover the playhead but cannot be inferred as a target.
 * @param {import('../lib/film-doc.mjs').FilmClip} clip
 */
export function refineClipEnd(clip) {
  const span = clip.time;
  return span?.length === 2 ? clipEnd(clip, (span[1] - span[0]) / clipSpeed(clip)) : Infinity;
}

/**
 * Resolve which clips a refinement scope covers, with locked tracks and confirmed/protected clips excluded.
 * @param {any} doc @param {any} body
 */
export function resolveRefineTargets(doc, body) {
  const all = clipsOf(doc);
  const scope = String(body?.scope ?? '');
  if (!REFINE_SCOPES.includes(scope)) throw refineError('UNKNOWN_SCOPE', `unknown scope: ${scope}`);
  /** @param {unknown} id @returns {id is string} */
  const validId = id => typeof id === 'string' && Boolean(id.trim());
  if (body.protectedClipIds !== undefined &&
      (!Array.isArray(body.protectedClipIds) || !body.protectedClipIds.every(validId)))
    throw refineError('INVALID_INPUT', 'protectedClipIds must name clips');
  const protectedIds = new Set(body.protectedClipIds ?? []);
  /** @type {Map<string, any>} */
  const raw = new Map();
  for (const track of doc?.tracks ?? []) for (const c of track?.clips ?? []) if (c?.id) raw.set(String(c.id), c);
  const byId = new Map(all.map((c) => [c.id, c]));
  if (byId.size !== all.length) throw refineError('AMBIGUOUS_CLIP', 'duplicate clip ID');
  /** @param {typeof all[number]} c */
  const locked = c => c.locked || raw.get(c.id)?.locked === true;
  /** @param {typeof all[number]} c */
  const inactive = c => {
    const clip = raw.get(c.id);
    if (clip?.disabled) return 'DISABLED_CLIP';
    if (doc.tracks[c.track]?.hidden) return 'HIDDEN_TRACK';
    if (body.capability === 'color.adjust' && kindOf(clip) === 'sound') return 'AUDIO_ONLY';
    return null;
  };
  /** @type {string[]} */
  let ids = [];
  if (scope === 'current-clip') {
    const { atMs, clipId } = body;
    if (clipId !== undefined && !validId(clipId)) throw refineError('INVALID_INPUT', 'invalid clipId');
    if (atMs !== undefined) {
      if (!Number.isFinite(atMs) || atMs < 0) throw refineError('INVALID_INPUT', 'invalid atMs');
      const at = atMs / 1000;
      const hits = all.filter(c => !inactive(c) && c.at <= at && at < refineClipEnd(raw.get(c.id)));
      if (hits.some(c => (!clipId || clipId === c.id) && c.time.length !== 2))
        throw refineError('AMBIGUOUS_CLIP', 'unknown duration at this time');
      if (clipId) {
        if (!hits.some(c => c.id === clipId)) throw refineError('CLIP_TIME_MISMATCH', 'the clip does not cover this time');
        ids = [clipId];
      } else {
        const editable = hits.filter(c => !locked(c));
        // The first picture is on top. Never redirect a locked foreground to a lower layer.
        if (editable.length && hits.length && locked(hits[0]))
          throw refineError('AMBIGUOUS_CLIP', 'name the clip at this time');
        const choices = editable.length ? editable : hits;
        if (choices.length > 1) throw refineError('AMBIGUOUS_CLIP', 'name the clip at this time');
        if (choices.length) ids = [choices[0].id];
      }
    } else if (clipId) ids = [clipId];
    else throw refineError('INPUT_MISSING', 'current clip needs atMs or clipId');
  } else if (scope === 'single') {
    if (!validId(body.clipId)) throw refineError('INPUT_MISSING', 'single scope needs clipId');
    ids = [body.clipId];
  } else if (scope === 'selected') {
    if (!Array.isArray(body.clipIds) || !body.clipIds.length || !body.clipIds.every(validId))
      throw refineError('INPUT_MISSING', 'selected scope needs clipIds');
    ids = [...new Set(body.clipIds)];
  } else ids = all.map((c) => c.id);
  /** @type {typeof all} */
  const targets = [];
  /** @type {Array<{ clipId: string, reason: string }>} */
  const skipped = [], unknown = [];
  for (const clipId of ids) {
    const c = byId.get(clipId);
    if (!c) { unknown.push({ clipId, reason: 'CLIP_NOT_FOUND' }); continue; }
    if (locked(c)) { skipped.push({ clipId, reason: 'LOCKED_TRACK' }); continue; }
    const reason = inactive(c);
    if (reason) { skipped.push({ clipId, reason }); continue; }
    if (protectedIds.has(clipId)) { skipped.push({ clipId, reason: 'CONFIRMED_VERSION' }); continue; }
    targets.push(c);
  }
  return { scope, total: ids.length, targets, skipped, unknown };
}

/**
 * Verify that a candidate changed ONLY the named target clips: locked tracks and unselected/confirmed clips stay
 * byte-for-byte identical, and no track's lock or mute state changes.
 * @param {any} before @param {any} after @param {string[]} targets @param {string[]} [protectedIds]
 */
export function validateRefineCandidate(before, after, targets, protectedIds = []) {
  const allowed = new Set(targets);
  const bTracks = Array.isArray(before?.tracks) ? before.tracks : [];
  const aTracks = Array.isArray(after?.tracks) ? after.tracks : [];
  if (bTracks.length !== aTracks.length) return { verdict: 'reject', reason: { code: 'TRACK_COUNT' } };
  for (let i = 0; i < bTracks.length; i++) {
    const bt = bTracks[i], at = aTracks[i];
    if (bt?.locked === true && !same(bt, at)) return { verdict: 'reject', reason: { code: 'LOCKED_TRACK_CHANGED' } };
    if (bt?.muted !== at?.muted) return { verdict: 'reject', reason: { code: 'HOST_MUTED' } };
    const bClips = Array.isArray(bt?.clips) ? bt.clips : [];
    const aClips = Array.isArray(at?.clips) ? at.clips : [];
    if (bClips.length !== aClips.length) return { verdict: 'reject', reason: { code: 'CLIP_COUNT' } };
    for (let j = 0; j < bClips.length; j++) {
      const id = String(bClips[j]?.id ?? '');
      if (allowed.has(id) && !protectedIds.includes(id)) continue;
      if (!same(bClips[j], aClips[j])) return { verdict: 'reject', reason: { code: 'UNSELECTED_CLIP_CHANGED', clipId: id } };
    }
  }
  return { verdict: 'allow', reason: null };
}

/**
 * Build a preview for one of the four scopes. Writes nothing.
 * @param {{ projectId: string, before: { rev: string, value: any, text?: string }, body: any }} input
 */
export function previewRefine({ projectId, before, body }) {
  if (!isRec(body)) throw refineError('INPUT_MISSING', 'a JSON body');
  const doc = before.value;
  if (!isRec(doc) || !Array.isArray(doc.tracks)) throw refineError('NO_FILM', 'the project has no film');
  if (body.annotations !== undefined && !Array.isArray(body.annotations))
    throw refineError('INVALID_INPUT', 'annotations must be a list');
  /** @type {any[] | null} */
  const annotations = Array.isArray(body.annotations) ? body.annotations : null;
  const capability = String(body.capability ?? '');
  if (capability && !REFINE_CAPABILITIES.includes(capability)) throw refineError('PREVIEW_ONLY', `${capability} is preview-only`);
  const protectedIds = Array.isArray(body.protectedClipIds) ? body.protectedClipIds.map(String) : [];
  /** @type {Array<{ clipId: string, capability: string, input: any }>} */
  let tasks = [];
  // Resolve the declared scope before looking at annotations. An annotation may only narrow it.
  const info = resolveRefineTargets(doc, body);
  const scope = info.scope;
  /** @type {Array<{ clipId: string, reason: string }>} */
  let skipped = [], unknown = [];
  let total = 0;
  if (annotations) {
    if (!annotations.length) throw refineError('INPUT_MISSING', 'annotations is empty');
    const ids = annotations.map(a => {
      if (!isRec(a) || typeof a.clipId !== 'string' || !a.clipId.trim())
        throw refineError('INVALID_INPUT', 'each annotation needs a clipId');
      return a.clipId;
    });
    if (new Set(ids).size !== ids.length)
      throw refineError('DUPLICATE_TARGET', 'combine annotations for the same clip before preview');
    const allowed = new Set([...info.targets.map(c => c.id), ...info.skipped.map(s => s.clipId), ...info.unknown.map(s => s.clipId)]);
    if (scope !== 'batch' && ids.some(id => !allowed.has(id)))
      throw refineError('OUT_OF_SCOPE', 'the annotation names a clip outside the selection');
    const scopeInfo = resolveRefineTargets(doc, { ...body, scope: 'selected', clipIds: ids });
    skipped = scopeInfo.skipped; unknown = scopeInfo.unknown; total = annotations.length;
    const byId = new Map(scopeInfo.targets.map((c) => [c.id, c]));
    tasks = annotations.filter((a) => byId.has(String(a?.clipId))).map((a) => ({
      clipId: String(a.clipId),
      capability: String(a.capability ?? capability),
      input: { ...(isRec(body.input) ? body.input : {}), ...(isRec(a.input) ? a.input : {}) },
    }));
  } else {
    skipped = info.skipped; unknown = info.unknown; total = info.total;
    tasks = info.targets.map((c) => ({ clipId: c.id, capability, input: isRec(body.input) ? body.input : {} }));
  }

  /** @type {any[]} */
  const ops = [];
  /** @type {Array<{ clipId: string, capability: string, reason: string, message: string }>} */
  const failed = [];
  const affected = [];
  for (const task of tasks) {
    if (!task.capability || !REFINE_CAPABILITIES.includes(task.capability)) {
      failed.push({ clipId: task.clipId, capability: task.capability, reason: 'PREVIEW_ONLY', message: 'capability cannot change the film' });
      continue;
    }
    try {
      const planned = planApply(doc, task.capability, { ...task.input, clipId: task.clipId });
      ops.push(...planned);
      affected.push(task.clipId);
    } catch (e) {
      failed.push({ clipId: task.clipId, capability: task.capability,
        reason: String(/** @type {any} */ (e)?.code ?? 'EDIT_FAILED'),
        message: e instanceof Error ? e.message : String(e) });
    }
  }
  let candidate = structuredClone(doc);
  /** @type {{ verdict: string, reason: { code: string, message?: string, clipId?: string } | null }} */
  let verdict = { verdict: 'allow', reason: null };
  if (ops.length) {
    try {
      applyOps(candidate, ops);
      verdict = validateRefineCandidate(doc, candidate, affected, protectedIds);
    } catch (e) {
      verdict = { verdict: 'reject', reason: { code: 'CANDIDATE_FAILED', message: e instanceof Error ? e.message : String(e) } };
    }
  } else candidate = doc;
  const plan = issue({
    ok: verdict.verdict === 'allow',
    batchId: `ref-${randomBytes(6).toString('hex')}`,
    projectId, scope, capability: capability || null,
    total, affected: affected.length, affectedClipIds: affected, skipped, unknown, failed,
    ops, candidate, verdict, baseRev: before.rev, rev: before.rev,
    input: isRec(body.input) ? body.input : {},
    annotations, protectedClipIds: protectedIds,
    confirmedRev: body.confirmedRev ? String(body.confirmedRev) : null,
    allowAutoCut: false,
  });
  if (plan.ok && plan.ops.length) {
    outstanding.add(plan.proof);
    if (outstanding.size > MAX_OUTSTANDING) outstanding.delete(/** @type {string} */ (outstanding.values().next().value));
  }
  return plan;
}

/**
 * Re-check a preview against the film as it is on disk NOW before handing ops to the ordinary edit route.
 * @param {{ projectId?: string, before: { rev: string, value: any }, body: any }} input
 */
export function confirmRefine({ projectId, before, body }) {
  if (!isRec(body) || !isRec(body.plan)) return { code: 'INPUT_MISSING', ops: [], receipt: null };
  const plan = body.plan;
  if (plan.baseRev !== before.rev || (body.baseRev != null && body.baseRev !== before.rev))
    return { code: 'STALE_REV', ops: [], receipt: null };
  if (!Number.isSafeInteger(body.confirmCount) || body.confirmCount !== plan.affected)
    return { code: 'COUNT_MISMATCH', ops: [], receipt: null };
  if ((projectId !== undefined && plan.projectId !== projectId) || !issued(plan))
    return { code: 'INVALID_PLAN', ops: [], receipt: null };
  if (plan.verdict?.verdict !== 'allow' || !plan.ops?.length)
    return { code: 'NOTHING_TO_APPLY', ops: [], receipt: null };
  const verdict = validateRefineCandidate(before.value, plan.candidate, plan.affectedClipIds ?? [], plan.protectedClipIds ?? []);
  if (verdict.verdict !== 'allow') return { code: verdict.reason?.code ?? 'PROTECTED', ops: [], receipt: null };
  if (!outstanding.delete(plan.proof)) return { code: 'STALE_REV', ops: [], receipt: null };
  return {
    code: 'OK', ops: plan.ops,
    receipt: {
      projectId: plan.projectId, batchId: plan.batchId, scope: plan.scope, baseRev: before.rev,
      protectedClipIds: plan.protectedClipIds, confirmedRev: plan.confirmedRev,
      total: plan.total, affected: plan.affected, failed: plan.failed ?? [],
      skipped: plan.skipped ?? [], unknown: plan.unknown ?? [],
      appliedAt: Date.now(),
    },
  };
}

/**
 * Retry only the failed items of a previous preview/confirm, optionally with corrected capability/input.
 * @param {{ projectId: string, before: { rev: string, value: any }, previous: any, body: any }} input
 */
export function retryRefine({ projectId, before, previous, body }) {
  if (!issued(previous) || projectId !== previous.projectId) throw refineError('INVALID_PLAN', 'retry needs a preview or receipt for this project');
  if ((previous.appliedRev ?? previous.baseRev) !== before.rev) throw refineError('STALE_REV', 'preview the current film again');
  /** @type {Map<string, any>} */
  const byId = new Map(previous.failed.map((/** @type {any} */ f) => [String(f.clipId), f]));
  if (body.clipIds !== undefined && !Array.isArray(body.clipIds)) throw refineError('INVALID_INPUT', 'clipIds must be an array');
  const requested = body.clipIds === undefined ? null : new Set(body.clipIds.map(String));
  const failedIds = [...byId.keys()].filter(id => !requested || requested.has(id));
  if (!failedIds.length) throw refineError('NOTHING_TO_RETRY', 'no failed items to retry');
  const protectedClipIds = [...new Set([...previous.protectedClipIds, ...(Array.isArray(body.protectedClipIds) ? body.protectedClipIds.map(String) : [])])];
  /** @type {Array<{ clipId: string, capability: string, input: any }>} */
  const annotations = failedIds.map((clipId) => ({
    clipId,
    capability: String(body?.capability ?? byId.get(clipId)?.capability ?? previous?.capability ?? ''),
    input: { ...(isRec(body?.input) ? body.input : {}), ...(isRec(byId.get(clipId)?.input) ? byId.get(clipId).input : {}) },
  }));
  return previewRefine({ projectId, before, body: {
    scope: 'selected', clipIds: failedIds, annotations,
    input: body?.input, protectedClipIds, confirmedRev: previous.confirmedRev,
  } });
}
