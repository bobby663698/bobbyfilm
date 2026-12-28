/**
 * What a line written on the home (HomeChat) is about, before it is sent: a project already in the library, when the
 * words name one, and which film and moment they name; else a new project. Choosing an existing project never creates
 * one. More than one project could be meant (the same name twice): candidates are offered, none is picked silently.
 */

export interface NamedProject {
  id: string;
  name: string;
}

/** A line's film and moment as it names them: `film` zero-padded to two digits ("06"), `time` as "MM:SS.mmm". */
export interface RequestRefs {
  film?: string;
  time?: string;
}

/** "第 06 条", "06 条", "#6" → "06"; none when the words name no film. */
export function filmOf(text: string): string | undefined {
  const m = /第\s*0*(\d{1,3})\s*[条集个]|#\s*(\d{1,3})\b|(?<![\d.])0*(\d{1,2})\s*条/.exec(text);
  const n = m?.[1] ?? m?.[2] ?? m?.[3];
  return n ? n.padStart(2, '0') : undefined;
}

/** Seconds as "MM:SS.mmm" (9.1 → "00:09.100"); minutes keep counting past an hour (3723 → "62:03.000"). */
export function formatMoment(seconds: number): string {
  const total = Math.max(0, seconds);
  let ms = Math.round(total * 1000);
  const m = Math.floor(ms / 60_000);
  ms -= m * 60_000;
  const s = Math.floor(ms / 1000);
  ms -= s * 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
}

/** "00:09.100", "0:09", "9.1 秒", "9.1s" → "MM:SS.mmm"; none when the words name no moment. */
export function timeOf(text: string): string | undefined {
  const clock = /(?<!\d)(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?(?!\d)/.exec(text);
  if (clock) {
    const minutes = Number(clock[1]);
    const seconds = Number(clock[2]);
    const frac = clock[3] ? Number(clock[3].padEnd(3, '0')) : 0;
    return formatMoment(minutes * 60 + seconds + frac / 1000);
  }
  const spoken = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i.exec(text);
  if (spoken) {
    const seconds = Number(spoken[1]);
    return Number.isFinite(seconds) ? formatMoment(seconds) : undefined;
  }
  return undefined;
}

export function requestRefs(text: string): RequestRefs {
  const film = filmOf(text);
  const time = timeOf(text);
  return { ...(film ? { film } : {}), ...(time ? { time } : {}) };
}

export type Target<T extends NamedProject = NamedProject> =
  | { kind: 'new' }
  | { kind: 'project'; project: T }
  | { kind: 'ambiguous'; candidates: T[] };

/**
 * Where a line goes: `override` is the person's own choice (a project's id, or 'new' to start a new one) and wins over
 * what the words name. Without one, a project whose name the line holds is the target; the longest name wins when
 * several fit ("包款混剪精选" over "混剪"); two projects with that same name are offered as candidates.
 */
export function resolveTarget<T extends NamedProject>(text: string, projects: readonly T[], override?: 'new' | string | null): Target<T> {
  if (override === 'new') return { kind: 'new' };
  if (typeof override === 'string') {
    const picked = projects.find((p) => p.id === override);
    if (picked) return { kind: 'project', project: picked };
  }
  const said = text.toLocaleLowerCase();
  const named = projects
    .map((project) => ({ project, name: project.name.trim().toLocaleLowerCase() }))
    .filter(({ name }) => name.length >= 2 && said.includes(name));
  if (!named.length) return { kind: 'new' };
  const longest = Math.max(...named.map(({ name }) => name.length));
  const top = named.filter(({ name }) => name.length === longest).map(({ project }) => project);
  return top.length === 1 ? { kind: 'project', project: top[0]! } : { kind: 'ambiguous', candidates: top };
}
