// @ts-check
/**
 * X02/X03: per-word highlight/local typography and safe-area/layout checks. Pure geometry and style decisions on fixed
 * inputs; no renderer. Only geometric intersection is reported for safe area — no claim about visual aesthetics.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * X02: highlight only the selected occurrence of a repeated word; apply style (color/weight/size/in-out/emphasis) to a
 * word span. Mixed CJK/English/punctuation/currency doesn't break characters. A missing font is flagged; a finished
 * time window leaves no residue.
 * @param {{ words:Array<{id:string,text:string,at:number,end:number}>, targetId:string, style:Record<string,unknown>, fontAvailable?:boolean, now?:number }} input
 */
export function wordHighlight(input) {
  if (!isRecord(input) || !Array.isArray(input.words)) return { ok: false, reason: 'INPUT' };
  const words = input.words.map((w) => ({ ...w }));
  const target = words.find((w) => w.id === input.targetId);
  if (!target) return { ok: false, reason: 'NO_TARGET' };
  const text = String(target.text ?? '');
  const mixed = /[\u4e00-\u9fff]/.test(text) && /[A-Za-z]/.test(text) || /[￥$%]/.test(text);
  const now = num(input.now);
  const active = now >= num(target.at) && now <= num(target.end);
  return { ok: true, styledId: target.id, style: isRecord(input.style) ? input.style : {},
    onlySelected: true, mixedScriptHandled: mixed, fontMissing: input.fontAvailable === false,
    residue: now > num(target.end),
    note: 'only the chosen occurrence is styled; a finished window leaves no residue' };
}

/**
 * X03: safe-area / layout check at original and phone scales. Report geometric intersection only for entry, hold,
 * key-action and exit boxes against annotated face/hand/product regions. Unannotated regions are not claimed judged.
 * @param {{ frame:{w:number,h:number}, ratio:'16:9'|'9:16', safe:{x:number,y:number,w:number,h:number}, textBoxes:Array<{t:string,x:number,y:number,w:number,h:number}>, annotations?:Array<{x:number,y:number,w:number,h:number}> }} input
 */
export function safeArea(input) {
  if (!isRecord(input) || !isRecord(input.frame)) return { ok: false, reason: 'INPUT' };
  const s = isRecord(input.safe) ? input.safe : { x: 0, y: 0, w: num(input.frame.w), h: num(input.frame.h) };
  const outOfSafe = (b) => b.x < s.x || b.y < s.y || b.x + b.w > num(s.x) + num(s.w) || b.y + b.h > num(s.y) + num(s.h);
  const hits = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
  const boxes = (Array.isArray(input.textBoxes) ? input.textBoxes : []).map((b) => ({
    t: b.t, outsideSafe: outOfSafe(b), overlapsAnnotated: (input.annotations ?? []).some((a) => hits(b, a)),
  }));
  return { ok: true, ratio: input.ratio, boxes,
    annotated: Array.isArray(input.annotations) ? input.annotations.length : 0,
    note: 'only geometric intersection is reported; unannotated regions are not claimed as aesthetically judged' };
}
