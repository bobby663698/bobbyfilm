// @ts-check
/**
 * The Community's automatic check (batch 1 · community): a real read of its index, returning its revision only when
 * the service actually answered. Offline, rate-limited or a broken answer gives no revision and says how long to wait,
 * so the UI never moves "last successfully synced" forward on a failure and keeps the cached lists on screen.
 */
import { indexRetryMs } from './community-index.mjs';
import { refreshIndex } from './examples.mjs';

/**
 * Revalidate through the same cache GET examples and featured read. A tag heard
 * on the live stream by itself is not proof the corresponding body arrived.
 * @param {{ source?: string, home?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ revision?: string, films?: string[], skillsRevision?: string, retryAfterMs?: number, limited?: boolean }>}
 */
export async function checkCommunityRefresh(options = {}) {
  const result = await refreshIndex(options).catch(() => null);
  if (result?.revision) return result;
  const delay = indexRetryMs();
  return delay ? { retryAfterMs: delay, limited: true } : { retryAfterMs: 5000 };
}
