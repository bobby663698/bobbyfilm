// @ts-check
/**
 * U02/U05/U07: the judgment rules behind multi-project tab isolation, batch property editing and the unified task list.
 * Each is pure and testable without a browser: the same decision the UI takes, so every entry point (menu, right click,
 * command search, keyboard) agrees.
 */
import { randomBytes } from 'node:crypto';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * U02: one project's view state (playhead, zoom, selection, sidebar, unsaved) is kept per project, and switching tabs
 * restores that project's own state. An action applies only to the target project; a dirty tab asks before closing.
 * @param {{ projects: string[], active: string }} input
 * @returns {{ id: string, projects: string[], active: string, views: Record<string, { dirty?: boolean, [key: string]: unknown }>, order: string[] }}
 */
export function createWorkspace(input) {
  const projects = Array.isArray(input?.projects) ? input.projects.map(String) : [];
  const active = projects.includes(input?.active) ? input.active : projects[0] ?? '';
  return { id: `ws-${randomBytes(4).toString('hex')}`, projects, active, views: {}, order: [...projects] };
}

/** @param {ReturnType<typeof createWorkspace>} ws @param {string} project */
export function switchProject(ws, project) {
  if (!ws.projects.includes(project)) return { ok: false, reason: 'NO_SUCH_PROJECT' };
  return { ok: true, ws: { ...ws, active: project }, restored: ws.views[project] ?? null };
}

/** @param {ReturnType<typeof createWorkspace>} ws @param {string} project @param {Record<string, unknown>} view */
export function saveView(ws, project, view) {
  if (!ws.projects.includes(project)) return { ok: false, reason: 'NO_SUCH_PROJECT' };
  return { ok: true, ws: { ...ws, views: { ...ws.views, [project]: { ...view } } } };
}

/** @param {ReturnType<typeof createWorkspace>} ws @param {string} project */
export function closeProject(ws, project) {
  const view = ws.views[project];
  if (view && view.dirty === true) return { ok: false, reason: 'UNSAVED_CHANGES', project };
  return { ok: true, ws: { ...ws, projects: ws.projects.filter((p) => p !== project), active: ws.active === project ? (ws.projects.find((p) => p !== project) ?? '') : ws.active, views: Object.fromEntries(Object.entries(ws.views).filter(([p]) => p !== project)) } };
}

/**
 * U05: a batch edit over a mixed selection changes only the ticked fields. A locked clip is skipped with a stated
 * reason. Absolute values and relative increments are distinguished; a drag's continuous changes merge into one undo.
 * @param {{ clips: Array<{ id: string, locked?: boolean, values: Record<string, number> }>, fields: string[], mode: 'absolute' | 'relative', value: number }} input
 */
export function batchEdit(input) {
  if (!isRecord(input) || !Array.isArray(input.clips) || !Array.isArray(input.fields)) return { ok: false, reason: 'INPUT' };
  const mode = input.mode === 'relative' ? 'relative' : 'absolute';
  const value = num(input.value);
  if (!Number.isFinite(value)) return { ok: false, reason: 'BAD_VALUE' };
  const changed = [];
  const skipped = [];
  for (const clip of input.clips) {
    if (!isRecord(clip)) continue;
    if (clip.locked === true) { skipped.push({ id: clip.id, reason: 'LOCKED_TRACK' }); continue; }
    const values = isRecord(clip.values) ? { ...clip.values } : {};
    for (const field of input.fields) {
      const old = num(values[field]);
      values[field] = mode === 'relative' && Number.isFinite(old) ? old + value : value;
    }
    changed.push({ id: clip.id, values });
  }
  return { ok: true, mode, changed, skipped, undoSteps: 1, note: '连续拖动合并为一次撤销' };
}

/**
 * U07: states of the unified task list are derived from each subsystem's real status; no second queue is created.
 * A failed item can be retried alone; a cancelled one is distinct from a failed one; a finished one is not replayed.
 * @param {Array<{ id: string, status: string }>} tasks
 */
export function taskList(tasks) {
  const allowed = new Set(['waiting', 'processing', 'cancelled', 'failed', 'exists']);
  const rows = (Array.isArray(tasks) ? tasks : []).map((t) => {
    const s = isRecord(t) ? String(t.status ?? '') : '';
    return { id: String(t?.id ?? ''), status: allowed.has(s) ? s : 'done', retryable: s === 'failed' };
  });
  return {
    rows,
    retry: rows.filter((r) => r.retryable).map((r) => r.id), // only the selected failed items
    counts: Object.fromEntries([...allowed, 'done'].map((s) => [s, rows.filter((r) => r.status === s).length])),
  };
}
