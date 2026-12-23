// @ts-check
/** Write the apps/desktop/package.json version into bobbyfilm.exe's Windows version resource. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version;
const [maj, min, patch] = version.split('.').map(Number);
const req = createRequire(join(repo, 'apps/desktop/scripts/release.mjs'));
const ResEdit = req('resedit');
const PE = req('pe-library');
const file = resolve(process.argv[2] || join(repo, 'apps/desktop/.release/win-x64/out/win-unpacked/bobbyfilm.exe'));
const exe = PE.NtExecutable.from(readFileSync(file), { ignoreCert: true });
const res = PE.NtExecutableResource.from(exe);
const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty();
info.setFileVersion(maj, min, patch, 0, 1033);
info.setProductVersion(maj, min, patch, 0, 1033);
info.setStringValues({ lang: 1033, codepage: 1200 }, {
  ProductName: 'bobbyfilm', FileDescription: 'bobbyfilm', CompanyName: 'bobbyfilm',
  OriginalFilename: 'bobbyfilm.exe', InternalName: 'bobbyfilm',
  LegalCopyright: 'Copyright © 2026 bobbyfilm', FileVersion: version, ProductVersion: version,
});
info.outputToResourceEntries(res.entries);
res.outputResource(exe);
writeFileSync(file, Buffer.from(exe.generate()));
console.log(`set-exe-version: ${version}`);
