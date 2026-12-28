// @ts-check
/**
 * The canvas's actions (its plugin.json `actions`; src/actions.mjs in bobbyfilm): the project's canvas read (`read`, what
 * `bobbyfilm canvas` runs), steps taken on it (`apply`), and files put on it in a row (`add`), through the Editor running
 * (started when needed), by the plugin's own route (`agent`, server.mjs). An agent calls them as tools
 * (`canvas_read`, `canvas_apply`, `canvas_add`). What an agent adds is marked as its own (agentWho).
 *
 * `read` gives the board with its `rev` (naming the board it was read from: `main:…`, `k3x9:…`) and `board` (its id).
 * `apply` takes `base`: the `rev` its steps were thought out on. When that board moved on since (the person moved,
 * added or removed something), nothing is written. Only steps that are plainly independent of what is already there
 * (adding new plain notes or files, no id taken) are laid on the board as it is now, once, so the person's changes
 * stay; any step that may depend on a node as it was (set, remove, grouping, wiring, versions, placement) stops and
 * the conflict is given back for the caller to read the board and plan again. If it moved on again meanwhile, nothing
 * is taken either.
 * `board`: the board to take the steps on; without it `base` names the board it was read from (so steps never go to
 * another board the person switched to meanwhile), else the board shown in Editor.
 */
import { agentWho, ensureEditor, post } from 'bobbyfilm/plugin-command';
import { addSteps } from './add.mjs';

/** @typedef {{ project: string | null, cwd: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */

/** The agent route: the board as it is, or after the steps. @param {Awaited<ReturnType<typeof ensureEditor>>} run @param {string} project @param {unknown[] | undefined} ops @param {string | undefined} base @param {unknown} by @param {string | undefined} board */
const ask = (run, project, ops, base, by, board) =>
  post(run, '/api/plugins/canvas/agent', {
    folder: project,
    ...(ops === undefined ? {} : { ops }),
    ...(base === undefined ? {} : { base }),
    ...(board === undefined ? {} : { board }),
    ...(by ? { by } : {}),
  });

/** @param {any} answer */
const said = (answer) => [answer?.text ?? answer?.error ?? 'Editor did not say how it went'];

const NOTE_KEYS = ['op', 'kind', 'id', 'text'];
const FILE_KEYS = ['op', 'kind', 'id', 'path'];

/**
 * Whether `ops` only add new, plain notes or files, which depend on nothing already on the board: the one kind of step
 * that can be laid on a board that moved on without reading it again. Anything else (a change to a node as it was, a
 * removal, a group, a wire, a version, a placement) may collide with what the person did meanwhile.
 * @param {unknown} ops @param {unknown} canvas @returns {boolean}
 */
export function independentAdds(ops, canvas) {
  if (!Array.isArray(ops) || !ops.length) return false;
  const nodes = /** @type {{ nodes?: unknown }} */ (canvas ?? {})?.nodes;
  if (!Array.isArray(nodes)) return false;
  const taken = new Set(nodes.map((n) => /** @type {{ id?: unknown }} */ (n)?.id));
  for (const step of ops) {
    const op = /** @type {Record<string, unknown>} */ (step);
    if (!op || typeof op !== 'object' || op.op !== 'add' || (op.kind !== 'note' && op.kind !== 'file')) return false;
    const allowed = op.kind === 'note' ? NOTE_KEYS : FILE_KEYS;
    if (Object.keys(op).some((key) => !allowed.includes(key))) return false;
    if (op.kind === 'note' ? typeof op.text !== 'string' : typeof op.path !== 'string') return false;
    if (op.id !== undefined) {
      if (typeof op.id !== 'string' || !op.id || taken.has(op.id)) return false;
      taken.add(op.id);
    }
  }
  return true;
}

/**
 * Steps laid on the board through `ask(ops, base, board)`. When the board moved on from `base` (code 3), only steps
 * that are plainly independent of it (independentAdds) are laid on it as it is now, once, on the same board; any other
 * step stops and the conflict is given back as it is (`review`), for the caller to read the board and plan again.
 * `again`: it moved on once more, so nothing was taken.
 * @param {(ops: unknown[] | undefined, base: string | undefined, board: string | undefined) => Promise<any>} ask
 * @param {unknown[] | undefined} ops @param {string | undefined} base @param {string} [board]
 * @returns {Promise<{ answer: any, again?: boolean, review?: boolean, reason?: string }>}
 */
export async function laySteps(ask, ops, base, board) {
  let answer = await ask(ops, base, board);
  if (answer?.ok !== false || answer.code !== 3) return { answer };
  /* the same board the steps were for, even if the person has switched to another meanwhile */
  const target = board ?? answer.board;
  if (!base || !target || answer.board !== target) return { answer, review: true, reason: 'target' };
  if (!independentAdds(ops, answer.canvas)) return { answer, review: true, reason: 'requires_review' };
  const fresh = await ask(undefined, undefined, target);
  if (!fresh?.ok) return { answer: fresh };
  if (fresh.board !== target || !fresh.rev || !independentAdds(ops, fresh.canvas)) return { answer, review: true, reason: 'target_changed' };
  answer = await ask(ops, fresh.rev, target);
  if (answer?.ok === false && answer.code === 3) return { answer, again: true, review: true, reason: 'changed_twice' };
  return { answer };
}

/**
 * The board, or steps taken on it, all or none (boards.mjs applyCanvasOps): Editor shows them on the board at once.
 * @param {unknown[] | undefined} ops @param {Context} context @param {string} [base] @param {string} [board] @returns {Promise<Answer>}
 */
async function board(ops, { project, say }, base, board) {
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `bobbyfilm open` makes one'] };
  const by = agentWho();
  const run = await ensureEditor(say);
  const { answer, again, review } = await laySteps((steps, at, on) => ask(run, project, steps, at, by, on), ops, base, board);
  if (again) return { ok: false, lines: [...said(answer), 'Nothing was applied: the board changed again meanwhile. Read it again and lay the steps on it as it is.'] };
  if (review) {
    return {
      ok: false,
      lines: [...said(answer), 'Nothing was applied: these steps depend on the board as it was read, and it changed meanwhile. Read the board again (`bobbyfilm canvas read`) and lay the steps on the board as it is now.'],
      data: { conflict: true, ...(typeof answer?.rev === 'string' ? { rev: answer.rev } : {}), ...(typeof answer?.board === 'string' ? { board: answer.board } : {}) },
    };
  }
  if (!answer?.ok) return { ok: false, usage: answer?.code === 2, lines: said(answer) };
  const where = { board: answer.board, rev: answer.rev };
  if (ops === undefined) {
    const data = { ...answer.canvas, ...where };
    return { ok: true, lines: [JSON.stringify(data, null, 1)], data };
  }
  const { nodes, edges } = answer.canvas;
  return { ok: true, lines: [`Done${answer.added.length ? `: added ${answer.added.join(', ')}` : ''}. The board has ${nodes.length} nodes and ${edges.length} wires (board ${answer.board}, rev ${answer.rev}); the person sees it now.`], data: { added: answer.added, ...where } };
}

/** The board as JSON, with its `rev` and `board`. @param {Record<string, never>} _input @param {Context} context */
export const read = (_input, context) => board(undefined, context);

/** Steps taken on the board, all or none. @param {{ steps: unknown[], base?: string, board?: string }} input @param {Context} context */
export const apply = ({ steps, base, board }, context) => board(steps, context, base, board);

/** Files of the project put on the board the person has open, in a row below what is there. @param {{ files: string[] }} input @param {Context} context */
export async function add({ files }, context) {
  const read = await board(undefined, context);
  if (!read.ok) return read;
  let steps;
  try { steps = await addSteps(/** @type {any} */ (read.data), /** @type {string} */ (context.project), files, { cwd: context.cwd }); }
  catch (e) { return { ok: false, lines: [`add: ${/** @type {Error} */ (e).message}`] }; }
  return board(steps, context, /** @type {any} */ (read.data).rev, /** @type {any} */ (read.data).board);
}
