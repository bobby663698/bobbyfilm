// Offline rough cut. Only return source-relative time spans. The board owns review, undo and placement.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';

const side = 192, size = side * side, limit = 300;
const still = /\.(jpe?g|png|bmp|webp|avif|tiff?)$/i;
const movie = /\.(mov|mp4|m4v|mkv|webm|avi|mts|m2ts|mpg|mpeg|ts|ogv)$/i;
const ms = n => Math.round(n * 1000) / 1000;
const env = () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|systemroot|windir|home|userprofile|localappdata|appdata|programdata|programfiles|lang|tmp|temp)$/i.test(key)));

function run(tool, args, signal, input) {
  signal.throwIfAborted();
  const dir = process.env.BOBBYFILM_FFMPEG_DIR;
  const exe = !input && dir && isAbsolute(dir) ? join(dir, tool + (process.platform === 'win32' ? '.exe' : '')) : tool;
  return new Promise((resolve, reject) => {
    const child = execFile(exe, args, { cwd: tmpdir(), env: env(), windowsHide: true, encoding: 'buffer',
      signal, timeout: 240000, maxBuffer: size * (limit + 2) }, (error, stdout, stderr) => {
      if (error) reject(new Error('Local media analysis failed'));
      else resolve({ stdout, log: stderr.toString() });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

// Reuse only the operator's configured Python. No scripts, model paths or executables from the board.
const detect = String.raw`
import cv2 as cv, numpy as np, sys, json, os
cv.setNumThreads(2)
os.chdir(cv.data.haarcascades) # OpenCV on Windows cannot open some non-ASCII absolute paths
cascade = cv.CascadeClassifier('haarcascade_frontalface_default.xml')
frames = np.frombuffer(sys.stdin.buffer.read(), np.uint8).reshape(-1,192,192)
print(json.dumps([bool(len(cascade.detectMultiScale(cv.equalizeHist(f),1.12,5,minSize=(18,18)))) for f in frames]))
`;
async function faces(data, signal) {
  const config = process.env.BOBBYFILM_OFFLINE_AUDIO;
  if (!config || !isAbsolute(config)) return null;
  try {
    const { python } = JSON.parse((await readFile(config,'utf8')).replace(/^\uFEFF/, ''));
    if (!isAbsolute(python)) return null;
    const { stdout } = await run(python, ['-I','-B','-c',detect], signal, data);
    const hits = JSON.parse(stdout.toString());
    if (Array.isArray(hits) && hits.length === data.length / size && hits.every(b => typeof b === 'boolean')) return hits;
  } catch { signal.throwIfAborted(); }
  return null;
}

// Measure change and local contrast within the picture. Ignore the black padding surrounding portrait footage.
export function features(frame, prev, face) {
  let active = 0, change = 0, edges = 0, brightness = 0;
  for (let i = side; i < size; i++) {
    if (!(i % side)) continue;
    const x = frame[i];
    if (prev) change += Math.abs(x - prev[i]);
    if (x < 8) continue;
    active++;
    brightness += x;
    if (Math.abs(x - frame[i - 1]) + Math.abs(x - frame[i - side]) > 38) edges++;
  }
  return { face, change: Math.min(255,change / Math.max(size / 4,active)),
    texture: edges / Math.max(1,active), bright: brightness / Math.max(1,active) };
}

export function splitShots(samples, seconds, step, pauses, budget, audio, words = []) {
  const candidates = [];
  // When word times exist, use only gaps between words. ASR alone must not erase audio.
  const speech = words.length > 1;
  const breaks = speech ? words.slice(1).flatMap((word,i) => {
    const prev = words[i];
    if (word.start - prev.end < .22) return [];
    const quiet = pauses.find(([a,b]) => Math.min(b,word.start) - Math.max(a,prev.end) >= .25);
    return [[quiet ? Math.max(quiet[0],prev.end) : prev.end, quiet ? Math.min(quiet[1],word.start) : word.start,
      /[.!?]$/.test(prev.token) ? 30 : 0, !!quiet]];
  }) : pauses;
  for (const [a,b,bonus=0,quiet=false] of breaks) {
    const gap = b - a;
    const mid = (a+b)/2;
    // Preserve breathing room. Trim only extended quiet interiors, never discard silent b-roll by default.
    // A presenter often demonstrates a product without speaking. Only shorten verified
    // quiet when at least two consecutive samples cover it and show negligible motion.
    const from = Math.max(1, Math.floor(a / step));
    const to = Math.ceil(b / step) + 1;
    const stillGap = step <= .5 && to <= samples.length && to-from >= 2 &&
      samples.slice(from,to).every(f => f.change < 3);
    const shorten = stillGap && quiet && gap >= 1.2 && gap <= 4 && a > 0.5 && b < seconds - 0.5;
    candidates.push({ left: shorten ? a + .28 : mid, right: shorten ? b - .28 : mid,
      score: bonus + 12 * Math.min(gap,4) + (samples[Math.floor(mid/step)]?.change ?? 0) });
  }
  for (let i=1;!speech && i<samples.length;i++) {
    const change = samples[i].change;
    if (change < 32 || (audio && pauses.length && change < 65)) continue;
    const t = i*step;
    candidates.push({ left:t, right:t, score:change });
  }
  const cuts = [{left:0,right:0},{left:seconds,right:seconds}];
  const gap = Math.max(1,Math.min(6,seconds / (budget*3)));
  for (const c of candidates.sort((a,b) => b.score-a.score)) {
    if (cuts.length > budget) break;
    if (c.left >= gap && c.right <= seconds-gap && cuts.every(k => c.left >= k.right+gap || c.right <= k.left-gap)) cuts.push(c);
  }
  cuts.sort((a,b) => a.left-b.left);
  return cuts.slice(1).map((c,i) => {
    const start = ms(cuts[i].right), end = ms(c.left);
    const row = samples.filter((s,j) => j*step >= start && j*step < end);
    if (!row.length) row.push(samples[Math.min(samples.length-1,Math.floor(start/step))]);
    const mean = key => row.reduce((n,f) => n+Number(f[key]),0)/row.length;
    const person = mean('face') >= .2;
    const role = person ? 'person' : mean('bright') < 24 || mean('bright') > 243 ? 'other' :
      mean('texture') > .13 ? 'detail' : 'context';
    const description = {person:'检测到正面人脸',detail:'纹理较密，建议核对细节',context:'环境或补充画面',other:'亮度异常，请检查'}[role];
    const speechText = words.filter(w => w.start >= start && w.start < end).map(w=>w.token).join(' ').slice(0,160);
    return { start, end, role, description: speechText ? description+' · ASR: '+speechText : description };
  });
}

async function analyze(file, image, budget, signal, warnings, english, editor) {
  const safe = ['-protocol_whitelist','file,pipe','-format_whitelist',
    'mov,matroska,webm,avi,mpeg,mpegts,ogg,image2,jpeg_pipe,png_pipe,webp_pipe,bmp_pipe,tiff_pipe'];
  // Avoid playlists, image sequences, and network protocols, even for a renamed file.
  if (image) safe.push('-f','image2','-pattern_type','none');
  const {stdout} = await run('ffprobe',['-v','error',...safe,'-show_entries',
    'stream=codec_type,duration,width,height:format=duration','-of','json','-i',file],signal);
  const probe = JSON.parse(stdout.toString());
  const video = probe.streams.find(s => s.codec_type === 'video');
  if (!video || video.width*video.height > 64000000) throw new Error('Unsupported video');
  const seconds = image ? 0 : Math.floor(1000*(Number(video.duration)||Number(probe.format.duration)))/1000;
  if (!image && !(seconds > 0 && seconds <= 21600)) throw new Error('Invalid duration');
  const step = Math.max(.5, Math.ceil(seconds/(limit-1)*10)/10);
  const audio = !image && probe.streams.some(s => s.codec_type === 'audio');
  const filters = [...(seconds > step ? ['fps=1/'+step+':round=up'] : []),
    'scale=192:192:force_original_aspect_ratio=decrease:flags=fast_bilinear','pad=192:192:(ow-iw)/2:(oh-ih)/2','format=gray'];
  const {stdout:data,log} = await run('ffmpeg',['-nostdin','-v','info','-nostats','-threads','3',...safe,'-i',file,
    '-map','0:v:0','-an','-vf',filters.join(','),'-frames:v',image?'1':String(limit),'-threads','1','-f','rawvideo','pipe:1',
    ...(audio ? ['-map','0:a:0','-vn','-af','silencedetect=noise=-36dB:d=0.35','-f','null','-'] : [])],signal);
  if (!data.length || data.length%size) throw new Error('No frames');
  const found = await faces(data, signal);
  if (!found) warnings.add('未启用本地人脸检测，仅按画面变化、纹理和停顿分析。');
  const frames = Array.from({length:data.length/size},(_,i)=>data.subarray(i*size,(i+1)*size));
  const samples = frames.map((f,i)=>features(f,frames[i-1],!!found?.[i]));
  const pauses = [...log.matchAll(/\[(?:Parsed_)?silencedetect[^\]]*\]\s+silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g)]
    .map(([,e,d])=>[Number(e)-Number(d), Number(e)]).filter(([a,b])=>a > 0 && b < seconds && b-a < 5);
  let words = [];
  if (english && audio) {
    if (seconds > 900) warnings.add('超过 15 分钟的素材仅用画面和停顿分析，未转写。');
    else {
      const temp = await mkdtemp(join(tmpdir(), 'bobbyfilm-words-'));
      try {
        await run('ffmpeg', ['-nostdin','-v','error',...safe,'-i',file,'-map','0:a:0','-vn','-t','900',
          '-ac','1','-ar','16000','-f','f32le',join(temp,'speech.f32')],signal);
        const result = await editor.offlineWords(temp,signal);
        words = result.words.filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) &&
          w.start >= 0 && w.end >= w.start && w.end <= seconds + .1 && typeof w.token === 'string');
      } catch { signal.throwIfAborted(); }
      finally { await rm(temp,{recursive:true,force:true,maxRetries:3}); }
      if (words.length < 2) warnings.add('未取得有效的本机英文词时间，已按画面和停顿分析。请检查本机转写配置。');
      else warnings.add('本机英文转写仅用于建议分镜，请核听专有名词和剪口。');
    }
  }
  const cuts = splitShots(samples,seconds,step,pauses,budget,audio,words);
  if (cuts.some((c,i)=>i && c.start > cuts[i-1].end)) warnings.add('已缩短较长的安静段，请核对口播和动作是否连贯。');
  // Sparse sampling keeps memory bounded on long recordings. Decode a small neighbourhood
  // again for visual scene boundaries only. Never move speech or silence-derived boundaries.
  if (step > .5 && !words.length && !pauses.length) {
    let approximate = false;
    for (let i=1; i<cuts.length; i++) {
      const left = cuts[i-1], right = cuts[i];
      if (i > 16 || step > 12) { approximate = true; break; }
      const seek = Math.max(0, Math.floor(right.start-step-1));
      try {
        const {log} = await run('ffmpeg',['-nostdin','-nostats','-v','info','-ss',String(seek),
          '-t',String(ms(right.start-seek+0.5)),'-threads','2',...safe,'-i',file,'-an','-map','0:v:0',
          '-vf',"scale=160:90,select='gt(scene,0.2)',showinfo",'-f','null','-'],signal);
        const points = [...log.matchAll(/\[Parsed_showinfo_[^\]]*\].*?pts_time:\s*([\d.]+)/g)]
          .map(m=>ms(seek+Number(m[1]))).filter(t=>t>left.start+.25 && t<right.end-.25 && t>=right.start-step && t<=right.start+.25);
        if (points.length===1) left.end = right.start = points[0];
        else approximate = true;
      } catch { signal.throwIfAborted(); approximate = true; }
    }
    if (approximate) warnings.add('部分长视频切点只按抽帧估算，请在剪辑中精调。');
  }
  return cuts.map(c=>({...c,duration:seconds,...(words.length > 1 && {
    words:words.filter(w=>w.start >= c.start && w.start < c.end && w.token.trim()).map(w=>({
      token:w.token, start:w.start, end:Math.min(c.end,w.end),
    })),
  })}));
}

export async function autoShots(editor, root, request, signal) {
  const {paths,maxShots = 16} = request ?? {};
  if (!Array.isArray(paths) || !paths.length || paths.length > 32 || !Number.isInteger(maxShots) ||
      maxShots<1 || maxShots>64 || paths.some(p=>typeof p !== 'string' || p.length>2048 || !(still.test(p)||movie.test(p)))) {
    throw new editor.HttpError(400, '请选择 1 至 32 个项目内的视频或图片。');
  }
  const files = paths.map(p=>editor.readable(root,p));
  const shots = [], warnings = new Set();
  let remaining = Math.max(paths.length,maxShots);
  for (const [index,file] of files.entries()) {
    signal.throwIfAborted();
    try {
      if (!(await stat(file)).isFile()) throw new Error('Missing file');
      const budget = Math.ceil(remaining/(files.length-index));
      const cut = await analyze(file,still.test(paths[index]),budget,signal,warnings,request.english === true,editor);
      shots.push(...cut.map(c=>({...c,index,path:paths[index]})));
      remaining -= cut.length;
    } catch {
      signal.throwIfAborted();
      throw new editor.HttpError(422,'无法分析第 '+(index+1)+' 个素材，请检查文件、格式、时长和 FFmpeg。');
    }
  }
  return {shots,warnings:[...warnings]};
}

let running = 0;
export async function analyzeRequest(editor,root,req,res) {
  const request = await editor.readJson(req, 128*1024);
  if (running >= 2) throw new editor.HttpError(429,'本地分析正在运行，请稍后重试。');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close',cancel);
  running++;
  try {
    return await autoShots(editor,root,request,AbortSignal.any([controller.signal,AbortSignal.timeout(600000)]));
  } catch (error) {
    // A client that pressed Stop has already closed the response.
    if (controller.signal.aborted && res.destroyed) return { cancelled:true };
    throw error;
  } finally {
    running--;
    res.off('close',cancel);
  }
}
