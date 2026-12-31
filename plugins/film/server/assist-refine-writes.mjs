// @ts-check
/**
 * Refinement, automatic effects and toolbox commands return a whole-file undo. A normal timeline
 * edit can be rebased, but a whole-file snapshot must not roll back even an unrelated later change.
 * Both checks run inside the film's serial write, including on every compare-and-replace retry.
 */
import { readFilm, readFilmFile } from '../lib/film-doc.mjs';
import { changeProjectFilm, readProjectFilm, revOf } from './film.mjs';
import { applyOps } from './ops.mjs';

/** @param {typeof import('bobbyfilm/plugin-server').HttpError} HttpError */
export function createRefineWrites(HttpError) {
  /* Keep only the latest receipt per project. Neither media nor the film text is retained.
     A stale panel (including one from a previous service instance) must refresh. */
  /** @type {Map<string, { project: string, batchId: string | null, previous: string, applied: string }>} */
  const latest = new Map();
  /** @param {string} rev */
  const conflict = rev => new HttpError(409, '工程已变，请重新预览后再操作。', { rev, reason: 'CONFLICT' });

  /**
   * @param {string} project @param {string} at @param {string | null} base
   * @param {import('./ops.mjs').Op[]} ops @param {string | null} [batchId]
   */
  async function apply(project, at, base, ops, batchId = null) {
    const done = await changeProjectFilm(at, (start, current) => {
      if (!base || current.rev !== base) throw conflict(current.rev);
      if (!current.value || !current.doc) throw new HttpError(400, '当前工程还没有影片。', { reason: 'NO_FILM' });
      const value = applyOps(start, ops);
      const { doc, problems } = readFilm(value);
      if (!doc) throw new HttpError(422, problems.join('\n'), { reason: 'INVALID_FILM' });
      return { value, doc };
    }, { ops, undo: true });
    if (!done) throw new HttpError(422, 'nothing to apply');
    latest.delete(at);
    latest.set(at, { project, batchId, previous: done.current.rev, applied: done.rev });
    if (latest.size > 512) latest.delete(/** @type {string} */ (latest.keys().next().value));
    const { current, ...result } = done;
    return { ...result, view: done.rev, rebased: false };
  }

  /** The renderer may spend several seconds between reading the film and writing derived media.
   * Preserve the read revision even for legacy calls without an explicit base.
   * @param {string} project
   */
  function capabilityIO(project) {
    /** @type {string | null} */
    let seen = null;
    return {
      readFilm: async (/** @type {string} */ at) => {
        const film = await readProjectFilm(at);
        seen = film.rev;
        return film;
      },
      editFilm: (/** @type {string} */ at, /** @type {string | null} */ base, /** @type {import('./ops.mjs').Op[]} */ ops) =>
        apply(project, at, base ?? seen, ops),
      revOf,
    };
  }

  /** @param {string} project @param {string} at @param {any} body @param {boolean} refine */
  async function undo(project, at, body, refine) {
    if (typeof body?.text !== 'string' || revOf(body.text) !== body.rev)
      throw new HttpError(400, '撤销快照无效。', { reason: 'INVALID_SNAPSHOT' });
    const prev = readFilmFile(body.text);
    if (!prev.value || !prev.doc) throw new HttpError(400, '撤销快照无法读取。', { reason: 'INVALID_SNAPSHOT' });
    const receipt = latest.get(at);
    const restored = await changeProjectFilm(at, (_value, current) => {
      if (!receipt || receipt !== latest.get(at) || receipt.project !== project ||
          receipt.previous !== body.rev || receipt.applied !== body.base || body.base !== current.rev ||
          (refine ? !receipt.batchId || receipt.batchId !== body.batchId : receipt.batchId !== null))
        throw conflict(current.rev);
      return { value: /** @type {import('../lib/film-core.mjs').FilmValue} */ (prev.value), doc: prev.doc };
    }, { undo: true, exactText: body.text });
    if (latest.get(at) === receipt) latest.delete(at);
    return restored;
  }

  return { apply, undo, capabilityIO };
}
