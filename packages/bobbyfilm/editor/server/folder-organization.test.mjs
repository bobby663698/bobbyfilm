import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CATEGORIES, classifyFile, organizeNewProject, associateLegacyProject, registerChange, folderOrganizationStatus,
} from './folder-organization.mjs';

test('new projects get all six logical folders and a clean association index', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-org-new-'));
  try {
    const out = await organizeNewProject(dir);
    assert.equal(out.created.length, 6);
    assert.deepEqual(out.categories, [...CATEGORIES]);
    for (const c of CATEGORIES) assert.equal(existsSync(join(dir, c)), true);
    const st = await folderOrganizationStatus(dir);
    assert.equal(st.mode, 'new');
    assert.equal(st.timeline.ok, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('old projects get associations without copying or moving large media', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-org-old-'));
  try {
    await mkdir(join(dir, 'shots'), { recursive: true });
    await writeFile(join(dir, 'shots', '0759.mp4'), 'RAWFOOTAGE');
    await writeFile(join(dir, 'bobbyfilm.html'), '<html><body><h1>old</h1></body></html>');
    await writeFile(join(dir, '口播.txt'), '这是口播稿');
    await writeFile(join(dir, '审片.json'), '{}');
    const out = await associateLegacyProject(dir);
    assert.equal(out.ok, true);
    assert.equal(out.linkedWithoutCopy, true);
    assert.equal(out.moved.length, 0);
    assert.equal(existsSync(join(dir, 'shots', '0759.mp4')), true, 'media stayed at its original path');
    assert.equal(out.files['shots/0759.mp4'].category, '01_原始素材');
    assert.equal(out.files['bobbyfilm.html'].category, '02_剪辑工程');
    assert.equal(out.files['口播.txt'].category, '03_字幕文件');
    assert.equal(out.files['审片.json'].category, '06_审核记录');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('modifications are registered and candidate finals never overwrite a confirmed final', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-org-reg-'));
  try {
    await organizeNewProject(dir);
    assert.equal(classifyFile('05_最终成片/final.mp4'), '05_最终成片');
    const first = await registerChange(dir, '05_最终成片/final.mp4', { confirmed: true, links: ['bobbyfilm.html'] });
    assert.equal(first.file, '05_最终成片/final.mp4');
    const candidate = await registerChange(dir, '05_最终成片/final.mp4', { confirmed: false, links: ['0759.mp4'] });
    assert.equal(candidate.candidateRenamed, true);
    assert.equal(candidate.file, '05_最终成片/final-候选.mp4');
    assert.equal(candidate.category, '05_最终成片');
    const st = await folderOrganizationStatus(dir);
    assert.equal(st.changes.length, 2);
    assert.equal(st.files['05_最终成片/final.mp4'].confirmed, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
