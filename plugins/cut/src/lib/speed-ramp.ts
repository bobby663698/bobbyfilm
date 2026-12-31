/**
 * Apply a six-shape speed curve (06) to one clip as ordinary timeline edits, so preview, save/reopen and export
 * all use the same constant-speed pieces the existing renderer already plays. One curve is one undo step:
 * the clip is split on frame boundaries, each piece gets the speed that lands on the exact source↔film map,
 * and whatever follows on the track ripples by the change in length. Subtitles, keyframes, audio and cut points
 * are mapped by the same function, so they stay on one clock across repeated ramps.
 */
import {
  draftOf, findInDraft, type EditModel, type Op,
  SPEED_CURVE_MIN, SPEED_CURVE_MAX, SPEED_CURVE_SHAPES,
  buildSpeedCurve, speedCurveSegments, shapeAt,
} from '@bobbyfilm/film/page';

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
  const start = c.startMs / 1000;
  const following = found.track.clips.filter(other => other.id !== clipId && other.startMs >= c.endMs - 1e-6);
  const ripple = ramp.ripple !== false && Math.abs(delta) > 0.5;
  const nextAt = (ms: number) => ripple ? r3((ms + delta) / 1000) : ms / 1000;
  const touching = following.find(other => Math.abs(other.startMs - c.endMs) < 1e-6);
  if (ramp.ripple === false && following.some(other => other.startMs < c.startMs + curve.duration * 1000 - 1e-6)) {
    return { ok: false, reason: 'OVERLAP' };
  }
  // A split can carry exact times. A separate move rounds its destination to milliseconds,
  // leaving samples such as 2/30 between two pieces. Give both sides the same boundary.
  const boundary = (t: number) => {
    const abs = start + t;
    const frame = Math.round(abs * fps) / fps;
    return Math.abs(frame - abs) <= 4 * Number.EPSILON * Math.max(1, abs) ? frame : abs;
  };
  const end = touching && ramp.ripple !== false ? nextAt(touching.startMs) : boundary(curve.duration);
  const speedOf = (i: number) => {
    const seg = segments[i]!;
    // The following clip still moves on the millisecond clock. Fit just the final piece to that cut.
    const until = i === segments.length - 1 ? end : boundary(seg.end);
    const speed = (seg.to - seg.from) / (until - boundary(seg.t));
    return speed === 1 ? null : Math.min(SPEED_CURVE_MAX, Math.max(SPEED_CURVE_MIN, speed));
  };
  const used = new Set(model.flatMap(track => track.clips.map(clip => clip.id)));
  let current = clipId;
  let suffix = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    let rightId: string;
    do rightId = `${clipId}-r${++suffix}`; while (used.has(rightId));
    ops.push({
      op: 'split', clip: current, frameCut: fps,
      left: { time: [seg.from, seg.to], speed: speedOf(i) },
      right: { at: boundary(seg.end), time: [seg.to, srcOut], speed: speedOf(i + 1) },
      rightId,
    });
    current = rightId;
  }
  ops.push({ op: 'props', edits: [{ clip: current, prop: 'speed', value: speedOf(segments.length - 1) }] });
  if (ripple) {
    for (const other of following) ops.push({ op: 'move', clip: other.id, at: nextAt(other.startMs) });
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
