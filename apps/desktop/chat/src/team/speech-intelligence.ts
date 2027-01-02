import type {StoryShot} from './story.ts';

export type SpeechFlag='duplicate'|'correction'|'filler'|'conflict'|'price'|'name'|'negation'|'condition'|'conclusion'|'timing';
export type SpeechParagraph={
  id:string;path:string;start:number;end:number;at:number;until:number;
  text:string;title:string;reason:string;suggestion:string;review:boolean;protected:boolean;
  flags:SpeechFlag[];relatedAt?:number;
};
export type SpeechReview={paragraphs:SpeechParagraph[];warnings:string[];words:number};

type Word=NonNullable<StoryShot['words']>[number];
type Tick=Word&{at:number;until:number};
type Span={path:string;words:Tick[];continuation:boolean};
const ms=(n:number)=>Math.round(n*1000)/1000;
const plain=(v:string)=>v.normalize('NFKC').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
const fullStop=/[.!?。！？]["'”’）)]?$/u;
export function endsSpeech(raw:string) {
  const s=raw.trim();
  return fullStop.test(s)&&!/(?:^|\s)(?:mr|mrs|ms|dr|prof|st|e\.g|i\.e|(?:[a-z]\.)+[a-z])\.$/i.test(s);
}

const repairs=/\b(?:i mean|i meant|i should say|i misspoke|make that|scratch that|let me (?:rephrase|start over|correct that)|my mistake|sorry|correction|or rather)\b/;
const filled=/\b(?:u+h+|u+m+|e+r+m*|a+h+|h+m+|e+h+|you know|how do i put it)\b/;
const negative=/\b(?:not|never|no|none|nothing|without|neither|nor|cannot|except|missing|absent|lacks?|removed|sold separately|doesnt|isnt|dont|cant|wont)\b|n\s*'\s*t\b/;
const qualified=/\b(?:if|unless|but|although|however|whereas|rather than|only|at least|more than|less than|under|over|still|usually|approximately|roughly|around|almost|about|sometimes|maybe|might|may|perhaps|probably|depending|i think|i guess|i believe|compared|versus|instead)\b/;
const money=/[$£€¥]|\b(?:prices?|priced|costs?|usd|euros?|gbp|pounds?|dollars?|cents?|yuan|cad|aud|eur|rmb|retails? for|on sale)\b/;
const close=/\b(?:in (?:summary|conclusion|the end)|to sum up|my (?:final )?(?:pick|choice|verdict|decision|recommendation)|overall|i (?:would )?(?:chose|choose|recommend|picked|ended up|prefer|decided|went with)|i'd (?:pick|choose|recommend|take)|finally decided|that'?s why|the answer is|bottom line|my takeaway|all in all)\b/;
const brand=/\b(?:louis vuitton|vuitton|lv|chanel|herm[eè]s|prada|gucci|goyard|celine|dior|coach|fendi|burberry|balenciaga|loewe|bottega veneta|ysl|saint laurent|longchamp|damier|vachetta)\b/u;
const knownName=/\b(?:speedy|neverfull|alma|pochette(?: metis)?|no[eé]|neono[eé]|capucines|keepall|onthego|saint louis|anjou|armand|birkin|kelly|constance|picotin|lindy|boy bag|classic flap|lady dior|saddle bag|le pliage)(?:\s*(?:mini|nano|bb|pm|mm|gm|\d{2}))?\b|\b(?:sku|woc|[a-z]{1,3})[a-z]{0,2}\d{3,7}\b/;
const proper=(raw:string)=>/\b(?:Mr|Mrs|Dr|Ms|Prof)\.\s+[A-Z]|\b[A-Z]{2,}\b|\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b|\b[a-z]+[A-Z][a-z]+\b/.test(raw);
export const isConclusion=(line:string)=>close.test(plain(line));
export function protectsSpeech(raw:string){
  const s=plain(raw);
  return close.test(s)||brand.test(s)||proper(raw)||repairs.test(s)||money.test(s)||qualified.test(s)||negative.test(s)||knownName.test(s);
}

// A pause can separate topics but a determiner, a condition or a negative
// attached to the following noun must not become an affirmative standalone claim.
export function newThought(previous:Word,word:Word,wordCount:number){
  const left=plain(previous.token).replace(/[,:;]$/,'');
  const right=plain(word.token);
  if(endsSpeech(previous.token))return true;
  if(/^(?:a|an|the|of|and|my|your|this|that|is|are|or|with|not|never|no|only|without|can't|i|doesn't|don't|if|unless|but|it)$/.test(left) ||
    /^(?:[$£€¥]|\d+[,.])$/.test(left)||/^(?:\d|%|dollars?\b)/.test(right))return false;
  if(word.start-previous.end>=.85)return true;
  if(wordCount>=3&&(/^(?:but|however|whereas|overall|finally|instead|next|meanwhile)\b/.test(right)||
    /[;:]$/.test(previous.token)))return true;
  return false;
}

// Keep both clocks. A paragraph can span ordinary adjacent cuts, but it never
// covers a deleted source interval or jumps across files, even after a replan.
function spansOf(shots:StoryShot[],warnings:string[]){
  const spans:Span[]=[];
  let active:Span|undefined;
  let at=0;
  let prev:StoryShot|undefined;
  for(const [index,s] of shots.entries()){
    if(!s||!s.path||!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<0||s.end<=s.start){
      warnings.push('第 '+(index+1)+' 段源时间无效，已停止后续口播定位。'); break;
    }
    const words=s.words??[];
    if(!Array.isArray(words)||words.some((w,i)=>!w||typeof w.token!=='string'||!w.token.trim()||
      !Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<s.start||w.end>s.end||
      w.start>w.end||i>0&&words[i-1].start>w.start)){
      warnings.push('第 '+(index+1)+' 段词时间异常，未生成选段建议。');
      active=undefined;
    }else for(const [wordIndex,w] of words.entries()){
      const last=active?.words.at(-1);
      const seam=wordIndex===0&&(!prev||prev.path!==s.path||Math.abs(prev.end-s.start)>.0005);
      const split=last&&active&&newThought(last,w,active.words.length);
      if(!active||seam||split){
        const continuation=!!(seam&&last&&active?.path===s.path&&s.start>=last.end&&!endsSpeech(last.token));
        active={path:s.path,words:[],continuation};
        spans.push(active);
      }
      active.words.push({...w,token:w.token.trim(),at:ms(at+w.start-s.start),until:ms(at+w.end-s.start)});
      prev=s;
    }
    if(!words.length)active=undefined;
    at=ms(at+s.end-s.start);
    prev=s;
  }
  return spans;
}

const aliases:Record<string,string>={
  inside:'interior',inner:'interior',pockets:'pocket',zippers:'zipper',zip:'zipper',
  straps:'strap',handles:'handle',purse:'bag',handbag:'bag',bags:'bag',
  holds:'fit',hold:'fit',fits:'fit',accommodates:'fit',cellphone:'phone',smartphone:'phone',
  smoothly:'smooth',easily:'easy',opens:'open',opening:'open',closes:'close',closing:'close',
  costs:'price',cost:'price',detachable:'removable',scratches:'scratch',corners:'corner',
};
const skip=/^(?:i|a|an|at|my|me|the|this|that|you|your|it|its|is|are|s|and|in|on|for|to|of|with|be|really|very|just|here|there|has|have|can|do|does|so|as|um|uh)$/;
function concepts(line:string) {
  const tokens=line.match(/[\p{L}\d]+/gu)??[];
  return new Set(tokens.filter(t=>!skip.test(t)).map(t=>Object.hasOwn(aliases,t)?aliases[t]:t));
}

const question=(s:string)=>s.includes('?')||/^(?:how|what|which|where|why|who|does|is|are|do|can|could|would|should)\b/.test(s);
const distinct=/\b(?:was|were|used to|normally|previously|before|original(?:ly)?|now|then|today only|yesterday|discount|on sale|wasn'?t|another|other|first|second|next one|different|versus|compared|either|both|each|per month|shipping|tax|deposit|extra)\b/;

// Compare explicit amounts in like units only. A model number or a year is
// never inferred to be a price. Do not turn a comparison or sale into an error.
const digitNames='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tensNames='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const unitValue=(word:string)=>digitNames.includes(word)?digitNames.indexOf(word):
  tensNames.includes(word)?(tensNames.indexOf(word)+2)*10:-1;
function spokenAmount(words:string[]){
  let rest=0;
  let total=0;
  let previous=-1;
  for(const w of words){
    const number=unitValue(w);
    if(number>=0){
      if(previous>=0 && !(previous>=20&&number>0&&number<10))return;
      rest+=number;previous=number;
    }else if(w==='hundred'&&rest>0&&rest<100){
      rest*=100;previous=-1;
    }else if(w==='thousand'&&rest>0&&!total){
      total=rest*1000;rest=0;previous=-1;
    }else if(w!=='and'||previous!==-1||!(total+rest))return;
  }
  return words.length?total+rest:undefined;
}
const units:Record<string,string>={'$':'dollar',usd:'dollar',dollar:'dollar',dollars:'dollar',
    '£':'pound',gbp:'pound',pound:'pound',pounds:'pound','€':'euro',eur:'euro',euro:'euro',euros:'euro'};
function amounts(s:string){
  if(!money.test(s)||/\b(?:cents?|deposit|instalments?|installments?|per month|cad|aud)\b/.test(s))return [];
  const values=new Set<string>();
  const value=(coin:string,n:number)=>{if(Number.isFinite(n))values.add((units[coin]??coin)+':'+n);};
  for(const m of s.matchAll(/([$£€¥]|\b(?:usd|gbp|eur)\b)?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s*(usd|gbp|eur|dollars?|euros?|pounds?)?(?![\d%])/g)){
    const coin=m[1]||m[4];
    const anchor=/\b(?:price (?:is|of)|costs?|priced at|retails? for)\s*$/.test(s.slice(0,m.index));
    if(coin||anchor)value(coin||'unspecified',Number(m[2].replace(/,/g,'')+(m[3]??'')));
  }
  const tokens=s.match(/[a-z]+/g)??[];
  for(let i=0;i<tokens.length;i++){
    const coin=tokens[i];
    if(!Object.hasOwn(units,coin))continue;
    let start=i;
    while(start>0&&(unitValue(tokens[start-1])>=0||/^(?:hundred|thousand|and)$/.test(tokens[start-1])))start--;
    if(tokens[start]==='and')start++;
    const n=spokenAmount(tokens.slice(start,i));
    if(n!=null)value(coin,n);
  }
  return [...values];
}

type Claim={key:string;value:string};
function claim(s:string,values:string[]):Claim|undefined {
  if(question(s)||distinct.test(s)||qualified.test(s)||repairs.test(s))return;
  const features=[...new Set(s.match(/\b(?:straps?|zippers?|handles?|pockets?|clasps?|closures?|linings?|scratches?|stains?|scuffs?)\b/g)?.map(t=>t==='scratches'?'scratch':t.replace(/s$/,'')))];
  if(features.length>1)return;
  const subject=features[0];
  if(values.length===1&&!negative.test(s)){
    const [unit,amount]=values[0].split(':');
    return {key:'money '+unit+' '+(subject??'item'),value:amount};
  }
  const neg=negative.test(s);
  const value=(v:boolean)=>v!==neg?'yes':'no';
  const capacity=s.match(/\b(?:fit|fits|hold|holds|accommodate|accommodates)\b(?:\s+(?:my|a|the|your|an))?\s+(phone|laptop|wallet|tablet|camera|ipad)\b/);
  if(capacity)return {key:'capacity '+(subject??'item')+' '+capacity[1],value:value(true)};
  if(!subject)return;
  if(/\b(?:removable|detachable|fixed|permanent)\b/.test(s))
    return {key:'detach '+subject,value:value(!/\b(?:fixed|permanent)\b/.test(s))};
  if(/\b(?:work|works|working|broken|stuck|jammed)\b/.test(s))
    return {key:'working '+subject,value:value(!/\b(?:broken|stuck|jammed)\b/.test(s))};
  if(/\b(?:has|have|comes? with|included|includes?|there is|there are|missing|without|no|lacks?)\b/.test(s))
    return {key:'presence '+subject,value:neg?'no':'yes'};
  return;
}

const priority:SpeechFlag[]=['timing','conflict','correction','negation','conclusion','price','name','condition','duplicate','filler'];
const explanations:Record<SpeechFlag,[string,string,string]>={
  timing:['核对词时','部分词重叠或没有独立时长','回听整段，核实词边界后再动剪口。'],
  conflict:['对照前后说法','同一对象线索下的金额或描述不同，可能有改口或对象变化','对照两处原话和对应实物，核实后再决定保留哪种说法。'],
  correction:['核听改口','转写出现改口线索','连听改口前后，核实说话人最后确认的对象、数值和限定。'],
  negation:['保留否定','包含否定或缺失说明','保留否定词与所指对象，检查画面是否表达了相反含义。'],
  conclusion:['保留结论','出现选择、决定或总结','保留结论和适用条件，核对开头的问题是否有回答。'],
  price:['核对价格','涉及价格、币种或费用','对照原声和商品资料，核对金额、币种及对应款式。'],
  name:['核对专名','含品牌、款名或疑似专名','对照实物与原声，核对名称、型号和发音。'],
  condition:['保留限定','涉及条件、范围或对比','保留限制条件和对比对象，避免改变原意。'],
  duplicate:['对照相近说法','原词或部位与动作线索相近，可能重复','回听两处，检查后一句是否补充细节、限定或强调。'],
  filler:['核听停顿','疑似语气词或口头衔接','先听前后语气与呼吸，只在不影响意思和节奏时考虑精简。'],
};
function add(p:SpeechParagraph,f:SpeechFlag){
  if(!p.flags.includes(f))p.flags.push(f);
}
function pair(a:SpeechParagraph,b:SpeechParagraph,f:'duplicate'|'correction'|'conflict'){
  const point=(p:SpeechParagraph,q:SpeechParagraph)=>{
    if(p.relatedAt==null || f==='conflict')p.relatedAt=q.at;
    add(p,f);
  };
  point(a,b);point(b,a);
}
function describe(p:SpeechParagraph){
  const line=plain(p.text);
  p.flags=priority.filter(f=>p.flags.includes(f));
  p.protected=p.flags.some(f=>f!=='duplicate'&&f!=='filler');
  p.review=!!p.flags.length;
  if(p.flags.length){
    const [title,,suggestion]=explanations[p.flags[0]];
    p.title=title;
    p.reason=p.flags.map(f=>explanations[f][1]).join('。')+'。';
    p.suggestion=suggestion;
  }else if(question(line)){
    p.title='提出问题';p.reason='转写含问句。';p.suggestion='保留提问，核对后文是否有明确回答。';
  }else if(/\b(?:show|open|turn|close|fits?|hold|wear|carry|try on|put|take out)\b/.test(line)){
    p.title='展示与说明';p.reason='转写含演示或动作线索。';p.suggestion='回看同一时间的画面，核实实际展示了什么。';
  }else{
    p.title='讲解原话';p.reason='未发现明确的删改依据。';p.suggestion='保留本段，结合上下文判断是否推进讲解。';
  }
}

function flag(p:SpeechParagraph,s:string){
  if(repairs.test(s))add(p,'correction');
  if(filled.test(s))add(p,'filler');
  if(negative.test(s))add(p,'negation');
  if(qualified.test(s))add(p,'condition');
  if(money.test(s))add(p,'price');
  if(brand.test(s)||knownName.test(s)||proper(p.text))add(p,'name');
  if(close.test(s))add(p,'conclusion');
  if(/\b([a-z]+(?: [a-z]+){1,4})\s+\1\b/.test(s))add(p,'duplicate');
}

// Only compare the same take or an explicit inventory tag. Names and features
// can veto a pairing, never establish the identity of a physical item.
function compare(paragraphs:SpeechParagraph[],tags:Record<string,string>){
  const claims=new Map<string,{value:string;p:SpeechParagraph}>();
  const repeated=new Map<string,{line:string;p:SpeechParagraph}>();
  const subjects=new Map<string,{brand:string;model:string;color:string}>();
  for(const [i,p] of paragraphs.entries()){
    const s=plain(p.text);
    const previous=paragraphs[i-1];
    if(previous&&previous.path===p.path&&/^(?:sorry|correction|i meant|i mean|or rather|scratch that|my mistake|make that|let me rephrase)\b/.test(s))
      pair(previous,p,'correction');
    const tag=Object.hasOwn(tags,p.path)&&typeof tags[p.path]==='string'?plain(tags[p.path]):'';
    const labels=tag.match(/#[\p{L}\d_-]+/gu)??[];
    const identity=s+' '+tag.replace(/#[\p{L}\d_-]+/gu,'');
    const mark=identity.match(brand)?.[0]??'';
    const model=identity.match(knownName)?.[0]??'';
    const color=identity.match(/\b(?:black|white|red|green|yellow|pink|brown|blue|gray|beige)\b/)?.[0]??'';
    const old=subjects.get(p.path);
    const changed=old&&(mark&&mark!==old.brand||model&&model!==old.model||color&&color!==old.color);
    const item=!old||changed?{brand:mark,model,color}:old;
    subjects.set(p.path,item);
    if(labels.length>1||question(s)||distinct.test(s)||p.flags.includes('timing'))continue;
    const scope=JSON.stringify([labels[0]??'file:'+p.path,item]);
    const values=amounts(s);
    if(values.length>1&&repairs.test(s))add(p,'conflict');
    const fact=claim(s,values);
    if(fact){
      const key=scope+fact.key;
      const prev=claims.get(key);
      if(prev&&prev.value!==fact.value)pair(prev.p,p,'conflict');
      claims.set(key,{value:fact.value,p});
    }
    if(p.flags.some(f=>!['duplicate','filler','name'].includes(f)))continue;
    const keywords=concepts(s);
    // Lexical paraphrases need three matching content words. Requiring all
    // significant words to match avoids suppressing a newly named detail.
    if(keywords.size<3)continue;
    const key=scope+JSON.stringify([...keywords].sort());
    const prev=repeated.get(key);
    if(prev&&(!prev.p.flags.includes('conflict'))){
      // An inverted subject/object can reverse meaning even with identical words.
      const reverse=/\b(?:before|after|than|versus|compared|instead|from|to|gave|gives|follows)\b/;
      if(s===prev.line||!reverse.test(s+' '+prev.line))pair(prev.p,p,'duplicate');
    }
    repeated.set(key,{p,line:s});
  }
}

// Ephemeral UI data only. Paragraph text is the retained English transcript,
// not an edited script. No paragraph here is a request to remove source media.
export function reviewSpeech(shots:StoryShot[],tags:Record<string,string>={}):SpeechReview{
  const result:SpeechReview={paragraphs:[],warnings:[],words:0};
  const spans=spansOf(shots,result.warnings);
  for(const [index,span] of spans.entries()){
    const words=span.words;
    const first=words[0],last=words.at(-1)!;
    const end=words.reduce((n,w)=>Math.max(n,w.end),first.end);
    const until=words.reduce((n,w)=>Math.max(n,w.until),last.until);
    if(until<=first.at||end<=first.start){
      result.warnings.push('一段转写缺少有效词时，已保留原声，不提供定位。');
      continue;
    }
    const text=words.map(w=>w.token).join(' ');
    const p:SpeechParagraph={id:'speech-unit-'+index,path:span.path,start:first.start,end,
      at:first.at,until,text,title:'',reason:'',suggestion:'',review:false,protected:false,flags:[]};
    if(words.some((w,i)=>w.end<=w.start||i>0&&w.start<words[i-1].end))add(p,'timing');
    flag(p,plain(text));
    const previous=result.paragraphs.at(-1);
    if(previous&&previous.until>p.at){add(previous,'timing');add(p,'timing');}
    if(previous&&span.continuation&&previous.path===p.path){
      const combined=plain(previous.text+' '+text);
      for(const side of [previous,p]){
        if(negative.test(combined))add(side,'negation');
        if(repairs.test(combined))add(side,'correction');
        if(close.test(combined))add(side,'conclusion');
        if(money.test(combined))add(side,'price');
        if(qualified.test(combined))add(side,'condition');
        if(brand.test(combined)||knownName.test(combined))add(side,'name');
      }
    }
    result.words+=words.length;
    result.paragraphs.push(p);
  }
  compare(result.paragraphs,tags);
  for(const item of result.paragraphs)describe(item);
  return result;
}
