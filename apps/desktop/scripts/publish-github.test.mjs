import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assetsFor, checkBuild, publishGithub } from './publish-github.mjs';
import { sha512Of } from './upload-release.mjs';

/** A folder as release_win.py leaves it: an installer, its block map and the feed that lists them. */
async function build(version = '2.0.2') {
  const dir = mkdtempSync(join(tmpdir(), 'bf-gh-'));
  const exe = join(dir, 'bobbyfilm-Setup-x64.exe');
  writeFileSync(exe, `installer ${version}`);
  writeFileSync(`${exe}.blockmap`, 'blockmap');
  const sha512 = await sha512Of(exe);
  const size = statSync(exe).size;
  writeFileSync(join(dir, 'latest.yml'), `version: ${version}\nfiles:\n  - url: bobbyfilm-Setup-x64.exe\n    sha512: ${sha512}\n    size: ${size}\npath: bobbyfilm-Setup-x64.exe\nsha512: ${sha512}\nreleaseDate: '2026-12-25T00:00:00.000Z'\n`);
  return { dir, sha512, size };
}

function fakeApi({ release = null, assets = [] } = {}) {
  const calls = [];
  const state = { release, assets: [...assets], nextId: 100 };
  return {
    calls,
    state,
    releaseByTag: async (tag) => { calls.push(`find ${tag}`); return state.release; },
    createDraft: async ({ tag, name, body, target }) => {
      calls.push(`draft ${tag} ${name} target=${target}`);
      state.release = { id: 7, tag, draft: true, name, body };
      return state.release;
    },
    assets: async (id) => { calls.push(`assets ${id}`); return state.assets; },
    deleteAsset: async (id) => { calls.push(`delete ${id}`); state.assets = state.assets.filter((a) => a.id !== id); },
    upload: async (id, name, path, size) => {
      calls.push(`upload ${name} ${size}`);
      state.assets.push({ id: state.nextId++, name, size });
      return { name };
    },
    publish: async (id) => { calls.push(`publish ${id}`); state.release.draft = false; return state.release; },
  };
}

test('a build is checked against its feed, then published with the feeds last and only then made latest', async () => {
  const { dir, sha512, size } = await build();
  try {
    const feed = await checkBuild(dir, '2.0.2');
    assert.equal(feed.version, '2.0.2');
    assert.deepEqual(assetsFor(dir, feed).map((a) => a.name), ['bobbyfilm-Setup-x64.exe', 'bobbyfilm-Setup-x64.exe.blockmap', 'latest.yml', 'beta.yml']);
    const api = fakeApi();
    const verified = [];
    await publishGithub('2.0.2', { outDir: dir, api, target: 'abc123', verify: async (repo, version) => { verified.push(`${repo}@${version}`); }, log: () => {} });
    assert.equal(api.calls[0], 'find v2.0.2');
    assert.equal(api.calls[1], 'draft v2.0.2 BobbyFilm 2.0.2 target=abc123');
    const uploads = api.calls.filter((c) => c.startsWith('upload '));
    assert.deepEqual(uploads, [
      `upload bobbyfilm-Setup-x64.exe ${size}`,
      'upload bobbyfilm-Setup-x64.exe.blockmap 8',
      `upload latest.yml ${statSync(join(dir, 'latest.yml')).size}`,
      `upload beta.yml ${statSync(join(dir, 'latest.yml')).size}`,
    ]);
    /* the release is made latest only after every file is on it, and only then is the feed checked */
    assert.ok(api.calls.indexOf('publish 7') > api.calls.indexOf(uploads[3]));
    assert.deepEqual(verified, ['bobby663698/bobbyfilm@2.0.2']);
    assert.equal(api.state.assets.length, 4);
    assert.ok(sha512.length > 80);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a build whose installer is not the file its feed lists is not published', async () => {
  const { dir } = await build();
  try {
    writeFileSync(join(dir, 'bobbyfilm-Setup-x64.exe'), 'tampered');
    await assert.rejects(() => checkBuild(dir, '2.0.2'), /is \d+ bytes, latest\.yml says/);
    await assert.rejects(() => publishGithub('2.0.2', { outDir: dir, api: fakeApi(), log: () => {} }), /latest\.yml says/);
    await assert.rejects(() => publishGithub('2.0.3', { outDir: dir, api: fakeApi(), log: () => {} }), /is for 2\.0\.2, not 2\.0\.3/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a version already published on GitHub is never rebuilt', async () => {
  const { dir } = await build();
  try {
    const api = fakeApi({ release: { id: 3, tag: 'v2.0.2', draft: false } });
    await assert.rejects(() => publishGithub('2.0.2', { outDir: dir, api, verify: async () => {}, log: () => {} }), /already published/);
    assert.ok(!api.calls.some((c) => c.startsWith('upload')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a draft that is there again is finished: files already on it are kept, others replaced', async () => {
  const { dir } = await build();
  try {
    const draft = { id: 7, tag: 'v2.0.2', draft: true };
    const api = fakeApi({ release: draft, assets: [
      { id: 1, name: 'bobbyfilm-Setup-x64.exe', size: statSync(join(dir, 'bobbyfilm-Setup-x64.exe')).size },
      { id: 2, name: 'latest.yml', size: 1 },
    ] });
    await publishGithub('2.0.2', { outDir: dir, api, verify: async () => {}, log: () => {} });
    assert.ok(api.calls.includes('delete 2'));
    assert.ok(!api.calls.some((c) => c.startsWith('upload bobbyfilm-Setup-x64.exe ')));
    assert.ok(api.calls.includes('publish 7'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
