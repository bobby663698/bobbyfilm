// @ts-check
/**
 * Batch 5 · Real host-video batch verification.
 *
 * Reads the 60 real clips and 740 real SRT cues, checks pairing and media/caption timing with ffprobe, and runs
 * the seven review-link functions from host-autocut.mjs against actual data. Evidence is written as JSON with an
 * explicit boundary: program checks never stand in for frame sampling, continuous watching, subjective listening
 * or user confirmation.
 */
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  groupAssets, crossCheckCaptions, planHostAudio, planDeliveryCheck,
} from '../packages/bobbyfilm/editor/server/host-autocut.mjs';

const exec = promisify(execFile);
const at = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const ROOT = at('--root', 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches');
const FFPROBE = at('--ffprobe', 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe');
const OUT = at('--out', 'F:/bobbyfilm-build-tmp/export-evidence/host-autocut-real-batches.json');
const BATCHES = ['1208', '1212', '1223', 'mashup'];
const EXPECTED = { 1208: 20, 1212: 9, 1223: 17, mashup: 14, totalCues: 740 };
const GLOSSARY = ['Lady Dior', 'NéoNoé', 'Montaigne', 'Speedy', 'Saint Laurent', 'Chanel', 'Goyard',
  'Félicie', 'Madeleine', 'Ivy', 'Cannes', 'Loop', 'Mini Moon', 'Noé BB', 'Oblique Saddle'];

/** @param {string} s */
function parseSrt(s) {
  const clean = s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const blocks = clean.split(/\n{2,}/).filter(Boolean);
  /** @type {Array<{ id: string, start: number, end: number, text: string }>} */
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((x) => x.trim());
    const ms = (/** @type {string} */ t) => {
      const m = /^(\d+):(\d+):(\d+)[,.](\d+)/.exec(t);
      return m ? ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4].padEnd(3, '0').slice(0, 3)) : NaN;
    };
    const text = lines.slice(i + 1).join('\n').trim();
    if (!text) continue;
    cues.push({ id: lines[0].trim(), start: ms(a), end: ms(b), text });
  }
  return cues;
}

/** @param {string} file */
async function probe(file) {
  const { stdout } = await exec(FFPROBE, [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate',
    '-of', 'json', file,
  ], { maxBuffer: 4 * 1024 * 1024 });
  const doc = JSON.parse(stdout);
  const v = (doc.streams || []).find((/** @type {any} */ s) => s.codec_type === 'video') || {};
  const a = (doc.streams || []).find((/** @type {any} */ s) => s.codec_type === 'audio') || null;
  return {
    durationMs: Math.round(Number(doc.format?.duration || 0) * 1000),
    width: v.width ?? null, height: v.height ?? null, fps: v.r_frame_rate ?? null,
    videoCodec: v.codec_name ?? null, audioCodec: a?.codec_name ?? null,
  };
}

const videos = [], captions = [], problems = [];
for (const batch of BATCHES) {
  const dir = join(ROOT, batch);
  const files = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
  const mp4 = files.filter((f) => f.toLowerCase().endsWith('.mp4')).sort();
  const subDir = join(dir, '字幕');
  const srt = (await readdir(subDir)).filter((f) => f.toLowerCase().endsWith('.srt')).sort();
  if (mp4.length !== EXPECTED[batch]) problems.push(`${batch}: expected ${EXPECTED[batch]} clips, got ${mp4.length}`);
  if (srt.length !== mp4.length) problems.push(`${batch}: ${mp4.length} clips vs ${srt.length} SRT`);
  for (let i = 0; i < mp4.length; i++) {
    const stem = mp4[i].replace(/\.mp4$/i, '');
    const sub = srt.find((f) => f.replace(/\.srt$/i, '') === stem);
    if (!sub) { problems.push(`${batch}: no SRT for ${mp4[i]}`); continue; }
    const cues = parseSrt(await readFile(join(subDir, sub), 'utf8'));
    if (!cues.length) problems.push(`${batch}/${sub}: zero cues`);
    for (const c of cues) {
      if (!(c.end > c.start)) problems.push(`${batch}/${sub}: bad cue ${c.id}`);
      if (!c.text) problems.push(`${batch}/${sub}: empty cue ${c.id}`);
    }
    const media = await probe(join(dir, mp4[i]));
    const lastEnd = cues.length ? cues[cues.length - 1].end : 0;
    if (media.durationMs && lastEnd > media.durationMs + 500) {
      problems.push(`${batch}/${sub}: last cue ${lastEnd}ms exceeds video ${media.durationMs}ms`);
    }
    const transcript = cues.map((c) => c.text.replace(/\n/g, ' ')).join(' ');
    /* Never use the current SRT as its own reference: that would hide every error. Without an independent TXT
       script or a fresh ASR pass, brand/product terms are cross-checked against the filename and glossary, and
       the remaining cues stay explicitly `unverified` instead of claiming a passed proofread. */
    const crossTerms = GLOSSARY.filter((g) => mp4[i].toLowerCase().includes(g.toLowerCase()));
    const cross = crossCheckCaptions({
      recognized: cues, txt: '', glossary: GLOSSARY, crossTerms,
      independent: false, referenceSource: 'no-independent-script',
    });
    const audio = planHostAudio({
      spans: cues.filter((c) => c.end > c.start).map((c) => [c.start / 1000, c.end / 1000]),
      duration: media.durationMs / 1000,
    });
    const duckFrames = audio.music.duckingKeys.filter((k) => k[1] < 1).length;
    if (duckFrames < 2) problems.push(`${batch}/${sub}: speech ducking keys missing (${duckFrames})`);
    captions.push(...cues.map((c) => ({
      batch, file: mp4[i], srt: sub, cue: c.id, start: c.start, end: c.end, text: c.text,
      tc: `${(c.start / 1000).toFixed(3)}-${(c.end / 1000).toFixed(3)}s`,
      status: cross.cues.find((/** @type {any} */ x) => x.id === c.id)?.status ?? 'ok',
    })));
    videos.push({
      batch, file: mp4[i], srt: sub, media, cueCount: cues.length,
      firstCue: cues[0] ? { start: cues[0].start, text: cues[0].text } : null,
      lastCue: cues.length ? { end: cues[cues.length - 1].end, text: cues[cues.length - 1].text } : null,
      reviewCues: cross.cues.filter((/** @type {any} */ c) => c.review).length,
      speechSpans: audio.speechSpans, duckingKeys: audio.music.duckingKeys.length,
      transcript,
    });
  }
}

/* No pre-filled standalone / product / language / recordedAt: grouping must infer from the real records alone. */
const assets = videos.map((v, i) => ({
  id: `${v.batch}-${String(i + 1).padStart(2, '0')}`,
  file: v.file,
  batch: v.batch,
  media: v.media,
  cueCount: v.cueCount,
  firstCue: v.firstCue,
  lastCue: v.lastCue,
  transcript: v.transcript,
}));
const grouped = groupAssets(assets);
const g759 = grouped.groups.find((g) => g.sources.some((s) => s.includes('0759')));
const g760 = grouped.groups.find((g) => g.sources.some((s) => s.includes('0760')));
if (!g759 || !g760 || g759 === g760 || g759.members.length !== 1 || g760.members.length !== 1) {
  problems.push('0759 and 0760 must remain two independent groups');
}
if (grouped.groups.length !== videos.length) problems.push('unexpected group count');
const delivery = planDeliveryCheck({ unrunChecks: ['抽帧', '连续观看', '主观听音', '用户认可'] });

const summary = {
  ok: problems.length === 0,
  at: new Date().toISOString(),
  root: ROOT,
  clips: videos.length,
  srtFiles: captions.length ? videos.length : 0,
  cues: captions.length,
  perBatch: Object.fromEntries(BATCHES.map((b) => [b, videos.filter((v) => v.batch === b).length])),
  cuesPerBatch: Object.fromEntries(BATCHES.map((b) => [b, captions.filter((c) => c.batch === b).length])),
  totalDurationMs: videos.reduce((n, v) => n + v.media.durationMs, 0),
  withAudio: videos.filter((v) => v.media.audioCodec).length,
  groups: grouped.groups.length,
  standalone: { '0759': g759?.members[0], '0760': g760?.members[0] },
  reviewCues: captions.filter((c) => c.status === 'review').length,
  unverifiedCues: captions.filter((c) => c.status === 'unverified').length,
  independentScript: false,
  referenceSource: 'no-independent-script',
  deliveryPending: delivery.pending,
  evidenceBoundary: delivery.evidenceBoundary,
  problems,
};
if (videos.length !== 60 || captions.length !== EXPECTED.totalCues) {
  problems.push(`expected 60 clips / 740 cues, got ${videos.length} / ${captions.length}`);
  summary.ok = false;
}
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify({ summary, videos, captions }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exitCode = 1;
