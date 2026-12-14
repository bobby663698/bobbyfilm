// The Community service address, read from a file beside the installed app. A person copies the install folder to
// another computer: no code changes, no registry, no environment variable to type. They edit one text file instead.
//
//   community-url.txt   one line: http://192.168.1.100:4510    (or 127.0.0.1:4510 for a service on the same machine)
//
// Rules: a real environment variable always wins (developers and the app's own launcher may set one). A blank file,
// a missing file, or a line that is not an http(s) address means "use the built-in default" — the editor's own service
// at 127.0.0.1:4510. Nothing here opens a socket; it only decides what address the editor is told to ask.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the file lives: beside the running app (its install folder), never in the person's data folder. */
export function communityUrlFile(installDir = null) {
  if (installDir) return join(installDir, 'community-url.txt');
  // In a packaged app `process.resourcesPath` is <install>/resources; in source runs it is the repo's resources dir.
  const packaged = process.versions.electron && !process.defaultApp;
  const base = packaged && process.resourcesPath
    ? dirname(process.resourcesPath)
    : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'desktop');
  return join(base, 'community-url.txt');
}

/** The address the file asks for, or null. One line, trimmed; only http(s) with a host is accepted. */
export function readCommunityUrl(file = communityUrlFile()) {
  if (!existsSync(file)) return null;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const line = text.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
  if (!line || line.startsWith('#')) return null;
  try {
    const u = new URL(line);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch { return null; }
}

/**
 * Put the configured address into `process.env.BOBBYFILM_API_URL` when the environment has none.
 * Returns the address in effect, or null to let the editor use its own default.
 */
export function applyCommunityUrl(file = communityUrlFile()) {
  if (process.env.BOBBYFILM_API_URL?.trim()) return process.env.BOBBYFILM_API_URL.trim().replace(/\/+$/, '');
  const fromFile = readCommunityUrl(file);
  if (!fromFile) return null;
  process.env.BOBBYFILM_API_URL = fromFile;
  return fromFile;
}
