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
}

export interface SyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const EMPTY: SyncState = { lastSuccessAt: null, lastFailureAt: null, error: null };

export function createCommunitySync(storage?: SyncStorage) {
  const read = (): SyncState => {
    try {
      const raw = storage?.getItem(KEY);
      if (!raw) return { ...EMPTY };
      const v = JSON.parse(raw) as Partial<SyncState>;
      return {
        lastSuccessAt: typeof v.lastSuccessAt === 'number' && Number.isFinite(v.lastSuccessAt) && v.lastSuccessAt > 0 ? v.lastSuccessAt : null,
        lastFailureAt: typeof v.lastFailureAt === 'number' && Number.isFinite(v.lastFailureAt) && v.lastFailureAt > 0 ? v.lastFailureAt : null,
        error: typeof v.error === 'string' ? v.error : null,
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
    success(at = Date.now()) { save({ lastSuccessAt: at, lastFailureAt: null, error: null }); },
    /** A timeout, broken data or offline check: keeps `lastSuccessAt` where it was. */
    failure(error = 'offline', at = Date.now()) { save({ ...state, lastFailureAt: at, error }); },
  };
}

const singleton = createCommunitySync(typeof localStorage === 'undefined' ? undefined : localStorage);
export const communitySync = () => singleton.get();
export const noteSyncSuccess = (at?: number) => singleton.success(at);
export const noteSyncFailure = (error?: string, at?: number) => singleton.failure(error, at);
export const useCommunitySync = (): SyncState => React.useSyncExternalStore(singleton.onChange, singleton.get, () => EMPTY);
