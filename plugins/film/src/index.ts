/**
 * `@bobbyfilm/film/page`: the film library's page side (plugins/film/src), what a workbench that shows or changes a film
 * builds on instead of making its own. Cut, Screening, Motion and Color use the same; a plugin of anyone's that requires
 * the film library imports it by this name (the page's import map), as it imports `bobbyfilm/editor`. It reaches the
 * editor only by `bobbyfilm/editor/base` (and types of `bobbyfilm/editor`), and the editor reaches it only by this name.
 *
 * Its model (model.ts) needs no page: the film read and written, its time, how its clips look, its picture, its
 * subtitles, its timeline and the edits planned on it, export settings, its things as the chat names them, how two
 * films differ. Node and a worker get that alone by the same name (the package's `./film`). Here it adds what draws and
 * plays the film (Preview, a frame of it drawn as it plays; Player, its clock and sound; the player's controls and its
 * settings) and what asks Editor for it (export jobs, covers, the film's subtitles made from its speech).
 *
 * Reading and writing bobbyfilm.html are `bobbyfilm/editor`'s `project(id).film` (`read`, `write`).
 */
import React from 'react';
import { pluginApi, projectCalls } from 'bobbyfilm/editor/base';
import { addPluginWords, lookup, projectEvents, provideParts, type Parts, type ProjectRecord as FilmProject } from 'bobbyfilm/editor';
import type { Film as FilmOfApi, MotionBlur as FilmMotionBlur, Op as FilmOp, ProjectFilm, ProjectSettings as FilmProjectSettings } from './lib/records.ts';
import { VersionPreview } from './history/VersionPreview.tsx';
import { CaptionsPane, type CaptionsActions, type CaptionsSource } from './library/CaptionsPane.tsx';
import { CoversPane, type CoversActions, type CoversLine } from './library/CoversPane.tsx';
import { TextStyleSample } from './library/TextStyleSample.tsx';
import { CapabilityToolbox } from './library/CapabilityToolbox.tsx';
import { TransitionOnPicture } from './library/OnPicture.tsx';
import { FilmDeveloperSettings, FilmSettings } from './player/settings-rows.tsx';
import { gradeFilter, type Grade } from './lib/grade.ts';
import { FILM } from './lib/film-links.ts';
import { readLastSubtitleStyle } from './lib/subtitles.ts';

/* the film library's own words (i18n/), said as `plugin.film.…` */
addPluginWords('film', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));
export * from './model';

/* played */
export * from './player/player';
export * from './player/Preview';
export { useSettledProblem } from './player/use-settled-problem';
export * from './lib/preview-prefs';
/* the player's controls, as the edit's and Screening's: play and pause, the sound's level, full screen, speed */
export { FullscreenButton, mediaButton, SpeedFace } from './controls/MediaButtons';
export {
  Icon, PATH_PAUSE, PATH_PLAY, PlayerControlsBar, VolumeControl, type PlayerControlsBarProps,
} from './controls/controls-bar';

/* asked of Editor: export jobs, covers, the film's subtitles */
export * from './lib/export-jobs';
export * from './lib/covers';
export * from './lib/subtitles';
/* Editor's subtitles answer; a subtitle track as bobbyfilm.html declares it is FilmCaptionTrack */
export type { FilmCaptions } from './lib/subtitles';

/*
 * The film's routes in Editor, as a workbench that changes a film asks them (each takes the project's id first): the
 * film read (`film`) and changed by ops (`edit`), one started where there is none (`startFilm`); a page clip's file
 * read and written (`readPage`, `writePage`); a part of the film kept as a film of its own and opened (`writePartFilm`,
 * `readPartFilm`, `openPartFilm`); a clip brought from another project (`bringClip`); sound measured (`loudness`,
 * `mixLoudness`); files the film names that are gone (`missingMedia`); its cover (`setCover`); its markers; a still made
 * from a clip (`freezeFrame`); its settings (frame rate, tracks' names and heights, motion blur).
 */
/* the film library's own routes (plugins/film/server.mjs, under `/api/plugins/film/`), and Editor's a film asks too
   (`projectCalls`): each read when called, not as the module loads, as the page loads the editor's modules and this one
   each by its name */
const film = () => pluginApi('film');
const p = (id: string) => `projects/${encodeURIComponent(id)}`;
/** One of a project's timelines: its folder, name, and the project it opens as. */
export interface FilmTimeline { folder: string; name: string; main: boolean; id: string; nests: string[] }

/** P06: one structured problem found in a rendered output. */
export interface FilmFinding {
  findingId: string;
  kind: 'flash' | 'jump' | 'still' | 'dark' | 'silence'
    | 'caption-out-of-range' | 'caption-overlap' | 'caption-missing' | 'caption-qualifier' | 'caption-number' | 'caption-currency' | 'caption-missing-word' | 'caption-added-word'
    | 'content-version' | 'content-missing' | 'content-repeated-claim'
    | 'quality-blur' | 'quality-overexposed' | 'quality-shake'
    | 'sound-missing-track' | 'sound-clipping' | 'sound-cut' | 'sound-tail-silence' | 'sound-music-overSpeech'
    | 'duplicate-exact' | 'duplicate-similar' | 'duplicate-rerecord';
  severity: 'risk' | 'info'; space: 'film' | 'sound' | 'caption' | 'content';
  rangeMs: [number, number];
  evidence: { detail: string; ms: number; fps?: number; durationMs?: number; checked?: boolean; human?: string };
  status: 'pending' | 'design' | 'to-fix' | 'watched' | 'listened';
  reviewer: string | null; note?: string; reviewedAt?: number;
  ruleVersion: string; outputHash: string;
}
/** P06: a review bound to one file's content hash; human checks never inherit across a re-export. */
export interface FilmReview {
  outputId: string; outputHash: string; ruleVersion: string; projectRev: string | null;
  /** CUT19: the exported file's real frame rate and length (ms), measured from the file; absent on older reports */
  output?: { fps: number; durationMs: number; variable?: boolean };
  findings: FilmFinding[];
  checks: { watched: boolean; listened: boolean; evaluated: boolean; published: boolean };
  createdAt: number;
}

export const filmApi = {
  film: (id: string, signal?: AbortSignal) => projectCalls.read(id, signal) as Promise<ProjectFilm>,
  /** the film changed by ops from the revision `base` (`undo`: the edit puts back an earlier one: Editor keeps the
      person's edits over an agent's writes until then) */
  edit: (id: string, base: string | null, ops: FilmOp[], undo = false, strictBase = false) =>
    film().post<{ text: string; rev: string; value: FilmOfApi; doc: FilmOfApi; rebased: boolean }>(`${p(id)}/edit`, { base, ops, ...(undo ? { undo: true } : {}), ...(strictBase ? { strictBase: true } : {}) }),
  /** the film started as it is, empty, in a project with no film yet: bobbyfilm.html written (nothing done to one with a film) */
  startFilm: (id: string) => film().post<{ rev: string }>(`${p(id)}/film`),
  get readPage() { return projectCalls.readPage; },
  get writePage() { return projectCalls.writePage; },
  /** a compound clip's film written in a folder of its own under parts/: that folder */
  writePartFilm: (id: string, name: string, part: FilmOfApi) => film().post<{ folder: string }>(`${p(id)}/films`, { name, film: part }),
  /** a compound clip's film, as it says */
  readPartFilm: (id: string, folder: string) => film().get<{ film: FilmOfApi }>(`${p(id)}/films?folder=${encodeURIComponent(folder)}`),
  /** a compound clip's film opened to edit: a project of its own, served from this one's folder */
  openPartFilm: (id: string, folder: string) => film().post<{ project: FilmProject }>(`${p(id)}/films/open`, { folder }),
  /** a clip of project `from` brought into this one with the files it needs (layers pasted from there): its src here */
  bringClip: (id: string, from: string, clip: Record<string, unknown> & { src: string }) =>
    film().post<{ clip: Record<string, unknown> & { src: string } }>(`${p(id)}/bring`, { from, clip }).then((r) => r.clip),
  get loudness() { return projectCalls.loudness; },
  /** how loud the film's sound is as mixed, before any loudness target or limiter: integrated LUFS (null: silent) and true peak */
  mixLoudness: (id: string, sounds: readonly unknown[], duration: number) =>
    film().post<{ lufs: number | null; peak: number | null }>(`${p(id)}/mix-loudness`, { sounds, duration }),
  get missingMedia() { return projectCalls.missingMedia; },
  /** the project's cover: a picture from this computer, a picture of the project, or the film at `ms` (the film's own route) */
  setCover: (id: string, from: { file: Blob } | { path: string } | { ms: number }) => ('ms' in from
    ? film().post<{ cover: number | null }>(`${p(id)}/cover/frame`, from).then((r) => r.cover)
    : projectCalls.setCover(id, from)),
  /** one controlled, silent overlay: planned and checked on a copy of the film as it is now, written only by the
      ordinary edit route after the person confirms. The candidate is never applied here. */
  assistPreview: (id: string, input: { baseRev?: string | null, fps?: number, filmMs?: [number, number], clip?: { id: string, src: string, sourceMs: [number, number] }, source?: { kind: 'asset' | 'clip', assetId?: string, sourceMs?: [number, number] }, trackIndex?: number }) =>
    film().post<{ plan: { planId: string; baseRev: string; filmMs: [number, number]; src: string; clipId: string; volume: number }; ops: FilmOp[]; candidate: FilmOfApi | null; verdict: { verdict: 'allow' | 'reject'; reason: { code: string; message?: string } | null }; rev: string }>(`${p(id)}/assist/preview`, input),
  /** re-check a previewed plan against the film as it is now; the returned ops are the only ones allowed to write */
  assistCommit: (id: string, input: { plan: unknown; receipt?: unknown }) =>
    film().post<{ code: string; ops: FilmOp[]; receipt: unknown; rev: string }>(`${p(id)}/assist/commit`, input),
  /** P1-17 AI 批改：四种范围（当前片段/单条/选中多条/整批）的预览、确认、失败重试与撤销 */
  assistRefine: {
    scope: (id: string) => film().get<{ scopes: string[]; capabilities: string[] }>(`${p(id)}/assist/refine/scope`),
    preview: (id: string, input: Record<string, unknown>) =>
      film().post<{ ok: boolean; batchId: string; total: number; affected: number; ops: FilmOp[]; candidate: FilmOfApi | null; verdict: { verdict: string; reason: { code: string; message?: string } | null } }>(`${p(id)}/assist/refine/preview`, input),
    confirm: (id: string, input: { plan: unknown; confirmCount: number; baseRev?: string }) =>
      film().post<{ rev: string; refine: Record<string, unknown>; undo: { batchId: string; rev: string; text: string } }>(`${p(id)}/assist/refine/confirm`, input),
    retry: (id: string, input: { previous: unknown; clipIds?: string[]; capability?: string; input?: Record<string, unknown> }) =>
      film().post<{ ok: boolean; batchId: string; affected: number; ops: FilmOp[] }>(`${p(id)}/assist/refine/retry`, input),
    undo: (id: string, input: { batchId: string; rev: string; text: string; base: string }) =>
      film().post<{ rev: string }>(`${p(id)}/assist/refine/undo`, input),
  },
  /** where the last controlled edit reached, kept in the project so reopening can say what is in use */
  assistState: (id: string) => film().get<{ state: Record<string, unknown> | null }>(`${p(id)}/assist/state`).then((r) => r.state),
  putAssistState: (id: string, state: Record<string, unknown>) => film().put<{ state: Record<string, unknown> }>(`${p(id)}/assist/state`, { state }).then((r) => r.state),
  /** P06 审片：对一个已登记的导出输出逐帧检测；同字节复用旧报告，重导出后新报告从零开始。 */
  review: (id: string, input: { outputId?: string; path?: string; fps?: number }) =>
    film().post<{ report: FilmReview; reused: boolean; file: string }>(`${p(id)}/reviews`, input),
  /** 读某输出的当前报告与历史（传 file 用现文件哈希核对；旧报告仅作对照）。 */
  reviews: (id: string, opts?: { outputId?: string; file?: string }) => {
    const q = new URLSearchParams();
    if (opts?.outputId) q.set('outputId', opts.outputId);
    if (opts?.file) q.set('file', opts.file);
    const s = q.toString();
    return film().get<{ live: FilmReview | null; history: FilmReview[]; reports?: Record<string, FilmReview[]> }>(`${p(id)}/reviews${s ? `?${s}` : ''}`);
  },
  /** 第 4 批 12：独立审片窗口与编辑器共用的一份审片记录（三态筛选、五态记录、批注、返修单与增量导出）。 */
  screening: (id: string, filter?: string) =>
    film().get<{ filter: string; items: any[]; notes: any[]; visible: any[]; selection?: string[]; rangeMs?: [number, number] | null }>(`${p(id)}/screening${filter ? `?filter=${encodeURIComponent(filter)}` : ''}`),
  screeningPost: (id: string, body: Record<string, unknown>) =>
    film().post<any>(`${p(id)}/screening`, body),
  /** 标一条 finding 为设计选择 / 待改 / 已看 / 已听；报告过期时拒绝（需重新审片）。 */
  markReviewFinding: (id: string, outputId: string, findingId: string, input: { hash: string; status: string; reviewer?: string; note?: string }) =>
    film().patch<{ report: FilmReview }>(`${p(id)}/reviews/${encodeURIComponent(outputId)}/findings/${encodeURIComponent(findingId)}`, input).then((r) => r.report),
  /** P05×P06 联动：把素材侧证据对照到这份报告，追加可核对线索。 */
  linkReview: (id: string, outputId: string, input: { hash: string; wordHits?: unknown[]; pictureHits?: unknown[]; duplicates?: unknown[]; captionCues?: unknown[] }) =>
    film().post<{ report: FilmReview; added: number }>(`${p(id)}/reviews/${encodeURIComponent(outputId)}/link`, input),
  /** 回到时间线：核对报告版本与导出区间，返回成片时间能否映射回工程时间。 */
  reviewMapping: (id: string, outputId: string, file?: string) => {
    const q = file ? `?file=${encodeURIComponent(file)}` : '';
    return film().get<{ canJump: boolean; reason: string; exportType: string; offsetMs: number | null; reportRev: string | null; projectRev: string | null; reportFound: boolean }>(
      `${p(id)}/reviews/${encodeURIComponent(outputId)}/mapping${q}`);
  },
  /** its markers (`.bobbyfilm/markers.json`, the edit's lib/markers): the whole list, read and written */
  markers: (id: string) => film().get<{ markers: unknown }>(`${p(id)}/markers`).then((r) => r.markers),
  putMarkers: (id: string, markers: unknown[]) => film().put<{ markers: unknown }>(`${p(id)}/markers`, { markers }).then((r) => r.markers),
  get freezeFrame() { return projectCalls.freezeFrame; },
  /** the editor's settings of the film (`.bobbyfilm/settings.json`): its frame rate, its tracks' names and heights, motion blur */
  settings: (id: string) => film().get<{ settings: FilmProjectSettings }>(`${p(id)}/settings`).then((r) => r.settings),
  /** change some of them (null takes one away); answers them all as kept */
  patchSettings: (id: string, patch: { fps?: number | null; trackNames?: FilmProjectSettings['trackNames'] | null; trackHeights?: FilmProjectSettings['trackHeights'] | null; motionBlur?: FilmMotionBlur | null }) =>
    film().patch<{ settings: FilmProjectSettings }>(`${p(id)}/settings`, patch).then((r) => r.settings),
  /** the project's timelines (server/timelines.mjs): the main one first */
  timelines: (id: string) => film().get<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`).then((r) => r.timelines),
  /** a new timeline: blank (`from` null) or a copy of the one in folder `from` */
  newTimeline: (id: string, name: string, from: string | null) =>
    film().post<{ timelines: FilmTimeline[]; made: FilmTimeline | null }>(`${p(id)}/timelines`, { name, ...(from === null ? {} : { from }) }),
  renameTimeline: (id: string, folder: string, name: string) =>
    film().patch<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`, { folder, name }).then((r) => r.timelines),
  orderTimelines: (id: string, order: string[]) => film().patch<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`, { order }).then((r) => r.timelines),
  deleteTimeline: (id: string, folder: string) => film().delete<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines?folder=${encodeURIComponent(folder)}`).then((r) => r.timelines),
  mainTimeline: (id: string, folder: string, mainName?: string) => film().post<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines/main`, { folder, ...(mainName ? { mainName } : {}) }).then((r) => r.timelines),
};

/*
 * The library drawer's film panes, which Cut fills (each also the drawer's own, editor/parts `drawer.captions`,
 * `drawer.covers`): the film's captions (made from speech, translated, styled) and their looks, its covers, a
 * transition shown on a picture, a text style's sample.
 */
export { CaptionsPane, type CaptionsActions, type CaptionsMake, type CaptionsSource } from './library/CaptionsPane.tsx';
export { CaptionPresets, SavedLookTiles, captionLookVars, useSavedLooks } from './library/CaptionPresets.tsx';
export { CoversPane, type CoversActions } from './library/CoversPane.tsx';
export { TransitionOnPicture } from './library/OnPicture.tsx';
export { TextStyleSample } from './library/TextStyleSample.tsx';
export { CapabilityToolbox, type CapabilityToolboxProps } from './library/CapabilityToolbox.tsx';
export { capabilityApi, describe as describeCapability, groupNames as groupCapabilities, type CapabilityInfo, type CapabilityResult } from './lib/capability-api';
export { VersionPreview } from './history/VersionPreview.tsx';

/** bobbyfilm.html as read: its text, its revision, its value (null: it does not read; `problems` say why). */
export interface FilmRead { text: string; rev: string; value: FilmOfApi | null; problems: readonly string[]; missing: boolean }

/** A project's bobbyfilm.html, read and written, for a plugin that changes a film without the edit open. */
export function filmOf(projectId: string): {
  read(): Promise<FilmRead>;
  /**
   * Write `ops`, made against revision `rev` (null: whichever is there). They are applied by clip id to the film as it
   * is, as the edit's are: a film that moved on meanwhile keeps what was written to it (`rebased`), and an op whose
   * clip is gone is refused (the promise rejects with why).
   */
  write(ops: readonly FilmOp[], rev: string | null): Promise<{ rev: string; value: FilmOfApi; rebased: boolean }>;
  /** Be told each time bobbyfilm.html changed, whoever wrote it (the person, an agent, a plugin); returns the way to stop. */
  subscribe(listener: () => void): () => void;
} {
  return {
    read: async () => {
      const read = await filmApi.film(projectId);
      return { text: read.text, rev: read.rev, value: read.value, problems: read.problems, missing: Boolean(read.filmMissing) };
    },
    write: async (ops, rev) => {
      const done = await film().post<{ rev: string; value: FilmOfApi; rebased: boolean }>(`${p(projectId)}/edit`, { base: rev, ops: [...ops] });
      return { rev: done.rev, value: done.value, rebased: done.rebased };
    },
    subscribe: (listener) => projectEvents(projectId, (event) => { if (event.type === 'followed' && !event.missing && (event.file == null || event.file === FILM)) listener(); }),
  };
}

/**
 * A project made a film of the Community (editor/parts `community.film`), by the film library's routes: what of it
 * would go, its render made (the export queue asked until it is done; a render stopped rejects with code `stopped`),
 * and it shared.
 */
const communityFilm: Parts['community.film'] = {
  read: (projectId) => film().get(`${p(projectId)}/community`),
  render: async (projectId, onProgress) => {
    const made = await film().post<{ export?: { id: string } }>(`${p(projectId)}/community/render`);
    const id = made.export?.id;
    if (!id) throw new Error('Editor did not start the render.');
    const stopped = () => Object.assign(new Error('The render stopped.'), { code: 'stopped' });
    for (;;) {
      await new Promise((r) => setTimeout(r, 800));
      const queue = await film().get<{ exports: Array<{ id: string; status: string; progress: number; error?: string }> }>(`${p(projectId)}/exports?view=queue`);
      const job = queue.exports.find((x) => x.id === id);
      if (!job || job.status === 'cancelled') throw stopped();
      if (job.status === 'failed') throw job.error ? new Error(job.error) : stopped();
      if (job.status === 'done') return;
      onProgress(job.progress ?? 0);
    }
  },
  share: (projectId, request) => film().post(`${p(projectId)}/community/share`, request),
  /* its own parts: the edit, and the rest of the media (another's is called by its plugin's name) */
  label: (part) => (part === 'edit' || part === 'media'
    ? { title: lookup(`plugin.film.assetDrawer.shareFilmParts.${part}.title`), note: lookup(`plugin.film.assetDrawer.shareFilmParts.${part}.note`) }
    : undefined),
};

/**
 * The film library's page module activated (its `browser` module, ui.js, as the page opens while it is on): what it
 * fills of the editor (editor/parts): a version of the project played in its history, its groups of Settings,
 * the drawer's captions and covers panes, a text look's sample, a look's filter, a transition on a picture, the
 * subtitle look a new project starts with.
 */
export function activate({ plugin }: { plugin: string }): void {
  provideParts(plugin, {
    'history.preview': VersionPreview,
    'settings': FilmSettings,
    'settings.developer': FilmDeveloperSettings,
    'drawer.captions': ({ actions, source }) => React.createElement(CaptionsPane, { actions: actions as CaptionsActions, source: source as CaptionsSource }),
    'drawer.covers': ({ actions, category, line }) => React.createElement(CoversPane, { actions: actions as CoversActions, category, line: line as CoversLine }),
    'library.textSample': TextStyleSample as never,
    'library.lookFilter': (item) => (item.grade ? gradeFilter(item.id, item.grade as Grade) : undefined),
    'library.onPicture': TransitionOnPicture as never,
    'capability.toolbox': CapabilityToolbox as never,
    'project.create': () => { const subtitleStyle = readLastSubtitleStyle(); return subtitleStyle ? { subtitleStyle } : {}; },
    'community.film': communityFilm,
  });
}
