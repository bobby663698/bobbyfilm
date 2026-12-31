/** Start behind an HTTPS reverse proxy. Accounts are provisioned out of band by the operator. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveCreators } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

const [folder, accounts, port = '4511'] = process.argv.slice(2);
if (!accounts || !folder) throw new Error('Expected <data-folder> <members.json> [port]');
const members = JSON.parse(readFileSync(resolve(accounts), 'utf8'));
serveCreators(resolve(folder), members).listen(Number(port), '127.0.0.1', () => {
  console.info('BobbyFilm creator service listening on loopback, port ' + port);
});
