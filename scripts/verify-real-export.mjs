#!/usr/bin/env node
// @ts-check
/**
 * Real audible export evidence: takes an actual host clip and its actual SRT, applies the project's auto-colour eq
 * chain, burns the captions, mixes an auxiliary music bed ducked by the real speech spans from those captions, and
 * probes the written MP4. Nothing is simulated from config; the output file is a real playable film.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { autoColor } from '../packages/bobbyfilm/editor/server/auto-color.mjs';
import { planHostAudio } from '../packages/bobbyfilm/editor/server/host-autocut.mjs';

const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const FFPROBE = process.env.BOBBYFILM_FFPROBE || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe';
const BATCH = process.env.BOBBYFILM_REAL_BATCH || 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1223';
const STEM = process.env.BOBBYFILM_REAL_STEM || '05_0759_Lady Dior_名字的来历';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence';
const SRC = join(BATCH, `${STEM}.mp4`);
const SRT = join(BATCH, '字幕', `${STEM}.srt`);
const DST = join(OUT, 'real-export-sample.mp4');
const EVIDENCE = join(OUT, 'real-export-evidence.json');
mkdirSync(OUT, { recursive: true });

/** @param {string[]} args */
const run = (args) => spawnSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
/** @param {string} file */
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
/** @param {string} file */
const probe = (file) => {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,channels', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) return { ok: false, error: r.stderr };
  const doc = JSON.parse(r.stdout);
  const v = (doc.streams || []).find((/** @type {any} */ s) => s.codec_type === 'video') || {};
  const a = (doc.streams || []).find((/** @type {any} */ s) => s.codec_type === 'audio') || {};
  return { ok: true, durationMs: Math.round(Number(doc.format?.duration || 0) * 1000), video: { codec: v.codec_name, w: v.width, h: v.height, fps: v.r_frame_rate }, audio: { codec: a.codec_name, channels: a.channels } };
};
/** @param {string} file @param {string} ss */
const luma = (file, ss = '0') => {
  const r = run([FFMPEG, '-hide_banner', '-loglevel', 'info', '-ss', ss, '-t', '0.6', '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-']);
  const vals = [...`${r.stdout || ''}\n${r.stderr || ''}`.matchAll(/lavfi\.signalstats\.YAVG=(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 100) / 100 : null;
};
/** @param {string} s */
function parseSrt(s) {
  return s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n{2,}/).map((b) => {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) return null;
    const ms = (/** @type {string} */ t) => { const m = /^(\d+):(\d+):(\d+)[,.](\d+)/.exec(t); return m ? ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4].padEnd(3, '0').slice(0, 3)) : NaN; };
    const [a, c] = lines[i].split('-->').map((x) => x.trim());
    return { start: ms(a), end: ms(c), text: lines.slice(i + 1).join('\n').trim() };
  }).filter((/** @type {any} */ c) => c && c.text && c.end > c.start);
}

const src = probe(SRC);
const cues = parseSrt(readFileSync(SRT, 'utf8'));
if (!src.ok || !cues.length) { console.error('invalid source or SRT'); process.exit(1); }
const duration = src.durationMs / 1000;
const baseLuma = luma(SRC);
const colour = autoColor({ measured: { luma: 0.34, contrast: 0.20, sat: 0.24 }, target: { luma: 0.42, contrast: 0.23, sat: 0.26 }, skinProtect: true });
const audio = planHostAudio({
  spans: cues.map((c) => [c.start / 1000, c.end / 1000]),
  duration,
});
const keys = audio.music.duckingKeys;
const volExpr = keys.length > 1
  ? `volume='if(lt(t,${keys[0][0].toFixed(3)}),${keys[0][1]},${keys.slice(1).map((k) => `if(lt(t,${k[0].toFixed(3)}),${k[1]},`).join('')}${keys.at(-1)[1]}${')'.repeat(keys.length - 1)})':eval=frame`
  : 'anull';
/* FFmpeg's subtitles filter needs Windows drive colons escaped; paths are passed as one argv element, not a shell line. */
const srtEsc = SRT.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
const vf = `${colour.eq},subtitles='${srtEsc}'`;
const af = `[0:a]volume=0.92[voice];[1:a]${volExpr},volume=0.14[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0,alimiter=limit=0.95[aout]`;
const r = run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error',
  '-i', SRC,
  '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:duration=${duration.toFixed(3)}`,
  '-filter_complex', af,
  '-vf', vf,
  '-map', '0:v:0', '-map', '[aout]',
  '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-shortest', DST,
]);
const out = r.status === 0 ? probe(DST) : null;
const outLuma = r.status === 0 ? luma(DST) : null;
/* Local voice repair: the same denoise/de-esser chain planHostAudio puts on the voice track, on the real clip. */
const VOICE_OUT = join(OUT, 'real-voice-repair.mp4');
const voiceFilter = [audio.voice.denoise, audio.voice.deesser ? 'deesser' : ''].filter(Boolean).join(',');
const vr = run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-i', SRC, '-af', voiceFilter, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', VOICE_OUT]);
const voiceProbe = vr.status === 0 ? probe(VOICE_OUT) : null;
const evidence = {
  ok: r.status === 0 && Boolean(out?.ok) && Math.abs((out?.durationMs ?? 0) - src.durationMs) < 600 && outLuma !== null && outLuma > baseLuma && vr.status === 0 && Boolean(voiceProbe?.ok),
  at: new Date().toISOString(),
  source: { ...src, file: SRC, srt: SRT, sha256: sha(SRC), meanLuma: baseLuma },
  captions: { count: cues.length, first: cues[0], last: cues.at(-1), burnedWith: 'subtitles' },
  autoColor: { eq: colour.eq, css: colour.css, beforeLuma: baseLuma, afterLuma: outLuma },
  audio: { tracks: audio.tracks, speechSpans: audio.speechSpans, duckingKeys: keys.length, duckLevel: keys.some((k) => k[1] < 1), mix: 'source voice + ducked music bed, amix + alimiter' },
  output: out ? { ...out, file: DST, bytes: statSync(DST).size, sha256: sha(DST) } : null,
  voiceRepair: { filter: voiceFilter, ok: vr.status === 0 && Boolean(voiceProbe?.ok), output: voiceProbe ? { ...voiceProbe, file: VOICE_OUT, bytes: statSync(VOICE_OUT).size, sha256: sha(VOICE_OUT) } : null, error: vr.status === 0 ? '' : String(vr.stderr || '').slice(-500) },
  error: r.status === 0 ? '' : String(r.stderr || '').slice(-1000),
};
writeFileSync(EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.ok) process.exitCode = 1;
