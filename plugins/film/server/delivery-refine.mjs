// @ts-check
/**
 * C05/S05/S06/X05: multi-path colour consistency, audio bus/reverb/stem export, audio-only rework with delivery
 * protection, and brand templates with batch slot mapping. Pure decisions on fixed inputs; no real render/DSP.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * C05: compare frame values across realtime/composite/software/hardware paths. Over-tolerance falls back and records
 * the actual path. All adjustments off adds no extra colour; proxy/film/screenshot source is traceable.
 * @param {{ paths:Array<{name:string,value:number}>, tolerance:number, allOff?:boolean, sourceLabel?:string }} input
 */
export function colorConsistency(input) {
  if (!isRecord(input) || !Array.isArray(input.paths) || input.paths.length < 2) return { ok: false, reason: 'INPUT' };
  const vals = input.paths.map((p) => num(p.value));
  const max = Math.max(...vals), min = Math.min(...vals);
  const spread = max - min;
  const over = spread > num(input.tolerance);
  return { ok: true, spread, over, fallback: over ? 'composite' : null,
    actualPath: over ? 'composite' : (input.paths[0].name),
    allOffAddsColor: input.allOff ? spread > 0 : false, sourceLabel: input.sourceLabel ?? null,
    note: over ? 'over tolerance: fell back and recorded the actual path' : 'paths within tolerance' };
}

/**
 * S05: group/stem export with optional tracks or custom buses, dry/wet, reverb and tail strategy, solo/mute. Linear
 * bypass keeps stems aligned with the master; nonlinear processing is labelled. Starts align; tail is keep/truncate.
 * @param {{ buses:string[], dryWet:number, nonlinear?:boolean, tail:'keep'|'truncate', starts:number[], silentTracks?:string[] }} input
 */
export function audioBus(input) {
  if (!isRecord(input) || !Array.isArray(input.buses)) return { ok: false, reason: 'INPUT' };
  const starts = Array.isArray(input.starts) ? input.starts.map(num) : [];
  const aligned = starts.every((s) => s === starts[0]);
  return { ok: true, buses: input.buses, dryWet: Math.max(0, Math.min(1, num(input.dryWet))),
    nonlinear: input.nonlinear === true, tail: input.tail, startsAligned: aligned,
    silentLeak: (input.silentTracks ?? []).length > 0 && num(input.dryWet) > 0,
    note: input.nonlinear ? 'nonlinear processing labelled separately' : 'linear bypass keeps stems aligned with master' };
}

/**
 * S06: change picture -> keep confirmed audio; change audio -> keep picture. Reuse the original AV stream when
 * compatible, else state the re-encode. Provide local delivery of clean video /字幕 / stems. Technical data does not
 * replace a listening check.
 * @param {{ change:'picture'|'audio'|'caption', audioDigest:string, videoDigest:string, compatible?:boolean, listeningChecked?:boolean }} input
 */
export function audioRework(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const keepAudio = input.change !== 'audio';
  const keepVideo = input.change === 'audio' || input.change === 'caption';
  return { ok: true, keepAudio, keepVideo,
    reusedStream: input.compatible !== false ? (input.change === 'caption' ? 'audio' : (input.change === 'audio' ? 'video' : 'audio')) : null,
    reEncodeStated: input.compatible === false,
    listeningChecked: input.listeningChecked === true,
    note: 'technical comparison does not replace a listening check' };
}

/**
 * X05: brand font/size/colour/icon, CSV/JSON slot mapping, missing field / overlong / wrong type preview, bad rows
 * excluded. 20 rows with 2 errors: good rows generate independently, bad rows are located exactly. A version update
 * doesn't pollute confirmed clips; export still needs confirmation.
 * @param {{ rows:Array<{id:string,slots:Record<string,unknown>}>, required:string[], maxLen?:number, versionChanged?:boolean }} input
 */
export function brandTemplate(input) {
  if (!isRecord(input) || !Array.isArray(input.rows)) return { ok: false, reason: 'INPUT' };
  const required = Array.isArray(input.required) ? input.required : [];
  const max = num(input.maxLen) || 40;
  const good = [], bad = [];
  for (const row of input.rows) {
    const issues = [];
    for (const key of required) {
      if (!(key in row.slots)) issues.push(`${key}:missing`);
      else if (typeof row.slots[key] !== 'string') issues.push(`${key}:type`);
      else if (row.slots[key].length > max) issues.push(`${key}:long`);
    }
    (issues.length ? bad : good).push({ id: row.id, issues });
  }
  return { ok: true, good: good.map((g) => g.id), bad,
    confirmedUnpolluted: input.versionChanged !== true,
    exportNeedsConfirm: true,
    note: 'good rows generate independently; bad rows are located by slot; export still needs confirmation' };
}
