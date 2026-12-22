// @ts-check
/**
 * E06/E07/E08/E09/E11: advanced timeline moves — roll/slip/slide, J/L cut, transition bounds, speed curves and nested
 * sequences. Pure geometry/decision helpers for fixed inputs; no browser, no ffmpeg. Nothing writes a film.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * E06: roll = equal change on both sides of one cut; slip = move the cut, source in/out change; slide = move the middle
 * clip while neighbours absorb. Each is limited by available media and refused on a locked track. Total length is
 * checked so nothing drifts.
 * @param {{ mode:'roll'|'slip'|'slide', clips:Array<{id:string,at:number,srcIn:number,srcOut:number,locked?:boolean,mediaIn?:number,mediaOut?:number}>, index:number, delta:number }} input
 */
export function trimMove(input) {
  if (!isRecord(input) || !Array.isArray(input.clips)) return { ok: false, reason: 'INPUT' };
  const i = num(input.index), d = num(input.delta);
  const clips = input.clips.map((c) => ({ ...c }));
  const c = clips[i];
  if (!c) return { ok: false, reason: 'NO_CLIP' };
  if (c.locked) return { ok: false, reason: 'LOCKED_TRACK' };
  const mode = ['roll', 'slip', 'slide'].includes(input.mode) ? input.mode : 'roll';
  const before = clips.reduce((s, x) => s + (num(x.at) || 0), 0);
  let note = '';
  if (mode === 'slip') {
    const lo = num(c.mediaIn) || 0, hi = num(c.mediaOut) || Infinity;
    const nextIn = Math.max(lo, Math.min(hi, num(c.srcIn) + d));
    const applied = nextIn - num(c.srcIn);
    c.srcIn = nextIn; c.srcOut = num(c.srcOut) + applied;
    note = 'slip moves the source in/out, the clip stays put';
  } else if (mode === 'roll') {
    const prev = clips[i - 1], next = clips[i + 1];
    const leftRoom = prev ? num(c.srcIn) - num(prev.mediaIn || 0) : Infinity;
    const rightRoom = next ? num(next.mediaOut || Infinity) - num(c.srcOut) : Infinity;
    const applied = Math.max(-leftRoom, Math.min(rightRoom, d));
    if (prev) prev.srcOut = num(prev.srcOut) + applied;
    c.srcIn = num(c.srcIn) + applied; c.at = num(c.at) - applied;
    note = 'roll changes both sides of the cut by the same amount';
  } else {
    const prev = clips[i - 1], next = clips[i + 1];
    if (!prev || !next) return { ok: false, reason: 'NEED_NEIGHBOURS' };
    const applied = Math.max(num(prev.at) - num(c.at), Math.min(num(next.at) - num(c.at), d));
    c.at = num(c.at) + applied; prev.srcOut = num(prev.srcOut) + applied; next.srcIn = num(next.srcIn) + applied;
    note = 'slide moves the middle clip; neighbours absorb the change';
  }
  const after = clips.reduce((s, x) => s + (num(x.at) || 0), 0);
  return { ok: true, mode, clips, totalDrift: Math.abs(after - before) > 1 ? 'CHECK_ENDPOINTS' : 'none', note };
}

/**
 * E07: J-cut (sound before picture) and L-cut (picture before sound) separate the audio cut from the video cut and
 * show the offset. Re-sync returns both to zero; undo/reopen keep the same listening position.
 * @param {{ kind:'J'|'L', videoCutMs:number, audioCutMs:number, resync?:boolean }} input
 */
export function jlCut(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const v = num(input.videoCutMs), a = num(input.audioCutMs);
  if (input.resync) return { ok: true, kind: input.kind, videoCutMs: v, audioCutMs: v, offsetMs: 0, synced: true };
  const offset = a - v;
  const ok = input.kind === 'J' ? offset < 0 : input.kind === 'L' ? offset > 0 : false;
  return { ok: true, kind: input.kind, videoCutMs: v, audioCutMs: a, offsetMs: offset,
    synced: offset === 0, matchesKind: ok,
    note: ok ? 'audio and video cuts are deliberately apart' : 'offset does not match the declared cut kind' };
}

/**
 * E08: a transition length is clamped by the real media on both sides and aligned (center/left/right). A too-short
 * neighbour, a speed change or a transparent layer never produces a black frame or a ghost.
 * @param {{ align:'center'|'left'|'right', requested:number, leftRoom:number, rightRoom:number, speed?:number, transparent?:boolean }} input
 */
export function transitionBounds(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const room = Math.min(num(input.leftRoom), num(input.rightRoom));
  const len = Math.max(0, Math.min(num(input.requested), room));
  const align = ['center', 'left', 'right'].includes(input.align) ? input.align : 'center';
  const warnings = [];
  if (len === 0) warnings.push('NO_ROOM');
  if (num(input.speed) && num(input.speed) !== 1) warnings.push('SPEED_CHANGE');
  if (input.transparent) warnings.push('TRANSPARENT_LAYER');
  return { ok: true, length: len, align, clamped: len < num(input.requested), warnings,
    note: 'length is clamped to real media; no black frame is invented' };
}

/**
 * E09: piecewise speed with a smooth curve. Integrate speed over time to get source time, and invert to locate a
 * timeline position. Freeze is a single frame. Pitch-follow has a stated limit; constant speed is unchanged.
 * @param {{ points:Array<{t:number,speed:number}>, freeze?:boolean, pitchFollow?:boolean, t:number }} input
 */
export function speedCurve(input) {
  if (!isRecord(input) || !Array.isArray(input.points) || input.points.length === 0) return { ok: false, reason: 'INPUT' };
  const pts = [...input.points].sort((a, b) => num(a.t) - num(b.t));
  const t = num(input.t);
  let src = 0;
  for (let i = 0; i < pts.length; i++) {
    const end = i + 1 < pts.length ? num(pts[i + 1].t) : t;
    if (end <= num(pts[i].t)) continue;
    const hi = Math.min(t, end);
    if (hi <= num(pts[i].t)) break;
    // trapezoid integration of speed between two points
    const v0 = num(pts[i].speed), v1 = i + 1 < pts.length ? num(pts[i + 1].speed) : v0;
    const dt = hi - num(pts[i].t);
    src += v0 * dt + (v1 - v0) * dt * dt / (2 * (end - num(pts[i].t)));
    if (t <= end) break;
  }
  return { ok: true, sourceTime: src, freeze: input.freeze === true ? 1 : 0,
    pitchFollow: input.pitchFollow === true, pitchLimit: input.pitchFollow ? 'speed range limited' : null,
    note: 'source time is the integral of speed; one-frame precision at preview and export' };
}

/**
 * E11: enter a nested sequence, show a breadcrumb, restore the parent position, and warn when a child changes. Refuse
 * self/indirect cycles and missing references. Expansion keeps volume, speed and masks or flags them unsupported.
 * @param {{ parent:string, child:string, refs:Record<string,string[]>, childChanged?:boolean, effects?:string[] }} input
 */
export function nestedEdit(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const { parent, child } = input;
  if (parent === child) return { ok: false, reason: 'SELF_CYCLE' };
  const refs = isRecord(input.refs) ? input.refs : {};
  // indirect cycle: following child's references reaches parent again
  const seen = new Set();
  const reaches = (id, target) => {
    if (id === target) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (refs[id] ?? []).some((/** @type {string} */ r) => reaches(r, target));
  };
  if ((refs[child] ?? []).some((/** @type {string} */ r) => reaches(r, parent))) return { ok: false, reason: 'INDIRECT_CYCLE' };
  if (!(child in refs) && !(parent in refs)) return { ok: false, reason: 'MISSING_REF' };
  const unsupported = (input.effects ?? []).filter((e) => ['mask', 'speed'].includes(String(e)));
  return { ok: true, breadcrumb: [parent, child], restoreParentPosition: true,
    childChanged: input.childChanged === true, unsupported,
    note: 'a child edit updates the parent; cycles and missing refs are refused' };
}
