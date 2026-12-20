// @ts-check
/**
 * The preview side of the first controlled edit, shared by the film route and its test. It plans one silent overlay
 * over a hand-picked 4–6 second sentence, applies it to a copy and checks that nothing else in the film would change.
 * It writes nothing: the page asks the ordinary edit route to write only after the person confirms.
 */
import { applyOps } from '../lib/film-core.mjs';
import { opsFor, prepareTask, validateCandidate } from './assist-plan.mjs';

/**
 * @param {{ projectId: string, before: { rev: string, doc: any }, body: { baseRev?: string, fps?: number, filmMs?: [number, number], clip?: { id: string, src: string, sourceMs: [number, number] }, trackIndex?: number } }} input
 */
export function previewAssist({ projectId, before, body }) {
  if (!Array.isArray(body.filmMs) || body.filmMs.length !== 2 || !body.clip) throw Object.assign(new Error('assist/preview: { filmMs: [from, to], clip: { id, src, sourceMs } }'), { code: 'INPUT_MISSING' });
  const doc = before.doc ?? { tracks: [] };
  /* the source clip must really be on this film: a made-up or copied id is never accepted */
  const found = (doc.tracks ?? []).some((/** @type {any} */ t) => (t?.clips ?? []).some((/** @type {any} */ c) => c?.id === body.clip?.id));
  if (!found) throw Object.assign(new Error('assist/preview: the chosen source clip is not on this film'), { code: 'SOURCE_MISSING' });
  const plan = prepareTask({ projectId, baseRev: body.baseRev ?? before.rev, fps: body.fps ?? 30, filmMs: body.filmMs, clip: body.clip, trackIndex: body.trackIndex });
  const ops = opsFor(plan);
  let candidate = null;
  /** @type {{ verdict: string, reason: { code: string, message?: string } | null }} */
  let verdict = { verdict: 'reject', reason: { code: 'CANDIDATE_FAILED' } };
  try {
    candidate = applyOps(structuredClone(doc), /** @type {any} */ (ops));
    verdict = validateCandidate(plan, doc, candidate);
  } catch (e) {
    verdict = { verdict: 'reject', reason: { code: 'CANDIDATE_FAILED', message: e instanceof Error ? e.message : String(e) } };
  }
  return { plan, ops, candidate, verdict, rev: before.rev };
}
