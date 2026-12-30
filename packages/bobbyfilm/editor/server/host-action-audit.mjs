// @ts-check
/**
 * Generic host action & delivery quality audit (P0-04).
 * Combines real picture/audio measurements with review-only classifications. It never edits a film,
 * never auto-cuts a "bad" action, and keeps voice / music / SFX / picture tracks independent so a
 * single-item change cannot silently alter another track.
 */
import { analyzeAudio, inspectMotion } from './host-review-advisor.mjs';
import { measureAudio, measurePicture, scanDelivery } from './host-media-analyze.mjs';

const isRec = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * Classify a candidate action span against measured signals and explicit protection context.
 * @param {{ kind?: string, label?: string, startSec?: number, endSec?: number,
 *   context?: { accessory?: boolean, tryOn?: boolean, closingInvite?: boolean, normalSwap?: boolean,
 *   quantityLimit?: boolean, personalOpinion?: boolean, fillerRemoval?: boolean, tidyGap?: boolean } }} candidate
 * @param {{ speechSpans?: any[], quiet?: number[][] }} [signals]
 */
export function classifyHostAction(candidate, signals = {}) {
  const ctx = candidate?.context ?? {};
  const startSec = num(candidate?.startSec), endSec = num(candidate?.endSec);
  const overlapsSpeech = (signals.speechSpans ?? []).some((s) => {
    const a = num(s?.from ?? s?.start), b = num(s?.to ?? s?.end);
    return Number.isFinite(a) && Number.isFinite(b) && b > startSec && a < endSec;
  });
  const inQuiet = (signals.quiet ?? []).some(([a, b]) => Math.min(endSec, b) - Math.max(startSec, a) >= 1.15);
  /** @type {'protect' | 'review'} */
  let state = 'review';
  /** @type {'keep' | 'false-positive' | 'compress-candidate' | 'review'} */
  let decision = 'review';
  let reason = '仅生成待看建议，需结合画面与原声确认';
  if (ctx.accessory || ctx.tryOn || ctx.closingInvite || ctx.quantityLimit || ctx.personalOpinion) {
    state = 'protect'; decision = 'keep';
    reason = '涉及商品结构/小袋、上身试背、直播邀请、数量限定或完整观点，默认保留';
  } else if (ctx.normalSwap) {
    state = 'protect'; decision = 'false-positive';
    reason = '连续可控换款，不是意外掉落；误报保留，可单独衰减放包碰响';
  } else if (ctx.fillerRemoval) {
    state = 'review'; decision = 'review';
    reason = '短时浅色物可能为临时取填充物，需回看手部与商品结构';
  } else if (ctx.tidyGap && inQuiet && !overlapsSpeech) {
    state = 'review'; decision = 'compress-candidate';
    reason = '实测无口播且为整理等待，可试压缩到下一句起音前，保留商品与下句首音';
  }
  return {
    ...candidate, state, decision, reason, allowAutoCut: false,
    protectedTracks: ['voice', 'music', 'sfx', 'captions'],
    singleTrackEditOnly: true,
    evidenceBoundary: ['program', 'frame-sample', 'continuous-watch', 'subjective-listen'],
  };
}

/**
 * Run read-only real measurements on a media file and return a bounded quality report.
 * @param {string} file @param {{ withMotion?: boolean, withPicture?: boolean, cues?: any[], unrunChecks?: string[] }} [opts]
 */
export function auditHostMedia(file, opts = {}) {
  const audio = analyzeAudio(file);
  const motion = opts.withMotion === false ? { ok: true, movement: [] } : inspectMotion(file);
  const measuredAudio = measureAudio(file);
  const measuredPicture = opts.withPicture === false ? null : measurePicture(file);
  const issues = measuredAudio.ok ? (measuredAudio.issues ?? []) : [];
  const tracks = measuredAudio.ok ? {
    voice: { rmsDb: measuredAudio.rmsDb, speechSpans: (measuredAudio.speechSpans ?? []).length,
      noiseFloorDb: measuredAudio.noiseFloorDb, denoiseSuggested: issues.some((i) => i.kind === 'noise_floor') },
    music: { duckingSuggested: (measuredAudio.speechSpans ?? []).length > 0, independent: true },
    sfx: { impactCandidates: issues.filter((i) => i.kind === 'harsh').length, independent: true },
  } : null;
  const look = measuredPicture?.ok ? {
    skin: measuredPicture.mean?.centerR != null ? { r: measuredPicture.mean.centerR, g: measuredPicture.mean.centerG, b: measuredPicture.mean.centerB } : null,
    exposure: measuredPicture.mean?.luma ?? null, saturation: measuredPicture.mean?.sat ?? null,
    beautyStrengthCap: 0.15, guardrails: ['皮肤纹理', '包色', '曝光', '五金与手指'],
  } : null;
  const delivery = scanDelivery({ picture: measuredPicture?.ok ? measuredPicture : undefined,
    audio: measuredAudio.ok ? measuredAudio : undefined, cues: opts.cues ?? [], file,
    unrunChecks: opts.unrunChecks ?? ['continuous-watch', 'subjective-listen', 'user-confirmed'] });
  return {
    ok: audio.ok && motion.ok && measuredAudio.ok && (measuredPicture === null || measuredPicture.ok),
    file,
    audioBursts: audio.ok ? audio.early : [],
    quietSpans: audio.ok ? audio.quiet : [],
    motionCues: motion.ok ? motion.movement : [],
    audioIssues: issues,
    look, tracks, delivery,
    allowAutoCut: false,
    unrunChecks: ['continuous-watch', 'subjective-listen', 'user-confirmed'],
  };
}

/** Check that a single-track change leaves the other tracks' fingerprints untouched.
 * @param {unknown} before @param {unknown} after @param {string} changedTrack */
export function unchangedOtherTracks(before, after, changedTrack) {
  if (!isRec(before) || !isRec(after)) return { ok: false, reason: 'missing snapshots' };
  const tracks = ['voice', 'music', 'sfx', 'captions', 'picture'].filter((t) => t !== changedTrack);
  const diff = tracks.filter((t) => /** @type {Record<string, unknown>} */ (before)[t] !== /** @type {Record<string, unknown>} */ (after)[t]);
  return { ok: diff.length === 0, changedTrack, unchanged: tracks.filter((t) => !diff.includes(t)), modified: diff };
}
