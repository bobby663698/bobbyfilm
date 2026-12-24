// @ts-check
/**
 * The product's own AI memory: short preferences a person confirmed, kept on this machine, never in the chat
 * history or a prompt by itself. One writer (the desktop main process), atomic replacement of a versioned JSON,
 * and a separate identity per machine when no account is signed in.
 *
 * This is BobbyFilm's feature, not WorkBuddy's own memory. Nothing here reads a user's WorkBuddy profile.
 * File: <userData>/memory/v1.json. No preference text is written to the app log.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync, copyFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile, copyFile, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const MEMORY_SCHEMA = 1;
const DEFAULT_PREVIEW_LIMIT = 8;
const DEFAULT_PREVIEW_CHARS = 1200;

/** @typedef {'project' | 'profile' | 'general'} MemoryScope */
/** @typedef {{ id: string, scope: MemoryScope, scopeId: string, category: string, taskKinds: string[], key: string,
 *   value: string, text: string, sourceKind: string, enabled: boolean, confirmedAt: number, revision: number,
 *   updatedAt: number, appliesTo?: Record<string, string>, exceptions?: string[] }} MemoryEntry */
/** @typedef {{ enabled: boolean, targets: Record<string, { allowed: boolean, generation: number }>,
 *   bindings: Record<string, string>, entries: MemoryEntry[] }} MemoryOwner */

const now = () => Date.now();
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const bool = (v, fallback = false) => (typeof v === 'boolean' ? v : fallback);
const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 64) : []);

/** @param {any} v @returns {MemoryEntry | null} */
function normalizeEntry(v) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id) return null;
  const scope = ['project', 'profile', 'general'].includes(v.scope) ? v.scope : null;
  if (!scope) return null;
  const key = str(v.key, 200);
  if (!key) return null;
  const text = str(v.text, 2000);
  return {
    id: v.id, scope, scopeId: str(v.scopeId, 200), category: str(v.category, 200) || 'general',
    taskKinds: arr(v.taskKinds), key, value: text ? str(v.value, 200) : '', text,
    sourceKind: str(v.sourceKind, 100) || 'user', enabled: bool(v.enabled, true),
    confirmedAt: Number(v.confirmedAt) || 0, revision: Number(v.revision) || 1, updatedAt: Number(v.updatedAt) || 0,
    ...(v.appliesTo && typeof v.appliesTo === 'object' ? { appliesTo: Object.fromEntries(Object.entries(v.appliesTo).filter(([k, x]) => typeof x === 'string').slice(0, 32)) } : {}),
    ...(Array.isArray(v.exceptions) ? { exceptions: arr(v.exceptions) } : {}),
  };
}

/** @param {any} v @returns {MemoryOwner} */
function normalizeOwner(v) {
  const targets = {};
  if (v?.targets && typeof v.targets === 'object') {
    for (const [id, t] of Object.entries(v.targets)) {
      if (typeof id === 'string' && id && t && typeof t === 'object') targets[id.slice(0, 300)] = { allowed: bool(t.allowed), generation: Number(t.generation) || 1 };
    }
  }
  const bindings = {};
  if (v?.bindings && typeof v.bindings === 'object') {
    for (const [id, profile] of Object.entries(v.bindings)) {
      if (typeof id === 'string' && id && typeof profile === 'string' && profile) bindings[id.slice(0, 300)] = profile.slice(0, 200);
    }
  }
  const entries = Array.isArray(v?.entries) ? v.entries.map(normalizeEntry).filter(Boolean) : [];
  return { enabled: bool(v?.enabled), targets, bindings, entries };
}

/** @param {any} data */
function normalize(data) {
  const owners = {};
  if (data?.owners && typeof data.owners === 'object') {
    for (const [id, o] of Object.entries(data.owners)) if (typeof id === 'string' && id) owners[id.slice(0, 200)] = normalizeOwner(o);
  }
  return { schemaVersion: MEMORY_SCHEMA, revision: Number(data?.revision) || 1, localOwnerId: str(data?.localOwnerId, 200) || `local-${randomUUID()}`, owners };
}

const empty = () => normalize({});

/**
 * @param {{ dataDir: string, now?: () => number, log?: (line: string) => void }} options
 */
export function createMemoryStore({ dataDir, now: clock = now, log = () => {} }) {
  /** @type {string} */
  const file = join(dataDir, 'memory', 'v1.json');
  let state = read();
  /** @type {Promise<void>} */
  let writes = Promise.resolve();

  function read() {
    for (const candidate of [file, `${file}.bak`]) {
      try {
        const data = JSON.parse(readFileSync(candidate, 'utf8'));
        if (!data || data.schemaVersion !== MEMORY_SCHEMA || !data.owners || typeof data.owners !== 'object') continue;
        return normalize(data);
      } catch { /* try the last good copy */ }
    }
    return empty();
  }

  /** Serialized writes. A candidate state is published to memory only after the whole file is on disk (DS23). */
  async function persist(next) {
    const run = writes.then(async () => {
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      const fh = await open(tmp, 'w');
      try { await fh.writeFile(JSON.stringify(next, null, 1), 'utf8'); await fh.sync(); } finally { await fh.close(); }
      if (existsSync(file)) await copyFile(file, `${file}.bak`).catch(() => {});
      await rename(tmp, file);
      state = next;
    });
    writes = run.catch(() => {});
    return run;
  }

  /** @param {any} data @param {string} owner */
  function ownerIn(data, owner) {
    const id = str(owner, 200) || data.localOwnerId;
    if (!data.owners[id]) data.owners[id] = normalizeOwner({ enabled: false });
    return data.owners[id];
  }

  /** @param {string} owner */
  function ownerOf(owner) { return ownerIn(state, owner); }

  /** @param {any} data @param {string} owner @param {string} scope @param {string} scopeId */
  function assertScopeIn(data, owner, scope, scopeId) {
    if (!['project', 'profile', 'general'].includes(scope)) throw Object.assign(new Error('bad scope'), { code: 'BAD_SCOPE' });
    const o = ownerIn(data, owner);
    if (scope === 'profile' && scopeId && !o.bindings[scopeId] && !Object.values(o.bindings).includes(scopeId)) {
      /* a profile entry can be saved into a profile the owner just created; existing entries need a binding */
      const known = o.entries.some((e) => e.scope === 'profile' && e.scopeId === scopeId);
      if (!known) throw Object.assign(new Error('profile not bound'), { code: 'NO_PROFILE' });
    }
  }

  return {
    file,
    get localOwnerId() { return state.localOwnerId; },
    /** @param {string} owner */
    settings(owner) {
      const o = ownerOf(owner);
      return { enabled: o.enabled, targets: structuredClone(o.targets), bindings: structuredClone(o.bindings) };
    },
    /** @param {string} owner @param {boolean} enabled */
    async setEnabled(owner, enabled) {
      const next = structuredClone(state);
      ownerIn(next, owner).enabled = bool(enabled);
      next.revision += 1;
      await persist(next);
      return this.settings(owner);
    },
    /**
     * @param {string} owner @param {any} entry @param {number | undefined} revision
     */
    async upsert(owner, entry, revision) {
      const e = normalizeEntry(entry);
      if (!e) throw Object.assign(new Error('invalid memory entry'), { code: 'BAD_ENTRY' });
      /* DS24: a blank text is not a preference; refuse it rather than quietly falling back to the old value */
      if (typeof entry?.text === 'string' && !entry.text.trim()) throw Object.assign(new Error('memory text cannot be blank'), { code: 'BLANK_TEXT' });
      const next = structuredClone(state);
      assertScopeIn(next, owner, e.scope, e.scopeId);
      const o = ownerIn(next, owner);
      const at = o.entries.findIndex((x) => x.id === e.id);
      if (at >= 0) {
        if (Number(revision) !== o.entries[at].revision) throw Object.assign(new Error('the entry changed in another window'), { code: 'STALE_REV' });
        e.confirmedAt = o.entries[at].confirmedAt || clock();
        e.revision = o.entries[at].revision + 1;
        o.entries[at] = e;
      } else {
        e.confirmedAt = clock();
        e.revision = 1;
        o.entries.push(e);
      }
      e.updatedAt = clock();
      next.revision += 1;
      await persist(next);
      return structuredClone(e);
    },
    /** @param {string} owner @param {string} id @param {number} revision */
    async remove(owner, id, revision) {
      const next = structuredClone(state);
      const o = ownerIn(next, owner);
      const at = o.entries.findIndex((x) => x.id === id);
      if (at < 0) return { removed: false };
      if (Number(revision) !== o.entries[at].revision) throw Object.assign(new Error('the entry changed in another window'), { code: 'STALE_REV' });
      o.entries.splice(at, 1);
      next.revision += 1;
      await persist(next);
      return { removed: true };
    },
    /** @param {string} owner @param {string} projectId @param {string} profileId */
    async bindProfile(owner, projectId, profileId) {
      const next = structuredClone(state);
      const o = ownerIn(next, owner);
      if (profileId) o.bindings[projectId] = profileId;
      else delete o.bindings[projectId];
      next.revision += 1;
      await persist(next);
      return structuredClone(o.bindings);
    },
    /**
     * Allow or revoke one actual service target. Any change advances that target's generation so old previews
     * cannot be sent after permission was withdrawn.
     * @param {string} owner @param {string} target @param {boolean} allowed
     */
    async allowTarget(owner, target, allowed) {
      const id = str(target, 300);
      if (!id) throw Object.assign(new Error('bad target'), { code: 'BAD_TARGET' });
      const next = structuredClone(state);
      const o = ownerIn(next, owner);
      const old = o.targets[id];
      o.targets[id] = { allowed: bool(allowed), generation: (old?.generation ?? 0) + 1 };
      next.revision += 1;
      await persist(next);
      return structuredClone(o.targets[id]);
    },
    /** @param {string} owner @param {string} scope @param {string} scopeId */
    list(owner, scope, scopeId) {
      const o = ownerOf(owner);
      return o.entries.filter((e) => (!scope || e.scope === scope) && (!scopeId || e.scopeId === scopeId)).map((e) => structuredClone(e));
    },
    /** The bits a preview needs; never logs the text. @param {string} owner */
    snapshot(owner) {
      const o = ownerOf(owner);
      return { revision: state.revision, enabled: o.enabled, targets: structuredClone(o.targets), bindings: structuredClone(o.bindings), entries: o.entries.map((e) => ({ ...e })) };
    },
  };
}
