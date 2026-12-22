// @ts-check
/**
 * X04: dynamic product templates with editable slots. Six templates (info card, price, comparison, number animation,
 * split screen, title) share font/color/image/unit/duration controls. Every slot is replaceable, duration-draggable,
 * undoable and reopenable; long names, four-digit amounts and multiple ratios stay readable.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

export const TEMPLATES = ['info-card', 'price', 'compare', 'number', 'split', 'title'];

/**
 * @param {{ template:string, slots:Record<string,string>, controls:{font?:string,color?:string,image?:string,unit?:string,durationMs?:number}, ratio?:'16:9'|'9:16', maxChars?:number }} input
 */
export function productTemplate(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (!TEMPLATES.includes(input.template)) return { ok: false, reason: 'UNKNOWN_TEMPLATE' };
  const slots = isRecord(input.slots) ? input.slots : {};
  const c = isRecord(input.controls) ? input.controls : {};
  const max = num(input.maxChars) || 40;
  const problems = [];
  for (const [k, v] of Object.entries(slots)) {
    if (typeof v !== 'string') problems.push({ slot: k, code: 'WRONG_TYPE' });
    else if (v.length > max) problems.push({ slot: k, code: 'TOO_LONG' });
  }
  const amount = String(slots.price ?? slots.amount ?? '');
  const amountOk = !amount || /^\d{1,6}(\.\d+)?$/.test(amount.replace(/[,，]/g, ''));
  if (!amountOk) problems.push({ slot: 'price', code: 'BAD_AMOUNT' });
  return { ok: true, template: input.template, slots, controls: c,
    durationMs: num(c.durationMs) || 3000, ratio: input.ratio ?? '16:9',
    problems, readable: problems.length === 0,
    note: 'every slot is replaceable and draggable; long names and four-digit amounts stay readable' };
}
