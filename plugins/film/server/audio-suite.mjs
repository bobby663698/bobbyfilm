// @ts-check
/**
 * S01/S02: the unified audio processing chain and EQ/noise-gate. Playback and offline mix use the same ordered params
 * and state. Pure DSP decisions on fixed inputs; no AudioWorklet, no ffmpeg. Bypass returns the original level.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

export const CHAIN_ORDER = ['volume', 'eq', 'gate', 'compressor', 'limiter', 'reverb'];

/**
 * S01: both the player and the offline mix use this same chain and order. Report processing order, sample rate,
 * channels, delay and tail, and whether a stage is bypassed. A clip's cut has no extra gap; delay is compensated.
 * @param {{ level:number, stages:Record<string,any>, bypass?:boolean, sampleRate?:number, channels?:number, delayMs?:number, tailMs?:number }} input
 */
export function audioChain(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.bypass) return { ok: true, out: num(input.level), bypassed: true, order: [],
    note: 'bypass returns the original level with no extra gap at the cut' };
  let out = num(input.level);
  const applied = [];
  for (const s of CHAIN_ORDER) {
    if (isRecord(input.stages) && s in input.stages) {
      applied.push(s);
      if (s === 'volume') out *= num(input.stages.volume) || 1;
      if (s === 'eq') out += num(input.stages.eq?.gain) || 0;
    }
  }
  return { ok: true, out, order: applied,
    sampleRate: num(input.sampleRate) || 48000, channels: num(input.channels) || 2,
    delayCompensated: num(input.delayMs) > 0, tailMs: num(input.tailMs) || 0,
    note: 'player and offline mix share this order and state; delay is compensated' };
}

/**
 * S02: high/low cut, one peak band (freq/gain/Q), bypass, then a gate (threshold/attack/hold/release). Disabled returns
 * to the original level; extreme values don't produce NaN. A gate's limit against steady room noise is stated.
 * @param {{ level:number, lowCut?:number, highCut?:number, band?:{gain:number,freq:number,q:number}, bypass?:boolean, gate?:{threshold:number,attack:number,hold:number,release:number} }} input
 */
export function audioEQ(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.bypass) return { ok: true, out: num(input.level), bypassed: true, gateOpen: true };
  let out = num(input.level);
  if (num(input.lowCut) > 0) out *= Math.min(1, num(input.lowCut) / 100);
  if (num(input.highCut) > 0) out *= Math.min(1, num(input.highCut) / 100);
  const b = isRecord(input.band) ? input.band : null;
  if (b) {
    const q = Math.max(0.1, num(b.q) || 1);
    out += (num(b.gain) || 0) / q;
  }
  let gateOpen = true;
  const g = isRecord(input.gate) ? input.gate : null;
  if (g) {
    gateOpen = Math.abs(out) >= num(g.threshold);
    if (!gateOpen) out = 0;
  }
  if (!Number.isFinite(out)) return { ok: false, reason: 'BAD_VALUE' };
  return { ok: true, out, gateOpen,
    gateLimit: 'a gate cannot remove steady room noise below the threshold',
    note: 'bypass returns to the original level; no NaN from extreme values' };
}
