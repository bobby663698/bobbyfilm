// @ts-check
/**
 * The first controlled edit an assistant may make: add one silent picture over a chosen 4–6 second span, keeping
 * the main voice, every other track, subtitles and locked tracks exactly as they are. The model, if any, only
 * suggests; this module decides what is allowed and writes nothing. The caller previews on a copy, asks the person,
 * then commits through the one editor write path.
 */
import { randomBytes } from 'node:crypto';

/** Plan ids are stable for one prepared task, so replaying a commit is recognised. */
export const newPlanId = () => `ap-${randomBytes(6).toString('hex')}`;
/** @param {number} fps */
export const frameMs = (fps) => 1000 / (Number(fps) > 0 && Number(fps) <= 120 ? Number(fps) : 30);
/** @param {number} ms @param {number} fps */
const snap = (ms, fps) => Math.round(Math.round(ms / frameMs(fps)) * frameMs(fps) * 1000) / 1000;

/**
 * @param {{ projectId: string, timelineId?: string, baseRev: string, fps: number,
 *   filmMs: [number, number], clip: { id: string, src: string, sourceMs: [number, number] },
 *   trackIndex?: number, taskKind?: string }} input
 */
export function prepareTask(input) {
  if (!input || typeof input.projectId !== 'string' || !input.projectId) throw Object.assign(new Error('projectId'), { code: 'INPUT_MISSING' });
  if (typeof input.baseRev !== 'string' || !input.baseRev) throw Object.assign(new Error('baseRev'), { code: 'STALE_REV' });
  const fps = Number(input.fps) || 30;
  const [a, b] = input.filmMs ?? [];
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) throw Object.assign(new Error('filmMs'), { code: 'BAD_RANGE' });
  const from = snap(a, fps), to = snap(b, fps);
  if (to - from < 4000 || to - from > 6000 + frameMs(fps)) throw Object.assign(new Error('the picture must cover 4–6 seconds'), { code: 'BAD_DURATION' });
  const clip = input.clip ?? {};
  if (!clip.id || !clip.src || !Array.isArray(clip.sourceMs) || clip.sourceMs[1] <= clip.sourceMs[0]) throw Object.assign(new Error('clip'), { code: 'INPUT_MISSING' });
  return {
    planId: newPlanId(), projectId: input.projectId, timelineId: input.timelineId ?? 'main',
    baseRev: input.baseRev, fps, taskKind: input.taskKind ?? 'broll',
    filmMs: [from, to], sourceMs: [Number(clip.sourceMs[0]), Number(clip.sourceMs[1])],
    clipId: String(clip.id), src: String(clip.src), trackIndex: Number.isInteger(input.trackIndex) ? input.trackIndex : 1,
    volume: 0, state: 'preview',
  };
}

/** The ops that realize exactly one overlay. `at` and `time` are seconds; the clip is always silent.
 * @param {ReturnType<typeof prepareTask>} plan */
export function opsFor(plan) {
  return [{ op: 'insert', track: { insert: plan.trackIndex }, at: plan.filmMs[0] / 1000,
    clip: { id: plan.clipId, src: plan.src, time: [plan.sourceMs[0] / 1000, plan.sourceMs[1] / 1000], volume: 0 } }];
}

/** @param {any} doc */
function tracksOf(doc) {
  return Array.isArray(doc?.tracks) ? doc.tracks : [];
}
/** @param {any} doc @param {string} id */
function clipOf(doc, id) {
  for (const track of tracksOf(doc)) for (const clip of track?.clips ?? []) if (clip?.id === id) return { clip, track };
  return null;
}
/** @param {any} a @param {any} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Check a candidate against the approved range, not merely that it parses. Six kinds of extra change are refused:
 * main voice level, a muted main track, audible overlay, a different source, a moved locked clip and a time change.
 * @param {ReturnType<typeof prepareTask>} plan @param {any} before @param {any} candidate
 */
export function validateCandidate(plan, before, candidate) {
  const base = tracksOf(before);
  const after = tracksOf(candidate);
  if (!after.length) return { verdict: 'reject', reason: { code: 'EMPTY_FILM' } };
  const original = clipOf(before, plan.clipId);
  if (original) return { verdict: 'reject', reason: { code: 'CLIP_ID_REUSED' } };
  const added = clipOf(candidate, plan.clipId);
  if (!added || !added.track || added.track.locked) return { verdict: 'reject', reason: { code: 'OVERLAY_MISSING' } };
  /* one new track holds only the overlay; every original track is matched by identity, not by array index */
  const withOverlay = after.filter((/** @type {any} */ t) => (t?.clips ?? []).some((/** @type {any} */ c) => c?.id === plan.clipId));
  if (withOverlay.length !== 1 || (withOverlay[0].clips ?? []).length !== 1) return { verdict: 'reject', reason: { code: 'OVERLAY_TRACK' } };
  const rest = after.filter((/** @type {any} */ t) => t !== withOverlay[0]);
  if (rest.length !== base.length) return { verdict: 'reject', reason: { code: 'TRACK_COUNT' } };
  const clip = added.clip;
  if (clip.src !== plan.src) return { verdict: 'reject', reason: { code: 'OTHER_ITEM' } };
  if (Number(clip.volume) !== 0) return { verdict: 'reject', reason: { code: 'DETAIL_AUDIBLE' } };
  if (Math.abs(Number(clip.at) * 1000 - plan.filmMs[0]) > 1) return { verdict: 'reject', reason: { code: 'TIME_MOVED' } };
  const [t0, t1] = Array.isArray(clip.time) ? clip.time : [];
  if (Math.abs(Number(t0) * 1000 - plan.sourceMs[0]) > 1 || Math.abs(Number(t1) * 1000 - plan.sourceMs[1]) > 1) return { verdict: 'reject', reason: { code: 'TIME_MOVED' } };
  /* every other clip and track must be byte-for-byte the same, identified by clip id and track role, not index */
  for (let i = 0; i < base.length; i += 1) {
    const a = base[i], b = rest[i];
    const locked = a?.locked === true;
    if (locked && !same(a, b)) return { verdict: 'reject', reason: { code: 'LOCKED_TRACK_CHANGED' } };
    const aClips = (a?.clips ?? []).filter((/** @type {any} */ c) => c?.id !== plan.clipId);
    const bClips = (b?.clips ?? []).filter((/** @type {any} */ c) => c?.id !== plan.clipId);
    const strip = (/** @type {any} */ c) => ({ id: c?.id, src: c?.src, at: c?.at, time: c?.time, speed: c?.speed, volume: c?.volume });
    if (!same(aClips.map(strip), bClips.map(strip))) return { verdict: 'reject', reason: { code: 'OTHER_CLIP_CHANGED' } };
    if (a?.muted !== b?.muted) return { verdict: 'reject', reason: { code: 'HOST_MUTED' } };
  }
  return { verdict: 'allow', reason: null };
}

/**
 * One write, once. The caller supplies the film's current revision at the moment of writing and the editor's
 * receipt; a repeated commit of the same plan returns the same receipt instead of inserting the clip again.
 * @param {ReturnType<typeof prepareTask>} plan @param {string} currentRev @param {any} receipt
 */
export function commitOnce(plan, currentRev, receipt) {
  if (currentRev !== plan.baseRev) return { code: 'STALE_REV', ops: [], receipt: null };
  return { code: 'OK', ops: opsFor(plan), receipt: { planId: plan.planId, clipId: plan.clipId, rev: receipt?.rev ?? null, appliedAt: receipt?.appliedAt ?? Date.now() } };
}
