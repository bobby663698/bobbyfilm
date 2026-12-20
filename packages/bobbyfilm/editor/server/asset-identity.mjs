// @ts-check
/**
 * A file's identity inside a project: a stable id from its whole content, not its name. A file put back under the same
 * name after being replaced is a different asset, so no shot, label or transcript result may be inherited from the
 * old one. A file reconnected at a new path with the same bytes keeps its id and its human labels.
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const IDENTITY_VERSION = '1';
/** Bumped when the way shots or words are read changes; results made under another version are never reused. */
export const ANALYSIS_VERSION = '1';

/** @param {string} root @param {string} path @returns {string} a project-relative path with forward slashes */
export function relPath(root, path) {
  const abs = isAbsolute(path) ? resolve(path) : resolve(root, path);
  const rel = relative(resolve(root), abs);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw Object.assign(new Error('outside the project'), { code: 'OUTSIDE_PROJECT' });
  return rel.split(sep).join('/');
}

/** @param {string} file @returns {Promise<string>} the whole file's SHA-256, not a sample */
export async function contentHash(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/** A sample fingerprint, enough to look a lost file up among candidates; not an identity for reuse.
 * @param {string} file */
export async function sampleHash(file, { bytes = 64 * 1024 } = {}) {
  const body = await readFile(file);
  const head = body.subarray(0, bytes), tail = body.subarray(Math.max(0, body.length - bytes));
  return createHash('sha256').update(String(body.length)).update(head).update(tail).digest('hex');
}

/**
 * @param {string} root @param {string} path
 * @returns {Promise<{ assetId: string, rel: string, hash: string, sample: string, size: number, mtimeMs: number }>}
 */
export async function assetIdentity(root, path) {
  const rel = relPath(root, path);
  const abs = join(root, rel);
  const info = await stat(abs);
  if (!info.isFile()) throw Object.assign(new Error('not a file'), { code: 'NOT_A_FILE' });
  const [hash, sample] = await Promise.all([contentHash(abs), sampleHash(abs)]);
  return { assetId: `${IDENTITY_VERSION}:${hash}`, rel, hash, sample, size: info.size, mtimeMs: info.mtimeMs };
}

/** A changed name or place with the same bytes is the same asset (a reconnected file inherits its labels). */
export const sameAsset = (/** @type {{ hash?: string, assetId?: string }} */ a, /** @type {{ hash?: string, assetId?: string }} */ b) =>
  Boolean(a && b) && (a.hash ? a.hash === b.hash : a.assetId === b.assetId);
