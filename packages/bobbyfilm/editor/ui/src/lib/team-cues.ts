import type {TeamRequest} from './team-cut.ts';

// Shared by the chat preview and Cut. Restrict the contract to data available
// in both bundles, without loading the editor or the film plugin into chat.
type PlannedOp={op:string;at?:number;track?:number|{insert:number};clip?:string|{src:string;time?:number[]}};
type EnglishDraft=readonly {path:string;mtimeMs:number;start:number;end:number;words:readonly Word[]}[];

function stamp(ms: number) {
  const pad = (n: number, width=2) => String(Math.floor(n)).padStart(width, '0');
  return pad(ms/3600000) + ':' + pad(ms/60000%60) + ':' + pad(ms/1000%60) + '.' + pad(ms%1000,3);
}

type Styling = NonNullable<TeamRequest['styling']>;
const linePct = {top:16, middle:50, bottom:78};

// Use the same editable CSS variables as the caption inspector. A brief reveal on
// the words leaves both their resting position and their cue timings untouched.
function stylesheet(style: Styling) {
  const preset = {
    classic:'--size: 4.8cqmin; --weight: 600; --box: rgba(0,0,0,.74); --box-pad: .08em .36em; --box-radius: .14em;',
    clean:'--size: 4.6cqmin; --weight: 600; --box: rgba(9,19,27,.70); --box-pad: .12em .42em; --box-radius: .22em;',
    bold:'--size: 5.2cqmin; --weight: 800; --box: transparent; --stroke: .10em; --stroke-color: #181818; --shadow: 0 .05em .14em #000;',
  }[style.captions];
  const motion = style.motion ? ' --in: bfTeamRise; --in-time: .12s;' : '';
  const rule = '::cue { --font: Arial, sans-serif; --color: #fff; '+preset+motion+' }';
  return style.motion ? rule+'\n@keyframes bfTeamRise { from { opacity: .62; transform: translateY(.12em); } to { opacity: 1; transform: none; } }' : rule;
}

// Relative glyph advance estimate in em; a single long term may wrap in the
// renderer, but it is never abbreviated or discarded for the sake of fitting.
function width(text:string) {
  let units=0;
  for (const c of text) {
    units += /[ ilI1.,!'":;|]/.test(c) ? .32 : /[WmMw@]|[^\x00-\x7f]/.test(c) ? .97 : /[A-Z]/.test(c) ? .76 : .60;
  }
  return units;
}
// Do not introduce new breaks inside amounts, units or qualified numbers.
const joined=(left:string,right:string)=>
  /[$£€¥]$/.test(left)&&/^\d/.test(right) ||
  /\d[.,]?$/.test(left)&&/^(?:[.,]?\d|%|(?:usd|dollars?|pounds?|euros?|cm|mm|inches?|kg|oz)\b)/i.test(right) ||
  /\b(?:under|over|only|about|around|speedy|neverfull)$/i.test(left)&&/^[$£€¥]?\d/.test(right);

function wrap(line:string, limit:number, strict=false) {
  if (width(line)<=limit && (!strict || line.length<=42)) return line;
  let best='', cost=Infinity;
  for (const m of line.matchAll(/ /g)) {
    const left=line.slice(0,m.index), right=line.slice(m.index!+1);
    const a=width(left), b=width(right);
    if (a>limit || b>limit || strict && (left.length>42 || right.length>42 || joined(left,right))) continue;
    const penalty=/\b(the|a|an|to|my|with|for|of|and|or|this|that)$/i.test(left) ? 4 : /[,;:!?]$/.test(left) ? -3 : 0;
    const score=Math.abs(a-b)+penalty;
    if (score<cost) {cost=score;best=left+'\n'+right;}
  }
  return best;
}

type Word = {token:string;start:number;end:number};
type Group = {text:string;start:number;end:number;words:Word[]};
const letters=(text:string)=>text.replace(/\s/g,'').length;
const needsRepair=(g:Group)=>g.text.split('\n').some(line=>line.length>42) ||
  g.text.length>8 && letters(g.text)*1000>24*(g.end-g.start);
const stops=/[?!\.]["'”)]?$/u;

// A candidate's clock comes exclusively from its first and last words. Even a
// very short line must pass the speed limit; splitting it into flashes does not
// make it readable. Two short complete thoughts can share a cue on separate rows.
function regroup(words:Word[],limit:number):Group|null {
  const start=words[0]!.start,end=words.at(-1)!.end;
  if(end-start<420 || end-start>3600) return null;
  // A recognizer can attach a zero-duration prefix to the start of the next
  // word. Keep those together; never infer an end time for a free-standing token.
  if(words.some((w,i)=>w.end===w.start && w.end!==words[i+1]?.start)) return null;
  const phrase=words.map(w=>w.token).join(' ');
  if(phrase.length>85 || letters(phrase)*1000>=24*(end-start)) return null;
  let period=0;
  for(let i=1;i<words.length;i++){
    const prev=words[i-1]!;
    const gap=words[i]!.start-prev.end;
    if(gap>480) return null;
    if(stops.test(prev.token)){
      if(period || gap>240 || end-start>2400) return null;
      period=i;
    }
  }
  let text='';
  if(period){
    const left=words.slice(0,period).map(w=>w.token).join(' ');
    const right=words.slice(period).map(w=>w.token).join(' ');
    if(left.length>42 || right.length>42 || width(left)>limit || width(right)>limit || joined(left,right))return null;
    text=left+'\n'+right;
  }else text=wrap(phrase,limit,true);
  return text?{start,end,text,words}:null;
}

// Reconsider only a flagged group and at most one neighbouring group. A bad
// window is left as-is unless every resulting cue is readable in its own right.
function alternative(rows:Group[],limit:number):Group[]|null {
  const words=rows.flatMap(g=>g.words);
  if(!words.length || words.length>64 || words[0]!.start!==rows[0]!.start ||
    words.at(-1)!.end!==rows.at(-1)!.end || words.some((w,i)=>w.end<w.start || i>0&&w.start<words[i-1]!.end))return null;
  const whole=regroup(words,limit);
  if(whole)return [whole];
  let best:Group[]|null=null,cost=Infinity;
  for(let i=1;i<words.length;i++){
    const left=regroup(words.slice(0,i),limit);
    if(!left)continue;
    const right=regroup(words.slice(i),limit);
    if(!right || joined(left.text,right.text))continue;
    const speed=(g:Group)=>letters(g.text)*1000/(g.end-g.start);
    const score=Math.max(speed(left),speed(right))+
      (/\b(?:the|a|an|to|with|for|of|and|or|not|never)$/i.test(left.text)?6:0)-
      (stops.test(left.text)?6:/[,;:]$/.test(left.text)?3:0);
    if(score<cost){cost=score;best=[left,right];}
  }
  return best;
}

function repaired(rows:Group[],limit:number) {
  const done:Group[]=[];
  for(let i=0;i<rows.length;i++){
    const row=rows[i]!;
    if(!needsRepair(row)){done.push(row);continue;}
    const self=alternative([row],limit);
    if(self){done.push(...self);continue;}
    const next=rows[i+1];
    const ahead=next&&alternative([row,next],limit);
    if(ahead){done.push(...ahead);i++;continue;}
    const prev=done.at(-1);
    const behind=prev&&alternative([prev,row],limit);
    if(behind){done.pop();done.push(...behind);continue;}
    done.push(row);
  }
  return done;
}

/** Use the planned inserts, including appending to an existing film and repeated or reordered sources.
 * ASR text stays transient until the user explicitly chooses a new draft subtitle track. */
export function draftVtt(ops: PlannedOp[], draft: EnglishDraft, styling?: Styling): string | null {
  if (!draft.length || draft.length !== ops.length) return null;
  const lines = ['WEBVTT',''];
  const limit = styling?.captions==='bold' ? 15 : 17;
  const settings = styling ? ' line:'+linePct[styling.zone]+'%,center position:50% size:90% align:center' : '';
  if (styling) lines.push('STYLE',stylesheet(styling),'');
  let last = 0, cues = 0;
  for (const [i,part] of draft.entries()) {
    const op = ops[i]!;
    if (op.op !== 'insert' || typeof op.at !== 'number' || !Number.isFinite(op.at)) return null;
    const clip = op.clip;
    if (!clip || typeof clip==='string' || clip.src !== part.path || clip.time?.[0] !== part.start || clip.time?.[1] !== part.end) return null;
    const at = op.at;
    const groups:Group[]=[];
    let words:Word[]=[];
    let line = '', start = 0, end = 0;
    const flush = () => {
      if (!line) return;
      const text=styling ? wrap(line,limit)||line : line;
      groups.push({text,start,end,words});
      words=[];
      line = '';
      last = end;
    };
    for (const w of part.words) {
      const token = w.token.trim().replace(/\s+/g, ' ');
      if (!token || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < part.start || w.end > part.end || w.end < w.start) return null;
      const a = Math.round((at+w.start-part.start)*1000);
      const b = Math.round((at+w.end-part.start)*1000);
      if (line && (line.length+token.length > 60 || a-end > 480 || b-start > 3600 || /[.?!]$/.test(line) ||
          (styling && !wrap(line+' '+token,limit)))) flush();
      if (!line) start = Math.max(a,last);
      end = Math.min(Math.round((at+part.end-part.start)*1000), Math.max(start+1,b,line ? end : 0));
      if (end <= start) return null;
      if(styling?.repairCaptions)words.push({token,start:a,end:b});
      line += (line ? ' ' : '') + token;
    }
    flush();
    // Use at most 90% of the 90%-wide cue box, including on narrow portrait
    // screens. The remaining margin covers stroke and glyph estimate error.
    const size=styling?.captions==='bold'?5.2:styling?.captions==='clean'?4.6:4.8;
    for(const g of (styling?.repairCaptions?repaired(groups,.90*90/size):groups)){
      cues++;
      if(styling)lines.push('c'+cues);
      lines.push(stamp(g.start)+' --> '+stamp(g.end)+settings,
        g.text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),'');
    }
  }
  return cues ? lines.join('\n')+'\n' : null;
}
