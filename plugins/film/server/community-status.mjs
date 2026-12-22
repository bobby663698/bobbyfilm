// @ts-check
/**
 * U13: account/community status readback from fixed local responses. Show audit result and link only when the local
 * interface has a recorded basis; every status carries source+time. Never logs in, publishes or auto-posts.
 * Pure decisions; no network.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);

export const STATUSES = ['pending', 'rejected', 'published', 'offline', 'missing'];

/**
 * @param {{ response?: {status:string, at?:string, link?:string}, hasInterface?:boolean, offline?:boolean }} input
 */
export function communityStatus(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.offline) return { ok: true, status: 'offline', showLink: false, source: 'local', at: input.response?.at ?? null,
    note: 'offline readback keeps local content; no link is shown' };
  if (input.hasInterface === false) return { ok: true, status: 'missing', showLink: false, source: null, at: null,
    note: 'no interface basis: audit result is not shown' };
  const r = isRecord(input.response) ? input.response : {};
  const status = STATUSES.includes(r.status) ? r.status : 'missing';
  const hasBasis = !!r.at;
  return { ok: true, status, showLink: status === 'published' && hasBasis && !!r.link,
    link: hasBasis ? (r.link ?? null) : null, source: hasBasis ? 'local-response' : null, at: r.at ?? null,
    note: 'status carries a source and time; a link appears only for a published, recorded result' };
}
