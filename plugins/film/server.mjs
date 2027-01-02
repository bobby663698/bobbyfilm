// @ts-check
/**
 * The film library's server code (editor/server/plugin-servers.mjs, plugin-hooks.mjs), answered under
 * `/api/plugins/film/` while a plugin that needs the film is on, and what it tells the kernel's version history of the
 * film (history.mjs here):
 *
 *   projects/<p>/film            POST → { rev }: the film started as it is, empty (the edit's "Start a film"),
 *                                bobbyfilm.html written in a project with no film yet, nothing done to one that has one
 *   projects/<p>/edit            POST { base, ops, undo? } → { text, rev, value, doc, rebased }: the film changed by
 *                                ops (film.mjs), from the revision the person saw (409 with the film as it is now when
 *                                that is out of date, 422 when the edit cannot be)
 *   projects/<p>/markers         its markers (markers.mjs): GET → { markers }, PUT { markers } → { markers }, the whole
 *                                list as kept
 *   projects/<p>/settings        the editor's settings of the film (frame rate, tracks' names and heights, motion
 *                                blur): GET → { settings }, PATCH → { settings } (null takes one away)
 *   projects/<p>/films           a compound clip's film: POST { name, film } → { folder }, written in a folder of its
 *                                own under parts/ as it is made; GET ?folder= → { film }, read as it is taken apart
 *   projects/<p>/films/open      POST { folder } → { project }: one opened to edit, a project of its own served from
 *                                this one's folder
 *   projects/<p>/captions, subtitles[/…]   the film's lines and their look (captions.mjs): GET captions, PUT
 *                                captions/line, GET or PUT subtitles (their look), POST subtitles/transcribe and
 *                                subtitles/translate
 *   projects/<p>/caption-tracks/…  a caption track's WebVTT file (caption-tracks.mjs): file (GET, PUT), new,
 *                                from-subtitles, speech, sync, translate
 *   projects/<p>/transition-pages  POST { name, html } → { path }: the page under a dip to white, kept once
 *   projects/<p>/preview-cache   GET or POST: renders of the stretches the preview played late, asked for when not made
 *                                yet (preview-cache.mjs); `action` retry, clear, cancel or pause
 *   projects/<p>/exports[/…]     its exports (exports.mjs): GET (`view` queue, captions, project, settings, else all),
 *                                POST one or `{ jobs }`; DELETE exports/<id>; POST exports/<id>/reveal or open. Each
 *                                change of one is told its pages as `{ type: 'export', job }` (the film library's event)
 *   projects/<p>/community[/…]   the film as it would be shared with the Community (GET), its render for that (POST
 *                                render: a video into the project's folder) and sharing it (POST share → { job })
 *   projects/<p>/cover/frame     POST { ms }: the project's cover made of the film at that moment
 *   projects/<p>/mix-loudness    POST { sounds, duration }: how loud the film's sound is as mixed
 *   projects/<p>/assist/preview  POST { baseRev, fps, filmMs, clip, trackIndex }: a controlled silent overlay planned
 *                                from the film as it is now, with the candidate and the protection verdict; writes nothing
 *   projects/<p>/assist/state    GET or PUT: the last controlled edit's state, kept with the project for reopening
 *   projects/<p>/bring           POST { from, clip }: a clip of another project brought in with the files it needs
 *   projects/<p>/covers[/…]      the film's covers, each a film of one frame under covers/: GET → { covers, main,
 *                                looks, made }; POST to make one (from a moment of the film, a picture, a color, a look
 *                                or another cover); `open` (to edit, as a compound clip's film), `frame`, `look`,
 *                                `picture` (given another), `main` (made the film's own), `restore` and `discard` (a
 *                                design cancelled), `draw` (drawn as pictures, into a folder or the exports folder)
 *
 * Beside them, the hooks Editor reads of it (plugin-hooks.mjs): `opened`, `played`, `created`, `notes`, `poster` (its
 * card's picture when the project has no cover of its own), `derive` (what Editor works out of a page or a compound
 * clip's film as media), `close`, `repoint` and `written` (a file moved, files written for the person), `pages`
 * (what it serves of the projects on their origin), and `history` and `watch` (history.mjs, watch.mjs).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { access, mkdir, readdir, rename, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  COVERS, EditError, FILM_FILE, FRAME_RATES, changeProjectFilm, clipTag, compoundOuter, configurePersonEdits, editProjectFilm, filesWritten, isPage, noteFor, noteSaid,
  patchProjectSettings, readPartFilm, readProjectFilm, readProjectSettings, settleProjectFilm, writePartFilm,
} from './lib/film-core.mjs';
import {
  CoverFilmError, ExportError, FILM_PAGE, clearMainCover, FILM_PAGES, PageFactsError, PageFrameError, SavedError, bringClip, cancelPreviews, clipFiles, fitTaken, saveClip, saveGroup, captionRoutes, closePageFrames, nestedFilmSrc,
  compoundSound, createExports, currentRender, draftApps, exportCapabilities, exportedVideos, filmFirstFrame, filmPoster, filmShareable, filmStageOf, mixLoudness, mixedWaveform, pageClipLook, pageFacts,
  pageFrame, prepareFilmPlayback, projectSizes, putRender, renderClash, renderLength, sameAsListed, sharedFilmOf, startFilmEdit, startFilmShare, captionTrackRoutes, clearPreviews, coverFolder, coverFrame, coverLook, coverLooks, coverPeek, coverPicture,
  discardCover, healCover, drawCover, drawCovers, ensurePreviews, knownLate, listCovers, mainCover, mainCoverPicture, madeCoverPictures, makeCover, pausePreviews, restoreCover,
  retryPreviews, setMainCover, sharpenCovers, transitionPageRoutes, warmCovers, warmFilmPoster, writeSubtitleStyle,
} from './lib/film-server.mjs';
import {
  COVER_FRAME_W, CoverError, HttpError, exportsRoot, keepAside, listProjects, openProject, projectById, readCover, reveal, servable, setCover, trashFile,
} from 'bobbyfilm/plugin-server';
import { exportsForReview, recordFinished, flushExportHistory, reviewFile } from './server/export-history.mjs';
import { screeningRoute } from './server/screening.mjs';
import { createBatches, freeSpaceOf } from './server/batches.mjs';
import { previewAssist, assetResolverFor } from './server/assist-preview.mjs';
import { previewRefine, confirmRefine, appliedRefineReceipt, retryRefine, REFINE_SCOPES, REFINE_CAPABILITIES } from './server/assist-refine.mjs';
import { commitOnce } from './server/assist-plan.mjs';
import { readAssistState, writeAssistState } from './server/assist-state.mjs';
/* Batches 2-6: one production entry for the pure decision modules; names are allow-listed inside the bridge. */
import { names as capabilityNames, invoke as invokeCapability } from './server/capability-bridge.mjs';
import { APPLYABLE, clipsOf, planApply } from './server/capability-apply.mjs';
import { autoDuckingRoute } from './server/auto-ducking.mjs';
import { autoColorRoute } from './server/auto-color-apply.mjs';
import { clipEffectsRoute } from './server/clip-effects-apply.mjs';
import { productResearchRoute } from './server/product-research.mjs';
import { createBatchRefine } from './server/batch-refine.mjs';
import { createRefineWrites } from './server/assist-refine-writes.mjs';
import { openShare as openLanShare } from './server/lan-share.mjs';
import { noteExported } from './server/exported.mjs';
import { exportVolumeSpace } from './server/export-volume.mjs';
import { readMarkers, writeMarkers } from './markers.mjs';
import { RULE_VERSION, collect as collectReview, outputHash as reviewHash, frameJpeg as reviewFrameJpeg, readTextInputs as reviewTextInputs } from './server/review.mjs';
import { checkSound as reviewSoundDetail } from './server/sound-detail.mjs';
import { serveOutputMedia as reviewServeMedia } from './server/review-media.mjs';
import { timeMapping as reviewTimeMapping } from './server/review-mapping.mjs';
import { linkFindings as reviewLinkFindings } from './server/review-link.mjs';
import { readReviews, reportsOf, saveReport, reviewFor, markOnLive, appendFindings } from './server/review-store.mjs';
import { scanOutputForReview } from './server/delivery-review.mjs';
import { readVtt as reviewReadVtt } from 'bobbyfilm/kernel/webvtt';
import { TIMELINES, TimelineError, createTimeline, deleteTimeline, listTimelines, makeMainTimeline, orderTimelines, renameTimeline, timelineEntries, timelineOuter } from './server/timelines.mjs';
import { designedCoverFrame, retryFilmFrames } from './server/pageframes.mjs';
import { checkFilm, remixCheckState } from './server/remix-check.mjs';

export { history } from './history.mjs';
export { watch } from './watch.mjs';

/* the person's edits of the film, kept over an agent's write, are kept aside in the project's version history too, so
   they can be told back (person-edits.mjs) */
configurePersonEdits({ keep: keepAside });

/** The timelines of a project, each with the id of the project it opens as. */
async function timelinesOf(/** @type {any} */ root) {
  const list = await listTimelines(root);
  const idOf = async (/** @type {string} */ path) => {
    const id = (await import('node:fs/promises').then((m) => m.readFile(join(path, '.bobbyfilm', 'id'), 'utf8').catch(() => ''))).trim();
    const known = id ? await projectById(id).catch(() => null) : null;
    return known && resolve(known.path) === resolve(path) ? id : (await openProject(path, { create: false })).id;
  };
  return Promise.all(list.map(async (t) => ({ ...t, id: await idOf(t.folder ? join(root, t.folder) : root) })));
}
async function timelineCall(/** @type {any} */ act) {
  try { return await act(); } catch (e) {
    if (e instanceof TimelineError) throw new HttpError(e.status, e.message);
    throw e;
  }
}


/**
 * Each use of a media file the film plays (plugin-hooks.mjs `played`): each clip's file, as a path in the project, and
 * the stretch of it the clip plays (its `#t=`), seconds, when it is not all.
 * @param {string} root @returns {Promise<{ path: string, time: [number, number] | null }[]>}
 */
export async function played(root) {
  const film = await readProjectFilm(root).catch(() => null);
  const out = [];
  for (const track of /** @type {{ clips: { src: unknown, time?: number[] }[] }[]} */ (film?.doc?.tracks ?? [])) {
    for (const clip of track.clips) {
      let path = String(clip.src).split(/[?#]/)[0].replace(/^(?:\.\/)+/, '');
      try { path = decodeURIComponent(path); } catch { /* as written */ }
      if (!path) continue;
      const time = clip.time?.length === 2 && clip.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([clip.time[0], clip.time[1]]) : null;
      out.push({ path, time });
    }
  }
  return out;
}

/**
 * A project made new (plugin-hooks.mjs `created`): it starts in the subtitle look this person used last (the page
 * remembers it), written before its first version, so the project, its exports and Editor agree. An opened project
 * keeps its own, or the default (#286).
 * @param {string} root @param {{ subtitleStyle?: unknown }} asked
 */
export async function created(root, asked) {
  if (asked?.subtitleStyle && typeof asked.subtitleStyle === 'object') {
    await writeSubtitleStyle(root, asked.subtitleStyle).catch(() => { /* the film still opens, in the default look */ });
  }
}

/**
 * What Saved keeps of the film (plugin-hooks.mjs `saving`): a clip, or clips together as they are laid out, with every
 * file they need and the @keyframes they play (saved-clips.mjs).
 */
export const saving = { clip: saveClip, group: saveGroup };

/** The files a page of the project needs, read as the film would read it (plugin-hooks.mjs `needs`). @param {string} root @param {string} path */
export const needs = (root, path) => clipFiles(root, { src: path });

/** Saved taken into a film: the @keyframes it plays get names free there (plugin-hooks.mjs `taken`). */
export const taken = fitTaken;

/**
 * How a thing of the library taken into the project is used in the film (plugin-hooks.mjs `using`, `bobbyfilm get
 * <verb> --take`): the clip to write in bobbyfilm.html, a sound on a sound track (`music`: a bed under a voice), anything else
 * on a track above what it goes over.
 * @param {string} _root @param {{ path: string } | { clip: Record<string, unknown> & { src: string } }} taken @param {{ music?: boolean }} o
 * @returns {string[]}
 */
export function using(_root, taken, { music = false } = {}) {
  if ('path' in taken) return [`In bobbyfilm.html, on a sound track: ${clipTag(/** @type {any} */ ({ src: taken.path }))}${music ? '   (a bed under a voice: volume="0.3")' : ''}`];
  return ['In bobbyfilm.html, on a track above what it goes over:', `  ${clipTag(/** @type {any} */ (taken.clip))}`];
}

/** What the person did to the film by hand since an agent last wrote, told to that agent at its next message (person-edits.mjs). */
export const notes = { for: noteFor, said: noteSaid };

/** A page drawn for a frame or its facts refused: one not there is 404, one that cannot be drawn 422. @param {unknown} e @returns {never} */
const drawRefused = (e) => {
  throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(/** @type {Error} */ (e)?.message ?? e));
};
/**
 * A page's facts refused: as a frame of it is, and with the project's files it asked for that are not there
 * (`missing`), which the editor names on the page's clips. @param {unknown} e @returns {never}
 */
const factsRefused = (e) => {
  if (e instanceof PageFactsError) throw new HttpError(422, e.message, { missing: e.missing, ...(e.facts ? { facts: e.facts } : {}) });
  drawRefused(e);
};

/** The cover selected in the editor, at the revision of its design. @param {string} root */
export async function projectCover(root) {
  const covers = await listCovers(root);
  if (!covers.length) return null;
  const main = await mainCover(root, covers);
  const cover = covers.find((c) => c.folder === main);
  if (!cover) return null;
  return {
    version: `${cover.folder}:${cover.changed}`,
    draw: (/** @type {string} */ folder) => designedCoverFrame(root, folder, `${cover.folder}/${FILM_FILE}`),
  };
}

/**
 * The picture on the project's card when it has no cover of its own (plugin-hooks.mjs `poster`): the film's middle
 * frame; null while its first one is being drawn; undefined when the film has nothing in it yet (its card shows its own
 * face, not a black frame).
 * @param {string} root @param {string} folder where its files are served @returns {Promise<Buffer | null | undefined>}
 */
export async function poster(root, folder) {
  const { doc } = await readProjectFilm(root);
  if (!doc?.tracks.some((t) => t.clips.length)) return undefined;
  return (await filmPoster(root, folder).catch(drawRefused)) ?? null;
}

/**
 * What Editor works out of a media file the film knows how to (plugin-hooks.mjs `derive`): a web page's length and size
 * (`probe`) and its frames (`poster`, drawn clear; `frame`, on black, a page clip's with the person's changes in it,
 * `clip` its id), drawn as an export draws them; a compound clip's film's sound as one wave (`wave`). Null: Editor's own.
 * @param {string} root
 * `look`: a clip's changes to draw a page with, when it is no clip of the film (a saved clip's picture).
 * @param {{ what: string | null, path: string, folder: string, folderOf: (root: string) => string, params: URLSearchParams,
 *   look?: { overrides: unknown[] | null, size: { w: number, h: number } | null } }} ask
 * @returns {Promise<{ json: unknown } | { picture: Buffer, changing: boolean } | null>}
 */
export async function derive(root, { what, path: at, folder, folderOf, params, look: given }) {
  if (what === 'probe' && isPage(at)) return { json: await pageFacts(root, folder, at).catch(factsRefused) };
  if (what === 'wave' && nestedFilmSrc(at)) {
    const outerRoot = compoundOuter(root);
    const outer = new URL(folderOf(outerRoot));
    const { duration, sounds } = await compoundSound(root, folder, at, params.get('v') ?? '').catch(drawRefused);
    if (duration == null) return { json: { duration: 0, peaks: [] } };
    /* the preview names sounds on its own origin: only the files that origin serves for this project */
    const local = sounds.flatMap((/** @type {{ src: string }} */ sound) => {
      const source = new URL(sound.src, folder);
      if (source.origin !== outer.origin || !source.pathname.startsWith(outer.pathname)) return [];
      const path = source.pathname.slice(outer.pathname.length);
      return path && servable(outerRoot, decodeURIComponent(path)) ? [{ ...sound, src: `/${path}` }] : [];
    });
    return { json: await mixedWaveform(outerRoot, /** @type {any} */ (local), duration) };
  }
  if (isPage(at) && (what === 'poster' || what === 'frame')) {
    const clipId = what === 'frame' ? params.get('clip') : null;
    const look = given ?? (clipId ? await pageClipLook(root, clipId) : null);
    const picture = await pageFrame(root, folder, at, what === 'poster' ? -1 : Number(params.get('ms')), what === 'poster' ? 480 : Number(params.get('w')),
      /** @type {object[] | null} */ (look?.overrides ?? null), look?.size ?? null, what === 'poster').catch(drawRefused);
    return { picture, changing: true };
  }
  return null;
}

/** @type {ReturnType<typeof createExports> | null} the film's exports, once its routes are made */
let exportQueue = null;
/** @type {ReturnType<typeof createBatches> | null} batches of exports, saved under the app's user data folder */
let batchQueue = null;
/** @type {Map<string, string>} each project's folder by its id, for the pages told of its exports */
const exportRoots = new Map();
/** @type {Map<string, { close: () => void }>} phone shares by job id, closed when replaced or Editor stops */
const phoneShares = new Map();
/** Stop a job's phone share, if one is open. */
function closePhoneShare(/** @type {any} */ id) {
  const share = phoneShares.get(id);
  if (share) { share.close(); phoneShares.delete(id); }
}

/**
 * An export queued or running (plugin-hooks.mjs `busy`), in the project with id `id` or any: Editor is not stopped,
 * updated, nor the project renamed meanwhile.
 * @param {string} [id]
 */
export function busy(id) {
  const running = id == null ? exportQueue?.busy() : exportQueue?.list(id).some((job) => job.status === 'waiting' || job.status === 'running');
  return running ? { error: id == null ? 'an export is running' : 'An export is queued or running', code: id == null ? 'exporting' : 'export-running' } : null;
}

/** A project renamed (plugin-hooks.mjs `moved`): its exports' pages are told in its new folder. @param {string} id @param {string} path */
export function moved(id, path) {
  if (exportRoots.has(id)) exportRoots.set(id, path);
}

/**
 * A file of the project moved (plugin-hooks.mjs `repoint`): the film's clips whose src is `from`, or inside the folder
 * `from`, point at `to`, as any edit of Editor's (after a write of an agent's is merged, and kept over the next one).
 * How many moved.
 * @param {string} root @param {string} from @param {string} to
 */
export async function repoint(root, from, to) {
  const done = await changeProjectFilm(root, (value, film) => {
    if (!film.value) return null;
    let moved = 0;
    for (const track of value.tracks) {
      for (const clip of track.clips) {
        if (clip.src === from) { clip.src = to; moved++; }
        else if (clip.src.startsWith(`${from}/`)) { clip.src = to + clip.src.slice(from.length); moved++; }
      }
    }
    return moved ? { value, moved } : null;
  });
  return done?.moved ?? 0;
}

/**
 * Editor wrote files of the project for the person (plugin-hooks.mjs `written`): kept as the person's edits, so an
 * agent's later write of them is merged over theirs, never in their place (person-edits.mjs filesWritten).
 * @param {string} root @param {Record<string, string | Buffer | null>} before @param {Record<string, string | Buffer | null>} after @param {{ undo?: boolean }} [o]
 */
export const written = (root, before, after, o) => filesWritten(root, before, after, o);

/**
 * What the film serves of the projects on their origin beside their files (editor/server/pages.mjs PageSource): the
 * film's clock and Editor's bridge in their pages, an empty film where there is none yet, heavy footage from its proxies
 * and the preview's renders. The module of its page source, made in the origin's thread.
 */
export const pages = FILM_PAGES;

/** Editor stops: a running export stops (its half-made files go first), and the preview's renders and the pages drawn for frames. */
export async function close() {
  const exporting = exportQueue?.stopAll();
  for (const share of phoneShares.values()) share.close();
  phoneShares.clear();
  for (const project of await listProjects().catch(() => [])) cancelPreviews(project.path);
  await closePageFrames();
  await exporting;
  await flushExportHistory();
  /* whatever the stop interrupted stays waiting in the saved queue for the next launch */
  await batchQueue?.settleShutdown();
}

/**
 * What a project's page is given of its film as it opens (plugin-hooks.mjs `opened`): the film as it reads now, the
 * person's edits kept over an agent's write (film.mjs settleProjectFilm: text, rev, value, doc, problems); `filmMissing`
 * when bobbyfilm.html is not there (read as an empty film, see watch.mjs `film-missing`); `outer`, the project a compound
 * clip's or a cover's film is part of, which its editor goes back to. A film with clips gets its poster drawn ahead, so
 * its card in the projects list has a picture before the list first shows it.
 * @param {string} root @param {{ folder: string }} context
 */
export async function opened(root, { folder }) {
  const film = await settleProjectFilm(root);
  if (film.doc?.tracks.some((t) => t.clips.length)) warmFilmPoster(root, folder);
  const outer = await outerOf(root);
  const missing = !statSync(join(root, FILM_FILE), { throwIfNoEntry: false })?.isFile();
  return { ...film, ...(missing ? { filmMissing: true } : {}), ...(outer ? { outer } : {}) };
}

/** The project a compound clip's or a cover's film (its folder `path`) is part of, the one right around it; null for one that is none's. @param {string} path */
async function outerOf(path) {
  if (compoundOuter(path) === resolve(path)) return null;
  const around = dirname(dirname(resolve(path)));
  const found = await openProject(around, { create: false }).catch(() => null);
  const kind = basename(dirname(resolve(path))) === COVERS ? 'cover' : 'part';
  return found ? { id: found.id, name: found.name ?? basename(around), folder: basename(resolve(path)), kind } : null;
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What a cover's route is asked.
 * @typedef {{ folder?: unknown, folders?: unknown, at?: unknown, still?: unknown, picture?: unknown, color?: unknown, look?: unknown, name?: unknown, stage?: unknown, from?: unknown, format?: unknown, reveal?: unknown, text?: unknown }} CoverAsk
 */

/** @param {import('bobbyfilm/plugin-server').PluginEditor} editor @returns {Record<string, import('bobbyfilm/plugin-server').PluginHandler>} */
export default (editor) => {
  const snapshots = createRefineWrites(editor.HttpError);
  const root = async (/** @type {string} */ id) => (await editor.project(id)).path;
  /** A cover's route: its refusals (covers.mjs CoverFilmError) as the HTTP errors they are. */
  const cover = (/** @type {(at: string, ask: CoverAsk, id: string) => Promise<unknown>} */ answer) =>
    /** @type {import('bobbyfilm/plugin-server').PluginHandler} */ (async ({ req, params }) => {
      const at = await root(params.project);
      const ask = /** @type {CoverAsk} */ (await editor.readJson(req));
      try {
        return await answer(at, ask, params.project);
      } catch (e) {
        if (e instanceof CoverFilmError) throw new editor.HttpError(e.status, e.message);
        throw e;
      }
    });
  /**
   * Routes a module of the film's answers itself (`rest`: the path under the project, as Editor's server gave it):
   * each method's, the path's first part and any after it.
   * @param {string} first @param {string[]} methods
   * @param {(req: import('bobbyfilm/plugin-server').Req, res: import('bobbyfilm/plugin-server').Res, at: string, rest: string, url: URL, projectId: string) => Promise<boolean>} answer
   */
  const answered = (first, methods, answer) => Object.fromEntries(methods.map((method) => [`${method} /projects/:project/${first}/*`,
    /** @type {import('bobbyfilm/plugin-server').PluginHandler} */ (async ({ req, res, params, url }) => {
      const at = await root(params.project);
      if (!(await answer(req, res, at, params['*'] ? `${first}/${params['*']}` : first, url, params.project))) throw new editor.HttpError(404, 'no such API');
    })]));
  const translate = (/** @type {string} */ at) => editor.translator(at);
  /** Previous renders held aside while a new one is made, so a failed render restores what was there before. */
  const RENDER_ASIDE = '.bobbyfilm-render-aside-';
  /** @type {Map<string, { root: string, aside: string }>} */
  const rendersAside = new Map();
  const settleRenderAside = async (/** @type {any} */ job) => {
    const kept = rendersAside.get(job.id);
    if (!kept || job.status === 'waiting' || job.status === 'running') return false;
    rendersAside.delete(job.id);
    await settleAside(kept.root, kept.aside, job.status === 'done');
    return true;
  };
  const exports = exportQueue = createExports({ onChange: (job) => {
    batchQueue?.jobChanged(job);
    const at = exportRoots.get(job.project);
    if (at) recordFinished(at, job);
    /* a failed or cancelled community render restores the previous delivered video BEFORE listeners are told it
       ended: otherwise a listener that sees `failed` can check the project folder and find the old render missing */
    if (rendersAside.has(job.id) && job.status !== 'waiting' && job.status !== 'running') {
      void settleRenderAside(job).then(() => { if (at) editor.emit(at, { type: 'export', job }); });
      return;
    }
    if (at) editor.emit(at, { type: 'export', job });
  } });
  const batches = batchQueue = createBatches({
    exports,
    projectOf: async (id) => { try { return await editor.project(id, { discover: true }); } catch { return null; } },
  });
  void batches.ready();
  /** A batch as the window reads it: the saved tasks, with a running task's live progress from the engine. @param {any} batch */
  const batchView = (batch) => ({
    id: batch.id, createdAt: batch.createdAt, updatedAt: batch.updatedAt, folder: batch.folder, preset: batch.preset,
    tasks: batch.tasks.map((/** @type {any} */ task) => {
      const live = task.status === 'running' && task.attempt?.jobId
        ? exports.list(task.project.id).find((job) => job.id === task.attempt.jobId) : undefined;
      return {
        taskId: task.taskId, project: task.project, status: task.status, reason: task.reason ?? null, error: task.error ?? null,
        lastError: task.lastError ?? null, fingerprint: task.fingerprint, fps: task.fps, estimateBytes: task.estimateBytes,
        durationSec: task.durationSec, targetPath: task.targetPath ?? null, target: task.target ?? null,
        outputs: task.outputs, bytes: task.bytes ?? null, queuedAt: task.queuedAt, startedAt: task.startedAt,
        finishedAt: task.finishedAt, elapsedMs: task.elapsedMs, attempts: task.attempts,
        ...(live ? { live: { status: live.status, progress: live.progress, phase: live.phase, framesDone: live.framesDone, framesTotal: live.framesTotal, etaMs: live.etaMs } } : {}),
      };
    }),
  });
  /** A batch's refusal as the HTTP error it is. @param {() => Promise<any>} run */
  const batching = async (run) => {
    await batches.ready();
    try { return await run(); } catch (e) {
      if (/** @type {any} */ (e)?.status >= 400 && /** @type {any} */ (e)?.status < 600 && /** @type {any} */ (e)?.code) {
        throw new editor.HttpError(/** @type {any} */ (e).status, /** @type {any} */ (e).message, { code: /** @type {any} */ (e).code });
      }
      throw e;
    }
  };
  /** An export's refusal (exports.mjs ExportError) as the HTTP error it is. @param {() => unknown} run */
  const exporting = async (run) => {
    try { return await run(); } catch (e) {
      if (e instanceof ExportError) throw new editor.HttpError(e.status, e.message, e.code ? { code: e.code } : {});
      throw e;
    }
  };
  /**
   * A render kept aside while the next was made (in `aside`, a hidden folder of the project at `root`), once that
   * export ended: made, it goes to the trash under its own name; stopped or failed (what that export began is gone by
   * then), it is put back where it was, unless something else is there now. The folder goes once it is empty.
   * @param {string} root @param {string} aside @param {boolean} made
   */
  const settleAside = async (root, aside, made) => {
    for (const file of await readdir(join(root, aside)).catch(() => /** @type {string[]} */ ([]))) {
      if (!made && !existsSync(join(root, file))) await rename(join(root, aside, file), join(root, file)).catch(() => {});
      else await trashFile(root, `${aside}/${file}`).catch(() => {});
    }
    await rmdir(join(root, aside)).catch(() => {});
  };
  /**
   * The film's render made for the Community: a video export into the project's own folder under its folder's name, as
   * `bobbyfilm film render` writes it, which its page there plays. The render it had is kept aside meanwhile (an export
   * never writes over a file, it would take another name): the new one made, it goes to the trash; the export stopped
   * (Publish's Cancel, River, 2026-12-06: the export made to publish can be cancelled) or failed, it is put back, so a film is never left
   * without the render it had. One kept aside by a Editor that stopped before its export ended is put back first. It is
   * made as any video export is, its caption tracks drawn in its picture as they show: what the Community plays is that
   * file and nothing beside it (River, 2026-12-10: "it is what was exported, just a plain video file"). Answers the
   * export.
   * @param {{ id: string, path: string }} project
   */
  const communityRender = async (project) => {
    /* a clip of the film named as its render is written would be moved aside and written over: refused */
    const clash = await renderClash(project.path);
    if (clash) throw new editor.HttpError(409, `${clash} is a clip of the film named as its render is written. Rename it first.`, { code: 'render-name', item: clash });
    const name = basename(project.path);
    const kept = new Set([...rendersAside.values()].filter((k) => k.root === project.path).map((k) => k.aside));
    for (const left of await readdir(project.path).catch(() => /** @type {string[]} */ ([]))) {
      if (left.startsWith(RENDER_ASIDE) && !kept.has(left)) await settleAside(project.path, left, false);
    }
    const aside = `${RENDER_ASIDE}${Date.now()}`;
    for (const ext of ['mp4', 'webm', 'mov', 'm4v']) {
      if (!existsSync(join(project.path, `${name}.${ext}`))) continue;
      await mkdir(join(project.path, aside), { recursive: true });
      await rename(join(project.path, `${name}.${ext}`), join(project.path, aside, `${name}.${ext}`));
    }
    exportRoots.set(project.id, project.path);
    const blur = (await readProjectSettings(project.path)).motionBlur;
    const ask = { kind: 'video', name, ...(blur?.enabled ? { samples: blur.samples, shutter: blur.shutter } : {}) };
    try {
      return await /** @type {Promise<{ id: string }>} */ (exporting(async () => {
        const [job] = await exports.submit(/** @type {any} */ (project), { jobs: [ask], folder: project.path }, {}, { single: true, allowIndexPage: true });
        if (existsSync(join(project.path, aside))) {
          rendersAside.set(job.id, { root: project.path, aside });
          /* one that ended as it was asked for: its end is not told again */
          if (job.status !== 'waiting' && job.status !== 'running') { rendersAside.delete(job.id); await settleAside(project.path, aside, job.status === 'done'); }
        }
        return job;
      }));
    } catch (e) {
      /* no export began: the render it had stays */
      await settleAside(project.path, aside, false);
      throw e;
    }
  };
  /** The project's motion blur, as each video export of it samples by. @param {string} at */
  const withBlur = async (at) => {
    const blur = (await readProjectSettings(at)).motionBlur;
    return (/** @type {any} */ ask) => (blur?.enabled && ask?.kind === 'video' && !ask.clip && ask.samples === undefined
      ? { ...ask, samples: blur.samples, shutter: ask.shutter ?? blur.shutter }
      : ask);
  };
  /** @type {Map<string, Promise<{ export: any }>>} failed exports being asked again, by their id */
  const askingAgain = new Map();
  /**
   * Exports of `project` queued as `body` asks (`{ jobs: [ask…], folder? }` → `{ exports }`; one ask → `{ export }`).
   * @param {{ id: string, name: string, path: string }} project @param {any} body
   */
  const queueExports = async (project, body) => {
    exportRoots.set(project.id, project.path);
    /* the film exported: there is none yet (the project itself, its folder, is still exported) */
    /** @type {unknown[]} */
    const kinds = (body && typeof body === 'object' && Array.isArray(body.jobs) ? body.jobs : [body]).map((/** @type {any} */ ask) => ask?.kind);
    if (kinds.some((kind) => kind !== 'project') && !await access(join(project.path, FILM_FILE)).then(() => true, () => false)) throw new editor.HttpError(409, 'This project has no film yet: start one in the edit.', { code: 'no-film' });
    const withSampling = await withBlur(project.path);
    /* an editing project of several timelines (an nle ask's `timelines`): the project's every one, each with the id
       it is opened as, named as its tab is (the main one, never named, as the project), and the project's name */
    const several = Array.isArray(body?.jobs) && body.jobs.some((/** @type {any} */ ask) => ask?.kind === 'nle' && Array.isArray(ask.timelines));
    const outer = several ? timelineOuter(project.path) : null;
    const outerName = outer ? (await outerOf(project.path))?.name ?? project.name : undefined;
    const timelines = outer ? (await timelinesOf(outer)).map((t) => ({ id: t.id, path: t.folder ? join(outer, t.folder) : outer, folder: t.folder,
      name: t.name || /** @type {string} */ (outerName) })) : undefined;
    return exporting(async () => {
      /* several at once: `{ jobs: [ask…], folder? }` → `{ exports }`; one: the ask itself → `{ export }` */
      if (body && typeof body === 'object' && 'jobs' in body) {
        const request = Array.isArray(body.jobs) ? { ...body, jobs: body.jobs.map(withSampling) } : body;
        return { exports: await exports.submit(project, request, timelines ? { timelines, name: outerName } : {}) };
      }
      const [job] = await exports.submit(project, { jobs: [withSampling(body)] }, {}, { single: true });
      return { export: job };
    });
  };
  // Only the server-built, revision-bound color candidate can enter the temporary preview queue.
  const batchRefine = createBatchRefine(editor, snapshots, async ({ project, rev, candidate, range, frameMs, signal }) => {
    /** @param {string} [timeline] */
    const frame = async (timeline) => {
      let b64 = '';
      await exports.selectionPreview(project, { kind: 'video', range, shortEdge: 360 }, rev, signal, async file => {
        const jpeg = await reviewFrameJpeg(file, frameMs, 360);
        if (jpeg) b64 = jpeg.toString('base64');
      }, timeline);
      if (!b64) throw new editor.HttpError(422, 'No comparison frame');
      return b64;
    };
    return { before: await frame(), after: await frame(candidate) };
  });
  return {
    'POST /batch-refine/state': async ({ req }) => batchRefine.state(await editor.readJson(req)),
    'POST /batch-refine/preview': async ({ req, res }) => {
      const controller = new AbortController();
      const disconnect = () => { if (!res.writableFinished) controller.abort(); };
      res.once('close', disconnect);
      try { return await batchRefine.preview(await editor.readJson(req), controller.signal); }
      finally { res.off('close', disconnect); }
    },
    'POST /batch-refine/confirm': async ({ req, res }) => {
      const controller = new AbortController();
      const disconnect = () => { if (!res.writableFinished) controller.abort(); };
      res.once('close', disconnect);
      try { return await batchRefine.confirm(await editor.readJson(req), controller.signal); }
      finally { res.off('close', disconnect); }
    },
    'POST /batch-refine/cancel': async ({ req }) => batchRefine.cancel(await editor.readJson(req)),
    'POST /batch-refine/undo': async ({ req }) => batchRefine.undo(await editor.readJson(req)),
    /* exports (what one asks: see exports.mjs). GET also says where they go by default, what this machine encodes and
       how many subtitle cues the film has (the subtitle choices need some), and how big the project and its parts are */
    /* batches (batches.mjs): a whole list of exports saved first, then run one at a time by the queue above */
    'GET /batches': ({ url }) => batching(async () => {
      const only = url.searchParams.get('active');
      const all = batches.listBatches().filter((b) => !only || b.tasks.some((t) => t.status === 'waiting' || t.status === 'running' || t.status === 'blocked'));
      return { batches: all.slice(0, 30).map(batchView) };
    }),
    'POST /batches': ({ req }) => batching(async () => {
      const body = /** @type {any} */ (await editor.readJson(req));
      const folder = typeof body?.folder === 'string' && body.folder.trim() ? body.folder : exportsRoot();
      return { batch: batchView(await batches.createBatch({ ...body, folder })) };
    }),
    'GET /batches/:batch': ({ params }) => batching(async () => ({ batch: batchView(batches.getBatch(params.batch)) })),
    'POST /batches/:batch/retry': ({ params }) => batching(async () => {
      const done = await batches.retryFailed(params.batch);
      return { retried: done.retried, batch: batchView(done.batch) };
    }),
    'POST /batches/:batch/retry-blocked': ({ params }) => batching(async () => {
      const done = await batches.retryBlocked(params.batch);
      return { released: done.released, batch: batchView(done.batch) };
    }),
    'POST /batches/:batch/tasks/:task/retry': ({ params }) => batching(async () => ({ batch: batchView(await batches.retryTask(params.batch, params.task)) })),
    'POST /batches/:batch/tasks/:task/cancel': ({ params }) => batching(async () => ({ batch: batchView(await batches.cancelTask(params.batch, params.task)) })),
    'POST /batches/:batch/tasks/:task/rebase': ({ params }) => batching(async () => ({ batch: batchView(await batches.rebaseTask(params.batch, params.task)) })),
    /* another destination folder for what still waits here (a full drive left for one with room) */
    'PATCH /batches/:batch': ({ req, params }) => batching(async () => {
      const body = /** @type {any} */ (await editor.readJson(req));
      return { batch: batchView(await batches.setFolder(params.batch, body?.folder)) };
    }),
    'GET /projects/:project/exports': async ({ params, url }) => {
      const project = await editor.project(params.project);
      const view = url.searchParams.get('view');
      if (view === 'queue') return { exports: exports.list(project.id) };
      if (view === 'history') return { exports: await exportsForReview(project.id,project.path,exports.list(project.id)) };
      if (view === 'captions') return await exports.captionInfo(project.path);
      if (view === 'project') return await projectSizes(project.path);
      if (view === 'space') {
        const folder = url.searchParams.get('folder')?.trim() || exportsRoot();
        const free = await freeSpaceOf(folder);
        return { folder, volume: free.volume, freeBytes: free.ok ? free.freeBytes : null, totalBytes: free.ok ? free.totalBytes : null, lowAPFS: false };
      }
      const settings = async () => ({ folder: exportsRoot(), can: await exportCapabilities(), drafts: draftApps() });
      if (view === 'settings') return await settings();
      const [config, captions, sizes] = await Promise.all([settings(), exports.captionInfo(project.path), projectSizes(project.path)]);
      return { exports: exports.list(project.id), ...config, ...captions, project: sizes };
    },
    'POST /projects/:project/export-preview': async ({ req, res, params }) => {
      const abort = new AbortController();
      const disconnect = () => { if (!res.writableFinished) abort.abort(); };
      res.once('close', disconnect);
      try {
        const project = await editor.project(params.project);
        const body = /** @type {any} */ (await editor.readJson(req));
        const sample = await withBlur(project.path);
        await exporting(() => exports.selectionPreview(project, sample(body?.video), body?.filmRev, abort.signal, async (file) => {
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': statSync(file).size, 'Cache-Control': 'no-store' });
          await pipeline(createReadStream(file), res, { signal: abort.signal });
        }));
      } finally { res.off('close', disconnect); }
    },
    'POST /projects/:project/exports': async ({ req, params }) => queueExports(await editor.project(params.project), /** @type {any} */ (await editor.readJson(req))),
    /* a failed export asked again as it was, to the same folder under the same name: it goes on from the parts it
       finished. Asked again while that is being queued, or after, the export it was asked again as */
    'POST /projects/:project/exports/:id/again': async ({ params }) => {
      const project = await editor.project(params.project);
      const asked = exports.againAsk(project.id, params.id);
      if (!asked) throw new editor.HttpError(404, 'that export can no longer be asked again');
      const known = asked.againAs ? exports.list(project.id).find((j) => j.id === asked.againAs) : undefined;
      if (known) return { export: known };
      let queuing = askingAgain.get(params.id);
      if (!queuing) {
        queuing = queueExports(project, { jobs: [asked.ask], folder: asked.folder }).then((r) => {
          const job = /** @type {any} */ (r).exports[0];
          exports.askedAgain(params.id, job.id);
          return { export: job };
        }).finally(() => askingAgain.delete(params.id));
        askingAgain.set(params.id, queuing);
      }
      return queuing;
    },
    'DELETE /projects/:project/exports/:id': async ({ params }) => {
      const project = await editor.project(params.project);
      if (exports.list(project.id).some((j) => j.id === params.id)) exports.cancel(params.id);
      return {};
    },
    /* a finished export, shown where it is on the person's computer, or opened in its app */
    ...Object.fromEntries(['reveal', 'open'].map((how) => [`POST /projects/:project/exports/:id/${how}`,
      /** @type {import('bobbyfilm/plugin-server').PluginHandler} */ (async ({ params }) => {
        const project = await editor.project(params.project);
        const file = exports.list(project.id).find((j) => j.id === params.id)?.outputs[0];
        if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export is not there any more');
        if (how === 'reveal') reveal(file);
        else editor.open(file);
        return {};
      })])),
    /* show a finished export on a phone on the same Wi-Fi: a short-lived, one-file server on all interfaces.
       POST opens (returns the LAN url and the addresses it could use); DELETE closes it. */
    'POST /projects/:project/exports/:id/share': async ({ params }) => {
      const project = await editor.project(params.project);
      const job = exports.list(project.id).find((j) => j.id === params.id);
      const file = job?.outputs?.[0];
      if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export is not there any more');
      closePhoneShare(params.id);
      try {
        const share = await openLanShare({ file, name: file.split(/[\\/]/).pop() });
        phoneShares.set(params.id, share);
        return { url: share.url, addresses: share.addresses, port: share.port };
      } catch (e) {
        throw new editor.HttpError(500, e instanceof Error ? e.message : String(e));
      }
    },
    'DELETE /projects/:project/exports/:id/share': async ({ params }) => {
      closePhoneShare(params.id);
      return {};
    },
    /* the project as a film to share with the Community (community-share.mjs): what each part of it holds and what
       stands in the way (GET `community`), and sharing it in the background (POST `community/share` → { job }, asked
       after as any share is: GET /api/community/share/<job>). Its poster is the cover the person chose, else the
       film's own; its length as Editor learnt it drawing the film, else as its render plays. `exported`: videos of it
       exported before (this run of Editor's), any of which can be its render (`community/render/use`) */
    /* the project on this computer a film of the Community was shared from (`?owner=&name=`; community-film.mjs
       sharedFilmOf, kept in the project's folder, so it is found wherever the folder went): the one opened last of
       those that are it, of those the Projects list shows (one taken off it is not offered: River, 2026-12-11, whose
       list was empty: "the local projects are all gone, so this project at the top is wrong"); null when none here is.
       Editing the film needs it only to change its video. `all=1`: one taken off the list too (a draft of the film's
       edit kept by it, as edits were until 2026-12-11, moved to the film's) */
    'GET /community/bound': async ({ url }) => {
      const owner = url.searchParams.get('owner') ?? '', name = url.searchParams.get('name') ?? '';
      if (!name) throw new editor.HttpError(400, 'name: the film\'s name in the Community');
      for (const project of await listProjects({ listedOnly: url.searchParams.get('all') !== '1' })) {
        if (!existsSync(project.path)) continue;
        const shared = await sharedFilmOf(project.path).catch(() => null);
        if (shared?.name === name && (!shared.owner || !owner || shared.owner === owner)) return { project: { id: project.id, name: project.name, ...(shared.at ? { at: shared.at } : {}) } };
      }
      return { project: null };
    },
    /* a film the Community lists changed in its words alone, with no project (community-film.mjs startFilmEdit): its
       files, render and playback stay as listed, its poster too unless a new one is sent → { job }, followed as any share */
    'POST /community/edit': async ({ req }) => startFilmEdit(await editor.readJson(req)),
    /* whether the film the project went out as is listed with these parts (`?parts=edit,media`) and every file of them
       as it is here (community-film.mjs sameAsListed): Publish then sends its words alone, and says so */
    'GET /projects/:project/community/same': async ({ params, url }) => {
      const project = await editor.project(params.project);
      const film = await sharedFilmOf(project.path).catch(() => null);
      const parts = (url.searchParams.get('parts') ?? 'edit').split(',').filter(Boolean);
      return { same: film ? await sameAsListed(project.path, film, parts, { timeoutMs: 8000 }).catch(() => false) : false };
    },
    /* what of the project would go, and whether it opens for one who makes it their own: looked at from here on, as
       the person writes (remix-check.mjs), and said as it is now (`check`); Publish reads this again until it is done */
    'GET /projects/:project/community': async ({ params }) => {
      const project = await projectById(params.project);
      const folder = editor.folderOf(await editor.project(params.project));
      /* a check kept from before answers at once: said now, not on the next read */
      await Promise.race([checkFilm(project.path, folder).catch(() => {}), new Promise((done) => setTimeout(done, 400))]);
      const shareable = await filmShareable(project.path, project.duration, remixCheckState(project.path));
      return { ...shareable, title: project.name, exported: await exportedVideos(project.path, exports.list(project.id)) };
    },
    /* the film's render made for the Community (Publish's Content step): a video export into the project's own folder
       under its folder's name, as `bobbyfilm render` writes it, which its page there plays. Any render it had is kept
       aside (not trashed) so a failed render puts it back; clips with that name are refused by communityRender.
       Answers with the export, followed as any is (GET exports?view=queue) */
    'POST /projects/:project/community/render': async ({ params }) => {
      const project = await editor.project(params.project);
      return { export: await communityRender(project) };
    },
    'POST /projects/:project/community/share': async ({ req, params }) => {
      const project = await editor.project(params.project);
      const folder = editor.folderOf(project);
      const { makeRender, poster, ...asked } = /** @type {Record<string, unknown>} */ ((await editor.readJson(req)) ?? {});
      /* a picture the person put in its place as the film was edited (a JPEG, base64): its poster, the project's cover as it is */
      const posterBytes = typeof poster === 'string' && poster ? Buffer.from(poster, 'base64') : null;
      /** @param {(share: number) => void} progress @param {AbortSignal} signal */
      const render = async (progress, signal) => {
        const job = await communityRender(project);
        const stop = () => exports.cancel(job.id);
        signal.addEventListener('abort', stop, { once: true });
        try {
          for (;;) {
            const now = exports.list(project.id).find((j) => j.id === job.id);
            if (!now || now.status === 'cancelled') throw new editor.HttpError(409, 'The film\'s render was stopped.', { code: signal.aborted ? 'cancelled' : 'render' });
            /* short memory, graphics that stopped answering and a full disk are the person's to mend, said in their
               language (FILM_PROBLEM's render-memory and render-graphics, any share's disk-full) and not as an export
               says them: Publish has no resolution to lower, nor exports again. Gone on with, the render goes on from
               what it finished */
            if (now.status === 'failed' && now.lowMemory) throw new editor.HttpError(422, 'This computer ran out of memory making the film\'s render: close some apps, then go on publishing; it goes on from what it finished.', { code: 'render-memory' });
            if (now.status === 'failed' && now.graphicsStuck) throw new editor.HttpError(422, 'The graphics stopped answering making the film\'s render: update the graphics driver, then go on publishing.', { code: 'render-graphics' });
            if (now.status === 'failed' && now.diskFull) throw new editor.HttpError(422, 'The disk is full: free up some space, then go on publishing.', { code: 'disk-full' });
            if (now.status === 'failed') throw new editor.HttpError(422, `The film's render failed: ${now.error ?? 'unknown'}`, { code: 'render' });
            if (now.status === 'done' && now.outputs[0]) return;
            progress(Math.max(0, Math.min(1, now.progress ?? 0)));
            await new Promise((r) => setTimeout(r, 500));
          }
        } finally { signal.removeEventListener('abort', stop); }
      };
      /* its cover as its card and the publish page show it (GET /projects/:project/poster), as the person gave it: the
         one chosen of those designed in the editor, drawn as designed at its own size (covers.mjs mainCoverPicture);
         else a picture made its cover, as it is; else, none given, the picture its card shows then, the film's first
         frame with something in it (the poster hook), at the film's own width. Nothing else is taken from the film: a
         design's moment drawn again from it came with its subtitles, and the frame sent with no cover was another
         than the one the publish page showed (River, 2026-12-11: "publishing is about the video; the cover is the
         person's to give") */
      const picture = async () => {
        const cover = await readCover(project.path);
        if (cover) return { file: cover.path };
        for (let tries = 0; tries < 20; tries += 1) {
          const jpeg = await filmPoster(project.path, folder).catch(() => undefined);
          if (jpeg === undefined) return null;
          if (jpeg) return { bytes: jpeg };
          await new Promise((r) => setTimeout(r, 3000));
        }
        return null;
      };
      /* its length: as Editor learnt it drawing the film, else as its render (the film as it is now) plays, else the
         film drawn now to learn it */
      const duration = async () => {
        const known = (await projectById(project.id)).duration;
        if (known != null) return known * 1000;
        const rendered = await currentRender(project.path);
        const played = rendered ? await renderLength(rendered) : null;
        if (played != null) return played * 1000;
        await filmPoster(project.path, folder).catch(() => null);
        const drawn = (await projectById(project.id)).duration;
        return drawn != null ? drawn * 1000 : null;
      };
      return await startFilmShare(project.path, asked, { poster: picture, duration, check: () => checkFilm(project.path, folder), ...(makeRender === true ? { render } : {}) });
    },
    /* the project's own cover made of the film at a moment (`ms`) */
    'POST /projects/:project/cover/frame': async ({ req, params }) => {
      const project = await editor.project(params.project);
      const { ms } = /** @type {{ ms?: unknown }} */ (await editor.readJson(req));
      if (!(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0)) throw new editor.HttpError(400, 'a moment of the film (ms)');
      const jpeg = await pageFrame(project.path, editor.folderOf(project), FILM_PAGE, ms, COVER_FRAME_W).catch(drawRefused);
      try {
        return { cover: (await setCover(project.path, jpeg))?.at ?? null };
      } catch (e) {
        if (e instanceof CoverError) throw new editor.HttpError(e.status, e.message);
        throw e;
      }
    },
    /* how loud the film's sound is as mixed (derived.mjs mixLoudness): the sounds the preview plays, and how long the
       film is; what the preview turns its sound by to be heard at the loudness it is delivered at */
    'POST /projects/:project/mix-loudness': async ({ req, params }) => {
      const project = await editor.project(params.project);
      const { sounds, duration } = /** @type {{ sounds?: unknown, duration?: unknown }} */ (await editor.readJson(req) ?? {});
      if (!Array.isArray(sounds) || sounds.length > 5000 || typeof duration !== 'number' || !(duration > 0 && duration <= 24 * 3600)) throw new editor.HttpError(400, 'sounds: a list of the film\'s sounds; duration: seconds');
      /* the preview names each sound on the address the film is served at: taken back to its path in the project,
         and only a file the project serves (any other is no sound of this film) */
      const base = new URL(editor.folderOf(project));
      const local = /** @type {{ src: string }[]} */ (sounds).flatMap((sound) => {
        if (!sound || typeof sound.src !== 'string') return [];
        const source = new URL(sound.src, base);
        if (source.origin !== base.origin || !source.pathname.startsWith(base.pathname)) return [];
        const path = decodeURIComponent(source.pathname.slice(base.pathname.length));
        return path && servable(project.path, path) ? [{ ...sound, src: path.split('/').map(encodeURIComponent).join('/') }] : [];
      });
      try {
        return await mixLoudness(project.path, /** @type {any} */ (local), duration);
      } catch (e) {
        if (e instanceof editor.HttpError || (e && typeof e === 'object' && 'status' in e)) throw e;
        throw new editor.HttpError(422, String(/** @type {Error} */ (e)?.message ?? e));
      }
    },
    /* a clip of another project brought into this one, with the files it needs (layers pasted from there) */
    'POST /projects/:project/bring': async ({ req, params }) => {
      const at = await root(params.project);
      const { from, clip } = /** @type {{ from?: unknown, clip?: any }} */ (await editor.readJson(req) ?? {});
      const source = typeof from === 'string' ? await projectById(from).catch(() => null) : null;
      if (!source || source.missing) throw new editor.HttpError(404, 'The project it was copied from is not there any more.');
      try {
        return await bringClip(at, source.path, clip, source.name);
      } catch (e) {
        if (e instanceof SavedError) throw new editor.HttpError(e.status, e.message);
        throw e;
      }
    },
    /* the film's lines and their look, put in another language, written down from what is said (captions.mjs) */
    ...answered('captions', ['GET', 'PUT'], async (req, res, at, rest) => captionRoutes(req, res, at, rest, { translate, transcribe: await editor.transcriber() })),
    ...answered('subtitles', ['GET', 'PUT', 'POST'], async (req, res, at, rest) => captionRoutes(req, res, at, rest, { translate, transcribe: await editor.transcriber() })),
    /* a caption track's WebVTT file, read and written whole (caption-tracks.mjs) */
    ...answered('caption-tracks', ['GET', 'PUT', 'POST'], (req, res, at, rest, url) => captionTrackRoutes(req, res, at, rest, url, { translate })),
    /* the page under a dip to white, kept once (transition-pages.mjs) */
    ...answered('transition-pages', ['POST'], (req, res, at, rest) => transitionPageRoutes(req, res, at, rest)),
    /* screening records, notes and revision sheet (screening.mjs), shared with the independent screening window */
    ...answered('screening', ['GET', 'POST'], (req, res, at, rest, _url, projectId) =>
      batchRefine.serial(at, async () => screeningRoute(req, res, at, rest, editor.readJson, {
        project: projectId, jobs: await exportsForReview(projectId,at,exports.list(projectId)),
        captions: async () => (await import('./server/captions.mjs')).subtitlesForScreening(at),
      }))),
    /* renders of the stretches the preview played late, asked for when not made yet: each one's name and state, at
       the proxies' size */
    ...Object.fromEntries(['GET', 'POST'].map((method) => [`${method} /projects/:project/preview-cache`,
      /** @type {import('bobbyfilm/plugin-server').PluginHandler} */ (async ({ req, params, url }) => {
        const at = await root(params.project);
        const body = req.method === 'GET' ? { ranges: knownLate(at), fps: url.searchParams.get('fps') } : await editor.readJson(req);
        const { ranges, fps, action, playing: isPlaying } = /** @type {{ ranges?: unknown, fps?: unknown, action?: unknown, playing?: boolean }} */ (body);
        if (action === 'retry') { retryPreviews(at); return { retried: true }; }
        if (action === 'clear') { clearPreviews(at); return { late: [], ranges: [] }; }
        if (action === 'cancel') { cancelPreviews(at); return { late: [], ranges: [] }; }
        if (action === 'pause') { pausePreviews(at, true); return { paused: true }; }
        const rate = Number(fps);
        const list = Array.isArray(ranges) ? ranges.filter((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0] && r[0] >= 0).slice(0, 1000) : [];
        if (!(rate > 0 && rate <= 240)) throw new editor.HttpError(400, 'fps: a frame rate');
        const { proxies } = editor.prefs();
        if (req.method === 'POST' && isPlaying) pausePreviews(at, true);
        const result = list.length ? ensurePreviews(at, /** @type {[number, number][]} */ (list), rate, proxies.height, undefined, { schedule: req.method === 'POST' && !isPlaying }) : [];
        if (req.method === 'POST' && !isPlaying) pausePreviews(at, false);
        return { late: list, ranges: result };
      })])),
    /* the film started as it is, empty: bobbyfilm.html written in a project with no film yet (src/project-folder.mjs),
       nothing done to one that has a film. Answers its revision */
    'POST /projects/:project/film': async ({ params }) => {
      const at = await root(params.project);
      const done = await changeProjectFilm(at, (value, current) => (current.text.trim() ? null : { value }));
      return { rev: done?.rev ?? (await readProjectFilm(at)).rev };
    },
    'POST /projects/:project/edit': async ({ req, params }) => {
      const at = await root(params.project);
      const { base = null, ops, undo, strictBase } = /** @type {{ base?: string | null, ops?: import('./lib/film-core.mjs').Op[], undo?: boolean, strictBase?: boolean }} */ (await editor.readJson(req));
      try {
        return await editProjectFilm(at, base, ops ?? [], { undo: undo === true, strictBase: strictBase === true });
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        /* the person's view is out of date or the edit cannot be: the film as it is now goes with the reason */
        const now = await readProjectFilm(at);
        throw new editor.HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    },
    /* one controlled, silent overlay: prepared and checked against the film as it is now, never written here. The page
       shows the candidate, then asks the ordinary edit route to write it as one undo step. */
    'POST /projects/:project/assist/preview': async ({ req, params }) => {
      const at = await root(params.project);
      const before = await readProjectFilm(at);
      const body = await editor.readJson(req);
      try { return previewAssist({ projectId: params.project, before, body, resolveAsset: assetResolverFor(at) }); }
      catch (e) { throw new editor.HttpError(400, e instanceof Error ? e.message : String(e)); }
    },
    /* Confirmation re-checks the plan against the film as it is on disk *now* (not the revision the preview was
       built on) before any ops are handed to the ordinary edit route. A stale plan writes nothing. */
    'POST /projects/:project/assist/commit': async ({ req, params }) => {
      const body = await editor.readJson(req);
      if (!isRecord(body) || !isRecord(body.plan)) throw new HttpError(400, 'assist/commit: { plan, receipt }');
      const before = await readProjectFilm(await root(params.project));
      const result = commitOnce(/** @type {any} */ (body.plan), before.rev, body.receipt);
      if (result.code !== 'OK') throw new HttpError(409, 'the film changed since the preview: look again', { code: 'STALE_REV' });
      return { code: result.code, ops: result.ops, receipt: result.receipt, rev: before.rev };
    },
    /* P1-17: AI batch refinement in four scopes. Preview plans and verifies candidate ops without writing;
       confirm re-checks the film's current rev and writes one undoable edit; retry plans only failed items;
       undo restores the exact snapshot taken before the batch. */
    'GET /projects/:project/assist/refine/scope': async () => ({ scopes: REFINE_SCOPES, capabilities: REFINE_CAPABILITIES }),
    'POST /projects/:project/assist/refine/preview': async ({ req, params }) => {
      const at = await root(params.project);
      const before = await readProjectFilm(at);
      const body = await editor.readJson(req);
      try { return previewRefine({ projectId: params.project, before, body }); }
      catch (e) {
        const code = /** @type {any} */ (e)?.code ?? 'INVALID_INPUT';
        throw new editor.HttpError(400, e instanceof Error ? e.message : String(e), { reason: code });
      }
    },
    'POST /projects/:project/assist/refine/confirm': async ({ req, params }) => {
      const body = await editor.readJson(req);
      const at = await root(params.project);
      return batchRefine.editable(at, async () => {
        const before = await readProjectFilm(at);
        const result = confirmRefine({ projectId: params.project, before, body });
        if (result.code !== 'OK' || !result.receipt) throw new editor.HttpError(409, `assist/refine: ${result.code}`, { reason: result.code, rev: before.rev });
        const { batchId } = result.receipt;
        const done = await snapshots.apply(params.project, at, before.rev, result.ops, batchId);
        return { ...done, refine: appliedRefineReceipt(result.receipt, done.rev), undo: { batchId, rev: before.rev, text: before.text } };
      });
    },
    'POST /projects/:project/assist/refine/retry': async ({ req, params }) => {
      const at = await root(params.project);
      const before = await readProjectFilm(at);
      const body = await editor.readJson(req);
      try { return retryRefine({ projectId: params.project, before, previous: body?.previous, body }); }
      catch (e) {
        const code = /** @type {any} */ (e)?.code ?? 'INVALID_INPUT';
        throw new editor.HttpError(400, e instanceof Error ? e.message : String(e), { reason: code });
      }
    },
    'POST /projects/:project/assist/refine/undo': async ({ req, params }) => {
      const body = await editor.readJson(req);
      const at = await root(params.project);
      return batchRefine.editable(at, () => snapshots.undo(params.project, at, body, true));
    },
    'GET /projects/:project/assist/state': async ({ params }) => ({ state: await readAssistState(await root(params.project)) }),
    'PUT /projects/:project/assist/state': async ({ req, params }) => {
      const body = await editor.readJson(req);
      if (!isRecord(body)) throw new HttpError(400, 'which state? { state }');
      return { state: await writeAssistState(await root(params.project), body.state) };
    },
    /* P06 审片：只看当前工程登记过的导出输出（job id）或它的输出文件，绝不接受任意外部路径。 */
    'POST /projects/:project/reviews': async ({ req, params }) => {
      const projectId = params.project;
      const at = await root(projectId);
      const body = /** @type {any} */ (await editor.readJson(req));
      if (!isRecord(body)) throw new editor.HttpError(400, 'review: { outputId, fps? }');
      const jobs = exports.list(projectId);
      let file = '';
      let outputId = '';
      if (typeof body.outputId === 'string') {
        const job = jobs.find((j) => j.id === body.outputId);
        if (!job) throw new editor.HttpError(404, 'that export is not registered in this project');
        outputId = job.id;
        file = String(job.outputs?.[0] ?? job.out ?? '');
      } else if (typeof body.path === 'string') {
        const asked = resolve(body.path);
        const listed = jobs.flatMap((j) => (j.outputs ?? []).map((o) => ({ id: j.id, o })));
        const hit = listed.find((x) => resolve(x.o) === asked);
        if (!hit) throw new editor.HttpError(404, 'that file is not an output of this project');
        outputId = hit.id;
        file = hit.o;
      } else throw new editor.HttpError(400, 'review: { outputId } or { path }');
      if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export output is not there any more');
      const hash = await reviewHash(file);
      const projectRev = (await readProjectFilm(at)).rev;
      /* a previous run on the same bytes keeps its human marks; a re-export is a new run under a new hash */
      const prior = await reportsOf(at, outputId);
      const known = prior.find((r) => r.outputHash === hash && (r.ruleVersion ?? '1') === RULE_VERSION);
      if (known) return { report: known, reused: true, file };
      /* 字幕/内容维度：只读工程内的字幕轨与词稿做本地对照；读不到就跳过，保持画面/声音检测，不猜测不外传。 */
      const text = await reviewTextInputs(at).catch(() => null);
      const report = await collectReview({
        file, outputId, projectRev, fps: Number(body.fps) || undefined,
        ...(text ? {
          captions: { cues: text.cues, confirmed: text.confirmed },
          content: { confirmed: text.confirmed, cues: text.cues, reportRev: projectRev },
        } : {}),
      });
      /* 声音细查：缺轨、爆音、剪口突变、处理延时，纯本地。失败不破坏其它维度，只是这一维停在未检查。 */
      try {
        const sound = await reviewSoundDetail(file, { hash, rule: RULE_VERSION });
        const output = /** @type {{ fps?: number, durationMs?: number } | undefined} */ (/** @type {any} */ (report).output);
        /* every finding says the real rate and length of the output it is about (CUT19) */
        report.findings.push(...sound.findings.map((f) => (f && typeof f === 'object' && f.evidence && typeof f.evidence === 'object'
          ? { ...f, evidence: { ...f.evidence, fps: output?.fps, durationMs: output?.durationMs } } : f)));
      } catch { /* the sound dimension stays unchecked rather than failing the whole review */ }
      const saved = await saveReport(at, report);
      return { report: saved.report, reused: !saved.changed, file };
    },
    /* One evidence frame of a registered output, served from its real file (which can be outside the project, in the
       exports folder). Only an id this project actually exported is accepted. */
    'GET /projects/:project/reviews/:outputId/frame': async ({ params, url, res }) => {
      const file = await reviewFile(params.project,await root(params.project),exports.list(params.project),
        params.outputId,url.searchParams.get('v'));
      if (!file) throw new editor.HttpError(404, 'that export is not registered in this project');
      if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export output is not there any more');
      const jpeg = await reviewFrameJpeg(file, Number(url.searchParams.get('ms')) || 0, Number(url.searchParams.get('w')) || 360);
      if (!jpeg) throw new editor.HttpError(400, 'could not read a frame of that export');
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'content-length': jpeg.length });
      res.end(jpeg);
      return true;
    },
    /* P05×P06 联动：把素材侧证据（台词/画面/实物/重复）对照到这份报告，追加可核对线索。 */
    'POST /projects/:project/reviews/:outputId/link': async ({ req, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      if (!isRecord(body) || typeof body.hash !== 'string') throw new editor.HttpError(400, 'link: { hash, wordHits?, pictureHits?, duplicates?, captionCues? }');
      const findings = reviewLinkFindings({
        hash: body.hash,
        ...(Array.isArray(body.wordHits) ? { wordHits: body.wordHits } : {}),
        ...(Array.isArray(body.pictureHits) ? { pictureHits: body.pictureHits } : {}),
        ...(Array.isArray(body.duplicates) ? { duplicates: body.duplicates } : {}),
        ...(Array.isArray(body.captionCues) ? { captionCues: body.captionCues } : {}),
      });
      const saved = await appendFindings(at, params.outputId, body.hash, RULE_VERSION, findings);
      return { report: saved.report, added: saved.added };
    },
    /* 自动交付前检查 → 审片：对已登记成片做真实画面/声音测量，把带时间点与证据的发现追加到同一摘要的审片报告；
       之后用 PATCH /reviews/:outputId/findings/:findingId 标 to-fix（返修）或 watched/listened（复查）。 */
    'POST /projects/:project/reviews/:outputId/delivery': async ({ req, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      if (!isRecord(body) || typeof body.hash !== 'string') throw new editor.HttpError(400, 'delivery: { hash }');
      const job = exports.list(params.project).find((j) => j.id === params.outputId);
      if (!job) throw new editor.HttpError(404, 'that export is not registered in this project');
      const file = String(job.outputs?.[0] ?? job.out ?? '');
      if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export output is not there any more');
      const actual = await reviewHash(file);
      if (body.hash !== actual) throw new editor.HttpError(409, '成片已变化，请重新审片后再做交付检查。', { code: 'STALE_REPORT' });
      const { live } = await reviewFor(at, params.outputId, actual, RULE_VERSION);
      if (!live) throw new editor.HttpError(409, '还没有这份成片的审片报告，请先点审片。', { code: 'NO_REPORT' });
      const output = isRecord(live.output) ? live.output : null;
      const { scan, findings } = scanOutputForReview(file, {
        hash: actual, rule: RULE_VERSION, output,
        skipPicture: body.skipPicture === true, skipAudio: body.skipAudio === true,
      });
      const saved = await appendFindings(at, params.outputId, actual, RULE_VERSION, findings);
      return { report: saved.report, added: saved.added, scan, file };
    },
    /* 回到时间线：核对报告的工程版本与导出区间，决定能否把成片时间映射回工程时间。 */
    'GET /projects/:project/reviews/:outputId/mapping': async ({ params, url }) => {
      const at = await root(params.project);
      const outputId = params.outputId;
      const file = url.searchParams.get('file') ?? '';
      const hash = file && existsSync(file) ? await reviewHash(file) : '';
      const list = await reportsOf(at, outputId);
      const report = (hash ? list.find((r) => r.outputHash === hash) : null) ?? list[0] ?? null;
      const job = exports.list(params.project).find((j) => j.id === outputId);
      const ask = /** @type {any} */ (job?.ask ?? {});
      const projectRev = (await readProjectFilm(at)).rev;
      const map = reviewTimeMapping({
        reportRev: /** @type {{ projectRev?: string | null } | null} */ (report)?.projectRev ?? null,
        projectRev,
        range: Array.isArray(ask.range) ? ask.range : null,
        ranges: Array.isArray(ask.ranges) ? ask.ranges : null,
      });
      return { ...map, reportRev: report?.projectRev ?? null, projectRev, reportFound: Boolean(report) };
    },
    /* 连续回放：把本工程登记的成片按 Range 流式交给浏览器，播放器自行 seek/循环/逐帧/听音。 */
    'GET /projects/:project/reviews/:outputId/media': async ({ params, req, res, url }) => {
      const file = await reviewFile(params.project,await root(params.project),exports.list(params.project),
        params.outputId,url.searchParams.get('v'));
      if (!file) throw new editor.HttpError(404, 'that export is not registered in this project');
      if (!file || !existsSync(file)) throw new editor.HttpError(404, 'that export output is not there any more');
      return await reviewServeMedia({ file, req, res });
    },
    'GET /projects/:project/reviews': async ({ params, url }) => {
      const at = await root(params.project);
      const outputId = url.searchParams.get('outputId');
      if (outputId) {
        const file = url.searchParams.get('file') ?? '';
        const hash = file && existsSync(file) ? await reviewHash(file) : '';
        if (hash) return { ...(await reviewFor(at, outputId, hash, RULE_VERSION)) };
        return { live: null, history: await reportsOf(at, outputId) };
      }
      return { reports: await readReviews(at) };
    },
    'PATCH /projects/:project/reviews/:outputId/findings/:findingId': async ({ req, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      if (!isRecord(body) || typeof body.hash !== 'string') throw new editor.HttpError(400, 'review: { hash, status, reviewer?, note? }');
      try {
        const report = await markOnLive(at, params.outputId, body.hash, RULE_VERSION, params.findingId, {
          status: body.status, reviewer: body.reviewer, note: body.note,
        });
        return { report };
      } catch (e) {
        const code = /** @type {{ code?: string }} */ (e).code;
        if (code === 'STALE_REPORT' || code === 'NO_REPORT') throw new editor.HttpError(409, e instanceof Error ? e.message : String(e), { code });
        if (code === 'NO_FINDING' || code === 'BAD_STATUS') throw new editor.HttpError(400, e instanceof Error ? e.message : String(e), { code });
        throw e;
      }
    },
    'GET /projects/:project/markers': async ({ params }) => ({ markers: await readMarkers(await root(params.project)) }),
    'PUT /projects/:project/markers': async ({ req, params }) => {
      const body = await editor.readJson(req);
      if (!isRecord(body)) throw new editor.HttpError(400, 'which markers? { markers }');
      return { markers: await writeMarkers(await root(params.project), body.markers) };
    },
    'GET /projects/:project/settings': async ({ params }) => ({ settings: await readProjectSettings(await root(params.project)) }),
    'PATCH /projects/:project/settings': async ({ req, params }) => {
      const body = await editor.readJson(req);
      if (!isRecord(body)) throw new editor.HttpError(400, `which settings? { fps? (${FRAME_RATES.join(', ')}), trackNames?, trackHeights?, motionBlur? }`);
      return { settings: await patchProjectSettings(await root(params.project), body) };
    },

    /* a project's timelines (server/timelines.mjs): the main one first; each a film the project opens as */
    'GET /projects/:project/timelines': async ({ params }) => ({ timelines: await timelinesOf(timelineOuter(await root(params.project))) }),
    'POST /projects/:project/timelines': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ name?: unknown, from?: unknown }} */ (await editor.readJson(req) ?? {});
      const folder = await timelineCall(() => createTimeline(at, { name: body.name, from: typeof body.from === 'string' ? body.from : null }));
      const timelines = await timelinesOf(at);
      return { timelines, made: timelines.find((t) => t.folder === folder) ?? null };
    },
    'PATCH /projects/:project/timelines': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ folder?: unknown, name?: unknown, order?: unknown }} */ (await editor.readJson(req) ?? {});
      if (Array.isArray(body.order)) await timelineCall(() => orderTimelines(at, body.order));
      else await timelineCall(() => renameTimeline(at, String(body.folder ?? ''), body.name));
      return { timelines: await timelinesOf(at) };
    },
    'DELETE /projects/:project/timelines': async ({ params, url }) => {
      const at = timelineOuter(await root(params.project));
      await timelineCall(() => deleteTimeline(at, url.searchParams.get('folder') ?? ''));
      return { timelines: await timelinesOf(at) };
    },
    'POST /projects/:project/timelines/main': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ folder?: unknown, mainName?: unknown }} */ (await editor.readJson(req) ?? {});
      await timelineCall(() => makeMainTimeline(at, String(body.folder ?? ''), typeof body.mainName === 'string' ? body.mainName : ''));
      return { timelines: await timelinesOf(at) };
    },

    /* a compound clip's film: written in a folder of its own under parts/ as it is made, read as it is taken apart (the
       film itself changes by an edit, as any) */
    'POST /projects/:project/films': async ({ req, params }) => {
      const at = await root(params.project);
      const { name, film } = /** @type {{ name?: string, film?: import('./lib/film-core.mjs').FilmValue }} */ (await editor.readJson(req));
      if (!film || !Array.isArray(film.tracks)) throw new editor.HttpError(400, 'a film is needed');
      try {
        return { folder: await writePartFilm(at, String(name ?? 'compound'), film) };
      } catch (e) {
        throw new editor.HttpError(422, e instanceof Error ? e.message : String(e));
      }
    },
    'GET /projects/:project/films': async ({ params, url }) => {
      const at = await root(params.project);
      try {
        return { film: await readPartFilm(at, url.searchParams.get('folder') ?? '') };
      } catch (e) {
        throw new editor.HttpError(404, e instanceof Error ? e.message : String(e));
      }
    },
    /* a compound clip's film opened to edit: a project of its own, served from this one's folder (pages.mjs) */
    'POST /projects/:project/films/open': async ({ req, params }) => {
      const at = await root(params.project);
      const { folder } = /** @type {{ folder?: string }} */ (await editor.readJson(req));
      try { await readPartFilm(at, String(folder ?? '')); } catch (e) { throw new editor.HttpError(404, e instanceof Error ? e.message : String(e)); }
      return { project: await openProject(join(at, String(folder)), { create: false }) };
    },

    /* the page the covers' frames are taken from, opened ahead as a design opens; and the film there at a moment, as a
       picture, while a cover's moment is picked (covers.mjs warmCovers, coverPeek) */
    'POST /projects/:project/covers/warm': cover(async (at, ask) => { await warmCovers(at, ask.stage); return {}; }),
    /* a design set: the moments taken from the editor's own player drawn again sharp (covers.mjs sharpenCovers) */
    'POST /projects/:project/covers/sharpen': cover(async (at, ask) => ({ folders: await sharpenCovers(at, ask.folders) })),
    'GET /projects/:project/covers/peek': async ({ params, url, res }) => {
      const at = await root(params.project);
      let jpeg;
      try { jpeg = await coverPeek(at, url.searchParams.get('at'), url.searchParams.get('w')); } catch (e) {
        if (e instanceof CoverFilmError) throw new editor.HttpError(e.status, e.message);
        throw e;
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': 'private, max-age=30' });
      res.end(jpeg);
      return undefined;
    },
    /* the film's covers (covers.mjs) */
    'GET /projects/:project/covers': async ({ params }) => {
      const at = await root(params.project);
      try {
        const covers = await listCovers(at);
        return { covers, main: await mainCover(at, covers), looks: await coverLooks(), made: await madeCoverPictures(at) };
      } catch (e) {
        if (e instanceof CoverFilmError) throw new editor.HttpError(e.status, e.message);
        throw e;
      }
    },
    'POST /projects/:project/covers': cover(async (at, ask) => ({ folder: await makeCover(at, ask) })),
    'POST /projects/:project/covers/open': cover(async (at, ask) => ({ project: await openProject(coverFolder(at, ask.folder).abs, { create: false }) })),
    'POST /projects/:project/covers/frame': cover(async (at, ask) => ({ clip: await coverFrame(at, ask.folder, ask.at, ask.still) })),
    'POST /projects/:project/covers/look': cover(async (at, ask) => ({ clip: await coverLook(at, ask.folder, ask.look) })),
    'POST /projects/:project/covers/picture': cover(async (at, ask) => ({ clip: await coverPicture(at, ask.folder, ask) })),
    'POST /projects/:project/covers/main': cover(async (at, ask, id) => {
      const main = await setMainCover(at, ask.folder);
      editor.projectCoverChanged(id);
      return { main };
    }),
    /* a design cancelled: a cover put back as it was, one made in it taken away */
    'POST /projects/:project/covers/restore': cover(async (at, ask, id) => {
      await restoreCover(at, ask.folder, ask.text);
      editor.projectCoverChanged(id);
      return {};
    }),
    'POST /projects/:project/covers/discard': cover(async (at, ask, id) => {
      await discardCover(at, ask.folder);
      editor.projectCoverChanged(id);
      return {};
    }),
    'POST /projects/:project/covers/draw': cover(async (at, ask) => {
      const folders = Array.isArray(ask.folders) ? ask.folders : [];
      /* into the folder a video was exported to with them (`~` the home folder), else the exports folder */
      const wanted = typeof ask.folder === 'string' ? ask.folder.replace(/^~(?=$|[\\/])/, homedir()) : '';
      const files = await drawCovers(at, folders, wanted && isAbsolute(wanted) ? wanted : exportsRoot(), ask.format === 'png' ? 'png' : 'jpg');
      /* drawn into the project's folder, they are no part of its next export, as no export is (server/exported.mjs) */
      await noteExported(at, files);
      /* shown where they were put, as an export is, unless they went with a video (its tray shows that) */
      if (files[0] && ask.reveal !== false) reveal(files[0]);
      return { files };
    }),
    /* Batches 2-6 capability decisions: an explicit allow-list of pure helpers (cut/take/color/audio/caption/mask/
       multicam/anim/perf/version/assist/...). They never write a film; a caller that needs an edit passes returned
       ops to the ordinary edit route. The name is validated inside the bridge; unknown names are refused. */
    'GET /projects/:project/capabilities': async () => ({ names: capabilityNames() }),
    // A separate, read-only view of the file on disk, independent of the chat and the pending edit model.
    'GET /projects/:project/team-check': async ({ params }) => {
      const saved = await readProjectFilm(await root(params.project));
      return { rev:saved.rev, problems:saved.problems, tracks:(saved.value?.tracks ?? []).map(track=>({
        captions:track.captions?.src, locked:!!track.locked, hidden:!!track.hidden, muted:!!track.muted,
        clips:track.clips.map(clip=>({src:clip.src, at:clip.at ?? 0, time:clip.time,volume:clip.volume,
          disabled:!!clip.disabled,speed:clip.speed,reverse:!!clip.reverse,motion:!!clip.overrides?.some(value=>value && typeof value==='object' && 'fade' in value && Array.isArray(value.fade)),
          cover:/object-fit\s*:\s*cover/i.test(clip.style??'')})),
      })) };
    },
    'GET /projects/:project/capability/clips': async ({ params }) => {
      const now = await readProjectFilm(await root(params.project));
      return { rev: now.rev, clips: now.value ? clipsOf(now.value) : [], applyable: APPLYABLE };
    },
    /* The six capabilities that really change the film: plan real ops from the film as it is now, then write them
       through the ordinary edit route with the caller's base (409 on a stale view) and undo: true. Registered before
       capability/:name so "apply" is not captured as a capability name. */
    'POST /projects/:project/capability/apply': async ({ req, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      const now = await readProjectFilm(at);
      if (body?.base != null && body.base !== now.rev) {
        throw new editor.HttpError(409, '工程已变，请重新点一次应用。', { rev: now.rev, reason: 'CONFLICT' });
      }
      if (!now.value) throw new editor.HttpError(400, '当前工程还没有影片。', { reason: 'NO_FILM' });
      let ops;
      try { ops = planApply(now.value, body?.name, body?.input); }
      catch (e) {
        const code = /** @type {any} */ (e)?.code ?? 'INVALID_INPUT';
        throw new editor.HttpError(400, e instanceof Error ? e.message : String(e), { reason: code });
      }
      const done = await snapshots.apply(params.project, at, now.rev, ops);
      /* the film as it was before this apply, so the panel can really take it back (Ctrl+Z is the layout editor's) */
      return { ...done, undo: { rev: now.rev, text: now.text } };
    },
    /* Real automatic music ducking: FFmpeg speech detection on the voice clip -> editable volumeKeys on the
       music clip only, protecting manual curves and independent tracks. Registered before capability/:name. */
    'POST /projects/:project/auto-ducking': async ({ req, res, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      return await autoDuckingRoute(req, res, at, body, snapshots.capabilityIO(params.project));
    },
    /* Real automatic colour: sample RGB frames from the clip(s) and an optional reference video/still,
       then write editable --fx-* grades to the chosen picture clips as one undoable edit. */
    'POST /projects/:project/auto-color': async ({ req, res, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      return await autoColorRoute(req, res, at, body, snapshots.capabilityIO(params.project));
    },
    /* Real clip-scoped effects: bake denoise/deflicker/motion blur/shutter/optical-flow slow motion for ONE clip
       into a project-local derived video, then write the derived src and settings through one undoable edit. */
    'POST /projects/:project/clip-effects': async ({ req, res, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      return await clipEffectsRoute(req, res, at, body, snapshots.capabilityIO(params.project));
    },
    /* Real product research: scan local image assets, measure real pixel colour, dedupe by byte hash,
       propose spoken-time insert points and insert/replace/hide picture overlays through one undoable edit. */
    'POST /projects/:project/product-research': async ({ req, res, params }) => {
      const at = await root(params.project);
      const body = /** @type {any} */ (await editor.readJson(req));
      return await productResearchRoute(req, res, at, body, snapshots.capabilityIO(params.project));
    },
    'POST /projects/:project/capability/undo': async ({ req, params }) => {
      const at = await root(params.project);
      return snapshots.undo(params.project, at, await editor.readJson(req), false);
    },
    'POST /projects/:project/capability/:name': async ({ req, params }) => {
      const body = /** @type {any} */ (await editor.readJson(req));
      const result = await invokeCapability(params.name, body);
      if (!result.ok) throw new editor.HttpError(400, result.message ?? result.reason ?? 'capability failed', { reason: result.reason });
      return result.value;
    },
  };
};
