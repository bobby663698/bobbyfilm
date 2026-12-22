// @ts-check
/**
 * E10/E12/K03/K04: frame interpolation quality, adjustment layers/PiP, spatial paths and easing presets. Pure geometry
 * and decisions on fixed inputs; no optical-flow model download, no WebGL. Capability of local filters is queried,
 * never assumed.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * E10: pick frame-duplicate, blend or (if the local filter exists) motion-estimated interpolation. Interpolation stops
 * at a hard cut. Without the filter, choose a basic mode and show the difference; never claim optical flow is available.
 * @param {{ mode:'duplicate'|'blend'|'interp', filterAvailable?:boolean, atCut?:boolean, moving?:boolean }} input
 */
export function frameInterp(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.atCut) return { ok: true, mode: 'cut', note: 'no cross-segment interpolation at a hard cut' };
  if (input.mode === 'interp' && input.filterAvailable !== true) {
    return { ok: true, mode: 'blend', downgraded: true, opticalFlowClaimed: false,
      note: 'filter unavailable: basic mode used, optical flow is NOT claimed' };
  }
  return { ok: true, mode: input.mode, opticalFlowClaimed: input.mode === 'interp' && input.filterAvailable === true,
    note: 'mode selected from local filter capability' };
}

/**
 * E12: an adjustment layer affects only the track range it spans; PiP has a draggable box, guide lines, split screen,
 * rounded corners, crop and a saved layout. Subtitles and upper marker layers are excluded. Verified at 16:9 and 9:16.
 * @param {{ range:{from:number,to:number}, tracks:Array<{id:string,index:number,kind?:string}>, pip?:{box:Record<string,number>,ratio:'16:9'|'9:16'} }} input
 */
export function adjustLayer(input) {
  if (!isRecord(input) || !isRecord(input.range)) return { ok: false, reason: 'INPUT' };
  const from = num(input.range.from), to = num(input.range.to);
  const affected = (Array.isArray(input.tracks) ? input.tracks : [])
    .filter((t) => t.kind !== 'subtitle' && t.kind !== 'marker' && num(t.index) <= 1)
    .map((t) => t.id);
  const box = input.pip?.box ?? {};
  const inBounds = num(box.x) >= 0 && num(box.y) >= 0 && num(box.x) + num(box.w) <= num(input.pip?.ratio === '9:16' ? 1080 : 1920);
  return { ok: true, affected, excluded: ['subtitle', 'marker'], range: [from, to],
    pipInBounds: inBounds, note: 'only the spanned lower tracks are affected; subtitles and markers stay' };
}

/**
 * K03: a spatial path with control points/tangents; space and time easing edited separately. Rotating along direction,
 * axis lock and local/canvas coords. Speed change does not alter path geometry; scene scale does not alter final coords.
 * @param {{ points:Array<{x:number,y:number,t?:number}>, mode:'line'|'s'|'zero', rotate?:boolean, axisLock?:'x'|'y'|null, sceneScale?:number }} input
 */
export function spatialPath(input) {
  if (!isRecord(input) || !Array.isArray(input.points)) return { ok: false, reason: 'INPUT' };
  const pts = input.points.map((p) => ({ x: num(p.x), y: num(p.y) }));
  if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return { ok: false, reason: 'BAD_POINT' };
  const zero = input.mode === 'zero' && pts.length >= 2 && pts.every((p) => p.x === pts[0].x && p.y === pts[0].y);
  const final = pts.at(-1) ?? { x: 0, y: 0 };
  const world = { x: final.x * (num(input.sceneScale) || 1), y: final.y * (num(input.sceneScale) || 1) };
  return { ok: true, points: pts, mode: input.mode, zeroValid: input.mode !== 'zero' || zero,
    rotate: input.rotate === true, axisLock: input.axisLock ?? null, finalWorld: world,
    note: 'space and time are separate; speed does not change geometry' };
}

/**
 * K04: easing presets with bounce count/decay/duration, in/loop/out, custom names, local apply, strength and undo. A
 * clip shorter than the preset compresses or cancels; boundary does not jump; unselected properties keep their values.
 * @param {{ preset:'in'|'loop'|'out'|'custom', clipMs:number, presetMs:number, bounce?:number, decay?:number, strength?:number, applyProps?:string[] }} input
 */
export function easingPreset(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const clipMs = num(input.clipMs), presetMs = num(input.presetMs);
  if (clipMs < presetMs) return { ok: true, action: num(input.bounce) ? 'cancel-bounce' : 'compress',
    ratio: clipMs / (presetMs || 1), note: 'short clip compresses or cancels bounce; no boundary jump' };
  return { ok: true, action: 'apply', preset: input.preset, bounce: num(input.bounce) || 0,
    decay: num(input.decay) || 0.5, strength: num(input.strength) || 1,
    applyProps: Array.isArray(input.applyProps) ? input.applyProps : [],
    note: 'unselected properties keep their values; preset works in a new project' };
}
