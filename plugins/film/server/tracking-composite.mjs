// @ts-check
/**
 * V05/V06: tracking correction with local遮挡 and compositing order/boundary recheck. Pure decisions; no real feature
 * tracking or renderer. An automatic track result is never written as a guaranteed privacy mask.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * V05: manual anchor interpolation first, then local feature/template matching to generate an editable track. A lost
 * track pauses and is marked, with reselect/partial recompute/blur/mosaic. Lost ranges are marked; a completed auto
 * track is NOT claimed as a guaranteed privacy mask.
 * @param {{ anchors:Array<{t:number,x:number,y:number}>, lostRanges?:Array<{from:number,to:number}>, autoComplete?:boolean, maskMode?:'blur'|'mosaic'|'none' }} input
 */
export function tracking(input) {
  if (!isRecord(input) || !Array.isArray(input.anchors)) return { ok: false, reason: 'INPUT' };
  const anchors = input.anchors.map((a) => ({ ...a }));
  const lost = Array.isArray(input.lostRanges) ? input.lostRanges : [];
  const paused = lost.length > 0;
  return { ok: true, anchors, lostRanges: lost, paused,
    editable: true, maskMode: input.maskMode ?? 'none',
    privacyGuaranteed: false,
    note: input.autoComplete ? 'auto track finished but is NOT a guaranteed privacy mask; verify manually' : 'lost ranges marked; manual correction supported' };
}

/** Fixed evaluation order for compositing (V06). */
export const COMPOSITE_ORDER = ['mask', 'transform', 'filter', 'blend', 'adjustment'];

/**
 * V06: fix the evaluation order of mask/transform/filter/blend/adjustment and record compatible behaviour. Exclude
 * inconsistent render paths; fall back to composite when needed. Compare still/motion/first/last at T7.
 * @param {{ path:string, transparent:boolean, multiTrack:boolean, nested:boolean, ratios:string[] }} input
 */
export function compositeOrder(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const consistent = input.path !== 'fast-preview';
  const fallback = !consistent;
  const checked = ['still', 'motion', 'first', 'last'];
  return { ok: true, order: COMPOSITE_ORDER, path: input.path, consistent, fallback,
    scenarios: { transparent: input.transparent, multiTrack: input.multiTrack, nested: input.nested, ratios: input.ratios ?? [] },
    checked, note: fallback ? 'inconsistent path rerouted through composite' : 'fixed evaluation order shared by preview and export' };
}
