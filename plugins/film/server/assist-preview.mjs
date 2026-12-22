// @ts-check
/**
 * The preview side of the first controlled edit, shared by the film route and its test. It plans one silent overlay
 * over a hand-picked 4–6 second sentence, applies it to a copy and checks that nothing else in the film would change.
 * It writes nothing: the page asks the ordinary edit route to write only after the person confirms.
 *
 * Two source kinds are accepted (BF17 E01/A04):
 *  - `clip` (legacy): an already-placed clip's id; it must really be on this film.
 *  - `asset`: a project-registered library item, resolved by `resolveAsset(assetId)` into { src, durationMs }.
 *    It need not be on the timeline yet. The resolver is supplied by the project's own media record, so an
 *    arbitrary path or a file from another project is never accepted.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyOps } from '../lib/film-core.mjs';
import { opsFor, prepareTask, validateCandidate } from './assist-plan.mjs';

/**
 * A synchronous resolver over the project's own records: an assetId from the analysis catalog maps to a relative
 * media path inside this project. Nothing outside the project, and no arbitrary path, can be resolved this way.
 * @param {string} root the project's absolute path
 * @returns {(assetId: string) => { src: string, durationMs?: number } | null}
 */
export function assetResolverFor(root) {
  /** @type {Record<string, string>} */
  let byAsset = {};
  try {
    const cat = JSON.parse(readFileSync(join(root, '.bobbyfilm', 'analysis-catalog.json'), 'utf8'));
    for (const e of cat.entries ?? []) if (e?.assetId && typeof e.rel === 'string') byAsset[String(e.assetId)] = e.rel;
  } catch { /* no analysis yet: no asset can be resolved */ }
  /** @type {Record<string, number>} */
  let durations = {};
  try {
    const media = JSON.parse(readFileSync(join(root, '.bobbyfilm', 'media.json'), 'utf8'));
    for (const [rel, e] of Object.entries(media.files ?? {})) {
      const d = Number((/** @type {any} */ (e))?.durationMs);
      if (Number.isFinite(d) && d > 0) durations[rel] = d;
    }
  } catch { /* duration is optional; the range is still checked against the plan's span */ }
  return (assetId) => {
    const rel = byAsset[String(assetId)];
    if (!rel) return null;
    return { src: rel, ...(durations[rel] ? { durationMs: durations[rel] } : {}) };
  };
}

/**
 * @param {{ projectId: string, before: { rev: string, doc: any },
 *   body: { baseRev?: string, fps?: number, filmMs?: [number, number],
 *           clip?: { id: string, src: string, sourceMs: [number, number] },
 *           source?: { kind: 'asset' | 'clip', assetId?: string, sourceMs?: [number, number] },
 *           trackIndex?: number },
 *   resolveAsset?: (assetId: string) => { src: string, durationMs?: number } | null }} input
 */
export function previewAssist({ projectId, before, body, resolveAsset }) {
  if (!Array.isArray(body.filmMs) || body.filmMs.length !== 2) throw Object.assign(new Error('assist/preview: filmMs: [from, to]'), { code: 'INPUT_MISSING' });
  const doc = before.doc ?? { tracks: [] };
  const sourceKind = body.source?.kind ?? 'clip';

  let clip;
  let sourceKindForPlan = 'clip';
  if (sourceKind === 'asset') {
    const assetId = body.source?.assetId;
    const asked = body.source?.sourceMs;
    if (!assetId || !Array.isArray(asked) || asked.length !== 2 || asked[1] <= asked[0]) throw Object.assign(new Error('assist/preview: source: { kind: "asset", assetId, sourceMs }'), { code: 'INPUT_MISSING' });
    if (typeof resolveAsset !== 'function') throw Object.assign(new Error('assist/preview: this project has no asset resolver'), { code: 'NO_ASSET_RESOLVER' });
    const resolved = resolveAsset(String(assetId));
    if (!resolved || !resolved.src) throw Object.assign(new Error('assist/preview: the asset is not registered in this project'), { code: 'ASSET_MISSING' });
    const durationMs = Number(resolved.durationMs);
    /* the asked source range must lie in the asset's real duration when known: no phantom media */
    if (Number.isFinite(durationMs) && durationMs > 0 && asked[1] > durationMs + 1.5) throw Object.assign(new Error('assist/preview: the chosen source range exceeds the asset'), { code: 'OUT_OF_RANGE' });
    clip = { id: `asset:${assetId}`, src: resolved.src, sourceMs: asked };
    sourceKindForPlan = 'asset';
  } else {
    if (!body.clip) throw Object.assign(new Error('assist/preview: clip: { id, src, sourceMs }'), { code: 'INPUT_MISSING' });
    /* the source clip must really be on this film: a made-up or copied id is never accepted */
    const found = (doc.tracks ?? []).some((/** @type {any} */ t) => (t?.clips ?? []).some((/** @type {any} */ c) => c?.id === body.clip?.id));
    if (!found) throw Object.assign(new Error('assist/preview: the chosen source clip is not on this film'), { code: 'SOURCE_MISSING' });
    clip = body.clip;
  }

  const plan = prepareTask({ projectId, baseRev: body.baseRev ?? before.rev, fps: body.fps ?? 30, filmMs: body.filmMs, clip, trackIndex: body.trackIndex });
  plan.sourceKind = sourceKindForPlan;
  if (sourceKindForPlan === 'asset') plan.sourceAssetId = String(body.source?.assetId);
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
