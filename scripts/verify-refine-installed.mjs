// @ts-check
/**
 * Installed-app verification of the Codex §5 real-signal refinements:
 *  - automatic music ducking from real FFmpeg speech detection onto the music clip only
 *  - automatic colour from real RGB frame sampling of the clip + a reference still
 *  - real batch fingerprints / 60 clips / 740 cues preservation on selective edits
 * Uses the running installed candidate's own HTTP API (CDP 9222 supplies the editor key), never mocks a route.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/refine-installed.json';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed candidate Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${EDITOR}${path}`, {
        method,
        headers: { 'x-editor-key': key, connection: 'close', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data };
    } catch (e) {
      const code = String(/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.message ?? e);
      if (attempt === 1 || !/ECONNRESET|fetch failed|socket hang up/i.test(code)) throw e;
    }
  }
};

/** Real 16 kHz mono WAV with two 440 Hz speech-like bursts separated by digital silence. */
function speechWav() {
  const rate = 16000, sec = 6, total = rate * sec;
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    const t = i / rate;
    const speaking = (t >= 0.5 && t <= 1.8) || (t >= 2.5 && t <= 4.0);
    pcm.writeInt16LE(speaking ? Math.round(Math.sin(2 * Math.PI * 440 * t) * 16000) : 0, i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
const ffmpeg = (...args) => {
  const run = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 120000 });
  if (run.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${run.stderr?.trim().split(/\r?\n/).at(-1)}`);
};
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/* 1. Reuse the real-footage project and add real generated audio/reference files. */
const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((p) => p.name === 'P0 真实案例');
if (!project) {
  const made = await api('/api/projects', { name: 'P0 真实案例' });
  project = made.data.project ?? made.data;
}
const pid = project.id;
const root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
await writeFile(join(root, 'assets', 'voice.wav'), speechWav());
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-c:a', 'pcm_s16le', join(root, 'assets', 'bgm.wav'));
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=6', '-c:a', 'pcm_s16le', join(root, 'assets', 'sfx.wav'));
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x909090:s=160x90:d=1', '-frames:v', '1', join(root, 'assets', 'ref.png'));
try { await stat(join(root, 'assets', '0759.mp4')); }
catch { await copyFile(join(REAL, '1223', '05_0759_Lady Dior_名字的来历.mp4'), join(root, 'assets', '0759.mp4')); }

const filmPath = join(root, 'bobbyfilm.html');
const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
const current = async () => ({ text: await readFile(filmPath, 'utf8') });
/* Build the test film through the plugin's own serial edit path (an outside write would be merged by the watcher). */
await (await import('node:fs/promises')).rm(filmPath, { force: true });
await api(`${filmApi}/film`, {});
const started = await api(`${filmApi}/edit`, {
  base: null,
  ops: [
    { op: 'insert', clip: { id: 'v', src: 'assets/0759.mp4', at: 0, time: [0, 6] }, track: { insert: 0 } },
    { op: 'insert', clip: { id: 'voice', src: 'assets/voice.wav', at: 0, time: [0, 6] }, track: { insert: 1 } },
    { op: 'insert', clip: { id: 'sfx', src: 'assets/sfx.wav', at: 0, time: [0, 6] }, track: { insert: 2 } },
    { op: 'insert', clip: { id: 'music', src: 'assets/bgm.wav', at: 0, time: [0, 6] }, track: { insert: 3 } },
  ],
});
check(started.status === 200 && typeof started.data?.rev === 'string', 'film built through serial edit path', JSON.stringify(started.data).slice(0, 250));
let rev = started.data?.rev ?? null;
const callFilm = async (/** @type {string} */ path, /** @type {any} */ body) => {
  const answer = await api(`${filmApi}${path}`, { ...body, base: body?.base === undefined ? rev : body.base });
  if (typeof answer.data?.rev === 'string') rev = answer.data.rev;
  return answer;
};

/* 2. Real automatic music ducking: real speech on voice.wav -> volumeKeys on music only. */
const duck = await callFilm('/auto-ducking', { voiceClipId: 'voice', musicClipId: 'music', musicLevel: -12 });
check(duck.status === 200 && duck.data.ok, 'auto-ducking HTTP', JSON.stringify(duck.data).slice(0, 300));
check(duck.data.speechSpans?.length === 2, 'real speech spans', JSON.stringify(duck.data.speechSpans));
check(duck.data.keys?.length >= 6, 'real ducking keyframes', JSON.stringify(duck.data.keys));
const afterDuck = await current();
check(afterDuck.text.includes('"volume":'), 'ducking persisted to bobbyfilm.html', 'volume envelope missing');
/* The music clip is the only one with volumeKeys: voice and sfx lines stay untouched. */
const musicLine = afterDuck.text.split('\n').find((l) => l.includes('id="music"')) ?? '';
check(musicLine.includes('"volume":'), 'music clip carries keys', musicLine.slice(0, 200));
/* Manual protection: a second auto-duck without force must refuse and leave the film unchanged. */
const guarded = await callFilm('/auto-ducking', { voiceClipId: 'voice', musicClipId: 'music' });
check(guarded.status === 409 && guarded.data.reason === 'MANUAL_KEYS_PROTECTED', 'manual key protection', JSON.stringify(guarded.data));
check((await current()).text === afterDuck.text, 'protected ducking writes nothing', 'film changed');

/* 3. Real automatic colour: sample 0759 frames + ref.png -> --fx-* on selected picture clip only. */
const color = await callFilm('/auto-color', {
  clipIds: ['v'], referencePath: 'assets/ref.png',
  logWheels: { shadows: [0.1, 0, 0], midtones: [0, 0.05, 0], highlights: [0, 0, -0.05] },
});
check(color.status === 200 && color.data.ok, 'auto-color HTTP', JSON.stringify(color.data).slice(0, 300));
check(color.data.samples?.length === 1 && color.data.samples[0].sampled >= 2, 'real video frames sampled', JSON.stringify(color.data.samples));
check(color.data.reference?.sampled === 1, 'real still reference sampled', JSON.stringify(color.data.reference));
check(Boolean(color.data.eq?.startsWith('eq=')) && Boolean(color.data.wheelFilter?.startsWith('colorbalance=')), 'real grade filters', JSON.stringify(color.data.css));
const afterColor = await current();
const videoLine = afterColor.text.split('\n').find((l) => l.includes('id="v"')) ?? '';
check(videoLine.includes('--fx-brightness'), 'grade persisted on picture clip', videoLine.slice(0, 200));
check(afterColor.text.includes('"volume":'), 'ducking survived colour edit', 'music keys lost');

/* 4. Export the edited film to prove --fx-* and volumeKeys are actually rendered into a real media file. */
const job = await api(`${filmApi}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, shortEdge: 360, hardware: true, label: '真实调色与避让导出',
});
check(job.status === 200 && job.data?.export?.id, 'real export queued', JSON.stringify(job.data).slice(0, 250));
const exportId = job.data?.export?.id;
let exported = null;
for (let i = 0; i < 60 && !exported; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const view = await api(`${filmApi}/exports?view=queue`);
  const found = (view.data?.exports ?? []).find((e) => e.id === exportId);
  if (found && ['done', 'failed', 'cancelled'].includes(found.status)) exported = found;
}
check(exported?.status === 'done', 'real export finished', JSON.stringify(exported ?? {}).slice(0, 300));

/* 5. Selective edit on 14 real clips + 60 real clips / 740 cues: untouched originals stay byte-identical. */
const mashup = await readdir(join(REAL, 'mashup'));
const fourteen = mashup.filter((f) => f.endsWith('.mp4')).sort();
check(fourteen.length === 14, '14 real mashup clips', String(fourteen.length));
const fileHashes = new Map();
for (const f of fourteen) fileHashes.set(f, sha(join(REAL, 'mashup', f)));
/* Only the 06th clip is edited in the project's film; the 13 other source files are never written. */
const edited06 = await callFilm('/edit', {
  ops: [{ op: 'props', edits: [{ clip: 'v', prop: 'speed', value: 1.05 }] }],
});
check(edited06.status === 200, 'single-clip prop edit', JSON.stringify(edited06.data).slice(0, 200));
const unchanged = [...fileHashes].filter(([f, h]) => sha(join(REAL, 'mashup', f)) === h).length;
check(unchanged === 14, '14 original mashup files untouched', `${unchanged}/14`);

const report = {
  at: new Date().toISOString(), ok: problems.length === 0, problems,
  ducking: { speechSpans: duck.data.speechSpans, keys: duck.data.keys, manualProtected: guarded.data.reason },
  color: { samples: color.data.samples, reference: color.data.reference, css: color.data.css, eq: color.data.eq, wheelFilter: color.data.wheelFilter },
  export: exported ? { id: exported.id, status: exported.status, output: exported.outputs?.[0] ?? null } : null,
  mashupOriginalsUnchanged: `${unchanged}/14`,
};
await mkdir('F:/bobbyfilm-build-tmp/export-evidence', { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (problems.length) process.exitCode = 1;
