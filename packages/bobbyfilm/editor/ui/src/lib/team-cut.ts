/** One active Cut view per project. Keep the writer in Cut: the chat gets no filesystem access. */
export type TeamSource = {path:string; size:number; mtimeMs:number; durationMs?:number; missing:boolean};
export type TeamShot = {
  path:string; start:number; end:number; role:string; description:string;
  words?: {token:string; start:number; end:number}[];
};
export type TeamRequest = { rev:string; sources:TeamSource[]; shots:TeamShot[]; captions:boolean; follow:boolean };
export type TeamResult = { rev:string; at:number; captions?:string };
interface TeamCut {
  state: () => {rev:string; sources:TeamSource[]};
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
export function checkTransfer(req:TeamRequest, rev:string, media:TeamSource[]) {
  if (!rev || rev!==req.rev) throw Error('时间线已更改。请重新分析，不会覆盖手动修改。');
  if (!req.shots.length || req.shots.length>64) throw Error('分镜数量无效。');
  for (const shot of req.shots) {
    const from=req.sources.find(f=>f.path===shot.path);
    const now=media.find(f=>f.path===shot.path);
    if (!from || !now || now.missing || now.size!==from.size || now.mtimeMs!==from.mtimeMs) throw Error('素材已变化或离线，请重新分析。');
    if (!(shot.start>=0 && Number.isFinite(shot.end) && shot.end>shot.start)) throw Error('分镜区间无效。');
    if (req.captions && !Array.isArray(shot.words)) throw Error('缺少英文词时间，请检查本机转写模型。');
  }
}
