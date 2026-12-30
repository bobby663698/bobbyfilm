// @ts-check
/**
 * Q03/Q04/Q05: regression decisions that stitch the delivered capabilities together. Pure checks on fixed inputs;
 * no browser, no real 60-minute run. A screenshot is never accepted in place of a real file.
 */
import { existsSync, statSync } from 'node:fs';

const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * Evidence a real runner supplies about an output file. A pure check must not claim a real file exists from a
 * path string alone: the file must be on disk, non-empty, and carry a duration plus decodable video. When no runner
 * evidence is supplied the check reports `unverified` and refuses to pass — a screenshot never stands in for a file.
 * @param {unknown} file @param {unknown} evidence
 */
function fileEvidence(file, evidence) {
  const path = typeof file === 'string' ? file : '';
  const ev = /** @type {Record<string, any>} */ (isRecord(evidence) ? evidence : {});
  let onDisk = false, bytes = 0;
  if (path) {
    try { onDisk = existsSync(path); if (onDisk) bytes = statSync(path).size; } catch { onDisk = false; }
  }
  const hasMeta = num(ev.durationSec) >= 0 && ev.hasVideo === true && ev.decodable === true;
  const real = onDisk && bytes > 0 && hasMeta && ev.headDecodable !== false && ev.midDecodable !== false && ev.tailDecodable !== false;
  return { path, onDisk, bytes, real,
    reason: !path ? 'NO_PATH' : !onDisk ? 'FILE_MISSING' : bytes === 0 ? 'EMPTY_FILE' : !hasMeta ? 'NO_DECODE_EVIDENCE' : 'DECODE_FAILED' };
}

/**
 * Q03: one project goes import -> mix -> save version -> reopen -> rollback -> export again. Performance has real
 * numbers; errors can be located; a screenshot does not stand in for a real output file.
 * @param {{ steps:string[], perfMs:number, errorLocated:boolean, outputFile?:string, outputEvidence?:Record<string, any>, screenshotOnly?:boolean }} input
 */
export function dailyRegression(input) {
  if (!isRecord(input) || !Array.isArray(input.steps)) return { ok: false, reason: 'INPUT' };
  const required = ['import', 'mix', 'save', 'reopen', 'rollback', 'export'];
  const missing = required.filter((s) => !input.steps.includes(s));
  const file = fileEvidence(input.outputFile, input.outputEvidence);
  return { ok: missing.length === 0 && file.real && !input.screenshotOnly,
    stepsComplete: missing.length === 0, missing,
    perfMs: num(input.perfMs), errorLocated: input.errorLocated === true,
    realFile: file.real, fileCheck: file.reason, bytes: file.bytes, screenshotOnly: input.screenshotOnly === true,
    note: input.screenshotOnly ? 'a screenshot cannot replace a real output file' : file.real ? 'a real decodable output file is present' : `output not verified: ${file.reason}` };
}

/**
 * Q04: mixed effects (mask/curve/color/caption/ducking/product card). Compare stage, precise preview and export over
 * T7/T8/T9. A known difference needs a repro and a fallback; a wrong effect must not silently vanish or reuse an old cache.
 * @param {{ cases:Array<{id:string,stage:any,preview:any,export:any,known?:boolean,repro?:string,fallback?:string}>, staleCache?:boolean }} input
 */
export function mixedEffectsRegression(input) {
  if (!isRecord(input) || !Array.isArray(input.cases)) return { ok: false, reason: 'INPUT' };
  const rows = input.cases.map((c) => {
    const eq = JSON.stringify(c.stage) === JSON.stringify(c.preview) && JSON.stringify(c.preview) === JSON.stringify(c.export);
    /* an unexplained difference is a failure. A known difference needs BOTH a repro and a fallback and is recorded
       as a documented exception — it is never counted as "consistent", and never passes silently. */
    const documented = !!c.known && !!(c.repro && c.fallback);
    return { id: c.id, consistent: eq, documented, exception: !eq && documented, acceptable: eq || documented };
  });
  const ids = input.cases.map((c) => c.id);
  const hasT7 = ids.includes('T7'), hasT8 = ids.includes('T8'), hasT9 = ids.includes('T9');
  const exceptions = rows.filter((r) => r.exception).map((r) => r.id);
  return { ok: !input.staleCache && rows.every((r) => r.acceptable) && hasT7 && hasT8 && hasT9,
    rows, exceptions, coverage: { T7: hasT7, T8: hasT8, T9: hasT9 }, staleCache: input.staleCache === true,
    note: input.staleCache ? 'a stale cache must never be reused for a wrong effect'
      : exceptions.length ? `unexplained differences fail; known exceptions recorded: ${exceptions.join(', ')}`
      : 'all three cases match stage, preview and export' };
}

/**
 * Q05: a complex project (3 cams + nested + perspective + linkage + local colour + audio bus + template), original and
 * expanded copy, broken-disk recovery and single-clip rework. T5/T6 rerun with no new regression. One failed item must
 * not block viewing other completed candidates.
 * @param {{ features:string[], hasExpandedCopy:boolean, diskRecovered:boolean, singleRework:boolean, t5:boolean, t6:boolean, failedItem?:string, othersViewable?:boolean }} input
 */
export function complexRegression(input) {
  if (!isRecord(input) || !Array.isArray(input.features)) return { ok: false, reason: 'INPUT' };
  const required = ['multicam', 'nested', 'perspective', 'linkage', 'localColor', 'audioBus', 'template'];
  const missing = required.filter((f) => !input.features.includes(f));
  const isolated = input.failedItem ? input.othersViewable !== false : true;
  return { ok: missing.length === 0 && input.hasExpandedCopy && input.diskRecovered && input.singleRework && input.t5 && input.t6 && isolated,
    missing, expanded: input.hasExpandedCopy, diskRecovered: input.diskRecovered,
    singleRework: input.singleRework, t5: input.t5, t6: input.t6, othersViewable: isolated,
    note: isolated ? 'one failed item does not block other candidates' : 'a single failure hid other candidates' };
}
