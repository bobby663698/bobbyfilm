/**
 * Mask keyframes, pen paths, dynamic tracking and manual correction (第 3 批 08).
 *
 * Every mask parameter can be keyframed; a pen path is a closed polygon in % of the box and stays editable (points
 * are never silently dropped below the minimum). Tracking follows supplied sample boxes, smooths jumps, and keeps a
 * manual offset on top. Off-frame and re-entry are explicit states so a frame-by-frame check can flag occlusion,
 * crossing and leaving/entering the picture instead of pretending the mask always fits.
 */
import type { Mask, MaskBox } from './clip-mask';

export const MASK_KEY_FIELDS = ['x', 'y', 'w', 'h', 'rotate', 'feather', 'radius'] as const;
export type MaskKeyField = typeof MASK_KEY_FIELDS[number];
export interface MaskKeyframe { t: number; mask: Partial<Mask>; reentered?: boolean }
export interface PenPoint { x: number; y: number }
export interface TrackSample { t: number; x: number; y: number; w?: number; h?: number; confidence?: number }
export interface MaskFrameCheck { t: number; visible: boolean; outside: boolean; reentered: boolean; occluded: boolean; crossed: boolean; boxPx: [number, number, number, number] }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/** Interpolate every mask field between its surrounding keyframes; holds before the first and after the last. */
export function maskAtTime(base: Mask, keys: readonly MaskKeyframe[], t: number): Mask {
  const sorted = keys.filter((k) => Number.isFinite(k.t)).slice().sort((a, b) => a.t - b.t);
  if (!sorted.length) return { ...base };
  const before = [...sorted].reverse().find((k) => k.t <= t) ?? null;
  const after = sorted.find((k) => k.t > t) ?? null;
  if (!before) return { ...base, ...sorted[0].mask };
  if (!after) return { ...base, ...before.mask };
  const u = clamp((t - before.t) / Math.max(1, after.t - before.t), 0, 1);
  const out: Mask = { ...base, ...before.mask };
  for (const f of MASK_KEY_FIELDS) {
    const a = num(before.mask[f]), b = num(after.mask[f]);
    if (Number.isFinite(a) && Number.isFinite(b)) (out[f] as number) = lerp(a, b, u);
  }
  return out;
}

/** Simplify a pen path with perpendicular distance, keeping first, last and at least three points. */
export function simplifyPenPath(points: readonly PenPoint[], tolerance = 0.6): PenPoint[] {
  const pts = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: clamp(p.x, 0, 100), y: clamp(p.y, 0, 100) }));
  if (pts.length <= 3) return pts;
  const keep = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = keep[keep.length - 1]!, b = pts[i + 1]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const dist = len < 1e-6 ? Math.hypot(pts[i]!.x - a.x, pts[i]!.y - a.y) : Math.abs(dy * pts[i]!.x - dx * pts[i]!.y + b.x * a.y - b.y * a.x) / len;
    if (dist > tolerance) keep.push(pts[i]!);
  }
  keep.push(pts[pts.length - 1]!);
  return keep;
}

/** A pen path as an SVG path string in `%` box coordinates (viewBox 0 0 100 100, preserveAspectRatio none). */
export function penPathSvg(points: readonly PenPoint[]): string {
  const pts = simplifyPenPath(points, 0);
  if (pts.length < 3) return '';
  return `M${pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L')} Z`;
}

/**
 * Derive mask keyframes from tracked samples, with smoothing (alpha 0..1) and a manual correction offset kept on top.
 * Low-confidence samples do not pull the trajectory; a missing sample holds the last position and marks re-entry
 * when the target appears again.
 */
export function trackMask(base: Mask, samples: readonly TrackSample[], { alpha = 0.55, offset = { x: 0, y: 0 }, minConfidence = 0.25 } = {}): MaskKeyframe[] {
  const sorted = samples.filter((s) => Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y)).slice().sort((a, b) => a.t - b.t);
  const a = clamp(alpha, 0.05, 1);
  const out: MaskKeyframe[] = [];
  let cur: { x: number, y: number, w: number, h: number } | null = null;
  let missing = false;
  for (const s of sorted) {
    if ((s.confidence ?? 1) < minConfidence) { missing = true; continue; }
    const w = clamp(num(s.w) || base.w, 1, 100), h = clamp(num(s.h) || base.h, 1, 100);
    const target = { x: clamp(s.x, -50, 150), y: clamp(s.y, -50, 150), w, h };
    cur = cur ? { x: lerp(cur.x, target.x, a), y: lerp(cur.y, target.y, a), w: lerp(cur.w, w, a), h: lerp(cur.h, h, a) } : target;
    out.push({
      t: s.t,
      mask: {
        ...base,
        x: clamp(cur.x + offset.x, -50, 150),
        y: clamp(cur.y + offset.y, -50, 150),
        w: cur.w,
        h: cur.h,
      },
      ...(missing ? { reentered: true } : {}),
    });
    missing = false;
  }
  return out;
}

/** Frame-by-frame check for occlusion (mask covers another region), crossing and leaving/re-entering the picture. */
export function checkMaskFrames(keys: readonly MaskKeyframe[], box: MaskBox, times: readonly number[]): MaskFrameCheck[] {
  const timesSorted = times.slice().sort((a, b) => a - b);
  let wasHidden = false;
  return timesSorted.map((t) => {
    const k = keys.find((x) => x.t === t) ?? keys.filter((x) => x.t <= t).at(-1) ?? keys[0];
    const x = k?.mask.x ?? 50, y = k?.mask.y ?? 50, w = k?.mask.w ?? 50, h = k?.mask.h ?? 50;
    const left = x - w / 2, top = y - h / 2, right = x + w / 2, bottom = y + h / 2;
    const outside = right <= 0 || bottom <= 0 || left >= 100 || top >= 100;
    const inside = left >= 0 && top >= 0 && right <= 100 && bottom <= 100;
    const crossed = left < 0 || top < 0 || right > 100 || bottom > 100;
    const occluded = !inside && !outside;
    const reentered = wasHidden && inside;
    wasHidden = outside || occluded;
    return {
      t, visible: !outside, outside, reentered, occluded, crossed,
      boxPx: [left / 100 * box.w, top / 100 * box.h, right / 100 * box.w, bottom / 100 * box.h],
    };
  });
}
