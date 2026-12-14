export type Shot = { id: string; in: number; out: number; track: string; kind?: string };
export type Project = {
  version: number; title: string; fps: number; resolution: string;
  aspect: string; duration_seconds: number; shots: Shot[];
};
export type Loaded = { dir: string; project: Project; shots: string[] };
export type Template = { id: string; name: string; aspect: string; fps: number; duration: number };
export type ExportResult = { frames: number; framesDir: string; mp4: string | null };

export type Api = {
  openProject: () => Promise<string | null>;
  loadProject: (dir?: string | null) => Promise<Loaded>;
  saveProject: (dir: string, project: Project) => Promise<boolean>;
  readShot: (dir: string, id: string) => Promise<string | null>;
  writeShot: (dir: string, id: string, html: string) => Promise<boolean>;
  shotBase: (dir: string, id: string) => Promise<string>;
  exportFrames: (dir: string, project: Project) => Promise<ExportResult>;
  snapshot: (dir: string) => Promise<string>;
  restore: (dir: string, snap: string) => Promise<boolean>;
  listTemplates: () => Promise<Template[]>;
  listProjects: () => Promise<{ dir: string; project: Project }[]>;
  createProject: (templateId: string, title: string) => Promise<string | null>;
  listAssets: (dir: string) => Promise<string[]>;
  importAssets: (dir: string) => Promise<string[]>;
  readModels: () => Promise<Record<string, unknown>>;
  writeModels: (data: Record<string, unknown>) => Promise<boolean>;
  reveal: (p: string) => Promise<void>;
  onExportProgress: (fn: (p: { percent: number; frame: number; total: number }) => void) => () => void;
};

export const api = (window as unknown as { bobbyfilm?: Api }).bobbyfilm;
export const $ = (id: string) => document.getElementById(id) as HTMLElement;
export const el = (tag: string, cls = "", text = ""): HTMLElement => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
