// @ts-check
/**
 * Compatibility rules (第 4 批 16): CapCut / 剪映 draft handling for MKV and FLV containers that carry compatible
 * H.264 / HEVC video, tolerant probe output that never breaks preview, and honest service capability notices
 * (Seedance 2.6 480p→720p and provider replacement, Ali music without a silent fallback to another paid service).
 */
/** @typedef {{ codec_type?: string, codec_name?: string, width?: number, height?: number }} ProbedStream */

/** @param {ProbedStream} stream */
export function draftCompatible(stream) {
  if (!stream || typeof stream !== 'object') return false;
  const codec = String(stream.codec_name ?? '').toLowerCase();
  if (stream.codec_type === 'video') {
    if (codec !== 'h264' && codec !== 'hevc') return false;
    return Number(stream.width) > 0 && Number(stream.height) > 0;
  }
  return stream.codec_type === 'audio' && ['aac', 'mp3', 'opus', 'flac', 'pcm_s16le'].includes(codec);
}

/**
 * Decide whether a CapCut / 剪映 draft can use the media as-is. MKV and FLV are containers; when their video is
 * compatible H.264/HEVC (and audio, if any, is compatible), no transcode is needed. Unknown/unsupported codecs are
 * never guessed as compatible.
 * @param {{ container?: string, streams?: ProbedStream[], probeOk?: boolean }} input
 */
export function draftPlan(input) {
  const container = String(input?.container ?? '').toLowerCase().replace(/^\./, '');
  /** @type {ProbedStream[]} */
  const streams = Array.isArray(input?.streams) ? input.streams.filter((s) => s && typeof s === 'object') : [];
  const video = streams.filter((s) => s.codec_type === 'video');
  const audio = streams.filter((s) => s.codec_type === 'audio');
  const okProbe = input?.probeOk !== false && video.length > 0;
  const compatible = okProbe && video.every(draftCompatible) && audio.every(draftCompatible);
  const remuxOnly = ['mkv', 'flv'].includes(container) && compatible;
  return {
    ok: okProbe,
    container,
    transcode: okProbe && !compatible,
    remuxOnly,
    reason: !okProbe ? 'probe-failed'
      : compatible ? remuxOnly ? `${container} carries compatible H.264/HEVC: no transcode` : 'compatible'
        : 'incompatible-codec',
    streams: streams.map((s) => ({ codec_type: s.codec_type, codec_name: s.codec_name, compatible: draftCompatible(s) })),
  };
}

/**
 * ffprobe can print extra lines before/after its JSON (banner, library warnings, trailing noise). Keep the JSON
 * object and ignore the rest so an extra probe line never interrupts preview or draft import.
 * @param {string} text
 */
export function parseProbeText(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(s.slice(start, end + 1));
    return obj && typeof obj === 'object' ? obj : null;
  } catch { return null; }
}

/** Service capability notices shown before a paid call, never silently substituting another provider.
 * @param {string} service @param {{ provider?: string, resolution?: number }} [opts]
 */
export function serviceNotice(service, opts = {}) {
  const s = String(service ?? '').toLowerCase();
  if (s.includes('seedance') && s.includes('2.6')) {
    return {
      ok: true,
      provider: String(opts.provider ?? 'volcengine'),
      resolution: Number(opts.resolution) === 480 ? 720 : Number(opts.resolution) || 720,
      resolutionChanged: Number(opts.resolution) === 480,
      notice: Number(opts.resolution) === 480
        ? 'Seedance 2.6 requests 480p are raised to 720p; Volcengine / OpenRouter replacement is shown before sending.'
        : 'Seedance 2.6 uses the chosen Volcengine or OpenRouter endpoint; no silent provider change.',
    };
  }
  if ((s.includes('music') || s.includes('音乐')) && (s.includes('ali') || s.includes('阿里'))) {
    return { ok: true, provider: 'aliyun', silentFallback: false, notice: 'Ali Music stays on Aliyun; another paid service is never used silently.' };
  }
  return { ok: true, provider: String(opts.provider ?? service), silentFallback: false, notice: null };
}
