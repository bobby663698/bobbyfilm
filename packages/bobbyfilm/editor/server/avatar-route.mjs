// @ts-check
/**
 * Avatar (05): identity/voice/script selection with explicit licence scope, Lily and other presenter voices kept
 * apart, draft + failure persistence, subtitles aligned to the ACTUAL generated audio, and a one-click handoff
 * into Cut. No service call is simulated: without an authorised provider the draft stays and the real reason is
 * returned, with an idempotency key so a retry of the same draft cannot bill twice.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';

export const AVATAR_FILE = 'avatar.json';
/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/** @param {unknown} voiceId */
export function voiceOwner(voiceId) {
  if (typeof voiceId !== 'string' || !voiceId.trim()) return null;
  if (/^lily[:./_-]/i.test(voiceId.trim()) || voiceId.trim().toLowerCase() === 'lily') return 'lily';
  return 'presenter';
}

/**
 * Validate a draft. `license` must state the actual authorisation scope for the picture and voice; without it the
 * draft is refused so an unauthorised presenter cannot be generated.
 * @param {unknown} raw
 * @returns {{ ok: true, draft: any, idempotencyKey: string } | { ok: false, reason: string }}
 */
export function parseAvatarDraft(raw) {
  if (!isRecord(raw)) return { ok: false, reason: 'INPUT' };
  const identity = typeof raw.identity === 'string' ? raw.identity.trim() : '';
  const picture = typeof raw.picture === 'string' ? raw.picture.trim() : '';
  const voice = typeof raw.voice === 'string' ? raw.voice.trim() : '';
  const owner = voiceOwner(voice);
  if (!identity || !picture || !owner) return { ok: false, reason: 'NEED_IDENTITY_PICTURE_VOICE' };
  if (picture.includes('..') || /^[A-Za-z]:[\\/]/.test(picture) || /^https?:\/\//i.test(picture) || !picture.startsWith('assets/')) {
    return { ok: false, reason: 'PICTURE_NOT_AUTHORISED_ASSET' };
  }
  const license = isRecord(raw.license) ? raw.license : null;
  const scope = typeof license?.scope === 'string' ? license.scope.trim() : '';
  const languages = Array.isArray(license?.languages) ? license.languages.filter((l) => typeof l === 'string' && /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(l)) : [];
  if (!scope || !languages.length) return { ok: false, reason: 'NEED_LICENSE_SCOPE' };
  const language = typeof raw.language === 'string' ? raw.language.trim() : languages[0];
  if (!languages.includes(language)) return { ok: false, reason: 'LANGUAGE_OUT_OF_LICENSE' };
  const script = typeof raw.script === 'string' ? raw.script.trim() : '';
  if (!script) return { ok: false, reason: 'NEED_SCRIPT' };
  const draft = {
    identity, picture, voice, voiceOwner: owner, license: { scope, languages, expires: typeof license?.expires === 'string' ? license.expires : null },
    language, script,
    service: typeof raw.service === 'string' ? raw.service.slice(0, 60) : 'fal-ai/kling-video/ai-avatar/v2/pro',
    ...(typeof raw.failure === 'string' ? { failure: raw.failure.slice(0, 500) } : {}),
    ...(isRecord(raw.lastResult) ? { lastResult: raw.lastResult } : {}),
  };
  return { ok: true, draft, idempotencyKey: avatarKey(draft) };
}

/** @param {any} draft */
export function avatarKey(draft) {
  return createHash('sha256').update(JSON.stringify([draft.identity, draft.picture, draft.voice, draft.language, draft.script, draft.service])).digest('hex').slice(0, 24);
}

/** WebVTT timestamp for milliseconds. */
const vttTime = (/** @type {number} */ sec) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
};

/**
 * Align subtitles to the audio that was actually generated (not the requested script duration). Word times
 * outside the audio are scaled into it; any cue past the end is clamped so the last line is never cut off.
 * @param {{ audioDuration: number, words: readonly { text: string, start: number, end?: number }[], language?: string }} input
 * @returns {{ ok: true, cues: { text: string, start: number, end: number }[], vtt: string, audioDuration: number, language: string | null, scaled: boolean } | { ok: false, reason: string }}
 */
export function alignAvatarSubtitles(input) {
  const dur = num(input.audioDuration);
  if (!(dur > 0) || !Array.isArray(input.words) || !input.words.length) return { ok: false, reason: 'NEED_AUDIO_AND_WORDS' };
  const words = input.words.filter((w) => w && typeof w.text === 'string' && Number.isFinite(w.start) && w.start >= 0)
    .map((w) => ({ text: w.text, start: w.start, end: Math.max(w.start, num(w.end) || w.start + 0.2) }));
  if (!words.length) return { ok: false, reason: 'NO_WORDS' };
  const span = Math.max(...words.map((w) => w.end));
  const scale = span > dur ? dur / span : 1;
  /** @type {{ text: string, start: number, end: number }[]} */
  const cues = [];
  for (const w of words) {
    const start = Math.min(dur, r3(w.start * scale));
    const end = Math.min(dur, Math.max(start + 0.04, r3(w.end * scale)));
    const last = cues.at(-1);
    if (last && last.text === w.text && last.end >= start - 0.02) last.end = Math.max(last.end, end);
    else cues.push({ text: w.text, start, end });
  }
  const vtt = ['WEBVTT', '', ...cues.flatMap((c, i) => [String(i + 1), `${vttTime(c.start)} --> ${vttTime(c.end)}`, c.text, ''])].join('\n');
  return { ok: true, cues, vtt, audioDuration: r3(dur), language: input.language ?? null, scaled: scale < 1 };
}

/**
 * Hand the generated video to Cut: one clip with explicit provenance for both the generated audio and any
 * original sound. Never relabels generated speech as the presenter's original recording.
 * @param {{ path: string, audioSource: string, originalAudioSource?: string, duration?: number }} input
 * @returns {{ ok: true, clip: { src: string, at: number, time: number[] }, provenance: { generatedAudio: string, originalAudio: string | null }, note: string } | { ok: false, reason: string }}
 */
export function planAvatarToCut(input) {
  if (typeof input.path !== 'string' || !input.path.trim() || input.path.includes('..')) return { ok: false, reason: 'BAD_PATH' };
  if (typeof input.audioSource !== 'string' || !input.audioSource.trim()) return { ok: false, reason: 'NEED_AUDIO_SOURCE' };
  return {
    ok: true,
    clip: { src: input.path, at: 0, time: [0, num(input.duration) > 0 ? r3(num(input.duration)) : 0] },
    provenance: { generatedAudio: input.audioSource, originalAudio: input.originalAudioSource ?? null },
    note: '生成视频可一键进入 Cut 与真人素材混剪；生成音频与原声来源分别标明',
  };
}

/** @param {string} root */
const avatarPath = (root) => join(root, AVATAR_FILE);
/** @param {string} root */
export async function readAvatarDraft(root) {
  try { return parseAvatarDraft(JSON.parse(await readFile(avatarPath(root), 'utf8'))); }
  catch { return { ok: false, reason: 'NO_DRAFT' }; }
}

/**
 * HTTP route on a project's own origin:
 *   GET  /api/avatar         → read the saved draft
 *   POST /api/avatar         → save/validate a draft (never drops failure reason)
 *   POST /api/avatar/align   → align subtitles to the actual generated audio
 *   POST /api/avatar/to-cut  → handoff clip with provenance
 * @param {any} req @param {any} res @param {string} root @param {string} rest
 */
export async function avatarRoute(req, res, root, rest) {
  if (rest !== 'avatar' && !rest.startsWith('avatar/')) return false;
  const parts = rest.split('/').filter(Boolean);
  if (parts.length === 1) {
    if (req.method === 'GET') { json(res, 200, await readAvatarDraft(root)); return true; }
    if (req.method === 'POST') {
      const body = await readJson(req);
      const parsed = parseAvatarDraft(body);
      if (!parsed.ok) throw new HttpError(422, parsed.reason);
      await writeAtomic(avatarPath(root), `${JSON.stringify({ ...parsed.draft, idempotencyKey: parsed.idempotencyKey }, null, 2)}\n`);
      json(res, 200, parsed);
      return true;
    }
  }
  if (parts[1] === 'align' && parts.length === 2 && req.method === 'POST') {
    const out = alignAvatarSubtitles(await readJson(req));
    if (!out.ok) throw new HttpError(422, out.reason);
    json(res, 200, out);
    return true;
  }
  if (parts[1] === 'to-cut' && parts.length === 2 && req.method === 'POST') {
    const out = planAvatarToCut(await readJson(req));
    if (!out.ok) throw new HttpError(422, out.reason);
    json(res, 200, out);
    return true;
  }
  return false;
}
