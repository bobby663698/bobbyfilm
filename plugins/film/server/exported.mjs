// @ts-check
/**
 * Files an export wrote into a project's own folder (covers drawn beside the film): recorded here so what the
 * project's next export takes knows they are deliverables, not source material.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const EXPORTED_FILE = join('.bobbyfilm', 'exported.json');

/**
 * Notes the files written into the project at `root`. Absolute paths inside it are kept relative to it; a path
 * outside the project is kept as given, so the record never claims a file of the project it is not.
 * @param {string | { path?: string }} root
 * @param {readonly string[]} files
 */
export async function noteExported(root, files) {
  const project = resolve(typeof root === 'string' ? root : String(root?.path ?? ''));
  const list = (Array.isArray(files) ? files : []).filter((file) => typeof file === 'string' && file.trim());
  if (!list.length) return;
  const record = join(project, EXPORTED_FILE);
  let kept = [];
  try {
    const raw = JSON.parse(await readFile(record, 'utf8'));
    if (Array.isArray(raw?.files)) kept = raw.files.filter((/** @type {unknown} */ file) => typeof file === 'string');
  } catch { /* no record yet */ }
  /** @type {string[]} */
  const added = [];
  for (const file of list) {
    const abs = isAbsolute(file) ? resolve(file) : resolve(project, file);
    const rel = relative(project, abs).replace(/\\/g, '/');
    if (!rel.startsWith('..') && !isAbsolute(rel)) added.push(rel);
  }
  if (!added.length) return;
  const next = [...new Set([...kept, ...added])].slice(-500);
  await mkdir(dirname(record), { recursive: true });
  await writeFile(record, `${JSON.stringify({ files: next }, null, 2)}\n`);
}

/**
 * The files noted as exported into the project (relative paths), if any.
 * @param {string} root
 * @returns {Promise<string[]>}
 */
export async function exportedIn(root) {
  try {
    const raw = JSON.parse(await readFile(join(resolve(root), EXPORTED_FILE), 'utf8'));
    return Array.isArray(raw?.files) ? raw.files.filter((/** @type {unknown} */ file) => typeof file === 'string') : [];
  } catch { return []; }
}
