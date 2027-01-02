/** Offline operator CLI. No credential appears in stdout, environment or argv. */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { validateMembers } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

const [op, home, id, role, output] = process.argv.slice(2);
if (!['add','disable','rotate'].includes(op) || !isAbsolute(home || '') || !/^[a-z][a-z0-9_-]{0,63}$/.test(id || ''))
  throw Error('Expected add|rotate <absolute private directory> <id> member|moderator <new credential file> or disable <directory> <id>');
if (op !== 'disable' && (!['member','moderator'].includes(role) || !isAbsolute(output || '')))
  throw Error('Expected member|moderator and an absolute path to a new credential file');
mkdirSync(home, {recursive:true, mode:0o700});
const accounts = join(home, 'members.json'), lock = accounts + '.lock';
const part = accounts + '.' + randomUUID() + '.tmp';
const save = (file, contents) => writeFileSync(file, JSON.stringify(contents), {flag:'wx',mode:0o600});
writeFileSync(lock, '', {flag:'wx',mode:0o600});
try {
  if (!existsSync(accounts) && existsSync(join(home, 'data', 'creators-v1.json'))) throw Error('Restore prior membership before continuing');
  let list;
  try { list = existsSync(accounts) ? validateMembers(JSON.parse(readFileSync(accounts,'utf8'))) : []; }
  catch { throw Error('Invalid membership file'); }
  const current = list.find(m => m.id === id);
  if ((op === 'add') === !!current) throw Error('Account does not match operation');
  if (op === 'disable') {
    current.disabled = true;
    current.key = randomBytes(32).toString('base64url');
  } else {
    if (current && current.moderator !== (role === 'moderator')) throw Error('Rotation must preserve existing role');
    const entry = {id, key: randomBytes(32).toString('base64url'), moderator: role === 'moderator'};
    if (current) Object.assign(current, entry, {disabled:false});
    else list.push(entry);
  }
  if (!list.some(m => m.moderator && !m.disabled)) throw Error('At least one active moderator is needed');
  save(part, validateMembers(list));
  if (op !== 'disable') {
    if (output.toLowerCase() === accounts.toLowerCase()) throw Error('Use a separate invitation file');
    save(output, list.find(m => m.id === id));
  }
  renameSync(part, accounts);
  console.info('Membership updated');
} finally {
  if (existsSync(part)) unlinkSync(part);
  unlinkSync(lock);
}
