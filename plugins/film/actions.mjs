// @ts-check
/**
 * The film library's actions (its plugin.json `actions`, src/actions.mjs in bobbyfilm): `look` and `render`, which an
 * agent calls as tools and a person or a script runs as `bobbyfilm look` and `bobbyfilm render`. Each runs the film's own
 * look or render as its command does (`bobbyfilm/plugin-command` runFilmCommand): the project shown in Editor first,
 * ffmpeg needed, the browser fetched once.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { readSubtitleFile, writeCaptions } from './server/captions-command.mjs';
import { runFilmCommand } from './lib/film-command.mjs';
import { readProjectFilm } from './lib/film-core.mjs';

/** The editor's registered projects. `recent` entries carry the project's own path; only ids found here are readable. */
async function projectPathOf(/** @type {any} */ id) {
  const home = process.env.BOBBYFILM_HOME || join(homedir(), '.bobbyfilm');
  let raw;
  try { raw = JSON.parse(await readFile(join(home, 'editor.json'), 'utf8')); }
  catch { return null; }
  const entry = (raw?.recent ?? []).find((/** @type {any} */ r) => r?.id === id);
  return entry && typeof entry.path === 'string' ? entry.path : null;
}

/** @typedef {{ run: string, say: (line: string) => void, cwd: string, project?: string | null }} Context */

/** The options of an input that are these. @param {Record<string, unknown>} input @param {string[]} names */
const optionsOf = (input, names) => Object.fromEntries(names.filter((n) => input[n] !== undefined).map((n) => [n, input[n]]));
/** What and when, as the command's words. @param {Record<string, unknown>} input */
const wordsOf = (input) => (Array.isArray(input.target) ? input.target.map(String) : []);

/** @param {Record<string, unknown>} input @param {Context} context */
export const look = (input, { run, say, cwd }) => runFilmCommand('look', wordsOf(input), optionsOf(input, ['count', 'full', 'loudness']), { run, say, cwd });

/** @param {Record<string, unknown>} input @param {Context} context */
export const render = (input, { run, say, cwd }) => runFilmCommand('render', wordsOf(input),
  optionsOf(input, ['out', 'fps', '4k', 'scale', 'blur', 'samples', 'shutter', 'alpha', 'workers', 'subtitles', 'loudness']), { run, say, cwd });

/**
 * A01 (BF17): read the current project's film with its revision, track locks, clip time/identity and captions.
 * Only the project named by the caller is read; a project switch never leaks another project's private record.
 * Large films are paged (`offset`, `limit`). `read` effect: nothing is written.
 * @param {Record<string, unknown>} input @param {Context} context
 */
export async function assistRead(input, { project }) {
  const filter = input.projectId != null ? String(input.projectId) : project;
  if (!filter) return { ok: false, lines: ['assist/read: no project is open; name projectId'] };
  const path = await projectPathOf(filter);
  if (!path) return { ok: false, lines: [`assist/read: project ${filter} is not registered in this editor`] };
  const film = await readProjectFilm(path);
  if (!film.doc) return { ok: false, lines: [`assist/read: ${path} has no readable film`, ...(film.problems ?? [])] };
  const tracks = (film.doc.tracks ?? []).map((/** @type {any} */ t, /** @type {number} */ i) => ({
    index: i,
    ...(t.id ? { id: String(t.id) } : {}),
    locked: t.locked === true,
    role: t.role ?? (t.captions ? 'captions' : undefined),
    clips: (t.clips ?? []).map((/** @type {any} */ c) => ({
      id: String(c.id ?? ''),
      src: String(c.src ?? ''),
      atMs: Math.round(Number(c.at ?? 0) * 1000),
      time: Array.isArray(c.time) ? c.time.map((/** @type {unknown} */ n) => Number(n)) : [],
      ...(typeof c.speed === 'number' ? { speed: c.speed } : {}),
      ...(typeof c.volume === 'number' ? { volume: c.volume } : {}),
    })),
    ...(t.captions ? { captions: t.captions } : {}),
  }));
  const all = tracks.flatMap((t) => t.clips);
  const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
  const limit = Math.min(500, Math.max(1, Math.floor(Number(input.limit) || 500)));
  return {
    ok: true,
    lines: [`assist/read: ${filter} at ${film.rev}, ${all.length} clips`],
    data: {
      projectId: filter,
      rev: film.rev,
      stage: film.doc.stage ?? null,
      fps: input.fps != null ? Number(input.fps) : undefined,
      tracks,
      clips: all.slice(offset, offset + limit),
      total: all.length,
      offset,
      limit,
      capabilities: ['read', 'preview', 'commit'],
    },
  };
}

/**
 * `bobbyfilm captions` (A9, F7–F10): word-timed captions and a spoken TXT, or read an existing GBK/WebVTT/SRT
 * file without losing its body, header, first cue, Korean spaces or two same-start lines.
 * @param {Record<string, unknown>} input @param {Context} context
 */
export async function captions(input, { cwd }) {
  const inside = (/** @type {string} */ p) => {
    const abs = isAbsolute(p) ? p : resolve(cwd, p);
    return abs.startsWith(resolve(cwd)) && !p.includes('..') ? abs : null;
  };
  if (typeof input.file === 'string') {
    const file = inside(input.file);
    if (!file) return { ok: false, lines: ['captions: file must be inside the project'] };
    const read = await readSubtitleFile(file, {
      encoding: typeof input.encoding === 'string' ? input.encoding : undefined,
      format: input.format === 'vtt' || input.format === 'srt' || input.format === 'txt' ? input.format : undefined,
    });
    if (!read.ok) return { ok: false, lines: [`captions: ${read.reason}`] };
    return { ok: true, lines: [`captions: ${read.cues.length} cues (${read.encoding})`], data: read };
  }
  const words = Array.isArray(input.words) ? input.words : [];
  if (!words.length) return { ok: false, lines: ['captions: give words with timings, or a subtitle file'] };
  const dir = typeof input.dir === 'string' ? inside(input.dir) : join(cwd, '.bobbyfilm', 'captions');
  if (!dir) return { ok: false, lines: ['captions: dir must be inside the project'] };
  const made = await writeCaptions({
    dir, name: typeof input.name === 'string' ? input.name : undefined,
    words: /** @type {any} */ (words), format: input.format === 'srt' ? 'srt' : 'vtt',
    header: Array.isArray(input.header) ? input.header.map(String) : undefined,
    maxChars: input.maxChars != null ? Number(input.maxChars) : undefined,
  });
  return { ok: true, lines: [`captions: ${made.cues.length} cues, ${made.subtitle}, ${made.txt}`], data: made };
}
