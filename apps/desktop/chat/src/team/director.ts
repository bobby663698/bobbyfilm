import {analyzeStory, type StoryShot} from './story.ts';
import {endsSpeech,isConclusion,newThought} from './speech-intelligence.ts';
import type {Format} from './studio-profile.ts';

type Word=NonNullable<StoryShot['words']>[number];
type Topic=ReturnType<typeof analyzeStory>['topics'][number];
type Kind='hook'|'context'|'detail'|'action'|'compare'|'turn'|'close'|'body';
type Cue={kind:Kind; reason:string};
export type Beat=Cue & {title:string;path:string;start:number;end:number;at:number};
export type Outline={shots:StoryShot[];beats:Beat[];warnings:string[];reordered:boolean};

const titles:Record<Kind,string>={
  hook:'开场问题',context:'交代背景',detail:'核对细节',action:'人物行动',
  compare:'对比依据',turn:'转折与条件',close:'结尾落点',body:'保留上下文'
};
const subject:Record<Format,string>={
  talk:'解释观点',product:'展示全貌',vlog:'交代目标',compare:'介绍选项'
};
// Only independently labelled, silent files are eligible. No position in this
// table alone makes an ordinary shot evidence of an opening or conclusion.
const order:Record<Format,Kind[]>={
  talk:['hook','context','action','detail','compare','turn','close'],
  product:['hook','context','detail','action','compare','turn','close'],
  vlog:['hook','context','action','turn','detail','compare','close'],
  compare:['hook','context','compare','detail','action','turn','close']
};
const markers:[Kind,RegExp][]=[
  ['hook', /开头|开场|提问|问题|顾虑|片头|\b(?:hook|intro|question|opener)\b/],
  ['context',/整体|全貌|全景|背景|场景|外观|出发|目的|目标|选项|正面|\b(?:overview|exterior|wide|context|setting|goal|option)\b/],
  ['close',/结尾|结论|结果|收尾|最终选择|片尾|落点|\b(?:end|outro|result|finale?|closing shot|ending|conclusion|choice)\b/],
  ['turn',/转折|变化|反差|限制|\b(?:turning point|change|twist|caveat)\b/],
  ['compare',/对比|比较|并排|\b(?:comparison|compare|versus|vs|side by side)\b/],
  ['action',/动作|行动|进店|走进|开箱|挑选|演示|试穿|出门|\b(?:action|walk|walking|arrive|demo|unboxing|unbox|trying on)\b/],
  ['detail',/特写|细节|证据|近景|材质|\b(?:details?|evidence|close ?up|macro)\b/]
];
const actionLabels=new Set(['打开','合上','上身展示','收纳展示','翻转']);
const clean=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
const ms=(s:number)=>Math.round(s*1000)/1000;
const labelsOf=(topics:Topic[])=>topics.filter(t=>!t.label.startsWith('款式候选'));
const uncertain=/否定|未确认|不确定|缺少|不是|不含|不要|别用|待定|禁止|请勿|不能|无此|\b(?:no|never|not|missing|without|unknown|exclude)\b|n['’]t\b/;
const chronology=/原顺序|原次序|顺序不变|不调序|不重排|不排序|保持顺序|之前|之后|按顺序|\b(?:before|after|keep order|sequence)\b/;
const code=/#[\p{L}\d_-]+/gu;
type Label={cue?:Cue;risk:boolean;ids:string[]};
function classify(shot:StoryShot,tags:Record<string,string>,topics:Topic[]):Label{
  const tag=(Object.hasOwn(tags,shot.path)?tags[shot.path]:'')??'';
  const raw=tag.normalize('NFKC').toLowerCase();
  const ids=Array.from(raw.matchAll(code),m=>m[0]);
  const file=shot.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/,'');
  const signals=[{text:clean(raw.replace(code,'')),source:'素材标签'},{text:clean(file),source:'文件名'}];
  const risk=signals.some(s=>uncertain.test(s.text)||chronology.test(s.text));
  if(risk)return {risk,ids};
  let cue:Cue|undefined;
  for(const {text,source} of signals){
    const kinds=markers.filter(([,pattern])=>pattern.test(text)).map(([kind])=>kind);
    const named=labelsOf(topics).filter(t=>t.basis.startsWith(source));
    if(kinds.length>1)return {risk:true,ids};
    // A concrete action can mention its object, e.g. "打开拉链".
    const action=named.find(t=>actionLabels.has(t.label));
    const kind=kinds[0]??(action?'action':named.length?'detail':undefined);
    if(kind){
      const feature=kind==='action'?action:named.find(t=>!actionLabels.has(t.label));
      const hint=feature&&['action','detail'].includes(kind)?feature.label:titles[kind];
      if(cue && cue.kind!==kind)return {risk:true,ids};
      cue??={kind,reason:source+'提示「'+hint+'」，请核对实际画面。'};
    }
  }
  return {risk,ids,cue};
}

function picture(s:StoryShot,label:Label):Cue{
  if(label.risk)return {kind:'body',reason:'标签或文件名存在限定和冲突，先核对原片。'};
  if(label.cue)return label.cue;
  const e=s.evidence;
  if(e && e.samples>0){
    if(e.faceRatio>=.2 && e.motion>=6)
      return {kind:'action',reason:'抽样中有人脸且画面变化较大，请确认人物动作和目的。'};
    if(e.texture>.13)return {kind:'detail',reason:'抽样中纹理较密，请核实能否看清商品细节。'};
    if(e.faceRatio>=.2)return {kind:'context',reason:'部分抽样帧出现人脸，请核实人物与主题的关系。'};
  }
  return {kind:'body',reason:'线索不足，沿用原镜头顺序。'};
}

function spoken(words:Word[],features:Topic[],format:Format):Cue{
  const line=clean(words.map(w=>w.token).join(' '));
  const question=/[?？]|^(?:how|why|what|where|when|who|which|can you|do you|is it|should i)\b/.test(line);
  const turn=/\b(?:but|however|although|yet|except|instead|unless|even though|on the other hand)\b|但是|不过|然而|可是/.test(line);
  const denial=uncertain.test(line)||/\b(?:cannot|neither|none|nothing|absent|lacks?|doesnt|dont|isnt|cant|wont)\b|没有|并非/.test(line);
  const guarded=denial||/\d|[$€£¥%]|\b(?:only|if|depending|maybe|probably|might|limited|price|costs?|dollars?|sorry|i mean|i meant|correction|scratch that)\b|可能|只限|改口/.test(line);
  const finish=(kind:Kind,reason:string):Cue=>({kind,reason:reason+(guarded?' 含否定、报价或限定线索，需连同上下文核听。':'')});
  if(question)return finish('hook','转写含问句，请检查后文是否回答了这个问题。');
  if(turn||denial)return finish('turn','口播存在转折或否定，保留前后的完整说明。');
  if(isConclusion(line)||/最后决定|我选|总之|结论|所以我/.test(line))
    return finish('close',format==='compare'?'转写出现选择或推荐，请核对适用条件。':'转写出现总结或决定，请核对是否回应开头。');
  if(/\b(?:compare[d]?|versus|vs|different from|both|(?:more|less|larger|bigger|smaller|lighter|heavier|better|worse|cheaper|shorter|longer) than)\b|对比|相比|两款/.test(line))
    return finish('compare','转写含比较线索，请核对两个对象和比较维度。');
  const named=labelsOf(features);
  const action=named.find(t=>actionLabels.has(t.label));
  const detail=named.find(t=>!actionLabels.has(t.label));
  if(!guarded&&detail&&(!action||format!=='vlog'))
    return finish('detail','转写提及「'+detail.label+'」，请核实同一件实物的对应画面。');
  if(!guarded&&(action||/\b(?:walked|entered|visited|tried on|picked up|unboxed|arrived|went to)\b|走进|进店|试穿|开箱/.test(line)))
    return finish('action','转写有'+(action?'「'+action.label+'」':'行动')+'线索，请确认画面包含相应动作。');
  if(/\b(?:today|looking for|my goal|here is|let me show)\b|今天|目标|这次/.test(line))
    return finish('context','转写引出主题或目的，请保留对象和场景。');
  return finish('body','保留这段说明的完整意思。');
}

// A speech sentence can span two cuts in one source. Use the whole sentence to
// interpret a negation; every review link still points at just one source range.
function outline(shots:StoryShot[],labels:Map<string,Label>,topics:Topic[],format:Format):Beat[]{
  const beats:Beat[]=[];
  const byWord=new Map<string,Map<number,Topic[]>>();
  for(const t of topics){
    if(!t.basis.startsWith('口播'))continue;
    const file=byWord.get(t.path)??new Map<number,Topic[]>();
    const features=file.get(t.at)??[];
    features.push(t);
    file.set(t.at,features);byWord.set(t.path,file);
  }
  const sentence:{shot:StoryShot;at:number;words:Word[]}[]=[];
  function add(s:StoryShot,at:number,start:number,end:number,cue:Cue){
    const title=cue.kind==='context'?subject[format]:titles[cue.kind];
    beats.push({...cue,title,path:s.path,start,end,at:ms(at+start-s.start)});
  }
  function flush(){
    if(!sentence.length)return;
    const words=sentence.flatMap(p=>p.words);
    const file=byWord.get(sentence[0].shot.path);
    const features=words.flatMap(w=>file?.get(w.start)??[]);
    const cue=spoken(words,features,format);
    for(const p of sentence){
      const start=p.words[0].start, end=p.words.at(-1)!.end;
      add(p.shot,p.at,start<end?start:p.shot.start,start<end?end:p.shot.end,cue);
    }
    sentence.length=0;
  }
  let at=0;
  for (const s of shots){
    if(sentence[0]?.shot.path!==s.path)flush();
    // A silent shot during a sentence need not end the speaker's thought.
    if(!s.words?.length)add(s,at,s.start,s.end,picture(s,labels.get(s.path)!));
    for(const word of s.words??[]){
      const group=sentence.at(-1);
      if(group?.shot===s&&group.words.length&&newThought(group.words.at(-1)!,word,group.words.length))flush();
      if(sentence.at(-1)?.shot!==s)sentence.push({shot:s,at,words:[]});
      sentence.at(-1)!.words.push(word);
      if(endsSpeech(word.token))flush();
    }
    at+=s.end-s.start;
  }
  flush();
  return beats.sort((a,b)=>a.at-b.at);
}

function arrangeFiles(shots:StoryShot[],labels:Map<string,Label>,topics:Topic[],format:Format,warnings:string[]){
  const keep=(reason:string)=>{ warnings.push(reason+'，保留所有素材原顺序。');return shots; };
  if(shots.some(s=>s.words?.length||s.evidence?.audio!==false))
    return keep('主片含音轨、口播或声音状态未知');
  const files=new Map<string,StoryShot[]>();
  let previous:StoryShot|undefined;
  for(const shot of shots){
    const e=shot.evidence!;
    if(!Number.isInteger(e.samples)||e.samples<1||
      ![e.faceRatio,e.motion,e.texture,e.brightness,e.sharpness].every(Number.isFinite)||
      !Array.isArray(e.issues)||e.issues.some(i=>!['caption-risk','face-caption'].includes(i.code)))
      return keep('画面采样不足或存在风险');
    const group=files.get(shot.path)??[];
    if(group.length && (previous?.path!==shot.path||shot.start<previous.end))
      return keep('同源素材存在交错或重叠');
    group.push(shot);files.set(shot.path,group);
    previous=shot;
  }
  const entries=Array.from(labels.values());
  if(new Set(topics.filter(t=>t.label.startsWith('款式候选')).map(t=>t.label)).size>1)
    return keep('存在不同款式线索');
  if(entries.some(l=>l.risk||!l.cue))return keep('有素材缺少明确用途，或标签存在冲突');
  if(new Set(entries.flatMap(l=>l.ids)).size>1||
     entries.some(l=>l.ids.length)&&entries.some(l=>!l.ids.length))return keep('实物编号不同或不齐');
  // Stable ties keep the user's order within a phase and every cut of a source.
  const rank=(path:string)=>order[format].indexOf(labels.get(path)!.cue!.kind);
  return Array.from(files).sort(([a],[b])=>rank(a)-rank(b)).flatMap(([,group])=>group);
}

export function direct(shots:StoryShot[],tags:Record<string,string>,format:Format,arrange:boolean):Outline{
  if(!Object.hasOwn(order,format)||!Array.isArray(shots)||!shots.length||shots.length>64||!tags||typeof tags!=='object')
    throw Error('请确认编导类型和主片数量。');
  for(const s of shots){
    if(!s||typeof s.path!=='string'||!s.path.trim()||(Object.hasOwn(tags,s.path)&&typeof tags[s.path]!=='string')||
      !Number.isFinite(s.start)||!Number.isFinite(s.end)||
      s.start<0||s.start>=s.end||!Number.isSafeInteger(Math.round(s.end*1000))||
      (s.words!=null&&(!Array.isArray(s.words)||s.words.some((w,i,all)=>!w||typeof w.token!=='string'||
        !Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<s.start||w.end>s.end||
        w.start>w.end||(i>0&&all[i-1].start>w.start)))))
      throw Error('主片或口播时间无效，请重新分析。');
  }
  const {topics}=analyzeStory(shots,tags);
  const labels=new Map<string,Label>();
  for(const s of shots)if(!labels.has(s.path))
    labels.set(s.path,classify(s,tags,topics.filter(t=>t.path===s.path)));
  const warnings:string[]=[];
  const ordered=arrange===true?arrangeFiles(shots,labels,topics,format,warnings):shots;
  const beats=outline(ordered,labels,topics,format);
  const has=(kind:Kind)=>beats.some(b=>b.kind===kind);
  if(format==='talk'&&!has('hook'))warnings.push('未找到明确的开场问题，请核对听众能否理解讲解对象。');
  if(format==='product'&&!has('detail'))warnings.push('缺少明确的细节线索，请核对卖点是否有实拍支持。');
  if(format==='compare'&&!has('compare'))warnings.push('缺少同一维度的对比线索，请检查选项是否可比较。');
  if(format==='vlog'&&!has('action'))warnings.push('缺少人物行动线索，请核对目标与实际行动。');
  if(!has('close'))warnings.push(format==='talk'?'未识别明确结论，请核对是否回答了开头的问题。':'未识别明确结果，请核对结尾落点。');
  return {shots:ordered,beats,warnings,reordered:ordered.some((s,i)=>s!==shots[i])};
}
