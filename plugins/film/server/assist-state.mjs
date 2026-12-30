// @ts-check
/**
 * The last controlled edit's state, kept with the project (`.bobbyfilm/assist-state.json`), so reopening the timeline
 * says which version is in use and what is still missing. It never holds the film itself or a person's preferences.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HttpError, TOOL_DIR, writeAtomic } from 'bobbyfilm/plugin-server';

const FILE = `${TOOL_DIR}/assist-state.json`;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Handoff exit points (A06): before preview, after a write with no receipt yet, waiting for the person. */
const HANDOFF_EXITS = ['before-preview', 'awaiting-receipt', 'awaiting-user'];
const strList = (/** @type {any} */ v, cap = 200) => Array.isArray(v) ? v.slice(0, 50).map((x) => String(x).slice(0, cap)) : [];

/** @param {unknown} raw @returns {Record<string, unknown> | null} */
export function parseState(raw) {
  if (!isRecord(raw)) return null;
  const status = raw.status;
  if (status !== 'preview' && status !== 'applied' && status !== 'cancelled') return null;
  /** @type {Record<string, unknown>} */
  const out = {
    planId: typeof raw.planId === 'string' ? raw.planId.slice(0, 80) : '',
    project: typeof raw.project === 'string' ? raw.project.slice(0, 200) : '',
    status,
    ...(typeof raw.clipId === 'string' ? { clipId: raw.clipId.slice(0, 200) } : {}),
    ...(typeof raw.src === 'string' ? { src: raw.src.slice(0, 500) } : {}),
    ...(typeof raw.rev === 'string' ? { rev: raw.rev.slice(0, 80) } : {}),
    ...(typeof raw.at === 'number' && Number.isFinite(raw.at) ? { at: raw.at } : {}),
    ...(Array.isArray(raw.filmMs) && raw.filmMs.length === 2 && raw.filmMs.every((x) => typeof x === 'number' && Number.isFinite(x)) ? { filmMs: raw.filmMs } : {}),
  };
  /* A06: a resumable handoff carries the task id, baseline version, what was done and what is still open.
     It never replays an unconfirmed write and never needs the assistant online to be read back. */
  if (isRecord(raw.handoff)) {
    const h = raw.handoff;
    out.handoff = {
      taskId: typeof h.taskId === 'string' ? h.taskId.slice(0, 120) : '',
      baseRev: typeof h.baseRev === 'string' ? h.baseRev.slice(0, 80) : '',
      ...(typeof h.exitAt === 'string' && HANDOFF_EXITS.includes(h.exitAt) ? { exitAt: h.exitAt } : {}),
      completed: strList(h.completed),
      request: typeof h.request === 'string' ? h.request.slice(0, 1000) : '',
      gaps: strList(h.gaps),
      nextSteps: strList(h.nextSteps),
      inputs: strList(h.inputs, 500),
      pending: strList(h.pending),
      ...(typeof h.confirmed === 'boolean' ? { confirmed: h.confirmed } : {}),
    };
  }
  return out;
}

/** @param {string} root @returns {Promise<Record<string, unknown> | null>} */
export async function readAssistState(root) {
  try { return parseState(JSON.parse(await readFile(join(root, FILE), 'utf8'))); } catch { return null; }
}

/** @param {string} root @param {unknown} state @returns {Promise<Record<string, unknown> | null>} */
export async function writeAssistState(root, state) {
  const kept = parseState(state);
  if (!kept) throw new HttpError(400, 'assist state: { planId, project, status: preview|applied|cancelled, filmMs?, clipId?, src?, rev?, at? }');
  await mkdir(dirname(join(root, FILE)), { recursive: true });
  await writeAtomic(join(root, FILE), `${JSON.stringify(kept, null, 2)}\n`);
  return kept;
}
