import React from 'react';
import {Bookmark, ChevronRight, Check, Play, RotateCcw, ScanLine, Volume2, X} from 'lucide-react';
import {type TeamSource} from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import {defaults,interpret,labelStyle,looks,pace,preference,remember,short,stamp,styleOnly,zones,type Style} from './direction';
import type {RecordItem} from './dispatch';
import type {Review} from './proposal';
import {useTrialMedia} from './use-trial-media';
import './studio.css';

type EditProps={style:Style;set:(style:Style)=>void};
function Note({children}:{children:React.ReactNode}) {
  return <div className="st-note" role="status">{children}</div>;
}
export function readPreference(){
  try{return preference(localStorage);}catch{return null;}
}
export function StyleControls({ready,style,set,sounds,sound,selectSound,writes}:EditProps&{
  ready:boolean|null;sounds:TeamSource[];sound:string;selectSound:(path:string)=>void;writes:boolean
}){
  const [note,setNote]=React.useState('');
  const [saved,setSaved]=React.useState(readPreference);
  React.useEffect(()=>{setSaved(readPreference());setNote('');},[style]);
  function store(v:Style|null){
    try{
      remember(localStorage,v);setSaved(v);if(!v)set(defaults);
      setNote(v?'已记住风格。下次打开项目时应用。':'已清除风格，恢复默认设置。');
    }catch{setNote('本机存储不可用，设置未保存。');}
  }
  return <section className="st-controls">
    <div className="td-line"><strong>编辑风格</strong>
      <button data-style-save="" onClick={()=>store(style)}><Bookmark size={13}/>记住风格</button></div>
    {writes&&<label><input data-confirm-details="" type="checkbox" checked={!!style.confirmDetails}
      onChange={e=>set({...style,confirmDetails:e.target.checked})}/>特写先不勾选，逐处确认后再用</label>}
    <label><input data-team-english="" type="checkbox" checked={style.english}
      onChange={e=>set({...style,english:e.target.checked})}/>本机英文转写{writes?'与字幕草稿':''} · 每条主片 ≤ 15 分钟</label>
    <small className="st-ready" data-local-ready={String(ready)}>{ready===true?'转写配置已连接 · 仅本机':ready===false?'当前未启用本机英文转写':'未能确认本机转写配置'}</small>
    {style.english&&ready===false&&<p className="td-warning">请完全退出应用，使用本机模型启动器重新打开。也可取消转写，继续按画面拆镜。</p>}
    {style.english&&<>
      <div className="st-select"><label>口播剪口<select aria-label="口播剪口" value={style.cleanup} onChange={e=>set({...style,cleanup:e.target.value as Style['cleanup']})}>
        {Object.entries(pace).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        {writes&&<><label>字幕样式<select aria-label="字幕样式" value={style.captions} onChange={e=>set({...style,captions:e.target.value as Style['captions']})}>
          {Object.entries(looks).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
          <label>字幕位置<select aria-label="字幕位置" value={style.zone} onChange={e=>set({...style,zone:e.target.value as Style['zone']})}>
          {Object.entries(zones).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label></>}
      </div>
      {style.cleanup==='tight'&&<p className="td-muted">只预选边界清楚、风险低的重复和填充词。改口与疑似错误保留待听。</p>}
    </>}
    {writes&&<>
      <label><input type="checkbox" data-smart-motion="" checked={style.motion} onChange={e=>set({...style,motion:e.target.checked})}/>字幕轻入场，特写淡入淡出</label>
      <label className="st-sound"><Volume2 size={14}/>提示音
        <select aria-label="提示音" value={sound} onChange={e=>selectSound(e.target.value)}>
          <option value="">{sounds.length?'不添加':'未导入音效'}</option>
          {sounds.map(f=><option key={f.path} value={f.path} disabled={f.missing}>{short(f.path)}</option>)}
        </select>
      </label>
      {sound&&<p className="td-muted">使用所选音频的开头，最多 2 秒，低音量独立成轨。请选有权使用的短音效。</p>}
    </>}
    {saved&&<div className="td-line st-saved"><small>本机偏好 · {labelStyle(saved)}</small>
      <button data-style-reset="" onClick={()=>store(null)}><RotateCcw size={12}/>清除</button></div>}
    {note&&<Note>{note}</Note>}
  </section>;
}

export function Feedback({job,set}:Pick<EditProps,'set'>&{job:RecordItem}){
  const [feedback,write]=React.useState('');
  const [state,note]=React.useState('');
  const base=job.input.direction;
  if(!base||!job.written)return null;
  const parsed=interpret(feedback,styleOnly(base));
  const options=['少剪一点，保留原话','去掉重复口播','字幕加粗','字幕放下方','不要动效'];
  return <details className="td-fold st-feedback"><summary>下次怎么剪</summary>
    <p className="td-muted">从本次设置开始修改。只保存下方风格选项，不改已写入的工程。</p>
    <div className="st-chips">{options.map(s=><button key={s} onClick={()=>{write(s);note('');}}>{s}</button>)}</div>
    <input type="text" value={feedback} maxLength={160} aria-label="风格反馈" onChange={e=>{write(e.target.value);note('');}} placeholder="例如，保留原话，字幕加粗靠上"/>
    <p>{labelStyle(parsed.style)}</p>
    {feedback&&!parsed.hints.length&&<p className="td-muted">未识别到风格要求，请换个说法或调整执行面板的选项。</p>}
    <button data-feedback-save="" disabled={!!feedback&&!parsed.hints.length} onClick={()=>{
      try{remember(localStorage,parsed.style);set(parsed.style);note('已应用到下次剪辑，可在执行面板中清除。');}
      catch{note('保存失败，请检查本机存储。');}
    }}><Bookmark size={13}/>记住这些调整</button>
    {state&&<Note>{state}</Note>}
  </details>;
}

type Clip={path:string;start:number;end:number};
function Preview({part,project,close}:{part:Clip;project:string;close:()=>void}){
  const media=useTrialMedia(project,part.path);
  return <div className="st-preview">
    <div className="td-line"><small>原片 · {short(part.path)} · {stamp(part.start)}</small><button title="关闭回放" onClick={close}><X size={14}/></button></div>
    {media.preparing?<Note>正在准备本机兼容画面…</Note>:media.failed?<Note>原片无法在这里播放，请检查编码和素材路径。</Note>:
    <video controls playsInline preload="metadata" aria-label="原片核对" src={media.url}
      onLoadedMetadata={e=>{const el=e.currentTarget;if(!media.ready(el))return;el.currentTime=Math.max(0,part.start-.8);void el.play().catch(()=>{});}}
      onTimeUpdate={e=>{if(e.currentTarget.currentTime>part.end+.8)e.currentTarget.pause();}}
      onError={media.error}/>}
  </div>;
}

const roleName:Record<string,string>={person:'人物',detail:'密集纹理',other:'亮度异常',context:'环境'};
const kind={filler:'填充',repeat:'重复',restart:'改口'};
export function PlanReview({plan,project,choose}:{plan:Review;project:string;choose?:(kind:'cut'|'match',id:string)=>void}){
  const [part,show]=React.useState<Clip|null>(null);
  const [problem,setProblem]=React.useState('');
  const play=(clip:Clip)=><button className="st-play" aria-label={'回放原片 '+stamp(clip.start)} onClick={()=>show(clip)}><Play size={12}/>原片</button>;
  const toggle=(k:'cut'|'match',id:string)=>{
    try{choose?.(k,id);setProblem('');}catch(e){setProblem(e instanceof Error?e.message:'请重新选择。');}
  };
  return <section className="st-plan" data-smart-review="">
    <div className="td-line"><strong>剪辑方案</strong><span className="td-tag">{plan.duration.toFixed(2)} 秒</span></div>
    <p className="td-muted">{plan.before.toFixed(2)} 秒主片 · 选删 {plan.selected.length} 处 · {plan.matches.filter(m=>!plan.blocked.includes(m.id)).length} 个特写</p>
    {part&&<Preview key={part.path+'-'+part.start} part={part} project={project} close={()=>show(null)}/>}
    {problem&&<p className="td-warning" role="alert">{problem}</p>}
    {!!plan.cuts.length&&<details open className="td-fold"><summary>口播待核 · {plan.cuts.length}</summary>
      {plan.cuts.map(c=><div key={c.id} className="st-item">
        <div className="td-line"><label><input data-cut-id={c.id} type="checkbox" checked={plan.selected.includes(c.id)} disabled={!choose}
          onChange={()=>toggle('cut',c.id)}/>删去{kind[c.kind]} · {stamp(c.start)}</label>{play(c)}</div>
        <p lang="en">{c.excerpt}</p><small>{c.safe?'低风险':'需核听'} · {c.reason} · {(c.end-c.start).toFixed(2)} 秒</small>
      </div>)}
    </details>}
    {!!plan.matches.length&&<details open className="td-fold"><summary>特写落点 · {plan.matches.length}</summary>
      {plan.matches.map(m=><div key={m.id} className="st-item">
        <div className="td-line"><label><input data-match-id={m.id} type="checkbox" checked={!plan.blocked.includes(m.id)} disabled={!choose}
          onChange={()=>toggle('match',m.id)}/>{stamp(m.at)} · {m.label}</label>{play(m)}</div>
        <small>{short(m.path)} · {m.reason}</small>
      </div>)}
    </details>}
    {!!plan.topics.length&&<details className="td-fold" data-topic-list=""><summary>口播与素材线索 · {plan.topics.length}</summary>
      {plan.topics.slice(0,60).map((t,i)=><p key={i}>{stamp(t.at)} · {t.label}<br/><small>{short(t.path)} · {t.basis}</small></p>)}
      <small>仅供选镜，不能据此确认商品身份。</small>
    </details>}
    <details className="td-fold"><summary>源镜头检测 · {plan.sources.length} 段</summary>
      {plan.sources.map((s,i)=>{
        const ev=s.evidence;
        return <div key={i} className="st-item">
          <div className="td-line"><strong>{stamp(s.start)} · {roleName[s.role]??s.role}</strong>{play(s)}</div>
          <small>{short(s.path)} · {stamp(s.start)} – {stamp(s.end)}</small>
          {ev&&<>
            <p>人脸 {Math.round(ev.faceRatio*100)}% · 变化 {ev.motion.toFixed(1)} · 亮度 {Math.round(ev.brightness)}</p>
            <small>{ev.samples} 帧抽样 · 建议字幕在{zones[ev.captionZone]} · {ev.audio?'有音轨':'无声轨'}
            {Number.isFinite(ev.peakDb)?' · 峰值 '+ev.peakDb+' dBFS':''}{Number.isFinite(ev.offsetMs)?' · 流起点差 '+ev.offsetMs+' ms':''}</small>
            {ev.reference&&<p>局部相似 · {short(ev.reference.path)} · {stamp(ev.reference.at)}，请核对是否同件。</p>}
          </>}
        </div>;
      })}
    </details>
    {!!plan.issues.length&&<details className="td-fold"><summary>画面与声音复查 · {plan.issues.length}</summary>
      {plan.issues.map((i,k)=><div key={k} className="td-line"><small>{stamp(i.at)} · {i.message}</small>
        {play({path:i.path,start:i.at,end:i.at+1})}</div>)}
    </details>}
  </section>;
}

export function Findings({job,jump}:{job:RecordItem;jump:(at:number)=>void}){
  const s=job.summary;
  if(!s)return null;
  return <section className="st-findings" data-smart-findings="">
    {job.written&&<p><Check size={13}/>选删 {s.removed} 处 · 缩短 {s.seconds.toFixed(2)} 秒 · 特写 {s.overlays} 个{s.audio?' · 独立音效':''}</p>}
    <details className="td-fold"><summary><ScanLine size={14}/> 技术复查 · {s.issues.length} 个提示</summary>
      <p className="td-muted">读取 {s.checked} 条字幕。抽样提示可能误报，流起点差无法判断口型同步。</p>
      {s.issues.map((i,k)=><button key={k} className="st-issue" disabled={i.timeline==null||!job.after}
        onClick={()=>{if(i.timeline!=null)jump(i.timeline);}} title={short(i.path)}>
          <span>{stamp(i.timeline??i.at)}{i.timeline==null?' 源':''}</span><span>{i.message}</span><ChevronRight size={13}/></button>)}
    </details>
  </section>;
}
