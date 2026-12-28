/**
 * The view of each board (pan and zoom), kept by project and board so leaving a board and coming back keeps the
 * zoom, the wires and the person's edits in place. A view is only what the eye sees: it is never put in the board's
 * document, never changes its `rev`, and a board with no view saved yet is fitted to its cards as before.
 *
 * Pure over the storage it is given, so `node --test` runs it.
 */
export interface Viewport { x: number; y: number; zoom: number }

const KEY = 'bobbyfilm.canvas.view.v1';
const MAX_BOARDS = 200;

export interface ViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type Entry = Viewport & { at: number };
type Saved = Record<string, Entry>;

/** The key one board's view is kept under. */
export const viewportKey = (project: string, board: string): string => `${project}/${board}`;

const readAll = (storage: ViewStorage | undefined): Saved => {
  if (!storage) return {};
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Saved;
  } catch { return {}; }
};

const ok = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;

/** The view kept for this board, or null when none (or a broken one) is there. */
export function readViewport(storage: ViewStorage | undefined, project: string, board: string): Viewport | null {
  const e = readAll(storage)[viewportKey(project, board)];
  if (!e || !ok(e.x, 1e9) || !ok(e.y, 1e9) || !ok(e.zoom, 100) || e.zoom <= 0) return null;
  return { x: e.x, y: e.y, zoom: e.zoom };
}

/** Keep this board's view; old boards are let go when more than `MAX_BOARDS` are kept. */
export function writeViewport(storage: ViewStorage | undefined, project: string, board: string, view: Viewport): void {
  if (!storage || !ok(view.x, 1e9) || !ok(view.y, 1e9) || !ok(view.zoom, 100) || view.zoom <= 0) return;
  const all = readAll(storage);
  delete all[viewportKey(project, board)];
  all[viewportKey(project, board)] = { x: view.x, y: view.y, zoom: view.zoom, at: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > MAX_BOARDS) {
    for (const k of keys.sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0)).slice(0, keys.length - MAX_BOARDS)) delete all[k];
  }
  try { storage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full or blocked: the view simply is not kept */ }
}

/** Forget one board's view. */
export function clearViewport(storage: ViewStorage | undefined, project: string, board: string): void {
  if (!storage) return;
  const all = readAll(storage);
  if (!(viewportKey(project, board) in all)) return;
  delete all[viewportKey(project, board)];
  try { storage.setItem(KEY, JSON.stringify(all)); } catch { /* ignore */ }
}
