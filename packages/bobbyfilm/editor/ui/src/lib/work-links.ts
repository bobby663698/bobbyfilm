/**
 * A work's page on 127.0.0.1:4510, for its link and for sharing it: by the entry the Community lists it under. The
 * site keeps these addresses whatever else it changes (internal/community-contribution-lifecycle.md §11).
 */
export function workUrl(entry: string): string {
  const colon = entry.indexOf(':');
  const kind = entry.slice(0, colon);
  const path = entry.slice(colon + 1).split('/').map(encodeURIComponent).join('/');
  if (kind === 'example') return `http://127.0.0.1:4510/films/${path}`;
  if (kind === 'pack') return `http://127.0.0.1:4510/packs/${path}`;
  if (kind === 'tutorial') return `http://127.0.0.1:4510/tutorials/${path}`;
  if (kind === 'skill') return `http://127.0.0.1:4510/skills/${path}`;
  if (kind === 'user') return `http://127.0.0.1:4510/@${path}`;
  return 'http://127.0.0.1:4510/';
}
