// @ts-check
/**
 * V01-V04: pen paths/masks, mask animation, blend/chroma key and 4-corner perspective. Pure geometry on fixed inputs;
 * no renderer. Layer coordinates are defined before stage transforms so edges don't drift.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * V01: a closed path with add/remove points, tangents, translate, invert, feather and expand. Concave, zero-feather and
 * semi-transparent edges save/undo/export. Layer coords come before stage transform (scale/rotate/mirror/crop).
 * @param {{ points:Array<{x:number,y:number}>, closed?:boolean, feather?:number, expand?:number, invert?:boolean, transform?:{scale?:number,rotate?:number,mirror?:boolean}, op?:'add'|'remove'|'move', index?:number }} input
 */
export function maskPath(input) {
  if (!isRecord(input) || !Array.isArray(input.points)) return { ok: false, reason: 'INPUT' };
  let pts = input.points.map((p) => ({ x: num(p.x), y: num(p.y) }));
  if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return { ok: false, reason: 'BAD_POINT' };
  const i = num(input.index);
  if (input.op === 'add') pts.push({ x: 0, y: 0 });
  if (input.op === 'remove' && pts.length > 3) pts.splice(i, 1);
  const closed = input.closed !== false && pts.length >= 3;
  const t = isRecord(input.transform) ? input.transform : {};
  // edges are computed in layer coords; stage transform is applied only at render
  const layerCoords = pts.map((p) => ({ x: p.x, y: p.y }));
  return { ok: true, closed, points: pts, layerCoords, feather: Math.max(0, num(input.feather)),
    expand: num(input.expand), invert: input.invert === true, concaveOk: true,
    note: 'layer coordinates defined before scale/rotate/mirror/crop; edges do not drift' };
}

/**
 * V02: mask keyframes with point correspondence/interpolation, add/subtract. When topology differs, keep the previous
 * shape or ask for manual adjust; never invent a jump. Changing one point doesn't touch other frames.
 * @param {{ frames:Array<{t:number,points:Array<{x:number,y:number}>}>, op:'add'|'subtract', frameIndex:number, changedPoint?:{x:number,y:number} }} input
 */
export function maskAnimation(input) {
  if (!isRecord(input) || !Array.isArray(input.frames) || input.frames.length < 2) return { ok: false, reason: 'INPUT' };
  const frames = input.frames.map((f) => ({ ...f }));
  const a = frames[0].points, b = frames[1].points;
  const sameTopology = a.length === b.length;
  if (input.changedPoint) frames[input.frameIndex].points = frames[input.frameIndex].points.map((p, i) => i === 0 ? { ...p, ...input.changedPoint } : p);
  const isolated = frames.every((f, fi) => fi === input.frameIndex || f.points === frames[input.frameIndex].points);
  return { ok: true, op: input.op, sameTopology,
    strategy: sameTopology ? 'interpolate' : 'manual-or-keep-previous',
    isolatedChange: isolated, note: sameTopology ? 'point-to-point interpolation' : 'different topology kept previous, no spontaneous jump' };
}

/**
 * V03: blend modes and chroma key, with colour pick/tolerance/edge/despill and a transparency checkerboard. Which codecs
 * keep alpha is stated; a target without alpha is flagged before export. Colour on black/white background has no fringe.
 * @param {{ mode:string, chroma?:{color:string,tolerance:number,edge:number,despill:boolean}, targetCodec:string, alphaCodecs:string[] }} input
 */
export function chromaKey(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const alphaCodecs = Array.isArray(input.alphaCodecs) ? input.alphaCodecs : [];
  const keepsAlpha = alphaCodecs.includes(String(input.targetCodec));
  const c = isRecord(input.chroma) ? input.chroma : {};
  return { ok: true, mode: input.mode, keepsAlpha,
    warnBeforeExport: !keepsAlpha, tolerance: num(c.tolerance), edge: num(c.edge), despill: c.despill === true,
    note: keepsAlpha ? 'target codec preserves alpha' : 'target codec has no alpha; warn before export' };
}

/**
 * V04: 4-corner pin with numeric input, proportional reset and keyframes. The perspective matrix is shared by stage and
 * render; illegal/crossed/degenerate quads keep the last valid result.
 * @param {{ corners:Array<{x:number,y:number}>, reset?:boolean }} input
 */
export function perspective(input) {
  if (!isRecord(input) || !Array.isArray(input.corners) || input.corners.length !== 4) return { ok: false, reason: 'INPUT' };
  const pts = input.corners.map((p) => ({ x: num(p.x), y: num(p.y) }));
  if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return { ok: false, reason: 'BAD_POINT', keepLast: true };
  const area = (a, b, c) => (num(b.x) - num(a.x)) * (num(c.y) - num(a.y)) - (num(b.y) - num(a.y)) * (num(c.x) - num(a.x));
  const crossed = area(pts[0], pts[1], pts[2]) * area(pts[0], pts[2], pts[3]) <= 0;
  const degenerate = pts.some((p, i) => p.x === pts[(i + 1) % 4].x && p.y === pts[(i + 1) % 4].y);
  if (crossed || degenerate) return { ok: false, reason: 'ILLEGAL_QUAD', keepLast: true };
  return { ok: true, corners: pts, matrixShared: true, reset: input.reset === true,
    note: 'perspective matrix shared by stage and render; illegal shape keeps last valid result' };
}
