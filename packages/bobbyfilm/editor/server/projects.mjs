// @ts-check
/**
 * Projects: folders, and the list of them (~/.bobbyfilm/editor.json): every project in the library (src/locations.mjs,
 * one folder each, found again at each listing) and the ones opened from elsewhere. Projects removed from the list
 * keep their registration for open editors and can be added back by opening their folder. A project is its folder, and
 * everything about it is in the folder, so moving or copying the folder moves or copies the project. A folder is one
 * once Editor gave it an id (src/project-folder.mjs); it need not have a film: bobbyfilm.html is written when the film is
 * first written (the edit starts it), and a project of boards or notes alone has none:
 *
 *   bobbyfilm.html, its pages and code, assets/   the work
 *   .bobbyfilm/id, .bobbyfilm/subtitles.json           its id (a copy gets its own) and the subtitles' style (captions.mjs)
 *   .bobbyfilm/settings.json                      the editor's settings: its frame rate, its tracks' names (project-settings.mjs)
 *   .bobbyfilm/media.json                         what is known of each media file: its fingerprint, to find it again (media-index.mjs)
 *   .bobbyfilm/history/                           its versions (history.mjs)
 *   .bobbyfilm/chat/                              an app's conversations about it, with its agent's sessions
 *   .bobbyfilm/logs/                              an app's full record of every turn, for debugging
 *   .bobbyfilm/cache/                             what can be made again: frames, posters, waves, look and render output
 *
 * Each part is a folder of its own, so the project's export (exports.mjs, kind 'project') takes or leaves it.
 */
import { moveToTrash } from './trash.mjs';
import { recycle } from './recycle-bin.mjs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { constants, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, stat, statfs, symlink, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PROJECT_DIR, isProjectFolder, outerProject, projectMarks, settleEarlierDir } from '../../src/project-folder.mjs';
import { writeAtomic } from './atomic.mjs';
import { CLONE_MIN_BYTES, cloneFile, eachLimited } from './clone.mjs';
import { coverAt } from './cover.mjs';
import { libraryProjects, libraryRoot, requireOutsideInstallation, savedRoot } from '../../src/locations.mjs';
import { projectMissing } from './project-presence.mjs';
import { readProjectFacts } from './project-facts.mjs';

export const TOOL_DIR = PROJECT_DIR;

/** What an export of the project may take besides the work, each a folder in `.bobbyfilm/` (see above); never the cache. */
export const PROJECT_PARTS = /** @type {const} */ (['history', 'chat', 'logs']);

export class ProjectError extends Error {
  /** `code`, when the editor says it in its own words ('not-found', 'not-project', 'listed'). @param {string} message @param {number} status @param {string} [code] */
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Where Editor keeps its own state (not projects): ~/.bobbyfilm, or BOBBYFILM_HOME. */
export const editorHome = () => process.env.BOBBYFILM_HOME || join(homedir(), '.bobbyfilm');

/**
 * The key this machine's Editor opens with (~/.bobbyfilm/key, readable by this user only), the same at every launch: an
 * address Editor printed, and a page open on it, still work after it restarts (an update, a reboot).
 */
export function editorKey() {
  const file = join(editorHome(), 'key');
  try {
    const key = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{48}$/.test(key)) return key;
  } catch { /* none yet */ }
  const key = randomBytes(24).toString('hex');
  mkdirSync(editorHome(), { recursive: true });
  writeFileSync(file, key, { mode: 0o600 });
  return key;
}

/**
 * The key an agent the app runs reaches Editor with (`bobbyfilm` sends it when BOBBYFILM_AGENT says an agent ran it),
 * made from Editor's own: it opens all Editor's key does but the person's own say (their services and keys, Settings,
 * plugins and skills turned on or let write), which only the person changes, in Editor.
 * @param {string} key
 */
export const agentKeyOf = (key) => createHmac('sha256', key).update('bobbyfilm-agent').digest('hex').slice(0, 48);

/** Where new projects go: the folder chosen in Settings, else ~/Movies/BobbyFilm/Projects on macOS, BobbyFilm/Projects in the Videos folder elsewhere (src/locations.mjs). */
export { libraryRoot };

/**
 * @typedef {{ id: string, path: string, openedAt: number, folderId?: string, unlisted?: boolean, offSidebar?: boolean }} Recent
 *   `unlisted`: taken off the projects list; `offSidebar`: taken off the desktop sidebar's list only (still listed)
 * @typedef {{ id: string, name: string, createdAt: number, parentId?: string }} ProjectFolder   a folder of the Projects
 *   list (not on disk); `parentId` the folder it is in (none: the top level)
 * @typedef {{ recent: Recent[], folders: ProjectFolder[] }} EditorState
 */

/* One change of the list at a time in this Editor: each reads the list and writes it back, so two at once (several
   projects deleted together, a project made while another is deleted) would each write over the other's change. */
let stateTurn = Promise.resolve();
/** @template T @param {() => Promise<T>} change @returns {Promise<T>} */
function exclusive(change) {
  const run = stateTurn.then(change, change);
  stateTurn = run.then(() => {}, () => {});
  return run;
}

const statePath = () => join(editorHome(), 'editor.json');

function decodeIndex(/** @type {string | null} */ text) {
  try {
    const raw = text === null ? null : JSON.parse(text);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch { return null; }
}

const readIndex = (/** @type {string} */ path) => readFile(path, 'utf8').then(decodeIndex, () => null);

/** The registered projects, including external folders which cannot be rediscovered in the projects directory. */
export async function readState() {
  const path = statePath();
  const raw = await readIndex(path) ?? await readIndex(`${path}.backup`);
  return /** @type {EditorState} */ ({
    recent: Array.isArray(raw?.recent) ? raw.recent : [],
    folders: Array.isArray(raw?.folders) ? raw.folders.filter((/** @type {any} */ f) => f && typeof f.id === 'string' && typeof f.name === 'string') : [],
  });
}

/* the file is shared with every BobbyFilm on this computer (`npx bobbyfilm`, the app), older or newer: what this one does
   not know of it is written back as it was */
async function writeState(/** @type {EditorState} */ state) {
  await mkdir(editorHome(), { recursive: true });
  const path = statePath();
  const backup = `${path}.backup`;
  const text = await readFile(path, 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return null;
  });
  const primary = decodeIndex(text);
  if (!primary && text !== null) await writeAtomic(`${path}.${newId()}.damaged`, text);
  const kept = primary ?? await readIndex(backup);
  const contents = `${JSON.stringify({ ...kept, ...state }, null, 2)}\n`;
  await writeAtomic(path, contents);
  await writeAtomic(backup, contents).catch(() => {});
}

/** Folders that are never a project: the disk's root, the home folder, and Editor's own. */
function refuse(/** @type {string} */ folder) {
  const home = homedir();
  if (folder === dirname(folder)) throw new ProjectError('the root of a disk cannot be a project; make a folder for it');
  if (folder === home) throw new ProjectError('your home folder cannot be a project; make a folder for it');
  const own = resolve(editorHome());
  if (folder === own || folder.startsWith(own + sep)) throw new ProjectError('Editor keeps its own files there');
}

function requireNewProjectFolder(/** @type {string} */ folder) {
  try { requireOutsideInstallation(folder); }
  catch (e) { throw new ProjectError(/** @type {Error} */ (e).message, 400); }
}

/** The marker a library copy of a shipped template keeps in its .bobbyfilm: which template it came from. */
const TEMPLATE_MARK = 'template.json';

/**
 * The installation's templates folder when `folder` is one template inside it (`<install>/resources/templates/<id>`,
 * or `Contents/Resources/templates/<id>` in the Mac app), else null.
 */
function installationTemplateRoot(/** @type {string} */ folder) {
  const install = process.env.BOBBYFILM_INSTALL_DIR;
  if (!install) return null;
  for (const root of [join(install, 'resources', 'templates'), join(install, 'Contents', 'Resources', 'templates')]) {
    const back = relative(resolve(root), folder);
    const parts = back.split(sep);
    if (parts.length === 1 && parts[0] && parts[0] !== '..' && parts[0] !== '.') return root;
  }
  return null;
}

/**
 * A shipped template opened where it is installed is copied into the person's project library first, and that copy is
 * opened instead: an update replaces the installation's templates, so a chat, history or edit kept beside the shipped
 * files there would go with them. The copy keeps what the person already had in the template's .bobbyfilm (chats,
 * history, settings; not its cache or the template's own id) and is marked with the template it came from: opening
 * the same template again opens that copy rather than making another. A library folder of the same name that is not
 * this template's copy is left alone (the copy takes the next free name).
 * @param {string} folder @returns {Promise<string>} the folder to open
 */
async function copyTemplateToLibrary(/** @type {string} */ folder) {
  if (!installationTemplateRoot(folder)) return folder;
  const template = basename(folder);
  let name = template;
  try {
    const meta = JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8'));
    if (typeof meta?.name === 'string' && meta.name.trim()) name = meta.name.trim();
  } catch { /* a template without meta.json keeps its folder's name */ }
  const library = libraryRoot();
  requireNewProjectFolder(library);
  await mkdir(library, { recursive: true });
  const marked = async (/** @type {string} */ dir) => {
    try { return JSON.parse(await readFile(join(dir, TOOL_DIR, TEMPLATE_MARK), 'utf8'))?.template === template; }
    catch { return false; }
  };
  const clean = folderName(name);
  let target = join(library, clean);
  for (let n = 2; existsSync(target) && !(await marked(target)); n++) target = join(library, `${clean} ${n}`);
  if (!existsSync(target)) {
    await cp(folder, target, {
      recursive: true,
      filter: (/** @type {string} */ src) => {
        const rel = relative(folder, src).split(sep);
        /* a copy gets its own id and makes its cache again */
        return !(rel[0] === TOOL_DIR && rel.length === 2 && (rel[1] === 'id' || rel[1] === 'cache'));
      },
    });
  }
  await mkdir(join(target, TOOL_DIR), { recursive: true });
  await writeFile(join(target, TOOL_DIR, TEMPLATE_MARK), `${JSON.stringify({ template, name: clean, copiedAt: new Date().toISOString() }, null, 2)}\n`);
  return target;
}

const newId = () => randomBytes(9).toString('base64url');

/** The folder's project id (`.bobbyfilm/id`), made on first open. A copied folder that brings its original's id gets a new one. */
/** Whether two paths are one folder on disk. */
function sameFolder(/** @type {string} */ a, /** @type {string} */ b) {
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch { return false; }
}

async function folderId(/** @type {string} */ folder, /** @type {EditorState} */ state) {
  settleEarlierDir(folder);
  const file = join(folder, TOOL_DIR, 'id');
  let id = '';
  try { id = (await readFile(file, 'utf8')).trim(); } catch { /* first open */ }
  /* the same id listed at another folder: this one is a copy of it (and needs its own); the same folder by another
     spelling (case, on a disk that ignores it) is not */
  const other = id && state.recent.find((r) => r.id === id && r.path !== folder && !sameFolder(r.path, folder) && existsSync(join(r.path, TOOL_DIR, 'id')));
  if (!/^[\w-]{6,40}$/.test(id) || other) {
    id = newId();
    await mkdir(join(folder, TOOL_DIR), { recursive: true });
    await writeFile(file, `${id}\n`);
  }
  return id;
}

/**
 * Open a folder as a project: it is made when missing, and given an id when it has none (`.bobbyfilm/id`: what makes it a
 * project, src/project-folder.mjs); nothing of the work is written (no film: the edit starts one when the film is first
 * written); `.bobbyfilm/` keeps itself out of the folder's own git. Returns the project and puts it first in the list.
 * `create` false: only a folder that is there and is a project already opens (else 'not-found' or 'not-project', and
 * nothing is written), so the editor can ask before it makes a folder a project.
 * @param {string} path @param {{ create?: boolean }} [options]
 */
export async function openProject(path, { create = true } = {}) {
  let asked = resolve(path);
  refuse(asked);
  if (existsSync(asked) && !statSync(asked).isDirectory()) throw new ProjectError(`${asked} is a file; a project is a folder`);
  /* a template opened where it ships is opened as a copy in the person's library: an update replaces the
     installation's templates (see copyTemplateToLibrary) */
  asked = await copyTemplateToLibrary(asked);
  if (!create && !existsSync(asked)) throw new ProjectError('That folder does not exist.', 404, 'not-found');
  if (!create && !isProjectFolder(asked)) throw new ProjectError('That folder is not a project yet.', 409, 'not-project');
  if (!isProjectFolder(asked)) requireNewProjectFolder(asked);
  await mkdir(join(asked, TOOL_DIR), { recursive: true });
  /* one folder is one project however it is reached (through a link; /var and /private/var on macOS) */
  const folder = realpathSync(asked);
  refuse(folder);
  await writeFile(join(folder, TOOL_DIR, '.gitignore'), '*\n');
  return exclusive(async () => {
    const state = await readState();
    const id = await folderId(folder, state);
    /* reopened: it stays in its folder of the list */
    const listed = state.recent.find((r) => r.id === id)?.folderId;
    const entry = { id, path: folder, openedAt: Date.now(), ...(listed ? { folderId: listed } : {}) };
    state.recent = [entry, ...state.recent.filter((r) => r.id !== id && r.path !== folder)];
    await writeState(state);
    return describe(entry);
  });
}

/** A new project in the library: "Untitled", "Untitled 2", … never an existing folder. */
export async function createProject(name = 'Untitled') {
  const clean = folderName(name);
  const root = libraryRoot();
  requireNewProjectFolder(root);
  await mkdir(root, { recursive: true });
  let candidate = join(root, clean);
  for (let n = 2; existsSync(candidate); n++) candidate = join(root, `${clean} ${n}`);
  return openProject(candidate);
}

/**
 * A project's folder name: what a person typed, less only what a file system refuses (`/ \ : * ? " < > |` and
 * control characters; a run of them, with the spaces around it, becomes one space). Spaces stay as typed, as the media
 * pane keeps them (files.mjs cleanName). Trimmed, no leading dots, at most 120 characters.
 */
function folderName(/** @type {string} */ name) {
  const clean = String(name).replace(/\s*[/\\:*?"<>|\u0000-\u001f\u007f]+\s*/g, ' ').trim().replace(/^[.\s]+/, '').slice(0, 120).trimEnd();
  if (!clean) throw new ProjectError('a project needs a name');
  return clean;
}

const DUPLICATE_SKIP = new Set(['id', '.gitignore', 'cache', ...PROJECT_PARTS]);

/** True for a relative path still inside its starting folder (including the folder itself). */
function staysInside(/** @type {string} */ back) {
  return !isAbsolute(back) && back.split(sep)[0] !== '..';
}

/** Internal links must point into the copy; external media links keep their existing source. */
async function rebaseCopyLinks(/** @type {string} */ source, /** @type {string} */ copy) {
  /* what a plugin opens (bobbyfilm.html, the edit's) is the project's work: never a link out of it */
  const marks = projectMarks();
  for (const entry of await readdir(copy, { recursive: true, withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const path = join(entry.parentPath, entry.name);
    const from = join(source, relative(copy, path));
    const link = await readlink(path);
    const target = resolve(dirname(from), link);
    const back = relative(source, target);
    if (entry.name === TOOL_DIR || (marks.includes(relative(copy, path).split(sep).join('/')) && !staysInside(back))) {
      throw new ProjectError('The project’s editable files must be inside its own folder.', 409);
    }
    const to = staysInside(back) ? relative(dirname(path), join(copy, back)) || '.' : target;
    if (link === to) continue;
    const type = process.platform === 'win32' && (await stat(from).catch(() => null))?.isDirectory() ? 'dir' : 'file';
    await unlink(path);
    await symlink(to, path, type);
  }
}

/** Copy the current work into the library, with fresh version and chat history and its own project id. */
export async function duplicateProject(/** @type {string} */ id, /** @type {string | undefined} */ name) {
  const source = (await readState()).recent.find((r) => r.id === id);
  if (!source) throw new ProjectError('no such project', 404);
  if (projectMissing(source.path) === 'folder') throw new ProjectError('The project is missing.', 410);
  const clean = folderName(name ?? `${basename(source.path)} copy`);
  const root = resolve(libraryRoot());
  requireNewProjectFolder(root);
  if (staysInside(relative(source.path, root))) throw new ProjectError('The projects library cannot be inside the project being copied.', 409);
  await mkdir(root, { recursive: true });
  const library = realpathSync(root);
  if (staysInside(relative(source.path, library))) throw new ProjectError('The projects library cannot be inside the project being copied.', 409);

  /* While large media files are copied, the half-built copy is hidden and the Projects list stays available. */
  const staging = await mkdtemp(join(library, '.duplicate-'));
  try {
    /* On macOS Node's copy writes every byte again even when asked to clone (clone.mjs): the files worth cloning
       (footage, mostly) are left out of the copy and cloned into its folders after it, at once and taking no room. */
    /** @type {{ from: string, to: string }[]} */
    const cloned = [];
    await cp(source.path, staging, {
      recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
      filter: async (path, to) => {
        const parts = relative(source.path, path).split(sep);
        if (parts.includes('.git') || parts.some((part, i) => part === TOOL_DIR && DUPLICATE_SKIP.has(parts[i + 1]))) return false;
        if (process.platform !== 'darwin') return true;
        const info = await lstat(path).catch(() => null);
        if (!info?.isFile() || info.size < CLONE_MIN_BYTES) return true;
        cloned.push({ from: path, to });
        return false;
      },
    });
    /* the copy gave each folder its original's mode once it was filled: one that may not be written to (a folder of
       footage kept read-only) is opened for the files still to come into it, and closed again after */
    /** @type {Map<string, number>} */
    const closed = new Map();
    for (const { to } of cloned) {
      const folder = dirname(to);
      if (closed.has(folder)) continue;
      const mode = (await stat(folder).catch(() => null))?.mode;
      if (mode != null && !(mode & 0o200)) { closed.set(folder, mode); await chmod(folder, mode | 0o200); }
    }
    try {
      await eachLimited(cloned, 4, ({ from, to }) => cloneFile(from, to));
    } finally {
      for (const [folder, mode] of closed) await chmod(folder, mode).catch(() => {});
    }
    await rebaseCopyLinks(source.path, staging);
    const lost = projectMarks().find((mark) => existsSync(join(source.path, mark)) && !existsSync(join(staging, mark)));
    if (lost) throw new ProjectError(`The project’s ${lost} could not be copied.`, 409);
    await mkdir(join(staging, TOOL_DIR), { recursive: true });
    await writeFile(join(staging, TOOL_DIR, '.gitignore'), '*\n');

    return await exclusive(async () => {
      const state = await readState();
      const current = state.recent.find((r) => r.id === id);
      if (current?.path !== source.path || projectMissing(source.path) === 'folder') throw new ProjectError('The project moved or was removed while it was being copied.', 409);
      let path = join(library, clean);
      for (let n = 2; ; n++) {
        try { await mkdir(path); break; }
        catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e; }
        path = join(library, `${clean} ${n}`);
      }
      try {
        /* Reserve the name without replacing anything; make the copy discoverable once its other files are there: what
           a plugin opens at its top (bobbyfilm.html), which makes a folder a project, goes in last. */
        const last = projectMarks().filter((mark) => !mark.includes('/'));
        for (const child of await readdir(staging)) {
          if (!last.includes(child)) await rename(join(staging, child), join(path, child));
        }
        for (const mark of last) if (existsSync(join(staging, mark))) await rename(join(staging, mark), join(path, mark));
        const copyId = await folderId(path, state);
        const group = state.folders.some((f) => f.id === current.folderId) ? current.folderId : undefined;
        const entry = { id: copyId, path, openedAt: Date.now(), ...(group ? { folderId: group } : {}) };
        const project = describe(entry);
        state.recent.unshift(entry);
        await writeState(state);
        return project;
      } catch (e) {
        await rm(path, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    });
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A project as the API gives it: `missing` when its folder is not there (one without bobbyfilm.html is a project with no
 * film yet, not a missing one); `createdAt` is when its folder was made; `duration` (s) how long its work plays, `films` how many distinct video sources it holds, as a
 * plugin learnt them and while what it learnt them from is unchanged (project-facts.mjs: the film library's film's
 * length and films, once Editor drew it), else absent; `folderId` its folder in the list; `cover` when the person last set a cover of its
 * own (cover.mjs), else absent.
 */
const describe = (/** @type {Recent} */ r) => {
  const created = statSync(r.path, { throwIfNoEntry: false });
  const gone = projectMissing(r.path) === 'folder';
  const { duration: told, clips: toldClips, films: toldFilms } = readProjectFacts(r.path);
  const duration = typeof told === 'number' && Number.isFinite(told) ? told : null;
  const clips = typeof toldClips === 'number' && Number.isFinite(toldClips) && toldClips >= 0 ? toldClips : null;
  const films = typeof toldFilms === 'number' && Number.isFinite(toldFilms) && toldFilms >= 0 ? toldFilms : null;
  const cover = coverAt(r.path);
  return {
    id: r.id, path: r.path, name: basename(r.path), openedAt: r.openedAt, missing: gone,
    ...(gone ? { missingReason: 'folder' } : {}),
    createdAt: created ? Math.round(created.birthtimeMs || created.ctimeMs) : r.openedAt,
    ...(duration != null ? { duration } : {}),
    ...(clips != null ? { clips } : {}),
    ...(films != null ? { films } : {}),
    ...(r.folderId ? { folderId: r.folderId } : {}),
    ...(cover != null ? { cover } : {}),
    ...(r.offSidebar ? { offSidebar: true } : {}),
  };
};

/**
 * The list follows the library: a project folder that came into it (made by an agent, copied in, a library moved here)
 * joins the list, at the time its work last changed, or, when it is a listed project whose folder is gone (moved here
 * outside Editor), the list points at it from now on; one that left it (deleted or moved away outside Editor) leaves
 * the list. Nothing changes while the library's folder is not there (a disk not plugged in). Returns whether it changed.
 * @param {EditorState} state
 */
async function followLibrary(state) {
  const root = libraryRoot();
  if (!existsSync(root)) return false;
  const real = realpathSync(root);
  const before = state.recent.length;
  state.recent = state.recent.filter((r) => r.unlisted || !((dirname(r.path) === real || dirname(r.path) === root) && !existsSync(r.path)));
  let changed = state.recent.length !== before;
  for (const found of libraryProjects(real)) {
    if (state.recent.some((r) => r.path === found)) continue;
    await mkdir(join(found, TOOL_DIR), { recursive: true });
    await writeFile(join(found, TOOL_DIR, '.gitignore'), '*\n');
    const id = await folderId(found, state);
    changed = true;
    /* folderId gave a copy its own id, so a listed one with this id is this project, moved */
    const moved = state.recent.find((r) => r.id === id);
    if (moved) { moved.path = found; continue; }
    /* at the time its work last changed: the newest of what its plugins open in it, else its folder */
    const work = projectMarks().map((mark) => statSync(join(found, mark), { throwIfNoEntry: false })).filter((info) => info != null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)[0] ?? statSync(found);
    state.recent.push({ id, path: found, openedAt: Math.round(work.mtimeMs) });
  }
  if (changed) state.recent.sort((a, b) => b.openedAt - a.openedAt);
  return changed;
}

/** Registered projects, most recent first, with missing folders marked. The project browser and recent places show
 * only listed projects. Internal callers still need the full set for media links, storage, and open editors. */
export async function listProjects({ listedOnly = false } = {}) {
  return exclusive(async () => {
    const state = await readState();
    if (await followLibrary(state)) await writeState(state);
    const folders = new Set(state.folders.map((f) => f.id));
    /* a project in a folder that was deleted is back at the top level; a compound clip's film is reached through
       its project, not listed (parts.mjs) */
    /* a project of an earlier BobbyFilm: Editor's folder in it moved to where it is now, before it is described */
    for (const r of state.recent) settleEarlierDir(r.path);
    return state.recent.filter((r) => !(listedOnly && r.unlisted) && outerProject(r.path) === resolve(r.path)).map((r) => describe(r.folderId && !folders.has(r.folderId) ? { ...r, folderId: undefined } : r));
  });
}

/* ── folders of the Projects list: only a way to group the list, kept in editor.json; nothing moves on disk ── */

/** A folder's name: what a person typed, trimmed (the list shows 40 characters). */
function listFolderName(/** @type {unknown} */ name) {
  const clean = String(name ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new ProjectError('a folder needs a name');
  return clean;
}

/** The list's folders, oldest first. */
export async function listFolders() {
  return (await readState()).folders;
}

/** A new folder in the list: at the top level, or in the folder `parentId`. */
export async function createFolder(/** @type {unknown} */ name, /** @type {unknown} */ parentId = null) {
  return exclusive(async () => {
    const state = await readState();
    const parent = typeof parentId === 'string' && parentId ? parentId : null;
    if (parent && !state.folders.some((f) => f.id === parent)) throw new ProjectError('no such folder', 404);
    const folder = { id: newId(), name: listFolderName(name), createdAt: Date.now(), ...(parent ? { parentId: parent } : {}) };
    state.folders.push(folder);
    await writeState(state);
    return folder;
  });
}

/** Rename a folder of the list. */
export async function renameFolder(/** @type {string} */ id, /** @type {unknown} */ name) {
  return exclusive(async () => {
    const state = await readState();
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) throw new ProjectError('no such folder', 404);
    folder.name = listFolderName(name);
    await writeState(state);
    return folder;
  });
}

/**
 * Move a folder of the list into another (null: the top level), with what is in it. Never into itself or a folder
 * inside it.
 * @param {string} id @param {string | null} parentId
 */
export async function moveFolder(id, parentId) {
  return exclusive(async () => {
    const state = await readState();
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) throw new ProjectError('no such folder', 404);
    if (parentId != null && !state.folders.some((f) => f.id === parentId)) throw new ProjectError('no such folder', 404);
    if (parentId != null && folderTree(state.folders, id).has(parentId)) throw new ProjectError('a folder cannot go inside itself', 400, 'inside-itself');
    if (parentId) folder.parentId = parentId;
    else delete folder.parentId;
    await writeState(state);
    return folder;
  });
}

/** A folder and every folder inside it, at any depth: their ids. @param {ProjectFolder[]} folders @param {string} id */
export function folderTree(folders, id) {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); grew = true; }
  }
  return ids;
}

/**
 * Take a folder off the list, with the folders inside it; their projects become ungrouped. Returns the ids of the
 * listed projects in those folders for the caller to delete (see deleteProject).
 */
export async function deleteFolder(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    if (!state.folders.some((f) => f.id === id)) throw new ProjectError('no such folder', 404);
    const gone = folderTree(state.folders, id);
    state.folders = state.folders.filter((f) => !gone.has(f.id));
    const inside = state.recent.filter((r) => r.folderId && gone.has(r.folderId));
    for (const r of inside) delete r.folderId;
    await writeState(state);
    return inside.filter((r) => !r.unlisted).map((r) => r.id);
  });
}

/** Put a project in a folder of the list, or (null) back at the top level. */
export async function moveProjectToFolder(/** @type {string} */ id, /** @type {string | null} */ folderId) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (folderId != null && !state.folders.some((f) => f.id === folderId)) throw new ProjectError('no such folder', 404);
    if (folderId) entry.folderId = folderId;
    else delete entry.folderId;
    await writeState(state);
    return describe(entry);
  });
}

/** A recovered id must belong to this folder. Never follow a junction or a linked marker. */
function diskId(/** @type {string} */ path) {
  try {
    const dir = join(path, TOOL_DIR), file = join(dir, 'id');
    if (!lstatSync(path).isDirectory() || !lstatSync(dir).isDirectory()) return;
    const info = lstatSync(file);
    if (!info.isFile() || info.size > 128) return;
    const id = readFileSync(file, 'utf8').trim();
    if (/^[\w-]{6,40}$/.test(id)) return id;
  } catch { /* missing, unreadable, or still being copied */ }
}

/** A queue may be resumed before the projects page is opened. Share one discovery across
 * concurrent misses. Unlike a full listing this never assigns ids or changes any project.
 * @type {Map<string, { ids: Set<string>, task: Promise<Recent[]> }>} */
const discoveries = new Map();
function discoverLibrary(/** @type {string} */ id) {
  const library = libraryRoot(), saved = savedRoot(), key = JSON.stringify([statePath(), library, saved]);
  const pending = discoveries.get(key);
  if (pending) { pending.ids.add(id); return pending.task; }
  const ids = new Set([id]);
  const task = exclusive(async () => {
    const state = await readState();
    const listed = new Map(state.recent.map(r => [r.id, r]));
    if ([...ids].every(want => { const r = listed.get(want); return r && diskId(r.path) === want; })) return state.recent;
    if (!existsSync(library)) return [];
    const root = realpathSync(library);
    /** @type {Map<string, string | null>} */
    const matches = new Map();
    for (const item of await readdir(root, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name.startsWith('.')) continue;
      const path = join(root, item.name);
      if (!relative(path, saved)) continue;
      const candidate = diskId(path);
      if (candidate) matches.set(candidate, matches.has(candidate) ? null : path);
    }
    // A missing or ambiguous request alone must not rewrite the index.
    if (![...ids].some(want => matches.get(want))) return [];
    const occupied = new Set(state.recent.map(r => r.path));
    for (const [candidate, path] of matches) {
      if (!path || occupied.has(path)) continue;
      const entry = listed.get(candidate);
      if (entry) {
        if (diskId(entry.path) !== candidate) entry.path = path;
      } else {
        state.recent.push({ id: candidate, path, openedAt: Math.round(statSync(path).mtimeMs) });
      }
    }
    await writeState(state);
    return state.recent;
  }).finally(() => discoveries.delete(key));
  discoveries.set(key, { ids, task });
  return task;
}

/** The project with this id, or a 404. Discovery is opt-in for work that may precede a list request. */
export async function projectById(/** @type {string} */ id, { discover = false } = {}) {
  let found = (await readState()).recent.find((r) => r.id === id);
  if (discover && (!found || diskId(found.path) !== id)) {
    if (!/^[\w-]{6,40}$/.test(id)) throw new ProjectError('no such project', 404);
    found = (await discoverLibrary(id)).find(r => r.id === id && diskId(r.path) === id);
  }
  if (!found) throw new ProjectError('no such project', 404);
  return describe(found);
}

/**
 * The person opened the project in Editor (from the Projects window, or by its address): it is the one opened last, as
 * `openProject` makes a project the CLI opens, so `bobbyfilm open` alone comes back to it.
 */
export async function markOpened(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    /* opened again: back on the desktop sidebar's list */
    const back = Boolean(entry.offSidebar);
    delete entry.offSidebar;
    if (entry.unlisted) { if (back) await writeState(state); return describe(entry); }
    entry.openedAt = Date.now();
    state.recent = [entry, ...state.recent.filter((r) => r !== entry)];
    await writeState(state);
    return describe(entry);
  });
}

/**
 * A project whose folder was moved or renamed outside Editor, found again: the list points at `path` from now on,
 * with the same id, so its place in the list stays (its history is in the folder, and follows it: history.mjs). The
 * folder must be a project (src/project-folder.mjs), and not another project of the list.
 * @param {string} id @param {string} path
 */
export async function locateProject(id, path) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    const asked = resolve(path);
    refuse(asked);
    if (!existsSync(asked) || !statSync(asked).isDirectory()) throw new ProjectError('That folder does not exist.', 404, 'not-found');
    const folder = realpathSync(asked);
    refuse(folder);
    if (!isProjectFolder(folder)) throw new ProjectError('That folder is not a project.', 409, 'not-project');
    const other = state.recent.find((r) => r.id !== id && (r.path === folder || sameFolder(r.path, folder)));
    if (other) throw new ProjectError(`That folder is already in the list, as “${basename(other.path)}”.`, 409, 'listed');
    await mkdir(join(folder, TOOL_DIR), { recursive: true });
    await writeFile(join(folder, TOOL_DIR, '.gitignore'), '*\n');
    /* the folder carries the project's id: a copy made of it later is told apart from it (folderId) */
    let had = '';
    try { had = (await readFile(join(folder, TOOL_DIR, 'id'), 'utf8')).trim(); } catch { /* none yet */ }
    if (had !== id) await writeFile(join(folder, TOOL_DIR, 'id'), `${id}\n`);
    entry.path = folder;
    await writeState(state);
    return describe(entry);
  });
}

/** Windows refuses to rename a folder a process works in (EBUSY) or has a file of open (EPERM, EACCES). */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);
/** how long a held folder is tried again: a process that was just stopped lets go of it within this */
const HELD_RETRY_MS = 3000;
const HELD_STEP_MS = 250;

/**
 * Rename a project: its folder is renamed beside itself (the project's name is its folder's name). `release`, called
 * once the rename is sure to happen, lets go of what Editor's side holds in the folder (an agent's process between
 * turns works in it). On Windows a folder still held is tried again for a moment, then refused as `folder-busy`.
 * @param {string} id @param {string} name @param {{ release?: (path: string) => Promise<void> | void, win?: boolean }} [o]
 */
export async function renameProject(id, name, { release, win = process.platform === 'win32' } = {}) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    const to = join(dirname(entry.path), folderName(name));
    if (to === entry.path) return describe(entry);
    /* taken: retrying can't help, so it says so; the same folder in another case (on a disk that ignores it) is not */
    if (existsSync(to) && !sameFolder(to, entry.path)) throw new ProjectError(`the name "${basename(to)}" is taken: there is already a folder by that name beside this project`, 409);
    await release?.(entry.path);
    for (const until = Date.now() + HELD_RETRY_MS; ;) {
      try { await rename(entry.path, to); break; } catch (e) {
        const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
        if (!win || !HELD.has(code)) throw e;
        if (Date.now() >= until) {
          throw new ProjectError(`Windows would not rename the folder (${code}): a program still has it, or a file in it, open. Close what uses it (a terminal or another app showing one of its files), then rename the project again.`, 409, 'folder-busy');
        }
        await new Promise((done) => setTimeout(done, HELD_STEP_MS));
      }
    }
    entry.path = to;
    await writeState(state);
    return describe(entry);
  });
}

/**
 * Delete a project: its folder goes to the recycle bin (recycle-bin.mjs, where the person can still take it back), and it leaves the
 * list. An unavailable project just leaves the list; any remaining files are kept.
 */
export async function deleteProject(/** @type {string} */ id) {
  const found = (await readState()).recent.find((r) => r.id === id);
  if (!found) throw new ProjectError('no such project', 404);
  const canonical = (/** @type {string} */ path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  if ([libraryRoot(), savedRoot()].some(path => canonical(path) === canonical(found.path))) throw new ProjectError('Library roots cannot be deleted.', 403);
  /* there (with a film or none): to the recycle bin; a folder gone is only taken off the list */
  if (projectMissing(found.path) !== 'folder') await recycle(found.path, 'project');
  await forgetProject(id);
}

/** Hide a project from the list, including when the library finds its folder again. Open editors keep their id. */
export async function unlistProject(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (entry.unlisted) return;
    entry.unlisted = true;
    await writeState(state);
  });
}

/**
 * Take a project off the desktop sidebar's list, or put it back. Only the sidebar's: it stays on the projects list, and
 * opening it again (markOpened, openProject) puts it back.
 */
export async function setOnSidebar(/** @type {string} */ id, /** @type {boolean} */ on) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (!entry.offSidebar === on) return;
    if (on) delete entry.offSidebar; else entry.offSidebar = true;
    await writeState(state);
  });
}

/** Drop the registration of a project after deletion. */
export async function forgetProject(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    state.recent = state.recent.filter((r) => r.id !== id);
    await writeState(state);
  });
}

/** SHA-256 of a file, read in stream (a project may hold big media). @param {string} path @returns {Promise<string>} */
function fileSha256(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * What a project folder holds, for checking a copy: each file's relative path → its size and SHA-256, hidden parts
 * included (the project's own `.bobbyfilm/` too). Links and special files are not part of it.
 * @param {string} dir
 * @returns {Promise<Map<string, { size: number, sha256: string }>>}
 */
export async function folderManifest(dir) {
  /** @type {Map<string, { size: number, sha256: string }>} */
  const out = new Map();
  const walk = async (/** @type {string} */ rel) => {
    const at = rel ? join(dir, rel) : dir;
    for (const e of await readdir(at, { withFileTypes: true })) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(name);
      else if (e.isFile()) {
        const info = await stat(join(dir, name));
        out.set(name, { size: info.size, sha256: await fileSha256(join(dir, name)) });
      }
    }
  };
  await walk('');
  return out;
}

/** Total bytes of a manifest. @param {Map<string, { size: number }>} manifest */
const manifestBytes = (manifest) => [...manifest.values()].reduce((n, file) => n + file.size, 0);

/** Free bytes on the volume holding `dir`; NaN when the platform does not say. */
async function freeBytes(/** @type {string} */ dir) {
  try {
    const s = await statfs(dir);
    return Number.isFinite(s.bavail) ? s.bavail * s.bsize : NaN;
  } catch { return NaN; }
}

/** Whether `needed` bytes fit in `free` bytes: unknown free space never blocks a copy. @param {number} needed @param {number} free */
export function fitsOnDisk(needed, free) {
  return !Number.isFinite(free) || needed <= free;
}

/**
 * Copy project folder `folder` to `target` for good: it has to fit on the destination's disk before a byte is written,
 * and the copy is checked against the original (every file present, same size and checksum) before anyone switches to
 * it. On any failure the partial copy goes and the original stays untouched.
 * @param {string} folder @param {string} target @param {string} into
 * @param {{ free: (dir: string) => Promise<number>, manifest: (dir: string) => Promise<Map<string, { size: number, sha256: string }>> }} o
 */
async function copyChecked(folder, target, into, { free, manifest }) {
  const before = await manifest(folder);
  const needed = manifestBytes(before);
  const room = await free(into);
  if (!fitsOnDisk(needed, room)) throw new Error(`not enough room at the destination: it needs ${needed} bytes, ${Number.isFinite(room) ? room : '?'} free`);
  try {
    await cp(folder, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    const after = await manifest(target);
    if (after.size !== before.size) throw new Error(`the copy is not whole: ${after.size} files of ${before.size}`);
    for (const [name, file] of before) {
      const copy = after.get(name);
      if (!copy) throw new Error(`the copy is missing ${name}`);
      if (copy.size !== file.size) throw new Error(`the copy of ${name} is not whole: ${copy.size} of ${file.size} bytes`);
      if (copy.sha256 !== file.sha256) throw new Error(`the copy of ${name} differs from the original (checksum)`);
    }
  } catch (e) {
    /* half a copy is no project: it goes (never to the trash, which could keep a broken copy around), the original stays */
    await rm(target, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

/**
 * Move the library: from now on new projects go to `to` (null: the default), and with `move` or `copy`, the projects
 * in the old library go with it, each folder whole (to "Name 2" when the new library already has a "Name").
 * `copy`: every project is copied to the new library, checked (file list, sizes, checksums; and the destination's free
 * space before the first byte), switched to, and the original folder is kept untouched where it was (`kept` says how
 * many). `move`: on the same disk the folder is renamed; across disks it is copied and checked the same way, then the
 * old folder goes to the Trash (an old folder the trash will not take stays on the old disk, named in `left`, the project
 * moved to the checked copy). When a copy does not fit or fails its check, the project stays where it was, untouched,
 * and is named in `failed` with the reason. Anything else in the old folder stays.
 * @param {string | null} to
 * @param {{
 *   move?: boolean, copy?: boolean,
 *   choose: (folder: string | null) => void | Promise<void>,
 *   free?: (dir: string) => Promise<number>,
 *   manifest?: (dir: string) => Promise<Map<string, { size: number, sha256: string }>>,
 * }} options
 */
export async function moveLibrary(to, { move = false, copy = false, choose, free = freeBytes, manifest = folderManifest }) {
  const from = libraryRoot();
  const previousSaved = savedRoot();
  await choose(to);
  const into = libraryRoot();
  /** @type {{ name: string, error: string }[]} */
  const failed = [];
  /** @type {{ name: string, path: string, error: string }[]} */
  const left = [];
  let moved = 0;
  if ((!move && !copy) || !relative(from, into) || sameFolder(from, into) || !existsSync(from)) return { moved, failed, left };
  await mkdir(into, { recursive: true });
  return exclusive(async () => {
    const state = await readState();
    const realFrom = realpathSync(from);
    for (const folder of libraryProjects(from, previousSaved)) {
      let target = join(into, basename(folder));
      for (let n = 2; existsSync(target); n++) target = join(into, `${basename(folder)} ${n}`);
      try {
        if (copy) {
          await copyChecked(folder, target, into, { free, manifest });
        } else {
          try {
            await rename(folder, target);
          } catch (e) {
            if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EXDEV') throw e;
            await copyChecked(folder, target, into, { free, manifest });
            /* the copy checked whole, the project is moved; an old folder the trash refuses stays, and is said */
            try { await moveToTrash(folder); }
            catch (e) { left.push({ name: basename(folder), path: folder, error: /** @type {Error} */ (e).message }); }
          }
        }
      } catch (e) {
        failed.push({ name: basename(folder), error: /** @type {Error} */ (e).message });
        continue;
      }
      moved++;
      const real = realpathSync(target);
      const was = join(realFrom, basename(folder));
      for (const r of state.recent) if (r.path === folder || r.path === was) r.path = real;
    }
    await writeState(state);
    return { moved, ...(copy ? { kept: moved } : {}), failed, left };
  });
}
