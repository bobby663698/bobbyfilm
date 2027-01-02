/** Explicit source allowlist, no keys, media, runtime installer or external packages. */
import { mkdirSync, copyFileSync, constants } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
if (!process.argv[2]) throw Error('Expected new output directory');
const dest = resolve(process.argv[2]);
mkdirSync(dest);
for (const item of [
  'LICENSE', 'scripts/creator-service.md', 'scripts/creator-service.mjs','scripts/creator-members.mjs','scripts/creator-client.mjs',
  'scripts/creator-service.test.mjs',
  ...['creator-hub','creator-media','http'].map(name=>'packages/bobbyfilm/editor/server/'+name+'.mjs'),
  ...['locations','workflow-protocol','project-folder','plugin-manifest','plugins-dir','plugin-rules'].map(name=>'packages/bobbyfilm/src/'+name+'.mjs'),
]) {
  mkdirSync(dirname(join(dest,item)), {recursive:true});
  copyFileSync(join(root,item),join(dest,item), constants.COPYFILE_EXCL);
}
