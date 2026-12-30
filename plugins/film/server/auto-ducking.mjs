// @ts-check
/**
 * Real automatic music ducking (Codex §5 自动音乐避让):
 * run FFmpeg `silencedetect` on the real voice media, map the detected speech spans onto the music clip's
 * own timeline (respecting `at`, `time` and `speed`), then write editable `volumeKeys` to the music clip only.
 * Manually authored volume curves, locked tracks and independent voice/SFX tracks are protected; a refusal
 * never writes the film and each successful write returns an exact undo snapshot.
 */
import { clipKind, clipVolumeKeys } from '../lib/film-doc.mjs';
import { detectSpeech } from './voice-detect.mjs';
import { readable } from 'bobbyfilm/kernel/server/files';

const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const MUSIC_HINT = /(?:music|bgm|背景音乐|配乐|伴奏)/i;
const VOICE_HINT = /(?:voice|speech|vocal|人声|口播|主播|旁白)/i;

/** Every clip of the film, with the track's lock flag and its existing volume keys. */
export function clipsIn(/** @type {any} */ value) {
  /** @type {Array<{ id: string, src: string, name: string, at: number, time: number[], speed: number, track: number, locked: boolean, volumeKeys: unknown, sound: boolean }>} */
  const out = [];
  value.tracks.forEach((/** @type {any} */ track, /** @type {any} */ t) => {
    for (const c of track.clips) {
      const src = String(c.src ?? '');
      out.push({
        id: String(c.id ?? ''), src,
        name: src.split(/[\\/]/).filter(Boolean).pop() || src,
        at: num(c.at) || 0,
        time: Array.isArray(c.time) ? c.time.map(Number) : [],
        speed: num(c.speed) || 1,
        track: t, locked: Boolean(track.locked),
        volumeKeys: clipVolumeKeys(c),
        sound: clipKind(src) === 'sound' || clipKind(src) === 'video' || c.sound === true,
      });
    }
  });
  return out;
}

const hasManualKeys = (/** @type {any} */ clip) => Array.isArray(clip?.volumeKeys) && clip.volumeKeys.length > 0;

/**
 * Choose the voice and music clips from an explicit id or from the real film's contents.
 * @param {any} value @param {{ voiceClipId?: string, musicClipId?: string }} [input]
 */
export function chooseDuckingTargets(value, input = {}) {
  const clips = clipsIn(value);
  const byId = (/** @type {unknown} */ id) => typeof id === 'string' && id ? clips.find((c) => c.id === id) ?? null : null;
  const voice = byId(input?.voiceClipId) ?? clips.find((c) => c.sound && VOICE_HINT.test(c.name)) ?? null;
  const music = byId(input?.musicClipId)
    ?? clips.find((c) => c.sound && MUSIC_HINT.test(c.name) && c.id !== voice?.id)
    ?? clips.find((c) => c.sound && clipKind(c.src) === 'sound' && c.id !== voice?.id)
    ?? null;
  return { clips, voice, music };
}

/** Film time (seconds) at which a clip's file second `s` plays. */
const filmSec = (/** @type {any} */ c, /** @type {number} */ s) => c.at + (s - (c.time[0] ?? 0)) / (c.speed || 1);
/** A clip's file second that plays at film time `t` (seconds). */
const fileSec = (/** @type {any} */ c, /** @type {number} */ t) => (c.time[0] ?? 0) + (t - c.at) * (c.speed || 1);

/**
 * Map speech spans detected on the voice clip's file onto the music clip's own file seconds (the coordinate
 * `volumeKeys` uses), clipping to the music clip's played span.
 * @param {any} voice @param {any} music @param {{ from: number, to: number }[]} spans
 */
export function mapSpeechToMusic(voice, music, spans) {
  const vStart = voice.time[0] ?? 0;
  const vEnd = Number.isFinite(voice.time[1]) ? voice.time[1] : Infinity;
  const mStart = music.time[0] ?? 0;
  const mEnd = Number.isFinite(music.time[1]) ? music.time[1] : Infinity;
  /** @type {{ from: number, to: number }[]} */
  const out = [];
  for (const s of spans) {
    const from = Math.max(vStart, Math.min(s.from, vEnd));
    const to = Math.min(vEnd, Math.max(s.to, vStart));
    if (!(to > from)) continue;
    let a = fileSec(music, filmSec(voice, from));
    let b = fileSec(music, filmSec(voice, to));
    a = r3(Math.max(mStart, Math.min(a, mEnd)));
    b = r3(Math.min(mEnd, Math.max(b, mStart)));
    if (b > a) out.push({ from: a, to: b });
  }
  return out;
}

/**
 * Pure plan: turn real detected speech spans into one `props` op on the music clip.
 * @param {any} value @param {{ speechSpans?: any[], duration?: number, ok?: boolean, reason?: string }} detected
 * @param {{ voiceClipId?: string, musicClipId?: string, musicLevel?: number, ramp?: number, force?: boolean, enabled?: boolean, restoreKeys?: unknown }} [input]
 * @returns {{ ok: false, reason: string, message?: string, musicClipId?: string, voiceClipId?: string, currentKeys?: any } | { ok: true, ops: any[], [key: string]: any }}
 */
export function planAutoDucking(value, detected, input = {}) {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' };
  const { voice, music } = chooseDuckingTargets(value, input);
  if (!voice) return { ok: false, reason: 'NO_VOICE', message: '没有可检测人声的片段；请先把口播视频或人声放进工程。' };
  if (!music) return { ok: false, reason: 'NO_MUSIC', message: '没有独立的配乐片段；先把背景音乐放到单独轨道，再自动避让。' };
  if (voice.id === music.id) return { ok: false, reason: 'SAME_CLIP', message: '人声和配乐不能是同一个片段。' };
  if (voice.locked || music.locked) return { ok: false, reason: 'TRACK_LOCKED', message: '配乐或人声所在轨道已锁定，先解锁再改。' };

  if (input?.enabled === false) {
    const keys = input.restoreKeys === undefined ? null : input.restoreKeys;
    return {
      ok: true, restored: true, musicClipId: music.id, voiceClipId: voice.id,
      speechSpans: [], keys: Array.isArray(keys) ? keys : [],
      ops: [{ op: 'props', edits: [{ clip: music.id, prop: 'volumeKeys', value: keys }] }],
      note: '已关闭自动避让，音乐恢复原音量线；人声与音效轨未改动。',
    };
  }
  if (hasManualKeys(music) && input?.force !== true) {
    return {
      ok: false, reason: 'MANUAL_KEYS_PROTECTED', musicClipId: music.id, voiceClipId: voice.id,
      currentKeys: music.volumeKeys,
      message: '这条配乐已有手工音量关键帧，自动避让不会覆盖；如需覆盖请明确勾选强制。',
    };
  }
  if (!detected || detected.ok === false || !Array.isArray(detected.speechSpans)) {
    return {
      ok: false, reason: 'SPEECH_DETECT_FAILED', voiceClipId: voice.id, musicClipId: music.id,
      message: detected?.reason ? `真实人声检测失败：${detected.reason}` : '真实人声检测失败。',
    };
  }
  const spans = detected.speechSpans
    .map((/** @type {any} */ s) => ({ from: num(s?.from), to: num(s?.to) }))
    .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && s.to > s.from);
  const musicSpans = mapSpeechToMusic(voice, music, spans);
  const db = num(input?.musicLevel) ? Math.min(0, Math.max(-60, num(input.musicLevel))) : -12;
  const ramp = num(input?.ramp) > 0 ? Math.min(1, num(input.ramp)) : 0.15;
  const duck = r3(10 ** (db / 20));
  /** @type {Array<[number, number, string?]>} */
  const keys = [];
  for (const s of musicSpans) {
    const before = r3(Math.max(0, s.from - ramp));
    if (!keys.length || before > keys[keys.length - 1][0]) keys.push([before, 1, 'ease-in-out']);
    keys.push([r3(s.from), duck]);
    keys.push([r3(s.to), duck, 'ease-in-out']);
    keys.push([r3(s.to + ramp), 1]);
  }
  const mEnd = Number.isFinite(music.time[1]) ? r3(music.time[1]) : null;
  if (mEnd !== null && (!keys.length || keys[keys.length - 1][0] < mEnd)) keys.push([mEnd, 1]);
  if (!keys.length) {
    return {
      ok: true, ducked: false, musicClipId: music.id, voiceClipId: voice.id,
      speechSpans: [], keys: [], ops: [],
      note: '真实人声检测没有找到说话区间，音乐保持原音量，工程未改动。',
    };
  }
  return {
    ok: true, ducked: true, musicClipId: music.id, voiceClipId: voice.id,
    speechSpans: spans, musicSpans, duck, musicLevelDb: db, ramp, keys,
    ops: [{ op: 'props', edits: [{ clip: music.id, prop: 'volumeKeys', value: keys }] }],
    note: '只在真实说话区间压低配乐并带起落缓冲，停顿自然恢复；人声与音效轨未改动。',
  };
}

/**
 * HTTP route registered on the film plugin:
 * `POST /projects/:project/auto-ducking` → detect real speech on the voice clip and write `volumeKeys` to the music clip.
 * @param {any} req @param {any} res @param {string} at @param {any} body
 * @param {{ readFilm: (root: string) => Promise<any>, editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any>, revOf: (text: string) => string, detect?: typeof detectSpeech }} io
 */
export async function autoDuckingRoute(req, res, at, body, io) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
    return true;
  };
  const now = await io.readFilm(at);
  if (body?.base != null && body.base !== now.rev) return json(409, { ok: false, reason: 'CONFLICT', rev: now.rev, message: '工程已变，请重新点一次自动避让。' });
  if (!now.value) return json(400, { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' });

  const { voice, music } = chooseDuckingTargets(now.value, body);
  if (!voice) return json(400, { ok: false, reason: 'NO_VOICE', message: '没有可检测人声的片段。' });
  if (!music) return json(400, { ok: false, reason: 'NO_MUSIC', message: '没有独立配乐片段，自动避让不会改人声轨。' });
  if (voice.id === music.id) return json(400, { ok: false, reason: 'SAME_CLIP', message: '人声和配乐不能是同一个片段。' });
  if (voice.locked || music.locked) return json(400, { ok: false, reason: 'TRACK_LOCKED', message: '配乐或人声所在轨道已锁定，先解锁再改。' });
  if (body?.enabled !== false && hasManualKeys(music) && body?.force !== true) {
    return json(409, {
      ok: false, reason: 'MANUAL_KEYS_PROTECTED', voiceClipId: voice.id, musicClipId: music.id,
      currentKeys: music.volumeKeys, message: '这条配乐已有手工音量关键帧，自动避让不会覆盖。',
    });
  }

  /** @type {{ ok: boolean, reason?: string, silences?: any[], speechSpans?: any[], duration?: number, keys?: any[], duck?: number, note?: string }} */
  let detected = { ok: false, reason: 'NOT_RUN' };
  if (body?.enabled !== false) {
    const file = readable(at, voice.src);
    detected = await (io.detect ?? detectSpeech)(file, {
      noise: typeof body?.noise === 'string' ? body.noise : undefined,
      silenceDuration: num(body?.silenceDuration) > 0 ? num(body.silenceDuration) : undefined,
    });
  }
  const plan = planAutoDucking(now.value, detected, body);
  if (!plan.ok) return json(422, plan);
  if (!plan.ops.length) return json(200, { ...plan, rev: now.rev, undo: null });
  const done = await io.editFilm(at, body?.base ?? now.rev, plan.ops, { undo: true });
  return json(200, { ...plan, ...done, undo: { rev: now.rev, text: now.text } });
}
