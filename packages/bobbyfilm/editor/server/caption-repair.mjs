// @ts-check
/**
 * Generic, evidence-driven caption repair helpers.
 * Every operation works on a copy of parsed cues: original SRT/VTT files are never overwritten,
 * every non-whitespace character is preserved unless a correction explicitly names an evidence-backed
 * replacement, and every produced revision carries a `changes` log for before/after review.
 */
import { writeAtomic } from 'bobbyfilm/plugin-server';

const isRec = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const plain = (/** @type {string} */ s) => String(s ?? '').split(/\s+/).filter(Boolean).join(' ');

/** Map each character of `plain(original)` back to its index in `original`, so a normalized match can be
 * replaced without flattening the cue's original line breaks. @param {string} original */
function normalizedIndexMap(original) {
  /** @type {number[]} */
  const map = [];
  let inSpace = true;
  for (let i = 0; i < original.length; i++) {
    if (/\s/.test(original[i])) {
      if (!inSpace) { map.push(i); inSpace = true; }
    } else { map.push(i); inSpace = false; }
  }
  return map;
}

/** RFC-4180 CSV parser: quoted commas, escaped double-quotes, quoted line breaks and BOM.
 * @param {string} text @returns {Record<string, string>[]}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.trim());
  return rows.filter((r) => r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const stamp = (/** @type {number} */ s) => {
  const t = Math.max(0, Math.round(s * 1000));
  const h = Math.floor(t / 3_600_000), m = Math.floor(t / 60_000) % 60, sec = Math.floor(t / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(t % 1000).padStart(3, '0')}`;
};

/** @typedef {{ start: number, end: number, text: string }} RepairCue */

/** @param {string} text */
export function parseCues(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const toSec = (/** @type {string} */ s) => {
    const m = /^(\d{1,2}:)?(\d{1,2}):(\d{2})[,.](\d{1,3})/.exec(s.trim());
    if (!m) return NaN;
    return ((Number(m[1] ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : parseInt(m[2], 10)) * 60 + Number(m[3])) * 1000
      + Number(m[4].padEnd(3, '0').slice(0, 3))) / 1000;
  };
  /** @type {Array<{ start: number, end: number, text: string }>} */
  const out = [];
  for (const block of raw.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->').map(toSec);
    /* Preserve the cue's original line breaks: matching uses a separate normalized text, never the stored body. */
    const body = lines.slice(at + 1).map((l) => l.replace(/<[^>]*>/g, '').trim()).filter(Boolean).join('\n');
    if (Number.isFinite(a) && Number.isFinite(b) && b > a && body) {
      out.push({ start: r3(a), end: r3(b), text: body });
    }
  }
  return out;
}

/** @param {RepairCue[]} cues @param {'srt' | 'vtt'} [format] */
export function serializeCues(cues, format = 'srt') {
  const sep = format === 'vtt' ? '.' : ',';
  const body = (cues ?? []).map((c, i) => {
    const fmt = (/** @type {number} */ t) => stamp(t).replace(/,/, sep);
    return `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}`;
  }).join('\n\n');
  return format === 'vtt' ? `WEBVTT\n\n${body}\n` : `${body}\n`;
}

/**
 * Merge a short orphan cue (e.g. a 0.18 s Japanese sentence ending) into the preceding cue,
 * extending the envelope only when the two cues belong to the same script and gap is small.
 * @param {Array<{ start: number, end: number, text: string }>} cues
 * @param {{ maxDuration?: number, maxGap?: number, a?: number, b?: number }} [opts]
 */
export function mergeShortOrphan(cues, opts = {}) {
  const maxDur = opts.maxDuration ?? 0.45, maxGap = opts.maxGap ?? 0.60;
  const list = cues.map((c) => ({ ...c }));
  /** @type {any[]} */
  const changes = [];
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1], cur = list[i];
    if (opts.a !== undefined && (cur.start < opts.a || cur.start > (opts.b ?? Infinity))) continue;
    if (cur.end - cur.start > maxDur || cur.start - prev.end > maxGap || cur.start < prev.end) continue;
    const before = [prev.text, cur.text];
    const a = plain(prev.text), b = plain(cur.text);
    const cjkJoin = /[ぁ-ヿ一-龥]$/.test(a) && /^[ぁ-ヿ一-龥]/.test(b);
    prev.text = cjkJoin ? `${a}${b}` : `${a} ${b}`.trim();
    prev.end = Math.max(prev.end, cur.end);
    changes.push({ kind: 'merge-orphan', index: i, before, after: prev.text, start: prev.start, end: prev.end });
    list.splice(i, 1);
    i--;
  }
  return { cues: list, changes };
}

/**
 * Split or rejoin cues so every configured multi-word proper noun stays inside one cue,
 * preserving all words and punctuation exactly.
 * @param {Array<{ start: number, end: number, text: string }>} cues
 * @param {{ terms?: string[], a?: number, b?: number }} [opts]
 */
export function keepTermsTogether(cues, opts = {}) {
  const terms = (opts.terms ?? []).filter((t) => typeof t === 'string' && t.includes(' '));
  const list = cues.map((c) => ({ ...c }));
  /** @type {any[]} */
  const changes = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (opts.a !== undefined && (c.end < opts.a || c.start > (opts.b ?? Infinity))) continue;
    const words = plain(c.text).split(' ');
    /** @type {Array<Array<{ a: number, b: number, text: string }>>} */
    const groups = [[]];
    for (const w of words) {
      const last = groups[groups.length - 1] ?? [];
      const wantMerge = terms.some((term) => {
        const parts = term.split(' ');
        const idx = last.findIndex((x, k) => k + parts.length <= last.length
          && last.slice(k, k + parts.length).map((z) => z.text).join(' ') === parts.slice(0, -1).join(' '));
        return idx >= 0 && w === parts.at(-1);
      });
      if (wantMerge && last.length) groups[groups.length - 1] = [...last, { a: 0, b: 0, text: w }];
      else groups.push([{ a: 0, b: 0, text: w }]);
    }
    const normalized = groups.filter((g) => g.length).map((g) => g.map((x) => x.text).join(' '));
    if (normalized.length === 1 && normalized[0] === plain(c.text)) continue;
    if (normalized.length > 2) continue;
    const before = c.text;
    const span = c.end - c.start;
    const partDur = span / normalized.length;
    const replacement = normalized.map((text, k) => ({
      start: r3(c.start + k * partDur), end: r3(c.start + (k + 1) * partDur), text,
    }));
    list.splice(i, 1, ...replacement);
    changes.push({ kind: 'term-boundary', index: i, before, after: normalized, terms });
    i += replacement.length - 1;
  }
  return { cues: list, changes };
}

/**
 * Apply evidence-backed word-level corrections inside a bounded time range.
 * A correction only replaces the exact matched substring (case-insensitive unless `exact`);
 * if the expected source text is absent, it is recorded as unmatched, never silently forced.
 * @param {Array<{ start: number, end: number, text: string }>} cues
 * @param {Array<{ a: number, b: number, from: string, to: string, evidence: string }>} corrections
 */
export function applyEvidenceCorrections(cues, corrections = []) {
  const list = cues.map((c) => ({ ...c }));
  /** @type {any[]} */
  const changes = [], unmatched = [];
  for (const corr of corrections) {
    if (!isRec(corr) || !corr.from || !corr.to) continue;
    let hit = false;
    for (const c of list) {
      if (c.end < corr.a || c.start > corr.b) continue;
      const text = plain(c.text);
      const hitAt = text.toLowerCase().indexOf(String(corr.from).toLowerCase());
      if (hitAt < 0) continue;
      const map = normalizedIndexMap(c.text);
      const from = map[hitAt] ?? 0;
      const toEnd = hitAt + String(corr.from).length < map.length
        ? map[hitAt + String(corr.from).length] : c.text.length;
      const before = c.text;
      c.text = c.text.slice(0, from) + String(corr.to) + c.text.slice(toEnd);
      changes.push({ kind: 'word-correction', start: c.start, end: c.end, before, after: c.text,
        from: corr.from, to: corr.to, evidence: corr.evidence });
      hit = true;
      break;
    }
    if (!hit) unmatched.push(corr);
  }
  return { cues: list, changes, unmatched };
}

/**
 * Re-align a short cue sequence to measured speech anchors without shifting the whole track.
 * Each anchor supplies the desired start/end of a single cue identified by its exact text.
 * @param {Array<{ start: number, end: number, text: string }>} cues
 * @param {Array<{ match: string, start?: number, end?: number, evidence: string }>} anchors
 */
export function retimeByAnchors(cues, anchors = []) {
  const list = cues.map((c) => ({ ...c }));
  /** @type {any[]} */
  const changes = [], unmatched = [];
  for (const a of anchors) {
    const idx = list.findIndex((c) => plain(c.text).toLowerCase() === plain(a.match).toLowerCase());
    if (idx < 0) { unmatched.push(a); continue; }
    const before = { start: list[idx].start, end: list[idx].end };
    if (typeof a.start === 'number' && Number.isFinite(a.start)) list[idx].start = r3(a.start);
    if (typeof a.end === 'number' && Number.isFinite(a.end)) list[idx].end = r3(a.end);
    changes.push({ kind: 'anchor-retime', index: idx, before, after: { start: list[idx].start, end: list[idx].end },
      text: list[idx].text, evidence: a.evidence });
  }
  for (let i = 1; i < list.length; i++) {
    if (list[i].start < list[i - 1].end) list[i].start = list[i - 1].end;
  }
  return { cues: list, changes, unmatched };
}

/**
 * Regroup an exact time range into explicit cue groups while preserving every non-whitespace character.
 * Timecodes are redistributed proportionally by word count and explicitly marked as word-proportional
 * (not measured speech timings), so a human can listen and adjust the boundary before publishing.
 * @param {Array<{ start: number, end: number, text: string }>} cues
 * @param {{ a: number, b: number, groups: string[], evidence: string }} spec
 */
export function regroupRange(cues, spec) {
  const list = cues.map((c) => ({ ...c }));
  const at = list.findIndex((c) => c.start <= spec.a + 0.02 && c.end >= spec.a - 0.02);
  if (at < 0) return { cues: list, changes: [], unmatched: [spec] };
  let end = at;
  while (end + 1 < list.length && list[end].end < spec.b - 0.02) end++;
  const span = list.slice(at, end + 1);
  const before = span.map((c) => c.text);
  const srcChars = before.join('').replace(/\s+/g, '');
  const dstChars = spec.groups.join('').replace(/\s+/g, '');
  if (srcChars !== dstChars) return { cues: list, changes: [], unmatched: [{ ...spec, reason: 'non-whitespace characters differ' }] };
  const wordsPerGroup = spec.groups.map((g) => plain(g).split(' ').length);
  const total = wordsPerGroup.reduce((n, x) => n + x, 0) || 1;
  const start = span[0]?.start ?? 0, stop = span.at(-1)?.end ?? 0;
  let cursor = start;
  const replacement = spec.groups.map((text, i) => {
    const s = r3(cursor), e = i === spec.groups.length - 1 ? stop : r3(start + (stop - start) * wordsPerGroup.slice(0, i + 1).reduce((n, x) => n + x, 0) / total);
    cursor = e;
    return { start: s, end: e, text };
  });
  list.splice(at, span.length, ...replacement);
  return {
    cues: list,
    changes: [{ kind: 'regroup', start, end: stop, before, after: spec.groups,
      timingSource: 'word-proportional (待听核)', evidence: spec.evidence }],
    unmatched: [],
  };
}

/** @param {RepairCue[]} cues */
export function validateRevision(cues) {
  const problems = [];
  for (let i = 0; i < cues.length; i++) {
    if (!plain(cues[i].text)) problems.push(`empty cue ${i + 1}`);
    if (cues[i].end <= cues[i].start) problems.push(`non-positive cue ${i + 1}`);
    if (i && cues[i].start < cues[i - 1].end) problems.push(`overlap at cue ${i + 1}`);
  }
  return { ok: problems.length === 0, problems };
}

/** @param {string} file @param {RepairCue[]} cues @param {'srt' | 'vtt'} [format] */
export async function writeRevision(file, cues, format = 'srt') {
  await writeAtomic(file, serializeCues(cues, format));
  return file;
}
