// @ts-check
/**
 * Whether a film opens for one who makes it their own: a page that asks for a file which is not there cannot play,
 * and a page that cannot be read cannot be opened at all. Checked from the project's own files, with what its pages
 * load from other sites kept beside the result (`network`) so a share can say what it needs the network for.
 *
 * The check runs while the person writes or before a share starts (`checkFilm`), keeps its last result for the
 * project (`remixCheckState`), and remembers the local files its pages were seen to load as it plays
 * (`keptLoads`) so they travel with the edit even when no reading of its files names them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, posix, relative, resolve } from 'node:path';

const KEPT_FILE = posix.join('.bobbyfilm', 'remix-loads.json');
/** @type {Map<string, FilmLoads>} */
const RESULTS = new Map();

/**
 * @typedef {{ name: string, url: string }} WebLibrary a site a film's page loads from, and what it is
 * @typedef {{ file: string, page: string }} MissingLoad a file a page asks for that is not in the project
 * @typedef {{ page: string, why: string }} UnopenedPage a page that cannot be opened as the film plays it
 * @typedef {{
 *   ok: boolean, network: WebLibrary[], pages: string[], files: string[],
 *   missing: MissingLoad[], unreadable: UnopenedPage[],
 * }} FilmLoads
 */

/** @param {string} path */
const insideRoot = (/** @type {any} */ root, path) => {
  const rel = relative(root, path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

/** Local files a page names (`src`, `href`, `poster`, `url()`), relative to that page, without the page itself. */
function localReferences(/** @type {string} */ page, /** @type {string} */ text) {
  /** @type {{ target: string, external: string | null }[]} */
  const out = [];
  const add = (/** @type {string} */ raw) => {
    const value = raw.trim();
    if (!value || value.startsWith('#') || /^(?:data|blob|about|javascript|mailto|tel):/i.test(value)) return;
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value)) { out.push({ target: value, external: value }); return; }
    const clean = decodeURI(value.split(/[?#]/)[0].replace(/\\/g, '/'));
    if (!clean) return;
    const dir = dirname(page).replace(/\\/g, '/');
    const joined = clean.startsWith('/') ? clean.replace(/^\/+/, '') : posix.normalize(posix.join(dir === '.' ? '' : dir, clean));
    if (joined.startsWith('..')) return;
    out.push({ target: joined, external: null });
  };
  for (const m of text.matchAll(/\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) add(m[1]);
  for (const m of text.matchAll(/@import\s*["']([^"']+)["']/gi)) add(m[1]);
  return out;
}

/** The origin and a readable name of an external address. */
function webLibrary(/** @type {string} */ raw) {
  const withScheme = raw.startsWith('//') ? `https:${raw}` : raw;
  try {
    const url = new URL(withScheme);
    return { name: url.hostname, url: url.origin };
  } catch { return { name: raw, url: raw }; }
}

/**
 * Checks whether the film opens as one who makes it their own will open it: every local file its pages ask for is
 * there and every page can be read. Its result is kept for `remixCheckState`.
 * @param {string} projectPath
 * @param {string} [folder]
 * @returns {Promise<FilmLoads>}
 */
export async function checkFilm(projectPath, folder) {
  const root = resolve(projectPath);
  /** @type {WebLibrary[]} */
  const network = [];
  const networkSeen = new Set();
  /** @type {MissingLoad[]} */
  const missing = [];
  /** @type {UnopenedPage[]} */
  const unreadable = [];
  /** @type {string[]} */
  const files = [];
  /** @type {Set<string>} */
  const queued = new Set();
  /** @type {string[]} */
  const queue = ['bobbyfilm.html'];
  queued.add('bobbyfilm.html');
  while (queue.length) {
    const page = /** @type {string} */ (queue.shift());
    const abs = join(root, page);
    let text;
    try {
      if (!existsSync(abs)) throw new Error('not there');
      text = await readFile(abs, 'utf8');
      if (!text.trim()) throw new Error('empty');
    } catch (e) {
      const why = /** @type {NodeJS.ErrnoException} */ (e);
      if (page === 'bobbyfilm.html') missing.push({ file: page, page });
      else unreadable.push({ page, why: why?.message ?? 'unreadable' });
      continue;
    }
    files.push(page);
    for (const ref of localReferences(page, text)) {
      if (ref.external) {
        const site = webLibrary(ref.external);
        if (!networkSeen.has(site.url)) { networkSeen.add(site.url); network.push(site); }
        continue;
      }
      const target = ref.target;
      if (!target || target === page) continue;
      const targetAbs = resolve(root, target);
      if (!insideRoot(root, targetAbs)) continue;
      if (!existsSync(targetAbs)) {
        if (!missing.some((m) => m.file === target && m.page === page)) missing.push({ file: target, page });
        continue;
      }
      if (extname(target).toLowerCase() === '.html' && !queued.has(target)) {
        queued.add(target);
        queue.push(target);
      }
    }
  }
  const result = { ok: missing.length === 0 && unreadable.length === 0, network, pages: files.filter((f) => extname(f).toLowerCase() === '.html'), files, missing, unreadable };
  RESULTS.set(root, result);
  return result;
}

/**
 * What the last check of this project found: `{ state: 'done', network }`, or undefined when it has not been checked.
 * @param {string} projectPath
 * @returns {{ state: 'done', network: WebLibrary[] } | undefined}
 */
export function remixCheckState(projectPath) {
  const found = RESULTS.get(resolve(projectPath));
  return found ? { state: 'done', network: found.network } : undefined;
}

/**
 * What stops the film opening for one who makes it their own, from a check's result; null when nothing does.
 * @param {FilmLoads | null | undefined} loads
 * @returns {{ code: 'remix-missing' | 'remix-page', message: string, item: string, detail: string } | null}
 */
export function remixProblem(loads) {
  if (!loads || typeof loads !== 'object') return null;
  const missing = Array.isArray(loads.missing) ? loads.missing : [];
  const unreadable = Array.isArray(loads.unreadable) ? loads.unreadable : [];
  if (missing.length) {
    const first = missing[0];
    return {
      code: 'remix-missing', item: first.file, detail: first.page,
      message: `The film's page ${first.page} asks for ${first.file}, which is not in the project.`,
    };
  }
  if (unreadable.length) {
    const first = unreadable[0];
    return {
      code: 'remix-page', item: first.page, detail: first.why,
      message: `The page ${first.page} cannot be opened as the film plays it: ${first.why}.`,
    };
  }
  return null;
}

/**
 * Local files this project's pages were seen to load as it plays (`.bobbyfilm/remix-loads.json`), as paths in the project.
 * @param {string} projectPath
 * @returns {Promise<string[]>}
 */
export async function keptLoads(projectPath) {
  try {
    const raw = JSON.parse(readFileSync(join(resolve(projectPath), KEPT_FILE), 'utf8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.files) ? raw.files : [];
    return list.filter((/** @type {unknown} */ path) => typeof path === 'string' && path && !path.startsWith('..'));
  } catch { return []; }
}

/**
 * Records the local files a project's pages were seen to load while playing, keeping what was known before.
 * @param {string} projectPath @param {string[]} paths
 */
export async function keepLoads(projectPath, paths) {
  const root = resolve(projectPath);
  const file = join(root, KEPT_FILE);
  const before = await keptLoads(root);
  const next = [...new Set([...before, ...paths])].slice(-2000);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ files: next }, null, 2)}\n`);
}
