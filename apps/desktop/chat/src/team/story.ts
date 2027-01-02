import type { TeamShot } from 'bobbyfilm/editor-ui/lib/team-cut.ts';

export type StoryShot = TeamShot & {
  selectionScore?:number;
  evidence?: {
    samples: number; faceRatio: number; motion: number; texture: number; brightness: number;
    sharpness: number; captionZone: 'top'|'middle'|'bottom'; audio: boolean;
    issues: {code:string; at:number; message:string}[]; peakDb?:number; offsetMs?:number;
  };
};

import {endsSpeech,protectsSpeech,reviewSpeech} from './speech-intelligence.ts';

type Word = NonNullable<StoryShot['words']>[number];
type Cut = {
  id:string; path:string; start:number; end:number; kind:'filler'|'repeat'|'restart';
  reason:string; excerpt:string; safe:boolean;
};
type Topic = {path:string; at:number; label:string; basis:string};
type Match = {id:string; path:string; start:number; end:number; at:number; label:string; reason:string};
type Tags = Record<string,string>;
const millisecond = (n:number) => Math.round(n*1000)/1000;
const minimum = .28;
const validRange = (s:{start:number;end:number}) => Number.isFinite(s.start) &&
  Number.isFinite(s.end) && s.start>=0 && s.start<s.end;
const token = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu,'');
// A zero-duration token can carry a negation. Keep it in the surrounding
// sentence for risk detection, but never use its timing as a splice boundary.
const wordsOf = (s:StoryShot,contextOnly=false) => s.words?.every((w,i,a)=>(validRange(w)||
  contextOnly&&Number.isFinite(w.start)&&w.start===w.end&&w.start>=0) && w.start>=s.start &&
  w.end<=s.end && (i===0 || w.start>=a[i-1].start) && w.token.trim()) ? s.words : [];

// The alignments indicate possible splice points, never verified speech or product attributes.
const filler = /^(?:u+h+|u+m+|e+r+m*|a+h+|h+m+|e+h+)$/;
const corrections = [['let','me','start','over'],['let','me','rephrase'],['scratch','that'],
  ['i','meant'],['i','mean'],['i','should','say'],['sorry'],['correction']];
const protectedWord = /[\d$€£¥%]|\b(?:not|never|no|nothing|nor|none|zero|without|unless|except|only|still|but|or|if|may|might|maybe|probably|possibly|around|about|approximately|under|over|at|least|most|almost|nearly|usually|sometimes|before|after|more|less|than|versus|price|dollars?|pounds?|euros?|cents?|usd|percent|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|condition|flaws?|wear|damage|scratches?|authentic|real|fake|very|really|so|too|both|each|first|last|left|right|smaller|larger|mini|mm|pm|gm)\b|n['’]t\b/i;
const sentenceEnd = /[.!?]["'”)]?$/u;

// Shot boundaries are editing choices, not sentence boundaries. Build context on the
// retained words, including both sides of a splice in the same source. Keep the marks
// separate from words: ASR timings and source data must remain unchanged.
const denial = /\b(?:no|not|never|neither|nor|none|nothing|without|unlike|except|cannot|absent|missing|removed|lack(?:s|ed|ing)?|instead of|rather than|sold separately|doesnt|isnt|dont|cant|wont)\b|n\s*['’‘]\s*t\b/i;
const uncertain = /\b(?:i (?:think|believe|guess|mean|meant)|roughly|estimated?|perhaps|depending|supposedly|allegedly|sorry|correction|scratch that|let me (?:rephrase|start over))\b/i;
type SpeechContext = {negative:Set<Word>; protected:Set<Word>};
function speechContext(shots:StoryShot[]):SpeechContext {
  const result:SpeechContext={negative:new Set(),protected:new Set()};
  let path='';
  const line:Word[]=[];
  const flush=()=>{
    if(!line.length)return;
    const text=line.map(w=>w.token.trim()).join(' ');
    const denied=denial.test(text);
    const guard=denied || protectsSpeech(text) || uncertain.test(text) || protectedWord.test(text) || models(text).size>0;
    for(const word of line){
      if(denied)result.negative.add(word);
      if(guard)result.protected.add(word);
    }
    line.length=0;
  };
  for(const s of shots){
    if(s.path!==path)flush();
    path=s.path;
    for(const w of wordsOf(s,true)){
      line.push(w);
      if(endsSpeech(w.token))flush();
    }
  }
  flush();
  return result;
}

function scanSpeech(shot:StoryShot, index:number, words:Word[], context:SpeechContext) {
  const cuts:Cut[]=[];
  const norm=words.map(w=>token(w.token));
  const phrase=(i:number,p:string[])=>p.every((s,k)=>s===norm[i+k]);
  function propose(i:number, n:number, kind:Cut['kind'], why:string, clear:boolean) {
    const a=words[i], b=words[i+n-1], left=words[i-1], right=words[i+n];
    if (!a || !b || (!left && !right) || b.end-a.start>6.5) return;
    const start=Math.floor(a.start*1000)/1000, end=Math.ceil(b.end*1000)/1000;
    if (end-start<.08 || start<shot.start || end>shot.end ||
        (start!==shot.start && start-shot.start<minimum) || (end!==shot.end && shot.end-end<minimum)) return;
    if (words.some((w,k)=>(k<i || k>=i+n) && w.end>start && w.start<end)) return;
    // Never offer a second splice that would leave a very short fragment with the first.
    if (cuts.length && start-cuts[cuts.length-1].end<minimum) return;
    const guard=words.slice(i,i+(kind==='repeat'?n*2:n)).some(w=>context.protected.has(w));
    const room=(start-(left?.end??shot.start)>=.07 || start===shot.start) &&
      ((right?.start??shot.end)-end>=.07 || end===shot.end);
    const safe=clear && !guard && room && kind!=='restart' &&
      !words.slice(i,i+n).some(w=>sentenceEnd.test(w.token)) &&
      words.slice(i,i+n).every((w,k)=>!k || w.start-words[i+k-1].end<.55) &&
      (shot.evidence?.motion??0)<12 && !shot.evidence?.issues?.some(q=>q.at>=start&&q.at<=end);
    const reason=why+(guard?'，附近含报价、款式或限定词，需核听':!safe?'，需核听语气和剪口':'，词间留有间隔');
    cuts.push({id:'speech-'+index+'-'+i+'-'+kind,path:shot.path,start,end,kind,reason,
      excerpt:words.slice(i,i+n).map(w=>w.token.trim()).join(' '),safe});
  }
  for (let i=0;i<words.length;i++) {
    const cue=corrections.find(p=>phrase(i,p));
    if (cue && i+cue.length<words.length) {
      // Include only a short false start in the same clause. Never guess a corrected number.
      let j=i;
      while(j>0 && i-j<6 && !/[.!?;:]$/.test(words[j-1].token) && words[j].start-words[j-1].end<.9) j--;
      if (j<i && (j===0 || i-j<6)) propose(j,i-j+cue.length,'restart','疑似改口，先核对改口前后的对象和完整意思',false);
      i+=cue.length-1;
      continue;
    }
    if (filler.test(norm[i])) {
      propose(i,1,'filler','疑似语气停顿',/^u+(?:m+|h+)$/.test(norm[i]));
      continue;
    }
    if (!norm[i]) continue;
    for(let n=Math.min(12,Math.floor((words.length-i)/2));n>=1;n--){
      const first=norm.slice(i,i+n);
      if(first.some(s=>!s) || !phrase(i+n,first) || words[i+n].start-words[i+n-1].end>1.4) continue;
      const same=words.slice(i,i+n).every((w,k)=>w.token.toLowerCase().trim()===words[i+n+k].token.toLowerCase().trim());
      propose(i,n,'repeat','相邻原词重复，建议保留后一次',same && n>1 && new Set(first).size>1);
      i+=n-1;
      break;
    }
  }
  return cuts;
}

// Local bilingual cues, intentionally narrow. A keyword is a lead, not proof of the
// object on screen. Use word offsets rather than the truncated shot description.
const detailsLexicon: [string,RegExp][] = [
  ['拉链',/\b(?:zip(?:s|ped|ping)?|unzip(?:s|ped|ping)?|zippers?)\b|拉[链鍊]/],
  ['肩带',/\b(?:straps?|crossbody|shoulder straps?)\b|肩带|背带|肩帶|背帶/],
  ['提手',/\b(?:handles?|top handle)\b|手柄|提手|手挽|手把/],
  ['内袋',/\b(?:pockets?|compartments?)\b|口袋|内袋|內袋|夹层/],
  ['内里',/\b(?:lining|interior|inside)\b|内[里裡]|內裡|内衬|内部/],
  ['底部',/\b(?:bottom|base|feet)\b|包底|底部|底钉/],
  ['边角',/\b(?:corners?|edges?|piping)\b|边角|包角|油边|滚边/],
  ['扣具',/\b(?:clasps?|buckles?|snaps?|closures?|locks?|padlocks?)\b|[包锁搭卡磁皮]扣|扣具|锁头/],
  ['链条',/\bchains?\b|链条|鏈條/],
  ['五金',/\bhardware\b|五金/],
  ['走线',/\b(?:stitch(?:es|ing)?|seams?)\b|车线|走线|缝线/],
  ['标识',/\b(?:logos?|stamps?|labels?|date code|serial number)\b|标识|压印|内标|刻印|编码|序列号/],
  ['皮革',/\b(?:leather|vachetta|suede)\b|皮革|牛皮|羊皮/],
  ['帆布',/\bcanvas\b|帆布/],
  ['纹样',/\b(?:monogram|damier|pattern|print)\b|老花|棋盘格|花纹/],
  ['磨损',/\b(?:wear|scratch(?:es|ed)?|scuffs?|marks?|stains?|cracks?)\b|磨损|划痕|污渍/],
];
const actions: [string,RegExp][] = [
  ['打开',/\b(?:open(?:ing|s|ed)?|unzip(?:s|ped|ping)?)\b|打开|拉开/],
  ['合上',/\b(?:close[ds]?|closing|fasten(?:ed|ing)?)\b|合上|关上/],
  ['上身展示',/\b(?:carry|carrying|wearing|try it on|on my shoulder)\b|上身|试背/],
  ['收纳展示',/\b(?:fit(?:s|ting)?|put(?:ting)?|pack(?:ing)?)\b|放入|装入|收纳/],
  ['翻转',/\b(?:flip(?:ping)?|turn it around|turn it over)\b|翻转|转动/],
];
const collection = /\b(speedy|neverfull|alma|pochette(?: metis)?|no[eé]|neono[eé]|capucines|keepall|onthego|saint louis|anjou|armand|birkin|kelly|constance|picotin|lindy|boy bag|classic flap|lady dior|saddle bag|le pliage)\s*(mini|nano|bb|pm|mm|gm|1[058]|2[0258]|3[0258]|4[0258]|5[05]|60)?\b/g;
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[_\-]+/g,' ').replace(/\s+/g,' ');
function models(text:string) {
  const s=normalize(text).replace(/[éè]/g,'e');
  const found=new Set<string>();
  for (const m of s.matchAll(collection)) found.add(m[0].replace(/é/g,'e').replace(/\s/g,''));
  for (const m of s.matchAll(/\b(?:m|n|a|woc|abc|sku)[a-z]{0,3}\d{3,7}\b/g)) found.add(m[0]);
  return found;
}


function fileLabel(path:string) { return path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/,''); }
function tagsFor(path:string, tags:Tags) {
  return Object.hasOwn(tags,path) && typeof tags[path]==='string' ? tags[path].slice(0,512) : '';
}
function speechTopics(words:Word[], context:SpeechContext) {
  const events:{at:number; label:string; basis:string; detail:boolean; negative:boolean}[]=[];
  const list=[...detailsLexicon,...actions];
  const seen=new Map<string,number>();
  for (const [i,w] of words.entries()) {
    const window=words.slice(i,i+4);
    const fragments=window.map((_,j)=>normalize(window.slice(0,j+1).map(t=>t.token).join(' ')));
    for (const [label,re] of list) {
      const hit=1+fragments.findIndex(text=>re.test(text));
      if(!hit)continue;
      const phrase=words.slice(i,i+hit);
      // A hit in a later word alone belongs to that word, not the start of this window.
      if (hit>1 && (re.test(normalize(phrase.slice(1).map(t=>t.token).join(' '))) ||
          phrase.slice(0,-1).some(t=>sentenceEnd.test(t.token)) || phrase[hit-1].start-w.start>2)) continue;
      if(w.start-(seen.get(label)??-10)<1)continue;
      seen.set(label,w.start);
      events.push({label,at:w.start,basis:'口播候选 · '+phrase.map(t=>t.token.trim()).join(' '),
        detail:detailsLexicon.some(([name])=>name===label),
        negative:phrase.some(w=>context.negative.has(w))});
    }
  }
  return events;
}

export function analyzeStory(shots:StoryShot[], tags:Tags):{cuts:Cut[];topics:Topic[]} {
  const cuts:Cut[]=[], topics:Topic[]=[];
  const named=new Set<string>();
  const context=speechContext(shots);
  for(const [i,s] of shots.entries()){
    if(!validRange(s))continue;
    const words=wordsOf(s);
    cuts.push(...scanSpeech(s,i,words,context));
    const add=(at:number,label:string,basis:string)=>topics.push({path:s.path,at,label,basis});
    if(!named.has(s.path)){
      named.add(s.path);
      const sources=[[tagsFor(s.path,tags),'素材标签'],[fileLabel(s.path),'文件名']];
      for(const [text,source] of sources){
        for(const model of models(text)) add(s.start,'款式候选 · '+model,source+'，待核实物');
        for(const [label,re] of [...detailsLexicon,...actions]) {
          const match=normalize(text).match(re);
          if(match) add(s.start,label,source+' · '+match[0]);
        }
      }
    }
    const spoken=words.map(w=>w.token).join(' ');
    for(const model of models(spoken)){
      const lead=words.find(w=>model.startsWith(token(w.token).replace(/[éè]/g,'e')) && token(w.token).length>=3);
      if(lead)add(lead.start,'款式候选 · '+model,'口播转写，待核实物和原声');
    }
    for(const t of speechTopics(words,context))add(t.at,t.label,t.basis+(t.negative?'，附近含否定或对照':''));
  }
  // A nearby opposite claim may be in a different sentence. It can only
  // demote a candidate; paragraph analysis never authorizes a new cut.
  if(cuts.some(c=>c.safe)){
    const review=reviewSpeech(shots,tags);
    const held=new Map<string,typeof review.paragraphs>();
    for(const p of review.paragraphs){
      if(!p.protected&&p.relatedAt==null)continue;
      const group=held.get(p.path)??[];
      group.push(p);
      held.set(p.path,group);
    }
    for(const cut of cuts){
      if(!cut.safe)continue;
      const p=held.get(cut.path)?.find(s=>cut.end>s.start&&cut.start<s.end);
      if(p){
        cut.safe=false;
        cut.reason=p.title+'，请连同上下文核听。';
      }
    }
  }
  return {cuts,topics};
}

/** Only selected proposals may be applied. Refuse a stale or ambiguous mapping instead
 * of dropping an extra word, clipping a time range to fit, or mutating the source. */
export function applyCuts(shots:StoryShot[], cuts:ReturnType<typeof analyzeStory>['cuts']):StoryShot[]{
  const byShot=new Map<StoryShot,Cut[]>();
  for(const cut of cuts){
    const owners=shots.filter(s=>s.path===cut.path && cut.start>=s.start && cut.end<=s.end);
    if(!validRange(cut) || owners.length!==1) throw Error('剪口不在唯一的原片范围内，请重新分析。');
    const s=owners[0];
    const range=byShot.get(s)??[];
    range.push(cut);byShot.set(s,range);
  }
  const result:StoryShot[]=[];
  for(const shot of shots){
    if(!validRange(shot))throw Error('原片区间无效，请重新分析。');
    const chosen=byShot.get(shot);
    if(!chosen){result.push(shot);continue;}
    const words=wordsOf(shot);
    if(!words.length)throw Error('缺少可核对的原声词时间，未删减。');
    let cursor=shot.start;
    const keep=(end:number)=>{
      if(end===cursor)return;
      if(end-cursor<minimum-1e-7) throw Error('组合剪口会留下过短的片段，请减少删减。');
      const retained=words.filter(w=>w.start>=cursor&&w.end<=end);
      const evidence=shot.evidence;
      const desc=shot.description.split(' · ASR:')[0];
      result.push({...shot,start:cursor,end,words:retained,
        description:retained.length?desc+' · ASR: '+retained.map(w=>w.token.trim()).join(' ').slice(0,160):desc,
        ...(evidence && {evidence:{...evidence,issues:(evidence.issues??[]).filter(q=>q.at>=cursor&&q.at<end)}})});
    };
    let removed=0;
    for(const cut of chosen.sort((a,b)=>a.start-b.start)){
      if(cut.start<cursor)throw Error('选中的剪口重叠，请重新选择。');
      const affected=words.filter(w=>w.end>cut.start&&w.start<cut.end);
      if(!affected.length || affected[0].start-cut.start>.001 || cut.end-affected[affected.length-1].end>.001 ||
        affected.some(w=>w.start<cut.start||w.end>cut.end) ||
        affected.map(w=>w.token.trim()).join(' ')!==cut.excerpt) throw Error('剪口与原声词界或文字不一致，请重新分析。');
      removed+=affected.length;
      keep(cut.start);cursor=cut.end;
    }
    if(removed>=words.length)throw Error('本段口播不能全部删除，请保留原话。');
    keep(shot.end);
  }
  if(!result.length||result.length>64)throw Error('请保留 1 至 64 段可编辑镜头。');
  return result;
}


type Identity = {codes:Set<string>; names:Set<string>; brands:Set<string>; colors:Set<string>};
function identities(shots:StoryShot[], tags:Tags) {
  const files=new Map<string,Identity>();
  for(const s of shots) {
    const rawTag=tagsFor(s.path,tags).normalize('NFKC').toLowerCase();
    const tag=normalize(rawTag.replace(/#[\p{L}\d_-]+/gu,''));
    const info=files.get(s.path)??{codes:new Set(),names:new Set(),brands:new Set(),colors:new Set()};
    const text=normalize([tag,fileLabel(s.path),...wordsOf(s).map(w=>w.token)].join(' '));
    for(const m of rawTag.matchAll(/#([\p{L}\d_-]+)/gu))info.codes.add(m[1]);
    for(const name of models(text))info.names.add(name);
    for(const brand of text.match(/\b(?:lv|louis vuitton|chanel|dior|herm[eè]s|goyard|gucci|prada|celine|fendi|coach)\b/g)??[])
      info.brands.add(brand.replace('louis vuitton','lv').replace('è','e'));
    // Only explicit colour tags are dependable enough to veto; a spoken colour can be a comparison.
    for(const m of tag.match(/\b(?:black|blue|green|red|pink|white|yellow|brown|gray|beige)\b|[黑蓝绿红粉白黄棕灰米]色/g)??[])info.colors.add(m);
    files.set(s.path,info);
  }
  return files;
}
function sameProduct(a:Identity,b:Identity) {
  const clash=(x:Set<string>,y:Set<string>)=>x.size>1||y.size>1||(x.size>0&&y.size>0&&![...x].some(t=>y.has(t)));
  if(clash(a.codes,b.codes)||clash(a.names,b.names)||clash(a.brands,b.brands)||clash(a.colors,b.colors))return '';
  if(a.codes.size && b.codes.size)return '相同编号 #'+[...a.codes][0];
  if(a.codes.size || b.codes.size)return '';
  if(a.names.size && b.names.size)return '款名线索 '+[...a.names][0];
  return '';
}

// The overlay is silent. Subtitle collisions depend on the chosen layout and are
// checked after placement; only visual problems can disqualify this source range.
const notVisual = new Set(['peak','offset','silence','face-caption','caption-risk']);
export function matchDetails(main:StoryShot[], details:StoryShot[], tags:Tags):Match[] {
  const result:Match[]=[];
  const ids=identities([...main,...details],tags);
  const context=speechContext(main);
  const selected=new Set(main.map(s=>s.path));
  const options=details.filter(s=>validRange(s) && s.end-s.start>=.75 && !selected.has(s.path)).map(s=>{
    const text=normalize([tagsFor(s.path,tags),fileLabel(s.path),...wordsOf(s).map(w=>w.token)].join(' '));
    const features=s.evidence;
    const quality=(s.role==='detail'?2:0)+(features?Math.min(2,features.texture*10)-features.motion/32-features.faceRatio:0);
    return {s,text,quality:s.selectionScore??quality};
  }).sort((a,b)=>b.quality-a.quality);
  const used=new Set<string>();
  const covered=new Set<string>();
  let cursor=0;
  for(const s of main) {
    if(!validRange(s))return [];
    const end=millisecond(cursor+s.end-s.start);
    // Similar pixels can come from a shared background. They only rank alternatives
    // after the same semantic and product tests as every other suggestion.
    const ref=(s.evidence as {reference?:{path:string;at:number;inliers:number}}|undefined)?.reference;
    const aligned=(d:StoryShot)=>!!ref && ref.inliers>=18 && ref.path===d.path && ref.at>=d.start && ref.at<d.end;
    const ordered=ref?[...options].sort((a,b)=>a.s.selectionScore!=null&&b.s.selectionScore!=null ?
      b.quality-a.quality+(Number(aligned(b.s))-Number(aligned(a.s)))*4 : Number(aligned(b.s))-Number(aligned(a.s))):options;
    for(const t of speechTopics(wordsOf(s),context)) {
      if(!t.detail || t.negative)continue;
      const topic=detailsLexicon.find(([name])=>name===t.label)![1];
      const at=millisecond(Math.max(cursor,cursor+t.at-s.start-.12));
      const last=result.at(-1);
      if(last && at<last.at+last.end-last.start+.25)continue;
      for(const {s:detail,text} of ordered) {
        if(used.has(detail.path)|| !topic.test(text) || detail.role==='other')continue;
        const shared=sameProduct(ids.get(s.path)!,ids.get(detail.path)!);
        const subject=shared+' '+t.label;
        if(!shared || covered.has(subject))continue;
        const duration=millisecond(Math.min(2.6,detail.end-detail.start,end-at));
        if(duration<.75)continue;
        const visual=ref && aligned(detail);
        const start=visual ? millisecond(Math.max(detail.start,Math.min(ref.at-.45,detail.end-duration))) : detail.start;
        const finish=millisecond(start+duration);
        if(start<detail.start || finish>detail.end || detail.evidence?.issues?.some(q=>!notVisual.has(q.code) && q.at>=start && q.at<finish))continue;
        // A user's exclusion follows the spoken cue across revisions and candidate changes.
        result.push({id:'detail-'+encodeURIComponent(JSON.stringify([s.path,t.at,t.label])),path:detail.path,start,end:finish,at,
          label:t.label,reason:shared+' · '+t.basis+(visual?' · 局部画面相似':'')+' · 请核对同件实物及动作'});
        used.add(detail.path);covered.add(subject);
        break;
      }
    }
    cursor=end;
  }
  return result;
}
