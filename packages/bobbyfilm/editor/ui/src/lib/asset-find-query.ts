/**
 * Find-panel paging (DS16): a page belongs to one project and one keyword. Late responses from an earlier keyword
 * or project are dropped, and "Load more" never mixes two searches into one list.
 */
export type FindQuery = { id: string; query: string; offset: number; limit: number };
export type FindAnswer = {
  query: string;
  appliedTerms: string[];
  speech: { text?: string; manual?: string }[];
  picture: { text?: string; manual?: string }[];
  total: { speech: number; picture: number };
  offset: number;
  limit: number;
  indexed: number;
};

export const sameFind = (a: FindQuery, b: FindQuery) => a.id === b.id && a.query === b.query;

export function mergeFindAnswer(prev: FindAnswer | null, next: FindAnswer, want: FindQuery, got: FindQuery): FindAnswer | null {
  if (!sameFind(want, got) || got.offset !== want.offset) return null;
  if (want.offset === 0) return next;
  if (!prev || prev.query.trim() !== want.query || prev.offset + prev.limit !== want.offset) return null;
  return { ...next, speech: [...prev.speech, ...next.speech], picture: [...prev.picture, ...next.picture] };
}

/** The keyword a shown answer belongs to, so "Load more" cannot append a page under a different keyword. */
export const answerQueryOf = (answer: FindAnswer | null) => (answer ? answer.query.trim() : '');
