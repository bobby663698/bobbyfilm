/**
 * Editor's secrets in the app, kept in the app's data folder sealed with the system's keychain (macOS Keychain,
 * Windows DPAPI; main.mjs `seal`): Editor's own key (`key`, 48 hex), which opens all of Editor, the person's say
 * included, and the vault (`vault`, 64 hex) the person's service keys are sealed with in providers.json (the
 * `bobbyfilm` package's keys.mjs vaultSealer). They reach Editor's process only over its private channel
 * (editor-process.mjs), never a file, a variable or an address an agent can read.
 *
 * None (null) when the keychain is not there, or will not open what it sealed (the person refused it, another build
 * made it): Editor then keeps keys as `npx bobbyfilm` does, plain, and sealed ones wait for the keychain to open
 * again. A new pair is made only when there is none yet, never over one that would not open.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SECRETS_FILE = 'editor-secrets';

/** Consume the launcher's explicit settings before any child inherits them. They stay in memory, separate
 * from the saved vault. The creator service itself validates the URL and key, including an absent key.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function takeCreatorConfig(env, localOnly = false) {
  const { BOBBYFILM_CREATORS_URL, BOBBYFILM_CREATOR_KEY } = env;
  delete env.BOBBYFILM_CREATORS_URL;
  delete env.BOBBYFILM_CREATOR_KEY;
  if (localOnly || !BOBBYFILM_CREATORS_URL?.trim()) return {};
  return { BOBBYFILM_CREATORS_URL, BOBBYFILM_CREATOR_KEY };
}

/**
 * @param {{ dataDir: string, available: boolean, seal: (text: string) => Buffer, unseal: (data: Buffer) => string,
 *   log?: (line: string) => void }} options
 * @returns {{ key: string, vault: string } | null}
 */
export function editorSecrets({ dataDir, available, seal, unseal, log = () => {} }) {
  if (!available) return null;
  const file = join(dataDir, SECRETS_FILE);
  if (existsSync(file)) {
    try {
      const { key, vault } = JSON.parse(unseal(readFileSync(file)));
      if (/^[0-9a-f]{48}$/.test(key) && /^[0-9a-f]{64}$/.test(vault)) return { key, vault };
      log('Editor\'s secrets are not as kept: service keys stay as they are\n');
    } catch (error) {
      log(`Editor's secrets did not open (${error?.message ?? error}): service keys stay as they are\n`);
    }
    return null;
  }
  const secrets = { key: randomBytes(24).toString('hex'), vault: randomBytes(32).toString('hex') };
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, seal(JSON.stringify(secrets)), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
  return secrets;
}
