// @ts-check
/**
 * Local services as a provider: transcripts (asr) by Whisper (Base built in, Small or Large v3 Turbo when installed) and
 * backgrounds taken out of pictures (cutout) by BiRefNet. An optional, explicitly configured local Python runtime
 * adds Kokoro English speech and Faster Whisper English recognition. All of these models are
 * run on this computer, free and offline. It takes no key: it is connected while one of its models is installed and on
 * (Settings → Services → Local services; src/local-models.mjs), and makes only the kinds it has such a model of, with
 * those models. Each run is a process of its own (src/local-run.mjs).
 */
import { audioPaths, audioVoices, offlineAudio } from '../offline-audio.mjs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelEntry, modelOn, modelReady } from '../../../src/local-models.mjs';
import { nodeProgram } from '../../../src/node-program.mjs';
import { ffmpeg } from '../../../src/media-tools.mjs';
import { landing, madePicture, needed, round } from './common.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb */

const NAME = 'Local services';
/** Every model it could run, by kind, the default first. */
const ALL = /** @type {Partial<Record<Verb, { id: string, name: string }[]>>} */ ({
  asr: [{ id: 'whisper-base', name: 'Whisper Base' }, { id: 'whisper-small', name: 'Whisper Small' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' }],
  cutout: [{ id: 'birefnet-lite', name: 'BiRefNet Lite' }],
});

/** The models installed and on, by kind. */
function usable() {
  const modelsHere = Object.fromEntries(Object.entries(ALL).map(([verb, models]) => [verb, (models ?? []).filter((m) => {
    const entry = modelEntry(m.id);
    return entry && modelReady(entry) && modelOn(entry);
  })]));
  if (audioPaths()) {
    modelsHere.tts = [{ id: 'kokoro-82m', name: 'Kokoro 82M · English' }];
    modelsHere.asr = [...modelsHere.asr, { id: 'faster-whisper-tiny.en', name: 'Faster Whisper Tiny · English' }];
  }
  return modelsHere;
}

/** The kinds with a model. @param {Partial<Record<Verb, unknown[]>>} models */
const kinds = (models) => /** @type {Verb[]} */ (Object.keys(models).filter((verb) => (models[/** @type {Verb} */ (verb)] ?? []).length > 0));

const RUN = fileURLToPath(new URL('../../../src/local-run.mjs', import.meta.url));

/**
 * What it has now: read when first asked and again on `refresh`, not as this module loads (src/local-models.mjs, which
 * says what is installed, may be loading still when this is read: they reach each other through the library).
 * @type {ReturnType<typeof usable> | null}
 */
let have = null;
const now = () => (have ??= usable());

/** A model run (local-run.mjs, on BobbyFilm's Node), stopped with `signal`; what it printed, or a sentence saying why it failed. */
function runLocal(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal) {
  const node = nodeProgram();
  return new Promise((done, fail) => {
    execFile(node.command, [node.file(RUN), ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: node.env }, (e, stdout) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else fail(new Error(out?.error ?? (signal.aborted ? 'stopped' : `the model stopped: ${e?.message ?? 'no answer'}`)));
    });
  });
}

/** @type {Provider} */
export default {
  id: 'local',
  name: NAME,
  libraryVoices: audioVoices,
  env: '',
  keysUrl: '',
  billingUrl: '',
  /* the kinds it has a model of now (refresh), and those models */
  get verbs() { return kinds(now()); },
  get models() { return now(); },
  ready: () => kinds(usable()).length > 0,
  refresh: async function () { have = usable(); },
  async run(verb, args, ctx) {
    if (verb === 'voice') {
      const voices = audioVoices().map(({ id, name, language, gender, description }) => ({ voiceId: id, name, language, gender, description }));
      return { files: [], index: [], receipt: { provider: 'local', voices } };
    }
    const models = usable()[verb] ?? [];
    if (['kokoro-82m', 'faster-whisper-tiny.en'].includes(ctx.model ?? '') && !models.some(m => m.id === ctx.model))
      throw new Error('The selected local audio model is unavailable.');
    const model = models.find((m) => m.id === ctx.model) ?? models[0];
    if (!model) throw new Error(`No local model for ${verb} is installed and on: install one in Editor (Settings → Services → Local services).`);
    const tmp = await mkdtemp(join(tmpdir(), 'bobbyfilm-local-'));
    try {
      if (verb === 'tts') {
        const voice = needed(args, 'voice');
        const text = needed(args, 'text');
        const path = landing('audio/vo', args.out, 'wav');
        ctx.say('Generating speech on this computer with Kokoro…');
        const reply = await offlineAudio(tmp, ctx.signal, { op: 'tts', voice, text });
        const dur = round(reply.duration);
        const bytes = new Uint8Array(await readFile(join(tmp, 'speech.wav')));
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', dur, text, voice, from: { mode: 'synth', text, voice, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, voice },
        };
      }
      if (verb === 'asr') {
        const src = needed(args, 'src');
        const samples = join(tmp, 'speech.f32');
        ctx.say(`Transcribing on this computer with ${model.name}…`);
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', samples], { what: 'reading the speech' }).done;
        const seconds = (await readFile(samples)).length / 4 / 16000;
        const { text, words } = /** @type {{ text: string, words: { token: string, start: number, end: number }[] }} */ (model.id === 'faster-whisper-tiny.en'
          ? await offlineAudio(tmp, ctx.signal, { op: 'asr' })
          : await runLocal(['asr', model.id, samples], ctx.signal));
        return {
          files: [],
          index: [{ src, dur: round(seconds), text, words, transcribed: true }],
          receipt: { provider: 'local', model: model.id, src, text, words: words.length },
        };
      }
      if (verb === 'cutout') {
        const src = needed(args, 'src');
        const path = landing('image', args.out, 'png');
        const out = join(tmp, 'cutout.png');
        ctx.say(`Taking the background out on this computer with ${model.name}…`);
        const { kept } = /** @type {{ kept: number }} */ (await runLocal(['cutout', model.id, join(ctx.root, src), out], ctx.signal));
        const made = madePicture({ path, bytes: new Uint8Array(await readFile(out)), prompt: '', provider: 'local', model: model.id,
          notes: kept < 0.01 ? ['Almost nothing was kept: the model found no one thing the picture is of.'] : [] });
        return { ...made, index: made.index.map((row) => ({ ...row, from: { mode: 'cutout', src, provider: 'local', model: model.id } })) };
      }
      throw new Error(`${NAME} does not do ${verb}.`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  },
};

