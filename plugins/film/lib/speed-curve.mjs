// @ts-check
/**
 * Piecewise speed curves (06): 0.1×–10× with six shapes — linear, easeIn, easeOut, easeInOut, S, hold.
 *
 * A curve is a speed over the clip's own film time. Integrating speed gives the source second shown at any film
 * second; inverting that gives where a source second, subtitle, audio interval, keyframe or cut point lands after
 * one or several ramps. `segments()` cuts a curve into constant-speed pieces so the existing frame renderer
 * (direct.mjs / footageFrames) and audio pipeline can play it without a second rendering path.
 *
 * Pure: no DOM, no ffmpeg, no project writes. All times in seconds unless a name ends in `Ms`.
 */
export const SPEED_CURVE_SHAPES = /** @type {const} */ (['linear', 'easeIn', 'easeOut', 'easeInOut', 'S', 'hold']);
export const SPEED_CURVE_MIN = 0.1;
export const SPEED_CURVE_MAX = 10;

/** @param {number} n @param {number} lo @param {number} hi */
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
/** @param {unknown} n */
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * Normalized speed shape g(u), u in [0,1], returning [0,1].
 * @param {string} shape @param {number} u
 */
export function shapeAt(shape, u) {
  const x = clamp(u, 0, 1);
  switch (shape) {
    case 'easeIn': return x * x;
    case 'easeOut': return 1 - (1 - x) ** 2;
    case 'easeInOut': return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) ** 2;
    case 'S': return x * x * (3 - 2 * x);
    case 'hold': return x >= 1 ? 1 : 0;
    default: return x;
  }
}

/**
 * Antiderivative F(u) of shapeAt(shape, ·), so F(1) is the mean speed factor G.
 * @param {string} shape @param {number} u
 */
export function shapeIntegral(shape, u) {
  const x = clamp(u, 0, 1);
  switch (shape) {
    case 'easeIn': return x ** 3 / 3;
    case 'easeOut': return x + (1 - x) ** 3 / 3 - 1 / 3;
    case 'easeInOut': return x < 0.5 ? 2 * x ** 3 / 3 : x - 0.5 + 2 * (1 - x) ** 3 / 3;
    case 'S': return x ** 3 - x ** 4 / 2;
    case 'hold': return 0;
    default: return x * x / 2;
  }
}

/**
 * Mean of g over [0,1]: linear/easeInOut/S = 1/2, easeIn = 1/3, easeOut = 2/3, hold = 0.
 * @param {string} shape
 * @returns {number}
 */
export const shapeMean = (shape) => shapeIntegral(shape, 1);

/**
 * Speed at normalized film time u of a ramp (from → to by shape).
 * @param {{ from: number, to: number, shape: string }} ramp @param {number} u
 */
export function speedCurveAt(ramp, u) {
  const from = clamp(ramp.from, SPEED_CURVE_MIN, SPEED_CURVE_MAX);
  const to = clamp(ramp.to, SPEED_CURVE_MIN, SPEED_CURVE_MAX);
  return from + (to - from) * shapeAt(ramp.shape, u);
}

/**
 * Resolve a ramp into exact duration and source↔film maps.
 * @param {{ srcIn: number, srcOut: number, from: number, to: number, shape: string }} input
 *   srcIn/srcOut: the part of the source played (seconds, srcOut > srcIn); from/to: start/end speed in 0.1–10;
 *   shape: one of SPEED_CURVE_SHAPES.
 * @returns {{ ok: true, shape: string, from: number, to: number, srcIn: number, srcOut: number, srcSpan: number,
 *   duration: number, sourceAt: (t: number) => number, timeAt: (src: number) => number, speedAt: (t: number) => number }
 *   | { ok: false, reason: string }}
 */
export function buildSpeedCurve(input) {
  if (!input || !finite(input.srcIn) || !finite(input.srcOut) || !(input.srcOut > input.srcIn)) return { ok: false, reason: 'BAD_SOURCE' };
  if (!finite(input.from) || !finite(input.to)) return { ok: false, reason: 'BAD_SPEED' };
  if (input.from < SPEED_CURVE_MIN - 1e-9 || input.to < SPEED_CURVE_MIN - 1e-9
    || input.from > SPEED_CURVE_MAX + 1e-9 || input.to > SPEED_CURVE_MAX + 1e-9) return { ok: false, reason: 'SPEED_OUT_OF_RANGE' };
  const shape = /** @type {typeof SPEED_CURVE_SHAPES[number] | null} */ (SPEED_CURVE_SHAPES.some((s) => s === input.shape) ? input.shape : null);
  if (!shape) return { ok: false, reason: 'BAD_SHAPE' };
  const from = clamp(input.from, SPEED_CURVE_MIN, SPEED_CURVE_MAX);
  const to = clamp(input.to, SPEED_CURVE_MIN, SPEED_CURVE_MAX);
  const srcSpan = input.srcOut - input.srcIn;
  const mean = from + (to - from) * shapeMean(shape);
  if (!(mean > 0)) return { ok: false, reason: 'ZERO_MEAN_SPEED' };
  const duration = srcSpan / mean;
  const sourceAt = (/** @type {number} */ t) => {
    if (!finite(t)) return input.srcIn;
    const u = clamp(t / duration, 0, 1);
    return input.srcIn + from * t + (to - from) * duration * shapeIntegral(shape, u);
  };
  const timeAt = (/** @type {number} */ src) => {
    if (!finite(src)) return 0;
    const want = clamp(src - input.srcIn, 0, srcSpan);
    let lo = 0, hi = duration;
    if (shape === 'hold') return want >= srcSpan ? duration : want / from;
    for (let i = 0; i < 64; i++) {
      const mid = (lo + hi) / 2;
      if (sourceAt(mid) - input.srcIn < want) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return {
    ok: true, shape, from, to, srcIn: input.srcIn, srcOut: input.srcOut, srcSpan, duration,
    sourceAt, timeAt, speedAt: (/** @type {number} */ t) => speedCurveAt({ from, to, shape }, t / duration),
  };
}

/**
 * Constant-speed pieces of a curve, one per output frame (capped so a ten-minute slow ramp stays bounded).
 * Every piece lands on the exact source↔film map; the renderer and audio use the pieces already in place.
 * @param {ReturnType<typeof buildSpeedCurve>} curve @param {number} fps
 */
export function speedCurveSegments(curve, fps = 30) {
  if (!curve.ok) return [];
  if (curve.from === curve.to) return [{ t: 0, end: curve.duration, from: curve.srcIn, to: curve.srcOut, speed: curve.from }];
  const rate = finite(fps) && fps > 0 ? fps : 30;
  const count = Math.min(12000, Math.max(1, Math.ceil(curve.duration * rate - 1e-9)));
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = curve.duration * i / count;
    const end = curve.duration * (i + 1) / count;
    const from = curve.sourceAt(t);
    const to = curve.sourceAt(end);
    out.push({ t, end, from, to, speed: (to - from) / (end - t) });
  }
  return out;
}

/**
 * Apply a ramp to an existing clip, then map its subtitles, keyframes and audio onto the new film clock.
 * `before` is the clip's current constant speed and its film span `[at, at+duration]`; the ramp's source span is
 * `[srcIn, srcOut]` in source seconds. Returns the new duration plus pure mappers for everything attached to it.
 * @param {{ srcIn: number, srcOut: number, from: number, to: number, shape: string, before?: number }} ramp
 */
export function planSpeedRamp(ramp) {
  const curve = buildSpeedCurve(ramp);
  if (!curve.ok) return curve;
  const rawBefore = ramp.before;
  const before = typeof rawBefore === 'number' && Number.isFinite(rawBefore) && rawBefore > 0 ? rawBefore : 1;
  return {
    ...curve,
    segments: speedCurveSegments(curve),
    /** Subtitle cue times on the film: their source offset is preserved. */
    mapCue: (/** @type {{ start: number, end: number }} */ cue) => ({
      start: curve.timeAt(curve.srcIn + cue.start * before),
      end: curve.timeAt(curve.srcIn + cue.end * before),
    }),
    /** Keyframe times on the film: their source offset is preserved. */
    mapKeyframes: (/** @type {readonly { t: number }[]} */ keys) => keys.map((k) => ({ ...k, t: curve.timeAt(curve.srcIn + k.t * before) })),
    /** Audio interval on the film: same map as picture, so speech and music stay in step. */
    mapAudio: (/** @type {{ start: number, end: number }} */ span) => ({
      start: curve.timeAt(curve.srcIn + span.start * before),
      end: curve.timeAt(curve.srcIn + span.end * before),
    }),
    /** Equivalent constant speed over the whole clip (what the film doc stores for a plain reader). */
    equivalentSpeed: curve.srcSpan / curve.duration,
    /** Cut point at the source second `src`, on the new film clock. */
    cutPointAt: (/** @type {number} */ src) => curve.timeAt(src),
  };
}

/**
 * Compose several retimes in order (a ramp, then a whole-film factor, then another ramp): each step's time map
 * feeds the next, so durations, audio, subtitles, keyframes and cut points all stay on one clock.
 * @param {readonly ({ ramp: Parameters<typeof buildSpeedCurve>[0] } | { factor: number })[]} steps
 * @param {{ srcIn: number, srcOut: number }} span
 */
export function composeSpeedMaps(steps, span) {
  if (!Array.isArray(steps) || !steps.length || !span || !finite(span.srcIn) || !finite(span.srcOut) || !(span.srcOut > span.srcIn)) {
    return { ok: false, reason: 'BAD_INPUT' };
  }
  let forward = (/** @type {number} */ t) => t;
  let inverses = [];
  for (const step of steps) {
    if ('factor' in step) {
      if (!finite(step.factor) || !(step.factor > 0)) return { ok: false, reason: 'BAD_FACTOR' };
      const f = step.factor;
      const before = forward;
      forward = (/** @type {number} */ t) => before(t) / f;
      inverses.unshift((/** @type {number} */ t) => t * f);
    } else {
      const c = buildSpeedCurve(step.ramp);
      if (!c.ok) return c;
      const before = forward;
      forward = (/** @type {number} */ t) => c.timeAt(before(t));
      inverses.unshift((/** @type {number} */ t) => c.sourceAt(t));
    }
  }
  const inverse = (/** @type {number} */ t) => inverses.reduce((acc, g) => g(acc), t);
  const start = forward(span.srcIn);
  const end = forward(span.srcOut);
  return {
    ok: true,
    duration: end - start,
    /** Film time (from 0) at source second `src` after every step. */
    timeAt: (/** @type {number} */ src) => forward(src) - start,
    /** Source second at film time `t` (from 0) after every step. */
    sourceAt: (/** @type {number} */ t) => inverse(t + start),
  };
}
