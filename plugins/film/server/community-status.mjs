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
    note: '离线读取只保留本地内容，不显示外链' };
  if (input.hasInterface === false) return { ok: true, status: 'missing', showLink: false, source: null, at: null,
    note: '缺少界面依据，不展示审核结果' };
  const r = /** @type {Record<string, any>} */ (isRecord(input.response) ? input.response : {});
  const status = STATUSES.includes(r.status) ? r.status : 'missing';
  const hasBasis = !!r.at;
  return { ok: true, status, showLink: status === 'published' && hasBasis && !!r.link,
    link: hasBasis ? (r.link ?? null) : null, source: hasBasis ? 'local-response' : null, at: r.at ?? null,
    note: '状态带来源和时间，只有已发布并记录的结果才给链接' };
}
