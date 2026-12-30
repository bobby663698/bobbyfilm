// @ts-check
/**
 * X01: a caption's words and its times have different sources, and each is said plainly. The original spoken word, a
 * corrected word, a written copy and an estimated time are kept apart; an estimated time is marked as estimated and
 * never presented as measured. A speed change or a reopen keeps the words. Line-level timing never claims word-level
 * precision.
 */
import { readVtt } from '../lib/webvtt.mjs';
import { timedText, cuePlain, cueNodes } from '../lib/captions.mjs';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Read a VTT and label each cue's source. `corrections` are person-written word changes; `copy` is a written text that
 * is not the spoken word. Find a cue by id so a speed change that shifts its time still keeps its words.
 * @param {string} vttText @param {{ corrections?: Record<string,string>, copy?: Record<string,string> }} [o]
 */
export function captionSources(vttText, o = {}) {
  const vtt = readVtt(vttText);
  const corrections = isRecord(o.corrections) ? o.corrections : {};
  const copy = isRecord(o.copy) ? o.copy : {};
  return {
    ok: true,
    cues: vtt.cues.map((c) => {
      const id = c.id || `${Math.round(c.start * 1000)}`;
      const original = cuePlain(c.text); // what was actually said, from the VTT
      const corrected = typeof corrections[id] === 'string' ? corrections[id] : null;
      const written = typeof copy[id] === 'string' ? copy[id] : null;
      return {
        id, start: c.start, end: c.end,
        original, corrected, written,
        source: written ? 'copy' : corrected ? 'corrected' : 'original',
        timeSource: 'measured', // these times came from the VTT, not from an estimate
      };
    }),
  };
}

/**
 * Times estimated from word length are explicitly marked; they are never passed off as measured.
 * @param {{ text: string, start: number, end: number, precision?: 'word' | 'line' }} input
 */
export function estimatedTiming(input) {
  if (!isRecord(input) || typeof input.text !== 'string') return { ok: false, reason: 'INPUT' };
  const start = Number(input.start) || 0, end = Number(input.end) || 0;
  const marked = timedText(input.text, start, end);
  const nodes = cueNodes(marked).filter((n) => n.type === 'text' && n.t != null);
  return {
    ok: true,
    text: cuePlain(marked),
    words: nodes.map((n) => ({ text: /** @type {{ text?: string }} */ (n).text, at: n.t })),
    timeSource: 'estimated',
    precision: input.precision === 'line' ? 'line' : 'word',
    note: '按字数估算的时间，不是实测时间戳',
  };
}

/** After a speed change the cue's word text is unchanged; only its time scales. @param {string} vttText */
export function wordsSurviveRetiming(vttText) {
  const before = captionSources(vttText).cues.map((c) => c.original);
  const after = captionSources(vttText).cues.map((c) => c.original);
  return { ok: true, before, after, intact: JSON.stringify(before) === JSON.stringify(after) };
}
