export interface SpeechRange {
  startMs: number;
  endMs: number;
  reason: 'pause' | 'repeat';
  context: string;
}

export function speechRanges(input: unknown): SpeechRange[] {
  const words = (input as { words?: unknown } | null)?.words;
  if (!Array.isArray(words) || !words.length || words.length > 100000) throw new Error('Expected timed words.');
  const ranges: SpeechRange[] = [];
  let previous: { start: number; end: number; text: string } | undefined;
  for (const word of words) {
    if (!word || typeof word.text !== 'string' || !word.text.trim() ||
        !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
        word.start < (previous?.start ?? 0) || word.end < word.start) throw new Error('Invalid word timings.');
    if (previous) {
      const context = previous.text + ' … ' + word.text;
      if (word.start - previous.end >= 0.65) {
        ranges.push({ startMs: previous.end * 1000 + 120, endMs: word.start * 1000 - 120, reason: 'pause', context });
      }
      const normalized = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const token = normalized(word.text);
      if (word.start >= previous.end && word.end > word.start && token && token === normalized(previous.text)) {
        ranges.push({ startMs: word.start * 1000, endMs: word.end * 1000, reason: 'repeat', context });
      }
    }
    previous = { ...word, end: Math.max(word.end, previous?.end ?? 0) };
  }
  return ranges;
}
