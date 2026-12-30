// @ts-check
/**
 * Real shot/beat cut application (Codex §5): turn detected (or manually adjusted) cut points into actual film
 * timeline segments, keeping total duration and captions intact. Backs up the original project so a split is
 * undoable; never rewrites source media.
 */
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from 'bobbyfilm/plugin-server';

const FILM_FILE = 'bobbyfilm.html';
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/** @param {string} tag @param {string} name */
export function attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return m ? m[1] : '';
}

/**
 * Split the first timed `<video>` in a film at the given cut points (film seconds).
 * @param {string} filmText @param {readonly number[]} cuts @param {{ src?: string, minGap?: number }} [opts]
 */
export function planFilmSplit(filmText, cuts, opts = {}) {
  const text = String(filmText ?? '');
  const gap = num(opts.minGap) > 0 ? num(opts.minGap) : 0.1;
  const matches = [...text.matchAll(/<video\b[^>]*>(?:\s*<\/video>)?/gi)];
  const at = matches.find((m) => {
    const src = attr(m[0], 'src');
    return (!opts.src || src.includes(opts.src)) && /#t=[\d.]+,[\d.]+/.test(src);
  });
  if (!at) return { ok: false, reason: 'NO_TIMED_VIDEO' };
  const whole = at[0], tag = whole.slice(0, whole.indexOf('>') + 1);
  const src = attr(tag, 'src');
  const t = /#t=([\d.]+),([\d.]+)/.exec(src);
  if (!t) return { ok: false, reason: 'NO_TIMED_VIDEO' };
  const from = Number(t[1]), to = Number(t[2]);
  const atMs = (Number(attr(tag, 'at')) || 0) * 1000;
  const speed = Number(attr(tag, 'speed')) || 1;
  if (!(to > from) || !(speed > 0)) return { ok: false, reason: 'BAD_VIDEO_TIME' };
  const startSec = atMs / 1000;
  const endSec = startSec + (to - from) / speed;
  const points = (Array.isArray(cuts) ? cuts : []).map(num)
    .filter((c) => Number.isFinite(c) && c > startSec + gap && c < endSec - gap)
    .map((c) => r3(from + ((c - startSec) * speed)))
    .sort((a, b) => a - b);
  const bounds = [from];
  for (const p of points) if (p - (bounds[bounds.length - 1] ?? from) >= gap * speed) bounds.push(p);
  bounds.push(to);
  if (bounds.length <= 2) return { ok: true, changed: false, segments: [], html: text, filmRange: [startSec, endSec] };
  /** @type {Array<{ from: number, to: number, at: number }>} */
  const segments = [];
  const replacement = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i], b = bounds[i + 1];
    const segAt = r3(startSec + (a - from) / speed);
    segments.push({ from: r3(a), to: r3(b), at: segAt });
    let next = tag.replace(/#t=[\d.]+,[\d.]+/, `#t=${r3(a)},${r3(b)}`);
    if (/\bat="/i.test(next)) next = next.replace(/\bat="[^"]*"/i, `at="${segAt}"`);
    else next = next.replace(/^<video\b/i, `<video at="${segAt}"`);
    const id = attr(next, 'id');
    if (id) next = next.replace(/\bid="([^"]*)"/i, `id="${id}-s${i + 1}"`);
    replacement.push(`${next}</video>`);
  }
  return {
    ok: true, changed: true, segments, filmRange: [r3(startSec), r3(endSec)],
    cutPoints: points, html: text.slice(0, at.index) + replacement.join('\n') + text.slice(at.index + whole.length),
  };
}

/** Apply a split to the real project film, preserving the original as the undo baseline.
 * @param {string} root @param {number[]} cuts @param {Record<string, any>} [opts] */
export async function applyFilmSplit(root, cuts, opts = {}) {
  const backupDir = join(root, 'host-autocut-backup');
  await mkdir(backupDir, { recursive: true });
  const film = join(root, FILM_FILE);
  const backup = join(backupDir, FILM_FILE);
  let original;
  try { original = await readFile(backup, 'utf8'); }
  catch {
    try { original = await readFile(film, 'utf8'); }
    catch (e) { return { ok: false, reason: `NO_FILM: ${/** @type {any} */ (e)?.message ?? e}` }; }
    await copyFile(film, backup);
  }
  const plan = planFilmSplit(original, cuts, opts);
  if (!plan.ok) return plan;
  if (plan.changed) await writeAtomic(film, plan.html);
  return { ok: true, applied: plan.changed, segments: plan.segments, cutPoints: plan.cutPoints, backupDir };
}

/** Restore the original film from the split backup. @param {string} root */
export async function undoFilmSplit(root) {
  const backup = join(root, 'host-autocut-backup', FILM_FILE);
  try {
    const original = await readFile(backup, 'utf8');
    await writeAtomic(join(root, FILM_FILE), original);
    return { ok: true, restored: true };
  } catch (e) {
    return { ok: false, reason: `NO_BACKUP: ${/** @type {any} */ (e)?.message ?? e}` };
  }
}
