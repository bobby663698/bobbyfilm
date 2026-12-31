/**
 * Editor's API, as the editor calls it (editor/server/server.mjs). Same origin, so the launch key travels as the
 * cookie `/open` set; writes are refused from any other origin.
 */
import { partsAll } from './editor/parts.ts';
import { editorHost, type HostWritingModel } from '@/lib/host';
import { watchEditorVersion } from '@/lib/editor-version';

/** `working`: an agent of the app's chat is working in it right now (it cannot be deleted meanwhile). */
/** GET /api/version: this Editor's, and npm's latest (null when never learnt; `checking` false: never asked). */
/** What the desktop sidebar says of the room BobbyFilm takes (editor/server/storage.mjs storageHint): the caches that can
 * be cleared, the budget, whether auto-clearing is on, and what is low on disk. */
export type StorageHint = { clearable: number; budget: number; auto: boolean; low: { free: number; keep: number; clearable: number } | null };

/** Custom face retouching preset persisted in Editor's home (editor/server/beauty-presets.mjs). */
export interface BeautyPreset {
  id: string;
  name: string;
  vars: Record<string, string>;
  thumbnail: string | null;
  createdAt: string;
}

export interface EditorVersion { version: string; latest: string | null; newer: boolean; checkedAt: number | null; checking: boolean; source: boolean;
  /** the update Editor runs from the top bar (lib/web-update), or one that failed */
  update?: { status: 'updating' | 'failed'; version: string; error?: string } }

/** `cover`: when a standalone picture was set. `coverVersion`: the editor's designed cover on the projects list. */
export type Project = { id: string; path: string; name: string; openedAt: number; missing: boolean; missingReason?: 'folder'; working?: boolean; cover?: number; coverVersion?: string; duration?: number; clips?: number; films?: number;
  /** taken off the desktop sidebar's list (still on the projects list) */
  offSidebar?: boolean };
/**
 * A project as Editor reads it for its page: the project, where its files are served for its pages (`folder`, on the
 * projects' origin), the project it is a part of (`outer`: a part's folder's name and which kind of part it is), and
 * what the plugins on add as they open it (their `opened` hooks: the film library's film as it reads now, its
 * revision, whether bobbyfilm.html is missing), by their names.
 */
export type ProjectRead = { project: Project; folder: string; outer?: { id: string; name: string; folder: string; kind?: string }; [added: string]: unknown };
export type MediaFile = { path: string; kind: 'video' | 'image' | 'audio' | 'page' | 'other'; size: number; mtime: number; added?: number };
export type Listing = { files: MediaFile[]; folders: string[]; pages: { path: string; size: number; mtime: number; part?: boolean }[]; links?: Record<string, { to: string; missing?: boolean }> };
/** Media a project is missing (editor/server/media-reconnect.mjs): a link that leads nowhere (`linked`), or a file its clips name that is gone; `was`: where it was. */
/** What the listed projects take on disk, the biggest first, in bytes: `clearable` is the cache that is made again when needed. */
/** What bobbyfilm takes on disk (editor/server/storage.mjs): each project by kind (`linked`: a folder elsewhere, opened in
    place), and bobbyfilm's other folders */
export type ProjectUsage = { id: string; name: string; path: string; linked?: boolean; total: number; media: number; cache: number; clearable: number; history: number; talk: number };
export type StorageUsage = {
  projects: ProjectUsage[]; total: number; clearable: number;
  places?: { saved: number; skills: number; app: number };
};
export type MissingMedia = { path: string; name: string; folder: boolean; linked: boolean; was: string };
/**
 * How a media file was made (editor/server/media-made.mjs): the words it was asked with, who made it with which model,
 * the rest of what was asked, the files it was made from (each where it is now; null: gone), every version of the
 * thing in the project (this one among them, the oldest first; alone: none), whose it is when it was found on the
 * web, and the same asked once more.
 */
export interface MediaMade {
  verb: string; found: boolean; words: string; by: string; model?: string; at: number; args: Record<string, string>;
  refs?: { as: string; path: string | null; name: string }[]; versions?: string[]; credit?: string; page?: string;
  again?: { verb: string; args: Record<string, string | true | string[]>; via: string; model?: string };
}
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>) {
    super(message);
  }
}

/** Writes on their way (edits, renames…): a reload for a new Editor waits for them (editorVersion). */
let writing = 0;

/** `/api/<path>`, its JSON answer; an ApiError when Editor refuses (lib/plugin-api calls a plugin's routes this way). */
export async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const write = (rest.method ?? 'GET') !== 'GET';
  if (write) writing += 1;
  try {
    const res = await fetch(`/api/${path}`, {
      ...rest,
      headers: json === undefined ? rest.headers : { 'content-type': 'application/json', ...rest.headers },
      body: json === undefined ? rest.body : JSON.stringify(json),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) markLocked();
    if (!res.ok) throw new ApiError(String(body.error ?? `Editor answered ${res.status}`), res.status, body);
    return body as T;
  } finally {
    if (write) writing -= 1;
  }
}

const p = (id: string) => `projects/${encodeURIComponent(id)}`;

/** Editor's own preferences, the same for every project (editor/server/prefs.mjs). */
export interface EditorPrefs {
  proxies: { on: boolean; height: 540 | 720 | 1080 };
  seenVersion: string | null;
  projectsFolder: string | null;
  autoVersions: boolean;
  /** the keyboard shortcuts: the scheme in use and the custom ones (lib/keymap `KeyPrefs`, checked there) */
  keys?: unknown;
  /** the library drawer's categories as arranged in Settings › Advanced (lib/library-categories), null: bobbyfilm's */
  libraryCategories?: { order: string[]; off: string[] } | null;
  /** names the person gave packs that are not theirs (a note: the pack's own name kept), by the pack's id */
  packNames?: Record<string, string> | null;
  /** the library's things the person took out of their packs, by their ids */
  hiddenItems?: string[] | null;
}
/** Where the projects library is (src/locations.mjs): the folder, its default, whether the person chose it, the free space on its disk, how many projects are in it. */
export interface EditorLocation { path: string; default: string; chosen: boolean; free: number | null; count: number }
export interface EditorLocations { projects: EditorLocation; saved: { path: string; target: string; followsProjects: boolean } }
interface StorageMove {
  moved: number;
  /** set in copy mode: copies switched to, with the originals kept untouched */
  kept?: number;
  failed: { name: string; error: string }[];
  left: { name: string; path: string; error: string }[];
  savedMove: { recycled: boolean; from: string } | null;
  locations: EditorLocations;
}
/** Said on the window when they change, for what plays by them (the preview's proxies). */
export const PREFS_EVENT = 'bobbyfilm:prefs';
/** Said on the window when the library moved, for the Projects list. */
export const LIBRARY_EVENT = 'bobbyfilm:library';

/** A problem as Editor keeps it (src/problems.mjs): when, what it was about, what it said. */
export interface EditorProblem {
  t: string;
  area: string;
  what: string;
  agent?: string;
  step?: string;
}

export const api = {
  /** this Editor's version and the latest bobbyfilm on npm; `check`: ask npm now */
  version: (check = false) => call<EditorVersion>(`version${check ? '?check=1' : ''}`),
  /** the newest bobbyfilm, run in the background (`bobbyfilm update`): Editor starts again on it; refused (ApiError, `body.code`) while busy */
  update: () => call<{ update: NonNullable<EditorVersion['update']> }>('update', { method: 'POST', json: {} }),
  /** `bobbyfilm doctor`, run by this Editor: the report to paste into an issue (src/doctor.mjs) */
  doctor: (signal?: AbortSignal) => call<{ ok: boolean; text: string }>('doctor', { signal }),
  /** what went wrong in the last two weeks, newest first (src/problems.mjs) */
  problems: () => call<{ problems: EditorProblem[] }>('diagnostics/problems').then((r) => r.problems),
  /** the diagnostic file (server/diagnostics.mjs): `report` and the rest, zipped into the exports folder and shown there */
  exportDiagnostics: (report: string, conversations: boolean) => call<{ path: string; files: string[]; conversations: boolean }>('diagnostics/export', { method: 'POST', json: { report, conversations } }),
  projects: (includeUnlisted = false) => call<{ projects: Project[] }>(`projects${includeUnlisted ? '?all=1' : ''}`).then((r) => r.projects),
  prefs: () => call<EditorPrefs>('prefs'),
  /** where new projects and personal assets go, and the free space on the projects disk */
  locations: () => call<EditorLocations>('locations'),
  /** the room every project takes and what of it is cache that can be cleared (editor/server/storage.mjs); cleared, the bytes that came back */
  storage: () => call<StorageUsage>('storage'),
  storageHint: () => call<StorageHint>('storage/hint'),
  beautyPresets: () => call<{ presets: BeautyPreset[] }>('beauty-presets').then((r) => r.presets),
  saveBeautyPreset: (input: { name: string; vars: Record<string, string>; thumbnail: string | null }) =>
    call<{ preset: BeautyPreset; presets: BeautyPreset[] }>('beauty-presets', { method: 'POST', json: input }),
  renameBeautyPreset: (id: string, name: string) =>
    call<{ preset: BeautyPreset; presets: BeautyPreset[] }>(`beauty-presets/${encodeURIComponent(id)}`, { method: 'PATCH', json: { name } }),
  deleteBeautyPreset: (id: string) =>
    call<{ presets: BeautyPreset[] }>(`beauty-presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearForHint: () => call<{ freed: number; hint: StorageHint }>('storage/hint/clear', { method: 'POST', json: {} }),
  clearStorage: () => call<StorageUsage & { freed: number }>('storage/clear', { method: 'POST', json: {} }),
  /** move the library to `path` (null: the default); with `copy` its projects are copied, checked and switched to with the originals kept, with `move` they are moved (those that could not are in `failed`) */
  /** `failed`: projects that stay where they were; `left`: moved across disks, their old folder left there (the trash would not take it); `kept`: copied and switched, originals kept */
  moveLibrary: (path: string | null, mode: 'copy' | 'move' | false) => call<StorageMove>('locations/projects', { method: 'PUT', json: { path, move: mode === 'move', copy: mode === 'copy' } }).then((done) => {
    window.dispatchEvent(new Event(LIBRARY_EVENT));
    return done;
  }),
  moveSaved: () => call<StorageMove>('locations/saved', { method: 'PUT' }),
  /** a project's folder, shown in the system's file manager */
  revealProject: (id: string) => call<object>(`projects/${encodeURIComponent(id)}/reveal`, { method: 'POST', json: {} }),
  /** one of them in the system's file manager */
  openLocation: (which: keyof EditorLocations) => call<{ ok: true }>(`locations/${which}`, { method: 'POST', json: {} }),
  setPrefs: (patch: { proxies?: Partial<EditorPrefs['proxies']>; seenVersion?: string; projectsFolder?: string | null; keys?: unknown; autoVersions?: boolean; libraryCategories?: EditorPrefs['libraryCategories']; packNames?: EditorPrefs['packNames']; hiddenItems?: EditorPrefs['hiddenItems'] }) => call<EditorPrefs>('prefs', { method: 'PATCH', json: patch }).then((prefs) => {
    if (patch.autoVersions === undefined || Object.keys(patch).length > 1) window.dispatchEvent(new Event(PREFS_EVENT));
    return prefs;
  }),
  /** the system's folder dialog, opened by Editor (a page in a browser cannot learn a path): the folder, or null when
      cancelled; throws (501) where this system has none */
  pickFolder: (title: string, at?: string) => call<{ path: string | null }>('pick-folder', { method: 'POST', json: { title, ...(at ? { at } : {}) } }).then((r) => r.path),
  /** a new project: named, and made with what the plugins on add (editor/parts `project.create`, Editor's `created` hooks read it) */
  newProject: (name?: string) => call<{ project: Project }>('projects', { method: 'POST', json: { ...Object.assign({}, ...partsAll('project.create').map((made) => made())), name } }).then((r) => r.project),
  duplicateProject: (id: string, name: string) => call<{ project: Project }>(`${p(id)}/duplicate`, { method: 'POST', json: { name } }).then((r) => r.project),
  /** open a folder (its full path) as a project: made one when it is not yet */
  openFolder: (path: string) => call<{ project: Project }>('projects', { method: 'POST', json: { path } }).then((r) => r.project),
  rename: (id: string, name: string) => call<{ project: Project }>(p(id), { method: 'PATCH', json: { name } }).then((r) => {
    editorHost?.projectChanged?.(r.project);
    return r.project;
  }),
  deleteProject: (id: string) => call<object>(p(id), { method: 'DELETE' }),
  unlistProject: (id: string) => call<object>(`${p(id)}/listing`, { method: 'DELETE' }),
  /** off the desktop sidebar's list only: the projects list keeps it, and opening it puts it back there */
  offSidebar: (id: string) => call<object>(`${p(id)}/sidebar`, { method: 'DELETE' }),
  /** the project as Editor reads it, with what its plugins add (the film library: its film) */
  read: async (id: string, signal?: AbortSignal) => {
    const read = await call<ProjectRead>(p(id), { signal });
    if (typeof read?.rev !== 'string' || !read.project) throw new Error('Editor did not return the project.');
    return read;
  },
  /** the person opened it here: the one `bobbyfilm open` alone comes back to */
  opened: (id: string) => call<{ project: Project }>(`${p(id)}/opened`, { method: 'POST' }),
  files: (id: string) => call<Listing>(`${p(id)}/files`),
  /** another project's media, with where its files are served (the drawer's Other projects, the Library's Projects) */
  filesWithFolder: (id: string) => call<Listing & { folder: string }>(`${p(id)}/files?folder=1`),
  /** a file of another project's media copied into this one's assets: its path here */
  fromProject: (id: string, project: string, path: string) => call<{ path: string }>(`${p(id)}/files/from-project`, { method: 'POST', json: { project, path } }).then((r) => r.path),
  /** what the project's media is missing, and the same looked for again in a folder the person points at */
  missingMedia: (id: string) => call<{ missing: MissingMedia[] }>(`${p(id)}/files/missing`).then((r) => r.missing),
  /** how the project's media was made, by path */
  mediaMade: (id: string) => call<{ made: Record<string, MediaMade> }>(`${p(id)}/files/made`).then((r) => r.made),
  reconnectMedia: (id: string, folder: string) => call<{ found: number; missing: MissingMedia[] }>(`${p(id)}/files/reconnect`, { method: 'POST', json: { folder } }),
  /** words written by the person's own agent (editor/server/agent-write.mjs): a canvas's note, a prompt; 409 without one */
  agentWrite: (id: string, prompt: string, inputs: string[], model?: HostWritingModel, attachments: string[] = []) =>
    call<{ text: string }>(`${p(id)}/agent-write`, { method: 'POST', json: { prompt, inputs, model, attachments } }),
  /** the same, each piece of the words to `onDelta` as the agent writes it; the whole at the end */
  agentWriteStream: async (id: string, prompt: string, inputs: string[], model: HostWritingModel | undefined, attachments: string[], onDelta: (delta: string) => void, signal?: AbortSignal): Promise<{ text: string }> => {
    const res = await fetch(`/api/${p(id)}/agent-write`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, inputs, model, attachments, stream: true }),
    });
    if (res.status === 401) markLocked();
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(String(body.error ?? `Editor answered ${res.status}`), res.status, body);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      rest += value ?? '';
      const lines = done ? [rest] : rest.split('\n');
      rest = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const said = JSON.parse(line) as { delta?: string; text?: string; error?: string; code?: string };
        if (typeof said.delta === 'string') onDelta(said.delta);
        else if (typeof said.text === 'string') return { text: said.text };
        else if (said.error) throw new ApiError(said.error, 200, { error: said.error, ...(said.code ? { code: said.code } : {}) });
      }
      if (done) throw new ApiError('The agent stopped without an answer.', 200, {});
    }
  },
  /**
   * the loudness of a part of a file's sound (its own seconds): integrated LUFS (null: silent) and true peak; `stream`:
   * which of its sounds (bobbyfilm.html's #track=), the first without one
   */
  loudness: (id: string, path: string, from: number, to: number, stream?: number) => call<{ lufs: number | null; peak: number | null }>(
    `${p(id)}/media?what=loudness&path=${encodeURIComponent(path)}&from=${from}&to=${to}${stream && stream > 1 ? `&track=${stream}` : ''}`,
  ),
  /** a video's frame (`ms` of its own time) made a still beside it; answers its path */
  freezeFrame: (id: string, path: string, ms: number) => call<{ path: string }>(`${p(id)}/files/still`, { method: 'POST', json: { path, ms } }).then((r) => r.path),
  /** The project's own cover for its card (editor/server/cover.mjs): a picture from this computer, or a picture of the
      project (a plugin sets one of its own: the film library a frame of the film). Each answers when it was set. */
  setCover: (id: string, from: { file: Blob } | { path: string }) => call<{ cover: number | null }>(`${p(id)}/cover`,
    'file' in from ? { method: 'PUT', body: from.file, headers: { 'content-type': 'application/octet-stream' } } : { method: 'POST', json: from }).then((r) => r.cover),
  /** a file of the project into the trash */
  removeFile: (id: string, path: string) => call<object>(`${p(id)}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  /** A clip trimmed, its sound or its shots taken out, cropped to a shape, on this computer (editor/server/clip-tools.mjs). */
  clipTool: (id: string, body: { op: 'trim' | 'audio' | 'crop' | 'shots' | 'join'; path: string; from?: number; to?: number; ratio?: string; most?: number; work?: boolean; then?: string }) =>
    call<{ paths: string[]; times?: number[] }>(`${p(id)}/clip-tools`, { method: 'POST', json: body }),
  clearCover: (id: string) => call<{ cover: null }>(`${p(id)}/cover`, { method: 'DELETE' }).then(() => null),
  /**
   * Something made with the person's services, as `bobbyfilm get <verb>` makes it (editor/server/get.mjs): answered
   * once it is made, with its receipt (JSON, as text), or why not. A video asks the person first (SpendAsks), unless
   * `yes`: the person asked for it themselves (a node's Make). Not a write a reload waits for: it may take minutes,
   * and aborting it (`signal`) stops it. A run the service's account had too little for throws with `reason: 'balance'`.
   */
  make: async (folder: string, verb: string, args: Record<string, unknown>, pick: { via?: string; model?: string; yes?: boolean }, signal?: AbortSignal) => {
    const res = await fetch('/api/get', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder, verb, args, ...pick }) });
    if (res.status === 401) markLocked();
    const body = await res.json().catch(() => ({})) as { ok?: boolean; text?: string; error?: string; reason?: string };
    if (!res.ok || !body.ok) throw Object.assign(new Error(body.text ?? body.error ?? `Editor answered ${res.status}`), body.reason ? { reason: body.reason } : {});
    return body.text ?? '';
  },
  answerAsk: (askId: string, allow: boolean) => call<{ answered: boolean }>(`get/asks/${encodeURIComponent(askId)}`, { method: 'POST', json: { allow } }),
  /** the provider's own page for its balance, opened in the person's browser */
  openBilling: (providerId: string) => call<Record<string, never>>(`providers/${encodeURIComponent(providerId)}/billing`, { method: 'POST' }),
  /** clips (by id), clips together (a group) and files (by path) of a project put in Saved (editor/server/saved.mjs):
      each one's place there */
  save: (id: string, what: { clips?: SavedAsk[]; groups?: Array<SavedAsk & { ids: string[] }>; files?: Array<SavedAsk & { path: string }>; into?: string }) => (
    call<{ paths: string[] }>(`${p(id)}/saved`, { method: 'POST', json: what }).then((r) => r.paths)
  ),
  /** a thing of Saved (its `saved/` path) used in the project: a file imported (its place), or a bundle's files brought in
      and the clip, a group's clips or the page to put on the timeline */
  takeSaved: (id: string, path: string) => call<{ clip: Record<string, unknown> & { src: string }; keyframes?: Record<string, string> } | { clips: SavedGroupClip[]; keyframes?: Record<string, string> } | { path: string }>(
    `${p(id)}/saved/take`, { method: 'POST', json: { path } },
  ),
  /** a page of the project as text, with its rev (editor/server/page-text.mjs) */
  readPage: (id: string, path: string) => call<{ text: string; rev: string }>(`${p(id)}/page?path=${encodeURIComponent(path)}`),
  /** a page written (text null: taken away) when it is still the page of rev `expect` (null: none there yet); its new
      rev. `undo`: the write takes back one of Editor's (a paste undone) */
  writePage: (id: string, path: string, text: string | null, expect: string | null, undo = false) => (
    call<{ rev: string | null }>(`${p(id)}/page${/\.cube$/i.test(path) ? `?path=${encodeURIComponent(path)}` : ''}`,
      { method: 'PUT', json: { path, text, expect, ...(undo ? { undo: true } : {}) } }).then((r) => r.rev)
  ),
};

/** A clip of a saved group: its track counted from the group's top one, its time in seconds from the group's start. */
export type SavedGroupClip = { track: number; at: number; clip: Record<string, unknown> & { src: string } };

/** What is said of a thing put in Saved: a clip's id (a file's path beside it), a name, and how long and big it is. */
export type SavedAsk = { id?: string; name?: string; durationMs?: number; w?: number; h?: number };

/** What an agent's `bobbyfilm get` asks the person before it spends (editor/server/get.mjs). */
export type SpendAsk = {
  id: string; kind: 'video'; provider: string; model?: string; seconds?: number; prompt?: string;
};

/** What the person is told without a question (editor/server/get.mjs): a provider with no balance left for a run. */
export type EditorNotice = { id: string; kind: 'balance'; provider: string; providerId: string };

export type FolderEvent = { type: 'followed'; file: string | null; rev?: string; missing?: true } | { type: 'files'; paths?: string[]; reconnected?: number; made?: boolean } | { type: 'history' } | { type: 'open'; to: string }
  | { type: 'project-cover'; projectId: string }
  | { type: 'skills-changed' }
  | ({ type: 'community' } & import('./lib/community-live').CommunityEvent)
  | { type: 'history-progress'; op: string; phase: string; done: number; total: number }
  | { type: 'ask'; ask: SpendAsk } | { type: 'asked'; id: string } | { type: 'notice'; notice: EditorNotice } | { type: 'project'; project: Project }
  /* files in Editor's folder put back (an agent's turn undone), which the workbenches that show them read again */
  | { type: 'restored'; paths: string[] }
  /* its folder is there but bobbyfilm.html is not (an agent writing it again, or it lost): the project stays open and
     says so, until a `film` event says it is back */
  /* the project was deleted, or its folder is missing: its pages leave it */
  | { type: 'gone' }
  /* what one of bobbyfilm's own plugins told the pages, from its server code (lib/plugin-api `events`) */
  | { type: 'plugin'; plugin: string; data: unknown };

/**
 * Listen to a stream of events (a WebSocket: a browser's six HTTP connections to Editor stay free for the page's
 * requests, however many pages are open); returns a function that stops listening. It reconnects on its own;
 * `onBack` runs when it does (Editor stopped and started again: what changed meanwhile was not told). `watch`: this
 * stream says whether Editor answers (editorConnection), and reloads the page when Editor comes back as another
 * version (lib/editor-version); the page's own one does. It also tells Editor whether the page is in sight, so
 * `bobbyfilm open` opens a browser when no page is (a tab behind others, a minimized window).
 */
export function listen(path: string, on: (event: FolderEvent) => void, { onBack, watch = false, gone }: { onBack?: () => void; watch?: boolean; gone?: () => Promise<boolean> } = {}): () => void {
  const inSight = () => document.visibilityState === 'visible';
  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/${path}${watch ? `?visible=${inSight() ? 1 : 0}` : ''}`;
  const tell = () => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ visible: inSight() })); };
  if (watch) document.addEventListener('visibilitychange', tell);
  let socket: WebSocket | null = null;
  let stopped = false, lost = false, tries = 0;
  let again: ReturnType<typeof setTimeout> | null = null;
  const watcher = watch ? watchConnection() : null;
  if (watch) editorVersion ??= watchEditorVersion({
    version: () => fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => (typeof h?.version === 'string' ? h.version : null)),
    idle: () => writing === 0,
    reload: () => location.reload(),
    storage: (() => { try { return sessionStorage; } catch { return null; } })(),
  });
  const connect = () => {
    const s = new WebSocket(url());
    socket = s;
    s.onopen = () => {
      tries = 0;
      watcher?.up();
      if (lost) {
        lost = false;
        onBack?.();
        /* back as another version (a newer bobbyfilm, or the desktop app's): this page's code is reloaded to match */
        if (watch) void editorVersion?.back();
      }
    };
    s.onmessage = (e) => { try { on(JSON.parse(String(e.data)) as FolderEvent); } catch { /* not ours */ } };
    s.onclose = () => {
      if (stopped) return;
      lost = true;
      watcher?.down();
      /* refused, not gone: Editor is there but this browser has no key (the stream says no reason, a request does) */
      if (watch && tries === 0) void fetch('/api/version', { cache: 'no-store' }).then((r) => { if (r.status === 401) markLocked(); }, () => {});
      /* soon at first, then every second: Editor restarting (`bobbyfilm open` starts it afresh) is back within one
         or two, and waits a few for the pages before it */
      again = setTimeout(connect, Math.min(1000, 250 * 2 ** tries++));
      /* refused again and again while Editor answers: what it streams may be gone (a project deleted, its folder
         moved away), which reconnecting can't change; asked, and if so said once and left */
      if (gone && (tries === 3 || tries % 20 === 0)) {
        void gone().then((yes) => {
          if (!yes || stopped) return;
          stopped = true;
          if (again) clearTimeout(again);
          on({ type: 'gone' });
        }, () => {});
      }
    };
  };
  connect();
  return () => { stopped = true; if (again) clearTimeout(again); if (watch) document.removeEventListener('visibilitychange', tell); watcher?.stop(); socket?.close(); };
}

/** Which version of Editor served this page (see listen's `watch`). */
let editorVersion: ReturnType<typeof watchEditorVersion> | null = null;

/**
 * Whether Editor answers, for the notice when it does not: 'up', 'lost' (stopped a moment ago, reconnecting), 'gone'
 * (still not back), or 'locked': Editor answers but not this browser, which was never let in (its address was typed
 * or pasted without the key `bobbyfilm open` prints, or its key is another launch's). Waiting does not fix that one.
 */
export type Connection = 'up' | 'lost' | 'gone' | 'locked';
let connection: Connection = 'up';
const connectionListeners = new Set<() => void>();
export const editorConnection = {
  get: () => connection,
  subscribe(fn: () => void) { connectionListeners.add(fn); return () => { connectionListeners.delete(fn); }; },
};
/** Editor answered this page 401: it was never let in (see Connection). */
export function markLocked() { setConnection('locked'); }
function setConnection(next: Connection) {
  if (next === connection || (connection === 'locked' && next !== 'up')) return;
  connection = next;
  for (const fn of [...connectionListeners]) fn();
}
/** A moment without Editor is said, a long one more plainly. */
function watchConnection() {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => { for (const timer of timers) clearTimeout(timer); timers = []; };
  return {
    down() {
      if (timers.length || connection !== 'up') return;
      /* a blip (the computer woke, the stream was cut and came straight back) is not worth a notice */
      timers = [setTimeout(() => setConnection('lost'), 2000), setTimeout(() => setConnection('gone'), 20_000)];
    },
    up() { clear(); setConnection('up'); },
    stop: clear,
  };
}
/* One stream per project, shared by everyone listening on the page. */
const streams = new Map<string, { stop: () => void; listeners: Set<(event: FolderEvent) => void> }>();
export function projectEvents(id: string, on: (event: FolderEvent) => void): () => void {
  let stream = streams.get(id);
  if (!stream) {
    const listeners = new Set<(event: FolderEvent) => void>();
    const tell = (event: FolderEvent) => {
      if (listeners.size && event.type === 'project') editorHost?.projectChanged?.(event.project);
      for (const fn of [...listeners]) fn(event);
    };
    /* back after Editor was away: the film, the files and the history may all have changed meanwhile */
    const stop = listen(`${p(id)}/events`, tell, {
      onBack: () => { tell({ type: 'followed', file: null, rev: '' }); tell({ type: 'files' }); tell({ type: 'history' }); },
      /* off the list, or missing its folder: gone (an unreadable list says nothing). Without bobbyfilm.html it is a project
         with no film, not a gone one */
      /* every project Editor knows: one taken off the projects list is not gone */
      gone: () => call<{ projects: Project[] }>('projects?all=1').then((r) => { const found = r.projects.find((x) => x.id === id); return !found || found.missing; }),
    });
    stream = { stop, listeners };
    streams.set(id, stream);
  }
  stream.listeners.add(on);
  const mine = stream;
  return () => {
    mine.listeners.delete(on);
    if (!mine.listeners.size && streams.get(id) === mine) { mine.stop(); streams.delete(id); }
  };
}
