// @ts-check
/**
 * The words an asset says, read from the corrected transcript first. The cache key is made of the media's whole
 * content, the language and the words themselves: correcting one line rebuilds the text index but never the picture
 * index, and replacing a file under the same name never inherits the old words' results.
 */
import { createHash } from 'node:crypto';
import { readTranscript } from './transcripts.mjs';
import { ANALYSIS_VERSION } from './asset-identity.mjs';

const digest = (/** @type {unknown} */ v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/**
 * @param {string} root @param {{ assetId: string, hash: string, rel: string }} asset
 * @param {{ language?: string, now?: () => number, read?: typeof readTranscript }} [opts]
 */
export async function speechIndex(root, asset, opts = {}) {
  const language = opts.language ?? '';
  const read = opts.read ?? readTranscript;
  const transcript = await read(root, asset.rel, language || undefined);
  const lines = (transcript?.lines ?? []).map((/** @type {any} */ l) => ({
    text: String(l.text ?? '').trim(),
    startMs: Math.round(Number(l.startMs) || 0),
    endMs: Math.round(Number(l.endMs) || 0),
    ...(l.speaker ? { speaker: String(l.speaker) } : {}),
    words: Array.isArray(l.words) ? l.words.map((/** @type {any} */ w) => ({ text: String(w.text ?? ''), startMs: Number(w.startMs) || 0, durMs: Number(w.durMs) || 0 })) : [],
  })).filter((l) => l.text);
  const wordsKey = digest(lines.map((l) => [l.text, l.startMs, l.endMs]));
  return {
    assetId: asset.assetId,
    cacheKey: digest({ v: ANALYSIS_VERSION, kind: 'speech', media: asset.hash, language, words: wordsKey }),
    source: transcript ? (transcript.cut ? 'corrected-transcript' : 'transcript') : 'none',
    lines,
  };
}

/** @param {ReturnType<typeof speechIndex> extends Promise<infer T> ? T : never} index @param {string} query */
export function speechHits(index, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return index.lines.filter((l) => l.text.toLowerCase().includes(q)).map((l) => ({
    assetId: index.assetId,
    sourceMs: [l.startMs, l.endMs],
    text: l.text,
    proof: index.source,
    kind: 'speech',
  }));
}
