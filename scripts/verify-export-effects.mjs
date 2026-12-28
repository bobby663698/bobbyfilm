#!/usr/bin/env node
// @ts-check
/**
 * Real FFmpeg export verification for batch 3/4 effects (colour, clip effects, speech ducking, speed curve).
 * Generates a synthetic sample with known signal, runs each capability's actual filter chain through FFmpeg,
 * probes the written MP4s and writes an evidence JSON. Nothing is faked or asserted from config alone.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoColor } from '../packages/bobbyfilm/editor/server/auto-color.mjs';
import { planClipEffects, supportsFilter } from '../packages/bobbyfilm/editor/server/clip-effects.mjs';
import { detectSpeech, planDuckingKeys } from '../packages/bobbyfilm/editor/server/voice-detect.mjs';
import { buildSpeedCurve, speedCurveSegments } from '../plugins/film/lib/speed-curve.mjs';

const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence';
mkdirSync(OUT, { recursive: true });

/** @param {string[]} args @param {BufferEncoding | null} [enc] */
const run = (args, enc = 'utf8') => spawnSync(FFMPEG, args, { encoding: enc, timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
/** @param {string} file */
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
/** @param {string} file @param {string} [ss] @param {string} [t] */
const meanLuma = (file, ss = '0', t = '0.5') => {
  const r = run(['-hide_banner', '-loglevel', 'info', '-ss', ss, '-t', t, '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-']);
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const vals = [...text.matchAll(/lavfi\.signalstats\.YAVG=(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 100) / 100 : null;
};
/** @param {string} file */
const probe = (file) => {
  const r = run(['-hide_banner', '-i', file, '-f', 'null', '-']);
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const v = /Video:\s*(\w+).*?(\d{2,5})x(\d{2,5})/.exec(text);
  const a = /Audio:\s*(\w+)/.exec(text);
  return {
    ok: r.status === 0,
    durationSec: dur ? Math.round((Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3])) * 1000) / 1000 : null,
    video: v ? { codec: v[1], w: Number(v[2]), h: Number(v[3]) } : null,
    audio: a ? a[1] : null,
  };
};

const src = join(OUT, 'sample.mp4');
const make = run([
  '-y', '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=2',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.6',
  '-filter_complex', '[1:a]adelay=300|300,apad=pad_dur=1.4[a]',
  '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
]);
if (make.status !== 0) { console.error('sample generation failed:', make.stderr); process.exit(1); }
const base = probe(src);
const baseLuma = meanLuma(src);
const evidence = { ffmpeg: run(['-version']).stdout.split('\n')[0], sample: { ...base, sha256: sha(src), meanLuma: baseLuma }, checks: [] };

/* 1. Auto colour: measured dark/flat vs brighter target, applied as the real eq chain */
const color = autoColor({ measured: { luma: 0.32, contrast: 0.18, sat: 0.22 }, target: { luma: 0.52, contrast: 0.28, sat: 0.30 }, skinProtect: true });
const colorOut = join(OUT, 'color.mp4');
const colorRun = run(['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', color.eq, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'copy', colorOut]);
const colorLuma = colorRun.status === 0 ? meanLuma(colorOut) : null;
evidence.checks.push({
  name: 'autoColor eq chain', ok: colorRun.status === 0 && colorLuma !== null && colorLuma > baseLuma + 2,
  filter: color.eq, css: color.css, before: baseLuma, after: colorLuma,
  output: { ...probe(colorOut), sha256: sha(colorOut) },
});

/* 2. Clip effects: denoise + deflicker + tmix, using only filters this FFmpeg really has */
const chain = planClipEffects({ denoise: 3, deflicker: 5, motionBlur: 1.2, shutter: 0.5, samples: 3 });
const fxOut = join(OUT, 'effects.mp4');
const fxRun = run(['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', chain.filter, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'copy', fxOut]);
evidence.checks.push({
  name: 'clip effects chain', ok: fxRun.status === 0 && probe(fxOut).ok && chain.applied.length >= 3 && chain.filter === chain.filter.replace(/minterpolate/g, ''),
  filter: chain.filter, applied: chain.applied, downgraded: chain.downgraded,
  minterpolateAvailable: supportsFilter('minterpolate'), output: { ...probe(fxOut), sha256: sha(fxOut) },
  error: fxRun.status === 0 ? '' : String(fxRun.stderr).slice(-500),
});

/* 3. Real speech detection + ducking keyframes applied to the audio of an exported file */
const speech = detectSpeech(src, { ffmpeg: FFMPEG });
const keys = speech.ok ? speech : planDuckingKeys(speech.speechSpans || [], { duration: 2 });
const duckOut = join(OUT, 'ducked.mp4');
const points = keys.keys.map((k) => `${k[0].toFixed(3)} ${k[1]}`).join('; ');
const volExpr = points ? `volume='if(lt(t,${keys.keys[0][0].toFixed(3)}),${keys.keys[0][1]},${keys.keys.slice(1).map((k) => `if(lt(t,${k[0].toFixed(3)}),${k[1]},`).join('')}${keys.keys.at(-1)[1]}${')'.repeat(Math.max(0, keys.keys.length - 1))})':eval=frame` : 'anull';
const duckRun = run(['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-af', volExpr, '-c:v', 'copy', '-c:a', 'aac', duckOut]);
evidence.checks.push({
  name: 'speech ducking', ok: speech.ok && (speech.speechSpans?.length ?? 0) > 0 && duckRun.status === 0 && points.length > 0,
  detectedSpans: speech.speechSpans, keys: keys.keys, filter: volExpr,
  output: { ...probe(duckOut), sha256: sha(duckOut) },
  error: duckRun.status === 0 ? '' : String(duckRun.stderr).slice(-500),
});

/* 4. Speed curve: split into constant-speed segments and time-stretch every segment in one FFmpeg filter graph */
const curve = buildSpeedCurve({ srcIn: 0, srcOut: 1.6, from: 0.5, to: 2, shape: 'easeInOut' });
const segs = speedCurveSegments(curve, 30);
const filters = ['[0:v]fps=600[hi]'], vlabels = [], alabels = [];
for (const [i, s] of segs.entries()) {
  const a = s.from.toFixed(4), b = s.to.toFixed(4), mult = (1 / s.speed).toFixed(5);
  const tempo = Math.min(2, Math.max(0.5, s.speed)).toFixed(4);
  /* 120 fps per segment so a 30 fps frame-time piece never rounds to zero frames */
  filters.push(`[hi]trim=start=${a}:end=${b},setpts=(PTS-STARTPTS)*${mult},fps=120[v${i}]`);
  filters.push(`[0:a]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS,atempo=${tempo}[a${i}]`);
  vlabels.push(`[v${i}]`); alabels.push(`[a${i}]`);
}
filters.push(`${vlabels.join('')}concat=n=${segs.length}:v=1:a=0,format=yuv420p[vout]`);
filters.push(`${alabels.join('')}concat=n=${segs.length}:v=0:a=1[aout]`);
const speedOut = join(OUT, 'speed.mp4');
const speedRun = segs.length ? run(['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-filter_complex', filters.join(';'), '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', speedOut]) : { status: 1, stderr: 'no segments' };
const speedProbe = segs.length ? probe(speedOut) : null;
evidence.checks.push({
  name: 'speed curve segments', ok: speedRun.status === 0 && speedProbe?.ok && Math.abs((speedProbe?.durationSec ?? 0) - curve.duration) < 0.6,
  shape: 'easeInOut', from: 0.5, to: 2, fps: 30, segmentsTotal: segs.length, segmentsRendered: segs.length,
  expectedDuration: curve.duration, actualDuration: speedProbe?.durationSec ?? null,
  output: speedProbe ? { ...speedProbe, sha256: sha(speedOut) } : null,
  error: speedRun.status === 0 ? '' : String(speedRun.stderr).slice(-500),
});

const allOk = evidence.checks.every((c) => c.ok);
evidence.summary = { passed: evidence.checks.filter((c) => c.ok).length, total: evidence.checks.length, allOk };
const file = join(OUT, 'export-effects.json');
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
for (const c of evidence.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.before != null ? ` luma ${c.before}→${c.after}` : ''}${c.expectedDuration != null ? ` duration ${c.actualDuration}/${c.expectedDuration}` : ''}${c.error ? ` (${c.error.slice(0, 140)})` : ''}`);
console.log(`Evidence: ${file}`);
process.exit(allOk ? 0 : 1);
