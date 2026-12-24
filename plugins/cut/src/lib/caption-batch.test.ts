import test from 'node:test';
import assert from 'node:assert/strict';
import { batchReplace, checkNumberIntegrity, previewReplace, type VttLike } from './caption-batch.ts';

const vtt = (texts: string[]): VttLike => ({ cues: texts.map((t, i) => ({ id: `c${i + 1}`, text: t, start: i, end: i + 1 })) });

test('批量替换改所有 cue 的可见文字，不动时间/顺序/id', () => {
  const input = vtt(['买苹果手机', '苹果很贵', '香蕉']);
  const r = batchReplace(input, '苹果', '华为');
  assert.equal(r.changed, 2);
  assert.equal(r.protected.length, 0);
  assert.deepEqual(r.vtt.cues!.map((c) => (c as { text: string }).text), ['买华为手机', '华为很贵', '香蕉']);
  assert.equal((r.vtt.cues![0] as { id: string }).id, 'c1');
  assert.equal((r.vtt.cues![0] as { start: number }).start, 0);
  assert.equal((input.cues![0] as { text: string }).text, '买苹果手机', '不改入参');
});

test('替换保留时间戳与词级样式标签，不破坏词级定时', () => {
  const input = vtt(['<00:00:01.000>苹果<c.hot>手机</c>']);
  const r = batchReplace(input, '苹果', '华为');
  assert.equal(r.changed, 1);
  assert.equal((r.vtt.cues![0] as { text: string }).text, '<00:00:01.000>华为<c.hot>手机</c>');
});

test('保护数字：skipNumbers 跳过含金额/百分比的行，其余照改', () => {
  const input = vtt(['原价 $1,299', '折扣30%', '苹果手机']);
  const r = batchReplace(input, '苹果', '华为', { skipNumbers: true });
  assert.equal(r.changed, 1);
  assert.deepEqual(r.protected, ['c1', 'c2']);
  assert.equal((r.vtt.cues![0] as { text: string }).text, '原价 $1,299');
  assert.equal((r.vtt.cues![2] as { text: string }).text, '华为手机');
});

test('wholeWord 只替换完整词', () => {
  const input = vtt(['Apple iPhone', 'Pineapple']);
  const r = batchReplace(input, 'Apple', 'Huawei', { wholeWord: true });
  assert.equal((r.vtt.cues![0] as { text: string }).text, 'Huawei iPhone');
  assert.equal((r.vtt.cues![1] as { text: string }).text, 'Pineapple', 'Pineapple 里的 Apple 不是整词');
});

test('空查找不改任何东西', () => {
  const input = vtt(['苹果']);
  const r = batchReplace(input, '', '华为');
  assert.equal(r.changed, 0);
  assert.equal((r.vtt.cues![0] as { text: string }).text, '苹果');
});

test('数字完整性：货币/百分号孤立、数字被拆、四位数缺分隔符都能报出', () => {
  const input = vtt(['价格 $ 元', '增长 %', '型号 1 299', '售价 1299 元', '正常 $1,299 与 30%']);
  const issues = checkNumberIntegrity(input);
  assert.ok(issues.some((i) => i.id === 'c1' && i.kind === 'currency-orphan'));
  assert.ok(issues.some((i) => i.id === 'c2' && i.kind === 'percent-orphan'));
  assert.ok(issues.some((i) => i.id === 'c3' && i.kind === 'digit-split'));
  assert.ok(issues.some((i) => i.id === 'c4' && i.kind === 'suspicious-range'));
  assert.equal(issues.filter((i) => i.id === 'c5').length, 0, '规范写法不报错');
});

test('完整性检查忽略样式标签里的数字，只看可见文字', () => {
  const input = vtt(['<00:00:01.000>售价 $1,299']);
  const issues = checkNumberIntegrity(input);
  assert.equal(issues.length, 0, '时间戳里的数字不当成字幕数字');
});

test('替换预览逐行给出改前改后，并与实际写入一致', () => {
  const input = vtt(['买苹果手机', '原价 $1,299', '苹果很贵']);
  const p = previewReplace(input, '苹果', '华为', { skipNumbers: true });
  assert.equal(p.changed, 2);
  assert.deepEqual(p.protected, ['c2']);
  assert.deepEqual(p.changes.map((c) => [c.id, c.before, c.after]), [
    ['c1', '买苹果手机', '买华为手机'],
    ['c3', '苹果很贵', '华为很贵'],
  ]);
  const r = batchReplace(input, '苹果', '华为', { skipNumbers: true });
  assert.deepEqual(r.vtt.cues, p.changes.reduce<unknown[]>((acc, c) => {
    acc[c.index] = { ...(input.cues![c.index] as object), text: c.after };
    return acc;
  }, [...input.cues!]));
  assert.equal((input.cues![0] as { text: string }).text, '买苹果手机', '预览不改入参');
});

test('数字完整性不误报正常空格、年份和型号', () => {
  const clean = vtt(['¥ 1,299', '售价 $ 1,299', '立减 30 %', '2026年新品', '2026款旗舰', '正常 $1,299 与 30%']);
  assert.deepEqual(checkNumberIntegrity(clean), []);
  const bad = vtt(['共 $ 元', '立减 %', '型号 1 299', '售价 1299 元', '¥1299']);
  assert.deepEqual(checkNumberIntegrity(bad).map((i) => i.kind), [
    'currency-orphan', 'percent-orphan', 'digit-split', 'suspicious-range', 'suspicious-range',
  ]);
});

test('坏数据不抛错', () => {
  assert.deepEqual(batchReplace({ cues: [null, 3] } as unknown as VttLike, 'a', 'b').vtt.cues?.length, 2);
  assert.deepEqual(checkNumberIntegrity({}), []);
});

test('整词替换不误伤英文派生词，中文仍按自然边界替换', () => {
  const input = vtt(['bag → purse', 'baggage claim', '买苹果手机', 'Apple苹果']);
  const r = batchReplace(input, 'bag', 'purse', { wholeWord: true });
  assert.equal((r.vtt.cues![0] as { text: string }).text, 'purse → purse');
  assert.equal((r.vtt.cues![1] as { text: string }).text, 'baggage claim', 'baggage 不是整词 bag');
  const c = batchReplace(input, '苹果', '华为', { wholeWord: true });
  assert.equal((c.vtt.cues![2] as { text: string }).text, '买华为手机');
  assert.equal((c.vtt.cues![3] as { text: string }).text, 'Apple苹果');
});

test('逐行排除让指定 cue 不被替换，预览与写入一致', () => {
  const input = vtt(['bag one', 'bag two', 'bag three']);
  const exclude = [1];
  const p = previewReplace(input, 'bag', 'purse', { wholeWord: true, exclude });
  assert.equal(p.changed, 2);
  assert.deepEqual(p.changes.map((c) => c.id), ['c1', 'c3']);
  const r = batchReplace(input, 'bag', 'purse', { wholeWord: true, exclude });
  assert.deepEqual(r.vtt.cues!.map((c) => (c as { text: string }).text), ['purse one', 'bag two', 'purse three']);
});

test('大小写敏感选项只替换完全匹配的词', () => {
  const input = vtt(['BAG one', 'bag two']);
  const r = batchReplace(input, 'bag', 'purse', { wholeWord: true, caseSensitive: true });
  assert.equal((r.vtt.cues![0] as { text: string }).text, 'BAG one');
  assert.equal((r.vtt.cues![1] as { text: string }).text, 'purse two');
});
