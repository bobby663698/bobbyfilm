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
  /** how many films it holds: its distinct video sources, counted once each (Editor's project facts) */
  films?: number;
  /** how many clips its film has across its tracks (Editor's project facts) */
  clips?: number;
  /** clips marked as passed in review; absent until clip review states are kept with the project */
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

/** How many films a project holds: its distinct video sources (0 when the film has not been counted yet). */
export function filmCountOf(project: HomeProject): number {
  return typeof project.films === 'number' && Number.isFinite(project.films) && project.films > 0 ? Math.round(project.films) : 0;
}

/** What the home says over its cards: how many projects and how many films they hold (the ones that can be counted). */
export function homeSummary(projects: readonly HomeProject[]): { count: number; films: number } {
  return {
    count: projects.length,
    films: projects.reduce((sum, project) => sum + filmCountOf(project), 0),
  };
}

/**
 * A project's review progress, when it has review data: passed of films. Without it (no clip review states kept with
 * the project yet) there is nothing to show: not 0 of N.
 */
export function reviewOf(project: HomeProject): { passed: number; total: number } | null {
  const total = filmCountOf(project);
  if (total <= 0 || typeof project.approved !== 'number' || !Number.isFinite(project.approved)) return null;
  const passed = Math.max(0, Math.min(total, Math.round(project.approved)));
  return { passed, total };
}
