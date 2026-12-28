// @ts-check
/**
 * The Community's automatic check (batch 1 · community): a real read of its index, returning its revision only when
 * the service actually answered. Offline, rate-limited or a broken answer gives no revision and says how long to wait,
 * so the UI never moves "last successfully synced" forward on a failure and keeps the cached lists on screen.
 */
import { fetchCommunityIndex, indexRetryMs, indexTag } from './community-index.mjs';

/**
 * @param {{
 *   read?: typeof fetchCommunityIndex,
 *   tag?: typeof indexTag,
 *   retryMs?: typeof indexRetryMs,
 * }} [o]
 * @returns {Promise<{ revision?: string, retryAfterMs?: number }>}
 */
export async function checkCommunityRefresh({ read = fetchCommunityIndex, tag = indexTag, retryMs = indexRetryMs } = {}) {
  const wait = () => retryMs() || 5000;
  try {
    await read(undefined, { refresh: true });
    const revision = tag();
    return revision ? { revision } : { retryAfterMs: wait() };
  } catch {
    return { retryAfterMs: wait() };
  }
}
