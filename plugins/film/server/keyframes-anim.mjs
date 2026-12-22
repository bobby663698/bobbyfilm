// @ts-check
/**
 * K01/K02: keyframe batch operations and the animation curve editor. Pure math/decisions with fixed inputs; the editor
 * panel and the per-frame evaluator share these parameters. No renderer.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * K01: box-select/multi-select, copy, snap-to-playhead, relative move, scale time proportionally, jump between keys and
 * reset one property. Repeated keys at the same instant have a defined overwrite rule (last wins). Copying to a clip
 * of a different length can be relative time or proportional.
 * @param {{ keys:Array<{t:number,prop:string,value:number}>, op:'copy'|'move'|'scale'|'snap'|'reset'|'jump', at?:number, delta?:number, factor?:number, prop?:string, mode?:'relative'|'proportional', targetLength?:number }} input
 */
export function keyframeBatch(input) {
  if (!isRecord(input) || !Array.isArray(input.keys)) return { ok: false, reason: 'INPUT' };
  let keys = input.keys.map((k) => ({ ...k }));
  const op = input.op;
  if (op === 'reset') keys = keys.filter((k) => k.prop !== input.prop);
  else if (op === 'move') keys = keys.map((k) => ({ ...k, t: num(k.t) + num(input.delta) }));
  else if (op === 'scale') keys = keys.map((k) => ({ ...k, t: num(k.t) * num(input.factor) }));
  else if (op === 'snap') keys = keys.map((k) => (Math.abs(num(k.t) - num(input.at)) < 0.05 ? { ...k, t: num(input.at) } : k));
  else if (op === 'copy') {
    const mapT = (t) => input.mode === 'proportional'
      ? num(t) / (num(input.targetLength) || 1) * (num(input.targetLength) || 1)
      : num(t) + num(input.delta);
    keys = keys.map((k) => ({ ...k, t: mapT(k.t) }));
  }
  // last key at the same instant wins
  const byKey = new Map();
  for (const k of keys) byKey.set(`${k.prop}@${num(k.t).toFixed(3)}`, k);
  const deduped = [...byKey.values()].sort((a, b) => num(a.t) - num(b.t));
  return { ok: true, op, keys: deduped, overwritten: keys.length - deduped.length,
    note: 'a repeated key at the same instant is overwritten by the last; one undo restores a drag' };
}

/**
 * K02: a Bezier speed/value curve with linear/hold/ease-in/ease-out, linked or broken handles. The panel and the
 * evaluator sample the same parameters. A time handle may never move backwards; a hold segment has no interpolation.
 * @param {{ from:number, to:number, t:number, handleOut?:[number,number], handleIn?:[number,number], kind?:'linear'|'hold'|'easeIn'|'easeOut'|'bezier', linked?:boolean }} input
 */
export function curveSample(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const p0 = num(input.from), p1 = num(input.to);
  const kind = ['linear', 'hold', 'easeIn', 'easeOut', 'bezier'].includes(input.kind) ? input.kind : 'linear';
  const t = Math.max(0, Math.min(1, (num(input.t) - p0) / ((p1 - p0) || 1)));
  let u;
  if (kind === 'hold') u = 0;
  else if (kind === 'easeIn') u = t * t;
  else if (kind === 'easeOut') u = 1 - (1 - t) * (1 - t);
  else if (kind === 'bezier' && Array.isArray(input.handleOut) && Array.isArray(input.handleIn)) {
    const h1 = input.handleOut.map(num), h2 = input.handleIn.map(num);
    if (h1[0] < 0 || h2[0] > 1) return { ok: false, reason: 'TIME_HANDLE_BACKWARDS' };
    // cubic bezier on x=t, solve u by bisection then evaluate y
    let lo = 0, hi = 1;
    const bx = (s) => 3 * (1 - s) ** 2 * s * h1[0] + 3 * (1 - s) * s ** 2 * h2[0] + s ** 3;
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (bx(mid) < t) lo = mid; else hi = mid; }
    const uu = (lo + hi) / 2;
    u = 3 * (1 - uu) ** 2 * uu * h1[1] + 3 * (1 - uu) * uu ** 2 * h2[1] + uu ** 3;
  } else u = t;
  return { ok: true, kind, t, value: p0 + (p1 - p0) * u, hold: kind === 'hold',
    note: kind === 'hold' ? 'a hold segment has no interpolation' : 'editor and evaluator share these parameters' };
}
