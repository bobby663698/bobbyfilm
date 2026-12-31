import React from 'react';
import { AudioLines, Play, ShieldCheck, ScanSearch, SkipForward, Loader2, Film } from 'lucide-react';
import { project } from 'bobbyfilm/editor';
import { useLanguage, useProject } from 'bobbyfilm/editor/react';
import { filmApi } from '@bobbyfilm/film/page';
import { clock, protectedPoint, reviewKind, reviewText, sourceLocation, type LocateReview, type ReviewPoint } from './source-review';

type Report = { versionHash:string; inputFile:string; duration:number; items:ReviewPoint[];
  coverage:{text:boolean}; limits:string[] };
const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-2 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50';
type Props = {projectId:string; onLocate?:LocateReview};
export default function SourceReview({ projectId, onLocate }:Props) {
  const frame=useProject(projectId);
  const words=reviewText[useLanguage()];
  const videos=frame?.files.filter(f=>f.kind==='video') ?? [];
  const [choice,select]=React.useState('');
  const [failure,fail]=React.useState(false);
  const [importing,setImporting]=React.useState(false);
  const file=videos.find(f=>f.path===choice) ?? videos[0];
  if (!frame || !file) return <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[12px]">
    <Film size={26}/>{words[4]}
    <label className={button}><input type="file" accept="video/*" hidden disabled={importing || !frame} onChange={async e=>{
      const video=e.currentTarget.files?.[0]; if(!video) return;
      e.currentTarget.value=''; setImporting(true);
      try { const paths=await project(projectId).importFiles([video]); select(paths[0] ?? ''); }
      catch { fail(true); } finally {setImporting(false);}
    }}/>{importing ? <Loader2 size={14} className="animate-spin"/> : null}{words[5]}</label>
    {failure && <span role="alert">{words[15]}</span>}
  </div>;
  return <div data-source-review="" className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-2">
      <Film className="shrink-0" size={16}/>
      <select aria-label={words[27]} data-source-picker="" className="min-w-0 max-w-full truncate rounded-md bg-[var(--bg-raised)] p-1 text-[12px] text-[var(--text)]"
          value={file.path} onChange={e=>select(e.target.value)}>
        {videos.map(v=><option value={v.path} key={v.path}>{v.path}</option>)}
      </select>
    </div>
    <ReviewPlayer key={JSON.stringify([projectId,file.path,file.size,file.mtimeMs])}
       projectId={projectId} path={file.path} url={frame.sources.file(file)} onLocate={onLocate}/>
  </div>;
}

function ReviewPlayer({projectId,path,url,onLocate}:Props & {path:string;url:string}) {
  const lang=useLanguage(), w=reviewText[lang];
  const player=React.useRef<HTMLVideoElement>(null);
  const active=React.useRef<AbortController|null>(null);
  const [report,update]=React.useState<Report|null>(null);
  const [busy,run]=React.useState(false);
  const [warning,show]=React.useState('');
  const [badVideo,unsupported]=React.useState(false);
  const [ignored,ignore]=React.useState(false);
  const [filter,flagged]=React.useState(false);
  const [selected,choose]=React.useState<ReviewPoint|null>(null);
  const playback=React.useRef<{stop:number;skip?:ReviewPoint}|null>(null);
  // Native timeupdate can be slower than an opening sound (e.g. a 180 ms slate).
  // Track only a requested preview, not an ordinary playback of the source.
  const raf=React.useRef(0);
  const watch=()=>{
    cancelAnimationFrame(raf.current);
    const step=()=>{
      const action=playback.current,p=player.current;
      if(!p||!action||p.paused)return;
      const gap=action.skip;
      if(gap && p.currentTime>=gap.start && p.currentTime<gap.end){
        action.skip=undefined;
        p.currentTime=gap.end;
      }
      if(p.currentTime>=action.stop){playback.current=null;p.pause();return;}
      raf.current=requestAnimationFrame(step);
    };
    raf.current=requestAnimationFrame(step);
  };
  React.useEffect(()=>()=>cancelAnimationFrame(raf.current),[]);
  React.useEffect(()=>()=>{active.current?.abort();},[]);
  const scan=async()=>{
    if(active.current) return;
    const control=active.current=new AbortController();
    run(true); show(''); update(null); choose(null);
    playback.current=null; player.current?.pause();
    try{
      const r=await fetch('/api/projects/'+encodeURIComponent(projectId)+'/host-autocut',{
        method:'POST',signal:control.signal,headers:{'content-type':'application/json'},
        body:JSON.stringify({stage:'review-suggestions',save:false,input:{file:path,autoTranscript:!ignored}})});
      if(!r.ok){show(w[r.status===409?16:15]);return;}
      const {result}=await r.json() as {result:Report};
      if(result.inputFile!==path || !result.versionHash || !Array.isArray(result.items)) throw Error();
      if(!control.signal.aborted){update(result);flagged(result.items.some(i=>i.state==='review'));}
    }catch{if(!control.signal.aborted)show(w[15]);}
    finally{if(!control.signal.aborted){run(false);active.current=null;}}
  };
  const play=(item:ReviewPoint,skip=false)=>{
    const p=player.current;
    choose(item); show('');
    if(!p || badVideo) return;
    const start=Math.max(0,item.start-1.4);
    playback.current={stop:item.end+1.7,skip:skip?item:undefined};
    p.currentTime=skip && start>=item.start?item.end:start;
    void p.play().then(watch).catch((e:Error)=>{if(e.name!=='AbortError')show(w[22]);});
  };
  const locate=async(item:ReviewPoint)=>{
    if(!onLocate)return;
    try {
      const film=await filmApi.film(projectId);
      if(!player.current)return;
      const target=sourceLocation(projectId,film.rev,film.value,path,item.start);
      if(!target){show(w[29]);return;}
      if(onLocate(projectId,target.atMs,target)!==true)show(w[26]);
    }catch {show(w[26]);}
  };
  const items=report?.items??[], checks=items.filter(i=>i.state==='review');
  const protectedNow=!!selected && protectedPoint(selected,items);
  return <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(280px,48%)] max-[640px]:grid-cols-1 max-[640px]:grid-rows-[40%_1fr]">
    <div className="relative min-h-0 overflow-hidden bg-black">
      <video aria-label={w[27]} ref={player} className="h-full w-full object-contain" controls playsInline
        src={url} onError={()=>unsupported(true)} onLoadedMetadata={()=>unsupported(false)}
        onEnded={()=>{playback.current=null;}} onPause={()=>{playback.current=null;}}/>
      {badVideo && <div role="alert" className="absolute inset-0 flex items-center justify-center p-3 text-[12px] text-white">{w[22]}</div>}
    </div>
    <section className="flex min-h-0 min-w-0 flex-col gap-2 px-4 py-3 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button data-source-scan="" className={button+' bg-[var(--bg-hover)]'} disabled={busy} onClick={scan}>
          {busy?<Loader2 className="animate-spin" size={16}/>:<ScanSearch size={16}/>}{busy?w[3]:w[2]}
        </button>
        <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
          <input type="checkbox" disabled={busy} checked={ignored} onChange={e=>{ignore(e.target.checked);update(null);choose(null);}}/>{w[21]}
        </label>
      </div>
      {warning && <div role="alert" className="text-[var(--warn)]">{warning}</div>}
      <div className="text-[11px] text-[var(--text-muted)]">{w[14]} {report &&
        (report.limits?.includes('AMBIGUOUS_TRANSCRIPT')?w[30]:!report.coverage.text?w[12]:report.limits?.includes('CUE_TIMES_ONLY')?w[13]:'')}</div>
      {report && <>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
          <b className="tabular-nums">{w[6]} {checks.length} · {w[7]} {items.length-checks.length}</b>
          <button type="button" aria-pressed={filter} className="text-[var(--accent)]" onClick={()=>flagged(!filter)}>{filter?w[32]:w[31]}</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" data-source-results="">
          {(!items.length || (filter&&!checks.length)) && <p>{w[8]}</p>}
          {(filter?checks:items).map((i,k)=><button key={k} data-source-point={i.kind} onClick={()=>play(i)}
            className={'flex w-full items-start gap-2 rounded-md p-2 text-left hover:bg-[var(--bg-hover)] '+(i===selected?'bg-[var(--bg-hover)]':'')}
            aria-pressed={i===selected}>
            {i.state==='protect'?<ShieldCheck size={16} className="shrink-0 text-[var(--ok)]"/>:<AudioLines size={16} className="shrink-0 text-[var(--warn)]"/>}
            <span className="min-w-0 flex-1"><span className="block font-medium">{reviewKind(lang,i.kind,i.label)}</span>
              {i.quote && <span className="mt-1 line-clamp-2 break-words text-[var(--text-muted)]">{i.quote}</span>}
            </span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">{clock(i.start)}</span>
          </button>)}
        </div>
        {selected && <div className="space-y-2 border-t border-[var(--border)] pt-2">
          <div className="tabular-nums">{clock(selected.start)} – {clock(selected.end)}</div>
          {lang==='zh-CN' && selected.detail && <p className="line-clamp-3" title={selected.detail}>{selected.detail}</p>}
          {selected.kind==='object' && <p className="text-[var(--warn)]">{w[25]}</p>}
          {protectedNow && <p className="text-[var(--ok)]">{w[20]}</p>}
          <div className="flex flex-wrap gap-1">
            <button className={button} disabled={badVideo} onClick={()=>play(selected)}><Play size={14}/>{w[9]}</button>
            {!protectedNow && <button className={button} data-source-skip="" disabled={badVideo} onClick={()=>play(selected,true)}><SkipForward size={14}/>{w[10]}</button>}
            {onLocate && <button className={button} data-source-locate="" onClick={()=>void locate(selected)}>{w[28]}</button>}
          </div>
        </div>}
      </>}
    </section>
  </div>;
}

