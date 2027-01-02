import type { Op } from '@bobbyfilm/film/page';
import type { EnglishDraft, TeamRequest } from 'bobbyfilm/editor';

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
function wrap(line:string, limit:number) {
  if (width(line)<=limit) return line;
  let best='', cost=Infinity;
  for (const m of line.matchAll(/ /g)) {
    const left=line.slice(0,m.index), right=line.slice(m.index!+1);
    const a=width(left), b=width(right);
    if (a>limit || b>limit) continue;
    const penalty=/\b(the|a|an|to|my|with|for|of|and|or|this|that)$/i.test(left) ? 4 : /[,;:!?]$/.test(left) ? -3 : 0;
    const score=Math.abs(a-b)+penalty;
    if (score<cost) {cost=score;best=left+'\n'+right;}
  }
  return best;
}

/** Use the planned inserts, including appending to an existing film and repeated or reordered sources.
 * ASR text stays transient until the user explicitly chooses a new draft subtitle track. */
export function draftVtt(ops: Op[], draft: EnglishDraft, styling?: Styling): string | null {
  if (!draft.length || draft.length !== ops.length) return null;
  const lines = ['WEBVTT',''];
  const limit = styling?.captions==='bold' ? 15 : 17;
  const settings = styling ? ' line:'+linePct[styling.zone]+'%,center position:50% size:90% align:center' : '';
  if (styling) lines.push('STYLE',stylesheet(styling),'');
  let last = 0, cues = 0;
  for (const [i,part] of draft.entries()) {
    const op = ops[i]!;
    if (op.op !== 'insert' || typeof op.at !== 'number' || !Number.isFinite(op.at)) return null;
    const clip = op.clip as {src?: string; time?: number[]};
    if (clip.src !== part.path || clip.time?.[0] !== part.start || clip.time?.[1] !== part.end) return null;
    const at = op.at;
    let line = '', start = 0, end = 0;
    const flush = () => {
      if (!line) return;
      const text=styling ? wrap(line,limit)||line : line;
      cues++;
      if (styling) lines.push('c'+cues);
      lines.push(stamp(start) + ' --> ' + stamp(end) + settings, text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'), '');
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
      line += (line ? ' ' : '') + token;
    }
    flush();
  }
  return cues ? lines.join('\n')+'\n' : null;
}
