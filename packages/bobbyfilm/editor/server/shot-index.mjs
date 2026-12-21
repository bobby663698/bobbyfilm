// @ts-check
/**
 * Picture evidence from the existing shot detector. `clip-tools` gives second-based starts; a long shot with no real
 * cut is evenly sampled instead, and those samples are labelled so they can never be counted as cut points. The cache
 * key holds the media's whole content and the detector's settings, not the words: changing one subtitle line leaves
 * every picture result valid, while replacing a file of the same name invalidates all of them.
 */
import { createHash } from 'node:crypto';
import { ANALYSIS_VERSION } from './asset-identity.mjs';

const digest = (/** @type {unknown} */ v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** Whether the times came from equal spacing rather than a detected change. @param {number[]} times */
export function evenlySpaced(times) {
  if (times.length < 3) return false;
  const step = times[1] - times[0];
  if (!(step > 0)) return false;
  return times.every((t, i) => i === 0 || Math.abs(t - times[0] - i * step) < 0.02);
}

/** The cache key depends on the bytes, the settings and the algorithm, never on the words.
 * @param {{ hash: string }} asset @param {{ most?: number, fps?: number, version?: string }} [opts] */
export function shotCacheKey(asset, opts = {}) {
  return digest({ v: ANALYSIS_VERSION, kind: 'shots', media: asset.hash, most: Number(opts.most) || 24, fps: Number(opts.fps) || 30, algorithm: opts.version ?? 'scene-v1' });
}

/**
 * @param {{ assetId: string, hash: string }} asset @param {number[]} times second-based starts from `shotTimes`
 * @param {{ most?: number, fps?: number, version?: string, itemId?: string, manual?: Record<string, string>, detected?: boolean, stills?: string[] }} [opts]
 */
export function shotIndex(asset, times, opts = {}) {
  /* Evenly spaced times can be either real cuts that happen to be regular or sampled stills. The caller that
     ran scene detection says which; without that word, equal spacing is treated as sampling. */
  const sampled = opts.detected === true ? false : evenlySpaced(times);
  const cacheKey = shotCacheKey(asset, opts);
  const shots = times.map((/** @type {number} */ t, /** @type {number} */ i) => {
    const startMs = Math.round(t * 1000);
    const next = times[i + 1];
    const endMs = next == null ? undefined : Math.round(next * 1000);
    const id = `${asset.assetId}:${i}`;
    return {
      id,
      assetId: asset.assetId,
      sourceMs: endMs == null ? [startMs] : [startMs, endMs],
      boundaryKind: sampled ? 'sampled' : (i === 0 ? 'start' : 'detected'),
      proof: sampled ? 'even-sampling' : 'scene-change',
      /* the still this shot's picture came from, so a cut stays tied to what was actually seen */
      ...(Array.isArray(opts.stills) && opts.stills[i] ? { still: opts.stills[i] } : {}),
      ...(opts.itemId ? { itemId: opts.itemId } : {}),
      ...(opts.manual?.[id] ? { manual: opts.manual[id], boundaryKind: 'manual', proof: 'human-verified' } : {}),
    };
  });
  return { assetId: asset.assetId, cacheKey, sampled, shots };
}

/**
 * Picture hits are kept apart from words. A similar-looking object of another item is never a hit when the person
 * asked to see only this one, and a sampled still is not a cut.
 * A sampled still that a person confirmed with a label is searchable, but its boundaryKind stays `sampled`:
 * being able to find it never turns an evenly spaced sample into a detected cut.
 * @param {{ shots: any[], excluded?: readonly string[] }} index @param {{ query: string, itemId?: string, includeSampled?: boolean }} ask
 */
export function pictureHits(index, ask) {
  const q = ask.query.trim().toLowerCase();
  const excluded = new Set(index.excluded ?? []);
  return index.shots.filter((s) => {
    if (!q) return false;
    if (excluded.has(s.id)) return false;
    if (ask.itemId && s.itemId && s.itemId !== ask.itemId) return false;
    const humanConfirmed = s.proof === 'human-verified' && Boolean(s.manual);
    if (s.boundaryKind === 'sampled' && !ask.includeSampled && !humanConfirmed) return false;
    const words = [s.action, s.label, s.manual, s.itemId].filter(Boolean).join(' ').toLowerCase();
    return words.includes(q);
  }).map((s) => ({ ...s, kind: 'picture' }));
}
