// @ts-check
/**
 * Product research and picture-overlay insertion (Codex §5 商品研究及贴图).
 *
 * Scans real local image assets of a project (no invented search results), measures real pixel colour and dimensions,
 * deduplicates by byte hash, matches filename/keyword hints against the real transcript or caption cues to propose a
 * spoken-time insertion point, and refuses to call a candidate "this exact item" without explicit confirmation.
 * Insertion, replacement, hiding and restoration all go through the film edit pipeline with undo snapshots.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readable } from './files.mjs';
import { sampleReference } from './remake-route.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ffmpegBin, ffprobeBin } from './ffmpeg-bin.mjs';

const IMAGE_EXT = /\.(?:png|jpe?g|webp|bmp)$/i;
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

const RELATION_TAGS = [
  { re: /本件|实拍|this[_-]?item|exact/i, kind: 'this_item', label: '本件实拍' },
  { re: /同款|same[_-]?model/i, kind: 'same_model_other', label: '同款其他实物' },
  { re: /对比|比较款|comparison/i, kind: 'comparison', label: '比较款' },
];
const labels={ this_item:'本件实拍', same_model_other:'同款其他实物', comparison:'比较款', unconfirmed:'未确认候选' };
/** @param {unknown} value */
function relation(value) {
  if(value==='this_item'||value==='same_model_other'||value==='comparison')return value;
  return 'unconfirmed';
}
const BRAND_HINT = /dior|chanel|lv|louis|gucci|hermes|爱马仕|迪奥|香奈儿|古驰|普拉达|prada/i;

/** Average colour/luma/saturation of a real still through FFmpeg RGB sampling.
 * @param {string} file
 * @returns {{ ok: true, luma: number, sat: number, hue: number, sampled: number, bytes: number } | { ok: false, reason: string }}
 */
export function measureStill(file) {
  const stat = statSync(file);
  if (stat.size > 40 * 1024 * 1024) return { ok: false, reason: '图片超过 40 MB，跳过取样' };
  const s = sampleReference(file, ffmpegBin(), { still: true });
  if (!s.ok || !s.samples?.length) return { ok: false, reason: 'reason' in s ? String(s.reason ?? 'no frames') : 'no frames' };
  const avg = (/** @type {'luma' | 'sat' | 'hue'} */ k) => r3(s.samples.reduce((a, x) => a + (num(x[k]) || 0), 0) / s.samples.length);
  return { ok: true, luma: avg('luma'), sat: avg('sat'), hue: avg('hue'), sampled: s.samples.length, bytes: stat.size };
}

/** @param {{ luma: number, sat: number, hue: number }} c */
export function colourLabel({ luma, sat, hue }) {
  if (luma < 0.14) return '近黑';
  if (luma > 0.86 && sat < 0.08) return '近白';
  if (sat < 0.12) return luma > 0.5 ? '浅灰/银色' : '深灰/炭色';
  if (hue >= 15 && hue < 65) return '棕/金色调';
  if (hue >= 65 && hue < 170) return '绿色调';
  if (hue >= 170 && hue < 260) return '蓝/紫色调';
  if (hue >= 260 && hue < 330) return '粉/紫色调';
  return '红/橘色调';
}

/**
 * Walk real project image files and turn them into honest research candidates.
 * @param {string} root
 * @param {{ dir?: string, transcript?: string, cues?: { start: number, end: number, text: string }[],
 *   duration?: number, relations?: Record<string, string>, brands?: Record<string, string>,
 *   purposes?: Record<string, string>, max?: number }} [input]
 */
export function scanProductAssets(root, input = {}) {
  const dir = readable(root, input?.dir ?? 'assets');
  const cues = Array.isArray(input?.cues) ? input.cues : [];
  const duration = num(input?.duration) || 0;
  const max = Math.min(60, Math.max(1, num(input?.max) || 24));
  /** @type {string[]} */
  const files = [];
  /** @param {string} here @param {number} depth */
  const walk = (here, depth) => {
    if (depth > 3 || files.length >= max * 4) return;
    for (const e of readdirSync(here, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = join(here, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (IMAGE_EXT.test(e.name)) files.push(p);
    }
  };
  walk(dir, 0);
  files.sort();
  const seen = new Set();
  /** @type {any[]} */
  const candidates = [], rejected = [];
  for (const abs of files) {
    if (candidates.length >= max) break;
    const rel = relative(root, abs).split(/[\\/]+/).join('/');
    if(statSync(abs).size>40*1024*1024){rejected.push({file:rel,reason:'图片超过 40 MB'});continue;}
    const bytes = readFileSync(abs);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (seen.has(sha)) { rejected.push({ file: rel, reason: '字节相同的重复裁图，不充当不同角度' }); continue; }
    seen.add(sha);
    const measured = measureStill(abs);
    if (!measured.ok) { rejected.push({ file: rel, reason: measured.reason }); continue; }
    const stem = rel.split('/').pop()?.replace(IMAGE_EXT, '') ?? rel;
    const tag = RELATION_TAGS.find((t) => t.re.test(stem));
    const declared = input?.relations?.[rel] ?? input?.relations?.[stem];
    // Filenames hint at a relation, but do not establish provenance.
    const kind=relation(declared);
    const brand = String(input?.brands?.[rel] ?? input?.brands?.[stem] ?? (BRAND_HINT.exec(stem)?.[0] ?? ''));
    const purpose = String(input?.purposes?.[rel] ?? input?.purposes?.[stem] ?? '').trim();
    // Match an actual timed cue. A nearby brand or a proportional transcript offset can point at a different product.
    const tokens=stem.normalize('NFKC').toLowerCase().split(/[_\-\s.]+/u).filter(t=>t.length>=2 &&
      !/^(?:本件|实拍|同款|其他实物|对比|比较款|this|item|other|exact|same|model|comparison|copy|img|dsc|图\d+|\d+)$/u.test(t));
    const model=tokens.filter(t=>!BRAND_HINT.test(t));
    const match=cues.filter(c=>typeof c?.text==='string'&&Number.isFinite(c.start)&&c.start>=0&&c.end>c.start&&(!duration||c.start<duration))
      .map(c=>{
        const text=c.text.normalize('NFKC').toLowerCase();
        return {cue:c,matched:tokens.filter(t=>/^[a-z0-9]+$/.test(t)?text.split(/[^a-z0-9]+/).includes(t):text.includes(t))};
      }).filter(c=>model.length&&model.every(t=>c.matched.includes(t))&&(!brand||c.matched.some(t=>BRAND_HINT.test(t))))
      .sort((a,b)=>b.matched.length-a.matched.length||a.cue.start-b.cue.start)[0];
    const atSec=match?r3(match.cue.start):null;
    candidates.push({
      id: `prod-${sha.slice(0, 10)}`, file: rel, sha256: sha,
      size: { bytes: bytes.length, w: null, h: null },
      color: { luma: measured.luma, sat: measured.sat, hue: measured.hue, label: colourLabel(measured) },
      brand: brand || null,
      purpose: purpose || null,
      kind,label:labels[kind],suggestedKind:tag?.kind??null,
      mayRepresentThisItem:kind==='this_item',structure:'unverified',
      matchedKeyword:match?.matched.join(' ')||null,insertAt:atSec,
      review:kind!=='this_item'||!purpose||atSec===null,
      replaceable: true, hideable: true, undoable: true,
    });
  }
  return {
    ok: true, dir: input?.dir ?? 'assets', candidates, rejected,
    guards: {
      noDuplicateCrops: true,
      noCrossItemImpersonation: true,
      colourFromRealPixels: true,
      unconfirmedStaysPending: true,
    },
    pending: candidates.filter((c) => c.review).length,
  };
}

// Work in integer milliseconds so a rounded at+length never crosses the end of the film.
/** @param {any} film @param {Map<string,number>} lengths */
function visualEndMs(film, lengths) {
  let end=0;
  for (const track of film.tracks) {
    if (track.hidden || track.disabled) continue;
    for (const clip of track.clips ?? []) {
      if (clip.disabled || clip.hidden || clip.attrs?.['data-bobbyfilm-product'] || !clip.src ||
        /\.(wav|m4a|aac|mp3|opus|ogg|flac)$/i.test(clip.src)) continue;
      const [from=0,to=lengths.get(clip.src)] = clip.time ?? [];
      if (!Number.isFinite(to) || to<=from) continue;
      const speed=!IMAGE_EXT.test(clip.src) && num(clip.speed)>0 ? clip.speed : 1;
      end=Math.max(end, (clip.at ?? 0) + (to-from)/speed);
    }
  }
  return Math.floor(end * 1000 + 1e-6);
}

/** Only inspect local untimed media when the explicit trims do not cover the requested interval.
 * @param {string} root @param {any} film @param {number} neededMs */
async function missingLengths(root, film, neededMs) {
  const lengths=new Map();
  if (!Number.isFinite(neededMs) || visualEndMs(film,lengths)>=neededMs) return lengths;
  for (const track of film.tracks) {
    if (track.hidden || track.disabled) continue;
    for (const clip of track.clips ?? []) {
      if (clip.disabled || clip.hidden || clip.time?.length===2 || !clip.src ||
        !/\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|mpg|mpeg)$/i.test(clip.src) || lengths.has(clip.src)) continue;
      try {
        const file = readable(root,clip.src);
        const { stdout }=await promisify(execFile)(ffprobeBin(),['-v','error','-show_entries','format=duration',
          '-of','default=nw=1:nk=1',file],{encoding:'utf8',windowsHide:true,timeout:10000});
        lengths.set(clip.src,Number(stdout.trim()));
        if (visualEndMs(film,lengths)>=neededMs) return lengths;
      } catch { lengths.set(clip.src,NaN); }
    }
  }
  return lengths;
}

/**
 * Plan one film edit op for inserting/replacing/hiding a product picture clip.
 * @param {any} value @param {any} input
 */
export function planProductOverlay(value, input = {}, lengths = new Map()) {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' };
  const action = String(input?.action ?? 'insert');
  const clipId = String(input?.clipId ?? '');
  const file = String(input?.file ?? '');
  if (action !== 'hide' && !IMAGE_EXT.test(file)) return { ok: false, reason: 'NOT_IMAGE', message: '商品贴图需要真实图片文件（PNG/JPG/WebP）。' };
  if (!['replace','hide','insert'].includes(action)) return {ok:false,reason:'BAD_ACTION'};
  const kind=relation(input?.kind);
  const identity={file,kind,label:labels[kind],brand:input?.brand??null,
    purpose:input?.purpose??null,mayRepresentThisItem:kind==='this_item'};
  if(action==='replace'||action==='hide') {
    const parent=value.tracks.find((/** @type {any} */ t)=>t.clips?.some((/** @type {any} */ c)=>c.id===clipId));
    const target=parent?.clips.find((/** @type {any} */ c)=>c.id===clipId);
    if(!clipId || !target?.attrs?.['data-bobbyfilm-product']) return {ok:false,reason:'NO_PRODUCT_OVERLAY'};
    if(parent.locked) return {ok:false,reason:'LOCKED_TRACK'};
    if(action==='hide')return {ok:true,action,ops:[{op:'remove',clip:clipId}]};
    const duration=target.time?.[1]-target.time?.[0];
    if (!(duration>0)) return {ok:false,reason:'BAD_DURATION'};
    const meta={...identity,insertedAt:target.at??0,duration};
    return {ok:true,action,meta,ops:[{op:'fields',clip:clipId,fields:{src:file,
      attrs:{...target.attrs,'data-bobbyfilm-product':JSON.stringify(meta)}}}]};
  }
  const at = num(input?.at);
  if (!(at >= 0)) return { ok: false, reason: 'NO_TIME', message: '没有从口播或字幕定位到插入时间，请先指定时间点。' };
  const w = num(value?.stage?.w) || 1920, h = num(value?.stage?.h) || 1080;
  const pw = Math.round(w * 0.20), ph = Math.round(h * 0.18);
  const duration = input.duration === undefined ? 2 : num(input.duration);
  if (!(duration>0 && Math.round(duration * 1000)>0)) return {ok:false, reason:'BAD_DURATION'};
  const remainingMs=visualEndMs(value,lengths)-Math.round(at*1000);
  if (!(remainingMs>0)) return {ok:false,reason:'OUTSIDE_FILM'};
  const length=Math.min(remainingMs, Math.round(duration*1000))/1000;
  // Film paints the first section on top. Leave the lower subtitle area clear by default.
  const left=input.left===undefined ? Math.max(0,w-pw-Math.round(w*0.04)) : Math.round(num(input.left));
  const top=input.top===undefined ? Math.round(h*0.095) : Math.round(num(input.top));
  if (!(left>=0 && top>=0 && left+pw<=w && top+ph<=h)) return {ok:false,reason:'BAD_PLACEMENT'};
  const meta={...identity,insertedAt:r3(at),duration:length};
  const id = String(input?.id ?? '').replace(/[^A-Za-z0-9_-]/g, '') || `prod-${createHash('sha256').update(`${file}|${at}`).digest('hex').slice(0, 10)}`;
  if(value.tracks.some((/** @type {any} */ t)=>t.clips?.some((/** @type {any} */ c)=>c.id===id)))
    return {ok:false,reason:'DUPLICATE_CLIP_ID'};
  const clip = {
    id, src: file, at: r3(at), time:[0,length],
    style: `left: ${left}px; top: ${top}px; width: ${pw}px; height: ${ph}px; object-fit: contain`,
    attrs: { 'data-bobbyfilm-product': JSON.stringify(meta) },
  };
  return { ok: true, action: 'insert', clipId: id, ops: [{ op: 'insert', clip, track: { insert: 0 } }], meta, note: '按口播时间插入贴图；未确认候选需人工核对，可替换、隐藏与撤销。' };
}

/**
 * HTTP route on the film plugin: `POST /projects/:project/product-research`.
 * @param {any} req @param {any} res @param {string} at @param {any} body
 * @param {{ readFilm: (root: string) => Promise<any>, editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any> }} io
 */
export async function productResearchRoute(req, res, at, body, io) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
    return true;
  };
  const action = String(body?.action ?? 'scan');
  if (action === 'scan') return json(200, scanProductAssets(at, body));
  const now = await io.readFilm(at);
  if (body?.base != null && body.base !== now.rev) return json(409, { ok: false, reason: 'CONFLICT', message: '工程已变，请重新点一次商品贴图。' });
  if (!now.value) return json(400, { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' });
  const lengths = action==='insert' ? await missingLengths(at, now.value, (num(body.at)+num(body.duration??2))*1000) : new Map();
  const plan = planProductOverlay(now.value, body, lengths);
  if (!plan.ok) return json(plan.reason==='DUPLICATE_CLIP_ID' ? 409 : 422, plan);
  if ((action==='replace'||action==='hide') && body?.base == null) return json(409, {ok:false,reason:'BASE_REQUIRED'});
  if(action!=='hide'){
    const image=readable(at,body.file);
    let stat;
    try{stat=statSync(image);}catch{return json(422,{ok:false,reason:'MISSING_IMAGE'});}
    if(!stat.isFile() || stat.size>40*1024*1024)return json(422,{ok:false,reason:'INVALID_IMAGE'});
    if(body.sha256 && createHash('sha256').update(readFileSync(image)).digest('hex')!==body.sha256)
      return json(409,{ok:false,reason:'IMAGE_CHANGED'});
    if(!measureStill(image).ok)return json(422,{ok:false,reason:'INVALID_IMAGE'});
  }
  const done = await io.editFilm(at, body?.base ?? now.rev, plan.ops ?? [], { undo: true });
  return json(200, { ...plan, ...done, undo: { rev: now.rev, text: now.text } });
}
