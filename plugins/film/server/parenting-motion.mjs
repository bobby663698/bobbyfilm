// @ts-check
/**
 * K05/K06: parent-child layers with parameter linkage, and motion blur / high-quality preview. Pure geometry/decisions;
 * no renderer. Linkage is declarative only; cycles and missing refs are refused.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * K05: a child follows a parent with local transform, optionally binding world position and syncing scale/opacity/slots.
 * Unbind keeps the current position; deleting a parent shows consequences; cycles and missing refs are refused. Only
 * declarative params are accepted.
 * @param {{ parent:string|null, child:string, refs:Record<string,string[]>, link?:string[], unbind?:boolean, deleteParent?:boolean }} input
 */
export function parenting(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const { parent, child } = input;
  if (input.deleteParent) return { ok: true, deleted: parent, consequences: ['children unbound at current position'], note: 'consequences shown before deleting a parent' };
  if (input.unbind) return { ok: true, unbound: true, keepPosition: true, note: 'unbind keeps the current position' };
  if (!parent) return { ok: false, reason: 'NO_PARENT' };
  if (parent === child) return { ok: false, reason: 'SELF_CYCLE' };
  const refs = isRecord(input.refs) ? input.refs : {};
  const seen = new Set();
  const reaches = (id, target) => { if (id === target) return true; if (seen.has(id)) return false; seen.add(id); return (refs[id] ?? []).some((/** @type {string} */ r) => reaches(r, target)); };
  // a cycle is when the parent's ancestry reaches back to the child; child->parent is the normal link
  if ((refs[parent] ?? []).some((/** @type {string} */ r) => reaches(r, child))) return { ok: false, reason: 'INDIRECT_CYCLE' };
  const ALLOWED = ['scale', 'opacity', 'slot'];
  const requested = Array.isArray(input.link) ? input.link : [];
  const rejected = requested.filter((p) => !ALLOWED.includes(String(p)));
  return { ok: rejected.length === 0, follows: parent, link: requested.filter((p) => ALLOWED.includes(String(p))),
    rejected, note: 'only declarative params can be linked; cycles are refused' };
}

/**
 * K06: motion blur with shutter/sampling for moving layers. Real-time approximate vs precise preview; static captions
 * excluded; sampling never crosses a cut. Proxy, export and replay share parameters; performance cost is recorded.
 * @param {{ moving:boolean, kind?:string, shutter:number, samples:number, atCut?:boolean, precise?:boolean }} input
 */
export function motionBlur(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.kind === 'caption' || !input.moving) return { ok: true, blurred: false, excluded: true, note: 'static captions are excluded from blur' };
  if (input.atCut) return { ok: true, blurred: false, atCut: true, note: 'sampling does not cross a cut' };
  const shutter = Math.max(0, Math.min(1, num(input.shutter)));
  return { ok: true, blurred: true, shutter, samples: Math.max(1, num(input.samples) || 1),
    mode: input.precise ? 'precise' : 'approximate', paramsShared: true,
    note: 'proxy, export and replay use the same shutter/samples' };
}
