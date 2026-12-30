// @ts-check
/**
 * Project file organisation (batch 4 · 15): new projects use the six logical folders; old projects get an
 * association index first, keeping files where they are so large media is never duplicated or copied.
 * Every modification is registered, candidate finals never overwrite a confirmed final, and the latest valid
 * version is shown by default.
 */
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { checkTimeline, findLastValidVersion } from './timeline-recovery.mjs';

export const CATEGORIES = /** @type {const} */ ([
  '01_原始素材', '02_剪辑工程', '03_字幕文件', '04_历史版本', '05_最终成片', '06_审核记录',
]);
const INDEX = '.bobbyfilm/file-associations.json';
const MEDIA = /\.(mp4|mov|mkv|webm|avi|flv|m4v|mp3|wav|m4a|aac|flac|png|jpe?g|webp|heic|gif|bmp|svg|exr)$/i;
const SUBTITLE = /\.(vtt|srt|ass|ssa|txt)$/i;
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const jsonThenTrue = (/** @type {any} */ res, /** @type {number} */ status, /** @type {unknown} */ body) => { json(res, status, body); return true; };

/** @param {string} rel @param {number} [size] */
export function classifyFile(rel, size = 0) {
  const p = String(rel || '').replaceAll('\\', '/');
  if (p.startsWith('.bobbyfilm/')) return '04_历史版本';
  for (const c of CATEGORIES) if (p.startsWith(`${c}/`)) return c;
  const ext = extname(p).toLowerCase();
  if (/review|screening|批注|返修|审片|审核|audit/i.test(p) && ext === '.json') return '06_审核记录';
  if (SUBTITLE.test(ext)) return '03_字幕文件';
  if (MEDIA.test(ext)) return '01_原始素材';
  if (ext === '.html' || ext === '.json' || ext === '.ctf' || ext === '.css') return '02_剪辑工程';
  return size > 20 << 20 ? '01_原始素材' : '02_剪辑工程';
}

/** @param {string} root */
const indexPath = (root) => join(root, INDEX);
/** @param {string} root */
export async function readAssociations(root) {
  try {
    const doc = JSON.parse(await readFile(indexPath(root), 'utf8'));
    return isRecord(doc?.files) ? doc : { version: 1, mode: 'new', files: {}, changes: [] };
  } catch { return { version: 1, mode: 'new', files: {}, changes: [] }; }
}

/** @param {string} root @param {{ mode?: 'new' | 'associated', files?: any, changes?: any[], createdFolders?: string[], moved?: any[] }} doc */
export async function writeAssociations(root, doc) {
  await mkdir(dirname(indexPath(root)), { recursive: true });
  await writeAtomic(indexPath(root), `${JSON.stringify({ version: 1, ...doc }, null, 2)}\n`);
  return doc;
}

/** @param {string} root */
export async function organizeNewProject(root) {
  const created = [];
  for (const c of CATEGORIES) {
    const dir = join(root, c);
    await mkdir(dir, { recursive: true });
    created.push(c);
  }
  const doc = await writeAssociations(root, { mode: 'new', files: {}, changes: [] });
  return { ok: true, created, categories: [...CATEGORIES], doc };
}

/** @param {string} root @param {string} [dir] @param {{ rel: string, size: number }[]} [out] */
async function walk(root, dir = root, out = []) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === '.bobbyfilm' || e.name === 'node_modules' || e.name.startsWith('app.old-')) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) await walk(root, full, out);
    else if (e.isFile()) {
      const info = await stat(full).catch(() => null);
      if (info) out.push({ rel: relative(root, full).split(sep).join('/'), size: info.size });
    }
  }
  return out;
}

/**
 * Associate an old project's existing files with the six categories WITHOUT moving or copying a single byte.
 * `moveSmall` (default false) only relocates small text/project files; media always stays at its original path.
 */
/** @param {string} root @param {{ moveSmall?: boolean }} [opts] */
export async function associateLegacyProject(root, { moveSmall = false } = {}) {
  const files = (await walk(root)).map((f) => ({ ...f, category: classifyFile(f.rel, f.size) }));
  const moved = [];
  if (moveSmall) {
    for (const f of files) {
      if (f.size > 2 << 20 || !['.html', '.vtt', '.srt', '.txt', '.ctf'].includes(extname(f.rel).toLowerCase())) continue;
      if (CATEGORIES.some((c) => f.rel.startsWith(`${c}/`))) continue;
      const destRel = `${f.category}/${f.rel.replaceAll('\\', '/')}`;
      const dest = join(root, destRel);
      try {
        await mkdir(dirname(dest), { recursive: true });
        const { rename } = await import('node:fs/promises');
        await rename(join(root, f.rel), dest);
        moved.push({ from: f.rel, to: destRel });
        f.rel = destRel;
      } catch { /* keep the original location on any conflict */ }
    }
  }
  const index = Object.fromEntries(files.map((f) => [f.rel, { category: f.category, size: f.size, originalPath: f.rel, linked: true }]));
  /** @type {{ mode: 'associated', files: any, changes: any[], createdFolders: string[], moved: any[] }} */
  const doc = { mode: 'associated', files: index, changes: [], createdFolders: [...CATEGORIES], moved };
  for (const c of CATEGORIES) await mkdir(join(root, c), { recursive: true });
  await writeAssociations(root, doc);
  return { ok: true, ...doc, linkedWithoutCopy: true, fileCount: files.length };
}

/**
 * Register a modification and its links. A candidate final in `05_最终成片` never overwrites a confirmed final:
 * an existing confirmed output keeps its file and the candidate gets a `-候选` suffix.
 */
/** @param {string} root @param {string} rel @param {{ confirmed?: boolean, links?: unknown[], at?: number }} [opts] */
export async function registerChange(root, rel, { confirmed = false, links = [], at = Date.now() } = {}) {
  const clean = String(rel || '').replaceAll('\\', '/');
  if (!clean || clean.includes('..') || clean.startsWith('/')) throw new HttpError(400, 'a project-relative file');
  const doc = await readAssociations(root);
  const category = classifyFile(clean);
  let target = clean;
  if (category === '05_最终成片' && !confirmed && doc.files[clean]?.confirmed) {
    const dot = clean.lastIndexOf('.');
    target = dot > 0 ? `${clean.slice(0, dot)}-候选${clean.slice(dot)}` : `${clean}-候选`;
  }
  doc.files[target] = { category, size: doc.files[target]?.size ?? 0, links: links.map(String), confirmed: confirmed === true, updatedAt: at };
  doc.changes = [...(Array.isArray(doc.changes) ? doc.changes : []), { at, file: target, category, confirmed: confirmed === true }].slice(-500);
  await writeAssociations(root, doc);
  return { ok: true, file: target, category, confirmed: confirmed === true, links: doc.files[target].links, candidateRenamed: target !== clean };
}

/** @param {string} root */
export async function folderOrganizationStatus(root) {
  const doc = await readAssociations(root);
  const check = await checkTimeline(root);
  const latest = check.ok ? null : await findLastValidVersion(root);
  return {
    ok: true, mode: doc.mode, categories: [...CATEGORIES],
    files: doc.files, changes: (doc.changes || []).slice(-30),
    timeline: check, latestValidVersion: latest?.ok ? latest.commit : null,
    skippedVersions: latest?.skipped || [],
    linkedWithoutCopy: doc.mode === 'associated',
  };
}

/**
 * HTTP route on a project's own origin:
 *   GET  /api/folder-organization            → status, associations and latest valid version
 *   POST /api/folder-organization            → { action: 'new' | 'associate' | 'register', file?, confirmed?, links?, moveSmall? }
 */
/** @param {any} req @param {any} res @param {string} root @param {string} rest */
export async function folderOrganizationRoute(req, res, root, rest) {
  if (rest !== 'folder-organization') return false;
  if (req.method === 'GET') return jsonThenTrue(res, 200, await folderOrganizationStatus(root));
  if (req.method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
    const action = String(body.action ?? '');
    if (action === 'new') return jsonThenTrue(res, 200, await organizeNewProject(root));
    if (action === 'associate') return jsonThenTrue(res, 200, await associateLegacyProject(root, { moveSmall: body.moveSmall === true }));
    if (action === 'register') return jsonThenTrue(res, 200, await registerChange(root, String(body.file ?? ''), { confirmed: body.confirmed === true, links: Array.isArray(body.links) ? body.links : [] }));
    throw new HttpError(422, `unknown action: ${action}`);
  }
  return false;
}
