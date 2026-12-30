// @ts-check
/**
 * A07: what memory and skills are in scope for one project, in plain words. It reads only what actually exists on
 * disk (a skill's SKILL.md front matter and the caller's declared, enabled entries). A closed archive, a conflicting
 * preference from another project, or a skill that is not installed is never shown. Nothing is sent anywhere and no
 * action is claimed that the project does not really have.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (/** @type {any} */ v) => typeof v === 'string' ? v.trim() : '';
const list = (/** @type {any} */ v) => Array.isArray(v) ? v.map(str).filter(Boolean) : [];

/** Parse a SKILL.md's YAML front matter without a dependency. @param {string} md */
export function frontMatter(md) {
  const m = /^---\s*\n([\s\S]*?)\n---/.exec(md);
  if (!m) return {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
}

/**
 * Read the installed skills of a directory. Skills are folders with a SKILL.md; a folder whose front matter marks it
 * `enabled: false` or `archived: true` is skipped. Each entry says what it is, what it can do and how it is invoked.
 * @param {string} skillsDir
 */
export async function installedSkills(skillsDir) {
  /** @type {any[]} */
  const out = [];
  let names = [];
  try { names = await readdir(skillsDir, { withFileTypes: true }).then((ds) => ds.filter((d) => d.isDirectory()).map((d) => d.name)); }
  catch { return out; }
  for (const name of names.sort()) {
    let md = '';
    try { md = await readFile(join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
    const fm = frontMatter(md);
    if (str(fm.enabled) === 'false' || str(fm.archived) === 'true') continue;
    const body = md.replace(/^---[\s\S]*?\n---\s*/, '');
    const section = (/** @type {string} */ h) => {
      const re = new RegExp(`^##\\s+${h}\\s*\\n([\\s\\S]*?)(?=^##\\s|$)`, 'm');
      return (re.exec(body)?.[1] ?? '').trim().split(/\r?\n/).filter(Boolean).slice(0, 8);
    };
    out.push({
      name,
      intro: str(fm.description) || section('准备什么')[0] || name,
      canDo: section('可以这样说'),
      howTo: section('怎么做'),
      manual: join(skillsDir, name, 'SKILL.md').replace(/\\/g, '/'),
      source: 'installed-skill',
    });
  }
  return out;
}

/**
 * Build the in-scope explanation for one project. `scope` is the caller's declared enabled set; only names present
 * in both the installed skills and the enabled set are returned. Closed archives and entries from another project
 * are excluded by construction: they are not in `scope`.
 * @param {{ projectId: string, skillsDir: string, scope?: Record<string, unknown>, actions?: string[] }} input
 */
export async function scopeFor(input) {
  const installed = await installedSkills(input.skillsDir);
  const scope = isRecord(input.scope) ? input.scope : {};
  const enabled = list(scope.skills);
  const clients = list(scope.clients);
  const prefs = list(scope.preferences);
  const exceptions = list(scope.projectExceptions);
  const tools = list(scope.localTools);
  const actions = list(input.actions);
  const available = new Set(installed.map((s) => s.name));
  return {
    ok: true,
    projectId: str(input.projectId),
    skills: installed.filter((s) => enabled.includes(s.name)),
    preferences: prefs.filter((p) => available.has(p)),
    clients: clients.filter((c) => str(c).length > 0),
    projectExceptions: exceptions.filter((e) => str(e).length > 0),
    localTools: tools.filter((t) => str(t).length > 0),
    actions, // only what the caller says this project actually has
    controls: {
      disable: 'remove the name from scope.skills or set enabled:false in its SKILL.md',
      correct: 'edit the entry in the project scope, then reopen; the change is read from disk',
      trace: 'each skill carries its manual path and source',
    },
  };
}
