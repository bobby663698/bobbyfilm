import { historyApi } from 'bobbyfilm/editor-ui/lib/project-history.ts';
import { teamCut, type TeamShot, type TeamSource } from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import { getRoles, loadRoleSkills } from './registry';
import { stages, enabledRole, inspect, validateInputs, type Input, type RecordItem, type Saved, type Entry } from './dispatch';

export type Control = {pause:()=>void;resume:()=>void;stop:()=>void};
export type Context={project:string; folder:string; agent:string; follow:()=>boolean; busy:()=>boolean; report:(r:RecordItem)=>void};
const now=()=>new Date().toISOString();

export function runTeam(input:Input,ctx:Context) {
  const sequence=stages(input.mode,input.role);
  const item:RecordItem={ id:crypto.randomUUID(), project:ctx.project, input, created:now(),updated:now(),steps:[],
    status:'working',total:sequence.length,warnings:[] };
  const save=()=>{item.updated=now();ctx.report(structuredClone(item));};
  let waiting=false,stopped=false,wake:(()=>void)|undefined,writeLock=false;
  const controller=new AbortController();
  const control:Control={
    pause(){if(writeLock||waiting||stopped) return; waiting=true;item.status='paused';save();},
    resume(){if(!waiting||stopped) return;waiting=false;item.status='working';save();wake?.();},
    stop(){if(writeLock) return;stopped=true;controller.abort();wake?.();},
  };
  async function gate(approval=false) {
    if (approval && !stopped) {waiting=true;item.status='approval';save();}
    while(waiting && !stopped) await new Promise<void>(resolve=>{wake=resolve;});
    controller.signal.throwIfAborted();
  }
  const project=encodeURIComponent(ctx.project);
  const saved=async():Promise<Saved>=>{
    const res=await fetch('/api/plugins/film/projects/'+project+'/team-check',{cache:'no-store',signal:controller.signal});
    if(!res.ok) throw Error('无法读取当前工程。请确认已启用影片插件。');
    return res.json();
  };
  const snapshot=async (label:string)=>{
    const got=await historyApi.save(ctx.project,label);
    if(got.ok) return got.body.commit;
    if(got.code==='nothing') return (await historyApi.load(ctx.project,1))?.status.head ?? undefined;
    return undefined;
  };
  const checkSources=(sources:TeamSource[])=>{
    for (const f of input.sources) {
      if(!sources.some(s=>s.path===f.path && s.mtimeMs===f.mtimeMs && s.size===f.size && !s.missing)) throw Error('媒体已变更，请重新选择 '+f.path);
    }
  };
  const execute=async()=>{
    let step:Entry|undefined;
    let shots:TeamShot[]=[];
    try {
      validateInputs(input);
      const bindings=sequence.map(stage=>JSON.stringify(enabledRole(getRoles(),stage)));
      const validateRoles=()=>sequence.forEach((stage,i)=>{
        if (JSON.stringify(enabledRole(getRoles(),stage))!==bindings[i]) throw Error('角色或技能配置已修改，请核对后重新执行。');
      });
      const start=teamCut(ctx.project).state();
      checkSources(start.sources);
      item.before=start.rev;
      save();
      for (const stage of sequence) {
        await gate(stage.action==='append' && input.mode==='plan');
        validateRoles();
        const role=enabledRole(getRoles(),stage);
        step={action:stage.action,name:role.name,started:now(),skills:[]};
        item.steps.push(step);save();
        const pages=await loadRoleSkills(role,ctx.folder,ctx.agent);
        step.skills=pages.map(p=>p.name);
        await gate();
        validateRoles();
        if (stage.action==='brief') {
          step.detail=input.sources.length+' 条视频 · '+(input.english?'本机英文转写和字幕草稿':'按画面与停顿拆镜')+' · 不调用外部生成服务';
        } else if (stage.action==='inventory') {
          checkSources(teamCut(ctx.project).state().sources);
          step.detail='已按项目路径、大小和修改时间核对 '+input.sources.length+' 条素材。未联网核验款号。';
        } else if (stage.action==='scan') {
          checkSources(teamCut(ctx.project).state().sources);
          const response=await fetch('/api/plugins/canvas/projects/'+project+'/auto-shots',{
            method:'POST',headers:{'content-type':'application/json'},signal:controller.signal,
            body:JSON.stringify({paths:input.sources.map(f=>f.path),english:input.english,maxShots:Math.max(16,input.sources.length)}),
          });
          const body=await response.json();
          if(!response.ok || !Array.isArray(body.shots) || !body.shots.length) throw Error(body.error || '没有得到可用的分镜。');
          shots=body.shots;
          item.warnings=Array.isArray(body.warnings)?body.warnings:[];
          item.shots=shots.map(({path,start,end,role})=>({path,start,end,role}));
          step.detail=shots.length+' 个镜头 · '+shots.reduce((n,s)=>n+s.end-s.start,0).toFixed(2)+' 秒 · '+shots.reduce((n,s)=>n+(s.words?.length??0),0)+' 个词时间';
          if(input.english && (!shots.some(s=>s.words?.length) || shots.some(s=>!s.words))) throw Error('未取得完整本机词时间。请检查转写配置或取消英文字幕后再试。');
        } else if (stage.action==='append') {
          const check=()=>{
            if(ctx.busy()) throw Error('对话正在修改工程，请等待结束后再执行。');
            const live=teamCut(ctx.project).state();
            checkSources(live.sources);
            validateRoles();
            if(live.rev!==item.before) throw Error('分析后时间线已更改。请重新分析。');
          };
          check();
          const disk=await saved();
          if(disk.rev!==item.before) throw Error('磁盘版本发生变化，请重新打开时间线核对。');
          await gate();check();
          item.checkpoint=await snapshot('协作前 · '+item.id.slice(0,8));
          if(!item.checkpoint) throw Error('未能建立历史回退点，本次不写入。请检查项目版本记录。');
          await gate();check();
          writeLock=true;item.writing=true;save();
          const result=await teamCut(ctx.project).append({rev:start.rev,shots,sources:input.sources,captions:input.english,follow:ctx.follow()});
          item.written=true; item.at=result.at;item.captions=result.captions;
          step.detail='已追加 '+shots.length+' 段'+(item.captions?'及独立英文字幕草稿':'');
          save();
          item.after=result.rev;
          const changed=await saved();
          if(!result.rev || changed.rev!==result.rev) throw Error('提交后检测到其他编辑，请核对最新版本。');
          inspect(changed,{shots,at:result.at,captions:result.captions,before:start.rev});
          item.version=await snapshot('协作后 · '+item.id.slice(0,8));
          if((await saved()).rev!==item.after) {
            item.version=undefined;
            throw Error('保存版本时检测到其他编辑，请先核对历史。');
          }
          if(!item.version) item.warnings.push('写入后未能保存命名版本，请检查版本历史。');
          if(ctx.follow()) teamCut(ctx.project).seek(result.at);
          item.writing=false;writeLock=false;
        } else if(stage.action==='verify') {
          const state=await saved();
          if(item.written && state.rev!==item.after) throw Error('写入后工程已变化，需重新核对。');
          const verified=inspect(state,item.written?{shots,at:item.at!,captions:item.captions,before:start.rev}:undefined);
          item.after=state.rev;
          step.detail='已独立读取磁盘 · '+verified.clips+' 个片段 / '+verified.captions+' 条字幕轨。仅核对工程结构'+(item.written?'和本次剪口':'')+'，未连续看听。';
        } else {
          step.detail=role.duty+' · 已核对技能，未调用对话模型。';
        }
        step.finished=now();save(); step=undefined;
      }
      await gate();
      item.status='done';
    } catch(e) {
      item.status=stopped?'stopped':'error';
      item.reason=stopped?'已停止，不再执行后续步骤。':e instanceof Error?e.message:'执行失败';
      if(step){step.error=item.reason;step.finished=now();}
    } finally {
      if(item.written && item.status!=='done') item.warnings.push('片段已经写入，请勿重复追加。请先核对时间线或恢复操作前版本。');
      if(item.writing && !item.written) item.warnings.push('写入阶段被中断，请先核对时间线，避免重复添加。');
      item.writing=false;
      save();
    }
  };
  return {control,done:execute()};
}
