import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('./CaptionBatchTools.tsx', import.meta.url), 'utf8');

test('英文字幕批量替换默认整词，并提供大小写与部分词选项', () => {
  assert.match(src, /const \[wholeWord, setWholeWord\] = React\.useState\(true\)/, 'whole-word matching must be on by default');
  assert.match(src, /captionBatch\.wholeWord/, 'the whole-word option must be visible');
  assert.match(src, /captionBatch\.caseSensitive/, 'the case option must be visible');
  assert.match(src, /wholeWord,\s*caseSensitive/, 'preview and apply must pass the options');
});

test('预览列出全部变更并支持逐行排除', () => {
  assert.ok(!src.includes('preview.changes.slice(0, 8)'), 'the preview must not silently truncate to 8 lines');
  assert.match(src, /preview\.changes\.map\(/, 'the preview must render every change');
  assert.match(src, /exclude: excluded/, 'applying must honour the excluded lines');
  assert.match(src, /max-h-\[/, 'the full preview list must scroll');
});

test('写入失败时不报成功，保留输入与预览供重试', () => {
  assert.match(src, /await onBatchWrite\(/, 'apply must wait for the real write');
  assert.match(src, /if \(why\)/, 'apply must check the write result');
  assert.match(src, /captionBatch\.writeFailed/, 'apply must say plainly when the write failed');
  const writeAt = src.indexOf('await onBatchWrite(');
  const failAt = src.indexOf('if (why)', writeAt);
  const successAt = src.indexOf("setDone(x('captionBatch.replaced')", writeAt);
  assert.ok(writeAt > 0 && failAt > writeAt && successAt > failAt,
    'success must be reported only after the write succeeds');
});
