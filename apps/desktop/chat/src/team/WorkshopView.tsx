import React from 'react';
import {Bookmark, Check, ChevronDown, Clapperboard, Pause, Play, RotateCcw, Workflow, X} from 'lucide-react';
import {teamCut} from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import {type RecordItem,actions} from './dispatch';
import {type Direction,type Style,short,stamp,zones} from './direction';
import {formats,intentions,references,storeReference,type Brief,type Intent,type Lesson} from './studio-profile';
import {type Comparison} from './workshop';
import {trial} from './trial';
import {useTrialMedia} from './use-trial-media';
import './workshop.css';
import {DirectorPanel,LearnEdits,type ConsultBridge} from './DirectorPanel';

export function Settings({brief,set,saved,apply,clear}:{brief?:Brief;set:(b?:Brief)=>void;saved:Lesson[];apply:(v:Lesson)=>void;clear:()=>void}){
  const relevant=saved.filter(l=>l.format===brief?.format);
  return <section className="ws-config" data-open={!!brief}>
    <button className="ws-toggle" data-workshop="" aria-pressed={!!brief} onClick={()=>set(brief?undefined:{format:'talk',arrange:false})}>
      <Workflow size={17}/><strong>智能体工作室</strong><span>{brief?'已启用':'试剪与返工'}</span><i/>
    </button>
    {brief&&<>
      <div className="ws-formats">{Object.entries(formats).map(([k,v])=>
        <button key={k} data-format={k} aria-pressed={k===brief.format} onClick={()=>set({format:k as Brief['format'],arrange:brief.arrange,advisors:brief.advisors})}>{v}</button>)}</div>
      <label><input type="checkbox" data-arrange="" checked={brief.arrange} onChange={e=>set({...brief,arrange:e.target.checked})}/>允许重排有用途标注的独立无声素材</label>
      <small>保留口播顺序。按编号核对商品，按原词检查字幕。初稿和修订稿只写入选中一版。</small>
      {saved.length>0&&<details className="ws-info"><summary>本项目参考 · 此类型 {relevant.length} 条</summary>
        {relevant.map(r=><button key={r.version} data-reference="" onClick={()=>apply(r)}><Bookmark size={13}/>{intentions[r.intent]} · {r.version.slice(0,8)} {brief.reference===r.version?'已采用':'采用'}</button>)}
        <button data-clear-references="" onClick={clear}><RotateCcw size={12}/>清除本项目全部参考</button>
      </details>}
    </>}
  </section>;
}
export function loadReferences(folder:string){
  try{return references(localStorage,folder);}catch{return [];}
}

export function TeamProgress({job}:{job:RecordItem}){
  const last=job.steps.at(-1);
  return <div className="ws-live" aria-live="polite">
    <div className="td-line"><strong>智能体工作室</strong><small>{job.steps.filter(s=>s.finished&&!s.error).length} / {job.total}</small></div>
    <div className="ws-ribbon">{Array.from({length:job.total},(_,i)=><i key={i} data-status={job.steps[i]?.finished?'done':job.steps[i]?'live':'next'}/>)}</div>
    {last&&<p>{last.name} · {actions[last.action]}</p>}
    <small>{job.writing?'提交完成之前请保留当前窗口。':'在本机处理。可暂停派工或停止并接管。'}</small>
  </div>;
}
export function EditionReceipt({job,folder,update}:{job:RecordItem;folder:string;update:(list:Lesson[])=>void}){
  const [kind,setKind]=React.useState<Intent>('style');
  const [note,setNote]=React.useState('');
  const summary=job.edition,brief=job.input.studio;
  if(!summary||!brief)return null;
  const style=job.input.direction;
  const version=job.version;
  return <div className="ws-receipt">
    <strong>工作室 · {formats[brief.format]} · 选用 {summary.selected} 版</strong>
    <p>初稿 {summary.before} 处提示 → 修订稿 {summary.after} 处 · {summary.changed} 项调整</p>
    <small>{summary.samples} 帧源画面抽样 · {summary.bound} 项技能要点{brief.reference?' · 参考 '+brief.reference.slice(0,8):''}</small>
    {job.written&&job.status==='done'&&version&&style&&<details className="ws-info">
      <summary>为这个项目记一条经验</summary>
      <LearnEdits job={job} pick={intent=>{setKind(intent);setNote('已预填，请核对后点「记下」。');}}/>
      <p>关联版本 {version.slice(0,8)}。只保存风格和所选意见，之后可手动采用。不会改动工程。</p>
      <div className="td-line">
        <select aria-label="版本反馈" value={kind} onChange={e=>{setKind(e.target.value as Intent);setNote('');}}>
          {Object.entries(intentions).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        <button data-reference-save="" onClick={()=>{
          try{
            const list=storeReference(localStorage,folder,{version,format:brief.format,intent:kind,style,date:new Date().toISOString().slice(0,10)});
            update(list);setNote('已记入该项目的同类参考。');
          }catch{setNote('保存失败，请检查版本和存储。');}
        }}><Bookmark size={14}/>记下</button>
      </div>
      {note&&<small role="status">{note}</small>}
    </details>}
  </div>;
}

function Preview({project,plan,dir,jump,close}:{project:string;plan:Comparison;dir:Direction;jump:number;close:()=>void}){
  const sheet=plan[plan.selected];
  const timeline=React.useMemo(()=>trial(sheet,dir),[sheet,dir]);
  const [time,seek]=React.useState(jump);
  const [playing,play]=React.useState(false);
  const main=React.useRef<HTMLVideoElement>(null);
  const extra=React.useRef<HTMLVideoElement>(null);
  const {locate,duration}=timeline;
  const point=locate(time);
  const segment=point.main;
  const setTime=(at:number)=>{play(false);seek(at);};
  const primary=useTrialMedia(project,segment.path);
  const overlay=useTrialMedia(project,point.detail?.path);
  const src=primary.url,layer=overlay.url;
  const preparing=primary.preparing||overlay.preparing;
  const failure=primary.failed||overlay.failed;
  let aspect=9/16;
  try{
    const bridge=teamCut(project);
    const stage=bridge.state().stage;
    if(stage?.w&&stage.h)aspect=stage.w/stage.h;
  }catch{ /* Project closed while changing tabs. */ }
  React.useEffect(()=>{setTime(jump);},[jump,timeline]);
  React.useEffect(()=>{
    const video=main.current;
    if(!video||failure||preparing||!src)return;
    const sync=()=>{
      if(video.readyState<1)return;
      if(!playing||video.currentTime<segment.start-.04||video.currentTime>=segment.end)
        video.currentTime=point.time;
      if(playing)void video.play().catch(e=>{if(e.name!=='AbortError')play(false);});
      else video.pause();
    };
    sync();
    video.addEventListener('loadedmetadata',sync);
    let id=0;
    const tick=()=>{
      if(!video.seeking&&video.readyState>=2){
        const next=segment.at+video.currentTime-segment.start;
        if(next>=segment.until-.012||video.ended){
          if(segment.until>=duration){play(false);seek(0);return;}
          seek(segment.until);
          return;
        }
        if(next>=segment.at)seek(next);
      }
      id=requestAnimationFrame(tick);
    };
    if(playing)id=requestAnimationFrame(tick);
    return ()=>{video.removeEventListener('loadedmetadata',sync);cancelAnimationFrame(id);video.pause();};
  },[src,playing,segment,playing?null:time,failure,preparing]);
  React.useEffect(()=>{
    const video=extra.current;
    if(!video||!layer)return;
    const sync=()=>{
      if(video.readyState<1)return;
      if(Math.abs(video.currentTime-point.detailAt)>(playing?.1:.02))video.currentTime=point.detailAt;
      if(playing&&video.paused)void video.play().catch(()=>{});
      if(!playing)video.pause();
    };
    sync();
    video.addEventListener('loadedmetadata',sync);
    return ()=>video.removeEventListener('loadedmetadata',sync);
  },[layer,point.detailAt,playing]);
  return <section data-trial="" className="ws-trial">
    <div className="td-line"><strong>{plan.selected} 版试播 · {stamp(time)}</strong><button aria-label="关闭试播" onClick={close}><X size={14}/></button></div>
    {preparing?<p className="td-muted">正在准备本机兼容画面…</p>:failure||!src?<p className="td-warning">暂时无法解码，请先核对本机原片。</p>:
      <div className="ws-screen" style={{aspectRatio:String(aspect),width:'min(100%, '+Math.round(aspect*265)+'px)'}}>
        <video ref={main} key={src} src={src} playsInline preload="auto" onLoadedMetadata={e=>{if(!primary.ready(e.currentTarget))play(false);}} onError={()=>{play(false);primary.error();}}/>
        {point.detail&&layer&&<video ref={extra} src={layer} muted playsInline data-overlay="" onLoadedMetadata={e=>{if(!overlay.ready(e.currentTarget))play(false);}} onError={()=>{play(false);overlay.error();}}/>}
        {point.caption&&<span data-look={dir.captions} style={{top:{top:'16%',middle:'50%',bottom:'78%'}[sheet.zone]}}>{point.caption.words}</span>}
      </div>}
    <div className="td-line">
      <button aria-label={playing?'暂停试播':'播放试剪'} disabled={failure||preparing||!src} onClick={()=>play(!playing)}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <input type="range" aria-label="试播进度" min="0" step=".01" max={duration} value={time} onChange={e=>setTime(Number(e.target.value))}/>
      <small>{stamp(duration)}</small>
    </div>
    <small>{point.detail?'静音特写 · '+short(point.detail.path):short(segment.path)} · 试播原声和字幕，构图近似，不含动效与提示音。</small>
  </section>;
}

export function Compare({job,project,choose,bridge}:{bridge:ConsultBridge;job:RecordItem;project:string;choose:(v:'A'|'B')=>void}){
  const [target,setTarget]=React.useState<{at:number;id:number}|null>(null);
  const [problem,report]=React.useState('');
  const plan=job.review?.workshop,dir=job.input.direction;
  if(!plan||!dir)return null;
  const view=plan[plan.selected].probe;
  const open=(at:number)=>setTarget(t=>({at,id:(t?.id??0)+1}));
  return <section className="ws-compare" data-comparison="">
    <div className="td-line"><strong>工作室 · 两版对照</strong>
      <button className="ws-preview" data-open-trial="" onClick={()=>open(0)}><Clapperboard size={14}/>试播 {plan.selected} 版</button>
    </div>
    <div className="ws-pair">{(['A','B'] as const).map(v=>
      <button key={v} data-edition={v} aria-pressed={plan.selected===v} onClick={()=>{
        try{choose(v);report('');}catch(e){report(e instanceof Error?e.message:'切换失败');}
      }}>
        <b>{plan.selected===v&&<Check size={13}/>}{v==='A'?'A 初稿':'B 修订稿'}{plan.recommended===v&&<em>建议</em>}</b>
        <span>{plan[v].flags} 处技术提示</span>
        <small>{plan[v].cues} 组字幕 · {plan[v].overlays.length} 个特写</small>
      </button>)}</div>
    <small>推荐 {plan.recommended} 版。{plan.A.visualRisk!==plan.B.visualRisk?'画面风险时长合计 '+plan.A.visualRisk+' → '+plan.B.visualRisk+' 秒，重叠分别计。':'抽样风险时长相同。'}口播疑点另列。</small>
    {problem&&<p role="alert" className="td-warning">{problem}</p>}
    {target&&<Preview key={target.id} project={project} plan={plan} dir={dir} jump={target.at} close={()=>setTarget(null)}/>}
    <DirectorPanel key={plan.draft} plan={job.review!} open={open} bridge={bridge}/>
    {view?<details className="ws-info" data-probe={view.sampled}><summary>试剪抽帧 · 读取 {view.sampled} 处{view.failed?' · '+view.failed+' 处未读到':''} · {view.issues.length} 项提示</summary>
      <small>按剪后落点读取主片或特写。{view.failed?'未读到 '+view.failed+' 处，请回看。':''}未检查完整合成及音频听感。</small>
      <div className="ws-list">{view.issues.map((q,i)=><button key={i} onClick={()=>open(q.at)}><time>{stamp(q.at)}</time>{q.reason}</button>)}</div>
    </details>:<small>选择已更新，提交前会抽查新的剪辑位置。</small>}
    {plan.changes.length?<details className="ws-info" open><summary>返工记录 · {plan.changes.length} 项</summary>
      <div className="ws-list">{plan.changes.map((c,i)=><button key={i} onClick={()=>open(Math.max(0,c.at-.4))}><time>{stamp(c.at)}</time>{c.reason}</button>)}</div></details>:
      <p className="td-muted">未找到可以安全自动改进的项目，保留初稿。</p>}
    <details className="ws-info"><summary>编导安排 · {plan.beats.length} 个段落</summary>
      <div className="ws-list">{plan.beats.map((b,i)=><button key={i} onClick={()=>open(b.at)}><time>{stamp(b.at)}</time><span>{b.title}<small>{b.reason} · {short(b.path)}</small></span></button>)}</div>
    </details>
    {!!plan.ranked.length&&<details className="ws-info"><summary>特写筛选 · {plan.ranked.length} 段</summary>
      {plan.ranked.map((r,i)=><p key={i}>{short(r.path)} · {stamp(r.start)} · {r.avoid?'建议避开':r.score+' 分'}<small>{r.label} · {r.reason}</small>{r.preferred&&<small>优选 {stamp(r.preferred.start)} – {stamp(r.preferred.end)} · {r.preferred.reason}</small>}</p>)}
    </details>}
    <details className="ws-info"><summary>技能依据 · {plan.guides.length} 项</summary>
      <small>从已绑定的本机技能中读取。只作为检查要点，未运行技能脚本。</small>
      {plan.guides.map(g=><p key={g.name}>{g.title}<small>{g.rule}</small></p>)}
    </details>
    <small>当前选择 {plan.selected} 版{dir.english?' · 字幕在'+zones[plan[plan.selected].zone]:''}。两版共用手选剪口，确认后只追加当前版本。</small>
  </section>;
}
