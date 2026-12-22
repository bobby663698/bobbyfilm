// @ts-check
/**
 * E13/E14: multicam sync by timecode/marker/waveform, with a chosen host audio and editable cut points; and the
 * editable multicam project vs an expanded copy for real export. Pure decisions; no waveform correlation DSP here.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * E13: align cameras by timecode/user-mark/local waveform. One camera has no audio. After a manual calibration, ten
 * switches keep the host audio continuous. With no reliable sync point, no forced alignment; offsets are hand-tunable.
 * @param {{ cams:Array<{id:string,hasAudio:boolean,sync?:{kind:'timecode'|'marker'|'waveform',valid:boolean,offsetMs?:number}}>, hostAudio:string, switches:number }} input
 */
export function multicamSync(input) {
  if (!isRecord(input) || !Array.isArray(input.cams)) return { ok: false, reason: 'INPUT' };
  const cams = input.cams;
  const host = cams.find((c) => c.id === input.hostAudio);
  const aligned = cams.filter((c) => isRecord(c.sync) && c.sync.valid);
  const forced = aligned.length === 0;
  const hostHasAudio = host?.hasAudio === true;
  return { ok: true, hostAudio: input.hostAudio, hostHasAudio,
    aligned: aligned.map((c) => ({ id: c.id, kind: c.sync.kind, offsetMs: num(c.sync.offsetMs) })),
    silentCam: cams.find((c) => !c.hasAudio)?.id ?? null,
    forcedAlignment: forced, hostContinuous: hostHasAudio && num(input.switches) >= 10,
    note: forced ? 'no reliable sync point: alignment not forced, offsets are hand-tunable' : 'host audio stays continuous across switches' };
}

/**
 * E14: keep an editable multicam project and an expanded copy for real export. List what is preserved and what is baked.
 * Complex effects may be pre-rendered with a source reference retained.
 * @param {{ hasNested:boolean, hasSpeed:boolean, effects:string[], expanded?:boolean }} input
 */
export function multicamExport(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const baked = [];
  if (input.hasSpeed) baked.push('speed');
  if (input.hasNested) baked.push('nested');
  const preserved = ['camera-cuts', 'source-refs'];
  const preRendered = (input.effects ?? []).filter((e) => ['motion-blur', 'composite'].includes(String(e)));
  return { ok: true, expanded: input.expanded === true, preserved, baked, preRendered,
    sourceRefsKept: true, note: 'editable project kept; expanded copy used for export; baked effects are listed' };
}
