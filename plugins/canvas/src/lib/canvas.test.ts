import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asksSame, askKey, canvasId, canvasKey, copyOf, emptyHistory, inputsChanged, inputsKey, inputsOf, isStale, makeName, makeRequest, mergeCanvasDocs, mergeCanvasDocsDetailed, modesFor, nextOrder, readCanvasDoc, receiptOf, redo, remember, reorder, resolveMergeConflicts, undo, withVersion, withinCanvasLimits,
} from './canvas.ts';

test('a workflow must fit the board after placement, before the storage layer can truncate it', () => {
  const nodes = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), x: 1e6, y: -1e6, text: 'shot' }));
  const edges = Array.from({ length: 4000 }, (_, i) => ({ id: String(i), from: '0', to: '1' }));
  assert.equal(withinCanvasLimits({ nodes, edges }), true);
  assert.equal(withinCanvasLimits({ nodes: [...nodes, { id: 'extra', x: 0, y: 0, text: '' }], edges }), false);
  assert.equal(withinCanvasLimits({ nodes, edges: [...edges, { id: 'extra', from: '1', to: '2' }] }), false);
  for (const offset of [{ x: 1, y: 0 }, { x: 0, y: -1 }, { x: Infinity, y: 0 }]) {
    const copy = copyOf({ nodes, edges: [] }, new Set(['0']), offset);
    assert.equal(withinCanvasLimits(copy), false);
  }
});

test('a first-frame model with mixed references can send a lone reference video from canvas', () => {
  const spec = { frames: 'first' as const, refs: 9, clip: true, voice: true, seconds: [5, 30] as [number, number], referenceMaxSeconds: 15 };
  const node = { id: 'v', make: 'video' as const, x: 0, y: 0, prompt: 'Keep the camera move', opts: { sec: 22 } };
  const clip = { from: 'v1', media: 'video' as const, path: 'assets/source video.mp4' };
  assert.deepEqual(modesFor(spec), ['text', 'omni', 'first', 'refs']);
  assert.deepEqual(makeRequest(node, [clip], 'edit', spec), {
    verb: 'video', unused: 0,
    args: { out: 'edit', prompt: 'Keep the camera move', duration: '15', video: 'assets/source video.mp4' },
  });
  assert.equal(makeRequest(node, [], 'edit', spec).args.duration, '22');
});

test('a saved mixed-reference node submits every supported wired reference in its own media order', () => {
  const spec = { refs: 10, clip: 5, voice: 5, frames: true };
  const node = { id: 'make', make: 'video' as const, x: 0, y: 0, prompt: 'Use the references', opts: { mode: 'omni' as const } };
  const inputs = [
    { from: 'photo', media: 'image', path: 'assets/character.jpg' },
    { from: 'a', media: 'video', path: 'assets/a.mp4' },
    { from: 'voice', media: 'audio', path: 'assets/voice.wav' },
    { from: 'b', media: 'video', path: 'assets/b.mp4' },
  ] as const;
  const result = makeRequest(node, inputs, 'scene', spec);
  assert.equal(result.unused, 0);
  assert.equal(result.args['first-frame'], undefined);
  assert.deepEqual(result.args.video, ['assets/a.mp4', 'assets/b.mp4']);
  assert.deepEqual(result.args['input-reference'], ['assets/character.jpg']);
  assert.equal(result.args.voice, 'assets/voice.wav');
});

test('a board as sent is read node by node: notes and files, and edges between nodes it has', () => {
  assert.deepEqual(readCanvasDoc({
    nodes: [
      { id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' },
      { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' },
      { id: 'b', x: 0, y: 0, text: 'twice' },
      { id: 'c', x: 'far', y: 0, text: 'nowhere' },
      { id: 'd', x: 0, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'a', to: 'gone' }, null],
  }), {
    nodes: [{ id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' }, { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' }],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  });
  assert.deepEqual(readCanvasDoc(null), { nodes: [], edges: [] });
});

test('a note is read with its color, and with none for gray or one there is not', () => {
  assert.deepEqual(readCanvasDoc({
    nodes: [
      { id: 'a', x: 0, y: 0, text: 'tinted', color: 'green' },
      { id: 'b', x: 0, y: 0, text: 'plain', color: 'gray' },
      { id: 'c', x: 0, y: 0, text: 'odd', color: 'teal' },
    ],
    edges: [],
  }).nodes, [
    { id: 'a', x: 0, y: 0, text: 'tinted', color: 'green' },
    { id: 'b', x: 0, y: 0, text: 'plain' },
    { id: 'c', x: 0, y: 0, text: 'odd' },
  ]);
});

test('two boards that say the same have one key; ids are new each time', () => {
  const doc = { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] };
  assert.equal(canvasKey(doc), canvasKey(structuredClone(doc)));
  assert.notEqual(canvasKey(doc), canvasKey({ ...doc, nodes: [{ ...doc.nodes[0]!, x: 1 }] }));
  assert.notEqual(canvasId('n'), canvasId('n'));
  assert.match(canvasId('e'), /^e/);
});

test('a group is read with its color, a node with its group', () => {
  assert.deepEqual(readCanvasDoc({ nodes: [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'teal' },
    { id: 'a', x: 10, y: 20, text: 'in it', parent: 'g' },
  ], edges: [] }).nodes, [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'gray' },
    { id: 'a', x: 10, y: 20, parent: 'g', text: 'in it' },
  ]);
});

test('undo goes back to the board before each change, redo forward again; a new change ends the redos', () => {
  const a = { nodes: [], edges: [] };
  const b = { nodes: [{ id: 'n', x: 0, y: 0, text: '' }], edges: [] };
  const c = { nodes: [{ id: 'n', x: 5, y: 0, text: '' }], edges: [] };
  let h = remember(emptyHistory(), a);
  h = remember(h, b);
  assert.equal(remember(h, b).past.length, 2, 'the same board twice is one step');
  const back = undo(h, c)!;
  assert.deepEqual(back.doc, b);
  const back2 = undo(back.history, back.doc)!;
  assert.deepEqual(back2.doc, a);
  assert.equal(undo(back2.history, back2.doc), null);
  const fwd = redo(back2.history, back2.doc)!;
  assert.deepEqual(fwd.doc, b);
  assert.deepEqual(redo(fwd.history, fwd.doc)!.doc, c);
  assert.deepEqual(remember(fwd.history, b).future, []);
});

test('a copy is new nodes with their edges between them, a group with what is in it', () => {
  const doc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'G', color: 'blue' as const },
      { id: 'a', x: 10, y: 20, text: 'a', parent: 'g' },
      { id: 'b', x: 500, y: 0, path: 'assets/b.mp4' },
      { id: 'c', x: 900, y: 0, text: 'c' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'b', to: 'c' }],
  };
  const copy = copyOf(doc, new Set(['g', 'b']), { x: 40, y: 40 });
  assert.equal(copy.nodes.length, 3);
  const [g, a, b] = copy.nodes;
  assert.deepEqual({ x: g!.x, y: g!.y, group: g!.group }, { x: 40, y: 40, group: 'G' });
  assert.deepEqual({ x: a!.x, y: a!.y, parent: a!.parent }, { x: 10, y: 20, parent: g!.id }, 'in its copied group, where it was');
  assert.deepEqual({ x: b!.x, path: b!.path }, { x: 540, path: 'assets/b.mp4' });
  assert.ok(copy.nodes.every((n) => !['g', 'a', 'b'].includes(n.id)));
  assert.deepEqual(copy.edges.map((e) => [e.from, e.to]), [[a!.id, b!.id]], 'only the edges between copies');
});

test('a making node is read with what it made; the one shown is one of them, the last when it names none', () => {
  const [n] = readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true, odd: 1 },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4', 3], path: 'assets/video/elsewhere.mp4', made: 'k', by: { agent: 'codex', session: 's1' } }], edges: [] }).nodes;
  assert.deepEqual(n, { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4'], path: 'assets/video/b.mp4', made: 'k', by: { agent: 'codex', session: 's1' } });
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'hologram' }], edges: [] }).nodes, []);
});

test('what is wired into a node comes in its edges\' order; words and pictures, what a node made too', () => {
  const doc = {
    nodes: [
      { id: 'n1', x: 0, y: 0, text: 'cold blue dawn' },
      { id: 'n2', x: 0, y: 0, text: '  ' },
      { id: 'f1', x: 0, y: 0, path: 'assets/a.png' },
      { id: 'f2', x: 0, y: 0, path: 'assets/x.zip' },
      { id: 'm1', x: 0, y: 0, make: 'image' as const, versions: ['assets/image/b.png'], path: 'assets/image/b.png' },
      { id: 'v', x: 0, y: 0, make: 'video' as const, prompt: 'a slow push in' },
    ],
    edges: [
      { id: 'e1', from: 'f1', to: 'v', order: 1 }, { id: 'e2', from: 'n1', to: 'v', order: 0 }, { id: 'e3', from: 'm1', to: 'v' },
      { id: 'e4', from: 'n2', to: 'v' }, { id: 'e5', from: 'f2', to: 'v' }, { id: 'e6', from: 'v', to: 'n1' },
    ],
  };
  const mediaOf = (p: string) => (p.endsWith('.png') ? 'image' as const : null);
  const inputs = inputsOf(doc, 'v', mediaOf);
  assert.deepEqual(inputs, [{ from: 'n1', text: 'cold blue dawn' }, { from: 'f1', path: 'assets/a.png', media: 'image' }, { from: 'm1', path: 'assets/image/b.png', media: 'image' }]);
  const v = doc.nodes[5] as typeof doc.nodes[5] & { make: 'video' };
  assert.deepEqual(makeRequest(v, inputs, 'push'), {
    verb: 'video', unused: 0,
    args: { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'input-reference': ['assets/a.png', 'assets/image/b.png'] },
  });
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true, sec: 99, ratio: '9:16' } }, inputs, 'push').args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '30', 'aspect-ratio': '9:16', 'first-frame': 'assets/a.png', 'last-frame': 'assets/image/b.png' });
  assert.deepEqual(makeRequest({ ...v, make: 'image' }, inputs, 'still').args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', ref: ['assets/a.png', 'assets/image/b.png'] }, 'a picture is made from the pictures wired in');
  /* within what the model makes */
  const heygen = { ratios: ['16:9', '9:16'], seconds: [5, 30] as [number, number], refs: 0, frames: true };
  assert.deepEqual(makeRequest({ ...v, opts: { sec: 4, ratio: '4:3' } }, inputs, 'push', heygen).args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'aspect-ratio': '16:9', 'first-frame': 'assets/a.png' },
    'a model that takes no references starts from the first picture');
  assert.deepEqual(makeRequest({ ...v, opts: { mode: 'firstLast' } }, inputs, 'push', heygen).args['last-frame'], 'assets/image/b.png', 'between two frames when asked');
  assert.equal(makeRequest({ ...v, opts: { mode: 'text' } }, inputs, 'push').unused, 2, 'from the words alone, the pictures are left');
  assert.deepEqual(modesFor(heygen), ['text', 'first', 'firstLast']);
  assert.deepEqual(modesFor({ refs: 9, frames: true, voice: true }), ['text', 'omni', 'first', 'firstLast', 'refs']);
  /* Muse Video 2 takes no frames: words, its pictures as references, and clips and recordings through BobbyFilm's service */
  const muse = { ratios: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'], seconds: [4, 30] as [number, number], refs: 20, frames: false, voice: 5, clip: 5, sizes: ['720p'] };
  assert.deepEqual(modesFor(muse), ['text', 'omni', 'refs']);
  assert.deepEqual(modesFor({ ...muse, voice: undefined, clip: undefined }), ['text', 'refs'], 'with your own key, no clip or recording');
  assert.deepEqual(makeRequest({ ...v, opts: { mode: 'firstLast', sec: 45, ratio: '21:9' } }, inputs, 'push', muse).args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '30', 'aspect-ratio': '21:9', 'input-reference': ['assets/a.png', 'assets/image/b.png'] },
    'a board that asked for two frames gives them as references');
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true } }, inputs, 'push', { refs: 1, frames: false }).args['input-reference'], ['assets/a.png'], 'one that takes no frames, references, as many as it takes');
  assert.equal(makeRequest({ ...v, opts: { sec: 7 } }, inputs, 'push', { only: [5, 10] }).args.duration, '5');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { quality: 'high' } }, inputs, 'still', { refs: 1, qualities: ['low', 'high'] }).args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', quality: 'high', ref: ['assets/a.png'] });
  assert.equal(makeRequest({ ...v, make: 'image' }, inputs, 'still', { refs: 0 }).unused, 2, 'a model that takes no pictures leaves them');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { size: '2k', transparent: true } }, [], 'cut', { sizes: ['1k', '2k'], transparent: true }).args,
    { out: 'cut', prompt: 'a slow push in', ratio: '16:9', size: '2k', transparent: 'true' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { size: '4k', transparent: true } }, [], 'cut', { sizes: ['1k'] }).args.size, undefined, 'only what the model makes');
  assert.equal(makeRequest({ ...v, opts: { size: '1080p' } }, [], 'push', { sizes: ['720p', '1080p'] }).args.resolution, '1080p');
  /* a GIF of so many frames, an SVG, and a picture redrawn where a mask or a markup says, as the model makes them */
  const gpt = { formats: ['png', 'gif', 'svg'], mask: true, markup: true };
  const still = [{ from: 'p', path: 'assets/a.png', media: 'image' as const }];
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { format: 'gif', gifFrames: 6, frameMs: 120 } }, [], 'g', gpt).args, { out: 'g', prompt: 'a slow push in', ratio: '16:9', format: 'gif', frames: '6', 'frame-ms': '120' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { format: 'gif' } }, [], 'g', { refs: 4 }).args.format, undefined, 'only a model that makes GIFs');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, still, 'r', gpt).args.mask, 'assets/mask.png');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, [], 'r', gpt).args.mask, undefined, 'a mask goes with the picture it redraws');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { markup: 'assets/m.png' } }, still, 'r', gpt).args.markup, 'assets/m.png');
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'n', x: 0, y: 0, make: 'image', opts: { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' } }], edges: [] }).nodes[0]!.opts, { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' });
  assert.match(makeName({ ...v, prompt: 'A slow push-in, at dawn!' }, 36), /^a-slow-push-in-10$/);
  assert.match(makeName({ ...v, prompt: '黎明' }, 1296), /^video-100$/);
  /* two made in the same moment never share a name (a file each); a preset names it when its words do not */
  assert.notEqual(makeName({ ...v, prompt: '' }, 1296), makeName({ ...v, prompt: '' }, 1296));
  assert.match(makeName({ ...v, prompt: '', preset: 'fullBody' }, 46656), /^full-body-1000$/);
});

test('a node is stale when what it would be asked is not what it made the one shown from', () => {
  const node = { id: 'v', x: 0, y: 0, make: 'image' as const, prompt: 'dawn', path: 'assets/image/a.png', versions: ['assets/image/a.png'] };
  const inputs = [{ from: 'n', text: 'cold' }];
  const made = { ...node, made: inputsKey(node, inputs) };
  assert.equal(isStale(made, inputs), false);
  assert.equal(isStale(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(isStale({ ...made, prompt: 'dusk' }, inputs), true);
  /* said on the node only when what is wired in changed: its own words and settings changed, the person knows */
  assert.equal(inputsChanged({ ...made, prompt: 'dusk' }, inputs), false);
  assert.equal(inputsChanged(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(inputsChanged({ ...made, made: 'abc' }, [{ from: 'n', text: 'warm' }]), false, 'a key from before, of one part: not said');
  assert.equal(isStale({ ...node }, []), false, 'nothing known it was made from');
});

test('a new edge goes after the others into its node; one can be put first', () => {
  const doc = { nodes: [], edges: [{ id: 'a', from: 'x', to: 'v', order: 0 }, { id: 'b', from: 'y', to: 'v', order: 1 }, { id: 'c', from: 'z', to: 'w' }] };
  assert.equal(nextOrder(doc, 'v'), 2);
  assert.equal(nextOrder(doc, 'w'), 0);
  assert.deepEqual(reorder(doc, 'v', 'b').map((e) => [e.id, e.order]), [['a', 1], ['b', 0], ['c', undefined]]);
});

test('what a node made is its newest version, shown', () => {
  assert.deepEqual(withVersion({ versions: ['a', 'b'], path: 'a', made: 'k1' }, { path: 'c', made: 'k2' }), { versions: ['a', 'b', 'c'], path: 'c', made: 'k2' });
  assert.deepEqual(withVersion({}, { path: 'a', made: 'k' }), { versions: ['a'], path: 'a', made: 'k' });
});

test('a receipt is read past the lines a service says while it works', () => {
  assert.deepEqual(receiptOf('Taking the background out on this computer with BiRefNet Lite…\n{\n "src": "assets/a-cutout.png"\n}'), { src: 'assets/a-cutout.png' });
  assert.deepEqual(receiptOf('{"src":"assets/b.png"}'), { src: 'assets/b.png' });
});

test('a node read back keeps the style, the camera move and the camera picked for it', () => {
  const doc = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, make: 'image', prompt: '', opts: { ratio: '1:1', style: 'anime', effect: 'orbit', camera: 'film35|auto|18|2_8' } }], edges: [] });
  assert.deepEqual(doc.nodes[0]!.opts, { ratio: '1:1', style: 'anime', effect: 'orbit', camera: 'film35|auto|18|2_8' });
});

test("a board changed elsewhere since it was read merges three ways: the window's own move stays, the agent's note is kept", () => {
  const base = { nodes: [{ id: 'first', x: 0, y: 0, text: 'note' }], edges: [] };
  const ours = { nodes: [{ id: 'first', x: 150, y: 0, text: 'note' }], edges: [] };
  const theirs = { nodes: [{ id: 'first', x: 100, y: 0, text: 'note' }, { id: 'current', x: 300, y: 0, text: 'from the agent' }], edges: [] };
  const merged = mergeCanvasDocs(readCanvasDoc(base), readCanvasDoc(ours), readCanvasDoc(theirs));
  assert.deepEqual(merged.nodes.map((n) => [n.id, n.x]), [['first', 150], ['current', 300]]);
  /* the same merge with nothing done here keeps what is there as it is */
  const onlyTheirs = mergeCanvasDocs(readCanvasDoc(base), readCanvasDoc(base), readCanvasDoc(theirs));
  assert.deepEqual(onlyTheirs.nodes.map((n) => [n.id, n.x]), [['first', 100], ['current', 300]]);
  /* a note the agent took away stays away; a note the person took away stays away */
  const removedByTheirs = mergeCanvasDocs(readCanvasDoc(base), readCanvasDoc(base), readCanvasDoc({ nodes: [], edges: [] }));
  assert.deepEqual(removedByTheirs.nodes, []);
  const removedByOurs = mergeCanvasDocs(readCanvasDoc(base), readCanvasDoc({ nodes: [], edges: [] }), readCanvasDoc(theirs));
  assert.deepEqual(removedByOurs.nodes.map((n) => n.id), ['current']);
});

test('a move here and a rewritten title there both stay, whichever side is this window; the same field changed both ways is reported', () => {
  const base = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const moved = readCanvasDoc({ nodes: [{ id: 'a', x: 75, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const retitled = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'new title' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  for (const [ours, theirs] of [[moved, retitled], [retitled, moved]] as const) {
    const merged = mergeCanvasDocsDetailed(base, ours, theirs);
    assert.deepEqual(merged.conflicts, []);
    assert.deepEqual([merged.doc.nodes[0]!.x, merged.doc.nodes[0]!.text], [75, 'new title']);
  }
  /* both changed the same text differently: kept as ours, reported */
  const oursText = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'our title' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const theirsText = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'remote title' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const clashed = mergeCanvasDocsDetailed(base, oursText, theirsText);
  assert.equal(clashed.doc.nodes[0]!.text, 'our title');
  assert.deepEqual(clashed.conflicts, [{ type: 'node', id: 'a', kind: 'both-changed', fields: ['text'] }]);
  /* where the card is moves as one: a move here and a resize there is a collision, not a mix */
  const resized = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, w: 500, h: 300, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const geo = mergeCanvasDocsDetailed(base, moved, resized);
  assert.deepEqual(geo.conflicts, [{ type: 'node', id: 'a', kind: 'both-changed', fields: ['x', 'w', 'h'] }]);
  assert.equal(geo.doc.nodes[0]!.x, 75);
});

test('one side changed a card the other removed: reported, and picking a side settles it both ways', () => {
  const base = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const theirsDeleted = readCanvasDoc({ nodes: [{ id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const oursMoved = readCanvasDoc({ nodes: [{ id: 'a', x: 75, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  /* theirs deleted, ours moved: ours stays in the merged board, the deletion is reported */
  const kept = mergeCanvasDocsDetailed(base, oursMoved, theirsDeleted);
  assert.deepEqual(kept.conflicts, [{ type: 'node', id: 'a', kind: 'deleted-there', fields: [] }]);
  assert.deepEqual(kept.doc.nodes.map((n) => [n.id, n.x]), [['a', 75], ['b', 100]]);
  /* picking theirs removes it */
  assert.deepEqual(resolveMergeConflicts(kept.doc, theirsDeleted, kept.conflicts, 'theirs').nodes.map((n) => n.id), ['b']);
  /* picking ours keeps the move */
  assert.deepEqual(resolveMergeConflicts(kept.doc, theirsDeleted, kept.conflicts, 'mine').nodes.map((n) => [n.id, n.x]), [['a', 75], ['b', 100]]);
  /* ours deleted, theirs moved: gone in the merged board, reported; picking theirs brings it back moved */
  const gone = mergeCanvasDocsDetailed(base, theirsDeleted, oursMoved);
  assert.deepEqual(gone.conflicts, [{ type: 'node', id: 'a', kind: 'deleted-here', fields: [] }]);
  assert.deepEqual(gone.doc.nodes.map((n) => n.id), ['b']);
  /* brought back where it stood on the other side (a before b), moved as it is there */
  assert.deepEqual(resolveMergeConflicts(gone.doc, oursMoved, gone.conflicts, 'theirs').nodes.map((n) => [n.id, n.x]), [['a', 75], ['b', 100]]);
  assert.deepEqual(resolveMergeConflicts(gone.doc, oursMoved, gone.conflicts, 'mine').nodes.map((n) => n.id), ['b']);
  /* neither changed it: the removal stays, nothing reported */
  const plainGone = mergeCanvasDocsDetailed(base, theirsDeleted, base);
  assert.deepEqual(plainGone.conflicts, []);
  assert.deepEqual(plainGone.doc.nodes.map((n) => n.id), ['b']);
});

test('different cards edited separately and a whole card converted on one side still merge without conflict', () => {
  const base = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const ours = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }, { id: 'c', x: 300, y: 0, text: 'C' }], edges: [] });
  const theirs = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B changed' }], edges: [] });
  const merged = mergeCanvasDocsDetailed(base, ours, theirs);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.doc.nodes.map((n) => [n.id, n.text]), [['a', 'A'], ['b', 'B changed'], ['c', 'C']]);
  /* ours turned a note into a file card, theirs left it alone: theirs' kind is unchanged, ours stands */
  const converted = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, path: 'assets/a.png' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const kindMerged = mergeCanvasDocsDetailed(base, converted, base);
  assert.deepEqual(kindMerged.conflicts, []);
  assert.equal(kindMerged.doc.nodes[0]!.path, 'assets/a.png');
  assert.equal(kindMerged.doc.nodes[0]!.text, undefined);
});

test('picking the other side keeps what this side changed alone: a move stays, only the collided text comes over', () => {
  const base = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const ours = readCanvasDoc({ nodes: [{ id: 'a', x: 75, y: 0, text: 'mine' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const theirs = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'theirs' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const merged = mergeCanvasDocsDetailed(base, ours, theirs);
  assert.deepEqual(merged.conflicts, [{ type: 'node', id: 'a', kind: 'both-changed', fields: ['text'] }]);
  const settled = resolveMergeConflicts(merged.doc, theirs, merged.conflicts, 'theirs', base);
  const a = settled.nodes.find((n) => n.id === 'a')!;
  assert.equal(a.text, 'theirs');
  assert.equal(a.x, 75);
  assert.equal(a.y, 0);
  /* a shape changed here and a word there: the shape stays too */
  const moved = readCanvasDoc({ nodes: [{ id: 'a', x: 20, y: 30, w: 400, h: 300, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const reworded = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'B2' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const shape = mergeCanvasDocsDetailed(base, moved, reworded);
  assert.deepEqual(shape.conflicts, []);
  const both = readCanvasDoc({ nodes: [{ id: 'a', x: 90, y: 10, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const bothText = readCanvasDoc({ nodes: [{ id: 'a', x: 50, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const clash = mergeCanvasDocsDetailed(base, both, bothText);
  assert.deepEqual(clash.conflicts, [{ type: 'node', id: 'a', kind: 'both-changed', fields: ['x', 'y'] }]);
  const taken = resolveMergeConflicts(clash.doc, bothText, clash.conflicts, 'theirs', base).nodes.find((n) => n.id === 'a')!;
  assert.equal(taken.x, 50);
  assert.equal(taken.y, 0);
  assert.equal(taken.text, 'A');
});

test('a wire comes back with a card brought back, unless this side cut that wire on its own', () => {
  const base = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [{ id: 'e', from: 'a', to: 'b' }] });
  /* this side deleted the card (its wire went with it), the other side reworded the card */
  const deleted = readCanvasDoc({ nodes: [{ id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const reworded = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'new' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [{ id: 'e', from: 'a', to: 'b' }] });
  const merged = mergeCanvasDocsDetailed(base, deleted, reworded);
  assert.deepEqual(merged.conflicts, [{ type: 'node', id: 'a', kind: 'deleted-here', fields: [] }]);
  assert.deepEqual(merged.doc.edges, []);
  const back = resolveMergeConflicts(merged.doc, reworded, merged.conflicts, 'theirs', base);
  assert.deepEqual(back.nodes.map((n) => [n.id, n.text]), [['a', 'new'], ['b', 'B']]);
  assert.deepEqual(back.edges, [{ id: 'e', from: 'a', to: 'b' }]);
  /* the wire cut here on its own (both cards kept), the other side only reworded a card: the cut stays */
  const cut = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'mine' }, { id: 'b', x: 100, y: 0, text: 'B' }], edges: [] });
  const other = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, text: 'A' }, { id: 'b', x: 100, y: 0, text: 'B2' }], edges: [{ id: 'e', from: 'a', to: 'b' }] });
  const kept = mergeCanvasDocsDetailed(base, cut, other);
  assert.deepEqual(kept.doc.edges, []);
  const settled = resolveMergeConflicts(kept.doc, other, kept.conflicts, 'theirs', base);
  assert.deepEqual(settled.edges, []);
  assert.equal(settled.nodes.find((n) => n.id === 'b')!.text, 'B2');
});

test('a copy is another card instance; the same card read again keeps its instance', () => {
  const doc = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, make: 'image', prompt: 'blue bag', inst: 'i1' }], edges: [] });
  assert.equal(doc.nodes[0]!.inst, 'i1');
  const copy = copyOf(doc, new Set(['a']), { x: 20, y: 20 });
  assert.notEqual(copy.nodes[0]!.id, 'a');
  assert.ok(copy.nodes[0]!.inst && copy.nodes[0]!.inst !== 'i1');
  /* read back as it is kept: the instance comes with it */
  assert.equal(readCanvasDoc(JSON.parse(JSON.stringify(doc))).nodes[0]!.inst, 'i1');
});

test('what a card asks compares by its parts, whatever order its options were picked in', () => {
  const a = askKey({ make: 'video', prompt: 'go', opts: { ratio: '16:9', sec: 5 } });
  const b = askKey({ make: 'video', prompt: 'go', opts: { sec: 5, ratio: '16:9' } });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.ok(asksSame(JSON.stringify({ make: 'video', prompt: 'go' }), { make: 'video', prompt: 'go', opts: { ratio: '16:9' } }));
  assert.ok(!asksSame(JSON.stringify({ make: 'video', prompt: 'go' }), { make: 'video', prompt: 'go away', opts: { ratio: '16:9' } }));
  assert.ok(!asksSame(JSON.stringify({ make: 'image', prompt: 'go' }), { make: 'video', prompt: 'go' }));
});
