import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateReviews, summarize, type ReviewReportLike, type ExportJobLike } from './review-center.ts';

const report = (over: Partial<ReviewReportLike> = {}): ReviewReportLike => ({
  outputId: 'job-1', outputHash: 'abcdef1234567890', ruleVersion: '2', createdAt: 1000,
  findings: [], ...over,
});
const finding = (status: string, from: number, id: string) => ({ findingId: id, status, rangeMs: [from, from + 1000] });
const job = (over: Partial<ExportJobLike> = {}): ExportJobLike => ({
  id: 'job-1', label: '成片 A', status: 'done', outputs: ['/tmp/a.mp4'], ...over,
});

test('空输入给出空表，不抛错', () => {
  assert.deepEqual(aggregateReviews(null, null), []);
  assert.deepEqual(aggregateReviews({}, []), []);
});

test('一行 = 一份报告；待改/已确认按 finding 状态数，确认去重', () => {
  const r = report({ findings: [
    finding('to-fix', 2000, 'f1'),
    finding('watched', 500, 'f2'),
    finding('to-fix', 9000, 'f3'),
    finding('pending', 100, 'f4'),
  ] });
  const rows = aggregateReviews({ 'job-1': [r] }, [job()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].problems, 4);
  assert.equal(rows[0].toFix, 2);
  assert.equal(rows[0].confirmed, 1);
  assert.equal(rows[0].firstProblemMs, 100, '最早一条 = 所有 finding 起始的最小值，含 pending');
  assert.equal(rows[0].hash, 'abcdef12');
  assert.equal(rows[0].name, '成片 A');
  assert.equal(rows[0].file, '/tmp/a.mp4');
  assert.equal(rows[0].isHistory, false);
  assert.equal(rows[0].hasLive, true);
});

test('重导出后的旧报告标 isHistory，只作对照，不计入汇总', () => {
  const fresh = report({ outputHash: 'newhash1111111111', createdAt: 3000, findings: [finding('to-fix', 100, 'n1')] });
  const old = report({ outputHash: 'oldhash2222222222', createdAt: 1000, findings: [finding('to-fix', 200, 'o1'), finding('to-fix', 300, 'o2')] });
  const rows = aggregateReviews({ 'job-1': [fresh, old] }, [job()]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].hasLive, true);
  assert.equal(rows[0].isHistory, false);
  assert.equal(rows[0].toFix, 1);
  assert.equal(rows[1].hasLive, false);
  assert.equal(rows[1].isHistory, true);
  const s = summarize(rows);
  assert.equal(s.versions, 1);
  assert.equal(s.history, 1);
  assert.equal(s.toFix, 1, '历史报告的待改不叠加到当前');
});

test('入队状态与失败原因来自导出任务，不是猜的', () => {
  const waiting = aggregateReviews({ 'job-1': [report()] }, [job({ status: 'waiting' })]);
  assert.equal(waiting[0].queued, true);
  assert.equal(waiting[0].failure, null);
  const failed = aggregateReviews({ 'job-1': [report()] }, [job({ status: 'failed', error: '磁盘空间不足' })]);
  assert.equal(failed[0].queued, false);
  assert.equal(failed[0].failure, '磁盘空间不足');
  const noJob = aggregateReviews({ 'job-1': [report()] }, []);
  assert.equal(noJob[0].queued, false);
  assert.equal(noJob[0].failure, null);
  assert.equal(noJob[0].file, null, '导出任务找不到，成片路径不臆造');
});

test('无 finding 时问题时间为 null，不写 0 误导', () => {
  const rows = aggregateReviews({ 'job-1': [report({ findings: [] })] }, [job()]);
  assert.equal(rows[0].firstProblemMs, null);
  assert.equal(rows[0].problems, 0);
});

test('坏数据被跳过，不污染整张表', () => {
  const rows = aggregateReviews({
    'job-1': [report({ findings: [null, 3, finding('to-fix', 100, 'ok')] })],
    'job-2': 'not an array' as unknown as ReviewReportLike[],
  }, [job()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].problems, 1);
  assert.equal(rows[0].toFix, 1);
});
