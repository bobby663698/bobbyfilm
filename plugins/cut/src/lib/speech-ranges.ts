/** Why a suggested cut needs a person to listen before it is trusted. */
export type SpeechRisk = 'protected' | 'emphasis' | 'gesture';

export interface SpeechRange {
  startMs: number;
  endMs: number;
  reason: 'pause' | 'repeat';
  context: string;
  /** Set when the suggestion may be deliberate (emphasis, protected words); never checked by default. */
  risk?: SpeechRisk[];
}

/** What a take shows with its hands: only a person can say; the first version never assumes "no". */
export type GestureMark = 'yes' | 'no' | 'unknown';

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
  /** Normalized words (lowercase, letters and digits only) used to group retakes. */
  text: string;
  /** The words as the transcript wrote them (spacing, case and punctuation kept), for reading and risk checks. */
  spoken: string;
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
    out.push({ clipId: take.clipId, startMs, endMs, text, spoken: raw, sourceKey: `${take.src ?? `clip:${take.clipId}`}|${sourceStart}|${sourceEnd}` });
  };
  for (const word of words) {
    if (current.length && word.start * 1000 - previousEnd >= 650) flush();
    current.push(word);
    previousEnd = word.end * 1000;
  }
  flush();
  return out;
}

const PROTECTED_WORDS = /[0-9$¥€£%]|(?:\b(?:no|not|never|without|none|nobody|nothing|nor|dont|doesnt|didnt|isnt|arent|cant|wont|couldnt|shouldnt|wouldnt)\b|不|没|别|无|未|非)/i;
const NEGATIONS = /(?:\b(?:no|not|never|without|none|nobody|nothing|nor)\b|不|没|没有|别|无|未|非|勿|莫)/i;
/** Words that often come with a pointing or showing hand: the action around them may not be over when the sentence ends. */
const SHOWING = /\b(?:this|these|those|here|there|look|see|show|watch|point|like\s+this|this\s+one|over\s+here)\b|这个|这些|这里|这款|那只|看这里|看看|展示|比划|手势/i;
const EMPHASIS_WORDS = /^(?:very|really|so|too|absolutely|totally|definitely|super|extremely|太|很|非常|特别|真的|超|好)$/i;

/**
 * Why the retakes of one sentence must all be kept until a person compares them. The first version can only flag
 * differences it can see: how the takes were written (case, punctuation), protected information (amounts, negations)
 * and showing words whose hand gesture nobody has marked as finished ("no").
 */
export function retakeGroupRisk(group: Pick<RetakeGroup, 'takes'>, gestureOf?: (take: TakeSentence) => GestureMark | undefined): SpeechRisk[] {
  const risks: SpeechRisk[] = [];
  const spoken = group.takes.map((take) => take.spoken || take.text);
  if (new Set(spoken).size > 1) {
    const all = spoken.join(' ');
    risks.push(PROTECTED_WORDS.test(all) || NEGATIONS.test(all) ? 'protected' : 'emphasis');
  }
  if (spoken.some((text) => SHOWING.test(text))) {
    if (group.takes.some((take) => (gestureOf?.(take) ?? 'unknown') !== 'no')) risks.push('gesture');
  }
  return risks;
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
  let run = 0;
  const norm = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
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
      const token = norm(text);
      const same = Boolean(token) && token === norm(previous.text);
      run = same ? run + 1 : 0;
      if (start >= previous.end && end > start && same) {
        /* a word said again on purpose ("very, very good"), or a third time in a row, is left for a person to judge */
        const risk = run >= 2 || EMPHASIS_WORDS.test(token) ? ['emphasis' as const] : undefined;
        ranges.push({ startMs: start * 1000, endMs: end * 1000, reason: 'repeat', context, ...(risk ? { risk } : {}) });
      }
    }
    previous = { start, end: Math.max(end, previous?.end ?? 0), text };
  }
  return ranges;
}
