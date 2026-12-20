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
