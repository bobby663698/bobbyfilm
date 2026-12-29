/**
 * The 78 allow-listed pure capabilities (batches 2-6) are reachable at the film plugin's
 * `/projects/:project/capabilities` (list) and `POST /projects/:project/capability/:name` (call). This is the editor's
 * thin client for those routes: a named capability is looked up from the list, invoked with a JSON body, and the
 * result is returned to the caller. Nothing here writes a film — a caller that needs an edit hands the returned ops
 * to the ordinary edit route. Kept free of renderer/model/ACP dependencies.
 */
import { pluginApi } from 'bobbyfilm/editor';

export interface CapabilityResult {
  ok: boolean;
  reason?: string;
  message?: string;
  value?: unknown;
}

/** The capabilities a project's film plugin exposes, grouped for a toolbox. */
export interface CapabilityInfo {
  name: string;
  group: string;
  method: string;
}

/** One clip of the film on disk, as the apply panel needs to choose a target. */
export interface CapabilityClip {
  id: string;
  src: string;
  name: string;
  usage: number;
  at: number;
  time: number[];
  speed: number;
  volume: number;
  track: number;
  locked: boolean;
}

export interface CapabilityClips {
  rev: string;
  clips: CapabilityClip[];
  applyable: string[];
}

/** The film text captured before one apply, so it can really be taken back. */
export interface CapabilityUndo {
  rev: string;
  text: string;
}

const GROUP_OF: Record<string, string> = {
  ui: '界面', library: '素材', perf: '性能', edit: '剪辑', anim: '动画', tool: '工具',
  color: '调色', audio: '音频', caption: '字幕', community: '社区', preview: '预览',
  effect: '效果', mask: '蒙版', template: '模板', regression: '验收', multicam: '多机位',
  track: '跟踪', version: '版本', assist: '辅助',
};

/** Split `edit.trimMove` into its group and method for display. */
export function describe(name: string): CapabilityInfo {
  const dot = name.indexOf('.');
  const group = dot > 0 ? name.slice(0, dot) : 'other';
  return { name, group: GROUP_OF[group] ?? group, method: dot > 0 ? name.slice(dot + 1) : name };
}

/** Group a flat name list by its leading namespace, preserving the server's sort order. */
export function groupNames(names: string[]): Array<{ group: string; items: CapabilityInfo[] }> {
  const map = new Map<string, CapabilityInfo[]>();
  for (const name of names) {
    const info = describe(name);
    if (!map.has(info.group)) map.set(info.group, []);
    map.get(info.group)!.push(info);
  }
  return [...map].map(([group, items]) => ({ group, items }));
}

/** Client for one project's capabilities. `project` is encoded by the plugin api. */
export function capabilityApi(project: string) {
  const film = pluginApi('film', { project });
  const base = `projects/${encodeURIComponent(project)}`;
  return {
    /** The allow-listed names, sorted. */
    async list(): Promise<string[]> {
      const r = await film.get<{ names: string[] }>(`${base}/capabilities`);
      return Array.isArray(r?.names) ? r.names : [];
    },
    /** Call one capability with a JSON input object. A refusal is returned, never thrown as a silent success. */
    async invoke(name: string, input: unknown): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/capability/${encodeURIComponent(name)}`, input ?? {});
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        return { ok: false, reason: err?.data?.reason ?? 'CALL_FAILED', message: err?.message ?? String(e) };
      }
    },
    /** The clips of the current film and the names that can really be applied to it. */
    async clips(): Promise<CapabilityClips> {
      const r = await film.get<CapabilityClips>(`${base}/capability/clips`);
      return { rev: r?.rev ?? '', clips: Array.isArray(r?.clips) ? r.clips : [], applyable: Array.isArray(r?.applyable) ? r.applyable : [] };
    },
    /** Apply one of the six real capabilities to the current film; 409 means the film changed. */
    async apply(name: string, input: unknown, rev: string): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/capability/apply`, { name, input, base: rev });
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        const reason = err?.data?.reason ?? (err?.status === 409 ? 'CONFLICT' : 'APPLY_FAILED');
        return { ok: false, reason, message: err?.message ?? String(e) };
      }
    },
    /** Real automatic music ducking: FFmpeg speech detection on the voice clip -> volumeKeys on the music clip only. */
    async autoDucking(input: unknown, rev: string): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/auto-ducking`, { ...(typeof input === 'object' && input ? input : {}), base: rev });
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        return { ok: false, reason: err?.data?.reason ?? (err?.status === 409 ? 'CONFLICT' : 'DUCK_FAILED'), message: err?.message ?? String(e) };
      }
    },
    /** Real automatic colour: sample RGB frames from selected clips and an optional reference, write --fx-* grades. */
    async autoColor(input: unknown, rev: string): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/auto-color`, { ...(typeof input === 'object' && input ? input : {}), base: rev });
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        return { ok: false, reason: err?.data?.reason ?? (err?.status === 409 ? 'CONFLICT' : 'COLOR_FAILED'), message: err?.message ?? String(e) };
      }
    },
    /** Real clip-scoped effects: bake denoise/deflicker/motion blur/optical-flow slow motion for one clip. */
    async clipEffects(input: unknown, rev: string): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/clip-effects`, { ...(typeof input === 'object' && input ? input : {}), base: rev });
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        return { ok: false, reason: err?.data?.reason ?? (err?.status === 409 ? 'CONFLICT' : 'EFFECT_FAILED'), message: err?.message ?? String(e) };
      }
    },
    /** Take back one apply with the snapshot the apply returned. */
    async undo(snapshot: CapabilityUndo, rev: string): Promise<CapabilityResult> {
      try {
        const value = await film.post<unknown>(`${base}/capability/undo`, { ...snapshot, base: rev });
        return { ok: true, value };
      } catch (e) {
        const err = e as { status?: number; message?: string; data?: { reason?: string } };
        const reason = err?.data?.reason ?? (err?.status === 409 ? 'CONFLICT' : 'UNDO_FAILED');
        return { ok: false, reason, message: err?.message ?? String(e) };
      }
    },
  };
}
