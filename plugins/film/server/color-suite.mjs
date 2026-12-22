// @ts-check
/**
 * C01/C02: unified color adjustments with a reference frame and local scopes (luma waveform, RGB parade, vectorscope).
 * Pure decisions/measurements on fixed numeric samples; no WebGL, no real image. Bypass returns the original; scopes
 * report what they observe (source / processed / composite) and don't sample transparent empty areas.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * C01: apply a set of color adjustments in a defined order; bypass returns the original frame. Copying color from one
 * shot to another does not overwrite masks or position. An unsupported HDR path is stated, not silently applied.
 * @param {{ frame:number, adjust:Record<string,number>, bypass?:boolean, copyFields?:string[], hdr?:boolean }} input
 */
export function colorAdjust(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.bypass) return { ok: true, value: num(input.frame), bypassed: true, note: 'bypass returns the original frame' };
  const order = ['whiteBalance', 'exposure', 'contrast', 'hsl', 'curve', 'colorWheel', 'lut'];
  let value = num(input.frame);
  const applied = [];
  for (const k of order) {
    if (isRecord(input.adjust) && Number.isFinite(input.adjust[k])) { value += num(input.adjust[k]); applied.push(k); }
  }
  const copy = Array.isArray(input.copyFields) ? input.copyFields.filter((f) => !['mask', 'position'].includes(String(f))) : [];
  return { ok: true, value, applied, copied: copy, preserves: ['mask', 'position'],
    hdrLimited: input.hdr === true,
    note: input.hdr ? 'HDR path is not supported; adjustment stays in SDR' : 'adjustments applied in fixed order' };
}

/**
 * C02: measure scopes on numeric samples. Grey steps are monotonic; neutral grey sits at the vector center; RGB colour
 * blocks match their channel. Transparent samples are excluded so an empty area can't pollute statistics.
 * @param {{ samples:Array<{r:number,g:number,b:number,a?:number}>, observe:'source'|'processed'|'composite', throttle?:boolean }} input
 */
export function scopes(input) {
  if (!isRecord(input) || !Array.isArray(input.samples)) return { ok: false, reason: 'INPUT' };
  const valid = input.samples.filter((s) => (s.a ?? 1) > 0);
  const luma = valid.map((s) => 0.2126 * num(s.r) + 0.7152 * num(s.g) + 0.0722 * num(s.b));
  const monotonic = luma.every((v, i) => i === 0 || v >= luma[i - 1] - 1e-6);
  const neutral = valid.find((s) => Math.abs(num(s.r) - num(s.g)) < 2 && Math.abs(num(s.g) - num(s.b)) < 2);
  const routed = valid.reduce((acc, s) => { acc.r += num(s.r); acc.g += num(s.g); acc.b += num(s.b); return acc; }, { r: 0, g: 0, b: 0 });
  return { ok: true, observe: input.observe, samples: valid.length, dropped: input.samples.length - valid.length,
    lumaMin: Math.min(...luma), lumaMax: Math.max(...luma), monotonic,
    vectorCenter: !!neutral, rgbParade: routed,
    throttled: input.throttle === true,
    note: 'transparent samples are excluded; the observed source is labelled' };
}
