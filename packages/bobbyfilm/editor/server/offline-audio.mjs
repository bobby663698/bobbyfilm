// @ts-check
// The operator opts in at launch. Workflows never choose an executable, a script or a model path.
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';

/** @typedef {{python:string, runtime:string, kokoro:string, espeakLibrary:string, espeakData:string, whisper:string}} AudioPaths */
export function audioPaths() {
  const file = process.env.BOBBYFILM_OFFLINE_AUDIO;
  if (!file || !isAbsolute(file)) return null;
  try {
    const c = /** @type {AudioPaths} */ (JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    const paths = [c.python, c.runtime, c.kokoro, c.espeakLibrary, c.espeakData, c.whisper];
    if (!paths.every(p => typeof p === 'string' && isAbsolute(p) && existsSync(p))) return null;
    if (!['model.onnx', 'af_heart.bin'].every(f => existsSync(join(c.kokoro, f))) ||
      !['model.bin', 'tokenizer.json', 'config.json'].every(f => existsSync(join(c.whisper, f)))) return null;
    return c;
  } catch { return null; }
}

export function audioVoices() {
  const c = audioPaths();
  if (!c) return [];
  return ['af_heart', 'af_bella'].filter(id => existsSync(join(c.kokoro, id + '.bin'))).map(id => ({
    id, name: id === 'af_heart' ? 'Heart' : 'Bella', provider: 'local', language: 'en-US',
    gender: 'female', age: null, accent: 'American', description: 'Kokoro · English', tags: [],
    sample: null, featured: id === 'af_heart', uses: null,
  }));
}

// The request and speech are sent to a private child on stdin, never via shell or argv.
const program = String.raw`
import json, os, sys, wave
from pathlib import Path
request = json.load(sys.stdin)
paths = request["paths"]
tmp = Path.cwd()
sys.path.insert(0, paths["runtime"])
import numpy as np
if request["op"] == "tts":
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    from kokoro_onnx.config import EspeakConfig
    model = Path(paths["kokoro"])
    voice = request["voice"]
    weights = np.fromfile(model/(voice+".bin"), dtype="<f4").reshape(-1,1,256)
    np.savez(tmp/"voices.npz", **{voice: weights})
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model/"model.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
    engine = Kokoro.from_session(session, str(tmp/"voices.npz"), espeak_config=EspeakConfig(
        lib_path=paths["espeakLibrary"], data_path=paths["espeakData"]))
    data, rate = engine.create(request["text"], voice=voice, speed=1.0, lang="en-us")
    if not len(data) or not np.isfinite(data).all():
        raise ValueError("Empty or invalid audio")
    with wave.open(str(tmp/"speech.wav"), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes((np.clip(data,-1,1)*32767).astype("<i2").tobytes())
    print(json.dumps({"duration":len(data)/rate}))
else:
    from faster_whisper import WhisperModel
    model = WhisperModel(paths["whisper"], device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
    audio = np.fromfile(tmp/"speech.f32", dtype="<f4")
    parts, _ = model.transcribe(audio, language="en", beam_size=5, word_timestamps=True)
    parts = list(parts)
    print(json.dumps({"text":"".join(p.text for p in parts).strip(),
       "words":[{"token":w.word.strip(), "start":w.start, "end":w.end}
                for p in parts for w in (p.words or []) if w.word.strip()]}))
`;

/** @param {string} cwd @param {AbortSignal} signal @param {{op:'tts',voice:string,text:string}|{op:'asr'}} request
 * @returns {Promise<{duration:number,text:string,words:{token:string,start:number,end:number}[]}>} */
export function offlineAudio(cwd, signal, request) {
  const paths = audioPaths();
  if (!paths) throw new Error('The configured offline audio runtime is unavailable.');
  if (request.op === 'tts') {
    if (!audioVoices().some(v => v.id === request.voice)) throw new Error('Choose a local Kokoro English voice.');
    if (!request.text.trim() || request.text.length > 4000) throw new Error('Use 1–4000 characters for local speech.');
  }
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|windir|home|userprofile|localappdata|appdata|programdata|programfiles|lang)$/i.test(key)));
    Object.assign(env, { TMP: cwd, TEMP: cwd, TMPDIR: cwd, HF_HUB_OFFLINE:'1', HF_HUB_DISABLE_TELEMETRY:'1', OMP_NUM_THREADS:'2' });
    const child = execFile(paths.python, ['-I', '-B', '-X', 'utf8', '-c', program],
      { cwd, signal, env, encoding:'utf8', timeout: 540000, maxBuffer: 32 << 20, windowsHide:true }, (err, stdout) => {
        if (!err) {
          try { return resolve(JSON.parse(stdout.trim().split('\n').at(-1) ?? '')); } catch { /* invalid reply */ }
        }
        reject(new Error(signal.aborted ? 'stopped' : 'Local audio failed. Check the configured Python runtime and English models.'));
      });
    child.stdin?.on('error', () => { /* exit and error are handled by execFile */ });
    child.stdin?.end(JSON.stringify({ paths, ...request }));
  });
}
