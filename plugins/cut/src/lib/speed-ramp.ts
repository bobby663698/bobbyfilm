/**
 * Apply a six-shape speed curve (06) to one clip as ordinary timeline edits, so preview, save/reopen and export
 * all use the same constant-speed pieces the existing renderer already plays. One curve is one undo step:
 * the clip is split on frame boundaries, each piece gets the speed that lands on the exact source↔film map,
 * and whatever follows on the track ripples by the change in length. Subtitles, keyframes, audio and cut points
 * are mapped by the same function, so they stay on one clock across repeated ramps.
 */
import { draftOf, findInDraft, type EditModel, type Op } from '@bobbyfilm/film/page';
import {
  SPEED_CURVE_MIN, SPEED_CURVE_MAX, SPEED_CURVE_SHAPES,
  buildSpeedCurve, speedCurveSegments, shapeAt,
} from '../../../film/lib/speed-curve.mjs';

export type SpeedCurveShape = (typeof SPEED_CURVE_SHAPES)[number];
export { SPEED_CURVE_MIN, SPEED_CURVE_MAX, SPEED_CURVE_SHAPES, buildSpeedCurve, shapeAt };

export interface SpeedRampInput {
  /** Start and end speed, 0.1×–10×. */
  from: number;
  to: number;
  shape: SpeedCurveShape;
  /** Film fps, so each constant-speed piece is one frame. */
  fps?: number;
  /** Ripple following clips on the same track by the length change (default true). */
  ripple?: boolean;
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

export interface SpeedRampPlan {
  ok: true;
  ops: Op[];
  /** New film length of the clip (ms). */
  durationMs: number;
  /** The exact source↔film map of the curve. */
  curve: ReturnType<typeof buildSpeedCurve>;
  /** Constant-speed pieces the ops write. */
  segments: ReturnType<typeof speedCurveSegments>;
  /** Equivalent constant speed over the whole clip. */
  equivalentSpeed: number;
  /** Map a subtitle cue's old film seconds (relative to the clip) onto the new film seconds. */
  mapCue: (cue: { start: number; end: number }) => { start: number; end: number };
  /** Map a clip's own keyframe times (old film seconds) onto the new film seconds. */
  mapKeyframes: (keys: readonly { t: number }[]) => { t: number }[];
  /** Map an audio interval (old film seconds) onto the new film seconds. */
  mapAudio: (span: { start: number; end: number }) => { start: number; end: number };
  /** New film time of a source second, in seconds. */
  cutPointAt: (src: number) => number;
}

/**
 * Plan a ramp as split + props + move ops on `model` (one clip, unlocked track).
 * Returns `{ ok: false, reason }` for a missing/locked clip, a bad shape or a speed outside 0.1×–10×.
 */
export function planSpeedRampOps(model: EditModel, clipId: string, ramp: SpeedRampInput): SpeedRampPlan | { ok: false; reason: string } {
  const draft = draftOf(model);
  const found = findInDraft(draft, clipId);
  if (!found) return { ok: false, reason: 'NO_CLIP' };
  if (found.track.locked) return { ok: false, reason: 'LOCKED_TRACK' };
  const c = found.clip;
  if (!(c.endMs > c.startMs) || !(c.speed > 0)) return { ok: false, reason: 'BAD_CLIP' };
  const srcIn = c.inMs / 1000;
  const srcOut = srcIn + ((c.endMs - c.startMs) * c.speed) / 1000;
  const curve = buildSpeedCurve({ srcIn, srcOut, from: ramp.from, to: ramp.to, shape: ramp.shape });
  if (!curve.ok) return curve;
  const fps = Number.isFinite(ramp.fps) && ramp.fps! > 0 ? ramp.fps! : 30;
  const segments = speedCurveSegments(curve, fps);
  if (!segments.length) return { ok: false, reason: 'NO_SEGMENTS' };
  const before = c.speed;
  const oldLen = c.endMs - c.startMs;
  const delta = curve.duration * 1000 - oldLen;
  const ops: Op[] = [];
  let current = clipId;
  const speedOf = (v: number) => Math.abs(v - 1) > 1e-4 ? r4(v) : null;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    const rightId = `${clipId}-r${i + 1}`;
    const restEnd = segments.at(-1)!.to;
    ops.push({
      op: 'split', clip: current,
      left: { time: [r3(seg.from), r3(seg.to)], speed: speedOf(seg.speed) },
      right: { time: [r3(seg.to), r3(restEnd)], speed: speedOf(segments[i + 1]!.speed) },
      rightId,
    });
    /* the right half inherits `at` from the clip it was split off; place it at the next frame boundary */
    ops.push({ op: 'move', clip: rightId, at: r3((c.startMs + seg.end * 1000) / 1000) });
    current = rightId;
  }
  const last = segments.at(-1)!;
  ops.push({ op: 'props', edits: [{ clip: current, prop: 'speed', value: speedOf(last.speed) }] });
  if (ramp.ripple !== false && Math.abs(delta) > 0.5) {
    for (const other of found.track.clips) {
      if (other.id === clipId || other.startMs < c.endMs - 1) continue;
      ops.push({ op: 'move', clip: other.id, at: r3((other.startMs + delta) / 1000) });
    }
  }
  const map = (oldFilmSec: number): number => curve.timeAt(srcIn + oldFilmSec * before);
  return {
    ok: true, ops, durationMs: curve.duration * 1000, curve, segments,
    equivalentSpeed: curve.srcSpan / curve.duration,
    mapCue: (cue) => ({ start: map(cue.start), end: map(cue.end) }),
    mapKeyframes: (keys) => keys.map((k) => ({ ...k, t: map(k.t) })),
    mapAudio: (span) => ({ start: map(span.start), end: map(span.end) }),
    cutPointAt: (src) => curve.timeAt(src),
  };
}
