/**
 * When the Community directory was last *successfully* synced, separate from when a cache entry was written and from
 * when the last attempt failed (batch 1 · community). A timeout, a broken answer or an offline check never moves the
 * last success time forward and never makes an old list look fresh.
 *
 * The state machine is pure over the storage it is given, so `node --test` runs it.
 */
import * as React from 'react';

const KEY = 'bobbyfilm.community.sync.v1';

export interface SyncState {
  /** when a real, valid directory answer was last received (epoch ms), null: never */
  lastSuccessAt: number | null;
  /** when the last attempt failed (epoch ms), null: the last attempt succeeded */
  lastFailureAt: number | null;
  /** why the last attempt failed, for the retry hint */
  error: string | null;
  knownFilms?: string[];
  unseenFilms?: string[];
}

export interface SyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const EMPTY: SyncState = { lastSuccessAt: null, lastFailureAt: null, error: null };
const ids = (list: unknown) => Array.isArray(list)
  ? [...new Set(list.filter((id): id is string => typeof id === 'string' && /^[\w-]{1,39}\.[\w-]{1,40}$/.test(id)))].slice(0, 3000)
  : [];

export function createCommunitySync(storage?: SyncStorage) {
  const read = (): SyncState => {
    try {
      const raw = storage?.getItem(KEY);
      if (!raw) return { ...EMPTY };
      const v = JSON.parse(raw) as Partial<SyncState>;
      return {
        lastSuccessAt: typeof v.lastSuccessAt === 'number' && Number.isFinite(new Date(v.lastSuccessAt).valueOf()) && v.lastSuccessAt > 0 ? v.lastSuccessAt : null,
        lastFailureAt: typeof v.lastFailureAt === 'number' && Number.isFinite(v.lastFailureAt) && v.lastFailureAt > 0 ? v.lastFailureAt : null,
        error: typeof v.error === 'string' ? v.error : null,
        ...(Array.isArray(v.knownFilms) ? { knownFilms: ids(v.knownFilms), unseenFilms: ids(v.unseenFilms) } : {}),
      };
    } catch { return { ...EMPTY }; }
  };
  const listeners = new Set<() => void>();
  let state = read();
  const save = (next: SyncState) => {
    state = next;
    try { storage?.setItem(KEY, JSON.stringify(next)); } catch { /* private or full: kept for this run */ }
    for (const l of [...listeners]) l();
  };
  return {
    get: () => state,
    onChange(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    /** Only a real, valid directory answer calls this. */
    success(at = Date.now(), films?: string[]) {
      const next = { ...state, lastSuccessAt: at, lastFailureAt: null, error: null };
      if (Array.isArray(films)) {
        const current = ids(films);
        const known = new Set(state.knownFilms);
        const pending = new Set(state.unseenFilms);
        next.unseenFilms = state.knownFilms ? current.filter(id => !known.has(id) || pending.has(id)) : [];
        next.knownFilms = [...new Set([...current, ...known])].slice(0, 3000);
      }
      save(next);
    },
    seen(id?: string) {
      if (state.unseenFilms?.length) save({ ...state, unseenFilms: id ? state.unseenFilms.filter(f => f !== id) : [] });
    },
    /** A timeout, broken data or offline check: keeps `lastSuccessAt` where it was. */
    failure(error = 'offline', at = Date.now()) { save({ ...state, lastFailureAt: at, error }); },
  };
}

const singleton = createCommunitySync((() => { try { return globalThis.localStorage; } catch { return undefined; } })());
export const communitySync = () => singleton.get();
export const noteSyncSuccess = (at?: number, films?: string[]) => singleton.success(at, films);
export const seenFilms = (id?: string) => singleton.seen(id);
export const noteSyncFailure = (error?: string, at?: number) => singleton.failure(error, at);
export const useCommunitySync = (): SyncState => React.useSyncExternalStore(singleton.onChange, singleton.get, () => EMPTY);
