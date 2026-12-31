// @ts-check
/**
 * A film someone shared in the Community from BobbyFilm, fetched into a new project folder. Such a film is in no
 * repository: BobbyFilm's service keeps its files and, once a maintainer of the Community merged its listing, tells
 * anyone what they are (each file's path, size and SHA-256) and where to fetch each for a while.
 *
 * Nothing the service says is taken on trust. The Community's index carries the digest of the film's files as its
 * maintainers reviewed them (`manifest`): the list the service gives must have that digest, and every file fetched
 * must have the size and SHA-256 the list says, or nothing is kept. A path that leaves the folder, or names one of
 * Editor's own files that is not part of a film, is refused.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireOutsideInstallation } from '../../src/locations.mjs';
import { PROJECT_DIR, namesPath, projectMarks, projectShares } from '../../src/project-folder.mjs';
import { FetchError } from './fetch-error.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/* a maker: a name in the Community (underscores), or one from before it (dashes) */
const OWNER = /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_FILES = 1500;

const service = () => serviceUrl('API', 'http://127.0.0.1:4510');

/** Where BobbyFilm's service answers for a listed film; with `manifest`, the digest its files must have. */
export function hostedAddress(/** @type {string} */ owner, /** @type {string} */ name, /** @type {string} */ manifest = '') {
  return `${service()}/v1/community/films/${owner}/${name}${manifest ? `#${manifest}` : ''}`;
}

/** Where BobbyFilm's service gives a listed article's cover, without the article (a 302 to where anyone fetches it). */
export function tutorialCoverAddress(/** @type {string} */ owner, /** @type {string} */ name) {
  return `${service()}/v1/community/tutorials/${owner}/${name}/cover`;
}

/**
 * A listed film's address as its parts, or null when it is not one: only an address of BobbyFilm's own service is.
 * @param {unknown} url @returns {{ owner: string, name: string, manifest: string | null } | null}
 */
export function parseHosted(url) {
  if (typeof url !== 'string' || !url.startsWith(`${service()}/v1/community/films/`)) return null;
  const m = /^([^/#?]+)\/([^/#?]+)(?:#([a-f0-9]{64}))?$/.exec(url.slice(`${service()}/v1/community/films/`.length));
  return m && OWNER.test(m[1]) && NAME.test(m[2]) && m[2].length <= 40 ? { owner: m[1], name: m[2], manifest: m[3] ?? null } : null;
}

/** Whether a path is one a shared film may hold: inside its folder, a name any system keeps, nothing of a tool's own. */
function filmPath(/** @type {unknown} */ path) {
  if (typeof path !== 'string' || !path || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  return parts[0] !== '.git' && !parts.includes('node_modules');
}

/**
 * Whether a file of a film is one this BobbyFilm takes: of Editor's folder, only what an installed plugin shares
 * (projectShares; a film shared before it was `.bobbyfilm` has it in `.film`). One it does not take is left out, not the
 * film: a later BobbyFilm may share more of that folder (the film's markers), and a film shared from it still opens here.
 */
function takes(/** @type {string} */ path) {
  const top = path.slice(0, path.indexOf('/') + 1);
  if (top !== `${PROJECT_DIR}/` && top !== '.film/') return true;
  const kept = path.replace(/^\.film\//, `${PROJECT_DIR}/`);
  return projectShares().some((pattern) => namesPath(pattern, kept));
}

/** The digest of a film's files as the Community's index carries it: of `[path, size, sha256]`, in the order of the paths. */
export function manifestOf(/** @type {{ path: string, bytes: number, sha256: string }[]} */ files) {
  const rows = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((file) => [file.path, file.bytes, file.sha256]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** A folder in `root` named `name`, or `name 2`, `name 3`…: never an existing one. */
function freeFolder(/** @type {string} */ root, /** @type {string} */ name) {
  const clean = trimEnds(name.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' '), (c) => c === '.' || /\s/.test(c)).slice(0, 80) || 'Film';
  let candidate = join(root, clean);
  for (let n = 2; existsSync(candidate); n += 1) candidate = join(root, `${clean} ${n}`);
  return candidate;
}

/* what the service listed of a film, kept a few minutes (its addresses are good for an hour): its README's pictures
   are fetched one by one as its page shows them, each without asking again */
const LISTED_FOR = 10 * 60 * 1000;
/** @type {Map<string, { at: number, read: Promise<{ listed: any, files: { path: string, bytes: number, sha256: string, url: string }[], render: { path: string, bytes: number, sha256: string, url: string } | null }> }>} */
const listings = new Map();


/** A `src` as written in a page, the path it names in the folder (`./a b.mp4#t=1` → `a b.mp4`); null for another site. */
function srcPath(/** @type {string} */ value) {
  let path = value.trim().replace(/[?#].*$/, '').replace(/^(\.\/)+/, '');
  if (!path || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) return null;
  try { path = decodeURIComponent(path); } catch { /* as written */ }
  return path.normalize('NFC');
}

/**
 * Whether one of these files of a film (bobbyfilm.html, its own text) plays `name` as a clip: a film shared with a clip of
 * the name its render is written to (`<folder>.mp4`) listed that clip as its render (2026-12, before Editor told them
 * apart), and made one's own without it the film had nothing to play.
 * @param {string} folder @param {string[]} paths @param {string} name
 */
async function playsFile(folder, paths, name) {
  for (const path of paths) {
    const text = await readFile(join(folder, ...path.split('/')), 'utf8').catch(() => '');
    for (const m of text.matchAll(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
      if (srcPath(m[1] ?? m[2] ?? m[3] ?? '') === name.normalize('NFC')) return true;
    }
  }
  return false;
}

/**
 * Ask BobbyFilm's service what a listed film holds. The listing's own digest must match the one the Community's index
 * carries (`film.manifest`) when there is one, and every path must stay inside the project before anything is fetched.
 * @param {{ owner: string, name: string, manifest: string | null }} film
 * @param {{ signal?: AbortSignal, fetch?: typeof fetch }} options
 */
async function listHosted(film, { signal, fetch: get = serviceFetch } = {}) {
  const res = await get(hostedAddress(film.owner, film.name), { signal: signal ?? null }).catch(() => {
    if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled');
    throw new FetchError('The film could not be reached. Check your connection and try again.', 502, 'network');
  });
  if (res.status === 404) throw new FetchError('This film is no longer in the Community.', 404, 'access');
  if (!res.ok) throw new FetchError(`The film could not be listed (${res.status}).`, 502, 'network');
  const answer = await res.json().catch(() => null);
  const body = answer && typeof answer === 'object' ? /** @type {any} */ (answer).film : null;
  if (!body || typeof body !== 'object' || !Array.isArray(body.files) || body.files.length > MAX_FILES) {
    throw new FetchError('What BobbyFilm\'s service answered is not a film.', 502, 'failed');
  }
  /** @type {{ path: string, bytes: number, sha256: string, url: string }[]} */
  const files = [];
  for (const file of body.files) {
    if (!file || typeof file !== 'object' || !filmPath(file.path) || typeof file.url !== 'string'
      || !/^https?:\/\//i.test(file.url) || !Number.isInteger(file.bytes) || file.bytes < 0
      || typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)) {
      throw new FetchError('What BobbyFilm\'s service answered is not a film.', 502, 'failed');
    }
    files.push({ path: file.path, bytes: file.bytes, sha256: file.sha256, url: file.url });
  }
  const marks = projectMarks().filter((mark) => !mark.startsWith('.'));
  const legacy = marks.includes('bobbyfilm.html') && !files.some(f => f.path === 'bobbyfilm.html') && files.find(f => f.path === 'film.html');
  if (body.remixable === false || (legacy && body.remixable !== true)) {
    throw new FetchError('The creator made this film available for viewing only.', 403, 'access');
  }
  if (film.manifest && manifestOf(files) !== film.manifest) {
    throw new FetchError('The film is not the one the Community lists.', 502, 'failed');
  }
  // OpenFilm's entry has a different basename. Verify the source names and
  // digests first. Only the local destination changes, never the file bytes.
  if (legacy) {
    if (files.some(f => f.path.toLowerCase() === 'bobbyfilm.html')) throw new FetchError('Ambiguous film entry.', 422, 'not-a-project');
    legacy.path = 'bobbyfilm.html';
  }
  if (!marks.some((mark) => files.some((f) => f.path === mark))) {
    throw new FetchError('There is no file BobbyFilm opens in what the service listed.', 422, 'not-a-project');
  }
  const renderPath = typeof body.render === 'string' ? body.render : null;
  const render = renderPath ? files.find((f) => f.path === renderPath) ?? null : null;
  /* the render is taken only when this film actually plays it as a clip (fetchHostedProject decides that) */
  const kept = files.filter((f) => f.path !== renderPath && takes(f.path));
  return { listed: body, files: kept, render: render && takes(render.path) ? render : null };
}

/** listHosted, its answer kept a few minutes (only as the service answers it: a `fetch` of one's own asks each time) */
function listHostedKept(/** @type {{ owner: string, name: string, manifest: string | null }} */ film, /** @type {{ signal?: AbortSignal, fetch?: typeof fetch }} */ options = {}) {
  if (options.fetch && options.fetch !== serviceFetch && options.fetch !== fetch) return listHosted(film, options);
  const key = `${film.owner}/${film.name}#${film.manifest ?? ''}`;
  const kept = listings.get(key);
  if (kept && Date.now() - kept.at < LISTED_FOR) return kept.read;
  const read = listHosted(film, { ...options, signal: undefined });
  listings.set(key, { at: Date.now(), read });
  read.catch(() => { if (listings.get(key)?.read === read) listings.delete(key); });
  return read;
}

/**
 * One listed file fetched to `to`, checked against its size and SHA-256 as it comes; `onBytes`, told of each piece.
 * @param {typeof fetch} get @param {{ path: string, bytes: number, sha256: string, url: string }} file @param {string} to
 * @param {AbortSignal | undefined} signal @param {(n: number) => void} onBytes
 */
async function fetchListed(get, file, to, signal, onBytes) {
  const res = await get(file.url, { signal: signal ?? null });
  if (!res.ok || !res.body) throw new FetchError(`A file of the film could not be fetched (${res.status}).`, 502, 'network');
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream<Uint8Array>} */ (res.body)), async function* check(source) {
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > file.bytes) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
      hash.update(chunk);
      onBytes(chunk.length);
      yield chunk;
    }
  }, createWriteStream(to));
  if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
}

/**
 * Fetch a listed film into `library`, as a folder of its own named after its title. Resolves to that folder; a film
 * that cannot be had whole leaves nothing behind. `only`: just the files whose paths it takes (a film's page reads its
 * README, not the whole project), as checked as all of them.
 * @param {{ owner: string, name: string, manifest: string | null }} film
 * @param {{ library: string, onProgress?: (p: { phase: 'lookup' | 'download', percent: number | null, bytes: number, total: number | null }) => void,
 *   signal?: AbortSignal, maxBytes?: number, fetch?: typeof fetch, only?: (file: { path: string, bytes: number }) => boolean }} options
 */
export async function fetchHostedProject(film, { library, onProgress = () => {}, signal, maxBytes = 1100 * 1024 * 1024, fetch: get = serviceFetch, only }) {
  try { requireOutsideInstallation(library); }
  catch (e) { throw new FetchError(/** @type {Error} */ (e).message, 400); }
  const stopped = () => { if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled'); };
  onProgress({ phase: 'lookup', percent: null, bytes: 0, total: null });
  const { listed, files: all, render } = await listHosted(film, { signal, fetch: get });
  const files = only ? all.filter((f) => only(f)) : all;
  let total = files.reduce((n, f) => n + f.bytes, 0);
  const tooBig = () => new FetchError(`It is bigger than ${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MB, so it was stopped.`, 413, 'too-big');
  if (total > maxBytes) throw tooBig();

  const folder = freeFolder(library, typeof listed.title === 'string' && listed.title.trim() ? listed.title : film.name);
  let got = 0;
  const pending = [...files];
  /** @param {{ path: string, bytes: number, sha256: string, url: string }} file */
  const fetchOne = async (file) => {
    stopped();
    /* a film shared before Editor's folder in a project was `.bobbyfilm` keeps what it holds there in `.film`: put where Editor reads it now */
    const to = join(folder, ...file.path.replace(/^\.film\//, `${PROJECT_DIR}/`).split('/'));
    if (!to.startsWith(folder + sep)) throw new FetchError('What BobbyFilm\'s service answered is not a film.', 502, 'failed');
    await mkdir(dirname(to), { recursive: true });
    await fetchListed(get, file, to, signal, (n) => {
      got += n;
      onProgress({ phase: 'download', percent: Math.min(100, Math.round((got / total) * 100)), bytes: got, total });
    });
  };
  try {
    await mkdir(folder, { recursive: true });
    /* its render goes too when the film plays it as a clip: what opens it is fetched first, to read */
    if (render && !only) {
      const opens = projectMarks().filter((mark) => !mark.startsWith('.'));
      const first = pending.filter((f) => opens.includes(f.path));
      for (const file of first) { pending.splice(pending.indexOf(file), 1); await fetchOne(file); }
      if (await playsFile(folder, first.map((f) => f.path), render.path)) {
        total += render.bytes;
        if (total > maxBytes) throw tooBig();
        pending.push(render);
      }
    }
    /* three at a time; a few small ones (`only`: a page waits for them) all at once. Once one fails the rest stop,
       and all workers settle before the folder is removed, so no late write can recreate it. */
    let failed = false;
    const workers = Array.from({ length: Math.min(only ? 8 : 3, pending.length) }, async () => {
      for (let file = pending.shift(); file && !failed; file = pending.shift()) {
        try { await fetchOne(file); } catch (e) { failed = true; throw e; }
      }
    });
    const results = await Promise.allSettled(workers);
    const first = results.find((r) => r.status === 'rejected');
    if (first) throw first.reason;
    return folder;
  } catch (e) {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled');
    if (e instanceof FetchError) throw e;
    throw new FetchError('The film could not be fetched. Check your connection and try again.', 502, 'network');
  }
}
