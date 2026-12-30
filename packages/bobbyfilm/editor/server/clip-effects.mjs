// @ts-check
/**
 * Clip-level effects (09): denoise, deflicker, motion blur (frame blend + shutter angle) and optical-flow slow
 * motion, scoped to one clip so adjacent clips are independent and nothing spills past the clip's out point.
 * Produces real FFmpeg filter chains; optional optical flow is only claimed when the local ffmpeg actually has
 * `minterpolate`, otherwise it degrades to frame blending with an explicit honest note.
 */
import { spawnSync } from 'node:child_process';

const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/** Whether a local ffmpeg binary advertises a filter. Never assumes a filter exists. @param {string} name @param {string} [bin] */
export function supportsFilter(name, bin = process.env.BOBBYFILM_FFMPEG || 'ffmpeg') {
  const run = spawnSync(bin, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 15000 });
  if (run.status !== 0 || run.error) return false;
  return new RegExp(`(?:^|\\s)${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s`, 'm').test(`${run.stdout ?? ''}\n${run.stderr ?? ''}`);
}

/**
 * Build a clip-scoped filter chain. Each switch is independent; `opticalFlow` asks for `minterpolate` only when
 * available, and slow motion is capped to 0.1×–1× so a faster clip is never mistaken for slow motion.
 * @param {{ denoise?: boolean | number, deflicker?: boolean | number, motionBlur?: boolean | number,
 *   shutter?: number, samples?: number, opticalFlow?: boolean, slowFactor?: number, fps?: number,
 *   minterpolateAvailable?: boolean }} opts
 */
export function planClipEffects(opts = {}) {
  /** @type {string[]} */
  const chain = [];
  const applied = [];
  const downgraded = [];
  const denoise = num(opts.denoise) > 0 ? Math.min(10, num(opts.denoise)) : opts.denoise === true ? 3 : 0;
  if (denoise > 0) {
    const spatial = r3(1 + denoise * 0.5);
    const temporal = r3(2 + denoise * 0.8);
    chain.push(`hqdn3d=${spatial}:${spatial}:${temporal}:${temporal}`);
    applied.push('denoise');
  }
  const deflicker = num(opts.deflicker) > 0 ? Math.min(51, Math.round(num(opts.deflicker)) | 1) : opts.deflicker === true ? 5 : 0;
  if (deflicker > 0) {
    chain.push(`deflicker=mode=pm:size=${deflicker}`);
    applied.push('deflicker');
  }
  /* shutter angle in [18°, 360°]: 180° is one frame's exposure, 360° blends two */
  const shutter = num(opts.shutter) > 0 ? Math.min(1, Math.max(0.05, num(opts.shutter))) : 0.5;
  const samples = num(opts.samples) > 0 ? Math.min(16, Math.max(2, Math.round(num(opts.samples)))) : 2;
  const blur = num(opts.motionBlur) > 0 ? Math.min(100, num(opts.motionBlur)) : opts.motionBlur === true ? r3(shutter * 2 * samples) : 0;
  if (blur > 0) {
    const frames = Math.max(2, Math.min(16, Math.round(1 + shutter * (samples - 1))));
    const weights = Array.from({ length: frames }, () => '1').join(' ');
    chain.push(`tmix=frames=${frames}:weights='${weights}'`);
    applied.push('motionBlur');
  }
  const slow = num(opts.slowFactor) > 0 ? Math.min(1, Math.max(0.1, num(opts.slowFactor))) : 1;
  if (opts.opticalFlow && slow < 1) {
    const fps = num(opts.fps) > 0 ? num(opts.fps) : 30;
    if (opts.minterpolateAvailable === true) {
      chain.push(`minterpolate=fps=${r3(fps / slow)}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`);
      applied.push('opticalFlow');
      if (blur > 0) downgraded.push('opticalFlow-with-frame-blur');
    } else {
      chain.push(`tblend=all_mode=average`);
      applied.push('frameBlend');
      downgraded.push('opticalFlow-unavailable');
    }
  }
  return {
    ok: true,
    filter: chain.join(','),
    chain,
    applied,
    downgraded,
    opticalFlowClaimed: applied.includes('opticalFlow'),
    shutter: r3(shutter * 360),
    note: downgraded.includes('opticalFlow-unavailable')
      ? '本机没有 minterpolate，光流慢动作已降级为帧混合；不宣称支持光流'
      : '片段级滤镜只作用于该片段，邻居与整片导出设置不受影响',
  };
}
