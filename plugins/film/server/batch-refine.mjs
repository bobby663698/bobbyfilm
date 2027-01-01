// @ts-check
/** Cross-project color changes. Previews expire with Editor, only confirmed operations persist. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileOf } from 'bobbyfilm/kernel/media-links';
import { editorHomeDir } from 'bobbyfilm/kernel/locations';
import { writeAtomic } from 'bobbyfilm/kernel/server/atomic';
import { kindOf, filmHtml, srcHref } from '../lib/film-doc.mjs';
import { parseColorCommand } from './refine-command.mjs';
import { readProjectFilm, revOf } from './film.mjs';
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

/** Service instances in this process serialize the same projects, including receipt replacement. */
const queue = /** @type {Map<string, Promise<void>>} */ (new Map());

/** Keep snapshots in private app data, never alongside content imported from other users.
 * The location is resolved by Editor, never taken from a receipt or the client.
 * @param {string} id @param {string} at */
function receiptFile(id,at) {
  const folder=join(process.env.BOBBYFILM_USER_DATA || editorHomeDir(),'batch-refine');
  const key=createHash('sha256').update(JSON.stringify([id,resolve(at)])).digest('hex');
  return {folder,file:join(folder,key+'.json')};
}

/** One latest batch decision per project. Save the original text before replacing the film;
 * a record left by an interruption is usable only if the new revision actually reached disk.
 * @param {string} id @param {any} record */
async function save(id,record) {
  const {folder,file}=receiptFile(id,record.at);
  await mkdir(folder,{recursive:true,mode:0o700});
  const data={version:1,id,...record};
  await writeAtomic(file,JSON.stringify(data)+'\n',{encoding:'utf8',mode:0o600});
  return data;
}

/** @param {string} id @param {string} at @returns {Promise<any>} */
async function load(id,at) {
  let record;
  try { record=JSON.parse(await readFile(receiptFile(id,at).file,'utf8')); }
  catch(error) {
    if (/** @type {NodeJS.ErrnoException} */(error)?.code==='ENOENT') return null;
    throw refused('conflict');
  }
  if(record?.version!==1 || record.id!==id || record.at!==at || typeof record.batch!=='string'
    || typeof record.status!=='string')throw refused('conflict');
  if(record.retry){
    const r=record.retry;
    if(!['failed','conflict','review'].includes(record.status) || !exact(r,['batch','scope','atMs','values','started'])
      || r.batch!==record.batch || !Number.isSafeInteger(r.started) || !['current-clip','single','selected','batch'].includes(r.scope)
      || (r.scope==='current-clip' ? !Number.isSafeInteger(r.atMs) || r.atMs<0 : r.atMs!==null)
      || !exact(r.values,fields) || fields.some(k=>!Number.isSafeInteger(r.values[k])||Math.abs(r.values[k])>50))
      throw refused('conflict');
  }
  const u=record.undo;
  if(record.status==='applied'){
    if(!u || !/^ref-[a-f0-9]{12}$/.test(u.batchId) || !/^[a-f0-9]{16}$/.test(u.base)
      || typeof u.text!=='string' || revOf(u.text)!==u.rev || !Number.isSafeInteger(record.count) || record.count<1
      || !Array.isArray(record.sources) || !record.sources.length || record.sources.some((/** @type {unknown} */ s)=>typeof s!=='string')
      || typeof record.media!=='string')throw refused('conflict');
  }else if(u)throw refused('conflict');
  return record;
}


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
  /** @type {Map<string,AbortController>} */
  const running = new Map();
  const invalid = () => new editor.HttpError(400,'Invalid refinement request');
  const stale = () => new editor.HttpError(409,'Refinement changed, refresh and preview again');
  /** @param {string} id @param {any} r */
  function row(id,r) {
    return {id,status:r?.status??'idle',receipt:r?.undo?.batchId??null,count:r?.count??0,locked:r?.locked??0,
      ...(r?.retry ? {retry:r.retry} : {})};
  }
  /** @param {string} id @param {string} at */
  async function current(id,at) {
    const record=await load(id,at);
    if(!record?.undo)return record;
    if((await readProjectFilm(at)).rev!==record.undo.base ||
        await videoIdentity(at,record.sources)!==record.media) {
      // Never revive an invalidated receipt by putting the applied bytes back later.
      return save(id,{at,batch:record.batch,status:'conflict'});
    }
    await checkApproval(at);
    return record;
  }
  /** @param {any} body */
  async function state(body) {
    if(!exact(body,['ids']) || !selection(body.ids))throw invalid();
    const items=[];
    for(const id of body.ids){
      try {
        const project=await editor.project(id);
        if(project.id!==id)throw refused('conflict');
        items.push(await serial(project.path,async()=>row(id,await current(id,project.path))));
      } catch(error) { items.push(row(id,{status:failure(error)})); }
    }
    return {items};
  }

  /** @param {string} id @param {Record<string,number>} values @param {any} [expected] @param {number|null} [atMs] */
  async function planFor(id,values,expected,atMs=expected?.atMs??null) {
    const project=await editor.project(id);
    const at=project.path;
    if(project.id!==id || (expected && expected.at!==at))throw refused('conflict');
    await checkApproval(at);
    const before=await readProjectFilm(at);
    if(expected && before.rev!==expected.rev) throw refused('conflict');
    const prior=await load(id,at);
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
        const status=failure(error);
        // A whole-batch preview still displays existing undo buttons. Revalidate the
        // saved receipt, including source identity, before returning the complete row.
        if(status==='applied') {
          const latest=await state({ids:[id]});
          items.push(latest.items[0]);
        } else items.push({id,status,count:0});
      }
    }
    signal.throwIfAborted();
    const ready=targets.map(x=>x.id);
    const token=ready.length?randomUUID():null;
    const now=Date.now();
    for(const [key,p] of previews) if(p.until<=now)previews.delete(key);
    if(token){
      if(previews.size>=32)previews.delete(/** @type {string} */(previews.keys().next().value));
      previews.set(token,{targets,ready,values,scope,atMs,until:now+15*60_000});
    }
    return {token,ready,items,first:ready[0]??null,pair,scope,atMs,values};
  }

  /** Cancel the unstarted part, never roll back a completed write or schedule a retry.
   * @param {any} body */
  function cancel(body) {
    if(!exact(body,['token']) || typeof body.token!=='string')throw invalid();
    const active=running.get(body.token);
    if(active)active.abort();
    else if(!previews.delete(body.token))throw stale();
    return {cancelled:true};
  }

  /** @param {any} body @param {AbortSignal} [signal] */
  async function confirm(body,signal) {
    const p=previews.get(body?.token);
    if(!exact(body,['token','ids','count']) || !p || p.until<=Date.now() || body.count!==p.ready.length
      || !selection(body.ids) || body.ids.some((/** @type {string} */ id, /** @type {number} */ i)=>id!==p.ready[i]) || body.ids.length!==p.ready.length)throw stale();
    previews.delete(body.token);
    const control=new AbortController();
    running.set(body.token,control);
    try {
      return await applyBatch(p, signal ? AbortSignal.any([control.signal,signal]) : control.signal);
    } finally { running.delete(body.token); }
  }

  /** @param {any} p @param {AbortSignal} signal */
  async function applyBatch(p,signal) {
    const items=[];
    const batch=randomUUID();
    const retry={batch,scope:p.scope,atMs:p.atMs,values:p.values,started:Date.now()};
    for(const target of p.targets) {
      const {id,at}=target;
      const outcome=await serial(at,async()=>{
        try {
          if(signal.aborted)throw refused('cancelled');
          // Rebuild from the same on-disk revision. Do not accept a client-supplied plan, file, HTML or snapshot.
          const {before,plan}=await planFor(id,p.values,target);
          const result=confirmRefine({projectId:id,before,body:{plan,confirmCount:target.count}});
          if(!result.receipt || result.code!=='OK')throw refused('conflict');
          const {batchId}=result.receipt;
          const base=revOf(filmHtml(plan.candidate,before.text));
          if(signal.aborted)throw refused('cancelled');
          const record=await save(id,{batch,at,status:'applied',count:target.count,locked:target.locked,
            sources:target.sources,media:target.media,undo:{batchId,base,rev:before.rev,text:before.text}});
          if(signal.aborted)throw refused('cancelled');
          const done=await snapshots.apply(id,at,before.rev,result.ops,batchId,true);
          if(done.rev!==base)throw refused('conflict');
          return row(id,record);
        }catch(error){
          const status=failure(error);
          try {
            const prior=await load(id,at);
            // A stale confirmation cannot replace a previously successful edit's undo.
            if(prior?.undo && prior.batch!==batch) return {...row(id,await current(id,at)),status};
            if(prior?.undo && (await readProjectFilm(at)).rev===prior.undo.base) return row(id,prior);
            const failed=['failed','conflict','review'].includes(status);
            return row(id,await save(id,{at,batch,status,...(failed?{retry}:{}),rev:target.rev}));
          }catch{ /* Absent/unwritable record storage: no edit may start without a saved undo. */ }
          return row(id,{status});
        }
      });
      items.push(outcome);
    }
    return {items};
  }

  /** @param {any} body */
  async function undo(body) {
    if(!exact(body,['id','receipt'])||!validId(body.id))throw invalid();
    const id=body.id;
    let project;
    try { project=await editor.project(id); } catch { throw stale(); }
    if(!project || project.id!==id)throw stale();
    const at=project.path;
    return serial(at,async()=>{
      let record;
      try{
        const owner=await editor.project(id);
        if(owner.id!==id || owner.path!==at)throw stale();
        record=await current(id,at);
        if(!record?.undo || record.undo.batchId!==body.receipt)throw stale();
      }catch{throw stale();}
      await snapshots.undoBatch(id,at,record.undo);
      return row(id,await save(id,{at,batch:record.batch,status:'restored'}));
    });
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
  return {preview,confirm,cancel,undo,state,serial,editable};
}
