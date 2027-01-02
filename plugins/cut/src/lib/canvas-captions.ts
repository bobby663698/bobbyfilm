import type { Op } from '@bobbyfilm/film/page';
import type { EnglishDraft } from 'bobbyfilm/editor';

function stamp(ms: number) {
  const pad = (n: number, width=2) => String(Math.floor(n)).padStart(width, '0');
  return pad(ms/3600000) + ':' + pad(ms/60000%60) + ':' + pad(ms/1000%60) + '.' + pad(ms%1000,3);
}

/** Use the planned inserts, including appending to an existing film and repeated or reordered sources.
 * ASR text stays transient until the user explicitly chooses a new draft subtitle track. */
export function draftVtt(ops: Op[], draft: EnglishDraft): string | null {
  if (!draft.length || draft.length !== ops.length) return null;
  const lines = ['WEBVTT',''];
  let last = 0;
  for (const [i,part] of draft.entries()) {
    const op = ops[i]!;
    if (op.op !== 'insert' || typeof op.at !== 'number' || !Number.isFinite(op.at)) return null;
    const clip = op.clip as {src?: string; time?: number[]};
    if (clip.src !== part.path || clip.time?.[0] !== part.start || clip.time?.[1] !== part.end) return null;
    const at = op.at;
    let line = '', start = 0, end = 0;
    const flush = () => {
      if (!line) return;
      lines.push(stamp(start) + ' --> ' + stamp(end), line.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'), '');
      line = '';
      last = end;
    };
    for (const w of part.words) {
      const token = w.token.trim().replace(/\s+/g, ' ');
      if (!token || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < part.start || w.end > part.end || w.end < w.start) return null;
      const a = Math.round((at+w.start-part.start)*1000);
      const b = Math.round((at+w.end-part.start)*1000);
      if (line && (line.length+token.length > 60 || a-end > 480 || b-start > 3600 || /[.?!]$/.test(line))) flush();
      if (!line) start = Math.max(a,last);
      end = Math.min(Math.round((at+part.end-part.start)*1000), Math.max(start+1,b,line ? end : 0));
      if (end <= start) return null;
      line += (line ? ' ' : '') + token;
    }
    flush();
  }
  return lines.length > 2 ? lines.join('\n')+'\n' : null;
}
