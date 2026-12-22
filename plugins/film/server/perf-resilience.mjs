// @ts-check
/**
 * P05/P06/P07: hardware decode/encode with explainable fallback, long-run resource budgets, and export reuse with
 * failure resume. Pure decisions with fixed inputs; no GPU call, no real 60-minute soak, no ffmpeg here.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * P05: probe decode/compose/encode separately. Show the path actually in use and the reason for a fallback; a bad
 * file is not a driver failure. With no device, never claim hardware was verified.
 * @param {{ decode:boolean, compose:boolean, encode:boolean, badFile?:boolean, deviceOk?:boolean, path?:string }} input
 */
export function hwPath(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const deviceOk = input.deviceOk !== false;
  if (input.badFile) return { ok: false, reason: 'BAD_FILE', note: 'a corrupt file is not a driver problem' };
  if (!deviceOk) return { ok: true, path: 'software', verifiedHardware: false, reasons: ['NO_DEVICE'],
    note: 'no device present: hardware path reported untested, not verified' };
  const use = {
    decode: input.decode ? 'hardware' : 'software',
    compose: input.compose ? 'hardware' : 'software',
    encode: input.encode ? 'hardware' : 'software',
  };
  const reasons = Object.entries(use).filter(([, v]) => v === 'software').map(([k]) => `${k.toUpperCase()}_FALLBACK`);
  return { ok: true, ...use, path: input.path ?? (input.encode ? 'hardware' : 'software'),
    verifiedHardware: use.decode === 'hardware' && use.encode === 'hardware', reasons,
    note: 'each stage reports the path actually used and why it fell back' };
}

/**
 * P06: a long run must not leak decoders, object URLs, frame caches, listeners, audio contexts or child processes.
 * Every resource has a budget and a release point; a background tab is disposed. A steady or falling trend is healthy.
 * @param {{ samples: number[], budgets: Record<string,number>, backgroundClosed?:boolean, audioContexts?:number, childProcs?:number }} input
 */
export function resourceBudget(input) {
  if (!isRecord(input) || !Array.isArray(input.samples)) return { ok: false, reason: 'INPUT' };
  const s = input.samples.map(num).filter(Number.isFinite);
  const first = s[0] ?? 0, last = s.at(-1) ?? 0;
  const growth = last - first;
  const budgets = isRecord(input.budgets) ? input.budgets : {};
  const over = Object.entries(budgets).filter(([k, v]) => (num((input.counts ?? {})[k]) || 0) > num(v)).map(([k]) => k);
  const leaks = [];
  if (growth > 0 && s.length > 2 && last > first * 1.5) leaks.push('MEMORY_GROWTH');
  if (input.backgroundClosed === false) leaks.push('BACKGROUND_TAB');
  if ((num(input.audioContexts) || 0) > 0) leaks.push('AUDIO_CONTEXT');
  if ((num(input.childProcs) || 0) > 0) leaks.push('ORPHAN_PROCESS');
  return { ok: true, first, last, growth, overBudget: over, leaks, healthy: leaks.length === 0 && over.length === 0,
    note: 'a closed background tab releases its decoder, URLs, frames and listeners' };
}

/**
 * P07: reuse an export only when the source, effective visual params, audio, captions, time and output all match.
 * Never skip the checks that affect the picture; a break resumes at the last good unit.
 * @param {{ job: Record<string,any>, cache?: Record<string,any>, lowSpace?:boolean }} input
 */
export function exportResume(input) {
  if (!isRecord(input) || !isRecord(input.job)) return { ok: false, reason: 'INPUT' };
  const keys = ['sourceDigest', 'visual', 'audio', 'captions', 'range', 'output'];
  const job = input.job, cache = isRecord(input.cache) ? input.cache : {};
  const mismatches = keys.filter((k) => JSON.stringify(job[k]) !== JSON.stringify(cache[k]));
  const reusable = mismatches.length === 0 && Object.keys(cache).length > 0;
  if (input.lowSpace) return { ok: true, reusable: false, reason: 'LOW_SPACE', resumeFrom: cache.lastUnit ?? null,
    note: 'low space forces a fresh write, but a breakpoint can still be resumed' };
  return { ok: true, reusable, mismatches, resumeFrom: cache.lastUnit ?? null,
    note: reusable ? 'all picture-affecting inputs match; reuse is safe' : 'a picture-affecting input changed; no reuse' };
}
