/**
 * The home's recent projects (HomeChat): what the projects list gives, read for its cover cards and for a drop of
 * files that starts a project of its own.
 */

export interface HomeProject {
  id: string;
  name: string;
  openedAt: number;
  createdAt?: number;
  /** how long its work plays, in seconds (Editor's project facts) */
  duration?: number;
  /** how many clips its film has (Editor's project facts, once the film was drawn) */
  clips?: number;
  /** clips marked as passed in review (0 until clip review states are kept with the project) */
  approved?: number;
  coverVersion?: string;
  missing?: boolean;
}

/** The project's poster as Editor serves it; none when it has no confirmed cover yet. */
export function posterFor(project: { id: string; coverVersion?: string }): string | undefined {
  if (!project.coverVersion) return undefined;
  return `/api/projects/${encodeURIComponent(project.id)}/poster?design=${encodeURIComponent(project.coverVersion)}`;
}

/** A project's name from the first file dropped: its name without the ending; `fallback` when that leaves nothing. */
export function projectNameFromFile(name: string, fallback: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[A-Za-z0-9]{1,8}$/, '').replace(/\s+/g, ' ').trim();
  return (stem || fallback).slice(0, 40);
}

/** Seconds as a running time: 344 → "05:44", 3723 → "1:02:03". */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** What the home says over its cards: how many projects and how many clips they hold (the ones that can be counted). */
export function homeSummary(projects: readonly HomeProject[]): { count: number; clips: number } {
  return {
    count: projects.length,
    clips: projects.reduce((sum, project) => sum + (typeof project.clips === 'number' && project.clips > 0 ? project.clips : 0), 0),
  };
}

/** How many of a project's clips passed review (never more than its clips). */
export function approvedOf(project: HomeProject): number {
  const total = typeof project.clips === 'number' && project.clips > 0 ? project.clips : 0;
  const approved = typeof project.approved === 'number' && project.approved > 0 ? Math.round(project.approved) : 0;
  return Math.min(total, approved);
}
