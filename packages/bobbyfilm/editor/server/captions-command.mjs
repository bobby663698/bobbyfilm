// @ts-check
/**
 * `bobbyfilm captions` (A9, F7–F10): build word-timed captions and a spoken TXT from real word timestamps, or
 * import GBK / WebVTT / SRT / Final Cut titles without losing the body, the header, the first cue, Korean
 * inter-word spaces or two lines that start at the same time. Pure functions plus a project-scoped file writer.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const vttTime = (/** @type {number} */ sec) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
};
const srtTime = (/** @type {number} */ sec) => vttTime(sec).replace(/\./, ',');

/**
 * Decode a subtitle file's bytes. GBK/GB18030 is decoded with Node's ICU decoder (no iconv dependency), so Chinese
 * subtitle bodies survive instead of being replaced by U+FFFD.
 * @param {Uint8Array} bytes @param {{ encoding?: string }} [opts]
 * @returns {{ ok: true, encoding: string, text: string } | { ok: false, reason: string }}
 */
export function decodeSubtitleText(bytes, opts = {}) {
  let encoding = typeof opts.encoding === 'string' ? opts.encoding.trim().toLowerCase() : '';
  if (!encoding) {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) encoding = 'utf-8';
    else {
      /* UTF-8 validation first, then GB18030 (a superset of GBK/GB2312) */
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); encoding = 'utf-8'; }
      catch { encoding = 'gb18030'; }
    }
  }
  const canonical = /^(gbk|gb2312|gb18030)$/.test(encoding) ? 'gb18030' : encoding;
  try {
    const text = new TextDecoder(canonical, { fatal: false }).decode(bytes);
    return { ok: true, encoding: canonical, text: text.replace(/^\uFEFF/, '') };
  } catch { return { ok: false, reason: `UNSUPPORTED_ENCODING:${encoding}` }; }
}

/**
 * Parse WebVTT (keeping its header and first cue), SRT, or plain TXT into cues. Cues sharing a start time stay as
 * two separate lines (Final Cut titles and two-line subtitles); Korean spaces are never collapsed.
 * @param {string} text @param {{ format?: 'vtt' | 'srt' | 'txt' }} [opts]
 * @returns {{ ok: true, format: 'vtt' | 'srt' | 'txt', header: string[], cues: CaptionCue[] }}
 */
export function parseCaptionText(text, opts = {}) {
  const body = String(text ?? '').replace(/\r\n/g, '\n');
  const format = opts.format ?? (body.startsWith('WEBVTT') ? 'vtt' : /\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(body) ? 'srt' : 'txt');
  /** @type {{ start: number, end: number, text: string }[]} */
  const cues = [];
  /** @type {string[]} */
  const header = [];
  const stamp = (/** @type {string} */ s) => {
    const m = /(\d{2}):(\d{2}):(\d{2})[.,](\d{3})/.exec(s);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
    const short = /(\d{2}):(\d{2})[.,](\d{3})/.exec(s);
    return short ? Number(short[1]) * 60 + Number(short[2]) + Number(short[3]) / 1000 : NaN;
  };
  if (format === 'txt') {
    let at = 0;
    for (const line of body.split('\n')) {
      if (!line.trim()) continue;
      const timed = /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s+(.*)$/.exec(line);
      if (timed && Number.isFinite(stamp(timed[1]))) { at = stamp(timed[1]); cues.push({ start: r3(at), end: r3(at + 2), text: timed[2] }); }
      else cues.push({ start: r3(at), end: r3(at + 2), text: line });
      at += 2;
    }
    return { ok: true, format, header, cues };
  }
  const blocks = body.split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split('\n');
    if (format === 'vtt' && body.startsWith('WEBVTT') && cues.length === 0) {
      const head = lines.filter((l) => /^(WEBVTT|NOTE|STYLE|REGION)/.test(l.trim()));
      if (head.length) header.push(...head);
    }
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [from, toPart] = lines[at].split('-->');
    const start = stamp(from ?? ''), end = stamp(toPart ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const text = lines.slice(at + 1).join('\n').replace(/\n+$/, '');
    if (!text.trim()) continue;
    cues.push({ start: r3(start), end: r3(Math.max(start, end)), text });
  }
  return { ok: true, format, header, cues };
}

/**
 * Group word timestamps into readable caption cues. Words with the same start time stay on separate lines;
 * Korean spaces and the original wording are preserved rather than guessed.
 * @param {readonly { text: string, start: number, end?: number }[]} words
 * @param {{ maxChars?: number, maxGap?: number, sameStartLines?: boolean }} [opts]
 */
export function planWordCaptions(words, opts = {}) {
  if (!Array.isArray(words) || !words.length) return { ok: true, cues: [] };
  const maxChars = Math.max(8, Math.min(80, num(opts.maxChars) || 24));
  const maxGap = num(opts.maxGap) > 0 ? num(opts.maxGap) : 0.45;
  /** @type {{ start: number, end: number, text: string }[]} */
  const cues = [];
  const list = words
    .filter((w) => w && typeof w.text === 'string' && Number.isFinite(w.start))
    .map((w) => ({ text: w.text, start: r3(w.start), end: r3(Math.max(w.start, num(w.end) || w.start + 0.18)) }));
  const parallelLines = opts.sameStartLines !== false;
  let cur = null;
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    const parallelWithPrev = parallelLines && i > 0 && Math.abs(list[i - 1].start - w.start) < 0.001;
    const parallelWithNext = parallelLines && i + 1 < list.length && Math.abs(list[i + 1].start - w.start) < 0.001;
    let sameStart = false;
    if (cur) {
      sameStart = parallelWithPrev && Math.abs(cur.start - w.start) < 0.001;
      const tooFar = w.start - cur.end > maxGap;
      const tooLong = !parallelWithPrev && cur.text.replace(/\s+/g, '').length >= maxChars;
      const newParallelGroup = parallelWithNext && Math.abs(cur.start - w.start) >= 0.001;
      if (tooFar || tooLong || newParallelGroup || (parallelWithPrev && !sameStart)) {
        cues.push(cur);
        cur = null;
      }
    }
    if (!cur) cur = { start: w.start, end: w.end, text: w.text };
    else {
      cur.end = Math.max(cur.end, w.end);
      cur.text = sameStart ? `${cur.text}\n${w.text}` : `${cur.text}${w.text}`;
    }
  }
  if (cur) cues.push(cur);
  return { ok: true, cues };
}

/** @typedef {{ start: number, end: number, text: string }} CaptionCue */

/** @param {CaptionCue[]} cues @param {string[]} [header] */
export function writeVtt(cues, header = []) {
  const head = header.length ? header : ['WEBVTT'];
  if (!head.some((l) => l.trim().startsWith('WEBVTT'))) head.unshift('WEBVTT');
  return [head.join('\n'), '', ...cues.flatMap((c, i) => [String(i + 1), `${vttTime(c.start)} --> ${vttTime(c.end)}`, c.text, ''])].join('\n');
}

/** @param {CaptionCue[]} cues */
export function writeSrt(cues) {
  return cues.flatMap((c, i) => [String(i + 1), `${srtTime(c.start)} --> ${srtTime(c.end)}`, c.text, '']).join('\n');
}

/** @param {CaptionCue[]} cues */
export function spokenTxt(cues) {
  return cues.map((c) => c.text.replace(/\n/g, ' / ')).filter(Boolean).join('\n') + '\n';
}

/**
 * Read a subtitle file (UTF-8 or GBK) and return normalized cues plus the TXT spoken script.
 * @param {string} file @param {{ encoding?: string, format?: 'vtt' | 'srt' | 'txt' }} [opts]
 */
export async function readSubtitleFile(file, opts = {}) {
  const decoded = decodeSubtitleText(await readFile(file), opts);
  if (!decoded.ok) return decoded;
  const parsed = parseCaptionText(decoded.text, opts);
  return { ...parsed, encoding: decoded.encoding, txt: spokenTxt(parsed.cues) };
}

/**
 * Write word-timed captions as `.vtt` (or `.srt`) and a `.txt` spoken script into a project folder.
 * @param {{ dir: string, name?: string, words: readonly { text: string, start: number, end?: number }[],
 *   format?: 'vtt' | 'srt', header?: string[], maxChars?: number }} input
 */
export async function writeCaptions(input) {
  const planned = planWordCaptions(input.words, { maxChars: input.maxChars });
  const name = (input.name ?? 'captions').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'captions';
  const format = input.format === 'srt' ? 'srt' : 'vtt';
  await mkdir(input.dir, { recursive: true });
  const sub = join(input.dir, `${name}.${format}`);
  const txt = join(input.dir, `${name}.txt`);
  await writeFile(sub, format === 'srt' ? writeSrt(planned.cues) : writeVtt(planned.cues, input.header), 'utf8');
  await writeFile(txt, spokenTxt(planned.cues), 'utf8');
  return { ok: true, cues: planned.cues, subtitle: sub, txt };
}
