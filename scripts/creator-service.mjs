/** Dedicated single-host deployment behind an HTTPS reverse proxy. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveCreators, validateMembers } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

const [folder, accounts, port = '4511'] = process.argv.slice(2);
if (!accounts || !folder || !Number.isInteger(+port) || +port < 0 || +port > 65535)
  throw new Error('Expected <data-folder> <members.json> [port]');
const load = () => {
  try { return validateMembers(JSON.parse(readFileSync(resolve(accounts), 'utf8'))); }
  catch { throw Error('Missing or invalid membership file'); }
};
const service = serveCreators(resolve(folder), load);
service.listen(Number(port), '127.0.0.1', () => {
  console.info('BobbyFilm creator service listening on loopback, port ' + service.address().port);
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => service.close());
