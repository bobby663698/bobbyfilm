import { historyApi } from 'bobbyfilm/editor-ui/lib/project-history.ts';
import { teamCut, type TeamSource } from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import { getRoles, loadRoleSkills } from './registry';
import { directionStages, directionOf, intentConflict, zones, looks } from './direction';
import { verifyLayers, projectIssues, inspectCaptions } from './quality';
import { analyzeStory, matchDetails, type StoryShot } from './story';
import { propose, detailKey, partition, explain, type Review, type Issue } from './proposal';
import { enabledRole, inspect, validateInputs, type Input, type RecordItem, type Saved, type Entry } from './dispatch';

import {readGuides,formats,type Guide} from './studio-profile';
import {workshop,measureDraft,buildOutline} from './workshop';
import {probePlan} from './frame-probe';
import type {Sheet} from './workshop';
import {rankDetails} from './vision-plan';
import {consult,specialties} from './consult';
import {editTrace} from './edit-learning';

export type Control = {pause:()=>void;resume:()=>void;stop:()=>void;choose:(type:'cut'|'match'|'edition',id:string)=>void};
export type Context={project:string; folder:string; agent:string; follow:()=>boolean; busy:()=>boolean; report:(r:RecordItem)=>void};
const now=()=>new Date().toISOString();

export function runTeam(input:Input,ctx:Context) {
  const sequence=directionStages(input);
  let source:StoryShot[]=[];
  let shots:StoryShot[]=[];
  let overlays:Review['matches']=[];
  let scanWarnings:string[]=[];
  const probes=new Map<string,Awaited<ReturnType<typeof probePlan>>>();
  const signature=(sheet:Sheet)=>JSON.stringify([sheet.zone,sheet.shots.map(s=>[s.path,s.start,s.end]),sheet.overlays.map(s=>[s.path,s.start,s.end,s.at])]);
  const probe=async(sheet:Sheet)=>{
    const key=signature(sheet);
    if(!probes.has(key)){
      const cut=teamCut(ctx.project);
      const result=await probePlan(sheet,path=>cut.preview(path),controller.signal,cut.state().stage,cut.preparePreview);
      probes.set(key,result);
    }
    return probes.get(key)!;
  };
  const skills=new Map<string,Guide>();
  const pagesByRole=new Map<string,string>();
  let repairCaptions=false;
  const checkedSeats=new Set<string>();
  let approved=new Set<string>();
  let guardRoles=()=>{};
  let initialCuts:string[]|undefined;
  let initial:ReturnType<typeof propose>|undefined;
  const replan=(selected?:string[],blocked:string[]=[],edition?:'A'|'B',granted=approved)=>{
    const direction=directionOf(input);
    const next=input.studio?workshop(source,direction,input.studio,[...skills.values()],selected,blocked,edition,granted)
      :propose(source,direction,selected,blocked,granted);
    shots=next.shots;overlays=next.overlays;
    const plan=next.review;
    item.review=plan;
    item.shots=shots.map(({path,start,end,role})=>({path,start,end,role}));
    item.warnings=[...scanWarnings,...explain(plan,direction)];
    if(plan.workshop){
      const w=plan.workshop;
      for(const sheet of [w.A,w.B])sheet.probe=probes.get(signature(sheet));
      if(w.B.probe&&w.A.probe&&(w.B.probe.failed>w.A.probe.failed||w.B.probe.issues.length>w.A.probe.issues.length)){
        w.recommended='A';
        if(!edition&&w.selected==='B'){replan(selected,blocked,'A');return;}
        item.warnings.push('修订稿的抽帧提示或未读取点增加，建议对照初稿。');
      }
      w.draft=crypto.randomUUID();
      for(const seat of input.studio?.advisors??[]){
        if(!checkedSeats.has(seat.role))continue;
        const role=enabledRole(getRoles(),{role:seat.role,action:'consult'});
        const note=consult(plan,seat,role);
        w.opinions.push(note);
        const step=item.steps.find(s=>s.action==='consult'&&s.name===role.name);
        if(step)step.detail=specialties[seat.focus]+' · '+note.note+' 只读建议，未调用对话模型。';
      }
      repairCaptions=w[w.selected].repair;
      initialCuts??=[...plan.selected];
      item.learning=editTrace(plan,initialCuts);
      item.edition={selected:w.selected,before:w.A.flags,after:w.B.flags,changed:w.changes.length,samples:w.samples,bound:w.guides.length};
      item.warnings.push(...w.warnings);
      const revision=item.steps.find(s=>s.action==='revise');
      if(revision)revision.detail='修订稿 · '+w.changes.length+' 项调整，保留主轨原词及源时间。';
      const compare=item.steps.find(s=>s.action==='compare');
      if(compare)compare.detail='初稿 '+w.A.flags+' 处提示，修订稿 '+w.B.flags+' 处提示。选择 '+w.selected+' 版。';
    }
    item.summary={removed:plan.selected.length,seconds:Math.max(0,plan.before-plan.duration),
      overlays:overlays.length,zone:direction.english?zones[plan.zone]:'无字幕',audio:!!direction.sound,
      checked:0,issues:plan.issues.map(i=>({...i,timeline:undefined}))};
    const decision=item.steps.find(s=>s.action==='decide');
    if(decision)decision.detail=shots.length+' 段 · '+plan.duration.toFixed(2)+' 秒 · '+overlays.length+' 个特写'+
      (direction.english?' · '+looks[direction.captions]+'字幕 / '+zones[plan.zone]:'')+(direction.sound?' · 1 条音效':'');
  };
  const item:RecordItem={ id:crypto.randomUUID(), project:ctx.project, input, created:now(),updated:now(),steps:[],
    status:'working',total:sequence.length,warnings:[] };
  const save=()=>{item.updated=now();ctx.report(structuredClone(item));};
  let waiting=false,stopped=false,wake:(()=>void)|undefined,writeLock=false;
  const controller=new AbortController();
  const control:Control={
    pause(){if(writeLock||waiting||stopped) return; waiting=true;item.status='paused';save();},
    resume(){if(!waiting||stopped) return;waiting=false;item.status='working';save();wake?.();},
    choose(type,id){
      const v=item.review;
      if(stopped||!waiting||item.status!=='approval'||!v)return;
      try{guardRoles();}catch(e){
        controller.abort(e);waiting=false;wake?.();return;
      }
      const toggle=(ids:string[])=>ids.includes(id)?ids.filter(k=>k!==id):[...ids,id];
      if(type==='edition'&&v.workshop&&(id==='A'||id==='B'))replan(v.selected,v.blocked,id);
      else if(type==='cut'&&v.cuts.some(c=>c.id===id))replan(toggle(v.selected),v.blocked,v.workshop?.selected);
      else if(type==='match'){
        const m=v.matches.find(m=>m.id===id);
        if(!m)return;
        const next=new Set(approved);
        if(v.blocked.includes(id))next.add(detailKey(m));
        else next.delete(detailKey(m));
        replan(v.selected,toggle(v.blocked),v.workshop?.selected,next);
        approved=next;
      }
      save();
    },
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
  const scan=async(paths:string[],english=false,details:string[]=[])=>{
    const res=await fetch('/api/plugins/canvas/projects/'+project+'/auto-shots',{
      method:'POST',headers:{'content-type':'application/json'},signal:controller.signal,
      body:JSON.stringify({paths,english,preserveGaps:true,evidence:true,visualDirector:!!input.studio,silentPaths:details,maxShots:Math.max(16,paths.length)}),
    });
    const data=await res.json();
    if(!res.ok || !Array.isArray(data.shots)||!data.shots.length)throw Error(data.error||'没有得到可用的分镜。');
    const found=data.shots as StoryShot[];
    if(found.some(s=>!paths.includes(s.path)||!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.end<=s.start)
      ||paths.some(p=>!found.some(s=>s.path===p)))throw Error('分析结果与所选素材不符，请重新分析。');
    return {found,warnings:(Array.isArray(data.warnings)?data.warnings:[]) as string[]};
  };
  let writtenVtt:string|undefined;
  const checkVtt=async(src:string,expected?:{shots:StoryShot[];at:number})=>{
    const res=await fetch('/api/plugins/film/projects/'+project+'/caption-tracks/file?src='+encodeURIComponent(src),
      {cache:'no-store',signal:controller.signal});
    if(!res.ok)throw Error('无法读取字幕文件，请检查字幕轨。');
    const text=(await res.json()).text;
    if(expected){
      if(writtenVtt!==undefined&&text!==writtenVtt) throw Error('写入后字幕文件已被修改，请重新审核。');
      writtenVtt=text;
    }
    return inspectCaptions({src,text},expected);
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

    try {
      const conflict=intentConflict(input);
      if(conflict)throw Error(conflict);
      validateInputs(input);
      if(input.studio&&!input.direction)throw Error('缺少工作室设置。');
      const direction=directionOf(input);
      const bindings=sequence.map(stage=>JSON.stringify(enabledRole(getRoles(),stage)));
      const validateRoles=()=>sequence.forEach((stage,i)=>{
        if (JSON.stringify(enabledRole(getRoles(),stage))!==bindings[i]) throw Error('角色或技能配置已修改，请核对后重新执行。');
      });
      guardRoles=validateRoles;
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
        if(input.studio){
          const text=JSON.stringify(pages);
          if(pagesByRole.has(role.id)&&pagesByRole.get(role.id)!==text)throw Error('技能内容在分析期间发生变化，请重新分析。');
          pagesByRole.set(role.id,text);
          if(stage.action!=='consult')for(const guide of readGuides(pages))skills.set(guide.name,guide);
        }
        await gate();
        validateRoles();
        if (stage.action==='brief') {
          step.detail=(input.sources.length-direction.details.length)+' 条主片 · '+direction.details.length+' 条特写 · '+
            (input.english?'英文转写':'画面与停顿')+' · 已分配 '+new Set(sequence.map(s=>s.role)).size+' 个本机角色'+
            (input.studio?' · '+formats[input.studio.format]+(input.studio.reference?' · 参考 '+input.studio.reference.slice(0,8):''):'');
        } else if (stage.action==='inventory') {
          checkSources(teamCut(ctx.project).state().sources);
          step.detail='已按项目路径、大小和修改时间核对 '+input.sources.length+' 条素材。未联网核验款号。';
        } else if (stage.action==='scan') {
          checkSources(teamCut(ctx.project).state().sources);
          const result=await scan(input.sources.map(f=>f.path),input.english,direction.details);
          validateRoles();checkSources(teamCut(ctx.project).state().sources);
          source=result.found;
          const {main}=partition(source,direction);
          scanWarnings=result.warnings;
          item.warnings=scanWarnings;
          shots=main;
          item.shots=shots.map(({path,start,end,role})=>({path,start,end,role}));
          step.detail=source.length+' 个源镜头 · '+source.reduce((n,s)=>n+(s.evidence?.samples??0),0)+' 次画面采样 · '+
            main.reduce((n,s)=>n+(s.words?.length??0),0)+' 个词时间';
          if(input.english && (!main.some(s=>s.words?.length) || main.some(s=>!s.words))) throw Error('未取得完整主片词时间。请检查转写配置，或将无声视频标为特写。');
        } else if(stage.action==='outline'&&input.studio){
          const plan=buildOutline(source,direction,input.studio,[...skills.values()]);
          step.detail=plan.beats.length+' 个段落 · '+(plan.reordered?'建议重排独立无声镜头':'保留原顺序');
        } else if(stage.action==='screen'){
          const {ranked}=rankDetails(source,direction.details,direction.tags);
          step.detail='按抽样检查 '+source.length+' 个源镜头，'+ranked.filter(r=>r.avoid).length+' 个候选建议避开。';
        } else if(stage.action==='draft'){
          initial=propose(source,direction);
          step.detail='初稿 · '+initial.shots.length+' 段 · '+initial.review.duration.toFixed(2)+' 秒。未改动工程。';
        } else if(stage.action==='critique'&&initial){
          const checks=measureDraft(initial,direction);
          const view=await probe(checks);
          step.detail=checks.cues+' 条字幕 · '+checks.flags+' 处技术提示 · 试剪抽帧 '+view.sampled+' 处，已交回剪辑包装部。';
        } else if(stage.action==='revise'){
          replan();
        } else if(stage.action==='compare'&&item.review?.workshop){
          const w=item.review.workshop;
          await probe(w.B);
          const chosen=w[w.selected];
          const result=measureDraft({shots,review:item.review,overlays},direction,chosen.repair);
          if(chosen.flags!==result.flags||result.cues!==chosen.cues||chosen.duration!==result.duration)
            throw Error('复查版本与预期不符，请重新分析。');
          step.detail='初稿 '+w.A.flags+' 处提示，修订稿 '+w.B.flags+' 处提示。推荐 '+w.recommended+' 版。';
        } else if(stage.action==='speech'){
          const notes=analyzeStory(shots,direction.tags);
          step.detail=notes.cuts.length+' 处口播候选 · '+notes.topics.length+' 条内容线索。来源为转写或素材标注。';
        } else if(stage.action==='match'){
          const {main,details}=partition(source,direction);
          const suggestions=matchDetails(main,details,direction.tags);
          step.detail='初选 '+suggestions.length+' 处同款特写。每次删改口播后重算落点。';
        } else if(stage.action==='consult'){
          const seat=input.studio?.advisors?.find(a=>a.role===role.id);
          if(!seat||!item.review?.workshop)throw Error('请重新核对试剪方案和顾问。');
          const result=consult(item.review,seat,role);
          checkedSeats.add(role.id);
          step.detail=specialties[seat.focus]+' · '+result.note+' 只读建议，未调用对话模型。';
        } else if(stage.action==='decide'){
          replan();
        } else if (stage.action==='append') {
          if(input.studio){
            if(!item.edition||!item.review?.workshop)throw Error('请先生成并复核工作室方案。');
            const w=item.review.workshop;
            const sheet=w[w.selected];
            const previous=sheet.probe;
            const view=await probe(sheet);
            sheet.probe=view;
            if(view.failed)item.warnings.push(view.failed+' 个试剪抽样点未能解码，需人工回放。');
            if(view.issues.length)item.warnings.push(...view.issues.map(i=>'新增片段内 '+i.at.toFixed(2)+' 秒 · '+i.reason));
            if(!previous&&view.issues.length&&input.mode==='plan'){
              item.warnings.push('手选后的画面有新提示，请再次核对。');
              await gate(true);
              if(item.review.workshop?.[item.review.workshop.selected]!==sheet)throw Error('二次确认期间发生修改，请重新生成方案。');
            }
            for(const [id,original] of pagesByRole){
              const role=getRoles().find(r=>r.id===id);
              if(!role||JSON.stringify(await loadRoleSkills(role,ctx.folder,ctx.agent))!==original)
                throw Error('技能已变更，请重新分析。');
              await gate();
            }
          }
          const check=()=>{
            if(ctx.busy()) throw Error('对话正在修改工程，请等待结束后再执行。');
            const live=teamCut(ctx.project).state();
            checkSources(live.sources);
            if(direction.sound&&!(live.sounds??[]).some(s=>s.path===direction.sound?.path&&s.size===direction.sound.size&&
              s.mtimeMs===direction.sound.mtimeMs&&!s.missing))throw Error('音效文件已更改，请重新选择。');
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
          const result=await teamCut(ctx.project).append({rev:start.rev,shots,sources:input.sources,captions:input.english,follow:ctx.follow(),
            ...(item.review&&{overlays:overlays.map(({path,start,end,at})=>({path,start,end,at})),
              soundSource:direction.sound,styling:{captions:direction.captions,zone:item.review.zone,motion:direction.motion,sound:direction.sound?.path,...(input.studio&&{repairCaptions})}})});
          item.written=true; item.at=result.at;item.captions=result.captions;
          step.detail='已追加 '+shots.length+' 段'+(item.captions?'及独立英文字幕草稿':'');
          save();
          item.after=result.rev;
          const changed=await saved();
          if(!result.rev || changed.rev!==result.rev) throw Error('提交后检测到其他编辑，请核对最新版本。');
          inspect(changed,{shots,at:result.at,captions:result.captions,before:start.rev});
          if(input.english&&!result.captions)throw Error('写入结果未包含字幕轨，请核对工程。');
          verifyLayers(changed,result.at,overlays,direction.sound?.path,shots,direction.motion);
          item.version=await snapshot('协作后 · '+item.id.slice(0,8));
          if((await saved()).rev!==item.after) {
            item.version=undefined;
            throw Error('保存版本时检测到其他编辑，请先核对历史。');
          }
          if(!item.version) item.warnings.push('写入后未能保存命名版本，请检查版本历史。');
          if(ctx.follow()&&!ctx.busy()) teamCut(ctx.project).seek(result.at);
          if(item.summary&&item.review){
            item.summary.issues=item.review.issues.map(i=>({...i,timeline:i.timeline==null?undefined:i.timeline+result.at}));
            if(result.captions) {
              const check=await checkVtt(result.captions,{shots,at:result.at});
              item.summary.checked=check.count;item.summary.issues.push(...check.issues);
            }
          }
          item.writing=false;writeLock=false;
        } else if(stage.action==='verify') {
          const state=await saved();
          if(item.written && state.rev!==item.after) throw Error('写入后工程已变化，需重新核对。');
          const verified=inspect(state,item.written?{shots,at:item.at!,captions:item.captions,before:start.rev}:undefined);
          if(item.written){
            verifyLayers(state,item.at!,overlays,direction.sound?.path,shots,direction.motion);
            if(item.captions&&item.summary&&item.review) {
              const checked=await checkVtt(item.captions,{shots,at:item.at!});
              const comparison=item.review.workshop;
              if(comparison&&comparison[comparison.selected].cues!==checked.count)throw Error('落盘字幕数量与工作室预览不符，请核对。');
              item.summary.checked=checked.count;
              item.summary.issues=[...item.review.issues.map(i=>({...i,timeline:i.timeline==null?undefined:i.timeline+item.at!})),...checked.issues];
            }
          }else{
            const issues:Issue[]=[];
            let checked=0;
            const files=new Set(state.tracks.flatMap(t=>t.clips.map(c=>c.src)));
            const candidates=start.sources.filter(f=>files.has(f.path)&&!f.missing);
            if(candidates.length>32)item.warnings.push('仅抽样前 32 条工程视频。');
            if(candidates.length){
              const paths=candidates.slice(0,32).map(f=>f.path);
              const result=await scan(paths);
              validateRoles();
              issues.push(...projectIssues(state,result.found));
              item.warnings.push(...result.warnings);
              item.warnings.push('抽样已上轨的 '+paths.length+' 条视频，未逐帧渲染检查。');
            }else item.warnings.push('当前没有可抽样的工程视频。');
            for(const t of state.tracks.filter(t=>t.captions&&!t.hidden).slice(0,16)){
              await gate();validateRoles();
              try{
                const file=await checkVtt(t.captions!);
                checked+=file.count;issues.push(...file.issues);
              }catch{
                controller.signal.throwIfAborted();
                issues.push({path:t.captions!,at:0,code:'unreadable',message:'字幕轨无法读取。'});
              }
            }
            if(state.tracks.filter(t=>t.captions&&!t.hidden).length>16)item.warnings.push('仅检查前 16 条可见字幕轨。');
            item.summary={removed:0,seconds:0,overlays:0,zone:'已有轨道',audio:false,checked,issues:issues.slice(0,120)};
          }
          if(state.rev!==(await saved()).rev||(!item.written&&state.rev!==start.rev)) throw Error('审核期间工程已改变，请重新审核。');
          item.after=state.rev;
          step.detail='磁盘复查 · '+verified.clips+' 个片段 / '+verified.captions+' 条字幕轨 · '+
            (item.summary?.checked??0)+' 条字幕 · '+(item.summary?.issues.length??0)+' 个复查点。未连续看听。';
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
