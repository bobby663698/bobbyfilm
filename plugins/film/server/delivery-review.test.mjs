// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliveryFindings, scanOutputForReview } from './delivery-review.mjs';
import { saveReport, reviewFor, markOnLive, appendFindings } from './review-store.mjs';
import { makeReport, RULE_VERSION } from './review.mjs';
import { ffmpegBin } from '../../../packages/bobbyfilm/editor/server/ffmpeg-bin.mjs';

test('delivery review scans real dark video, appends located findings and supports 返修/复查 marking', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-delivery-review-'));
  try {
    const file = join(dir, 'dark.mp4');
    const run = spawnSync(ffmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x101010:s=160x90:d=2:r=10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { encoding: 'utf8', timeout: 60000 });
    assert.equal(run.status, 0, run.stderr);
    const hash = 'd'.repeat(64);
    const saved = await saveReport(dir, makeReport({ outputId: 'out-1', hash, findings: [] }));
    assert.equal(saved.changed, true);
    const { scan, findings } = scanOutputForReview(file, { hash, rule: RULE_VERSION, output: { fps: 10, durationMs: 2000 } });
    assert.equal(scan.ok, true);
    assert.ok(findings.length >= 1, 'real underexposed finding produced');
    assert.equal(findings[0].kind, 'delivery-underexposed');
    assert.ok(Array.isArray(findings[0].rangeMs));
    assert.ok(findings[0].findingId.length > 0);
    assert.equal(findings[0].evidence.fps, 10);
    const added = await appendFindings(dir, 'out-1', hash, RULE_VERSION, findings);
    assert.equal(added.added, findings.length);
    const again = await appendFindings(dir, 'out-1', hash, RULE_VERSION, findings);
    assert.equal(again.added, 0, 'duplicate scan does not pile up findings');
    const id = findings[0].findingId;
    await markOnLive(dir, 'out-1', hash, RULE_VERSION, id, { status: 'to-fix', reviewer: 'workbuddy', note: '调亮后复查' });
    await markOnLive(dir, 'out-1', hash, RULE_VERSION, id, { status: 'watched', reviewer: 'workbuddy', note: '已复查' });
    const live = (await reviewFor(dir, 'out-1', hash, RULE_VERSION)).live;
    assert.equal(live.findings.find((f) => f.findingId === id).status, 'watched');
    assert.equal(live.findings.find((f) => f.findingId === id).reviewer, 'workbuddy');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('deliveryFindings keeps deterministic ids and never claims subjective checks', () => {
  const f = deliveryFindings({ hash: 'h', findings: [
    { kind: 'silent_tail', startMs: 1200, endMs: 2000, note: '结尾无声', evidence: 'program' },
  ] });
  assert.equal(f.length, 1);
  assert.equal(f[0].kind, 'delivery-silent_tail');
  assert.deepEqual(f[0].rangeMs, [1200, 2000]);
  assert.equal(f[0].status, 'pending');
  assert.equal(f[0].evidence.human, 'unreadable');
  const again = deliveryFindings({ hash: 'h', findings: [
    { kind: 'silent_tail', startMs: 1200, endMs: 2000, note: '结尾无声', evidence: 'program' },
  ] });
  assert.equal(again[0].findingId, f[0].findingId);
});
