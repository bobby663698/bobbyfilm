import { canvasId, makeSize, type CanvasDoc } from './canvas.ts';
import { orderForCut } from './storyboard.ts';

export type ShotKind = 'image' | 'video' | 'audio' | 'other';
export type ShotChange =
  | { op: 'swap'; a: number; b: number }
  | { op: 'move'; a: number; b: number }
  | { op: 'replace'; shot: number; prompt: string };

/** No model-produced node IDs, file paths, service choices or executable operations enter the board. */
export function readShotChange(raw: unknown, kinds: readonly ShotKind[]): ShotChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 3) return null;
  const edit = raw as ShotChange;
  const visual = (i: number) => Number.isSafeInteger(i) && (kinds[i - 1] === 'image' || kinds[i - 1] === 'video');
  if (edit.op === 'swap' || edit.op === 'move') {
    if (!visual(edit.a) || !visual(edit.b) || edit.a === edit.b) return null;
    return { op: edit.op, a: edit.a, b: edit.b };
  }
  if (edit.op !== 'replace' || !visual(edit.shot) || typeof edit.prompt !== 'string' ||
      !edit.prompt.trim() || edit.prompt.length > 800) return null;
  return { op: edit.op, shot: edit.shot, prompt: edit.prompt.trim() };
}

function numberOf(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'));
  if (text.length === 1 && text !== '十') return digit(text);
  const parts = text.split('十');
  if (parts.length !== 2 || parts.some(s => s.length > 1)) return NaN;
  return (parts[0] ? digit(parts[0]) : 1) * 10 + (parts[1] ? digit(parts[1]) : 0);
}
const shot = '第?([0-9一二三四五六七八九十两]+)(?:个)?(?:镜头|镜|段|张|幕|个)?';
const swap = new RegExp('^(?:交换|互换|调换)' + shot + '(?:和|与|、|跟)' + shot + '(?:的位置|的顺序)?$');
const switchPlaces = new RegExp('^(?:把|将)?' + shot + '(?:和|与|、|跟)' + shot + '(?:的顺序|的位置)?(?:交换|互换|调换)(?:一下|位置)?$');
const move = new RegExp('^(?:把|将)?' + shot + '(?:挪到|移到|放到)' + shot + '$');
const replace = new RegExp('^(?:只)?(?:把|将)?' + shot + '(?:换成|替换为|改为|改成|换为|替换成)\\s*(.+)$');

/** Frequently requested changes work offline. More complex language can be interpreted after an explicit request. */
export function localShotChange(input: string, kinds: readonly ShotKind[]): ShotChange | null {
  const text = input.trim().replace(/[。.!！]$/, '').replace(/^请/, '');
  const compact = text.replace(/\s+/g, '');
  const pair = compact.match(swap) ?? compact.match(switchPlaces) ?? text.match(/^swap\s+(?:shots?\s+)?(\d+)\s+(?:and|with)\s+(?:shot\s+)?(\d+)$/i);
  if (pair) return readShotChange({ op: 'swap', a: numberOf(pair[1]!), b: numberOf(pair[2]!) }, kinds);
  const shift = compact.match(move) ?? text.match(/^move\s+(?:shot\s+)?(\d+)\s+to\s+(?:shot\s+)?(\d+)$/i);
  if (shift) return readShotChange({ op: 'move', a: numberOf(shift[1]!), b: numberOf(shift[2]!) }, kinds);
  const request = text.match(replace) ?? text.match(/^replace\s+(?:shot\s+)?(\d+)\s+with\s+(.+)$/i);
  return request ? readShotChange({ op: 'replace', shot: numberOf(request[1]!), prompt: request[2] }, kinds) : null;
}

export function applyShotChange(
  doc: CanvasDoc, cut: string, ids: readonly string[], kinds: readonly ShotKind[], edit: ShotChange,
  at: { x: number; y: number }, title: string,
): { doc: CanvasDoc; group?: string } {
  if (!readShotChange(edit, kinds) || kinds.length !== ids.length || !doc.nodes.some(n => n.id === cut && n.cut)) return { doc };
  const sequence = ids.slice();
  if (edit.op !== 'replace') {
    // Leave all non-visual slots in place, even if a move passes over a voice-over.
    const indices = ids.map((_, i) => i).filter(i => kinds[i] === 'image' || kinds[i] === 'video');
    const visuals = indices.map(i => ids[i]!);
    const a = indices.indexOf(edit.a - 1), b = indices.indexOf(edit.b - 1);
    if (edit.op === 'swap') [visuals[a], visuals[b]] = [visuals[b]!, visuals[a]!];
    else visuals.splice(b, 0, ...visuals.splice(a, 1));
    indices.forEach((index, i) => { sequence[index] = visuals[i]!; });
    return { doc: orderForCut(doc, cut, sequence, at).doc };
  }
  const source = doc.nodes.find(n => n.id === ids[edit.shot - 1]);
  if (!source) return { doc };
  // Never overwrite a node that another cut may still reference. The original and all its versions stay intact.
  const group = canvasId('n'), revised = canvasId('n');
  const make = kinds[edit.shot - 1] === 'image' ? 'image' as const : 'video' as const;
  const ratio = source.opts?.ratio;
  const size = makeSize(make, ratio);
  const added: CanvasDoc = {
    nodes: [
      { id: group, ...at, group: title, color: 'blue', w: size.w + 64, h: size.h + 88 },
      { id: revised, parent: group, x: 32, y: 56, make, ...size, prompt: edit.prompt,
        opts: { ...(ratio ? { ratio } : {}), ...(source.opts?.sec ? { sec: source.opts.sec } : {}) } },
    ],
    edges: [],
  };
  // A picture can serve as an explicit image reference. A video can reuse an upstream picture but is never
  // silently sent as a model attachment (many video models do not support clip input).
  const image = make === 'image' && source.path ? source.id : doc.edges.filter(e => e.to === source.id)
    .map(e => doc.nodes.find(n => n.id === e.from)).find(n => n?.make === 'image' && n.path)?.id;
  if (image) added.edges.push({ id: canvasId('e'), from: image, to: revised, order: 0 });
  sequence[edit.shot - 1] = revised;
  const updated = orderForCut(doc, cut, sequence, at).doc;
  return { group, doc: { nodes: [...updated.nodes, ...added.nodes], edges: [...updated.edges, ...added.edges] } };
}
