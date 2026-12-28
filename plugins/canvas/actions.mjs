// @ts-check
/**
 * The canvas's actions (its plugin.json `actions`; src/actions.mjs in bobbyfilm): the project's canvas read (`read`, what
 * `bobbyfilm canvas` runs), steps taken on it (`apply`), and files put on it in a row (`add`), through the Editor running
 * (started when needed), by the plugin's own route (`agent`, server.mjs). An agent calls them as tools
 * (`canvas_read`, `canvas_apply`, `canvas_add`). What an agent adds is marked as its own (agentWho).
 *
 * `read` gives the board with its `rev`. `apply` takes `base`: the `rev` its steps were thought out on. When the board
 * moved on since (the person moved, added or removed something), nothing is written: the board is read again and the
 * steps are laid on it as it is now (once), so the person's changes stay; if it moved on again meanwhile, nothing is
 * taken and the answer says so.
 */
import { agentWho, ensureEditor, post } from 'bobbyfilm/plugin-command';
import { addSteps } from './add.mjs';

/** @typedef {{ project: string | null, cwd: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */

/** The agent route: the board as it is, or after the steps. @param {Awaited<ReturnType<typeof ensureEditor>>} run @param {string} project @param {unknown[] | undefined} ops @param {string | undefined} base @param {unknown} by */
const ask = (run, project, ops, base, by) =>
  post(run, '/api/plugins/canvas/agent', { folder: project, ...(ops === undefined ? {} : { ops }), ...(base === undefined ? {} : { base }), ...(by ? { by } : {}) });

/** @param {any} answer */
const said = (answer) => [answer?.text ?? answer?.error ?? 'Editor did not say how it went'];

/**
 * Steps laid on the board through `ask(ops, base)`: when the board moved on from `base` (code 3) it is read again and
 * the steps are laid on it as it is now, once. `again`: it moved on once more, so nothing was taken.
 * @param {(ops: unknown[] | undefined, base: string | undefined) => Promise<any>} ask
 * @param {unknown[] | undefined} ops @param {string | undefined} base
 * @returns {Promise<{ answer: any, again?: boolean }>}
 */
export async function laySteps(ask, ops, base) {
  let answer = await ask(ops, base);
  if (answer?.ok === false && answer.code === 3) {
    const fresh = await ask(undefined, undefined);
    if (!fresh?.ok) return { answer: fresh };
    answer = await ask(ops, fresh.rev);
    if (answer?.ok === false && answer.code === 3) return { answer, again: true };
  }
  return { answer };
}

/**
 * The board, or steps taken on it, all or none (boards.mjs applyCanvasOps): Editor shows them on the board at once.
 * @param {unknown[] | undefined} ops @param {Context} context @param {string} [base] @returns {Promise<Answer>}
 */
async function board(ops, { project, say }, base) {
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `bobbyfilm open` makes one'] };
  const by = agentWho();
  const run = await ensureEditor(say);
  const { answer, again } = await laySteps((steps, at) => ask(run, project, steps, at, by), ops, base);
  if (again) return { ok: false, lines: [...said(answer), 'Nothing was applied: the board changed again meanwhile. Read it again and lay the steps on it as it is.'] };
  if (!answer?.ok) return { ok: false, usage: answer?.code === 2, lines: said(answer) };
  if (ops === undefined) return { ok: true, lines: [JSON.stringify({ ...answer.canvas, rev: answer.rev }, null, 1)], data: { ...answer.canvas, rev: answer.rev } };
  const { nodes, edges } = answer.canvas;
  return { ok: true, lines: [`Done${answer.added.length ? `: added ${answer.added.join(', ')}` : ''}. The board has ${nodes.length} nodes and ${edges.length} wires (rev ${answer.rev}); the person sees it now.`], data: { added: answer.added, rev: answer.rev } };
}

/** The board as JSON, with its `rev`. @param {Record<string, never>} _input @param {Context} context */
export const read = (_input, context) => board(undefined, context);

/** Steps taken on the board, all or none. @param {{ steps: unknown[], base?: string }} input @param {Context} context */
export const apply = ({ steps, base }, context) => board(steps, context, base);

/** Files of the project put on the board the person has open, in a row below what is there. @param {{ files: string[] }} input @param {Context} context */
export async function add({ files }, context) {
  const read = await board(undefined, context);
  if (!read.ok) return read;
  let steps;
  try { steps = await addSteps(/** @type {any} */ (read.data), /** @type {string} */ (context.project), files, { cwd: context.cwd }); }
  catch (e) { return { ok: false, lines: [`add: ${/** @type {Error} */ (e).message}`] }; }
  return board(steps, context, /** @type {any} */ (read.data).rev);
}
