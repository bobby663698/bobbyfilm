/** One active Cut view per project. Keep the writer in Cut: the chat gets no filesystem access. */
export type TeamSource = {path:string; size:number; mtimeMs:number; durationMs?:number; missing:boolean};
export type TeamShot = {
  path:string; start:number; end:number; role:string; description:string;
  words?: {token:string; start:number; end:number}[];
};
export type TeamRequest = {
  rev:string; sources:TeamSource[]; shots:TeamShot[]; captions:boolean; follow:boolean;
  /** Source times in seconds, at relative to the appended programme, never the current playhead. */
  overlays?:{path:string; start:number; end:number; at:number}[];
  styling?:{captions:'classic'|'clean'|'bold'; zone:'top'|'middle'|'bottom'; motion:boolean; sound?:string; repairCaptions?:boolean};
  soundSource?:TeamSource;
};
export type TeamResult = { rev:string; at:number; captions?:string };
interface TeamCut {
  state: () => {rev:string; sources:TeamSource[]; sounds?:TeamSource[]; stage?:{w:number;h:number}};
  preview: (path:string) => string;
  preparePreview?: (path:string,signal:AbortSignal) => Promise<string>;
  append: (request:TeamRequest) => Promise<TeamResult>;
  seek: (seconds:number) => void;
}
const active = new Map<string,TeamCut>();
export function bindTeamCut(id:string,cut:TeamCut) {
  active.set(id,cut);
  return () => { if (active.get(id) === cut) active.delete(id); };
}
export function teamCut(id:string):TeamCut {
  const view=active.get(id);
  if (!view) throw Error('请先打开当前项目的剪辑页，等待素材加载。');
  return view;
}
const ms=(time:number)=>Math.round(time*1000);

function unchanged(snapshot:TeamSource|undefined, current:TeamSource|undefined):current is TeamSource {
  return !!(snapshot && current && !snapshot.missing && !current.missing && current.path===snapshot.path &&
    current.size===snapshot.size && current.mtimeMs===snapshot.mtimeMs &&
    (snapshot.durationMs==null || snapshot.durationMs===current.durationMs));
}

export function checkTransfer(req:TeamRequest, rev:string, media:TeamSource[], sounds:TeamSource[] = []):TeamRequest {
  if (!rev || rev!==req.rev) throw Error('时间线已更改。请重新分析，不会覆盖手动修改。');
  if (!req.shots.length || req.shots.length>64) throw Error('分镜数量无效。');
  const duration=(clip:{path:string; start:number; end:number}, detail:boolean)=>{
    const from=req.sources.find(f=>f.path===clip.path);
    const now=media.find(f=>f.path===clip.path);
    if (!unchanged(from,now)) throw Error('素材已变化或离线，请重新分析。');
    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.end) || clip.start<0 ||
        !Number.isSafeInteger(ms(clip.end)) || ms(clip.end)<=ms(clip.start)) throw Error('分镜区间无效。');
    if ((detail || now.durationMs!=null) && (!now.durationMs || !Number.isFinite(now.durationMs) ||
        ms(clip.end)>Math.round(now.durationMs))) throw Error('分镜超出素材时长或仍在读取，请重新分析。');
    return ms(clip.end)-ms(clip.start);
  };
  let length=0;
  for (const shot of req.shots) {
    length+=duration(shot,false);
    if (req.captions && !Array.isArray(shot.words)) throw Error('缺少英文词时间，请检查本机转写模型。');
  }
  if ((req.overlays?.length??0)>64) throw Error('细节镜头数量无效。');
  let cursor=0;
  for (const shot of [...(req.overlays??[])].sort((a,b)=>a.at-b.at)) {
    const span=duration(shot,true);
    if (!Number.isFinite(shot.at) || shot.at<0 || ms(shot.at)<cursor || ms(shot.at)+span>length)
      throw Error('细节镜头重叠或超出本次剪辑范围，请调整后重试。');
    cursor=ms(shot.at)+span;
  }
  const style=req.styling;
  if (style && (!['classic','clean','bold'].includes(style.captions) ||
      !['top','middle','bottom'].includes(style.zone) || typeof style.motion!=='boolean' || style.repairCaptions!=null && typeof style.repairCaptions!=='boolean')) throw Error('包装选项无效。');
  if (style?.sound) {
    const now=sounds.find(f=>f.path===style.sound);
    if (!unchanged(req.soundSource,now) || !now.durationMs || !Number.isFinite(now.durationMs) || now.durationMs<1)
      throw Error('音效已变化、离线或时长未知，请重新选择。');
    // An import can finish probing while the user reviews the plan. Pin its
    // duration after validating file identity, then recheck it before commit.
    return {...req,soundSource:{...now}};
  }
  return req;
}
