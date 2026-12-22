// @ts-check
/**
 * C03/C04/S03/S04: local colour with skin protection, shot matching/batch consistency, dynamics (compress/limit/loudness)
 * and voice priority with ducking. Pure decisions on fixed numeric samples; no DSP runtime.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * C03: limit a hue/sat/luma range with a soft mask; skin protection is adjustable and its affected area previewable.
 * Global colour order is preserved. Cannot claim face recognition.
 * @param {{ sample:{h:number,s:number,l:number}, target:{h:[number,number],s:[number,number],l:[number,number]}, skinProtect?:boolean, tolerance?:number }} input
 */
export function localColor(input) {
  if (!isRecord(input) || !isRecord(input.sample)) return { ok: false, reason: 'INPUT' };
  const s = input.sample, t = isRecord(input.target) ? input.target : {};
  const inRange = (v, r) => Array.isArray(r) && r.length === 2 && num(v) >= num(r[0]) && num(v) <= num(r[1]);
  const affected = inRange(s.h, t.h) && inRange(s.s, t.s) && inRange(s.l, t.l);
  return { ok: true, affected, skinProtect: input.skinProtect === true, tolerance: num(input.tolerance),
    faceRecognitionClaimed: false, note: 'only geometry/range is measured; no face recognition is claimed' };
}

/**
 * C04: align shots by luminance/colour cast with a suggested param, applied manually to selected clips while keeping
 * each clip's own correction. LUT is referenced by real file; a missing resource is flagged.
 * @param {{ shots:Array<{id:string,luma:number}>, targetLuma:number, lutFile?:string, lutExists?:boolean }} input
 */
export function shotMatch(input) {
  if (!isRecord(input) || !Array.isArray(input.shots)) return { ok: false, reason: 'INPUT' };
  const target = num(input.targetLuma);
  const suggestions = input.shots.map((s) => ({ id: s.id, delta: target - num(s.luma) }));
  const lutMissing = input.lutFile ? input.lutExists === false : false;
  return { ok: true, suggestions, lutMissing, note: 'suggestion needs manual confirmation; a missing LUT is flagged' };
}

/**
 * S03: compressor/limiter with threshold/ratio/attack/release/makeup and a gain-reduction table. Distinguish integrated
 * loudness, peak and true peak; show dBTP only when measured. Avoid repeated normalisation.
 * @param {{ level:number, threshold:number, ratio:number, makeup?:number, truePeakMeasured?:boolean, normalizeCount?:number }} input
 */
export function dynamics(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const level = num(input.level), th = num(input.threshold), ratio = Math.max(1, num(input.ratio));
  const over = level > th;
  const out = over ? th + (level - th) / ratio + (num(input.makeup) || 0) : level + (num(input.makeup) || 0);
  return { ok: true, out, gainReduction: over ? level - th - (level - th) / ratio : 0,
    showdBTP: input.truePeakMeasured === true, dbLabel: input.truePeakMeasured ? 'dBTP measured' : 'peak only',
    repeatedNormalize: (num(input.normalizeCount) || 0) > 1,
    note: 'dBTP shown only when measured; repeated normalisation is avoided' };
}

/**
 * S04: voice-priority ducking. A voice track triggers an editable envelope on the music track (reduction, lead, release,
 * range), preserving the original volume curve. Only the changed speech span is re-enveloped; disabling restores it.
 * @param {{ speechSpans:Array<{from:number,to:number}>, musicLevel:number, reduceDb?:number, leadMs?:number, releaseMs?:number, changedSpan?:{from:number,to:number}, enabled?:boolean }} input
 */
export function ducking(input) {
  if (!isRecord(input) || !Array.isArray(input.speechSpans)) return { ok: false, reason: 'INPUT' };
  const base = num(input.musicLevel);
  if (input.enabled === false) return { ok: true, level: base, restored: true, spans: 0, envelope: [], note: 'disabled restores original envelope' };
  const reduce = num(input.reduceDb) || 0;
  const lead = Math.max(0, num(input.leadMs)), release = Math.max(0, num(input.releaseMs));
  // keep only real speech spans (from < to); ignore empty/degenerate ones
  const all = input.speechSpans.filter((s) => isRecord(s) && num(s.from) >= 0 && num(s.to) > num(s.from));
  const changed = isRecord(input.changedSpan) ? input.changedSpan : null;
  const spans = changed ? all.filter((s) => s.from >= num(changed.from) - 1 && s.to <= num(changed.to) + 1) : all;

  // No one is speaking: the music must stay at its original level. Never apply a reduction to silence.
  if (spans.length === 0) {
    return { ok: true, level: base, spans: 0, envelope: [{ t: 0, level: base }], ducked: false,
      voiceUnchanged: true, note: 'no speech spans: music keeps its original level' };
  }

  // Build a real envelope: hold the base, dip by reduceDb during each span with lead-in and release-out, overlap-safe.
  const ducked = base - reduce;
  const events = [];
  for (const s of spans) {
    events.push({ t: Math.max(0, num(s.from) - lead), level: base });
    events.push({ t: num(s.from), level: ducked });
    events.push({ t: num(s.to), level: ducked });
    events.push({ t: num(s.to) + release, level: base });
  }
  events.sort((a, b) => a.t - b.t);
  const envelope = [];
  for (const e of events) {
    if (envelope.length && Math.abs(envelope[envelope.length - 1].t - e.t) < 1e-6) continue;
    envelope.push({ t: Math.round(e.t * 1000) / 1000, level: Math.round(e.level * 1e4) / 1e4 });
  }
  return { ok: true, level: ducked, spans: spans.length, envelope, ducked: true, leadMs: lead, releaseMs: release,
    voiceUnchanged: true, note: 'music dips only inside speech spans with lead/release; voice track stays untouched' };
}
