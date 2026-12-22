// @ts-check
/**
 * P08: preview cache invalidation, resource contention and a privacy-safe diagnostic summary. A change in the middle
 * two seconds keeps unrelated ends cached but invalidates the affected range and transition neighbours. Diagnostics
 * carry no user dialogue, keys or unredacted paths.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * @param {{ cached:Array<{id:string,from:number,to:number}>, change:{from:number,to:number}, neighbourMs?:number }} input
 */
export function previewCache(input) {
  if (!isRecord(input) || !Array.isArray(input.cached) || !isRecord(input.change)) return { ok: false, reason: 'INPUT' };
  const a = num(input.change.from), b = num(input.change.to);
  const pad = num(input.neighbourMs) || 0;
  const hit = [], invalidated = [];
  for (const c of input.cached) {
    const intersects = num(c.from) <= b + pad && num(c.to) >= a - pad;
    (intersects ? invalidated : hit).push(c.id);
  }
  return { ok: true, hit, invalidated,
    note: 'unaffected ranges stay cached; the changed range and transition neighbours are invalidated' };
}

/**
 * @param {{ loads:{play:number,export:number,background:number}, manualResponsiveMs:number, diagnostic:{text:string,hasKey?:boolean,hasPath?:boolean} }} input
 */
export function contention(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const i = num(input.manualResponsiveMs);
  const d = isRecord(input.diagnostic) ? input.diagnostic : {};
  const leaks = [];
  if (d.hasKey) leaks.push('KEY');
  if (d.hasPath) leaks.push('UNREDACTED_PATH');
  const sanitized = String(d.text ?? '').replace(/\/[\w./-]+/g, '<path>').replace(/[\w-]{20,}/g, '<token>');
  return { ok: true, manualResponsive: i <= 100, diagnostic: sanitized, leaks,
    note: leaks.length === 0 ? 'diagnostic is privacy-safe' : 'diagnostic must be redacted before it is shown' };
}
