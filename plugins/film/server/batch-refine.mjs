// @ts-check
/** Cross-project color changes. Preview and undo records never leave this Editor process. */
import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileOf } from 'bobbyfilm/kernel/media-links';
import { kindOf, filmHtml, srcHref } from '../lib/film-doc.mjs';
import { parseColorCommand } from './refine-command.mjs';
import { readProjectFilm } from './film.mjs';
import { previewRefine, confirmRefine, refineClipEnd } from './assist-refine.mjs';

/** @param {unknown} value @param {string[]} keys */
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k));
const fields = ['brightness','contrast','saturate'];
/** @param {unknown} value */
const validId = value => typeof value === 'string' && !!value && !/[\\/\0]/.test(value) && value !== '.' && value !== '..';
/** @param {unknown} value @returns {value is string[]} */
const selection = value => Array.isArray(value) && value.length > 0 && value.length <= 512
  && value.every(validId) && new Set(value).size === value.length;
/** @param {string} status */
const refused = status => Object.assign(new Error(status), { refineStatus: status });
/** @param {any} error */
const failure = error => error?.refineStatus || (error?.status === 409 ? 'conflict' : 'failed');


/** Resolve media exactly as render does. Unreadable files and unstable IDs are never treated as matches.
 * @param {string} at @param {string[]} sources */
async function videoIdentity(at,sources) {
  try {
    const stamps=[];
    for (const src of sources) {
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) throw refused('conflict');
      const file=await realpath(fileOf(at,'bobbyfilm.html',srcHref(src)));
      const st=await stat(file,{bigint:true});
      if (!st.isFile() || st.size<=0n || !st.ino || !st.mtimeNs || !st.ctimeNs) throw refused('conflict');
      stamps.push([src,file,String(st.dev),String(st.ino),String(st.size),String(st.mtimeNs),String(st.ctimeNs)]);
    }
    return JSON.stringify(stamps);
  } catch { throw refused('conflict'); }
}

/** No guaranteed mapping from reviewed output IDs to editable clip IDs. Protect the entire approved project.
 * Reading failures other than a missing screening file must fail closed. @param {string} at */
async function checkApproval(at) {
  let store;
  try {
    store = JSON.parse(await readFile(join(at,'.bobbyfilm','screening.json'),'utf8'));
    if (!store || typeof store !== 'object' || Array.isArray(store) ||
        ('items' in store && !Array.isArray(store.items))) throw refused('review');
  } catch (error) {
    if (/** @type {any} */(error)?.code === 'ENOENT') return;
    throw refused('review');
  }
  if ([store, ...(store.items ?? [])].some(row => row?.state === 'approved' || row?.confirmed === true))
    throw refused('approved');
}

/** @param {any} editor @param {ReturnType<typeof import('./assist-refine-writes.mjs').createRefineWrites>} snapshots
 * @param {(data: {project:any, rev:string, candidate:string, range:[number,number], frameMs:number, signal:AbortSignal})=>Promise<{before:string,after:string}>} sample */
export function createBatchRefine(editor, snapshots, sample) {
  /** @type {Map<string, Promise<void>>} */
  const queue = new Map();
  /** Serialize all screening-state updates with confirm and undo, then use the ordinary film revision guard.
   * @template T @param {string} at @param {()=>Promise<T>} fn */
  async function serial(at, fn) {
    const key = resolve(at);
    const prior = queue.get(key) ?? Promise.resolve();
    const run = prior.then(fn);
    const done = run.then(()=>{},()=>{});
    queue.set(key,done);
    try { return await run; } finally { if(queue.get(key)===done) queue.delete(key); }
  }
  /** @type {Map<string,any>} */
  const previews = new Map();
  /** @type {Map<string,any>} */
  const records = new Map();
  const invalid = () => new editor.HttpError(400,'Invalid refinement request');
  const stale = () => new editor.HttpError(409,'Refinement changed, refresh and preview again');
  /** @param {string} id @param {any} record */
  function save(id,record) {
    records.delete(id);
    records.set(id,record);
    if(records.size>512)records.delete(/** @type {string} */(records.keys().next().value));
  }
  /** @param {string} id */
  function row(id) {
    const r=records.get(id);
    return {id,status:r?.status??'idle',receipt:r?.undo?.batchId??null,count:r?.count??0,locked:r?.locked??0};
  }
  /** @param {any} body */
  async function state(body) {
    if(!exact(body,['ids']) || !selection(body.ids))throw invalid();
    for(const id of body.ids){
      const record=records.get(id);
      if(!record?.undo)continue;
      await serial(record.at,async()=>{
        if(records.get(id)!==record)return;
        try {
          const project=await editor.project(id);
          if(project.id===id && project.path===record.at &&
            (await readProjectFilm(record.at)).rev===record.undo.base &&
            await videoIdentity(record.at,record.sources)===record.media)return;
        }catch{ /* An unreadable replacement cannot safely use this receipt. */ }
        if(records.get(id)===record)save(id,{at:record.at,status:'conflict'});
      });
    }
    return {items:body.ids.map(row)};
  }

  /** @param {string} id @param {Record<string,number>} values @param {any} [expected] @param {number|null} [atMs] */
  async function planFor(id,values,expected,atMs=expected?.atMs??null) {
    const project=await editor.project(id);
    const at=project.path;
    if(project.id!==id || (expected && expected.at!==at))throw refused('conflict');
    await checkApproval(at);
    const before=await readProjectFilm(at);
    if(expected && before.rev!==expected.rev) throw refused('conflict');
    const prior=records.get(id);
    if(prior?.undo?.base===before.rev && prior.at===at) throw refused('applied');
    if(!before.value || !before.doc)throw refused('empty');
    // Use the source rows: a flattened clip loses visibility, disablement, sound-only and frame-cut flags.
    // Track muting affects sound only. A locked picture still occupies its time on the stage.
    const playhead=atMs===null?null:atMs/1000;
    let previousEnd=0, nextStart=Infinity;
    const clips=before.value.tracks.flatMap(track=>track.hidden ? [] : track.clips.flatMap(clip=>{
      if(clip.disabled || kindOf(clip)!=='video')return [];
      const start=clip.at??0, end=refineClipEnd(clip);
      if(playhead!==null) {
        if(end<=playhead) { previousEnd=Math.max(previousEnd,end); return []; }
        if(start>playhead) { nextStart=Math.min(nextStart,start); return []; }
      }
      const locked=track.locked===true || ('locked' in clip && clip.locked===true);
      return [{id:clip.id,src:clip.src,start,end,locked}];
    }));
    const targets=clips.filter(c=>!c.locked);
    if(!targets.length)throw refused(clips.length?'locked':'empty');
    if(playhead!==null && (clips.length!==1 || !Number.isFinite(targets[0].end)))throw refused('ambiguous');
    const input=Object.fromEntries(fields.filter(key=>values[key]!==0).map(key=>[key,values[key]/100]));
    const plan=previewRefine({projectId:id,before,body:{
      scope:'selected',clipIds:targets.map(c=>c.id),capability:'color.adjust',input,
    }});
    if(!plan.ok || !plan.affected || plan.unknown.length || plan.failed.length)throw refused('failed');
    const first=targets.find(c=>plan.affectedClipIds.includes(c.id));
    if(!first)throw refused('empty');
    // Only shift the comparison, never the edit. Film rounds both render bounds at 30 fps.
    // At 299 ms with a 300 ms cut both round to 9. Back up within this same clear interval
    // for a few frames, never across another visible picture, even one on a locked track.
    const fps=30, atTime=playhead??first.start;
    const lower=Math.max(previousEnd,first.start), end=Math.min(nextStart,first.end,atTime+1);
    const earliest=Math.ceil(lower*fps), stop=Math.round(end*fps);
    if(earliest>=stop)throw refused('failed');
    const from=Math.max(earliest,Math.min(Math.round(atTime*fps),stop-3));
    const range=/** @type {[number,number]} */([from/fps,end]);
    // Seek inside the actual rendered selection. A one-frame file only has a picture at 0.
    const frameMs=stop-from===1?0:Math.min(400,(stop-from)*400/fps);
    const sources=[...new Set(targets.filter(c=>plan.affectedClipIds.includes(c.id)).map(c=>c.src))];
    const media=await videoIdentity(at,sources);
    if(expected && expected.media!==media) throw refused('conflict');
    const target={id,at,atMs,rev:before.rev,count:plan.affected,locked:clips.length-targets.length,sources,media};
    if(expected && expected.count!==target.count) throw refused('conflict');
    return {project,before,plan,target,range,frameMs};
  }

  /** @param {any} body @param {AbortSignal} signal */
  async function preview(body,signal) {
    if(!selection(body?.ids))throw invalid();
    const legacy=exact(body,['ids','values']);
    const scope=legacy?'selected':body.scope;
    const spoken=!legacy && Object.hasOwn(body,'command');
    if(!legacy){
      if(!exact(body,['ids','batchIds','scope','atMs',spoken?'command':'values'])
        || !['current-clip','single','selected','batch'].includes(scope)
        || !selection(body.batchIds) || !Number.isSafeInteger(body.atMs) || body.atMs<0
        || (scope!=='current-clip' && body.atMs!==0)
        || !body.ids.every((/** @type {string} */ id)=>body.batchIds.includes(id))
        || ((scope==='current-clip'||scope==='single') && body.ids.length!==1)
        || (scope==='batch' && body.ids.length!==body.batchIds.length))throw invalid();
    }
    const atMs=scope==='current-clip'?body.atMs:null;
    const input=spoken?parseColorCommand(body.command,scope):body.values;
    if(!exact(input,fields) || fields.some(k=>!Number.isSafeInteger(input[k])||Math.abs(input[k])>50)
      || !fields.some(k=>input[k]!==0))throw invalid();
    const values={...input};
    const targets=[],items=[];
    let pair=null;
    const seen = new Set();
    for(const id of body.ids) {
      signal.throwIfAborted();
      try {
        const {project,before,plan,target,range,frameMs}=await planFor(id,values,undefined,atMs);
        if(seen.has(target.at))throw refused('conflict');
        seen.add(target.at);
        if(!pair) {
          const candidate=filmHtml(plan.candidate,before.text);
          pair=await sample({project,rev:target.rev,candidate,range,frameMs,signal});
        }
        targets.push(target);
        items.push({id,status:'ready',count:target.count,locked:target.locked});
      } catch(error) {
        signal.throwIfAborted();
        items.push({id,status:failure(error),count:0});
      }
    }
    const ready=targets.map(x=>x.id);
    const token=ready.length?randomUUID():null;
    const now=Date.now();
    for(const [key,p] of previews) if(p.until<=now)previews.delete(key);
    if(token){
      if(previews.size>=32)previews.delete(/** @type {string} */(previews.keys().next().value));
      previews.set(token,{targets,ready,values,until:now+15*60_000});
    }
    return {token,ready,items,first:ready[0]??null,pair,scope,atMs,values};
  }

  /** @param {any} body */
  async function confirm(body) {
    const p=previews.get(body?.token);
    if(!exact(body,['token','ids','count']) || !p || p.until<=Date.now() || body.count!==p.ready.length
      || !selection(body.ids) || body.ids.some((/** @type {string} */ id, /** @type {number} */ i)=>id!==p.ready[i]) || body.ids.length!==p.ready.length)throw stale();
    previews.delete(body.token);
    const items=[];
    for(const target of p.targets) {
      const {id,at}=target;
      try {
        await serial(at,async()=>{
          // Rebuild from the same on-disk revision. Do not accept a client-supplied plan, file, HTML or snapshot.
          const {before,plan}=await planFor(id,p.values,target);
          const result=confirmRefine({projectId:id,before,body:{plan,confirmCount:target.count}});
          if(!result.receipt || result.code!=='OK')throw refused('conflict');
          const {batchId}=result.receipt;
          const done=await snapshots.apply(id,at,before.rev,result.ops,batchId);
          save(id,{at,status:'applied',count:target.count,locked:target.locked,sources:target.sources,media:target.media,undo:{batchId,base:done.rev,rev:before.rev,text:before.text}});
        });
        items.push(row(id));
      }catch(error){
        const status=failure(error);
        if(!records.get(id)?.undo)save(id,{at,status});
        items.push({...row(id),status});
      }
    }
    return {items};
  }

  /** @param {any} body */
  async function undo(body) {
    if(!exact(body,['id','receipt'])||!validId(body.id))throw invalid();
    const id=body.id,record=records.get(id);
    if(!record?.undo || record.undo.batchId!==body.receipt)throw stale();
    await serial(record.at,async()=>{
      if(records.get(id)!==record || (await editor.project(id)).path!==record.at)throw stale();
      try{
        await checkApproval(record.at);
        if(await videoIdentity(record.at,record.sources)!==record.media)throw stale();
      }catch{throw stale();}
      await snapshots.undo(id,record.at,record.undo,true);
      save(id,{at:record.at,status:'restored'});
    });
    return row(id);
  }
  /** Legacy single-project writes must share the screening queue and never trust client protection flags.
   * @template T @param {string} at @param {()=>Promise<T>} write */
  function editable(at,write) {
    return serial(at,async()=>{
      try { await checkApproval(at); }
      catch(error) {
        const reason=failure(error)==='approved'?'CONFIRMED_VERSION':'REVIEW_UNAVAILABLE';
        throw new editor.HttpError(409,'This project is approved or its review cannot be verified.',{reason});
      }
      return write();
    });
  }
  return {preview,confirm,undo,state,serial,editable};
}
