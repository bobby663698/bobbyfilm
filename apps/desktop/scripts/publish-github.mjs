#!/usr/bin/env node
/**
 * Offer a Windows release to the installed apps through GitHub Releases, where the app's feed points
 * (product.official.json: https://github.com/bobby663698/bobbyfilm/releases/latest/download):
 *
 *   node apps/desktop/scripts/publish-github.mjs <version> [--out <folder>] [--zip <file>] [--sums <file>]
 *        [--notes <file>] [--target <sha>] [--repo owner/name] [--dry-run]
 *
 * electron-updater asks .../releases/latest/download/latest.yml (beta.yml with Beta Updates on) and downloads the files
 * it names from the same folder. The release is made as a draft, every file goes in (the feed last), and only then is
 * it published: `releases/latest` never names a file that is not there yet. A version is never rebuilt: an already
 * published release is refused. Both feeds are the same build; to move a channel later, replace that feed's asset.
 *
 * <folder> is what scripts/release_win.py leaves in apps/desktop/.release/win-x64/out (the installer, its .blockmap
 * and latest.yml). GITHUB_TOKEN, or the token git already keeps for github.com, with contents:write on the repository.
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readFeed, sha512Of } from './upload-release.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
export const DEFAULT_OUT = join(ROOT, 'apps', 'desktop', '.release', 'win-x64', 'out');
export const DEFAULT_REPO = 'bobby663698/bobbyfilm';

/** The files of a release as GitHub assets: what the feed names and its block map, then the feeds last. */
export function assetsFor(outDir, feed, { zip, sums } = {}) {
  const files = [];
  for (const f of feed.files) {
    files.push({ name: f.name, path: join(outDir, f.name) });
    const blockmap = join(outDir, `${f.name}.blockmap`);
    if (existsSync(blockmap)) files.push({ name: `${f.name}.blockmap`, path: blockmap });
  }
  if (zip) files.push({ name: zip.replace(/^.*[\\/]/, ''), path: zip });
  if (sums) files.push({ name: sums.replace(/^.*[\\/]/, ''), path: sums });
  files.push({ name: 'latest.yml', path: join(outDir, 'latest.yml') });
  /* both channels are this build; moving one later is replacing that feed's asset */
  files.push({ name: 'beta.yml', path: join(outDir, 'latest.yml') });
  return files;
}

/** The build in a folder, checked against its feed: the version and every file's size and SHA-512. */
export async function checkBuild(outDir, version) {
  const feedPath = join(outDir, 'latest.yml');
  if (!existsSync(feedPath)) throw new Error(`${feedPath} is missing: build the official app first (scripts/release_win.py)`);
  const feed = readFeed(readFileSync(feedPath, 'utf8'));
  if (feed.version !== version) throw new Error(`latest.yml is for ${feed.version ?? 'no version'}, not ${version}`);
  if (!feed.files.length) throw new Error('latest.yml lists no files');
  for (const f of feed.files) {
    const path = join(outDir, f.name);
    if (!existsSync(path)) throw new Error(`${f.name} is named by latest.yml and not in ${outDir}`);
    const size = statSync(path).size;
    if (size !== f.size) throw new Error(`${f.name} is ${size} bytes, latest.yml says ${f.size}`);
    if ((await sha512Of(path)) !== f.sha512) throw new Error(`${f.name} is not the file latest.yml lists (SHA-512)`);
  }
  return feed;
}

/** The token git keeps for github.com (Git Credential Manager), when GITHUB_TOKEN is not set. */
export function tokenFromGit() {
  const out = execFileSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    cwd: ROOT,
  });
  const token = /^password=(.+)$/m.exec(out)?.[1]?.trim();
  if (!token) throw new Error('no GitHub token: set GITHUB_TOKEN or sign in git for github.com');
  return token;
}

function api(repo, token) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.github.com${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 404) return null;
    const data = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${data?.message ?? ''}`.trim());
    return data;
  };
  return {
    releaseByTag: (tag) => call('GET', `/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`),
    createDraft: ({ tag, name, body, target }) => call('POST', `/repos/${repo}/releases`, { tag_name: tag, name, body, draft: true, prerelease: false, target_commitish: target }),
    publish: (id) => call('PATCH', `/repos/${repo}/releases/${id}`, { draft: false }),
    assets: (id) => call('GET', `/repos/${repo}/releases/${id}/assets`),
    deleteAsset: (id) => call('DELETE', `/repos/${repo}/releases/assets/${id}`),
    upload: (id, name, path, size) => new Promise((resolve, reject) => {
      const req = httpsRequest({
        method: 'POST',
        host: 'uploads.github.com',
        path: `/repos/${repo}/releases/${id}/assets?name=${encodeURIComponent(name)}`,
        headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': size },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(JSON.parse(text));
          else reject(new Error(`upload ${name}: HTTP ${res.statusCode} ${text.slice(0, 300)}`));
        });
      });
      req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error(`upload ${name} timed out`)));
      req.on('error', reject);
      createReadStream(path).pipe(req);
    }),
  };
}

/** The feed GitHub serves for the latest release names this version. */
export async function verifyPublished(repo, version, fetchFn = fetch) {
  const res = await fetchFn(`https://github.com/${repo}/releases/latest/download/latest.yml`, { redirect: 'follow' });
  if (!res.ok) throw new Error(`latest.yml from GitHub: HTTP ${res.status}`);
  const feed = readFeed(await res.text());
  if (feed.version !== version) throw new Error(`GitHub's latest.yml is for ${feed.version ?? 'no version'}, not ${version}`);
}

/**
 * @param {string} version
 * @param {{ outDir?: string, zip?: string, sums?: string, notes?: string, target?: string, repo?: string, token?: string,
 *           dryRun?: boolean, api?: ReturnType<typeof api>, verify?: typeof verifyPublished, log?: (line: string) => void }} options
 */
export async function publishGithub(version, { outDir = DEFAULT_OUT, zip, sums, notes = '', target, repo = DEFAULT_REPO, token, dryRun = false, api: client, verify = verifyPublished, log = console.log } = {}) {
  const feed = await checkBuild(outDir, version);
  const tag = `v${version}`;
  const assets = assetsFor(outDir, feed, { zip, sums });
  for (const a of assets) if (!existsSync(a.path)) throw new Error(`${a.name} is missing: ${a.path}`);
  if (dryRun) {
    for (const a of assets) log(`  would upload ${a.name} (${statSync(a.path).size} bytes)`);
    log(`would publish ${tag} as the latest release`);
    return { tag, assets: assets.map((a) => a.name) };
  }
  const gh = client ?? api(repo, token || process.env.GITHUB_TOKEN || tokenFromGit());
  let release = await gh.releaseByTag(tag);
  if (release && !release.draft) throw new Error(`${tag} is already published on GitHub (a version is never rebuilt: release a higher one)`);
  if (!release) {
    release = await gh.createDraft({ tag, name: `BobbyFilm ${version}`, body: notes, target: target || 'HEAD' });
    log(`draft ${tag} (id ${release.id})`);
  } else {
    log(`draft ${tag} (id ${release.id}) is there`);
  }
  const there = new Map((await gh.assets(release.id)).map((a) => [a.name, a]));
  for (const a of assets) {
    const size = statSync(a.path).size;
    const same = there.get(a.name);
    if (same && same.size === size) {
      log(`  kept   ${a.name} (${size} bytes)`);
      continue;
    }
    if (same) await gh.deleteAsset(same.id);
    log(`  upload ${a.name} (${size} bytes)`);
    await gh.upload(release.id, a.name, a.path, size);
  }
  const after = await gh.assets(release.id);
  for (const a of assets) {
    const up = after.find((x) => x.name === a.name);
    if (!up || up.size !== statSync(a.path).size) throw new Error(`${a.name} is not on the draft release as it is on disk`);
  }
  await gh.publish(release.id);
  log(`published ${tag}`);
  await verify(repo, version);
  log(`https://github.com/${repo}/releases/latest/download/latest.yml offers ${version}`);
  return { tag, assets: assets.map((a) => a.name) };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' }, zip: { type: 'string' }, sums: { type: 'string' }, notes: { type: 'string' },
      target: { type: 'string' }, repo: { type: 'string' }, 'dry-run': { type: 'boolean' },
    },
  });
  const [version] = positionals;
  if (!version) {
    console.error('usage: node apps/desktop/scripts/publish-github.mjs <version> [--out <folder>] [--zip <file>] [--sums <file>] [--notes <file>] [--target <sha>] [--dry-run]');
    process.exit(2);
  }
  const notes = values.notes ? readFileSync(resolve(values.notes), 'utf8') : '';
  await publishGithub(version, {
    outDir: values.out ? resolve(values.out) : DEFAULT_OUT,
    zip: values.zip ? resolve(values.zip) : undefined,
    sums: values.sums ? resolve(values.sums) : undefined,
    notes,
    target: values.target,
    repo: values.repo,
    dryRun: values['dry-run'],
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
}
