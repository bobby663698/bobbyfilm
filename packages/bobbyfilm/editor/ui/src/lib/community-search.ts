import * as React from 'react';
import { onceShared } from './asset-search.ts';

export interface SearchCreator { name: string; displayName: string; avatar: string | null }
export interface CommunityMatches {
  films: string[];
  skills: string[];
  plugins: string[];
  packs: string[];
  creators: SearchCreator[];
}

const searching = new Map<string, Promise<CommunityMatches>>();
/** One request for one search while it is in flight: two places asking for the same words at the same moment share it
 *  (F17). The request is not aborted when one caller goes away: the other still waits on it, and the one gone simply
 *  drops its answer. Once it settles, the next ask requests again (a failed one too). */
export function communitySearch(url: string, load: (target: string) => Promise<CommunityMatches> = (target) => fetch(target).then((res) => {
  if (!res.ok) throw new Error(String(res.status));
  return res.json() as Promise<CommunityMatches>;
})): Promise<CommunityMatches> {
  return onceShared(searching, url, () => load(url));
}

export function useCommunitySearch(term: string) {
  const [response, setResponse] = React.useState<{ term: string; matches: CommunityMatches | null } | null>(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    if (!term) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const matches = await communitySearch(`/api/community/search?${new URLSearchParams({ q: term })}`);
        if (!request.signal.aborted) setResponse({ term, matches });
      } catch {
        if (!request.signal.aborted) setResponse({ term, matches: null });
      }
    }, 160);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [term, retry]);
  return {
    term, matches: response?.term === term ? response.matches : null,
    pending: Boolean(term) && response?.term !== term,
    failed: response?.term === term && !response.matches,
    retry: () => { setResponse(null); setRetry(at => at + 1); },
  };
}

export type CommunitySearchState = ReturnType<typeof useCommunitySearch>;

/** Put an exact account or display-name result above similarly named works. */
export function orderSearchGroups<T extends { key: string }>(groups: T[], query: string, creators: readonly SearchCreator[]): T[] {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query);
  if (!term.startsWith('@') && !creators.some(creator => normalize(creator.name) === term || normalize(creator.displayName) === term)) return groups;
  return [...groups.filter(group => group.key === 'creators'), ...groups.filter(group => group.key !== 'creators')];
}

/** The server supplies rank and IDs. Each card is drawn from the same catalog as its detail page. */
export function searchHits<T>(ids: readonly string[], items: readonly T[], keysOf: (item: T) => string | readonly string[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const keys = keysOf(item);
    for (const key of typeof keys === 'string' ? [keys] : keys) byId.set(key.toLowerCase(), item);
  }
  return [...new Set(ids.flatMap(id => {
    const item = byId.get(id.toLowerCase());
    return item === undefined ? [] : [item];
  }))];
}
