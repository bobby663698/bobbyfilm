/**
 * The project's canvas: the board beside the edit where a film's material is made and laid out. Words, pictures,
 * clips, sounds and music are nodes, wired into what is made from them; a cut puts what is wired into it on the
 * timeline, in its order. Nothing on it is in the film until it is put there. Kept in `.bobbyfilm/canvas.json` (lib/canvas,
 * editor/server/canvas.mjs), written a moment after each change.
 *
 * A node that makes something does it with the person's own services (`bobbyfilm media get`, as their agent does), asked its
 * words and what is wired into it, in the wires' order. Each time it makes one, that is a new file in assets/ and a
 * new version of the node; when what goes into it changes, it says so. Being made goes on with the board closed.
 *
 * Its toolbar is at its foot (add, select or move, templates, undo, the keys, the agent); a node's ⊕ adds what is
 * made from it (right) or what goes into it (left), and its panel is under it while it is the one selected. Two
 * fingers pinch or the wheel zooms, a drag on the board selects (H, middle mouse or Space: it moves the board); a double click,
 * `/`, or a wire let go on the board opens the menu of what to add there. ⌘Z ⇧⌘Z, ⌘C ⌘V ⌘D, ⌘A, ⌘G ⇧⌘G, ⌘L and
 * Delete do as they say; a right click has the same in its menus. The board is React Flow (@xyflow/react): its nodes are ours.
 *
 * Its keys are its own: Editor's shortcuts leave them alone (`data-editor-canvas`, typing-target.ts).
 */
import React from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  getViewportForBounds, MiniMap, ReactFlow, ReactFlowProvider, SelectionMode, useEdgesState, useNodesState, useReactFlow, useStoreApi, useUpdateNodeInternals,
  type Connection, type Edge, type FinalConnectionState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Bookmark, Clapperboard, Download, Focus, FolderSearch, LayoutTemplate, Maximize2, MousePointerClick, Play, Plus, Replace, Scissors, Sparkles, Square, Upload, UserRound, X } from 'lucide-react';
import { useLanguage, useLibraryVoices, usePluginsOn, useProviders, useT, useThemeChanges } from 'bobbyfilm/editor/react';
import { agentWriteStream, ApiError, inApp, isComputerFileDrag, keyOf, makeMedia, project, readResourceDragData, RESOURCE_DRAG_TYPE, resourceKindOf, WRITING_ATTACHMENT_LIMIT, writingModel, type ClipToolAsk, type ImportProgress, type MediaSources, type ProjectFile as WorkspaceResource } from 'bobbyfilm/editor';
import type { NodeRef } from '../lib/node-reference';
import { ContextMenu, type ContextMenuEntry } from 'bobbyfilm/editor/ui';
import { BoardSwitcher, boardName, nextBoardName } from './boards';
import {
  askedNode, askKey, CARD_H, CUT_W, FILE_W, GROUP_COLORS, MAKE_MEDIA, MAKE_W, NOTE_H, NOTE_W, canvasId, cardWidth, makeSize, canvasKey, copyOf, emptyHistory, inputsChanged, inputsKey, inputsOf, isStale, makeName, makeRequest, modeOf, frameRatio, lengthOf, ratioOf, receiptOf,
  mergeCanvasDocsDetailed, nextOrder, readCanvasDoc, redo, remember, reorder, resolveMergeConflicts, undo, withVersion, withinCanvasLimits,
  type CanvasDoc, type CanvasHistory, type MakeInput, type MediaOf, type MergeConflict,
} from '../lib/canvas';
import { defaultVoice, serviceOf, voicesOf } from './voices';
import { builtInTemplates, type CanvasTemplate } from '../lib/canvas-templates';
import {
  BoardContext, allChoicesFor, boxOf, cancelRun, choiceOf, choicesFor, defaultChoice, isPick, pickFor, GROUP_HELD, fileCardWidth, fitGroups, fromFlow, tidyGroup, unstack, inputViews, keepLastModel, keepModelTime, lastModel, leaveRun, nextCardLayer, raiseCards, runErrors, runKey, runs, runsChanged, shownBoards, startRun, toFlow, useRuns,
  numberOf, type AssistKind, type Board, type Choice, type BoardNode, type FileNode, type PictureTool, type FrameData, type FrameNode, type MakeData, type MakingNode, type NoteData, type Side, type SpawnKind, type UploadStatus,
} from './board';
import { BottomToolbar, CornerBar, Dots, EmptyBoard, ModeBar, Outline, PreviewBar, Ripples, ToolCorner, Viewer } from './chrome';
import { StoryPanel, type CanvasMode } from './StoryPanel';
import { resolveCut } from '../lib/storyboard';
import styles from './canvas-tools.module.css';
import { AddMenu, type MenuAt } from './menus';
import { CANVAS_EDGE_OPTIONS, CANVAS_EDGE_TYPES, DraggedWire, MenuWire } from './connections';
import { CharacterLibrary, HistoryModal, MaterialLibrary, SUBJECT_KINDS, SUBJECT_PARTS, loadSubjects } from './libraries';
import { CutoutSetup } from './cutout';
import { CameraPicker } from './camera';
import { TrimEditor } from './trim';
import { ClipToolEditor, type ClipMade } from './clip-tools';
import { CLIP_TOOLS, clipModels, isOwn, type ClipTool, type ClipToolKey } from '../lib/canvas-clip';
import { cameraOf, cameraText, picksAnything } from '../lib/canvas-camera';
import { RedrawEditor, type RedrawJob, type RedrawStart } from './redraw';
import { EXPAND_ASK, ExpandEditor, expandName, expandPlan, framedPicture, type Expanded } from './expand';
import { readViewport, writeViewport, type Viewport } from '../lib/canvas-viewport';
import { CropEditor } from './crop';
import { AdjustEditor } from './adjust';
import { LightPanel } from './light';
import { presetOf } from '../lib/canvas-presets';
import { splitGrid } from './pixels';
import { FRAME_COLOR, NODE_TYPES } from './nodes';
import { SelectionToolbar } from './panels';
import { CanvasLoading } from './CanvasLoading';
import { canvasApi, type CanvasBoard, type CanvasCharacter, type SubjectKind } from '../lib/canvas-api';

/** where the canvas keeps what it makes on the way to a picture: under assets/, in a dot folder the library never lists */
const WORK = 'assets/.canvas';
/** how long after the last change the board is written */
const SAVE_AFTER_MS = 600;
/** the project's first board, and the one shown last in this browser (a convenience: none kept, the first) */
const MAIN_BOARD = 'main';
/* the board shown last, by project and the app chat's conversation (each its own: a new one starts on the first); by
   the project its boards are kept in, so each of its timelines shows the one shown last in any */
const boardKey = (project: string, conversation?: string | null) => `bobbyfilm.canvas.board.${project}${conversation ? `:${conversation}` : ''}`;
const lastBoard = (project: string, conversation?: string | null) => { try { return localStorage.getItem(boardKey(project, conversation)) ?? MAIN_BOARD; } catch { return MAIN_BOARD; } };
const keepLastBoard = (project: string, board: string, conversation?: string | null) => { try { localStorage.setItem(boardKey(project, conversation), board); } catch { /* not kept */ } };
/** a group's room around what is in it, and above it for its name */
const GROUP_PAD = 32;
const GROUP_HEAD = 40;
/** how far a paste lands from what was copied, each time again */
const PASTE_STEP = 32;
/** the room between a node and what is added beside it */
const BESIDE = 100;
/** a wire into or out of the node selected */
const LIT = 'var(--cv-edge-lit)';

const MOD = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+';
const SHIFT = MOD === '⌘' ? '⇧⌘' : 'Ctrl+Shift+';
/** what each kind of node starts as, wide */
const WIDE: Record<SpawnKind | 'file', number> = { note: NOTE_W, image: MAKE_W, video: MAKE_W, sfx: makeSize('sfx').w, music: makeSize('music').w, tts: makeSize('tts').w, cut: CUT_W, file: FILE_W };
/** what the computer's file picker offers, by what it is for */
const ACCEPT = { image: 'image/*', video: 'video/*', audio: 'audio/*', media: 'image/*,video/*,audio/*' } as const;

const NO_EDGES: Edge[] = [];
const unselectEdges = (list: Edge[]) => (list.some((e) => e.selected) ? list.map((e) => (e.selected ? { ...e, selected: false } : e)) : list);

/** what was copied last, on any board of this page: pasted with new ids, a step further each time */
let clipboard: { doc: CanvasDoc; pasted: number } | null = null;

type NodePlacement = Pick<MenuAt, 'at' | 'from' | 'corner' | 'wire'>;

function topLeft({ at, corner, wire, from }: NodePlacement, w: number, h: number) {
  if (corner) return at;
  const x = wire && from ? at.x - (from.side === 'target' ? w : 0) : at.x - w / 2;
  return { x, y: at.y - h / 2 };
}

type UploadTarget = NodePlacement & {
  version?: string;
  wireFirstOnly?: boolean;
};

type PendingUpload = UploadStatus & Pick<UploadTarget, 'from' | 'version'> & {
  id: string;
  board: string;
  position: MenuAt['at'];
  wireDrop?: NodePlacement;
  path?: string;
};

/** Only the inputs and settings that were confirmed. Layout edits are harmless. The current
 * wave is expected to replace its outputs, but cannot change any prompt, input wire or source. */
function generationPlan(doc: CanvasDoc, targets: ReadonlySet<string>, writing: ReadonlySet<string>) {
  const nodes = new Map(doc.nodes.map(n => [n.id, n]));
  const involved = new Set(targets);
  const wires = doc.edges.filter(e => targets.has(e.to)).map(e => {
    involved.add(e.from);
    return [e.from, e.to, e.order];
  });
  const cards = [...involved].map(id => {
    const n = nodes.get(id);
    if (!n) return [id, null];
    return [id, n.inst, n.parent, n.title ?? '', n.text ?? '', askKey({ ...n, prompt: n.prompt ?? '' }),
      writing.has(id) ? null : [n.path, n.made]];
  });
  return JSON.stringify([cards, wires]);
}

function BoardView({ shown = true, front = true, projectId, conversation = null, folder, files, sources, onAddToFilm, onSendToFilm, onImportFiles, onOpenSettings, onReveal, chat, onError, onNotice, focus, insert, addFiles, onRefer, onBoard, restored = 0 }: CanvasViewProps) {
  const t = useT();
  const hasCut = usePluginsOn(projectId).includes('cut');
  const flow = useReactFlow<BoardNode, Edge>();
  const updateNodeInternals = useUpdateNodeInternals();
  const flowStore = useStoreApi();
  const selectionStart = React.useRef<{ x: number; y: number } | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  /** New videos share the last shape chosen here for as long as this canvas is open. */
  const lastVideoRatio = React.useRef<string | undefined>(undefined);
  const [loadState, setLoadState] = React.useState<'loading' | 'loaded' | 'failed'>('loading');
  const ready = loadState === 'loaded';
  /* the board is seen once it is fitted to what is on it: never first drawn close up and then pulled out to all of it */
  const [fitted, setFitted] = React.useState(false);
  /* Warming may lay out overlapping nodes, but must not save that layout before the board is ever opened. */
  const opened = React.useRef(shown);
  React.useEffect(() => { if (shown) opened.current = true; }, [shown]);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<MenuAt | null>(null);
  const [context, setContext] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  /** a wire clicked: where, so a button there cuts it */
  const [cutAt, setCutAt] = React.useState<{ id: string; x: number; y: number } | null>(null);
  /** the board's last press, for a double click on it */
  const boardPress = React.useRef<{ at: number; x: number; y: number } | null>(null);
  const [tool, setTool] = React.useState<'select' | 'hand'>('select');
  const [holdingSpace, setHoldingSpace] = React.useState(false);
  const hand = tool === 'hand' || holdingSpace;
  const [mode, setMode] = React.useState<CanvasMode>('free');
  const [arrival, setArrival] = React.useState<{ ids: string[]; made: boolean; group?: boolean } | null>(null);
  const chooseMode = (value: CanvasMode) => {
    setOutline(false);
    setMap(false);
    setMode(value);
  };
  /* the nodes just added, which come in with a small pop (or, wired as they come, a fade, so the wire meets them where
     they stay), and the rings where the board was double-clicked */
  const [born, setBorn] = React.useState<ReadonlyMap<string, 'cv-born' | 'cv-born-fade' | 'cv-flash'>>(() => new Map());
  const [taps, setTaps] = React.useState<Array<{ id: number; x: number; y: number }>>([]);
  const [outline, setOutline] = React.useState(false);
  const [map, setMap] = React.useState(false);
  /* a node's references being picked on the board: the node they go into (its panel's "From the canvas") */
  const [picking, setPicking] = React.useState<string | null>(null);
  /* the wires drawn or not, and nodes kept to the grid as they move (the bottom left bar) */
  const [wires, setWires] = React.useState(true);
  const [snap, setSnap] = React.useState(false);
  const [viewing, setViewing] = React.useState<string | null>(null);
  /* which of the project's boards is shown (a link's ?canvas=, else the one shown last here), and how */
  const [boards, setBoards] = React.useState<CanvasBoard[]>([{ id: MAIN_BOARD, nodes: 0 }]);
  const [boardId, setBoardId] = React.useState(() => new URLSearchParams(window.location.search).get('canvas') ?? lastBoard(projectId, conversation));
  /* a window over the board: what was made, the characters, the styles, the effects */
  const [modal, setModal] = React.useState<null | 'history' | 'characters' | 'styles' | 'effects'>(null);
  /* a picture being changed in part: the node it is on and its file */
  const [redraw, setRedraw] = React.useState<{ id: string; path: string; start?: RedrawStart } | null>(null);
  /* a picture's own tool open over the board */
  const [pictureTool, setPictureTool] = React.useState<{ id: string; path: string; tool: PictureTool } | null>(null);
  /** a clip whose part to keep is being picked */
  const [trimming, setTrimming] = React.useState<{ id: string; path: string } | null>(null);
  /** a clip tool done by a model, open over the board for a clip */
  const [clipAI, setClipAI] = React.useState<{ id: string; path: string; tool: ClipToolKey } | null>(null);
  /* a cut-out asked for while nothing here cuts out: what to do once the way to cut out is there */
  /* the node whose camera is being picked */
  const [cameraFor, setCameraFor] = React.useState<string | null>(null);
  const [cutoutThen, setCutoutThen] = React.useState<{ run: () => void; cancel?: () => void } | null>(null);
  /* the node a library was opened for (its panel's chip): what is picked goes into it */
  const [modalFor, setModalFor] = React.useState<string | null>(null);
  const openLibrary = (which: 'characters' | 'styles' | 'effects', node?: string) => { setModalFor(node ?? null); setModal(which); };
  const boardRef = React.useRef(boardId);
  boardRef.current = boardId;
  const lastOpened = React.useRef<string | null>(null);
  const switchingBoards = React.useRef(false);
  const saved = React.useRef('');
  /* the board as last read or written here, with its revision: what a write goes over, and what a change made
     elsewhere since (an agent's steps, another window) is merged from (lib/canvas mergeCanvasDocs) */
  const base = React.useRef<{ board: string; doc: CanvasDoc; rev?: string } | null>(null);
  /* what changed on both sides in the same place: kept as ours here, not written until the person picks a side */
  const [conflict, setConflict] = React.useState<HeldConflict | null>(null);
  const conflictRef = React.useRef<HeldConflict | null>(null);
  const holdConflict = React.useCallback((held: HeldConflict) => { conflictRef.current = held; setConflict(held); }, []);
  /* the board's writes, one after the other */
  const saving = React.useRef<Promise<unknown>>(Promise.resolve());
  const saveImmediately = React.useRef<string | null>(null);
  const inFlight = React.useRef(false);
  const [saveFailed, setSaveFailed] = React.useState(false);
  const [checkSave, recheckSave] = React.useReducer((n: number) => n + 1, 0);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const lastViewSize = React.useRef<{ board: string; width: number; height: number } | null>(null);
  /* The flow library dispatches move-end on a timer. Flush the final view even on an immediate reload or switch. */
  const moving = React.useRef<{ project: string; board: string; view: Viewport } | null>(null);
  const keepView = React.useCallback(() => {
    const latest = moving.current;
    if (!latest) return;
    writeViewport(globalThis.localStorage, latest.project, latest.board, latest.view);
    moving.current = null;
  }, []);
  React.useEffect(() => {
    window.addEventListener('pagehide', keepView);
    return () => { window.removeEventListener('pagehide', keepView); keepView(); };
  }, [projectId, boardId, shown, front, keepView]);
  /* A dock can shrink or move the canvas. Keep the same world point in its center, without refitting or touching nodes. */
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !fitted) return;
    const resize = () => {
      const width = root.clientWidth, height = root.clientHeight, previous = lastViewSize.current;
      if (!width || !height) return;
      if (shown && previous?.board === boardId && (width !== previous.width || height !== previous.height)) {
        const view = flow.getViewport();
        void flow.setViewport({ ...view, x:view.x+(width-previous.width)/2, y:view.y+(height-previous.height)/2 }, { duration:0 });
      }
      if (shown || previous?.board !== boardId) lastViewSize.current = { board:boardId,width,height };
    };
    resize();
    const observer = new ResizeObserver(resize); observer.observe(root);
    return () => observer.disconnect();
  }, [fitted,shown,boardId]);
  const pickerRef = React.useRef<HTMLInputElement>(null);
  const themeChanges = useThemeChanges();
  const dark = React.useMemo(() => document.documentElement.dataset.theme === 'dark', [themeChanges]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the board now, for what is done from handlers made in an earlier render */
  const now = React.useRef({ nodes, edges });
  now.current = { nodes, edges };
  const docNow = () => fromFlow(now.current.nodes, now.current.edges);
  /** Explicit navigation frames the usable area, with room for the sequence/workflow inspector and toolbars. */
  const viewingArea = () => {
    const root = rootRef.current;
    if (!root) return null;
    const pane = root.getBoundingClientRect();
    const panel = root.querySelector('[data-canvas-panel], [data-canvas-outline]')?.getBoundingClientRect();
    const bottom = root.querySelector('[data-canvas-dock]')?.getBoundingClientRect().top ?? pane.bottom - 66;
    const width = Math.max(Math.min(pane.width, 200), (panel?.left ?? pane.right) - pane.left);
    return { pane, width, bottom };
  };
  const frameNodes = (ids: string[]) => {
    const area = viewingArea();
    const targets = ids.filter(id => flow.getNode(id));
    if (area && targets.length && area.width > 0) {
      const bounds = flow.getNodesBounds(targets);
      const composer = targets.length === 1 && flow.getNode(targets[0]!)?.type === 'make';
      const top = 90;
      const height = Math.max(100, area.bottom - area.pane.top - top - (composer ? Math.min(260, area.pane.height * 0.35) : 10));
      const viewport = getViewportForBounds(bounds, area.width, height, 0.1, 1, 0.13);
      void flow.setViewport({ ...viewport, y: top + viewport.y }, { duration: 220 });
    }
    setArrival(null);
  };
  const frameAll = () => frameNodes(now.current.nodes.map(n => n.id));
  const visibleNodes = (ids: string[]) => {
    const area = viewingArea();
    if (!area) return false;
    const bounds = flow.getNodesBounds(ids);
    const a = flow.flowToScreenPosition(bounds);
    const b = flow.flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
    return a.x >= area.pane.left && a.y >= area.pane.top + 48 && b.x <= area.pane.left + area.width && b.y <= area.bottom;
  };
  /** A first, explicitly requested workflow has no previous subject. A user's existing view always wins. */
  const firstLayout = (ids: string[]) => {
    const start = flow.getViewport();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const view = flow.getViewport();
      if (boardRef.current === boardId && start.x === view.x && start.y === view.y && start.zoom === view.zoom) frameNodes(ids);
    }));
  };
  /** Background work must not move the camera. Let the user visit new nodes on their own time. */
  const offerView = (ids: string[], made = false) => {
    if (!ids.length) return;
    requestAnimationFrame(() => {
      if (boardRef.current !== boardId || !rootRef.current) return;
      const available = new Map(now.current.nodes.map(n => [n.id, n]));
      const present = ids.filter(id => available.has(id));
      if (!present.length) return;
      // Every new group replaces the previous target. Keep the user's viewport and reveal the
      // current group selector even if the previous workflow was scrolled down to sharing.
      const group = !made && present.find(id => available.get(id)?.type === 'frame');
      if (group) {
        const sidebar = rootRef.current.querySelector<HTMLElement>('[data-workflow-scroll]');
        if (sidebar) sidebar.scrollTop = 0;
        setArrival({ ids: [group], made: false, group: true });
        return;
      }
      if (!made && visibleNodes(present)) { setArrival(null); return; }
      setArrival(previous => ({
        ids: made && previous?.made ? [...new Set([...previous.ids, ...present])].filter(id => available.has(id)) : present,
        made,
      }));
    });
  };
  React.useEffect(() => {
    if (!arrival) return;
    const timeout = window.setTimeout(() => setArrival(null), 12000);
    return () => window.clearTimeout(timeout);
  }, [arrival]);
  const show = (doc: CanvasDoc, select?: ReadonlySet<string>) => {
    const next = toFlow(withInstances(doc).doc);
    const shown = next.nodes.map((n) => ({ ...n, selected: select?.has(n.id) ?? false }));
    // A queued save may run before React paints an undo or the result of a merge.
    now.current = { nodes: shown, edges: next.edges };
    setNodes(shown);
    setEdges(next.edges);
  };

  /* ── undo and redo: the board before each change ── */
  const history = React.useRef<CanvasHistory>(emptyHistory());
  const editVersion = React.useRef(0);
  const willChange = React.useCallback(() => { editVersion.current++; history.current = remember(history.current, docNow()); }, []);
  const step = (back: boolean) => {
    const moved = (back ? undo : redo)(history.current, docNow());
    if (!moved) return;
    history.current = moved.history;
    show(moved.doc);
  };

  /**
   * `doc` written as `board` over the revision last read or written here. Changed since (an agent's steps, another
   * window): what is there now and `doc` are merged field by field and written over it, again until it lands. What
   * both sides changed in the same place is kept as ours in the merged board, not written: it is held for the person
   * to pick a side (`held`), with the board, the revision, the ancestor and this window's draft it was found on.
   * What was written (or held), and whether that is `doc` or a merge.
   */
  const putBoard = async (board: string, doc: CanvasDoc): Promise<{ doc: CanvasDoc; merged: boolean; held?: boolean }> => {
    let mine = doc;
    for (let tries = 0; tries < 5; tries++) {
      const had = base.current?.board === board ? base.current : null;
      if (!withinCanvasLimits(mine)) throw new Error(t('plugin.canvas.canvas.studio.capacity'));
      const r = await canvasApi.putCanvas(projectId, mine, board, had?.rev);
      if (!r.stale) {
        base.current = { board, doc: readCanvasDoc(r), ...(r.rev === undefined ? {} : { rev: r.rev }) };
        return { doc: mine, merged: mine !== doc };
      }
      const theirs = readCanvasDoc(r.canvas);
      const ancestor = had?.doc ?? theirs;
      const merged = mergeCanvasDocsDetailed(ancestor, mine, theirs);
      base.current = { board, doc: theirs, ...(r.rev === undefined ? {} : { rev: r.rev }) };
      if (merged.conflicts.length) {
        /* bound to this board and this revision: it is settled there, never on another board, and never with a newer revision's name */
        holdConflict({ project: projectId, board, ...(r.rev === undefined ? {} : { rev: r.rev }), base: ancestor, ours: mine, doc: merged.doc, theirs, conflicts: merged.conflicts });
        return { doc: merged.doc, merged: true, held: true };
      }
      mine = merged.doc;
    }
    throw new Error('the canvas kept changing as it was written');
  };
  /**
   * The person picked a side for what collided: the board it collided on (whatever is shown now) is read as it is at
   * that moment and written over that revision. The board moved on since: what is there now is merged again with
   * this window's draft and the choice kept; collisions that were not there before are asked again, the dialog put
   * up on what is there now. A newer revision is never handed an older draft.
   */
  const settleConflict = (side: 'mine' | 'theirs') => {
    const held = conflictRef.current;
    if (!held || held.project !== projectId) return;
    conflictRef.current = null;
    setConflict(null);
    const fail = (e: unknown) => {
      if (boardRef.current === held.board && !conflictRef.current) { conflictRef.current = held; setConflict(held); }
      onError(t('plugin.canvas.canvas.saveFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    };
    const run = saving.current.then(async () => {
      let raw: { nodes: unknown; edges: unknown; rev?: string } = await canvasApi.canvas(held.project, held.board, false);
      for (let tries = 0; tries < 5; tries++) {
        const latest = readCanvasDoc(raw);
        const rev = raw.rev;
        const moved = rev !== held.rev;
        const merged = moved ? mergeCanvasDocsDetailed(held.base, held.ours, latest) : { doc: held.doc, conflicts: held.conflicts };
        const known = new Set(held.conflicts.map((c) => `${c.type}:${c.id}`));
        const extra = merged.conflicts.filter((c) => !known.has(`${c.type}:${c.id}`));
        if (extra.length) {
          /* collisions that were not there before: the choice just made is kept for the first ones, the rest is asked again */
          const kept = resolveMergeConflicts(merged.doc, latest, merged.conflicts.filter((c) => known.has(`${c.type}:${c.id}`)), side, held.base);
          holdConflict({ ...held, ...(rev === undefined ? {} : { rev }), doc: kept, theirs: latest, conflicts: extra });
          if (boardRef.current === held.board) { willChange(); show(kept, selectedIds()); }
          return;
        }
        const finalDoc = resolveMergeConflicts(merged.doc, latest, merged.conflicts, side, held.base);
        if (!withinCanvasLimits(finalDoc)) throw new Error(t('plugin.canvas.canvas.studio.capacity'));
        const r = await canvasApi.putCanvas(held.project, finalDoc, held.board, rev);
        if (!r.stale) {
          if (boardRef.current === held.board) {
            const written = readCanvasDoc(r);
            base.current = { board: held.board, doc: written, ...(r.rev === undefined ? {} : { rev: r.rev }) };
            saved.current = canvasKey(written);
            willChange();
            show(written, selectedIds());
          }
          return;
        }
        raw = { nodes: r.canvas.nodes, edges: r.canvas.edges, ...(r.rev === undefined ? {} : { rev: r.rev }) };
      }
      throw new Error('the canvas kept changing as it was settled');
    });
    saving.current = run.catch(() => {});
    run.catch(fail);
  };

  /* the project the boards are kept in: this one, or the one this timeline is a part of (the server says, `home`) */
  const home = React.useRef(projectId);
  /* the project's boards; one gone (deleted elsewhere): the first */
  const loadBoards = React.useCallback(() => canvasApi.canvasBoards(projectId).then(({ boards: list, home: kept }) => {
    setBoards(list);
    if (kept) home.current = kept;
    if (boardRef.current !== MAIN_BOARD && !list.some((b) => b.id === boardRef.current)) {
      // A stale listing or an external deletion must not silently discard a draft.
      if (base.current?.board === boardRef.current && (inFlight.current || conflictRef.current || canvasKey(docNow()) !== saved.current)) return list;
      setLoadState('loading');
      setBoardId(MAIN_BOARD);
    }
    return list;
  }, () => boards), [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  /* in a timeline, the board shown last in the project, in any of its timelines (one a link names stays) */
  const linked = React.useRef(new URLSearchParams(window.location.search).has('canvas'));
  const followLast = (list: readonly CanvasBoard[]) => {
    const want = lastBoard(home.current, conversation);
    if (linked.current || want === boardRef.current || !list.some((b) => b.id === want)) return false;
    void showBoard(want);
    return true;
  };
  React.useEffect(() => { void loadBoards().then((list) => { if (home.current !== projectId) followLast(list); }); }, [loadBoards]); // eslint-disable-line react-hooks/exhaustive-deps
  /* another board shown: this one written first if it has a change not yet kept */
  const showBoard = async (id: string) => {
    const from = boardRef.current;
    if (id === from || switchingBoards.current || conflictRef.current) return;
    switchingBoards.current = true;
    try {
      if (base.current?.board === from) {
        const initial = canvasKey(docNow());
        // Even an apparently clean board may be an undo of a PUT that hasn't finished yet.
        await writeNow(from);
        if (boardRef.current !== from || conflictRef.current) return;
        const latest = canvasKey(docNow());
        if (latest !== initial || latest !== saved.current) {
          if (latest !== saved.current) saveImmediately.current = from;
          recheckSave();
          onNotice(t('plugin.canvas.canvas.boards.stayed'));
          return;
        }
      }
      setLoadState('loading');
      setFitted(false);
      setEditing(null);
      setBoardId(id);
    } catch (error) {
      setSaveFailed(true);
      onError(t('plugin.canvas.canvas.saveFailed').replace('{error}', error instanceof Error ? error.message : String(error)));
    } finally {
      switchingBoards.current = false;
    }
  };
  // The switcher is unmounted throughout a read. Reopen the name field only on the new board.
  const naming = React.useRef<{ id: string; rev: string } | null>(null);
  React.useEffect(() => { if (ready && fitted) naming.current = null; }, [boardId, ready, fitted]);
  const addBoard = async (from?: string) => {
    try {
      const list = await loadBoards();
      const name = from ? t('plugin.canvas.canvas.boards.copyName').replace('{name}', boardName(list, from, t)) : nextBoardName(list, t);
      if (from === boardRef.current) await writeNow(from);
      const made = await canvasApi.newCanvasBoard(projectId, { name, ...(from ? { from } : {}) });
      await loadBoards();
      if (!from) naming.current = made;
      await showBoard(made.id);
      onNotice(t(from ? 'plugin.canvas.canvas.boards.copied' : 'plugin.canvas.canvas.boards.added'));
      return made;
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); return null; }
  };
  const boardError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) {
      onError(t('plugin.canvas.canvas.boards.changed'));
      void loadBoards();
      readAgain.current('quiet');
    } else onError(e instanceof Error ? e.message : String(e));
  };
  const renameBoard = (id: string, name: string, rev?: string) => {
    if (!rev) { onError(t('plugin.canvas.canvas.boards.changed')); return; }
    void canvasApi.renameCanvasBoard(projectId, id, name, rev).then((updated) => {
      if (base.current?.board === id && base.current.rev === rev) base.current.rev = updated.rev;
      return loadBoards();
    }, boardError);
  };
  const removeBoard = async (id: string, rev?: string) => {
    try {
      /* A deletion may also promote the next board. Never discard a dirty draft or bypass a collision. */
      const shown = boardRef.current;
      const affected = id === shown || (id === MAIN_BOARD && boards[1]?.id === shown);
      if (!rev || (affected && (!ready || conflictRef.current?.board === shown || canvasKey(docNow()) !== saved.current))
        || (id === shown && base.current?.rev !== rev)) {
        onError(t('plugin.canvas.canvas.boards.changed'));
        return;
      }
      const list = await canvasApi.removeCanvasBoard(projectId, id, rev);
      setBoards(list);
      /* the first one deleted: the next one is the first now, under its id */
      const shownNow = boardRef.current;
      if (id === shownNow || !list.some((b) => b.id === shownNow)) {
        setLoadState('loading');
        keepLastBoard(home.current, MAIN_BOARD, conversation);
        if (shownNow === MAIN_BOARD) reloadBoard.current(); else setBoardId(MAIN_BOARD);
      }
      onNotice(t('canvas.boards.removed'));
    } catch (e) { boardError(e); }
  };
  const reloadBoard = React.useRef(() => {});

  /* Read once a board is mounted (possibly in the background), fitted before it is shown. */
  const [loads, setLoads] = React.useState(0);
  // A → B → A is a new visit even when every node id and the board revision are unchanged.
  // Jobs already sent may still land on their original board. They cannot launch another step.
  const visit = React.useMemo(() => ({ groups: 0, warned: false }), [projectId, boardId, loads]);
  const activeVisit = React.useRef<typeof visit | null>(null);
  const here = () => activeVisit.current === visit && boardRef.current === boardId && base.current?.board === boardId;
  const stillHere = () => {
    if (here()) return true;
    if (!visit.warned) {
      visit.warned = true;
      onNotice(t('plugin.canvas.canvas.make.switched'));
    }
    return false;
  };
  React.useLayoutEffect(() => {
    if (!ready || !fitted) return;
    activeVisit.current = visit;
    return () => {
      activeVisit.current = null;
      if (visit.groups) stillHere();
    };
  }, [visit, ready, fitted]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingBoard = React.useRef<{ key:string; promise:ReturnType<typeof canvasApi.canvas> } | null>(null);
  reloadBoard.current = () => setLoads((n) => n + 1);
  React.useEffect(() => {
    let live = true;
    const version = editVersion.current;
    // A different board owns a different revision, undo stack, selection and set of tools.
    // Never carry the previous document through a pending or failed GET.
    base.current = null;
    saved.current = '';
    history.current = emptyHistory();
    show({ nodes: [], edges: [] });
    setLoadState('loading');
    setFitted(false);
    setEditing(null);
    setMenu(null);
    setContext(null);
    setCutAt(null);
    setPicking(null);
    setViewing(null);
    setModal(null);
    setModalFor(null);
    setRedraw(null);
    setPictureTool(null);
    setTrimming(null);
    setClipAI(null);
    setCameraFor(null);
    setCutoutThen(null);
    setArrival(null);
    setSaveFailed(false);
    saveImmediately.current = null;
    const key = `${projectId}/${boardId}/${loads}`;
    /* StrictMode replays setup before the first request resolves. Reuse only that in-flight read, never a stale board. */
    if (pendingBoard.current?.key !== key) {
      const request = { key,promise:canvasApi.canvas(projectId,boardId,true) };
      pendingBoard.current = request;
      const settled = () => { if (pendingBoard.current === request) pendingBoard.current = null; };
      void request.promise.then(settled,settled);
    }
    void pendingBoard.current.promise.then((raw) => {
      if (!live || boardRef.current !== boardId) return;
      if (!Array.isArray(raw?.nodes) || !Array.isArray(raw?.edges)) { setLoadState('failed'); return; }
      const doc = readCanvasDoc(raw);
      /* cards from before they had an instance get one: kept with the board by the save that follows (saved stays as read) */
      const fresh = withInstances(doc).stamped;
      base.current = { board: boardId, doc, ...(raw.rev === undefined ? {} : { rev: raw.rev }) };
      saved.current = canvasKey(doc);
      show(doc);
      if (lastOpened.current !== null) keepLastBoard(home.current, boardId, conversation);
      lastOpened.current = boardId;
      setLoadState('loaded');
      /* once the cards are measured: every group round what is in it (a board an agent laid out loosely), then all in view */
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!live) return;
        setNodes((list) => {
          const fitted = fitGroups(list);
          /* Fitting the display is not a document edit. Keep it as the comparison baseline until the person changes something
             (unless instances were just given out: those are written once, as the save below finds them new). */
          if (editVersion.current === version && !fresh) saved.current = canvasKey(fromFlow(fitted,now.current.edges));
          return fitted;
        });
        /* An empty board has nothing to fit. A board whose view was kept comes back to that exact pan and zoom;
           a first-time board is fitted to what is on it, and that view is kept as soon as it settles. */
        const seen = () => { if (live) setFitted(true); };
        const kept = readViewport(globalThis.localStorage, projectId, boardId);
        if (kept) void flow.setViewport(kept, { duration: 0 }).then(seen, seen);
        else if (!doc.nodes.length) seen();
        else void flow.fitView({ padding: 0.2, maxZoom: 1 }).then(seen, seen);
      }));
    }, () => {
      if (live && boardRef.current === boardId) setLoadState('failed');
    });
    return () => { live = false; };
  }, [projectId, boardId, loads]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the board shown, told to the canvas's element (a link to it shows the canvas as it is) */
  const toldBoard = React.useRef(onBoard);
  toldBoard.current = onBoard;
  React.useEffect(() => { toldBoard.current?.(boardId); }, [boardId]);
  /* what an agent changed (`bobbyfilm canvas apply`, the plugin's `{ changed: true, board }`) comes onto the board at
     once, merged with what the person did here since it was last read or written (the person's stands where both
     changed a node), and ⌘Z takes it back as any change. Keep the current workbench and viewport. A change of another board
     (another conversation's) only updates the list. A board put back (a version restored, the folder moved, an agent's
     turn undone: `restored`) is only read again, as it is, its undo starting there. The page of another of the
     project's timelines coming to the front (`quiet`): what was done on the board from another since, merged in the
     same way, nothing shown for it */
  const readAgain = React.useRef((_how: 'agent' | 'reset' | 'quiet') => {});
  readAgain.current = (how) => {
    if (!ready) return;
    const reset = how === 'reset';
    if (reset) {
      history.current = emptyHistory();
      void loadBoards();
    }
    const board = boardRef.current;
    void canvasApi.canvas(projectId, board, true).then((raw) => {
      if (boardRef.current !== board || base.current?.board !== board) return;
      const theirs = readCanvasDoc(raw);
      const had = base.current?.board === board ? base.current : null;
      base.current = { board, doc: theirs, ...(raw.rev === undefined ? {} : { rev: raw.rev }) };
      saved.current = canvasKey(theirs);
      /* a collision held on this board: what is there now is merged over the same ancestor and draft, the dialog kept up to date */
      const held = conflictRef.current;
      if (held && held.project === projectId && held.board === board) {
        const again = mergeCanvasDocsDetailed(held.base, held.ours, theirs);
        const kept = again.doc;
        if (again.conflicts.length) {
          holdConflict({ ...held, ...(raw.rev === undefined ? {} : { rev: raw.rev }), doc: kept, theirs, conflicts: again.conflicts });
          saved.current = canvasKey(kept);
          if (canvasKey(kept) !== canvasKey(docNow())) { if (!reset) willChange(); show(kept, selectedIds()); }
          return;
        }
        /* nothing collides any more: kept as any change, over the revision just read */
        conflictRef.current = null;
        setConflict(null);
        if (canvasKey(kept) !== canvasKey(docNow())) { if (!reset) willChange(); show(kept, selectedIds()); }
        return;
      }
      /* the person's own since: kept over it (written once shown, the save below finding it is not what is there) */
      const merged = reset || !had ? null : mergeCanvasDocsDetailed(had.doc, docNow(), theirs);
      const doc = merged?.doc ?? theirs;
      if (merged?.conflicts.length) {
        /* the same place changed on both sides: shown as merged (ours kept), not written until the person picks */
        holdConflict({ project: projectId, board, ...(raw.rev === undefined ? {} : { rev: raw.rev }), base: had?.doc ?? theirs, ours: docNow(), doc, theirs, conflicts: merged.conflicts });
        saved.current = canvasKey(doc);
      }
      if (canvasKey(doc) === canvasKey(docNow())) return;
      if (!reset) willChange();
      const before = new Set(now.current.nodes.map((n) => n.id));
      show(doc, selectedIds());
      if (how === 'agent') offerView(doc.nodes.filter(n => !before.has(n.id) && !n.parent).map(n => n.id));
    }, () => {});
  };
  React.useEffect(() => canvasApi.events(projectId, (data) => {
    const told = data as { changed?: unknown; board?: unknown } | null;
    if (told?.changed !== true) return;
    if (typeof told.board !== 'string' || told.board === boardRef.current) readAgain.current('agent');
    else void loadBoards();
  }), [projectId, loadBoards]);
  const restoredSeen = React.useRef(restored);
  React.useEffect(() => {
    if (restored === restoredSeen.current) return;
    restoredSeen.current = restored;
    readAgain.current('reset');
  }, [restored]);
  /* this timeline's page in front again (the project's boards are every timeline's): the board shown last in any, as
     it is now (River, 2026-12-10: "the canvas should be the project's, not bound to a timeline") */
  const wasFront = React.useRef(front);
  React.useEffect(() => {
    const came = front && !wasFront.current;
    wasFront.current = front;
    if (!came) return;
    void loadBoards().then((list) => { if (!followLast(list) && ready) readAgain.current('quiet'); });
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Leaving, copying and autosaving drain the same queue. Read the document only once the preceding
     write (including a possible merge) has finished. Never replay a snapshot taken before an undo. */
  const writeNow = (boardId: string) => {
    const next = saving.current.then(async () => {
      if (boardRef.current !== boardId || base.current?.board !== boardId || conflictRef.current?.board === boardId) return;
      const sent = docNow();
      if (canvasKey(sent) === saved.current) return;
      inFlight.current = true;
      const { doc: written, merged, held } = await putBoard(boardId, sent).finally(() => { inFlight.current = false; });
      if (boardRef.current !== boardId) return;
      if (!held) saved.current = canvasKey(written);
      /* merged with a change made elsewhere meanwhile: shown, with what was done here since it was sent on top */
      if (!merged) return;
      const back = mergeCanvasDocsDetailed(sent, docNow(), written);
      const shownNow = back.doc;
      if (back.conflicts.length) {
        /* the same place changed again while saving: held on this board, as ours, until the person picks a side */
        holdConflict({ project: projectId, board: boardId, ...(base.current?.rev === undefined ? {} : { rev: base.current.rev }), base: sent, ours: docNow(), doc: shownNow, theirs: written, conflicts: back.conflicts });
        saved.current = canvasKey(shownNow);
      }
      if (canvasKey(shownNow) === canvasKey(docNow())) return;
      willChange();
      show(shownNow, selectedIds());
    });
    saving.current = next.catch(() => {});
    return next;
  };

  /* A selection is not a new document. Explicit imports and storyboard edits skip the typing debounce, but
     always enter the same serialized, revision-checked write queue. Recheck after each success in case the
     user edited (or undid the last change) while a write was in flight. */
  const draftKey = React.useMemo(() => canvasKey(fromFlow(nodes, edges)), [nodes, edges]);
  const dirty = !!conflict || inFlight.current || draftKey !== saved.current;
  const resizing = nodes.some(node => node.resizing);
  React.useLayoutEffect(() => {
    if (!ready || (!shown && !opened.current) || resizing) return undefined;
    /* a collision is held for this board: nothing is written over it until the person picks a side */
    const held = conflictRef.current;
    if (held && held.project === projectId && held.board === boardId) return undefined;
    if (draftKey === saved.current) { setSaveFailed(false); return undefined; }
    const write = () => {
      setSaveFailed(false);
      void writeNow(boardId).then(() => {
        if (boardRef.current === boardId) recheckSave();
      }, (e: unknown) => {
        if (boardRef.current === boardId) setSaveFailed(true);
        onError(t('plugin.canvas.canvas.saveFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
      });
    };
    if (saveImmediately.current === boardId) {
      saveImmediately.current = null;
      write();
      return undefined;
    }
    const timer = setTimeout(write, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [draftKey, ready, projectId, boardId, shown, checkSave, resizing]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── what can be done to the board ── */
  const selectedIds = () => new Set(now.current.nodes.filter((n) => n.selected).map((n) => n.id));
  /** these nodes gone, what was in a group gone with it, and every wire to them */
  const remove = (ids: string[]) => {
    const gone = new Set(ids);
    for (const n of now.current.nodes) if (n.parentId && gone.has(n.parentId)) gone.add(n.id);
    const edgesGone = new Set(now.current.edges.filter((e) => e.selected).map((e) => e.id));
    if (!gone.size && !edgesGone.size) return;
    willChange();
    setNodes((list) => list.filter((n) => !gone.has(n.id)));
    setEdges((list) => list.filter((e) => !gone.has(e.source) && !gone.has(e.target) && !edgesGone.has(e.id)));
  };
  const removeSelected = () => remove([...selectedIds()]);
  const add = (doc: CanvasDoc, select = true) => {
    if (boardRef.current !== boardId || base.current?.board !== boardId) return false;
    const current = docNow();
    /* a copy out of a group that is gone since lands on the board itself */
    const groups = new Set([...current.nodes, ...doc.nodes].filter((n) => n.group != null).map((n) => n.id));
    const layer = nextCardLayer(now.current.nodes);
    const added = doc.nodes.map(({ parent, ...node }) => ({
      ...node,
      ...(parent && groups.has(parent) ? { parent } : {}),
      ...(node.z ? { z: node.z + layer } : {}),
    }));
    const next = { nodes: [...current.nodes, ...added], edges: [...current.edges, ...doc.edges] };
    if (!withinCanvasLimits(next)) { onError(t('plugin.canvas.canvas.studio.capacity')); return false; }
    willChange();
    saveImmediately.current = boardId;
    show(next, select ? new Set(added.map((n) => n.id)) : undefined);
    offerView(added.map(n => n.id));
    return true;
  };
  const copy = () => {
    const ids = selectedIds();
    if (!ids.size) return false;
    clipboard = { doc: copyOf(docNow(), ids, { x: 0, y: 0 }), pasted: 0 };
    return true;
  };
  const paste = () => {
    if (!clipboard) return;
    clipboard.pasted += 1;
    const d = PASTE_STEP * clipboard.pasted;
    add(copyOf(clipboard.doc, new Set(clipboard.doc.nodes.filter((n) => !n.parent || !clipboard!.doc.nodes.some((g) => g.id === n.parent)).map((n) => n.id)), { x: d, y: d }));
  };
  const duplicate = () => {
    const ids = selectedIds();
    if (ids.size) add(copyOf(docNow(), ids, { x: PASTE_STEP, y: PASTE_STEP }));
  };
  /** the selected nodes not in a group, in a new group round them */
  const group = () => {
    const byId = new Map(now.current.nodes.map((n) => [n.id, n]));
    const picked = now.current.nodes.filter((n) => n.selected && !n.parentId && n.type !== 'frame');
    if (!picked.length) return;
    willChange();
    const box = picked.reduce((b, n) => {
      const at = boxOf(n, byId);
      return { x0: Math.min(b.x0, at.x), y0: Math.min(b.y0, at.y), x1: Math.max(b.x1, at.x + at.w), y1: Math.max(b.y1, at.y + at.h) };
    }, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    const id = canvasId('n');
    const origin = { x: box.x0 - GROUP_PAD, y: box.y0 - GROUP_PAD - GROUP_HEAD / 2 };
    const frame: FrameNode = {
      id, type: 'frame', position: origin, zIndex: -1, selected: true, ...GROUP_HELD,
      width: box.x1 - box.x0 + 2 * GROUP_PAD, height: box.y1 - box.y0 + 2 * GROUP_PAD + GROUP_HEAD / 2,
      data: { label: `${t('plugin.canvas.canvas.group')} ${now.current.nodes.filter((n) => n.type === 'frame').length + 1}`, color: 'gray' },
    };
    const inIt = new Set(picked.map((n) => n.id));
    setEdges(unselectEdges);
    setNodes((list) => [frame, ...list.map((n) => (inIt.has(n.id)
      ? { ...n, selected: false, parentId: id, position: { x: n.position.x - origin.x, y: n.position.y - origin.y } }
      : { ...n, selected: false }))] as BoardNode[]);
  };
  /** the selected groups gone, what was in them left where it is */
  const ungroup = (only?: string) => {
    const frames = now.current.nodes.filter((n) => (only ? n.id === only : n.selected) && n.type === 'frame');
    if (!frames.length) return;
    willChange();
    const at = new Map(frames.map((f) => [f.id, f.position]));
    setNodes((list) => list.filter((n) => !at.has(n.id)).map((n) => {
      const origin = n.parentId ? at.get(n.parentId) : undefined;
      if (!origin) return n;
      const { parentId: _parentId, ...rest } = n;
      return { ...rest, position: { x: n.position.x + origin.x, y: n.position.y + origin.y } } as BoardNode;
    }));
  };
  const selectAll = () => setNodes((list) => list.map((n) => ({ ...n, selected: true })));
  /** a node selected alone and brought into view */
  const showNode = (id: string) => {
    setNodes((list) => list.map((n) => ({ ...n, selected: n.id === id })));
    requestAnimationFrame(() => frameNodes([id]));
  };

  /* the project's media on the board that Editor's list for this page has not: a timeline's own (a picture its canvas
     made into its own assets/ before the canvas was the project's) is not listed on another timeline's page, and the
     board is the same on each; asked of the canvas's server (home.mjs filesOf) */
  const unlisted = React.useMemo(() => {
    const listed = new Set(files.map((f) => f.path));
    const paths = new Set<string>();
    for (const n of nodes) {
      if (n.type !== 'file' && n.type !== 'make') continue;
      const data = n.data as { path?: string; versions?: string[] };
      for (const path of [data.path, ...(data.versions ?? [])]) if (path && !listed.has(path)) paths.add(path);
    }
    return [...paths].sort().join('\n');
  }, [nodes, files]);
  const [beyond, setBeyond] = React.useState<ReadonlyMap<string, WorkspaceResource>>(NO_FILES);
  React.useEffect(() => {
    if (!unlisted) { setBeyond(NO_FILES); return; }
    let live = true;
    canvasApi.canvasFiles(projectId, unlisted.split('\n'))
      .then((found) => { if (live) setBeyond(new Map(found.map((f) => [f.path, f]))); })
      .catch(() => {});
    return () => { live = false; };
  }, [projectId, unlisted]);
  const byPath = React.useMemo(() => new Map([...beyond, ...files.map((f) => [f.path, f] as const)]), [files, beyond]);
  /** the project's files as they are now (a file just made reaches the list a moment later) */
  const filesNow = React.useRef(byPath);
  filesNow.current = byPath;
  const listed = async (path: string) => { for (let i = 0; i < 50 && !filesNow.current.has(path); i++) await new Promise((done) => setTimeout(done, 200)); };
  const mediaOf = React.useCallback<MediaOf>((path) => {
    const kind = byPath.get(path)?.kind;
    return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null;
  }, [byPath]);

  /* ── adding: beside a node, joined to it, or where the menu opened ── */
  /** where something `w` wide goes beside a node: right of it (made from it) or left (going into it), clear of the rest */
  const spotBeside = (id: string, side: Side, w: number) => {
    const byId = new Map(now.current.nodes.map((n) => [n.id, n]));
    const node = byId.get(id);
    if (!node) return { x: 0, y: 0 };
    const b = boxOf(node, byId);
    const x = side === 'source' ? b.x + b.w + BESIDE : b.x - w - BESIDE;
    const others = now.current.nodes.filter((n) => n.type !== 'frame' && n.id !== id).map((n) => boxOf(n, byId));
    const hits = (y: number) => others.some((o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h + 40 && y + 220 > o.y);
    let y = b.y;
    for (let i = 0; i < 60 && hits(y); i++) y += 48;
    return { x, y };
  };
  const place = (placed: BoardNode, from?: MenuAt['from'], wireDrop?: boolean) => {
    /* a new making card is an instance of its own from the start: work being made for another card never lands on it */
    const node: BoardNode = placed.type === 'make' && !(placed.data as MakeData).inst ? { ...placed, data: { ...placed.data, inst: canvasId('i') } } as BoardNode : placed;
    willChange();
    setBorn((ids) => new Map(ids).set(node.id, from ? 'cv-born-fade' : 'cv-born'));
    window.setTimeout(() => {
      setBorn((ids) => { const next = new Map(ids); next.delete(node.id); return next; });
      /* its handles were measured while it was still growing: measured again, as it stays */
      updateNodeInternals(node.id);
    }, 400);
    if (!wireDrop) offerView([node.id]);
    setNodes((list) => [...list.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]);
    setEdges(unselectEdges);
    if (from) {
      const [source, target] = from.side === 'source' ? [from.node, node.id] : [node.id, from.node];
      setEdges((list) => [...list, { id: canvasId('e'), source, target, data: { order: nextOrder(docNow(), target) } }]);
    }
  };
  const addKind = (kind: SpawnKind, placement: NodePlacement) => {
    const id = canvasId('n');
    const w = WIDE[kind];
    if (kind === 'note') {
      /* new, it is square and says what it can start as; written in, it is a box of words */
      place({ id, type: 'note', position: topLeft(placement, w, CARD_H), width: w, height: CARD_H, data: { text: '' } }, placement.from, placement.wire);
    } else if (kind === 'cut') {
      place({ id, type: 'cut', position: topLeft(placement, w, CARD_H), width: w, height: CARD_H, data: {} }, placement.from, placement.wire);
    } else {
      /* a new picture is square, and made square until another shape is asked */
      const ratio = kind === 'video' ? lastVideoRatio.current : kind === 'image' ? '1:1' : undefined;
      const size = makeSize(kind, ratio);
      /* made with the model last picked for its kind, while it is still there */
      const last = lastModel(kind);
      const model = last && choicesFor(providers, kind).some((c) => isPick(c, last.via, last.model)) ? last : null;
      place({ id, type: 'make', position: topLeft(placement, size.w, size.h), width: size.w, height: size.h, data: { make: kind, prompt: '', ...(model ?? {}), ...(ratio ? { opts: { ratio } } : {}) } }, placement.from, placement.wire);
    }
    return id;
  };
  /** a node's name as its name row shows it */
  const nameOfNode = (n: BoardNode): string => {
    const nth = () => String(numberOf(now.current.nodes, n.id));
    if (n.type === 'note') return n.data.title ?? t('plugin.canvas.canvas.titles.note').replace('{n}', nth());
    if (n.type === 'make') return n.data.title ?? (n.data.preset ? t(`plugin.canvas.canvas.presets.names.${n.data.preset}`) : t(`plugin.canvas.canvas.titles.${n.data.make}`).replace('{n}', nth()));
    if (n.type === 'file') return n.data.title ?? (byPath.get(n.data.path)?.name ?? n.data.path.split('/').pop() ?? n.data.path).replace(/\.[^.]+$/, '');
    if (n.type === 'frame') return n.data.label || t('plugin.canvas.canvas.group');
    return t('plugin.canvas.canvas.titles.cut').replace('{n}', nth());
  };
  /**
   * The name of what a tool makes from a node: its name, `_`, what the tool did ("Picture 1_Expand"); a number after
   * it when that name is taken ("Picture 1_Expand 2").
   */
  const nameFrom = (sourceId: string, tool: string) => {
    const source = now.current.nodes.find((n) => n.id === sourceId);
    const base = `${source ? nameOfNode(source) : ''}_${tool}`;
    const taken = new Set(now.current.nodes.map((n) => nameOfNode(n)));
    if (!taken.has(base)) return base;
    for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`)) return `${base} ${k}`;
  };
  /**
   * What the canvas makes on its way to a picture (a mask, the marks, a picture framed for widening) kept out of the
   * person's files: in `assets/.canvas`, which the library never lists, where a model can still read it.
   */
  const keepWork = async (blob: Blob, name: string) => (await onImportFiles([new File([blob], name, { type: 'image/png' })], undefined, WORK))[0];
  /** a file made only on the way (a subject cut out to select, a picture before it was cut to size): into the trash */
  const dropWork = (path: string) => { void project(projectId).removeFile(path).catch(() => {}); };
  const addFile = (path: string, placement: NodePlacement, size?: { w: number; h: number }, title?: string) => {
    if (boardRef.current !== boardId || base.current?.board !== boardId) return;
    const width = size?.w ?? (placement.wire ? fileCardWidth(byPath.get(path)) : FILE_W);
    place({ id: canvasId('n'), type: 'file', position: topLeft(placement, width, size?.h ?? CARD_H), data: { path, ...(title ? { title } : {}) }, ...(size ? { width: size.w, height: size.h } : {}) }, placement.from, placement.wire);
  };
  const openMenu = (clientX: number, clientY: number, from?: MenuAt['from']) => {
    setContext(null);
    const screen = { x: clientX, y: clientY };
    const at = flow.screenToFlowPosition(screen, from ? { snapToGrid: false } : undefined);
    setMenu({ screen, at, ...(from ? { from, wire: true } : {}) });
  };
  /** the board's middle, as a point on it */
  const middle = () => {
    const box = rootRef.current!.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  };

  const addedRequest = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!addFiles || addedRequest.current === addFiles.n) return;
    if (loadState === 'failed') {
      addedRequest.current = addFiles.n;
      onError(t('plugin.canvas.canvas.boards.importBlocked'));
      return;
    }
    if (!shown || !ready || !fitted) return;
    addedRequest.current = addFiles.n;
    const at = middle();
    for (const [i,path] of addFiles.paths.entries()) addFile(path, { at: { x: at.x + i * (FILE_W + 24), y: at.y } });
  }, [shown, loadState, fitted, addFiles?.n]);

  /** The picker hands off local files immediately so each caller can show what is being imported. */
  const pickLocalFiles = (accept: string, multiple = true) => new Promise<File[]>((done) => {
    const input = pickerRef.current;
    if (!input) { done([]); return; }
    input.accept = accept;
    input.multiple = multiple;
    input.value = '';
    input.onchange = () => done([...(input.files ?? [])]);
    input.oncancel = () => done([]);
    input.click();
  });
  const pickFiles = async (accept: string) => {
    const list = await pickLocalFiles(accept);
    if (!list.length) return [];
    try { return await onImportFiles(list); }
    catch (error) { onError(error instanceof Error ? error.message : String(error)); return []; }
  };

  /* Uploads stay outside the document until their paths are available in the media listing. */
  const [uploads, setUploads] = React.useState<PendingUpload[]>([]);
  const activeUploads = React.useMemo(() => uploads.filter((upload) => upload.board === boardId), [uploads, boardId]);
  const uploadFiles = (list: File[], { at, from, corner, wire, version, wireFirstOnly }: UploadTarget) => {
    if (!list.length || boardRef.current !== boardId) return;
    const batch = list.map((file, i): PendingUpload => {
      const placement = { at: { x: at.x + i * (FILE_W + 24) * (from?.side === 'target' ? -1 : 1), y: at.y }, from, corner, wire };
      return {
        id: canvasId('n'), board: boardId, name: file.name, kind: resourceKindOf(file.name), progress: -1,
        position: topLeft(placement, FILE_W, CARD_H),
        ...(wire ? { wireDrop: placement } : {}),
        ...(from && (!i || !wireFirstOnly) ? { from } : {}),
        ...(version ? { version } : {}),
      };
    });
    const ids = new Set(batch.map((upload) => upload.id));
    setUploads((previous) => [...previous, ...batch]);
    const progress: ImportProgress = (i, ratio, path) => {
      const upload = batch[i];
      if (upload) setUploads((previous) => previous.map((item) => item.id === upload.id ? { ...item, progress: ratio, path } : item));
    };
    void onImportFiles(list, progress).catch((error: unknown) => {
      onError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      setUploads((previous) => previous.filter((item) => item.path || !ids.has(item.id)));
    });
  };
  const pickUpload = async (placement: NodePlacement) => {
    uploadFiles(await pickLocalFiles(ACCEPT.media), placement);
  };

  const drawnNodes = React.useMemo(() => {
    const defaultLayer = nextCardLayer(nodes);
    /* a group picked or held is on top while it is, with what is in it, as a card is while held */
    const lifted = new Set(nodes.filter((node) => node.type === 'frame' && (node.selected || node.dragging)).map((node) => node.id));
    return [
      ...nodes.map((node) => node.type === 'frame' ? { ...node, zIndex: (node.zIndex ?? -1) + (lifted.has(node.id) ? defaultLayer * 2 : 0) } : {
        ...node, zIndex: (node.zIndex ?? defaultLayer) + (node.dragging || (node.parentId && lifted.has(node.parentId)) ? defaultLayer * 2 : 0),
        ...(born.has(node.id) ? { className: `${node.className ?? ''} ${born.get(node.id)}` } : {}),
      }),
      ...activeUploads.filter((upload) => !upload.version).map((upload): FileNode => ({
        id: upload.id, type: 'file', position: upload.position, width: FILE_W, height: CARD_H, zIndex: defaultLayer,
        selectable: false, draggable: false, connectable: false, focusable: false,
        style: { pointerEvents: 'none' },
        data: { path: '', upload },
      })),
    ];
  }, [nodes, activeUploads, born]);

  React.useEffect(() => {
    if (!ready || switchingBoards.current) return;
    const landed = activeUploads.flatMap((upload) => {
      const file = upload.path ? byPath.get(upload.path) : undefined;
      return file ? [{ upload, file }] : [];
    });
    if (!landed.length) return;
    const finished = new Set(landed.map(({ upload }) => upload.id));
    const existing = new Set(now.current.nodes.map((n) => n.id));
    const added: FileNode[] = [];
    const wires: Edge[] = [];
    const versions = new Map<string, string[]>();
    for (const { upload, file } of landed) {
      if (upload.version) {
        if (existing.has(upload.version)) versions.set(upload.version, [...(versions.get(upload.version) ?? []), file.path]);
        continue;
      }
      added.push({
        id: upload.id, type: 'file', data: { path: file.path },
        position: upload.wireDrop && file.kind !== 'video' ? topLeft(upload.wireDrop, fileCardWidth(file), CARD_H) : upload.position,
        ...(file.kind === 'video' ? { width: FILE_W, height: CARD_H } : {}),
      });
      const from = upload.from;
      if (from && existing.has(from.node)) {
        const [source, target] = from.side === 'source' ? [from.node, upload.id] : [upload.id, from.node];
        wires.push({ id: canvasId('e'), source, target });
      }
    }
    setUploads((previous) => previous.filter((upload) => !finished.has(upload.id)));
    if (!added.length && !versions.size) return;
    offerView(added.map(node => node.id));
    willChange();
    setNodes((previous) => [
      ...previous.map((node) => {
        const paths = versions.get(node.id);
        if (!paths) return node;
        if (node.type === 'make') return { ...node, data: paths.reduce((data, path) => withVersion(data, { path, made: '' }), node.data) };
        /* a file node replaced: the new file is what it shows (the old one stays in the project, and an undo brings it back) */
        if (node.type === 'file') return { ...node, data: { ...node.data, range: undefined, path: paths[paths.length - 1]! } };
        return node;
      }),
      ...added,
    ]);
    if (wires.length) setEdges((previous) => {
      const doc = fromFlow(now.current.nodes, previous);
      const next = wires.map((wire) => {
        const order = nextOrder(doc, wire.target);
        doc.edges.push({ id: wire.id, from: wire.source, to: wire.target, order });
        return { ...wire, data: { order } };
      });
      return [...previous, ...next];
    });
  }, [ready, activeUploads, byPath, setNodes, setEdges, willChange]);

  /* ── making ── */
  const providersHook = useProviders();
  const providers = providersHook.state;
  const libraryVoices = useLibraryVoices();
  const language = useLanguage();
  const runsSeen = useRuns();
  /** the making nodes whose inputs changed since they last made one (said on them), and what is wired into each that it cannot use */
  const making = React.useMemo(() => {
    const stale = new Set<string>();
    const unused = new Map<string, number>();
    if (!nodes.some((n) => n.type === 'make')) return { stale, unused };
    const doc = fromFlow(nodes, edges);
    for (const n of doc.nodes) {
      if (!n.make) continue;
      const inputs = inputsOf(doc, n.id, mediaOf);
      if (inputsChanged(n, inputs)) stale.add(n.id);
      const request = makeRequest(n as MakingNode, inputs, '', choiceOf(providers, n.make, n.via, n.model)?.spec);
      if (request.unused) unused.set(n.id, request.unused);
    }
    return { stale, unused };
  }, [nodes, edges, mediaOf, providers]);
  /** a making node as its service is asked now (askedNode) */
  const askedNow = (node: MakingNode, inputs: MakeInput[]): MakingNode => {
    const choice = choiceOf(providers, node.make, node.via, node.model);
    return askedNode(node, inputs, {
      nameOf: (from) => { const n = now.current.nodes.find((x) => x.id === from); return n ? nameOfNode(n) : ''; },
      sizeOf: (path) => byPath.get(path),
      spec: choice?.spec,
      /* in its service's first voice in the person's language */
      voice: node.make === 'tts' ? defaultVoice(voicesOf(libraryVoices, serviceOf(choice)), language)?.id : undefined,
    });
  };
  /** what came of a run, as making goes on with it: made (whether or not it landed on the card); one that could not be put
      on its card (gone, another kind or instance, asking something else, or the board kept changing) is said, not lost */
  const madeOf = (r: { made: boolean; placed: boolean }): boolean => {
    if (r.made && !r.placed) onNotice(t('plugin.canvas.canvas.make.keptInAssets'));
    return r.made && r.placed;
  };
  const makeNow = (id: string, planValid?: () => boolean, placed?: (path: string) => void): Promise<boolean> => {
    if (!stillHere() || (planValid && !planValid())) return Promise.resolve(false);
    const doc = docNow();
    const node = doc.nodes.find((n) => n.id === id);
    if (!node?.make || !folder) return Promise.resolve(false);
    const target = new Set([id]);
    const initial = generationPlan(doc, target, target);
    const accepts = (current: CanvasDoc) => generationPlan(current, target, target) === initial;
    const canSubmit = () => {
      if (!stillHere() || (planValid && !planValid())) return false;
      if (!conflictRef.current && accepts(docNow())) return true;
      onNotice(t('plugin.canvas.canvas.make.planChanged'));
      return false;
    };
    const permit = { canSubmit, accepts, ...(placed ? { placed } : {}) };
    const fail = (key: string) => { runErrors.set(runKey(projectId, boardId, id), t(key)); runsChanged(); return Promise.resolve(false); };
    /* what is wired in is used, so nothing wired in is left out unsaid: words still to write, a node still to make */
    const wired = doc.edges.filter((e) => e.to === id).map((e) => doc.nodes.find((n) => n.id === e.from));
    if (wired.some((n) => n && n.text != null && n.group == null && !n.text.trim())) return fail('plugin.canvas.canvas.make.emptyNote');
    if (wired.some((n) => n?.make && !n.path)) return fail('plugin.canvas.canvas.make.unmadeInput');
    const inputs = inputsOf(doc, id, mediaOf);
    /* a cut-out: the first picture wired in, its background taken out by what cuts out here (Settings: Local services,
       or another service); nothing does yet: the way to have it, then made */
    if (node.preset === 'cutout') {
      const picture = inputs.find((i) => 'media' in i && i.media === 'image');
      if (!picture || !('path' in picture)) return fail('plugin.canvas.canvas.makeNeeds.refs');
      if (!providers?.use.cutout) { setCutoutThen({ run: () => { if (canSubmit()) void makeNow(id, planValid, placed); } }); return Promise.resolve(false); }
      return startRun(projectId, folder, id, { verb: 'cutout', args: { src: picture.path, out: makeName(node as MakingNode) } }, {}, inputsKey(node, inputs),
        { nothing: t('plugin.canvas.canvas.make.nothing'), balance: t('plugin.canvas.canvas.make.noBalance') }, boardId, undefined, permit).then(madeOf);
    }
    const choice = choiceOf(providers, node.make, node.via, node.model);
    const spec = choice?.spec;
    /* widened: the picture wired in, placed in the shape it is made at as the mask's name says, sent with the mask;
       what comes back cut to the canvas set */
    if (node.preset === 'expand') {
      const picture = inputs.find((i) => 'media' in i && i.media === 'image');
      const plan = expandPlan(node.opts?.mask);
      if (!picture || !('path' in picture)) return fail('plugin.canvas.canvas.makeNeeds.refs');
      if (!plan || !node.opts?.mask) return fail('plugin.canvas.canvas.make.nothing');
      const mask = node.opts.mask;
      return (async () => {
        try {
          const framed = await framedPicture(srcOf(picture.path), srcOf(mask), plan.place);
          if (!canSubmit()) return false;
          const held = await keepWork(framed, `expand-${Date.now().toString(36)}.png`);
          if (!held) return false;
          const asked = { ...node, prompt: [EXPAND_ASK, node.prompt?.trim()].filter(Boolean).join('\n\n') } as MakingNode;
          const request = makeRequest(asked, [{ from: picture.from, path: held, media: 'image' }], makeName(node as MakingNode), spec);
          const pick = pickFor(providers, node.make ?? 'image', node.via, node.model);
          const ok = madeOf(await startRun(projectId, folder, id, request, pick, inputsKey(node, inputs), { nothing: t('plugin.canvas.canvas.make.nothing'), balance: t('plugin.canvas.canvas.make.noBalance') }, boardId, undefined, permit));
          if (ok && here()) {
            const cropped = await cropMade(id, plan.crop).catch((e: unknown) => { onError(e instanceof Error ? e.message : String(e)); });
            if (cropped) placed?.(cropped);
          }
          /* made again from the picture and the mask each time: the framed picture was only for this run */
          dropWork(held);
          return ok;
        } catch (e) { runErrors.set(runKey(projectId, boardId, id), e instanceof Error ? e.message : String(e)); runsChanged(); return false; }
      })();
    }
    /* a clip made from frames or references: they are there first */
    if (node.make === 'video') {
      const pictures = inputs.filter((i) => 'media' in i && i.media === 'image').length;
      const clip = inputs.some((i) => 'media' in i && i.media === 'video');
      const sound = inputs.some((i) => 'media' in i && i.media === 'audio');
      const way = modeOf(node.opts, spec, pictures, clip, sound);
      if (way === 'first' && pictures < 1) return fail('plugin.canvas.canvas.makeNeeds.first');
      if (way === 'firstLast' && pictures < 2) return fail('plugin.canvas.canvas.makeNeeds.firstLast');
      if (way === 'refs' && pictures < 1) return fail('plugin.canvas.canvas.makeNeeds.refs');
      if (way === 'omni' && !(pictures > 0 && spec?.refs !== 0)
        && !(clip && spec?.clip) && !(sound && spec?.voice && !spec.voiceNeedsVisual)) return fail('plugin.canvas.canvas.makeNeeds.omni');
    }
    const asked = askedNow(node as MakingNode, inputs);
    if (asked.make === 'tts' && !asked.opts?.voice) return fail('plugin.canvas.canvas.make.noVoice');
    const request = makeRequest(asked, inputs, makeName(asked), spec);
    if (!String(request.args.prompt ?? request.args.text).trim()) { runErrors.set(runKey(projectId, boardId, id), t('plugin.canvas.canvas.make.noWords')); runsChanged(); return Promise.resolve(false); }
    /* the node's own model, the way it can run now (a model it names that cannot run says why: not swapped for another);
       else what its kind is made with now */
    const pick = node.via ? pickFor(providers, node.make, node.via, node.model)
      : choice ? { via: choice.via, ...(choice.model ? { model: choice.model } : {}) } : {};
    const say = { nothing: t('plugin.canvas.canvas.make.nothing'), balance: t('plugin.canvas.canvas.make.noBalance') };
    const account = providers?.providers.find(provider=>provider.id==='bobbyfilm');
    let resumed = false;
    const recovery = choice?.via === 'bobbyfilm' ? {scope:JSON.stringify([account?.account ?? '',account?.last4 ?? '']),onResumed:()=>{resumed=true;}} : undefined;
    /* two or four at once: one after another, each a version of its own (a clip asked again is made anew) */
    const count = node.opts?.count ?? 1;
    /* how long it took, kept to measure the progress of the next run with this model */
    const timed = async (run: ReturnType<typeof makeRequest>) => {
      const started = Date.now();
      const ok = madeOf(await startRun(projectId, folder, id, run, pick, inputsKey(node, inputs), say, boardId, recovery, permit));
      if (ok && choice && !resumed) keepModelTime(choice.via, choice.model, (Date.now() - started) / 1000);
      return ok;
    };
    if (count < 2) return timed(request);
    return (async () => {
      let made = false;
      for (let i = 0; i < count; i++) {
        if (!canSubmit()) break;
        const again = i ? makeRequest(asked, inputs, makeName(asked), spec) : request;
        if (node.make === 'video') again.args.force = 'true';
        const ok = await timed(again);
        made ||= ok;
        if (!ok || resumed) break;
      }
      return made;
    })();
  };
  /** making as the board is now (a step that waits — for a file to be listed — makes with what it then knows) */
  const makeLatest = React.useRef(makeNow);
  makeLatest.current = makeNow;
  /**
   * Everything a group makes, in the order its wires say: what feeds another is made first, and what waits for it is
   * made after it, with it. What is made already and has not changed since is left (and so is what only it feeds); what
   * failed stops what it feeds.
   */
  const makeAll = async (groupId: string) => {
    if (!stillHere()) return;
    const start = docNow();
    const members = start.nodes.filter((n) => n.parent === groupId && n.make).map((n) => n.id);
    const inGroup = new Set(members);
    const feeds = new Map(members.map((id) => [id, start.edges.filter((e) => e.to === id && inGroup.has(e.from)).map((e) => e.from)]));
    const need = new Set(members.filter((id) => {
      const n = start.nodes.find((m) => m.id === id)!;
      const inputs = inputsOf(start, id, mediaOf);
      return !n.path || isStale(n, inputs, askedNow(n as MakingNode, inputs));
    }));
    for (let grew = true; grew;) {
      grew = false;
      for (const id of members) if (!need.has(id) && feeds.get(id)!.some((f) => need.has(f))) { need.add(id); grew = true; }
    }
    if (!need.size) { onNotice(t('plugin.canvas.canvas.upToDate')); return; }
    const done = new Set(members.filter((id) => !need.has(id)));
    const failed = new Set<string>();
    let expected = start;
    let stopped = false;
    visit.groups++;
    try {
      while (stillHere()) {
        const next = [...need].filter((id) => !done.has(id) && !failed.has(id) && feeds.get(id)!.every((f) => done.has(f)));
        if (!next.length) break;
        const writing = new Set(next);
        const plan = generationPlan(expected, inGroup, writing);
        const valid = () => {
          if (stopped || !stillHere()) return false;
          if (!conflictRef.current && generationPlan(docNow(), inGroup, writing) === plan) return true;
          stopped = true;
          onNotice(t('plugin.canvas.canvas.make.planChanged'));
          return false;
        };
        if (!valid()) return;
        const outputs = new Map<string, string>();
        await Promise.all(next.map(async (id) => {
          const made = await makeNow(id, valid, path => outputs.set(id, path));
          (made ? done : failed).add(id);
        }));
        if (!stillHere()) return;
        /* what was made is on the board before what it feeds is asked */
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        if (!valid()) return;
        expected = docNow();
        for (const id of next) {
          if (!done.has(id)) continue;
          const card = expected.nodes.find(n => n.id === id);
          // An earlier version can have exactly the same prompt and settings. Only the result
          // delivered by this wave is eligible as the next step's automatic input.
          if (!card?.path || card.path !== outputs.get(id) || card.made !== inputsKey(card, inputsOf(expected, id, mediaOf))) {
            onNotice(t('plugin.canvas.canvas.make.planChanged'));
            return;
          }
        }
      }
    } finally { visit.groups--; }
  };

  /* ── templates: the person's own, and BobbyFilm's ── */
  const [ownTemplates, setOwnTemplates] = React.useState<CanvasTemplate[]>([]);
  const loadTemplates = () => { void canvasApi.canvasTemplates().then(setOwnTemplates, () => {}); };
  React.useEffect(loadTemplates, []);
  const builtIns = React.useMemo(() => builtInTemplates((key) => t(`plugin.canvas.canvas.templates.${key}`)), [t]);
  const templates = React.useMemo(() => [...ownTemplates, ...builtIns], [ownTemplates, builtIns]);
  /** a template laid down with its corner at `at`: every node new */
  const layTemplate = async (template: CanvasTemplate, at: { x: number; y: number }) => {
    try {
      const doc = template.builtIn ? builtIns.find((b) => b.id === template.id)!.doc : readCanvasDoc(await canvasApi.useCanvasTemplate(projectId, template.id));
      const laid = copyOf(doc, new Set(doc.nodes.filter((n) => !n.parent).map((n) => n.id)), at);
      /* nothing picked: the first words left to write are open to write in */
      if (!add(laid, false)) return;
      const first = laid.nodes.filter((n) => n.group == null && !n.make && !n.cut && n.path == null && !n.text?.trim()).sort((a, b) => a.y - b.y || a.x - b.x)[0];
      if (first) setEditing(first.id);
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** a group kept as a template, by its name, with what is in it and the wires between them */
  /* a text node written by the person's agent: the words wired in (and its own, to rework) go with what they ask */
  /** the text nodes being written by the agent now (since when), and how each is stopped */
  const [writing, setWriting] = React.useState<ReadonlyMap<string, number>>(new Map());
  const writers = React.useRef(new Map<string, AbortController>());
  const write = async (id: string, ask: string, attachments: string[]): Promise<string | null> => {
    if (!stillHere()) return null;
    const inputs = edges.filter((e) => e.target === id).map((e) => nodes.find((n) => n.id === e.source))
      .flatMap((n) => (n?.type === 'note' && n.data.text.trim() ? [n.data.text] : []));
    const own = nodes.find((n) => n.id === id);
    const before = own?.type === 'note' ? own.data.text : '';
    const mine = before.trim();
    const stop = new AbortController();
    writers.current.set(id, stop);
    setWriting((ids) => new Map(ids).set(id, Date.now()));
    /* the words onto the card as the agent writes them, in place of what it said before; one undo takes them all back */
    const put = (data: Partial<NoteData>) => {
      if (!here()) return;
      setNodes((all) => all.map((n) => (n.id === id && n.type === 'note' ? { ...n, data: { ...n.data, ...data } } : n)));
    };
    let said = '';
    try {
      const model = writingModel.selection();
      if (model === null) return t('plugin.canvas.canvas.write.noAgent');
      willChange();
      const { text } = await agentWriteStream(projectId, ask, mine ? [...inputs, `(the node's words now, to rework) ${mine}`] : inputs, model, attachments, (delta) => {
        said += delta;
        put({ text: said.replace(/^\s+/, '') });
      }, stop.signal);
      /* written: what it said before kept as an earlier version */
      const kept = own?.type === 'note' ? own.data.versions ?? [] : [];
      put({ text: text || before, ...(text && mine ? { versions: [...kept.filter((v) => v !== before), before].slice(-20) } : {}) });
      return null;
    } catch (error) {
      /* stopped, or not written after all: its words as they were */
      if (said) put({ text: before });
      if (stop.signal.aborted) return null;
      if (error instanceof ApiError && error.body.code === 'no-agent') return t('plugin.canvas.canvas.write.noAgent');
      return error instanceof Error ? error.message : String(error);
    } finally {
      writers.current.delete(id);
      setWriting((ids) => { const next = new Map(ids); next.delete(id); return next; });
    }
  };
  /** Flash a visible reference in place. Explicitly locating a step in the side panel reveals its controls. */
  const locate = (id: string) => {
    if (flow.getNode(id) && (!visibleNodes([id]) || rootRef.current?.querySelector('[data-canvas-panel]'))) frameNodes([id]);
    setBorn((ids) => new Map(ids).set(id, 'cv-flash'));
    window.setTimeout(() => setBorn((ids) => { if (ids.get(id) !== 'cv-flash') return ids; const next = new Map(ids); next.delete(id); return next; }), 1400);
  };

  /* ── the libraries: a style or an effect onto the board, a character's pictures, a new character made ── */
  /** where something `w` × `h` goes clear of what is on the board: right of it all, level with its top (empty: the middle) */
  const clearSpot = (w: number, h: number) => {
    const byId = new Map(now.current.nodes.map((n) => [n.id, n]));
    const top = now.current.nodes.filter((n) => !n.parentId);
    if (!top.length) { const at = middle(); return { x: at.x - w / 2, y: at.y - h / 2 }; }
    const box = top.reduce((b, n) => { const at = boxOf(n, byId); return { x1: Math.max(b.x1, at.x + at.w), y0: Math.min(b.y0, at.y) }; }, { x1: -Infinity, y0: Infinity });
    return { x: box.x1 + 160, y: box.y0 };
  };
  /** where something `w` × `h` goes in view: its middle at `at` when that is clear of what is on the board, else the clear spot nearest it */
  const clearNear = (at: { x: number; y: number }, w: number, h: number) => {
    const byId = new Map(now.current.nodes.map((n) => [n.id, n]));
    const boxes = now.current.nodes.filter((n) => !n.parentId).map((n) => boxOf(n, byId));
    const clear = ({ x, y }: { x: number; y: number }) => boxes.every((b) => x + w + 48 <= b.x || x >= b.x + b.w + 48 || y + h + 64 <= b.y || y >= b.y + b.h + 64);
    const spots: Array<{ x: number; y: number }> = [];
    for (let i = -6; i <= 6; i++) for (let j = -4; j <= 4; j++) spots.push({ x: at.x - w / 2 + (i * (w + 48)) / 2, y: at.y - h / 2 + (j * (h + 64)) / 2 });
    /* along the row first: a step up or down counts twice */
    const far = (s: { x: number; y: number }) => Math.hypot(s.x + w / 2 - at.x, 2 * (s.y + h / 2 - at.y));
    return spots.sort((a, b) => far(a) - far(b)).find(clear) ?? clearSpot(w, h);
  };
  /** a text node of the style's or effect's words, wired into the node it was picked for (or in the middle) */
  const placeMaterial = (kind: 'styles' | 'effects', item: { id: string; words: string }) => {
    /* for a node that makes: kept on it (shown on its tool, said when it is made), not a note beside it */
    const into = modalFor ? now.current.nodes.find((n) => n.id === modalFor) : undefined;
    if (into?.type === 'make') {
      willChange();
      setNodes((list) => list.map((n) => (n.id === into.id && n.type === 'make' ? { ...n, data: { ...n.data, opts: { ...n.data.opts, [kind === 'styles' ? 'style' : 'effect']: item.id } } } : n)));
      return;
    }
    const text = `${t(`plugin.canvas.canvas.library.tag.${kind}`)} · ${t(`plugin.canvas.canvas.${kind}.names.${item.id}`)} — ${item.words}`;
    const target = modalFor && now.current.nodes.some((n) => n.id === modalFor) ? modalFor : null;
    const at = target ? spotBeside(target, 'target', NOTE_W) : middle();
    place({ id: canvasId('n'), type: 'note', position: target ? at : { x: at.x - NOTE_W / 2, y: at.y - NOTE_H / 2 }, width: NOTE_W, height: NOTE_H, data: { text } },
      target ? { node: target, side: 'target' } : undefined);
  };
  /**
   * A subject's pictures, copied into the project: into the node it was picked for (its main picture, named as the
   * subject is, so @its name in the node's words is that picture), or a group of them.
   */
  const useCharacter = async (character: CanvasCharacter, into: string | null = modalFor) => {
    try {
      const target = into && now.current.nodes.some((n) => n.id === into) ? into : null;
      /* already wired into it: nothing more */
      if (target && now.current.edges.some((e) => e.target === target && (now.current.nodes.find((n) => n.id === e.source)?.data as { title?: string } | undefined)?.title === character.name)) return;
      const used = await canvasApi.useCanvasCharacter(projectId, character.id);
      if (boardRef.current !== boardId || base.current?.board !== boardId) return;
      if (target) {
        const main = used.pictures.find((p) => p.role === 'face') ?? used.pictures.find((p) => p.role === 'body') ?? used.pictures[0];
        const shape: Record<string, string> = { face: '1:1', body: '9:16', expressions: '1:1', turnaround: '16:9' };
        const size = main ? { w: cardWidth(shape[main.role] ?? '1:1'), h: CARD_H } : null;
        if (main && size) addFile(main.path, { at: spotBeside(target, 'target', size.w), from: { node: target, side: 'target' }, corner: true }, size, used.name);
        return;
      }
      /* in a row, each its own shape (a portrait square, the full body tall, the turnaround wide) */
      const group = canvasId('n');
      const shape: Record<string, string> = { face: '1:1', body: '9:16', expressions: '1:1', turnaround: '16:9' };
      const widths = used.pictures.map((p) => cardWidth(shape[p.role] ?? '1:1'));
      const w = widths.reduce((sum, x) => sum + x, 0) + 40 * (widths.length - 1) + 2 * GROUP_PAD;
      const h = CARD_H + 2 * GROUP_PAD + GROUP_HEAD / 2;
      const at = clearSpot(w, h);
      let x = GROUP_PAD;
      add({
        nodes: [
          { id: group, x: at.x, y: at.y, w, h, group: used.name, color: 'gray' },
          ...used.pictures.map((p, i) => {
            const node = { id: canvasId('n'), parent: group, path: p.path, x, y: GROUP_PAD + GROUP_HEAD / 2, w: widths[i]!, h: CARD_H };
            x += widths[i]! + 40;
            return node;
          }),
        ],
        edges: [],
      });
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /**
   * A new character from a few words: a group named after them, the words wired into its portrait, and the portrait
   * into its full body, expressions and turnaround — all made at once, in that order. Once made, the group is kept as
   * a character from its bar.
   */
  const generateCharacter = (name: string, about: string, kind: SubjectKind = 'person') => {
    const group = canvasId('n');
    const note = canvasId('n');
    const parts = SUBJECT_PARTS[kind].map((part) => ({ ...part, id: canvasId('n'), size: makeSize('image', presetOf(part.preset)?.ratio) }));
    const gap = 60;
    const face = parts[0]!;
    const rest = parts.slice(1);
    const colW = Math.max(...rest.map((p) => p.size.w));
    const w = NOTE_W + face.size.w + colW + 2 * gap + 2 * GROUP_PAD;
    const restH = rest.reduce((sum, p) => sum + p.size.h, 0) + gap * (rest.length - 1);
    const h = Math.max(restH, face.size.h, NOTE_H) + 2 * GROUP_PAD + GROUP_HEAD / 2;
    const top = GROUP_PAD + GROUP_HEAD / 2;
    let y = top;
    const at = clearSpot(w, h);
    add({
      nodes: [
        { id: group, x: at.x, y: at.y, w, h, group: name, color: 'gray' },
        { id: note, parent: group, x: GROUP_PAD, y: top, w: NOTE_W, h: NOTE_H, text: about },
        { id: face.id, parent: group, x: GROUP_PAD + NOTE_W + gap, y: top, w: face.size.w, h: face.size.h, make: 'image', prompt: '', preset: face.preset, opts: { ratio: presetOf(face.preset)?.ratio, quality: 'high' } },
        ...rest.map((p) => {
          const node = { id: p.id, parent: group, x: GROUP_PAD + NOTE_W + face.size.w + 2 * gap, y, w: p.size.w, h: p.size.h, make: 'image' as const, prompt: '', preset: p.preset, opts: { ratio: presetOf(p.preset)?.ratio, quality: 'high' } };
          y += p.size.h + gap;
          return node;
        }),
      ],
      edges: [
        { id: canvasId('e'), from: note, to: face.id, order: 0 },
        ...rest.flatMap((p) => [{ id: canvasId('e'), from: note, to: p.id, order: 0 }, { id: canvasId('e'), from: face.id, to: p.id, order: 1 }]),
      ],
    });
    requestAnimationFrame(() => requestAnimationFrame(() => { void makeAll(group); }));
  };
  /* the connected models that redraw part of a picture; the one picked first: the picture's own node's model, else the
     last picture model used, when it redraws so */
  const redrawModels = choicesFor(providers, 'image').filter((c) => c.spec?.refs !== 0);
  const keyOfChoice = (c: { via: string; model?: string }) => `${c.via}/${c.model ?? ''}`;
  const redrawFirst = (id: string) => {
    const own = now.current.nodes.find((n) => n.id === id);
    const mine = own?.type === 'make' && own.data.via ? { via: own.data.via, model: own.data.model } : null;
    const last = lastModel('image');
    return [mine, last].map((c) => (c ? keyOfChoice(c) : null)).find((k) => k && redrawModels.some((c) => keyOfChoice(c) === k)) ?? undefined;
  };
  /**
   * A picture changed in part: what was drawn kept in the project (a mask or a markup), and a new picture made from it
   * beside it, by a model that redraws so, at once.
   */
  const redrawMake = async ({ way, drawn, prompt, model, refs }: RedrawJob) => {
    const source = redraw;
    if (!source) return;
    const fits = (c: Choice) => (way === 'edit' ? c.spec?.refs !== 0 : Boolean(c.spec?.[way]));
    const choice = redrawModels.find((c) => keyOfChoice(c) === model && fits(c)) ?? redrawModels.find(fits);
    if (!choice) { onError(t('plugin.canvas.canvas.redraw.noModel')); return; }
    try {
      /* what was marked, kept in the project: the mask or the marks the model reads */
      const kept = drawn ? await keepWork(drawn, `${way}-${Date.now().toString(36)}.png`) : undefined;
      if (!stillHere() || (drawn && !kept)) return;
      const picture = byPath.get(source.path);
      const ratio = picture?.w && picture.h ? ratioOf(`${picture.w}:${picture.h}`, choice.spec) : undefined;
      const size = makeSize('image', ratio);
      const id = canvasId('n');
      const at = spotBeside(source.id, 'source', size.w);
      /* the pictures to take from: under it, wired in after the picture it changes */
      const REF = 220;
      const held = refs.map((path, i) => ({ id: canvasId('n'), x: at.x + i * (REF + 20), y: at.y + size.h + 72, w: REF, h: REF, path }));
      add({
        nodes: [
          { id, x: at.x, y: at.y, w: size.w, h: size.h, make: 'image', title: nameFrom(source.id, t('plugin.canvas.canvas.names.redraw')), prompt, via: choice.via, ...(choice.model ? { model: choice.model } : {}),
            opts: { ...(ratio ? { ratio } : {}), ...(kept && way !== 'edit' ? { [way]: kept } : {}) } },
          ...held,
        ],
        edges: [{ id: canvasId('e'), from: source.id, to: id, order: 0 }, ...held.map((r, i) => ({ id: canvasId('e'), from: r.id, to: id, order: i + 1 }))],
      }, false);
      keepLastModel('image', { via: choice.via, ...(choice.model ? { model: choice.model } : {}) });
      setRedraw(null);
      requestAnimationFrame(() => requestAnimationFrame(() => { void makeNow(id); }));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** the picture's subject cut out, for smart edit to select: by what cuts out here, once there is something that does */
  const subjectOf = (path: string) => new Promise<string>((resolve, reject) => {
    const picture = byPath.get(path);
    if (!folder || !picture) { reject(new Error(t('plugin.canvas.canvas.missing'))); return; }
    const go = () => {
      if (!stillHere()) { reject(new Error(t('plugin.canvas.canvas.make.switched'))); return; }
      void makeMedia(folder, 'cutout', { src: path, out: `${picture.name.replace(/\.[^.]+$/, '')}-subject` }, {}).then((text) => {
        const receipt = receiptOf<{ src?: string; images?: Array<{ src?: string }> }>(text);
        const made = receipt.src ?? receipt.images?.[0]?.src;
        if (!made) throw new Error(t('plugin.canvas.canvas.make.nothing'));
        resolve(sources.file({ ...picture, path: made }));
        /* only to select by: gone once the editor has read it */
        window.setTimeout(() => dropWork(made), 20_000);
      }).catch(reject);
    };
    if (providers?.use.cutout) go();
    else setCutoutThen({ run: go, cancel: () => reject(new Error(t('plugin.canvas.canvas.redraw.subjectNone'))) });
  });

  /**
   * Pictures made from one, each its own preset and shape, in a row in a group beside it, every one wired from it and
   * all made at once.
   */
  const makeGroupFrom = (sourceId: string, label: string, items: Array<{ preset: string; ratio: string; prompt?: string }>) => {
    const gap = 40;
    const sizes = items.map((item) => makeSize('image', item.ratio));
    const w = sizes.reduce((sum, z) => sum + z.w, 0) + gap * (items.length - 1) + 2 * GROUP_PAD;
    const h = Math.max(...sizes.map((z) => z.h)) + 2 * GROUP_PAD + GROUP_HEAD / 2;
    const at = spotBeside(sourceId, 'source', w);
    const group = canvasId('n');
    let x = GROUP_PAD;
    const made = items.map((item, i) => {
      const node = { id: canvasId('n'), parent: group, x, y: GROUP_PAD + GROUP_HEAD / 2, w: sizes[i]!.w, h: sizes[i]!.h, make: 'image' as const, prompt: item.prompt ?? '', preset: item.preset, opts: { ratio: item.ratio } };
      x += sizes[i]!.w + gap;
      return node;
    });
    add({
      nodes: [{ id: group, x: at.x, y: at.y, w, h, group: label, color: 'gray' }, ...made],
      edges: made.map((n) => ({ id: canvasId('e'), from: sourceId, to: n.id, order: 0 })),
    });
    requestAnimationFrame(() => requestAnimationFrame(() => { void makeAll(group); }));
  };
  /** a picture widened: one node beside it, wired from it, made at once from it and the mask (its canvas in its name) */
  const outpaint = async (sourceId: string, expanded: Expanded, model?: string) => {
    const masking = choicesFor(providers, 'image').filter((c) => c.spec?.mask);
    const choice = masking.find((c) => keyOfChoice(c) === model) ?? masking[0];
    if (!choice) { onError(t('plugin.canvas.canvas.redraw.noModel')); return; }
    try {
      const mask = await keepWork(expanded.mask, expandName(Date.now().toString(36), expanded.place, expanded.crop));
      if (!stillHere()) return;
      if (!mask) return;
      const ratio = ratioOf(expanded.ratio, choice.spec);
      const size = makeSize('image', `${expanded.crop.width}:${expanded.crop.height}`);
      const id = canvasId('n');
      place({ id, type: 'make', position: spotBeside(sourceId, 'source', size.w), width: size.w, height: size.h,
        data: { make: 'image', preset: 'expand', title: nameFrom(sourceId, t('plugin.canvas.canvas.expand.title')), prompt: expanded.words, via: choice.via, ...(choice.model ? { model: choice.model } : {}), opts: { ratio, mask } } },
      { node: sourceId, side: 'source' });
      setPictureTool(null);
      requestAnimationFrame(() => requestAnimationFrame(() => { void makeNow(id); }));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** a file of the project to draw, known to the board or only just brought in */
  const srcOf = (path: string) => sources.file(byPath.get(path) ?? ({ path, name: path.split('/').pop() ?? path, kind: 'image' } as WorkspaceResource));
  /**
   * What was made at the model's shape, cut to the canvas the person set and made its size in pixels: it takes the
   * place of the uncut one as the node's newest version.
   */
  const cropMade = async (id: string, crop: Expanded['crop']) => {
    /* the version just made reaches the board a render later */
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    if (!here()) return;
    const node = now.current.nodes.find((n) => n.id === id);
    const path = node?.type === 'make' ? node.data.path : undefined;
    if (!path) return;
    const img = await new Promise<HTMLImageElement>((done, fail) => {
      const i = new Image(); i.crossOrigin = 'anonymous';
      i.onload = () => done(i); i.onerror = () => fail(new Error('the picture did not load')); i.src = srcOf(path);
    });
    const out = document.createElement('canvas');
    out.width = crop.width; out.height = crop.height;
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, crop.x * img.naturalWidth, crop.y * img.naturalHeight, crop.w * img.naturalWidth, crop.h * img.naturalHeight, 0, 0, crop.width, crop.height);
    const blob = await new Promise<Blob | null>((done) => out.toBlob(done, 'image/png'));
    if (!blob || !here()) return;
    const [cut] = await onImportFiles([new File([blob], `${path.split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'expanded'}-${crop.width}x${crop.height}.png`, { type: 'image/png' })]);
    if (!cut || !here() || !now.current.nodes.some(n => n.id === id && n.type === 'make' && n.data.path === path)) return;
    setNodes((list) => list.map((n) => (n.id === id && n.type === 'make'
      ? { ...n, data: { ...n.data, versions: [...(n.data.versions ?? []).filter((v) => v !== path), cut], path: cut } } : n)));
    /* the uncut one was only on the way */
    dropWork(path);
    return cut;
  };
  /** an edited copy of a picture (cropped, colored) brought in beside it, wired from it */
  const bringEdited = async (sourceId: string, file: File, tool: string) => {
    try {
      const [path] = await onImportFiles([file]);
      if (path) addFile(path, { at: spotBeside(sourceId, 'source', FILE_W), from: { node: sourceId, side: 'source' }, corner: true }, undefined, nameFrom(sourceId, tool));
      setPictureTool(null);
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** a frame of a clip at a time, small, as the timeline shows them (editor/server/derived.mjs) */
  const frameOf = (path: string) => (ms: number) => `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}&what=frame&ms=${ms}&w=160`;
  /** a clip worked on this computer, what it made beside it, wired from it, named for the tool */
  const runClip = async (sourceId: string, body: ClipToolAsk, tool: string) => {
    onNotice(t('plugin.canvas.canvas.clipTools.working'));
    try {
      const { paths } = await project(projectId).clipTool(body);
      for (const path of paths) addFile(path, { at: spotBeside(sourceId, 'source', FILE_W), from: { node: sourceId, side: 'source' }, corner: true }, undefined, nameFrom(sourceId, tool));
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      onError(message.includes('no-audio') ? t('plugin.canvas.canvas.clipTools.noAudio') : message);
      return false;
    }
  };
  /**
   * A clip made from a clip by a model, made at once: beside it, wired from it and from what the tool was given (a
   * picture or a recording already on the board wired from where it is, else put beside the new clip), named for the tool.
   */
  const makeFromClip = async (sourceId: string, path: string, tool: ClipTool, made: ClipMade) => {
    const clip = byPath.get(path);
    const ratio = frameRatio(clip?.w, clip?.h, made.choice.spec) ?? '16:9';
    const size = makeSize('video', ratio);
    /* a clip longer than a model takes: the part picked, cut here first (a clip of the project, as Trim makes) */
    let input = path;
    if (made.part) {
      try { input = (await project(projectId).clipTool({ op: 'trim', path, from: made.part[0], to: made.part[1] })).paths[0]!; }
      catch (e) { onError(e instanceof Error ? e.message : String(e)); return; }
      /* known as a clip before it is sent as one */
      await listed(input);
    }
    if (!stillHere()) return;
    /* what goes in besides: in a column between the clip and what is made from it, each wired in its order */
    const ins = [...(made.part ? [input] : []), ...made.extras];
    const COLUMN = ins.length ? FILE_W + 80 : 0;
    const at = spotBeside(sourceId, 'source', size.w + COLUMN);
    const id = canvasId('n');
    const onBoard = (p: string) => now.current.nodes.find((n) => (n.type === 'file' || n.type === 'make') && n.data.path === p && !n.parentId);
    const brought: CanvasDoc['nodes'] = [];
    const wired = ins.map((p, i) => {
      const there = p !== input && onBoard(p);
      if (there) return there.id;
      const node = canvasId('n');
      brought.push({ id: node, path: p, x: at.x, y: at.y + i * (CARD_H + 24), w: FILE_W, h: CARD_H,
        ...(p === input && made.part ? { title: nameFrom(sourceId, `${t('plugin.canvas.canvas.clipTools.part')} ${made.part.map((v) => v.toFixed(1)).join('–')}s`) } : {}) });
      return node;
    });
    /* as long as what it is made from (a clip carried on: as long as asked), within what the model makes */
    const used = made.part ? made.part[1] - made.part[0] : (clip?.durationMs ?? 5000) / 1000;
    const sec = made.sec ?? lengthOf('video', Math.round(used), made.choice.spec, 'omni') ?? undefined;
    add({
      nodes: [{ id, x: at.x + COLUMN, y: at.y, w: size.w, h: size.h, make: 'video', prompt: made.words, preset: tool.preset, via: made.choice.via,
        ...(made.choice.model ? { model: made.choice.model } : {}), title: nameFrom(sourceId, t(`plugin.canvas.canvas.clipTools.${tool.key}`)),
        opts: { ...(made.choice.spec?.needs ? {} : { mode: 'omni' as const }), ratio, ...(sec ? { sec } : {}), ...(made.style ? { style: made.style } : {}) } }, ...brought],
      edges: [
        ...(made.part ? [] : [{ id: canvasId('e'), from: sourceId, to: id, order: 0 }]),
        ...wired.map((node, i) => ({ id: canvasId('e'), from: node, to: id, order: i + (made.part ? 0 : 1) })),
      ],
    }, false);
    keepLastModel('video', made.choice);
    setClipAI(null);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    if (!stillHere()) return;
    const ok = await makeLatest.current(id);
    /* carried on: the clip and its continuation joined, shown as the card's newest version (the continuation alone before it) */
    if (!ok || tool.key !== 'extend') return;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    if (!here()) return;
    const node = now.current.nodes.find((n) => n.id === id);
    const continued = node?.type === 'make' ? node.data.path : undefined;
    if (!continued) return;
    try {
      const whole = (await project(projectId).clipTool({ op: 'join', path, then: continued })).paths[0]!;
      await listed(whole);
      if (!here() || !now.current.nodes.some(n => n.id === id && n.type === 'make' && n.data.path === continued)) return;
      setNodes((list) => list.map((n) => (n.id === id && n.type === 'make'
        ? { ...n, data: { ...n.data, versions: [...(n.data.versions ?? [continued]).filter((v) => v !== whole), whole], path: whole } } : n)));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** a clip's shots, a still where each begins, laid out in a group beside it as wide as the clip */
  const layShots = async (sourceId: string, path: string) => {
    onNotice(t('plugin.canvas.canvas.clipTools.working'));
    try {
      const { paths } = await project(projectId).clipTool({ op: 'shots', path });
      const clip = byPath.get(path);
      const H = 180, GAP = 20;
      const W = Math.round((H * (clip?.w ?? 16)) / (clip?.h ?? 9));
      const cols = Math.min(4, paths.length);
      const rows = Math.ceil(paths.length / cols);
      const w = cols * W + GAP * (cols - 1) + 2 * GROUP_PAD;
      const h = rows * H + GAP * (rows - 1) + 2 * GROUP_PAD + GROUP_HEAD / 2;
      const at = spotBeside(sourceId, 'source', w);
      const group = canvasId('n');
      add({
        nodes: [
          { id: group, x: at.x, y: at.y, w, h, group: nameFrom(sourceId, t('plugin.canvas.canvas.clipTools.shots')), color: 'gray' },
          ...paths.map((p, i) => ({ id: canvasId('n'), parent: group, path: p, x: GROUP_PAD + (i % cols) * (W + GAP), y: GROUP_PAD + GROUP_HEAD / 2 + Math.floor(i / cols) * (H + GAP), w: W, h: H })),
        ],
        edges: [],
      });
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /** the agent reading a clip by its shots into words beside it: its shot list, or a prompt to make it again */
  const clipAssist = async (sourceId: string, path: string, kind: 'shots' | 'prompt') => {
    const tongue = ({ 'zh-CN': 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' } as Record<string, string>)[language] ?? 'English';
    const at = spotBeside(sourceId, 'source', NOTE_W);
    const note = canvasId('n');
    add({ nodes: [{ id: note, x: at.x, y: at.y, w: NOTE_W, h: CARD_H, text: '', title: t(`plugin.canvas.canvas.clipTools.${kind === 'shots' ? 'shotList' : 'prompt'}`) }], edges: [] }, false);
    /* nothing written: the empty note goes, the reason is said */
    const dropNote = () => setNodes((list) => list.filter((n) => n.id !== note));
    try {
      /* as many shots as the writer takes attached */
      const { paths, times = [] } = await project(projectId).clipTool({ op: 'shots', path, most: WRITING_ATTACHMENT_LIMIT, work: true });
      const when = times.map((s) => `${s}s`).join(', ');
      const ask = kind === 'shots'
        ? `The attached pictures are the shots of one video clip, in order, each where a shot begins (at ${when}). Write the clip's shot list: one numbered line per shot with its start time, shot size, camera angle, lens, camera movement, light and what happens; then one line on the cutting rhythm. No preamble. Write it in ${tongue}.`
        : `The attached pictures are frames of one video clip, in order (at ${when}). Write one detailed prompt a video model could use to make this clip again: the subject and the action as it unfolds, the setting, the camera and how it moves, the light, the colors, the style and the mood. One paragraph, no preamble. Write it in ${tongue}.`;
      const error = await write(note, ask, paths);
      if (error) { dropNote(); onError(error); }
    } catch (e) { dropNote(); onError(e instanceof Error ? e.message : String(e)); }
  };
  /**
   * A picture parted into layers: its subject cut out (on this computer), and the background without it — the subject's
   * shape, a little larger, as a mask a model fills in — in a group beside it.
   */
  const splitLayers = async (sourceId: string, path: string) => {
    if (!folder || !stillHere()) return;
    const source = byPath.get(path);
    if (!source) return;
    if (!providers?.use.cutout) { setCutoutThen({ run: () => { void splitLayers(sourceId, path); } }); return; }
    const base = source.name.replace(/\.[^.]+$/, '');
    onNotice(t('plugin.canvas.canvas.marketing.parting'));
    try {
      const receipt = receiptOf<{ src?: string; images?: Array<{ src?: string }> }>(await makeMedia(folder, 'cutout', { src: path, out: `${base}-subject` }, {}));
      const subject = receipt.src ?? receipt.images?.[0]?.src;
      if (!subject) return;
      const cut = await new Promise<HTMLImageElement>((done, fail) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => done(img);
        img.onerror = () => fail(new Error('the cut-out did not load'));
        img.src = sources.file({ ...source, path: subject });
      });
      const W = cut.naturalWidth; const H = cut.naturalHeight;
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      /* the subject's shape, grown a little all round, cleared: what the model redraws */
      ctx.globalCompositeOperation = 'destination-out';
      const grow = Math.max(4, Math.round(Math.min(W, H) * 0.012));
      for (let a = 0; a < 16; a++) ctx.drawImage(cut, Math.cos((a / 16) * Math.PI * 2) * grow, Math.sin((a / 16) * Math.PI * 2) * grow);
      ctx.drawImage(cut, 0, 0);
      const mask = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no mask was made'))), 'image/png'));
      const maskPath = await keepWork(mask, `${base}-layer-mask.png`);
      if (!stillHere()) return;
      const choice = choicesFor(providers, 'image').find((c) => c.spec?.mask);
      const ratio = frameRatio(source.w, source.h, choice?.spec) ?? '1:1';
      const size = makeSize('image', ratio);
      const gap = 40;
      const w = size.w * 2 + gap + 2 * GROUP_PAD;
      const h = size.h + 2 * GROUP_PAD + GROUP_HEAD / 2;
      const at = spotBeside(sourceId, 'source', w);
      const group = canvasId('n');
      const background = canvasId('n');
      const y = GROUP_PAD + GROUP_HEAD / 2;
      add({
        nodes: [
          { id: group, x: at.x, y: at.y, w, h, group: t('plugin.canvas.canvas.marketing.layers'), color: 'gray' },
          { id: canvasId('n'), parent: group, x: GROUP_PAD, y, w: size.w, h: size.h, path: subject, title: t('plugin.canvas.canvas.marketing.subject') },
          ...(choice && maskPath ? [{ id: background, parent: group, x: GROUP_PAD + size.w + gap, y, w: size.w, h: size.h, make: 'image' as const, title: t('plugin.canvas.canvas.marketing.background'),
            prompt: 'Remove the subject in the masked area completely and fill the place in with the background behind it, continuing its texture, light and perspective, with no trace of the subject and no shadow of it.',
            via: choice.via, ...(choice.model ? { model: choice.model } : {}), opts: { ratio, mask: maskPath } }] : []),
        ],
        edges: choice && maskPath ? [{ id: canvasId('e'), from: sourceId, to: background, order: 0 }] : [],
      });
      if (!choice) onError(t('plugin.canvas.canvas.redraw.noModel'));
      else requestAnimationFrame(() => requestAnimationFrame(() => { void makeNow(background); }));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  /**
   * The agent reading a picture: a text node beside it written from the picture — the prompt that would make it again,
   * four ideas to take it further, a shot list around it, or the words in it, each as a line to change (then wired into
   * a picture node that changes them).
   */
  const assist = (sourceId: string, path: string, kind: AssistKind) => {
    const tongue = ({ 'zh-CN': 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' } as Record<string, string>)[language] ?? 'English';
    const asks: Record<AssistKind, string> = {
      prompt: `Look at the attached picture and write one detailed prompt an image model could use to make it again: the subject and what it is doing, the setting, the composition and framing, the camera and lens, the light, the colors, the style and the mood. One paragraph, no preamble. Write it in ${tongue}.`,
      ideas: `Look at the attached picture and suggest four different creative directions to take it further, each a ready-to-use prompt for an image model, numbered 1 to 4, one or two sentences each: change the moment, the angle, the light or the style while keeping its subject. No preamble. Write in ${tongue}.`,
      shots: `Look at the attached picture as a frame of a film and design a cinematic shot list of six shots that build a short scene around it. For each shot, one numbered line: shot size, camera angle, lens, camera movement, light, and what happens. No preamble. Write in ${tongue}.`,
      text: 'List every piece of text visible in the attached picture exactly as it is written, one per line, each written twice as: "text" → "text" (the second to be changed). Only those lines, no preamble.',
    };
    const at = spotBeside(sourceId, 'source', NOTE_W);
    const note = canvasId('n');
    const nodesAdded: CanvasDoc['nodes'] = [{ id: note, x: at.x, y: at.y, w: NOTE_W, h: CARD_H, text: '', title: t(`plugin.canvas.canvas.assist.${kind}`) }];
    const edgesAdded: CanvasDoc['edges'] = [];
    /* the words in it: the lines wired, with the picture, into a node that changes them */
    if (kind === 'text') {
      const change = canvasId('n');
      const source = byPath.get(path);
      const ratio = frameRatio(source?.w, source?.h) ?? '1:1';
      const size = makeSize('image', ratio);
      nodesAdded.push({ id: change, x: at.x + NOTE_W + BESIDE, y: at.y, w: size.w, h: size.h, make: 'image', prompt: '', preset: 'editText', opts: { ratio } });
      edgesAdded.push({ id: canvasId('e'), from: sourceId, to: change, order: 0 }, { id: canvasId('e'), from: note, to: change, order: 1 });
    }
    add({ nodes: nodesAdded, edges: edgesAdded }, false);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      void write(note, asks[kind], [path]).then((error) => { if (error) onError(error); });
    }));
  };
  /** a group's pictures (or one picture) kept as a character, named as the group is, its words what it is about */
  const keepCharacter = async (id: string) => {
    const nodesNow = now.current.nodes;
    const node = nodesNow.find((n) => n.id === id);
    if (!node) return;
    const inIt = node.type === 'frame' ? nodesNow.filter((n) => n.parentId === id) : [node];
    const pictures = inIt.flatMap((n) => {
      const path = n.type === 'file' ? n.data.path : n.type === 'make' && n.data.make === 'image' ? n.data.path : undefined;
      if (!path || mediaOf(path) !== 'image') return [];
      const part = n.type === 'make' ? SUBJECT_KINDS.flatMap((k) => SUBJECT_PARTS[k].map((p) => ({ ...p, kind: k }))).find((p) => p.preset === n.data.preset) : undefined;
      const role = n.type === 'make' ? part?.role ?? 'other' : node.type === 'frame' ? 'other' : 'body';
      return [{ role, path, kind: part?.kind }];
    });
    if (!pictures.length) { onError(t('plugin.canvas.canvas.characters.noPictures')); return; }
    const about = inIt.flatMap((n) => (n.type === 'note' && n.data.text.trim() ? [n.data.text.trim()] : [])).join('\n\n');
    const name = node.type === 'frame' ? node.data.label : byPath.get(pictures[0]!.path)?.name.replace(/\.[^.]+$/, '') ?? t('plugin.canvas.canvas.characters.title');
    try {
      /* its kind as its pictures were made: a product's or a place's sheet, else a character */
      const kind = pictures.find((p) => p.kind)?.kind ?? 'person';
      await canvasApi.saveCanvasCharacter(projectId, { name, kind, ...(about ? { about } : {}), pictures: pictures.map(({ role, path }) => ({ role, path })) });
      loadSubjects();
      onNotice(t('plugin.canvas.canvas.characters.kept').replace('{name}', name));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };

  const keepTemplate = async (groupId: string) => {
    const doc = docNow();
    const node = doc.nodes.find((n) => n.id === groupId);
    if (!node) return;
    try {
      const kept = await canvasApi.saveCanvasTemplate(projectId, node.group || t('plugin.canvas.canvas.group'), copyOf(doc, new Set([groupId]), { x: 0, y: 0 }));
      onNotice(t('plugin.canvas.canvas.templateKept').replace('{name}', kept.name));
      loadTemplates();
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  const removeTemplate = async (template: CanvasTemplate) => {
    setOwnTemplates((list) => list.filter((tp) => tp.id !== template.id));
    await canvasApi.removeCanvasTemplate(template.id).catch((e: unknown) => { onError(e instanceof Error ? e.message : String(e)); loadTemplates(); });
  };
  /* what is made while this board is shown comes onto it (and can be undone, as any change), onto the card that asked
     it only: same kind, same instance, same ask. The board's card decides when it is shown (it is newer than what is kept) */
  React.useLayoutEffect(() => {
    if (!ready) return undefined;
    shownBoards.set(projectId, { board: boardId,
      take: (id, made, guard) => {
        if (boardRef.current !== boardId || base.current?.board !== boardId || (guard?.accepts && !guard.accepts(docNow()))) return false;
        const node = now.current.nodes.find((n) => n.id === id);
        if (!node || node.type !== 'make') return false;
        const data = node.data as MakeData;
        if (guard?.kind && data.make !== guard.kind) return false;
        if (guard?.inst !== undefined && data.inst !== guard.inst) return false;
        if (guard?.ask) {
          const opts = data.opts as Record<string, unknown> | undefined;
          const have = { make: data.make ?? '', ...(typeof data.prompt === 'string' ? { prompt: data.prompt } : {}), ...(data.via ? { via: data.via } : {}), ...(data.model ? { model: data.model } : {}), ...(data.preset ? { preset: data.preset } : {}), ...(opts && Object.keys(opts).length ? { opts: Object.keys(opts).sort().map((k) => [k, opts[k]]) } : {}) };
          let want: Record<string, unknown>;
          try { want = JSON.parse(guard.ask) as Record<string, unknown>; } catch { return false; }
          if (!want || typeof want !== 'object' || Object.keys(want).some((k) => JSON.stringify(want[k]) !== JSON.stringify(have[k as keyof typeof have]))) return false;
        }
        willChange();
        setNodes((list) => list.map((n) => (n.id === id && n.type === 'make' ? { ...n, data: withVersion(n.data, made) } : n)));
        offerView([id], true);
        return true;
      },
      kindOf: (id) => { const n = now.current.nodes.find((one) => one.id === id); return n?.type === 'make' ? (n.data as MakeData).make : undefined; },
      instOf: (id) => { const n = now.current.nodes.find((one) => one.id === id); return n?.type === 'make' ? (n.data as MakeData).inst : undefined; },
      askOf: (id) => {
        const n = now.current.nodes.find((one) => one.id === id);
        if (!n || n.type !== 'make') return undefined;
        const data = n.data as MakeData;
        const opts = data.opts as Record<string, unknown> | undefined;
        return JSON.stringify({ make: data.make ?? '', ...(typeof data.prompt === 'string' ? { prompt: data.prompt } : {}), ...(data.via ? { via: data.via } : {}), ...(data.model ? { model: data.model } : {}), ...(data.preset ? { preset: data.preset } : {}), ...(opts && Object.keys(opts).length ? { opts: Object.keys(opts).sort().map((k) => [k, opts[k]]) } : {}) });
      },
    });
    return () => { shownBoards.delete(projectId); };
  }, [projectId, boardId, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = nodes.filter((n) => n.selected);
  const single = selected.length === 1 ? selected[0]!.id : null;
  /**
   * A node clicked (not dragged), with its panel under it, kept on the screen: the board glides as much as it takes.
   * Never on a press that starts a drag: the board stays where it is under the pointer, whatever is picked.
   */
  const keepShown = (id: string, composerOnly = false) => {
    requestAnimationFrame(() => {
      const box = rootRef.current?.getBoundingClientRect();
      const el = rootRef.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!box || !el) return;
      const node = el.getBoundingClientRect();
      const type = now.current.nodes.find((n) => n.id === id)?.type;
      /* its panel as drawn (a frame later), else as it is about to be */
      const toolbar = `.react-flow__node-toolbar[data-id="${CSS.escape(id)}"]`;
      const drawn = rootRef.current?.querySelector(`${toolbar} ${composerOnly ? '[data-canvas-composer]' : '.nodrag'}`)?.getBoundingClientRect();
      if (composerOnly && !drawn) return;
      const panel = drawn && drawn.height > 40 ? { w: drawn.width, h: drawn.height }
        : type === 'make' ? { w: Math.min(660, box.width * 0.86), h: 260 } : type === 'cut' ? { w: 420, h: 80 } : { w: 0, h: 0 };
      const mid = node.left + node.width / 2;
      const left = composerOnly && drawn ? drawn.left : Math.min(node.left, mid - panel.w / 2);
      const right = composerOnly && drawn ? drawn.right : Math.max(node.right, mid + panel.w / 2);
      const bottom = node.bottom + (panel.h ? panel.h + 14 : 0);
      const pad = 24;
      const dx = left < box.left + pad ? box.left + pad - left : right > box.right - pad ? box.right - pad - right : 0;
      /* clear of the toolbar at the foot */
      const dy = composerOnly && drawn
        ? Math.min(0, Math.max(box.bottom - 76 - drawn.bottom, box.top + pad - drawn.top))
        : bottom > box.bottom - 76 ? Math.max(box.bottom - 76 - bottom, box.top + 60 - node.top) : node.top < box.top + 50 ? box.top + 50 - node.top : 0;
      if (!dx && !dy) return;
      const view = flow.getViewport();
      void flow.setViewport({ ...view, x: view.x + dx, y: view.y + dy }, { duration: 220 });
    });
  };
  const board = React.useMemo<Board>(() => ({
    files,
    fileOf: (path) => byPath.get(path) ?? null,
    sources,
    shown,
    showComposer: (id) => keepShown(id, true),
    reportError: onError,
    uploading: (id) => activeUploads.find((upload) => upload.version === id),
    addToFilm: (file, id) => {
      const node = now.current.nodes.find(n => n.id === id);
      onAddToFilm(file, node?.type === 'file' ? node.data.range : undefined);
    },
    setData: (id, data) => {
      const node = now.current.nodes.find((n) => n.id === id);
      if (node?.type === 'make' && (data.make ?? node.data.make) === 'video' && data.opts?.ratio) lastVideoRatio.current = data.opts.ratio;
      setNodes((list) => {
        let grew = false;
        const next = list.map((n) => {
          if (n.id !== id) return n;
          /* a picture or a clip asked in another shape: its card takes that shape, as high as it was */
          const ratio = n.type === 'make' && MAKE_MEDIA[n.data.make] !== 'audio' ? data.opts?.ratio : undefined;
          const width = ratio && ratio !== (n.data as MakeData).opts?.ratio ? cardWidth(ratio, n.height ?? CARD_H) : null;
          grew = width !== null && width > (n.width ?? 0);
          return { ...n, ...(width !== null ? { width } : {}), data: { ...n.data, ...data } } as BoardNode;
        });
        /* a card grown wider moves what it now lies on out of its way */
        return grew ? unstack(next, [id]) : next;
      });
    },
    resize: (id, size) => setNodes((list) => unstack(list.map((n) => (n.id === id ? { ...n, width: size.w, height: size.h } : n)), [id])),
    spawn: (id, kind, data) => {
      /* named from where it came: the picture's name and the preset, or a clip */
      const tool = data?.title ? null : data?.preset ? t(`plugin.canvas.canvas.presets.names.${data.preset}`) : kind === 'video' ? t('plugin.canvas.canvas.names.clip') : null;
      const named = tool ? { ...data, title: nameFrom(id, tool) } : data;
      const made = addKind(kind, { at: spotBeside(id, 'source', WIDE[kind]), from: { node: id, side: 'source' }, corner: true });
      if (named) setNodes((list) => list.map((n) => (n.id === made ? { ...n, data: { ...n.data, ...named } } as BoardNode : n)));
      return made;
    },
    openTool: (id, path, which) => setPictureTool({ id, path, tool: which }),
    sizes: (id, ratios) => makeGroupFrom(id, t('plugin.canvas.canvas.presets.names.multiSize'), ratios.map((ratio) => ({ preset: 'multiSize', ratio }))),
    productSet: (id, presets) => makeGroupFrom(id, t('plugin.canvas.canvas.marketing.set'), presets.map((preset) => ({ preset, ratio: presetOf(preset)?.ratio ?? '1:1' }))),
    layers: (id, path) => { void splitLayers(id, path); },
    assist: (id, path, kind) => assist(id, path, kind),
    clipTool: (id, path, op, ratio) => {
      if (op === 'trim') { setTrimming({ id, path }); return; }
      void runClip(id, { op, path, ...(ratio ? { ratio } : {}) }, t(op === 'audio' ? 'plugin.canvas.canvas.clipTools.audio' : 'plugin.canvas.canvas.clipTools.crop'));
    },
    shots: (id, path) => { void layShots(id, path); },
    clipAssist: (id, path, kind) => { void clipAssist(id, path, kind); },
    clipAI: (id, path, tool) => setClipAI({ id, path, tool }),
    bring: (id, list) => {
      uploadFiles(list, { at: spotBeside(id, 'source', FILE_W), from: { node: id, side: 'source' }, corner: true, wireFirstOnly: true });
    },
    cutout: (id, path) => {
      /* a card beside it, wired from it, its shape, cut out at once (on the board as anything being made is) */
      const picture = byPath.get(path);
      const ratio = picture?.w && picture.h ? `${picture.w}:${picture.h}` : '1:1';
      const size = makeSize('image', ratio);
      const made = canvasId('n');
      place({ id: made, type: 'make', position: spotBeside(id, 'source', size.w), width: size.w, height: size.h,
        data: { make: 'image', prompt: '', preset: 'cutout', title: nameFrom(id, t('plugin.canvas.canvas.actions.cutout')), opts: { ratio } } }, { node: id, side: 'source' });
      requestAnimationFrame(() => requestAnimationFrame(() => { void makeNow(made); }));
    },
    split: (id, path, rows, cols) => {
      const picture = byPath.get(path);
      if (!picture) return;
      const base = picture.name.replace(/\.[^.]+$/, '');
      void splitGrid(sources.file(picture), rows, cols, base).then(async (cut) => {
        const paths = await onImportFiles(cut.files);
        /* the panels as they sat in the picture: a row of cards each as high, each as wide as its own shape */
        const H = 220;
        const GAP = 20;
        const widths = cut.cells.map((c) => Math.round((H * c.w) / c.h));
        const colW = Array.from({ length: cut.cols }, (_, c) => Math.max(...widths.filter((_, i) => i % cut.cols === c)));
        const w = colW.reduce((sum, x) => sum + x, 0) + GAP * (cut.cols - 1) + 2 * GROUP_PAD;
        const h = cut.rows * H + GAP * (cut.rows - 1) + 2 * GROUP_PAD + GROUP_HEAD / 2;
        const at = spotBeside(id, 'source', w);
        const group = canvasId('n');
        add({
          nodes: [
            { id: group, x: at.x, y: at.y, w, h, group: `${base} · ${cut.cols}×${cut.rows}`, color: 'gray' },
            ...paths.map((p, i) => {
              const c = i % cut.cols;
              const r = Math.floor(i / cut.cols);
              const x = GROUP_PAD + colW.slice(0, c).reduce((sum, v) => sum + v + GAP, 0) + (colW[c]! - widths[i]!) / 2;
              return { id: canvasId('n'), parent: group, path: p, x, y: GROUP_PAD + GROUP_HEAD / 2 + r * (H + GAP), w: widths[i]!, h: H };
            }),
          ],
          edges: [],
        });
      }).catch((e: unknown) => onError(e instanceof Error && e.message === 'no grid found' ? t('plugin.canvas.canvas.split.none') : e instanceof Error ? e.message : String(e)));
    },
    remove,
    willChange,
    editing,
    edit: (id) => { if (id) willChange(); setEditing(id); },
    select: (id, add) => setNodes((list) => list.map((n) => (n.id === id ? { ...n, selected: add ? !n.selected : true } : add ? n : { ...n, selected: false }))),
    /* a window over the board (a picture's tool, a library): the bars round the node give way to it */
    single: redraw || pictureTool || trimming || clipAI || modal || cutoutThen ? null : single,
    choices: (kind) => choicesFor(providers, kind),
    allChoices: (kind) => allChoicesFor(providers, kind),
    fallback: (kind) => defaultChoice(providers, kind),
    providers,
    setDefaultModel: (kind, pick) => { void providersHook.chooseModel(kind, keyOf(pick.via, pick.model), pick.via); },
    run: (id) => runs.get(runKey(projectId, boardId, id)),
    error: (id) => runErrors.get(runKey(projectId, boardId, id)),
    stale: making.stale,
    unused: making.unused,
    make: (id) => { void makeNow(id); },
    stop: (id) => { const r = runs.get(runKey(projectId, boardId, id)); if (r) leaveRun(projectId, boardId, id, r.task); },
    cancel: (id) => { const r = runs.get(runKey(projectId, boardId, id)); if (r) cancelRun(projectId, boardId, id, r.task); },
    inputs: (id) => inputViews(now.current.nodes, now.current.edges, id, mediaOf),
    nameOf: (id) => { const n = now.current.nodes.find((x) => x.id === id); return n ? nameOfNode(n) : ''; },
    reorderInputs: (id, order) => {
      willChange();
      setEdges((list) => list.map((e) => (e.target === id && order.includes(e.id) ? { ...e, data: { ...e.data, order: order.indexOf(e.id) } } : e)));
    },
    unwire: (edge) => { willChange(); setEdges((list) => list.filter((e) => e.id !== edge)); },
    sideMenu: (id, side, screen) => {
      setContext(null);
      setMenu({ screen, at: spotBeside(id, side, MAKE_W), corner: true, from: { node: id, side } });
    },
    upload: (id, how) => {
      const node = now.current.nodes.find((n) => n.id === id);
      if (how === 'replace') {
        /* one file of the same kind in place of what it shows: where it stands, wired as it is */
        const media = node?.type === 'make' ? MAKE_MEDIA[node.data.make] : node?.type === 'file' ? byPath.get(node.data.path)?.kind : undefined;
        if (!node || (media !== 'image' && media !== 'video' && media !== 'audio')) return;
        void pickLocalFiles(ACCEPT[media], false).then((list) => uploadFiles(list.slice(0, 1), { at: node.position, version: id }));
        return;
      }
      const kind = node?.type === 'make' ? node.data.make : null;
      const spec = node?.type === 'make' && kind === 'video' ? choiceOf(providers, kind, node.data.via, node.data.model)?.spec : undefined;
      const accept = how === 'input'
        ? (kind === 'video' ? (spec?.voice || spec?.needs === 'audio' ? ACCEPT.media : `${ACCEPT.image},${ACCEPT.video}`) : ACCEPT.image)
        : kind === 'image' ? ACCEPT.image : kind === 'video' ? ACCEPT.video : ACCEPT.audio;
      void pickLocalFiles(accept).then((list) => {
        if (how === 'version') uploadFiles(list, { at: node?.position ?? { x: 0, y: 0 }, version: id });
        else uploadFiles(list, { at: spotBeside(id, 'target', FILE_W), from: { node: id, side: 'target' }, corner: true });
      });
    },
    wireIn: (id, from) => {
      if ('path' in from) { addFile(from.path, { at: spotBeside(id, 'target', FILE_W), from: { node: id, side: 'target' }, corner: true }); return; }
      if (now.current.edges.some((e) => e.source === from.node && e.target === id)) return;
      willChange();
      setEdges((list) => [...list, { id: canvasId('e'), source: from.node, target: id, data: { order: nextOrder(docNow(), id) } }]);
    },
    sendToFilm: (id, after) => {
      if (!hasCut) { onNotice(t('plugin.canvas.canvas.cut.disabled')); return; }
      const { sequence, ranges } = resolveCut(docNow(), id, files);
      if (!sequence) { onNotice(t('plugin.canvas.canvas.cut.incomplete')); return; }
      onSendToFilm(sequence, ranges, after);
    },
    view: (path) => setViewing(path),
    ...(onReveal ? { reveal: onReveal } : {}),
    makesIn: (groupId) => nodes.filter((n) => n.parentId === groupId && n.type === 'make').length,
    busyIn: (groupId) => nodes.some((n) => n.parentId === groupId && runs.has(runKey(projectId, boardId, n.id))),
    makeAll: (groupId) => { void makeAll(groupId); },
    ungroup: (groupId) => ungroup(groupId),
    pick: (id) => setPicking(id),
    keepTemplate: (groupId) => { void keepTemplate(groupId); },
    keepCharacter: (id) => { void keepCharacter(id); },
    openLibrary,
    useSubject: (id, subject) => { void useCharacter(subject, id); },
    redraw: (id, path, start) => setRedraw({ id, path, ...(start ? { start } : {}) }),
    tidy: (group) => { willChange(); setNodes((list) => tidyGroup(list, group)); },
    openSettings: onOpenSettings,
    openCamera: (node) => setCameraFor(node),
    ...(chat ? { write, writing: (id: string) => writing.get(id), stopWriting: (id: string) => writers.current.get(id)?.abort(), uploadWritingFiles: onImportFiles } : {}),
    locate,
    ...(onRefer ? { refer: (id: string) => { const node = now.current.nodes.find((n) => n.id === id); const ref = node ? refOf(node) : null; if (ref) onRefer([ref]); } } : {}),
  }), [chat, writing, boardId, files, byPath, sources, onAddToFilm, hasCut, onSendToFilm, onNotice, t, setNodes, editing, single, redraw, pictureTool, trimming, clipAI, modal, cutoutThen, providers, runsSeen, making, projectId, folder, onOpenSettings, nodes, edges, onReveal, onError, onImportFiles, activeUploads, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrop = (event: React.DragEvent) => {
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const item = readResourceDragData(event.dataTransfer);
    if (item) {
      event.preventDefault(); event.stopPropagation();
      if (item.apply) { onNotice(t('plugin.canvas.layout.canvasEffectInEdit')); return; }
      /* one of another project's media: copied into this one's assets first */
      if (item.fromProject) {
        void project(projectId).fileFrom(item.fromProject, item.path).then(path => addFile(path, { at }), error => onError(error instanceof Error ? error.message : String(error)));
        return;
      }
      if (!item.saved) { addFile(item.path, { at }); return; }
      const board = boardRef.current;
      void project(projectId).takeSaved(item.saved).then(taken => {
        if (boardRef.current !== board) return;
        const paths = 'path' in taken ? [taken.path] : 'clip' in taken ? [taken.clip.src] : taken.clips.map(row => row.clip.src);
        for (const [i,path] of [...new Set(paths)].entries()) addFile(path, { at: { x: at.x + i*(FILE_W+24), y: at.y } });
      }, error => onError(error instanceof Error ? error.message : String(error)));
      return;
    }
    /* Files from this computer get their spots as soon as they are dropped. */
    if (isComputerFileDrag(event.dataTransfer) && event.dataTransfer.files.length) {
      event.preventDefault();
      event.stopPropagation();
      uploadFiles([...event.dataTransfer.files], { at });
    }
  };

  /* ── the chat: nodes as references (⌘L), and a node a reference points at shown ── */
  /* what a making node makes with, as the person set it on it (its model, else the one it falls back to): an agent
     asked to change it makes it the same way */
  const makerOf = (data: MakeData) => {
    const choice = data.via ? { via: data.via, model: data.model } : defaultChoice(providers, data.make);
    if (!choice) return {};
    const opts = Object.fromEntries(Object.entries(data.opts ?? {}).filter((entry): entry is [string, string | number | boolean] => ['string', 'number', 'boolean'].includes(typeof entry[1])));
    return { maker: { via: choice.via, ...(choice.model ? { model: choice.model } : {}), ...(Object.keys(opts).length ? { opts } : {}) } };
  };
  const refOf = (n: BoardNode): NodeRef | null => {
    /* its pill says its name, as the board's name row does ("Text 2", "Picture node 1", a file's name), kept short */
    const short = (name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);
    const number = () => String(numberOf(now.current.nodes, n.id));
    const picture = (path: string | undefined) => {
      const file = path ? byPath.get(path) : undefined;
      const src = !file ? undefined : file.kind === 'image' ? sources.still?.(file) ?? sources.file(file) : file.kind === 'video' ? sources.poster?.(file) : file.kind === 'mg' ? sources.pagePoster?.(file) : undefined;
      return src ? { image: { src } } : {};
    };
    if (n.type === 'note') return { kind: 'node', id: n.id, nodeKind: 'note', label: short(n.data.title ?? t('plugin.canvas.canvas.titles.note').replace('{n}', number())), text: n.data.text };
    if (n.type === 'frame') return { kind: 'node', id: n.id, nodeKind: 'group', label: short(n.data.label || t('plugin.canvas.canvas.group')) };
    if (n.type === 'cut') return { kind: 'node', id: n.id, nodeKind: 'cut', label: t('plugin.canvas.canvas.kinds.cut') };
    if (n.type === 'file') {
      return { kind: 'node', id: n.id, nodeKind: 'file', label: short(n.data.title ?? byPath.get(n.data.path)?.name ?? n.data.path.split('/').pop() ?? n.data.path), path: n.data.path, ...picture(n.data.path) };
    }
    return {
      kind: 'node', id: n.id, nodeKind: n.data.make, label: short(n.data.title ?? (n.data.preset ? t(`plugin.canvas.canvas.presets.names.${n.data.preset}`) : t(`plugin.canvas.canvas.titles.${n.data.make}`).replace('{n}', number()))), prompt: n.data.prompt ?? '',
      ...(n.data.path ? { path: n.data.path } : {}), ...(n.data.versions?.length ? { versions: n.data.versions.length } : {}), ...picture(n.data.path),
      ...makerOf(n.data),
    };
  };
  const refer = () => {
    if (!onRefer) return false;
    const refs = now.current.nodes.filter((n) => n.selected).flatMap((n) => refOf(n) ?? []);
    if (!refs.length) return false;
    onRefer(refs);
    return true;
  };
  /* a link shown (`.bobbyfilm/canvases/<board>.json#<node>`): its board first, then the node on it once it is in view */
  const focusSwitched = React.useRef(0);
  const focusDone = React.useRef(0);
  React.useEffect(() => {
    if (!focus || !ready || !fitted || focusDone.current === focus.n) return;
    if (focus.board && focus.board !== boardRef.current) {
      /* tried once: a board that is not there falls back to the first, and is said gone */
      if (focusSwitched.current !== focus.n) { focusSwitched.current = focus.n; void showBoard(focus.board); return; }
      focusDone.current = focus.n;
      onError(t('plugin.canvas.canvas.gone'));
      return;
    }
    focusDone.current = focus.n;
    if (!focus.id) return;
    if (!now.current.nodes.some((n) => n.id === focus.id)) { onError(t('plugin.canvas.canvas.gone')); return; }
    showNode(focus.id);
  }, [focus, ready, fitted, boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* a board copied in (an example's): laid down below what is there, and shown */
  const laid = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!insert || laid.current === insert.n) return;
    if (loadState === 'failed') {
      laid.current = insert.n;
      onError(t('plugin.canvas.canvas.boards.importBlocked'));
      return;
    }
    if (!ready || !fitted || conflict) return;
    laid.current = insert.n;
    const here = now.current.nodes.filter((n) => !n.parentId);
    const at = here.length
      ? { x: Math.min(...here.map((n) => n.position.x)), y: Math.max(...here.map((n) => n.position.y + (n.measured?.height ?? n.height ?? CARD_H))) + 160 }
      : { x: 0, y: 0 };
    const top = insert.doc.nodes.filter((n) => !n.parent);
    const x0 = top.length ? Math.min(...top.map((n) => n.x)) : 0;
    const y0 = top.length ? Math.min(...top.map((n) => n.y)) : 0;
    const copied = copyOf(insert.doc, new Set(top.map((n) => n.id)), { x: at.x - x0, y: at.y - y0 });
    if (!copied.nodes.length) { onError(t('plugin.canvas.canvas.loadFailed')); return; }
    if (!add(copied)) return;
    chooseMode(insert.workflow ? 'workflow' : 'free');
    if (!here.length && !readViewport(globalThis.localStorage, projectId, boardId)) {
      firstLayout(copied.nodes.filter(n => !n.parent).map(n => n.id));
    }
  }, [insert, loadState, fitted, conflict]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── keys: the board's own, and the page's while nothing else has them (a menu closed, a node drawn again): the
     board covers the edit, so Editor's ⌘Z, Space and the rest are not to act on a film out of sight ── */
  const onKeyDown = (event: KeyboardEvent) => {
    if (!shown || !front || !fitted || !ready || conflict) return;
    /* not under a page drawn over the editor (the Community, the library: the editor is inert then) */
    if (rootRef.current?.closest('[inert]')) return;
    const target = event.target as HTMLElement;
    if (target !== document.body && !rootRef.current?.contains(target)) return;
    /* a menu open has the keys (its Escape closes it, and only it); a dialog over the board has them all (its own undo) */
    if (menu || context) return;
    if (modal || redraw || pictureTool || trimming || clipAI || cameraFor || cutoutThen || target.closest('[role="dialog"]')) { if (target === document.body) event.stopPropagation(); return; }
    if (viewing) { if (event.key === 'Escape') { event.preventDefault(); setViewing(null); } return; }
    if (picking && event.key === 'Escape') { event.preventDefault(); setPicking(null); return; }
    if (cutAt && event.key === 'Escape') { event.preventDefault(); setCutAt(null); return; }
    if (target.isContentEditable || target.closest('input, textarea, select, [data-canvas-video-controls], [data-canvas-title]')) return;
    if (target.closest('button, [role="button"]') && [' ', 'Enter', 'Tab'].includes(event.key)) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (!mod && !event.altKey && !event.isComposing && event.code === 'Space') { done(); setHoldingSpace(true); }
    else if (mod && key === 'z') { done(); step(!event.shiftKey); }
    else if (mod && key === 'y') { done(); step(false); }
    else if (mod && key === 'c') { if (copy()) done(); }
    else if (mod && key === 'x') { if (copy()) { done(); removeSelected(); } }
    else if (mod && key === 'v') { done(); paste(); }
    else if (mod && key === 'd') { done(); duplicate(); }
    else if (mod && key === 'a') { done(); selectAll(); }
    else if (mod && key === 'g') { done(); if (event.shiftKey) ungroup(); else group(); }
    else if (mod && key === 'l') { if (refer()) done(); }
    else if (mod && (key === '=' || key === '+')) { done(); void flow.zoomIn({ duration: 150 }); }
    else if (mod && key === '-') { done(); void flow.zoomOut({ duration: 150 }); }
    else if (mod && key === 'enter' && single && now.current.nodes.find((n) => n.id === single)?.type === 'make') { done(); void makeNow(single); }
    else if ((mod && key === '0') || (!mod && event.shiftKey && event.code === 'Digit1')) { done(); frameAll(); }
    else if ((mod && key === '1') || (!mod && event.shiftKey && event.code === 'Digit0')) { done(); void flow.zoomTo(1, { duration: 150 }); }
    else if (!mod && !event.shiftKey && !event.altKey && !event.isComposing && key === 'f' && selected.length) { done(); frameNodes([...selectedIds()]); }
    else if (!mod && !event.altKey && !event.isComposing && key === 'v') { done(); setTool('select'); }
    else if (!mod && !event.altKey && !event.isComposing && key === 'h') { done(); setTool('hand'); }
    /*
     * a text node selected and typed into (or Enter): its words opened and the focus in them before the key does what it
     * does, so what is typed lands there as typed — an input method's composing too, which a key put in by hand broke
     */
    else if (!mod && !event.altKey && single && !editing && (event.key.length === 1 || event.key === 'Process' || event.keyCode === 229 || key === 'enter')
      && now.current.nodes.find((n) => n.id === single)?.type === 'note') {
      const note = now.current.nodes.find((n) => n.id === single)!;
      if (key === 'enter') done();
      willChange();
      flushSync(() => {
        if (note.width === NOTE_W && note.height === CARD_H) setNodes((list) => list.map((n) => (n.id === single ? { ...n, width: NOTE_W, height: NOTE_H } : n)));
        setEditing(single);
      });
      rootRef.current?.querySelector<HTMLTextAreaElement>(`.react-flow__node[data-id="${CSS.escape(single)}"] textarea`)?.focus();
    }
    else if (!mod && (key === 'backspace' || key === 'delete')) { done(); removeSelected(); }
    else if (mod && key === 'f') { done(); setMode('free'); setOutline(true); }
    else if (!mod && (key === '/' || (key === 'tab' && selected.length < 2))) {
      done();
      const box = rootRef.current!.getBoundingClientRect();
      openMenu(box.left + box.width / 2 - 130, box.top + box.height / 3);
    } else if (key === 'escape' && mode !== 'free') { done(); setMode('free'); }
    else if (key === 'escape') { setNodes((list) => list.map((n) => (n.selected ? { ...n, selected: false } : n))); setEdges(unselectEdges); }
    else if (target === document.body) event.stopPropagation();
  };
  const keys = React.useRef(onKeyDown);
  keys.current = onKeyDown;
  React.useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event);
    const release = () => setHoldingSpace(false);
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') release(); };
    window.addEventListener('keydown', listen, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', listen, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', release);
    };
  }, []);

  /* the wires: those into and out of the node selected lit; those into a node with more than one, numbered in their order */
  const drawn = React.useMemo(() => {
    const takes = new Set(nodes.flatMap((n) => (n.type === 'make' || n.type === 'cut' ? [n.id] : [])));
    const picked = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    const into = new Map<string, Edge[]>();
    for (const e of edges) if (takes.has(e.target)) into.set(e.target, [...(into.get(e.target) ?? []), e]);
    const place = new Map<string, number>();
    for (const list of into.values()) {
      if (list.length < 2) continue;
      const rank = (e: Edge) => (typeof e.data?.order === 'number' ? e.data.order : Infinity);
      list.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).forEach(({ e }, i) => place.set(e.id, i + 1));
    }
    return edges.map((e) => {
      const lit = Boolean(e.selected) || picked.has(e.source) || picked.has(e.target);
      return {
        ...e,
        data: { ...e.data, lit },
        ...(place.has(e.id) ? {
          label: String(place.get(e.id)), labelBgPadding: [5, 2] as [number, number], labelBgBorderRadius: 4,
          labelStyle: { fontSize: 11, fontWeight: 500, fill: lit ? '#fff' : 'var(--cv-label)' }, labelBgStyle: { fill: lit ? LIT : 'var(--cv-float)', stroke: 'var(--cv-float-line)' },
        } : {}),
      };
    });
  }, [nodes, edges]);

  /* A canvas file or a generated result kept in the person's assets (A10): one POST makes one library entry,
     and what is on the board stays where it is. */
  const saveToLibrary = async (file: { path: string; name: string; durationMs?: number }) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/saved`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ files: [{ path: file.path, name: file.name, ...(file.durationMs ? { durationMs: file.durationMs } : {}) }] }),
      });
      const body = await res.json().catch(() => ({})) as { paths?: string[]; error?: string };
      if (!res.ok || !body.paths?.length) throw new Error(body.error ?? `HTTP ${res.status}`);
      onNotice(t('plugin.canvas.canvas.actions.savedToLibrary'));
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };
  const pickedFile = () => {
    const one = now.current.nodes.find((n) => n.selected) ?? now.current.nodes[0];
    if (!one || (one.type !== 'file' && one.type !== 'make')) return null;
    const path = (one.data as { path?: string }).path;
    return path ? board.fileOf(path) : null;
  };

  /* ── right clicks ── */
  const nodeMenu = (event: React.MouseEvent, node: BoardNode) => {
    event.preventDefault();
    if (!node.selected) setNodes((list) => list.map((n) => ({ ...n, selected: n.id === node.id })));
    const path = node.type === 'file' || node.type === 'make' ? (node.data as { path?: string }).path : undefined;
    const file = path ? board.fileOf(path) : null;
    const running = node.type === 'make' && board.run(node.id);
    setContext({ x: event.clientX, y: event.clientY, items: [
      ...(node.type === 'make' ? [running
        ? { id: 'stop', label: t('plugin.canvas.canvas.make.stop'), icon: <Square size={15} />, onSelect: () => board.stop(node.id) }
        : { id: 'make', label: node.data.versions?.length ? t('plugin.canvas.canvas.make.again') : t('plugin.canvas.canvas.make.run'), icon: <Sparkles size={15} />, shortcut: `${MOD}↵`,
          disabled: !board.choices(node.data.make).length, hint: t('plugin.canvas.canvas.make.noService'), onSelect: () => { void makeNow(node.id); } }] : []),
      ...(node.type === 'cut' ? [{ id: 'send', label: t('plugin.canvas.canvas.cut.send'), icon: <Clapperboard size={15} />, onSelect: () => board.sendToFilm(node.id) }] : []),
      ...(file && file.kind !== 'other' ? [{ id: 'film', label: t('plugin.canvas.canvas.addToFilm'), icon: <Clapperboard size={15} />, onSelect: () => board.addToFilm(file, node.id) }] : []),
      ...(file && !board.readOnly && (file.kind === 'image' || file.kind === 'video' || file.kind === 'audio') ? [{ id: 'replace', label: t(`plugin.canvas.canvas.actions.replace.${file.kind}`), icon: <Replace size={15} />, onSelect: () => board.upload(node.id, 'replace') }] : []),
      ...(file && onReveal ? [{ id: 'reveal', label: t('plugin.canvas.canvas.actions.reveal'), icon: <FolderSearch size={15} />, onSelect: () => onReveal(file.path) }] : []),
      ...(file ? [
        { id: 'view', label: t('plugin.canvas.canvas.actions.view'), icon: <Maximize2 size={15} />, onSelect: () => setViewing(file.path) },
        { id: 'download', label: t('plugin.canvas.canvas.actions.download'), icon: <Download size={15} />, onSelect: () => { const a = document.createElement('a'); a.href = sources.file(file); a.download = file.name; a.click(); } },
        { id: 'saveToLibrary', label: t('plugin.canvas.canvas.actions.savedToLibrary'), icon: <Bookmark size={15} />, onSelect: () => { void saveToLibrary(file); } },
      ] : []),
      /* a picture onto the clipboard, to paste anywhere */
      ...(file?.kind === 'image' && typeof ClipboardItem !== 'undefined' ? [{ id: 'clip', label: t('plugin.canvas.canvas.toClipboard'), onSelect: () => {
        void fetch(sources.file(file)).then((res) => res.blob()).then(async (blob) => {
          const bitmap = await createImageBitmap(blob);
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width; canvas.height = bitmap.height;
          canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
          const png = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'));
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
          onNotice(t('plugin.canvas.canvas.copiedPicture'));
        }).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
      } }] : []),
      ...(node.type === 'make' || node.type === 'cut' || file ? [{ id: 's0', separator: true as const }] : []),
      ...(onRefer ? [{ id: 'refer', label: t('plugin.canvas.host.refer'), shortcut: `${MOD}L`, onSelect: () => { refer(); } }] : []),
      { id: 'copy', label: t('plugin.canvas.canvas.copy'), shortcut: `${MOD}C`, onSelect: () => { copy(); } },
      { id: 'duplicate', label: t('plugin.canvas.canvas.duplicate'), shortcut: `${MOD}D`, onSelect: duplicate },
      { id: 'paste', label: t('plugin.canvas.canvas.paste'), shortcut: `${MOD}V`, disabled: !clipboard, hint: t('plugin.canvas.canvas.nothingCopied'), onSelect: paste },
      ...(node.type === 'frame' && board.makesIn(node.id) ? [{ id: 'all', label: t('plugin.canvas.canvas.makeAll'), icon: <Play size={15} />, disabled: board.busyIn(node.id), onSelect: () => { void makeAll(node.id); } }] : []),
      ...(node.type === 'frame' ? [{ id: 'template', label: t('plugin.canvas.canvas.keepTemplate'), icon: <LayoutTemplate size={15} />, onSelect: () => { void keepTemplate(node.id); } }] : []),
      ...(node.type === 'frame' || (file?.kind === 'image') || (node.type === 'make' && node.data.make === 'image' && node.data.path)
        ? [{ id: 'character', label: t('plugin.canvas.canvas.characters.keep'), icon: <UserRound size={15} />, onSelect: () => { void keepCharacter(node.id); } }] : []),
      ...(node.type === 'frame'
        ? [{ id: 'ungroup', label: t('plugin.canvas.canvas.ungroup'), shortcut: `${SHIFT}G`, onSelect: () => ungroup() }]
        : node.parentId ? [] : [{ id: 'group', label: t('plugin.canvas.canvas.groupThem'), shortcut: `${MOD}G`, onSelect: group }]),
      ...(node.type === 'frame' ? [{ id: 'color', label: t('plugin.canvas.canvas.color'), submenu: GROUP_COLORS.map((c) => ({
        id: c, label: t(`plugin.canvas.canvas.colors.${c}`), checked: (node.data as FrameData).color === c,
        icon: <span className="block h-3 w-3 rounded-full" style={{ background: FRAME_COLOR[c].dot }} />,
        onSelect: () => { willChange(); board.setData(node.id, { color: c }); },
      })) }] : []),
      { id: 's1', separator: true },
      { id: 'delete', label: t('plugin.canvas.canvas.remove'), shortcut: '⌫', danger: true, onSelect: removeSelected },
    ] });
  };
  const paneMenu = (event: React.MouseEvent | MouseEvent) => {
    event.preventDefault();
    const { clientX, clientY } = event;
    const at = flow.screenToFlowPosition({ x: clientX, y: clientY });
    setContext({ x: clientX, y: clientY, items: [
      { id: 'upload', label: t('plugin.canvas.canvas.menu.upload'), icon: <Upload size={15} />, onSelect: () => { void pickUpload({ at }); } },
      { id: 'add', label: t('plugin.canvas.canvas.addHere'), icon: <Plus size={15} />, shortcut: '/', onSelect: () => openMenu(clientX, clientY) },
      { id: 's0', separator: true },
      { id: 'undo', label: t('plugin.canvas.canvas.keys.undo'), shortcut: `${MOD}Z`, disabled: !history.current.past.length, onSelect: () => step(true) },
      { id: 'redo', label: t('plugin.canvas.canvas.keys.redo'), shortcut: `${SHIFT}Z`, disabled: !history.current.future.length, onSelect: () => step(false) },
      { id: 'paste', label: t('plugin.canvas.canvas.paste'), shortcut: `${MOD}V`, disabled: !clipboard, hint: t('plugin.canvas.canvas.nothingCopied'), onSelect: paste },
      { id: 'all', label: t('plugin.canvas.canvas.selectAll'), shortcut: `${MOD}A`, onSelect: selectAll },
      { id: 's', separator: true },
      { id: 'fit', label: t('plugin.canvas.canvas.fit'), shortcut: `${MOD}0`, onSelect: frameAll },
      { id: 'actual', label: t('plugin.canvas.canvas.zoom.actual'), shortcut: `${MOD}1`, onSelect: () => { void flow.zoomTo(1, { duration: 150 }); } },
      ...(() => { const file = pickedFile(); return file ? [{ id: 'saveToLibrary', label: t('plugin.canvas.canvas.actions.savedToLibrary'), icon: <Bookmark size={15} />, onSelect: () => { void saveToLibrary(file); } }] : []; })(),
    ] });
  };
  const edgeMenu = (event: React.MouseEvent, edge: Edge) => {
    event.preventDefault();
    const target = now.current.nodes.find((n) => n.id === edge.target);
    const into = (target?.type === 'make' || target?.type === 'cut') && now.current.edges.filter((e) => e.target === edge.target).length > 1;
    setContext({ x: event.clientX, y: event.clientY, items: [
      ...(into ? [{ id: 'first', label: t('plugin.canvas.canvas.make.first'), onSelect: () => {
        willChange();
        const order = new Map(reorder(docNow(), edge.target, edge.id).map((e) => [e.id, e.order]));
        setEdges((list) => list.map((e) => (e.target === edge.target ? { ...e, data: { ...e.data, order: order.get(e.id) } } : e)));
      } }, { id: 's', separator: true as const }] : []),
      { id: 'delete', label: t('plugin.canvas.canvas.removeWire'), danger: true, onSelect: () => { willChange(); setEdges((list) => list.filter((e) => e.id !== edge.id)); } },
    ] });
  };

  const viewed = viewing ? byPath.get(viewing) ?? null : null;
  const arrived = React.useMemo(() => {
    if (!arrival) return [];
    const existing = new Set(nodes.map(n => n.id));
    return arrival.ids.filter(id => existing.has(id));
  }, [arrival, nodes]);
  const createAtCenter = (kind: SpawnKind) => {
    setMenu(null);
    setContext(null);
    const at = middle();
    const size = kind === 'note' || kind === 'cut' ? { w: WIDE[kind], h: CARD_H } : makeSize(kind);
    addKind(kind, { at: clearNear({ x: at.x, y: at.y - 90 / flow.getZoom() }, size.w, size.h), corner: true });
  };
  const upload = () => { setMenu(null); setContext(null); void pickUpload({ at: middle() }); };
  const showPlan = (doc: CanvasDoc, select?: ReadonlySet<string>) => {
    if (boardRef.current !== boardId || base.current?.board !== boardId) return;
    saveImmediately.current = boardId;
    const existing = new Set(now.current.nodes.map(n => n.id));
    show(doc, select);
    if (!existing.size && mode === 'workflow' && !readViewport(globalThis.localStorage, projectId, boardId)) {
      firstLayout(doc.nodes.filter(n => !n.parent).map(n => n.id));
    } else offerView(doc.nodes.filter(n => !existing.has(n.id)).map(n => n.id));
  };
  if (!ready) {
    const previous = lastOpened.current ?? MAIN_BOARD;
    const failed = loadState === 'failed';
    return (
      <div data-editor-canvas="" data-canvas-ready="0" aria-busy={!failed}
        className={`${styles.surface} relative h-full w-full`}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; }}
        onDrop={(event) => { event.preventDefault(); event.stopPropagation(); }}>
        {!failed ? <CanvasLoading /> : (
          <div data-canvas-load-failed="" role="alert"
            className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[var(--cv-bg)] px-4 text-center text-[13px] text-[var(--cv-label)]">
            <strong className="max-w-full truncate text-[var(--cv-ink)]">{boardName(boards, boardId, t)}</strong>
            <span>{t('plugin.canvas.canvas.loadFailed')}</span>
            <button type="button" onClick={() => { setLoadState('loading'); reloadBoard.current(); }}
              className="rounded-lg border !border-[var(--cv-float-line)] bg-[var(--cv-float)] px-3 py-2 text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]">
              {t('plugin.canvas.canvas.reload')}
            </button>
            {previous !== boardId && boards.some(b => b.id === previous) && (
              <button type="button" className="max-w-full truncate hover:underline" onClick={() => void showBoard(previous)}>
                {t('plugin.canvas.canvas.boards.back').replace('{name}', boardName(boards, previous, t))}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <BoardContext.Provider value={board}>
      <div
        ref={rootRef}
        data-editor-canvas=""
        data-canvas-ready={fitted ? '1' : '0'}
        data-canvas-dirty={dirty ? '1' : '0'}
        inert={!fitted}
        aria-busy={!fitted}
        tabIndex={-1}
        className={`${styles.surface} relative h-full w-full outline-none`}
        data-canvas-hand={hand || undefined}
        onPointerDown={(event) => { if (!(event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"], [data-writing-bar], [data-canvas-video-controls], [data-canvas-panel]')) rootRef.current?.focus({ preventScroll: true }); }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(RESOURCE_DRAG_TYPE) && !isComputerFileDrag(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={onDrop}
        /*
         * a double click on the board opens the add menu: two presses close in time and place, counted here, as the
         * browser's own double click is lost when the first press starts a selection or lands on what lies on the board
         */
        onPointerDownCapture={(event) => {
          if (event.button !== 0 || hand) { boardPress.current = null; return; }
          const target = event.target as Element;
          const onBoard = target.closest('.react-flow__pane')
            && !target.closest('.react-flow__node, .react-flow__edge, .react-flow__nodesselection, .react-flow__panel, .react-flow__handle, button, input, textarea, [contenteditable="true"]');
          const last = boardPress.current;
          /* a press that closes a menu only closes it: it is not the first half of a double click */
          boardPress.current = onBoard && !menu && !context ? { at: event.timeStamp, x: event.clientX, y: event.clientY } : null;
          if (!onBoard || menu || context || !last || event.timeStamp - last.at > DOUBLE_MS || Math.hypot(event.clientX - last.x, event.clientY - last.y) > DOUBLE_PX) return;
          boardPress.current = null;
          const box = event.currentTarget.getBoundingClientRect();
          setTaps((list) => [...list, { id: event.timeStamp, x: event.clientX - box.left, y: event.clientY - box.top }]);
          openMenu(event.clientX, event.clientY);
        }}
      >
        <ReactFlow<BoardNode, Edge>
          nodes={drawnNodes}
          edges={wires ? drawn : NO_EDGES}
          nodeTypes={NODE_TYPES}
          edgeTypes={CANVAS_EDGE_TYPES}
          defaultEdgeOptions={CANVAS_EDGE_OPTIONS}
          onNodesChange={(changes) => {
            onNodesChange(changes);
            if (changes.some((change) => change.type === 'dimensions' && change.resizing === false)) setNodes(fitGroups);
          }}
          onEdgesChange={onEdgesChange}
          /* every pan, zoom and fit is kept by board, so switching away and back keeps the eye where it was */
          onMove={(_event, view) => {
            if (fitted && ready && front && shown) moving.current = { project: projectId, board: boardId, view };
          }}
          onMoveEnd={keepView}
          onNodeDragStart={willChange}
          onNodeDragStop={(_event, _node, moved) => setNodes((list) => fitGroups(raiseCards(list, moved)))}
          onSelectionDragStart={willChange}
          onConnect={(connection: Connection) => {
            willChange();
            /* drawn from a ⊕, it meets the card at its side, as every wire does */
            setEdges((list) => [...list, { id: canvasId('e'), source: connection.source, target: connection.target, data: { order: nextOrder(docNow(), connection.target) } }]);
          }}
          onConnectEnd={(event, state: FinalConnectionState) => {
            /* let go on the board: what to add there, joined to that wire */
            if (state.isValid || !state.fromNode || !state.to) return;
            const point = 'changedTouches' in event ? event.changedTouches[0]! : event;
            const from = state.fromHandle?.position === 'left' || state.fromHandle?.type === 'target' ? 'target' : 'source';
            const bounds = rootRef.current?.getBoundingClientRect();
            if (!bounds || point.clientX < bounds.left || point.clientX > bounds.right || point.clientY < bounds.top || point.clientY > bounds.bottom) return;
            /* let go anywhere on a node: wired to it */
            const onto = document.elementsFromPoint(point.clientX, point.clientY)
              .map((el) => el.closest<HTMLElement>('.react-flow__node')).find((el) => el && el.dataset.id !== state.fromNode!.id);
            const target = onto?.dataset.id ? now.current.nodes.find((n) => n.id === onto.dataset.id) : undefined;
            if (target && target.type !== 'frame') {
              const [source, into] = from === 'source' ? [state.fromNode.id, target.id] : [target.id, state.fromNode.id];
              if (now.current.edges.some((e) => e.source === source && e.target === into)) return;
              willChange();
              setEdges((list) => [...list, { id: canvasId('e'), source, target: into, data: { order: nextOrder(docNow(), into) } }]);
              return;
            }
            openMenu(point.clientX, point.clientY, { node: state.fromNode.id, side: from });
          }}
          isValidConnection={(c) => c.source !== c.target}
          connectionDragThreshold={5}
          connectionLineComponent={DraggedWire}
          connectOnClick={false}
          onNodeContextMenu={nodeMenu}
          onPaneContextMenu={paneMenu}
          onEdgeContextMenu={(event, edge) => { setCutAt(null); edgeMenu(event, edge); }}
          /* a wire clicked: a button to cut it, where it was clicked */
          onEdgeClick={(event, edge) => {
            if (board.readOnly) return;
            const box = rootRef.current?.getBoundingClientRect();
            if (box) setCutAt({ id: edge.id, x: event.clientX - box.left, y: event.clientY - box.top });
          }}
          onMoveStart={() => setCutAt(null)}
          /* a click on the board or on another node: done writing */
          onPaneClick={() => { setContext(null); setEditing(null); setCutAt(null); }}
          onNodeClick={(event, node) => {
            setCutAt(null);
            if (editing && editing !== node.id) setEditing(null);
            if (!picking) {
              if (!event.shiftKey && !event.metaKey && !event.ctrlKey && node.type !== 'frame' && !(event.target as Element).closest('[data-canvas-node-header]')) keepShown(node.id);
              return;
            }
            /* picking: the node clicked goes into the one picking, and picking is done */
            event.stopPropagation();
            if (node.id !== picking && node.type !== 'frame') board.wireIn(picking, { node: node.id });
            const into = picking;
            setPicking(null);
            setNodes((list) => list.map((n) => ({ ...n, selected: n.id === into })));
          }}
          colorMode={dark ? 'dark' : 'light'}
          zoomOnPinch
          zoomOnScroll
          autoPanOnNodeFocus={false}
          panActivationKeyCode={null}
          panOnDrag={hand ? [0, 1] : [1]}
          selectionOnDrag={!hand}
          selectionMode={SelectionMode.Partial}
          onSelectionStart={() => {
            const rect = flowStore.getState().userSelectionRect;
            selectionStart.current = rect ? { x: rect.startX, y: rect.startY } : null;
          }}
          onSelectionEnd={(event) => {
            const start = selectionStart.current;
            selectionStart.current = null;
            if (!start) return;
            const end = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
            const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
            const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
            setNodes((list) => {
              const groups = new Set(list.filter((node) => {
                if (node.type !== 'frame') return false;
                const { x, y } = node.position;
                return x >= left && y >= top && x + (node.width ?? 0) <= right && y + (node.height ?? 0) <= bottom;
              }).map((node) => node.id));
              if (!groups.size) return list;
              return list.map((node) => {
                if (groups.has(node.id)) return { ...node, selected: true };
                if (node.selected && node.parentId && groups.has(node.parentId)) return { ...node, selected: false };
                return node;
              });
            });
          }}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={['Meta', 'Shift', 'Control']}
          connectionRadius={30}
          snapToGrid={snap}
          snapGrid={[20, 20]}
          paneClickDistance={8}
          nodeClickDistance={8}
          zIndexMode="manual"
          onlyRenderVisibleElements
          minZoom={0.1}
          maxZoom={4}
          proOptions={{ hideAttribution: true }}
          className={`bobbyfilm-canvas ${fitted ? 'opacity-100' : 'opacity-0'} ${hand ? 'cursor-grab' : ''}`}
        >
          <Dots />
          {menu?.wire ? <MenuWire menu={menu} /> : null}
          {shown && !picking && selected.length > 1 ? (
            <SelectionToolbar ids={selected.map((node) => node.id)}
              onGroup={selected.every((node) => node.type !== 'frame' && !node.parentId) ? group : undefined}
              onUngroup={selected.some((node) => node.type === 'frame') ? () => ungroup() : undefined}
              onDuplicate={duplicate} onRemove={removeSelected} />
          ) : null}
          {map ? (
            /* beside the list of nodes when that is open, both on the right */
            <MiniMap position="bottom-right" pannable zoomable style={{ marginBottom: 60, marginRight: outline ? 336 : 8 }}
              nodeColor={(n) => (n.type === 'frame' ? 'transparent' : n.type === 'note' ? 'var(--bg-pressed)' : 'var(--text-faint)')}
              nodeStrokeColor={(n) => (n.type === 'frame' ? FRAME_COLOR[(n.data as FrameData).color].line : 'transparent')} />
          ) : null}
        </ReactFlow>
        {picking ? (
          <div className="pointer-events-auto absolute left-1/2 top-3 z-30 flex h-10 -translate-x-1/2 items-center gap-3 rounded-full bg-[var(--cv-edge-lit)] pl-4 pr-1.5 text-[13px] font-medium text-white shadow-[0_8px_24px_rgba(0,0,0,0.3)]">
            <MousePointerClick size={15} />{t('plugin.canvas.canvas.pick.banner')}
            <button type="button" onClick={() => setPicking(null)} className="flex h-7 items-center gap-1 rounded-full bg-white/20 px-3 text-[12.5px] hover:bg-white/30">{t('plugin.canvas.canvas.pick.done')}<kbd className="font-sans text-[11px] opacity-80">Esc</kbd></button>
          </div>
        ) : null}
        {picking ? null : <BottomToolbar
          onKind={createAtCenter}
          onUpload={upload}
          onTemplates={(from) => { setContext(null); setMenu({ screen: { x: from.left, y: from.top }, above: true, at: middle(), view: 'templates' }); }}
          onLibrary={(which) => openLibrary(which)} onCharacters={() => openLibrary('characters')} onHistory={() => setModal('history')}
        />}
        {cameraFor ? (
          <CameraPicker start={(() => { const n = now.current.nodes.find((x) => x.id === cameraFor); return n?.type === 'make' ? cameraOf(n.data.opts?.camera) : undefined; })()} onClose={() => setCameraFor(null)}
            onPick={(pick) => {
              /* kept on the node (shown on its tool, said when it is made) */
              const node = cameraFor;
              setCameraFor(null);
              willChange();
              setNodes((list) => list.map((n) => (n.id === node && n.type === 'make' ? { ...n, data: { ...n.data, opts: { ...n.data.opts, camera: picksAnything(pick) ? cameraText(pick) : undefined } } } : n)));
            }} />
        ) : null}
        {cutoutThen ? (
          <CutoutSetup onClose={() => { cutoutThen.cancel?.(); setCutoutThen(null); }} onSettings={() => { cutoutThen.cancel?.(); setCutoutThen(null); onOpenSettings(); }}
            onReady={() => { const then = cutoutThen; setCutoutThen(null); requestAnimationFrame(() => then.run()); }} />
        ) : null}
        {redraw && byPath.get(redraw.path) ? (
          <RedrawEditor src={sources.file(byPath.get(redraw.path)!)} start={redraw.start} onClose={() => setRedraw(null)} onMake={redrawMake}
            models={redrawModels.map((c) => ({ key: keyOfChoice(c), name: c.name, via: c.via, mask: Boolean(c.spec?.mask), markup: Boolean(c.spec?.markup), refs: c.spec?.refs ?? 1 }))}
            model={redrawFirst(redraw.id)} onSubject={() => subjectOf(redraw.path)}
            onAddRef={async (file) => { const [path] = await onImportFiles([file]); return path ? { path, src: URL.createObjectURL(file) } : null; }}
            pictures={files.filter((f) => f.kind === 'image' && f.path !== redraw.path && !/(^|\/)(expand-|mask-|markup-)/.test(f.path)).slice(0, 80).map((f) => ({ path: f.path, src: sources.file(f), name: f.name }))} />
        ) : null}
        {/* a picture's own tools: widened, cropped and turned, colored, lit anew */}
        {clipAI && byPath.get(clipAI.path) ? (() => {
          const clip = byPath.get(clipAI.path)!;
          const tool = CLIP_TOOLS.find((x) => x.key === clipAI.tool)!;
          const models = clipModels(tool, choicesFor(providers, 'video'));
          const last = lastModel('video');
          return <ClipToolEditor tool={tool} file={clip} sources={sources} frameAt={frameOf(clipAI.path)} models={models}
            first={models.find((m) => isOwn(tool, m)) ?? models.find((m) => last && m.via === last.via && m.model === last.model)}
            files={files.filter((f) => !f.path.startsWith(`${WORK}/`))} srcOf={(f) => sources.still?.(f) ?? sources.file(f)} onClose={() => setClipAI(null)}
            onMake={(made) => makeFromClip(clipAI.id, clipAI.path, tool, made)} />;
        })() : null}
        {trimming && byPath.get(trimming.path) ? (
          <TrimEditor file={byPath.get(trimming.path)!} sources={sources} frameAt={frameOf(trimming.path)} onClose={() => setTrimming(null)}
            onDone={async (from, to) => { if (await runClip(trimming.id, { op: 'trim', path: trimming.path, from, to }, t('plugin.canvas.canvas.clipTools.trim'))) setTrimming(null); }} />
        ) : null}
        {pictureTool && byPath.get(pictureTool.path) ? (() => {
          const picture = byPath.get(pictureTool.path)!;
          const src = sources.file(picture);
          const close = () => setPictureTool(null);
          if (pictureTool.tool === 'expand') {
            return <ExpandEditor src={src} onClose={close} onMake={(expanded, model) => outpaint(pictureTool.id, expanded, model)} model={redrawFirst(pictureTool.id)}
              models={choicesFor(providers, 'image').map((c) => ({ key: keyOfChoice(c), name: c.name, via: c.via, mask: Boolean(c.spec?.mask), ratios: c.spec?.ratios ?? [] }))} />;
          }
          if (pictureTool.tool === 'crop') return <CropEditor src={src} name={picture.name} onClose={close} onDone={(file) => bringEdited(pictureTool.id, file, t('plugin.canvas.canvas.names.crop'))} />;
          if (pictureTool.tool === 'adjust') return <AdjustEditor src={src} name={picture.name} onClose={close} onDone={(file) => bringEdited(pictureTool.id, file, t('plugin.canvas.canvas.names.adjust'))} />;
          return (
            <LightPanel src={src} onClose={close} onMake={(made) => {
              /* made at once, as every picture window makes what it was set to */
              const shape = frameRatio(picture.w, picture.h) ?? '1:1';
              const id = board.spawn(pictureTool.id, 'image', { ...('preset' in made ? { preset: made.preset } : {}), prompt: made.words, opts: { ratio: shape }, title: nameFrom(pictureTool.id, t('plugin.canvas.canvas.actions.light')) });
              close();
              requestAnimationFrame(() => requestAnimationFrame(() => { void makeNow(id); }));
            }} />
          );
        })() : null}
        {modal === 'styles' || modal === 'effects' ? (
          <MaterialLibrary kind={modal} onClose={() => setModal(null)} onPick={(item) => { placeMaterial(modal, item); setModal(null); }} />
        ) : null}
        {modal === 'characters' ? (
          <CharacterLibrary projectId={projectId} forNode={modalFor !== null} onClose={() => setModal(null)}
            onUse={(c) => { void useCharacter(c); }} onGenerate={generateCharacter}
            onImport={() => pickFiles('image/*')}
            assets={files.filter((f) => f.kind === 'image').map((f) => ({ path: f.path, name: f.name, url: sources.still?.(f) ?? sources.file(f) }))} />
        ) : null}
        {modal === 'history' ? (
          <HistoryModal projectId={projectId} onClose={() => setModal(null)} onAdd={(path) => addFile(path, { at: middle() })}
            uploads={[...new Set(nodes.flatMap((n) => (n.type === 'file' ? [n.data.path] : [])))].flatMap((path) => {
              const file = byPath.get(path);
              if (!file || (file.kind !== 'image' && file.kind !== 'video' && file.kind !== 'audio')) return [];
              return [{ path, media: file.kind, url: file.kind === 'image' ? sources.still?.(file) ?? sources.file(file) : sources.poster?.(file) }];
            })} />
        ) : null}
        {fitted && <BoardSwitcher boards={boards} current={boardId} nameNew={naming.current?.id === boardId ? naming.current.rev : undefined}
          getRev={(id) => base.current?.board === id ? base.current.rev : boards.find((b) => b.id === id)?.rev}
          onPick={(id) => { void showBoard(id); }} onAdd={() => addBoard()} onRename={renameBoard} onCopy={(id) => { void addBoard(id); }}
          onRemove={(id, rev) => { void removeBoard(id, rev); }}
          {...(inApp ? {} : { onOpenApart: (id: string) => { const url = new URL(window.location.href); url.searchParams.set('canvas', id); window.open(url.toString(), '_blank'); } })} />}
        {!picking && <ModeBar mode={mode} onMode={chooseMode} chat={chat} onRefer={onRefer && selected.length ? refer : undefined} />}
        {ready && fitted && dirty && !conflict && (
          <div className={styles.save} role="status">
            {saveFailed ? <button type="button" onClick={() => { saveImmediately.current = boardId; recheckSave(); }}>{t('plugin.canvas.canvas.studio.retry')}</button>
              : t('plugin.canvas.canvas.studio.saving')}
          </div>
        )}
        <StoryPanel key={boardId} {...{ mode, setMode, projectId, nodes, edges, board, onNotice, onError, chat, show: showPlan, clearSpot, templates, loadTemplates, layTemplate,
          shown: shown && front && ready && fitted && !conflict && !picking }} />
        <ToolCorner tool={hand ? 'hand' : 'select'} onTool={setTool} canRefer={!!onRefer}
          undo={history.current.past.length ? () => step(true) : undefined} redo={history.current.future.length ? () => step(false) : undefined} />
        <CornerBar outline={outline} onOutline={() => { setMode('free'); setOutline((v) => !v); }} map={map} onMap={() => { setMode('free'); setMap((v) => !v); }}
          onFit={frameAll}
          onFocus={selected.length ? () => frameNodes([...selectedIds()]) : undefined}
          wires={wires} onWires={() => setWires((v) => !v)} snap={snap} onSnap={() => setSnap((v) => !v)} />
        {outline ? (
          <Outline nodes={nodes} fileOf={board.fileOf} sources={sources} onShow={showNode} onClose={() => setOutline(false)} />
        ) : null}
        {ready && fitted && mode === 'free' && !outline && !map && !drawnNodes.length && !board.readOnly ?
          <EmptyBoard onUpload={upload} onGenerate={() => createAtCenter('image')} onMode={chooseMode} /> : null}
        {arrived.length && !picking ? (
          <div role="status" className={styles.arrival} data-canvas-arrival={arrival?.group ? 'group' : 'nodes'}>
            <button type="button" onClick={() => frameNodes(arrived)}>
              <Focus size={14} />{arrival?.group ? t('plugin.canvas.canvas.studio.newGroup')
                : t(arrival?.made ? 'plugin.canvas.canvas.studio.made' : 'plugin.canvas.canvas.studio.added').replace('{n}', String(arrived.length))}
            </button>
            <button type="button" aria-label={t('plugin.canvas.canvas.outline.close')} onClick={() => setArrival(null)}><X size={14} /></button>
          </div>
        ) : null}
        <Ripples taps={taps} onDone={(id) => setTaps((list) => list.filter((tap) => tap.id !== id))} />
        {menu ? (
          <AddMenu
            menu={menu}
            files={files}
            templates={templates}
            onClose={() => setMenu(null)}
            onKind={(kind) => { setMenu(null); addKind(kind, menu); }}
            onUpload={() => {
              setMenu(null);
              void pickUpload(menu);
            }}
            onFile={(file) => { setMenu(null); addFile(file.path, menu); }}
            onTemplate={(template) => { setMenu(null); void layTemplate(template, menu.at); }}
            onRemoveTemplate={(template) => { void removeTemplate(template); }}
          />
        ) : null}
        {context ? <ContextMenu canvas x={context.x} y={context.y} items={context.items} onClose={() => setContext(null)} /> : null}
        {cutAt && edges.some((e) => e.id === cutAt.id) ? (
          <button type="button" aria-label={t('plugin.canvas.canvas.removeWire')} title={t('plugin.canvas.canvas.removeWire')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => { willChange(); setEdges((list) => list.filter((e) => e.id !== cutAt.id)); setCutAt(null); }}
            className="cv-pop absolute z-30 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[0.5px] !border-[var(--cv-float-line)] bg-[var(--cv-float)] text-[var(--cv-ink)] shadow-[var(--cv-float-shadow)] transition hover:bg-[#e5484d] hover:text-white"
            style={{ left: cutAt.x, top: cutAt.y }}><Scissors size={15} /></button>
        ) : null}
        {viewed ? <Viewer file={viewed} sources={sources} onClose={() => setViewing(null)} /> : null}
        {conflict ? <ConflictDialog held={conflict} onPick={settleConflict} /> : null}
        {!fitted ? <CanvasLoading /> : null}
        <input ref={pickerRef} type="file" multiple hidden />
      </div>
    </BoardContext.Provider>
  );
}

export interface CanvasViewProps {
  /** false: kept under the edit, hidden, as it was left; its keys are the edit's then */
  shown?: boolean;
  /** false: its page is kept behind another's (another of the project's timelines in front) */
  front?: boolean;
  projectId: string;
  /** the conversation of the app's chat this canvas is for (each has its own: the board it was left on) */
  conversation?: string | null;
  /** the project's folder: where what is made lands (under assets/) */
  folder: string;
  /** the project's files (the Assets' listing) */
  files: readonly WorkspaceResource[];
  sources: MediaSources;
  onAddToFilm: (file: WorkspaceResource, range?: { start: number; end: number }) => void;
  /** a cut's files onto the timeline, one after the other, in its order */
  onSendToFilm: (files: WorkspaceResource[], ranges?: ({ start: number; end: number } | null)[], after?: 'captions') => void;
  /** files of this computer brought into the project, as the Assets bring them: their paths in it */
  /** files brought into the project: into assets/, or `into` another folder under it (the canvas's own work: `assets/.canvas`, which the library never lists) */
  onImportFiles: (files: File[], onProgress?: ImportProgress, into?: string) => Promise<string[]>;
  /** where the person connects a service to make with */
  onOpenSettings: () => void;
  /** a file shown in the Assets */
  onReveal?: (path: string) => void;
  /** the chat beside the board (in an app with one): its agent writes a text node's words; the top bar opens and folds it */
  chat?: { open: boolean; toggle: () => void };
  /** a word that something went as asked (a template kept) */
  onNotice: (message: string) => void;
  /** the selected nodes into the chat as references (⌘L); none: no chat here */
  onRefer?: (refs: NodeRef[]) => void;
  /** a node to show (a chat's reference to it clicked): selected and in view; `n` is new each time */
  focus?: { id: string | null; board?: string; n: number } | null;
  /** a board to lay down below what is there (an example's canvas, copied in): its nodes new; `n` is new each time */
  insert?: { doc: CanvasDoc; n: number; workflow?: true } | null;
  /** the board shown, by its id (`main`, another's), each time it changes */
  onBoard?: (board: string) => void;
  /** how many times its boards were put back (a version restored, an agent's turn undone): each time, read again */
  restored?: number;
  /** Files chosen in the independent project library, placed at the current board center. */
  addFiles?: { paths: string[]; n: number } | null;
  onError: (message: string) => void;
}

/** what a file is, by its name, for a board whose files are not the project's (an example's) */
function kindByName(path: string): WorkspaceResource['kind'] {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'].includes(ext)) return 'audio';
  return ext === 'html' ? 'mg' : 'other';
}

const NOTHING = new Set<string>();
const NO_FILES: ReadonlyMap<string, WorkspaceResource> = new Map();

/** Making cards on a board without an instance get one (a card from before cards had instances): whether any did. */
function withInstances(doc: CanvasDoc): { doc: CanvasDoc; stamped: boolean } {
  let stamped = false;
  const nodes = doc.nodes.map((n) => {
    if (!n.make || n.inst) return n;
    stamped = true;
    return { ...n, inst: canvasId('i') };
  });
  return stamped ? { doc: { ...doc, nodes }, stamped } : { doc, stamped };
}

/**
 * A board change made elsewhere that collided with one made here: which project's which board, the revision and the
 * ancestor and this window's draft it was found on, the merged board (ours kept) and what collided.
 */
type HeldConflict = { project: string; board: string; rev?: string; base: CanvasDoc; ours: CanvasDoc; doc: CanvasDoc; theirs: CanvasDoc; conflicts: MergeConflict[] };

/** What collided, shown by what the card says, for the person to pick which side stays. */
function ConflictDialog({ held, onPick }: { held: HeldConflict; onPick: (side: 'mine' | 'theirs') => void }) {
  const t = useT();
  const label = (c: MergeConflict) => {
    if (c.type === 'edge') return t('plugin.canvas.canvas.conflict.wire');
    const n = held.doc.nodes.find((one) => one.id === c.id) ?? held.theirs.nodes.find((one) => one.id === c.id);
    const words = (n?.text ?? n?.title ?? n?.path?.split('/').pop() ?? n?.group ?? n?.id ?? c.id).trim();
    return words.length > 48 ? `${words.slice(0, 47)}…` : words;
  };
  return createPortal(
    <div className="cv-fade fixed inset-0 z-[2200] flex items-center justify-center bg-black/80 p-6">
      <div role="dialog" aria-label={t('plugin.canvas.canvas.conflict.title')}
        className="cv-grow w-[min(520px,calc(100vw-48px))] overflow-hidden rounded-[20px] bg-[var(--cv-modal)] text-[var(--cv-ink)] shadow-[var(--cv-float-shadow)]">
        <div className="px-5 pt-5 text-[15px] font-medium">{t('plugin.canvas.canvas.conflict.title')}</div>
        <div className="px-5 pt-2 text-[13px] leading-relaxed text-[var(--cv-ink-2)]">{t('plugin.canvas.canvas.conflict.body')}</div>
        <ul className="mx-5 mt-4 max-h-[240px] overflow-y-auto rounded-[12px] bg-[var(--cv-card)] px-3 py-1 text-[13px] ring-1 ring-[var(--cv-float-line)]">
          {held.conflicts.map((c, i) => (
            <li key={`${c.type}:${c.id}:${i}`} className="flex flex-col gap-0.5 border-b !border-[var(--cv-float-line)] py-2 last:border-b-0">
              <span className="truncate text-[var(--cv-ink)]">{label(c)}</span>
              <span className="text-[12px] text-[var(--cv-ink-2)]">{t(`plugin.canvas.canvas.conflict.${c.kind}`)}{c.fields.length && c.fields[0] !== '*' ? ` · ${c.fields.join(', ')}` : ''}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 px-5 py-5">
          <button type="button" onClick={() => onPick('theirs')}
            className="h-9 rounded-[10px] px-3 text-[13px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)]">{t('plugin.canvas.canvas.conflict.theirs')}</button>
          <button type="button" onClick={() => onPick('mine')}
            className="h-9 rounded-[10px] bg-[var(--cv-ink)] px-3 text-[13px] text-[var(--cv-modal)] transition hover:opacity-90">{t('plugin.canvas.canvas.conflict.mine')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
const NONE = new Map<string, number>();

/**
 * A board only looked at: an example film's canvas, shown in the Community. It pans and zooms; nothing on it moves,
 * is written in or made. `fileUrl` is where each file it shows is read from.
 */
function Preview({ doc, fileUrl }: { doc: CanvasDoc; fileUrl: (path: string) => string }) {
  const themeChanges = useThemeChanges();
  const dark = React.useMemo(() => document.documentElement.dataset.theme === 'dark', [themeChanges]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = React.useMemo(() => toFlow(doc), [doc]);
  const board = React.useMemo<Board>(() => {
    const files = new Map<string, WorkspaceResource>();
    for (const n of doc.nodes) for (const path of [n.path, ...(n.versions ?? [])]) {
      if (path && !files.has(path)) {
        files.set(path, { path, name: path.split('/').pop() ?? path, dir: path.split('/').slice(0, -1).join('/'), size: 0, kind: kindByName(path), mtimeMs: 0 } as WorkspaceResource);
      }
    }
    const mediaOf: MediaOf = (path) => { const kind = files.get(path)?.kind; return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null; };
    const nothing = () => {};
    return {
      files: [...files.values()],
      fileOf: (path) => files.get(path) ?? null,
      sources: { file: (file) => fileUrl(file.path), wave: () => '' },
      addToFilm: nothing, setData: nothing, resize: nothing, spawn: () => '', bring: nothing, cutout: nothing, clipAI: nothing, clipTool: nothing, shots: nothing, clipAssist: nothing, split: nothing, openTool: nothing, sizes: nothing, productSet: nothing, layers: nothing, assist: nothing, remove: nothing, willChange: nothing, editing: null, edit: nothing, single: null,
      choices: () => [], allChoices: () => [], fallback: () => null, run: () => undefined, error: () => undefined, stale: NOTHING, unused: NONE,
      make: nothing, stop: nothing, cancel: nothing, inputs: (id) => inputViews(drawn.nodes, drawn.edges, id, mediaOf), nameOf: () => '', reorderInputs: nothing, unwire: nothing, sideMenu: nothing,
      upload: nothing, wireIn: nothing, sendToFilm: nothing, view: nothing,
      makesIn: () => 0, busyIn: () => false, makeAll: nothing, ungroup: nothing, keepTemplate: nothing, keepCharacter: nothing, openLibrary: nothing, openCamera: nothing, useSubject: nothing, redraw: nothing, tidy: nothing, select: nothing, pick: nothing, openSettings: nothing, readOnly: true,
    };
  }, [doc, fileUrl, drawn]);
  return (
    <BoardContext.Provider value={board}>
      <ReactFlow<BoardNode, Edge>
        nodes={drawn.nodes}
        edges={drawn.edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={CANVAS_EDGE_TYPES}
        defaultEdgeOptions={CANVAS_EDGE_OPTIONS}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        colorMode={dark ? 'dark' : 'light'}
        zoomOnPinch
        zoomOnScroll
        panOnDrag={[0, 1]}
        panActivationKeyCode={null}
        deleteKeyCode={null}
        selectionKeyCode={null}
        nodesFocusable={false}
        edgesFocusable={false}
        zoomOnDoubleClick={false}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.1}
        maxZoom={4}
        proOptions={{ hideAttribution: true }}
        className="bobbyfilm-canvas"
      >
        <Dots />
      </ReactFlow>
    </BoardContext.Provider>
  );
}

export function CanvasPreview(props: { doc: CanvasDoc; fileUrl: (path: string) => string }) {
  return (
    <ReactFlowProvider>
      <div className={styles.previewSurface}>
        <Preview {...props} />
        <PreviewBar />
      </div>
    </ReactFlowProvider>
  );
}

/** two presses on the board this close in time (ms) and place (px) are a double click */
const DOUBLE_MS = 400;
const DOUBLE_PX = 8;

export default function CanvasView(props: CanvasViewProps) {
  return (
    <ReactFlowProvider>
      <BoardView {...props} />
    </ReactFlowProvider>
  );
}
