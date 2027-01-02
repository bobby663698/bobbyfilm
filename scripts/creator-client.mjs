/** Connect one invitation. Never include private files in the app's distribution. */
import { readFileSync, existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { editorRequest, validateMembers } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

const [url, invitation, application] = process.argv.slice(2);
if (!url || !isAbsolute(invitation || '') || new URL(url).origin !== url)
  throw Error('Expected <service origin> <private invitation path> [application path]');
let member;
try { [member] = validateMembers([JSON.parse(readFileSync(invitation, 'utf8'))]); }
catch { throw Error('Invalid invitation'); }
const env = { BOBBYFILM_CREATORS_URL: url, BOBBYFILM_CREATOR_KEY: member.key };
const state = await editorRequest({}, env);
if (state.local || (state.me && state.me.id !== member.id) || state.moderator !== member.moderator) throw Error('Unexpected identity');
console.info('Creator connection verified');
if (application) {
  if (!isAbsolute(application) || !existsSync(application)) throw Error('Expected a desktop executable');
  const proc = spawn(application, [], {env:{...process.env, ...env}, detached:true, stdio:'ignore'});
  await once(proc, 'spawn');
  proc.unref();
}
