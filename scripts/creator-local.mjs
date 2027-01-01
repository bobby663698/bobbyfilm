/** Personal, loopback-only creator service. Identities are never placed on a command line. */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { serveCreators, editorRequest } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

const [operation, home, portArg = '4511', role = 'author', application] = process.argv.slice(2);
const port = Number(portArg);
if (!home || !isAbsolute(home) || !Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Expected init|serve|check|open <absolute private directory> [port] [role] [desktop executable]');
const accounts = join(home, 'members.json');
const url = 'http://127.0.0.1:' + port;
if (operation === 'init') {
  mkdirSync(home, {recursive: true, mode: 0o700});
  const members = ['author', 'moderator', 'reader'].map(id => ({
    id, key: randomBytes(32).toString('base64url'), moderator: id === 'moderator',
  }));
  writeFileSync(accounts, JSON.stringify(members), { mode: 0o600, flag: 'wx' });
  console.info('Created three local roles. Keep this directory private.');
} else {
  const members = JSON.parse(readFileSync(accounts, 'utf8'));
  if (operation === 'serve') {
    const service = serveCreators(join(home, 'data'), members);
    service.listen(port, '127.0.0.1');
    await once(service, 'listening');
    console.info('BobbyFilm creators listening at ' + url);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.close());
  } else if (operation === 'check' || operation === 'open') {
    const account = members.find(m => m.id === role);
    if (!account) throw new Error('Unknown local role');
    const config = { BOBBYFILM_CREATORS_URL: url, BOBBYFILM_CREATOR_KEY: account.key };
    const state = await editorRequest({}, config);
    if (state.local || (state.me && state.me.id !== role) || state.moderator !== !!account.moderator) throw new Error('Unexpected directory or identity');
    console.info(JSON.stringify({ url, role, posts: state.posts.length, connected: true }));
    if (operation === 'open') {
      if (!application || !isAbsolute(application) || !existsSync(application)) throw new Error('Missing desktop executable');
      const audio = join(home, 'offline-audio.json');
      if (existsSync(audio)) config.BOBBYFILM_OFFLINE_AUDIO = audio;
      const app = spawn(application, [], { env: { ...process.env, ...config }, detached: true, stdio: 'ignore' });
      await once(app, 'spawn');
      app.unref();
    }
  } else throw new Error('Unknown operation');
}
