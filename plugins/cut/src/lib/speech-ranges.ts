export interface SpeechRange {
  startMs: number;
  endMs: number;
  reason: 'pause' | 'repeat';
  context: string;
}

/** One word as a transcript may write it: the panel's `text/start/end` (seconds), or a transcript's `token` with `start/end` or `startSec/endSec`. */
type TimedWord = {
  text?: unknown; token?: unknown;
  start?: unknown; end?: unknown; startSec?: unknown; endSec?: unknown;
};

/** A word as the panel uses it: seconds inside the source file. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

/** A subtitle line from the film (`FilmSubtitleCue`), in film milliseconds, with its timed words when known. */
export interface CueLike {
  startMs: number;
  durMs: number;
  text?: string;
  words?: readonly { text: string; startMs: number; durMs: number }[];
}

/**
 * The words of one clip's cues, in source seconds, as `speechRanges` takes them. The cues are on the film
 * (`startMs`, `durMs`, `words` in film ms); the clip starts at `startMs` on the film, at `inMs` in its source file, and
 * plays at `speed` source ms per film ms. Lines the person corrected in Editor already come back corrected.
 */
export function wordsFromCues(cues: readonly CueLike[], clip: { startMs: number; inMs: number; speed: number }): { words: Word[] } {
  const speed = clip.speed > 0 ? clip.speed : 1;
  const source = (filmMs: number) => (clip.inMs + (filmMs - clip.startMs) * speed) / 1000;
  const words = cues.flatMap((cue) => {
    const timed = cue.words?.length ? cue.words
      : [{ text: cue.text ?? '', startMs: cue.startMs, durMs: cue.durMs }];
    return timed
      .map((word) => ({ text: word.text, start: source(word.startMs), end: source(word.startMs + word.durMs) }))
      .filter((word) => word.text.trim() && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end >= word.start);
  });
  return { words };
}

/** A clip as the retake finder reads it: its cues on the film, and where it sits in the film and in its source. */
export interface TakeSource {
  clipId: string;
  src?: string;
  startMs: number;
  endMs: number;
  inMs: number;
  speed: number;
  cues: readonly CueLike[];
}

/** One sentence heard in one take, in film ms, with the source span that identifies the recording it came from. */
export interface TakeSentence {
  clipId: string;
  startMs: number;
  endMs: number;
  text: string;
  sourceKey: string;
}

/** Sentences spoken again (same words in different recordings): one of them is kept, the others are offered to cut. */
export interface RetakeGroup {
  id: string;
  text: string;
  takes: TakeSentence[];
}

/**
 * The sentences of one clip's transcript, in film milliseconds, split where the speech pauses for 650 ms or more.
 * Only word-level timings count: the words come from the cues, converted to source seconds for the clip's speed and
 * back with the film's own formula. A clip with sentence-level cues only cannot be mapped this way precisely.
 */
export function speechSentences(take: TakeSource): TakeSentence[] {
  const speed = take.speed > 0 ? take.speed : 1;
  const words = wordsFromCues(take.cues, take).words;
  const toFilm = (sec: number) => take.startMs + (sec * 1000 - take.inMs) / speed;
  const out: TakeSentence[] = [];
  let current: Word[] = [];
  let previousEnd = -Infinity;
  const flush = () => {
    if (!current.length) return;
    const first = current[0]!;
    const last = current[current.length - 1]!;
    const raw = current.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
    current = [];
    const text = raw.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (!text) return;
    const startMs = Math.max(take.startMs, Math.min(take.endMs, toFilm(first.start)));
    const endMs = Math.max(take.startMs, Math.min(take.endMs, toFilm(last.end)));
    if (!(endMs > startMs)) return;
    const sourceStart = Math.round(first.start * 1000);
    const sourceEnd = Math.round(last.end * 1000);
    out.push({ clipId: take.clipId, startMs, endMs, text, sourceKey: `${take.src ?? `clip:${take.clipId}`}|${sourceStart}|${sourceEnd}` });
  };
  for (const word of words) {
    if (current.length && word.start * 1000 - previousEnd >= 650) flush();
    current.push(word);
    previousEnd = word.end * 1000;
  }
  flush();
  return out;
}

/**
 * Group the same sentence recorded separately more than once, across the takes the person picked.
 * A source span referenced twice on the timeline (same file, same source range) is one recording, not a second take.
 * Different words (a changed amount, an opposite, another model) never share a group, so they are never offered to cut.
 */
export function retakeGroups(takes: readonly TakeSource[]): RetakeGroup[] {
  const all = takes.flatMap((take) => speechSentences(take));
  /** @type {Map<string, TakeSentence[]>} */
  const byText = new Map();
  for (const sentence of all) {
    let rows = byText.get(sentence.text);
    if (!rows) { rows = []; byText.set(sentence.text, rows); }
    rows.push(sentence);
  }
  const groups: RetakeGroup[] = [];
  for (const [text, rows] of byText) {
    if (rows.length < 2) continue;
    const seen = new Set<string>();
    const unique: TakeSentence[] = [];
    for (const row of [...rows].sort((a, b) => a.startMs - b.startMs)) {
      if (seen.has(row.sourceKey)) continue;
      seen.add(row.sourceKey);
      unique.push(row);
    }
    if (unique.length < 2) continue;
    groups.push({ id: `take:${text}:${unique[0]!.clipId}:${Math.round(unique[0]!.startMs)}`, text, takes: unique });
  }
  groups.sort((a, b) => a.takes[0]!.startMs - b.takes[0]!.startMs);
  return groups;
}

export function speechRanges(input: unknown): SpeechRange[] {
  const words = (input as { words?: unknown } | null)?.words;
  if (!Array.isArray(words) || !words.length || words.length > 100000) throw new Error('Expected timed words.');
  const ranges: SpeechRange[] = [];
  let previous: { start: number; end: number; text: string } | undefined;
  for (const raw of words) {
    const word = raw as TimedWord | null;
    const text = typeof word?.text === 'string' ? word.text : typeof word?.token === 'string' ? word.token : null;
    const start = typeof word?.start === 'number' ? word.start : word?.startSec;
    const end = typeof word?.end === 'number' ? word.end : word?.endSec;
    if (!word || text === null || !text.trim() ||
        typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isFinite(start) || !Number.isFinite(end) ||
        start < (previous?.start ?? 0) || end < start) throw new Error('Invalid word timings.');
    if (previous) {
      const context = previous.text + ' … ' + text;
      if (start - previous.end >= 0.65) {
        ranges.push({ startMs: previous.end * 1000 + 120, endMs: start * 1000 - 120, reason: 'pause', context });
      }
      const normalized = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const token = normalized(text);
      if (start >= previous.end && end > start && token && token === normalized(previous.text)) {
        ranges.push({ startMs: start * 1000, endMs: end * 1000, reason: 'repeat', context });
      }
    }
    previous = { start, end: Math.max(end, previous?.end ?? 0), text };
  }
  return ranges;
}
