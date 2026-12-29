// @ts-check
/** P0-04 evidence: objective action/quality audit with protection classes and track isolation. */
import { writeFile, mkdir } from 'node:fs/promises';
import { auditHostMedia, classifyHostAction, unchangedOtherTracks } from '../packages/bobbyfilm/editor/server/host-action-audit.mjs';

const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-01';
await mkdir(OUT, { recursive: true });
const problems = [];
const check = (ok, label, detail = '') => { if (!ok) problems.push(`${label}: ${detail}`); console.log(ok ? 'PASS' : 'FAIL', label, detail); };

const CASES = [
  { id: '0632-filler', file: 'E:/AI剪辑/work/batch1208_color03_20261208/builds/0632/color.mp4',
    context: { fillerRemoval: true }, note: '独立复核：临时取填充物，需区分随包配件与商品展示', withPicture: false },
  { id: '0055-pouch', file: 'F:/主播视频/1223/2026_12_22_19_29_12_IMG_0055.MOV',
    context: { accessory: true }, note: '独立复核：随包小袋属结构说明，保留', withPicture: false },
  { id: '0065-tryon', file: 'F:/主播视频/1223/2026_12_22_19_43_55_IMG_0065.MOV',
    context: { tryOn: true, closingInvite: true }, note: '独立复核：侧身试背及片尾邀请均保留', withPicture: false },
  { id: '1130-13-tidy', file: 'F:/主播视频/1130_剪辑交付/13_LV_米灰压纹Neverfull.mp4',
    context: { tidyGap: true }, startSec: 30.3, endSec: 31.5,
    note: '内里展示后约 30.9 s 放回浅色物整理提手，可试压短至下一句 Retail 前；本次声学测量未给出该段连续静音，保持待听核而非自动压缩', withPicture: false },
  { id: '1201-14-swap', file: 'F:/主播视频/1201_剪辑交付_精修版/14_Dior and Chanel Picks.mp4',
    context: { normalSwap: true }, startSec: 12.3, endSec: 17.1,
    note: '独立复核：正常换款，掉落检测误报；保留两款，仅可单独衰减放包碰响', withPicture: false },
  { id: '1201-15-impact', file: 'F:/主播视频/1201_剪辑交付_精修版/15_Christmas Auction Preview.mp4',
    context: {}, startSec: 23.9, endSec: 24.6,
    note: '23.9 s 附近碰响及下一款字幕提前出现，单项音频/字幕修改不得改其他轨', withPicture: false },
  { id: '1130-07-loudness', file: 'F:/主播视频/1130_剪辑交付/07_LV_Side_Trunk.mp4',
    context: {}, note: '全片约 −23.9 LUFS，先调人声轻句再测峰值与衔接', withPicture: false },
  { id: '1130-08-loudness', file: 'F:/主播视频/1130_剪辑交付/08_LV_Mini_Soft_Trunk.mp4',
    context: {}, note: '全片约 −23.3 LUFS，配乐未明显压住款名', withPicture: false },
];

const results = [];
for (const c of CASES) {
  const a = auditHostMedia(c.file, { withPicture: c.withPicture !== false, withMotion: true });
  check(a.ok, `${c.id} real measurements`, JSON.stringify({ audio: a.audioIssues.length, motion: a.motionCues.length }));
  const classification = classifyHostAction({ kind: c.id, startSec: c.startSec ?? 0, endSec: c.endSec ?? 0, context: c.context },
    { speechSpans: a.delivery?.audio?.speechSpans, quiet: a.quietSpans });
  check(classification.allowAutoCut === false && classification.singleTrackEditOnly === true,
    `${c.id} review-only and single-track`, classification.decision);
  results.push({ ...c, classification, measured: {
    duration: a.delivery?.audio?.duration ?? null, rmsDb: a.tracks?.voice?.rmsDb ?? null,
    noiseFloorDb: a.tracks?.voice?.noiseFloorDb ?? null, audioIssues: a.audioIssues,
    motionCues: a.motionCues.map((m) => ({ start: m.start, end: m.end, kind: m.kind })),
    look: a.look, tracks: a.tracks, unrunChecks: a.unrunChecks,
  } });
}

const expected = {
  '0632-filler': 'review', '0055-pouch': 'keep', '0065-tryon': 'keep',
  '1130-13-tidy': 'review', '1201-14-swap': 'false-positive',
};
for (const [id, want] of Object.entries(expected)) {
  const got = results.find((r) => r.id === id)?.classification.decision;
  check(got === want, `${id} classified as ${want}`, String(got));
}
const isolation = unchangedOtherTracks({ voice: 'v1', music: 'm1', sfx: 's1', captions: 'c1', picture: 'p1' },
  { voice: 'v1', music: 'm1', sfx: 's2', captions: 'c1', picture: 'p1' }, 'sfx');
check(isolation.ok && isolation.modified.length === 0, 'single-track edit leaves other tracks untouched', JSON.stringify(isolation));
const evidence = {
  at: new Date().toISOString(), cases: results, trackIsolation: isolation,
  unavailable: [{ id: '0541-accidental-drop', reason: '本机仅存抽帧 inventory，无对应原拍视频文件；未做声画测量' }],
  protectionChecklist: ['商品结构', '数量限定', '完整观点', '肤色/包色/曝光/美颜对照', '尖锐声/底噪/碰响/配乐/人声/结尾'],
  problems, ok: problems.length === 0,
};
await writeFile(`${OUT}/p0-04-action-quality.json`, JSON.stringify(evidence, null, 2) + '\n');
console.log('EVIDENCE', `${OUT}/p0-04-action-quality.json`, 'OK=', evidence.ok);
if (problems.length) process.exitCode = 1;
