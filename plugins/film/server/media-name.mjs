import { basename } from 'node:path';
import { exportNameKey, exportStem } from './nle.mjs';

const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mpg|mpeg|wav|mp3|m4a|aac|flac|aiff?|ogg|opus|gif|png|jpe?g|webp)$/i;

/** A name for a file, without a media extension that would double up on the real one. */
export function stripMediaExt(text) {
  return exportStem(String(text ?? '')).replace(MEDIA_EXT, '').replace(/[. ]+$/, '');
}

const sec = (n) => String(Number((Number(n) || 0).toFixed(3)));

/**
 * The delivery stem of one source clip: the source's name without its extension, the source in/out points,
 * and a dedupe number when the same stem is already taken in one batch.
 * @param {{ source: string, from?: number, to?: number | null, label?: string, name?: string, used?: Set<string> }} input
 */
export function mediaExportStem({ source, from = 0, to = null, label = '', name = '', used = new Set() }) {
  const typed = String(name ?? '').trim();
  const raw = typed || String(label ?? '').trim() || basename(String(source ?? ''));
  const stem = stripMediaExt(raw) || stripMediaExt(basename(String(source ?? ''))) || 'media';
  const range = typed ? '' : to == null ? (from > 0 ? ` ${sec(from)}s-end` : '') : ` ${sec(from)}-${sec(to)}s`;
  const base = `${stem}${range}`;
  let candidate = base;
  for (let n = 2; used.has(exportNameKey(candidate)); n++) candidate = `${base} ${n}`;
  used.add(exportNameKey(candidate));
  return candidate;
}
