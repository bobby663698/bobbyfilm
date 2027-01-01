import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetFor } from './workbench-target.ts';

test('route by enabled capability, independent of a workbench name or its position', () => {
  const target = { on: true, workbench: 'new-board', handles: ['take-workflow'] };
  const other = { on: true, workbench: 'tools', handles: ['open-cut-tool'] };
  const disabled = { ...target, on: false };
  assert.equal(targetFor([disabled, other, target], 'take-workflow'), 'new-board');
  assert.equal(targetFor([target, other], 'open-cut-tool'), 'tools');
  for (const list of [[], [disabled], [other], [{ ...target, workbench: undefined }], [{ ...target, handles: undefined }]]) {
    assert.equal(targetFor(list, 'take-workflow'), undefined);
  }
  assert.equal(targetFor([target, { ...target, workbench: 'other' }], 'take-workflow'), undefined);
});
