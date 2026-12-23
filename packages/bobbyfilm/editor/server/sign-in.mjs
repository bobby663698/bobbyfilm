// @ts-check
/** 本地直连模式：不登录、不打开浏览器、不请求任何账号服务。
 *  密钥来自项目根目录 models.json，见 docs/SPEC.md。
 */
import { hostname } from 'node:os';

/** @typedef {{ provider: string | null, adding: boolean, error: string | null, errorFor: string | null }} State */
/** @typedef {{ page: string, token: string, revoke: string }} SignIn */
export const signInState = () => /** @type {State} */ ({
  provider: null, adding: false,
  error: '本地直连模式：请在 models.json 里填自己的服务商密钥', errorFor: null,
});

export function cancelSignIn() { return false; }

export const deviceName = () => hostname();

/** @param {unknown} [provider] @param {unknown} [options] */
export async function startSignIn(provider, options) {
  return { ok: false, reason: 'local-only', key: null };
}

/** @param {unknown} [provider] @param {unknown} [account] */
export async function signOut(provider, account) { return { ok: true, reason: 'local-only' }; }
