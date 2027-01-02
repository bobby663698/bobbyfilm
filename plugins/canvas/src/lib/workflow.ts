/**
 * Portable workflows are data, never executable actions. Only the visible words, requested model and shape,
 * and graph go out. A source becomes an empty note (so a run cannot silently omit it) until the recipient
 * binds a file from their own project. Local templates use the same graph in the existing template store.
 */
import { canvasId, cardWidth, MAKE_KINDS, makeSize, type CanvasDoc, type CanvasNode, type MakeKind } from './canvas.ts';

type Step = {
  id: string; kind: MakeKind | 'input' | 'note' | 'cut'; x: number; y: number;
  text?: string; ratio?: string; seconds?: number; model?: string;
};
export interface Workflow {
  version: 1;
  name: string;
  nodes: Step[];
  edges: Array<{ from: string; to: string; order: number }>;
}

const kinds = new Set<string>([...MAKE_KINDS, 'input', 'note', 'cut']);
const coord = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1e6;
const validId = (v: string) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
const slotName = '◇ Input ';
export const inputSlot = (n: CanvasNode) => n.text === '' && !!n.title?.startsWith(slotName);

/** Reject ambiguous graphs instead of dropping a broken edge or running only half a chain. */
export function validWorkflow(value: unknown): value is Workflow {
  const w = value as Workflow | null;
  if (!w || w.version !== 1 || !isText(w.name, 80) || !w.name.trim() ||
      !Array.isArray(w.nodes) || !w.nodes.length || w.nodes.length > 100 || !Array.isArray(w.edges) || w.edges.length > 400) return false;
  const nodes = new Map<string, Step>();
  let chars = 0;
  for (const n of w.nodes) {
    if (!n || !validId(n.id) || nodes.has(n.id) || !kinds.has(n.kind) || !coord(n.x) || !coord(n.y)) return false;
    if (n.text !== undefined && (!isText(n.text, 4000) || (chars += n.text.length) > 32000)) return false;
    if (n.model !== undefined && !isText(n.model, 120)) return false;
    if (n.seconds !== undefined && (!Number.isFinite(n.seconds) || n.seconds < 0.5 || n.seconds > 300)) return false;
    if (n.ratio !== undefined) {
      if (typeof n.ratio !== 'string' || !/^\d{1,4}:\d{1,4}$/.test(n.ratio)) return false;
      const [a, b] = n.ratio.split(':').map(Number);
      if (!a || !b || a / b < 0.1 || a / b > 10) return false;
    }
    nodes.set(n.id, n);
  }
  const before = new Map(w.nodes.map(n => [n.id, new Set<string>()]));
  for (const e of w.edges) {
    if (!e || !nodes.has(e.from) || !nodes.has(e.to) || nodes.get(e.from)?.kind === 'cut' ||
        !Number.isSafeInteger(e.order) || e.order < 0 || e.order >= 4000 || before.get(e.to)!.has(e.from)) return false;
    before.get(e.to)!.add(e.from);
  }
  while (before.size) {
    const first = [...before].find(([, predecessors]) => !predecessors.size);
    if (!first) return false;
    before.delete(first[0]);
    for (const set of before.values()) set.delete(first[0]);
  }
  return true;
}

/** Resolve positions before flattening the selected groups. Strip even the original node IDs. */
export function asWorkflow(doc: CanvasDoc, name: string, selected: ReadonlySet<string>): Workflow | null {
  const scope = doc.nodes.filter(n => n.group == null && (!selected.size || selected.has(n.id) || (n.parent && selected.has(n.parent))));
  if (!scope.length || scope.length > 100) return null;
  const id = new Map(scope.map((n, i) => [n.id, 's' + i]));
  const nodes = scope.map((n): Step => {
    const parent = n.parent ? doc.nodes.find(g => g.id === n.parent) : undefined;
    const box = { id: id.get(n.id)!, x: n.x + (parent?.x ?? 0), y: n.y + (parent?.y ?? 0) };
    if (n.make) return { ...box, kind: n.make, text: n.prompt ?? '', ...(n.model ? { model: n.model } : {}),
      ...(n.opts?.ratio ? { ratio: n.opts.ratio } : {}), ...(n.opts?.sec != null ? { seconds: n.opts.sec } : {}) };
    if (n.cut) return { ...box, kind: 'cut' };
    if (n.path || inputSlot(n)) {
      const role = n.title?.startsWith(slotName) ? n.title.split(' · ').slice(1).join(' · ') : '';
      return { ...box, kind: 'input', ...(role ? { text: role } : {}) };
    }
    return { ...box, kind: 'note', text: n.text ?? '' };
  });
  const x0 = Math.min(...nodes.map(n => n.x)), y0 = Math.min(...nodes.map(n => n.y));
  for (const n of nodes) { n.x -= x0; n.y -= y0; }
  // Keep incoming wires across the chosen boundary while withholding all unselected content.
  const owned = new Set(id.keys());
  const incoming = doc.edges.filter(e => owned.has(e.to));
  for (const edge of incoming) {
    if (id.has(edge.from)) continue;
    const external = doc.nodes.find(n => n.id === edge.from);
    if (!external || external.cut || external.group != null || nodes.length >= 100) return null;
    const key = 's' + nodes.length;
    id.set(edge.from, key);
    const position = { id: key, x: -720, y: (nodes.length - scope.length) * 440 };
    nodes.push(external.path || external.make || inputSlot(external)
      ? { ...position, kind: 'input' } : { ...position, kind: 'note', text: '' });
  }
  const edges = incoming
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
    .map((e, i) => ({ from: id.get(e.from)!, to: id.get(e.to)!, order: i }));
  const result: Workflow = { version: 1, name: name.trim(), nodes, edges };
  return validWorkflow(result) ? result : null;
}

/** Import only whitelisted values. A model name is a hint; credentials and services always come from this editor. */
export function workflowDoc(value: unknown): CanvasDoc | null {
  if (!validWorkflow(value)) return null;
  const group = canvasId('n');
  const ids = new Map(value.nodes.map(n => [n.id, canvasId('n')]));
  const x0 = Math.min(...value.nodes.map(n => n.x)), y0 = Math.min(...value.nodes.map(n => n.y));
  let next = 0;
  const nodes = value.nodes.map((n): CanvasNode => {
    const base = { id: ids.get(n.id)!, x: Math.round(n.x - x0) + 32, y: Math.round(n.y - y0) + 56, parent: group };
    if (n.kind === 'input') {
      const role = n.text?.trim().slice(0, 80);
      return { ...base, text: '', title: slotName + (++next) + (role ? ' · ' + role : ''), color: 'orange', w: cardWidth('16:9'), h: 350 };
    }
    if (n.kind === 'note') return { ...base, text: n.text ?? '', w: 350, h: 200 };
    if (n.kind === 'cut') return { ...base, cut: true, w: 350, h: 350 };
    const opts = { ...(n.ratio ? { ratio: n.ratio } : {}), ...(n.seconds != null ? { sec: n.seconds } : {}) };
    return { ...base, make: n.kind, ...makeSize(n.kind, n.ratio), ...(n.model ? { model: n.model } : {}), prompt: n.text ?? '', opts };
  });
  const w = Math.max(...nodes.map(n => n.x + n.w!)) + 32;
  const h = Math.max(...nodes.map(n => n.y + n.h!)) + 32;
  // Very wide boards are reflowed to fit the supported group size, keeping the actual dependency order.
  if (w > 8000 || h > 8000) {
    for (const [i, n] of nodes.entries()) {
      n.x = 32 + (i % 10) * 760;
      n.y = 56 + Math.floor(i / 10) * 440;
      if (n.w! > 690) { n.h = Math.max(40, Math.round(n.h! * 690 / n.w!)); n.w = 690; }
    }
  }
  const width = Math.max(...nodes.map(n => n.x + n.w!)) + 32;
  const height = Math.max(...nodes.map(n => n.y + n.h!)) + 32;
  return {
    nodes: [{ id: group, group: value.name.trim(), x: 0, y: 0, w: width, h: height, color: 'blue' }, ...nodes],
    edges: value.edges.map(e => ({ id: canvasId('e'), from: ids.get(e.from)!, to: ids.get(e.to)!, order: e.order })),
  };
}

/** Swap only an empty input, preserving its wires and the rest of the board. */
export function bindInput(doc: CanvasDoc, id: string, path: string): CanvasDoc {
  if (!doc.nodes.some(n => n.id === id && inputSlot(n))) return doc;
  return { ...doc, nodes: doc.nodes.map(n => {
    if (n.id !== id) return n;
    const { text: _text, title: _title, color: _color, ...box } = n;
    return { ...box, path, ...(n.title?.includes(' · ') ? { title: n.title } : {}) };
  }) };
}

/** An editable, unexecuted graph. Each line is one shot, with its own image, video and final cut wire. */
export function shotWorkflow(name: string, lines: string[], ratio: string, withSource: boolean, withVoice: boolean, script = ''): Workflow {
  const nodes: Step[] = [];
  const edges: Workflow['edges'] = [];
  if (withSource) nodes.push({ kind: 'input', id: 'source', x: 0, y: 0 });
  const x = withSource ? 720 : 0;
  for (const [i, text] of lines.entries()) {
    const y = i * 450, note = 'note' + i, image = 'image' + i, video = 'video' + i;
    nodes.push({ kind: 'note', id: note, x, y, text },
      { kind: 'image', id: image, x: x + 440, y, ratio },
      { kind: 'video', id: video, x: x + 1160, y, ratio, seconds: 5, text });
    if (withSource) edges.push({ from: 'source', to: image, order: 0 });
    edges.push({ from: note, to: image, order: 1 }, { from: image, to: video, order: 0 }, { from: video, to: 'cut', order: i });
  }
  if (withVoice) {
    const y = lines.length * 450;
    nodes.push({ kind: 'note', id: 'script', x, y, text: script }, { kind: 'tts', id: 'voice', x: x + 440, y });
    edges.push({ from: 'script', to: 'voice', order: 0 }, { from: 'voice', to: 'cut', order: lines.length });
  }
  nodes.push({ id: 'cut', kind: 'cut', x: x + 1880, y: 0 });
  return { version: 1, name, nodes, edges };
}
