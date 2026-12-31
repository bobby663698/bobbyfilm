import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('refine stays collapsed inside the export selection and never changes the saved export target list', () => {
  const dialog = source('./BatchExportDialog.tsx'), panel = source('./BatchRefinePanel.tsx');
  assert.match(dialog, /<BatchRefinePanel targets=\{frozen\}/);
  assert.match(dialog, /targets: frozen\.map/);
  assert.match(dialog, /refineBusy/);
  assert.match(panel, /const \[expanded, setExpanded\] = React\.useState\(false\)/);
  assert.match(panel, /'batch-refine\/state'/);
  assert.match(panel, /'batch-refine\/preview'/);
  assert.match(panel, /'batch-refine\/confirm'/);
  assert.match(panel, /'batch-refine\/undo'/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage|dangerouslySetInnerHTML|x-editor-key/);
});

test('batch refinement strings have matching keys and interpolation in every desktop language', () => {
  const packs = ['en', 'zh-CN', 'es', 'ja', 'ko'].map(lang => {
    const body = source('../i18n/'+lang+'.ts').split('  batchRefine: {')[1]?.split('\n  },')[0];
    assert.ok(body);
    return body.trim().split(/\r?\n/).map(line=>[line.split(':')[0].trim(),line.match(/\{\w+\}/g)?.sort()]);
  });
  for (const pack of packs) assert.deepEqual(pack,packs[0]);
});
test('partial confirmations keep export blocked until retry or an explicit discard and the footer stays outside the scroll area',()=>{
  const dialog=source('./BatchExportDialog.tsx'), panel=source('./BatchRefinePanel.tsx');
  assert.match(dialog,/flexDirection: 'column'/);
  assert.match(dialog,/min-h-0 .*overflow-y-auto/);
  assert.match(dialog,/<footer className="flex shrink-0/);
  assert.match(panel,/onPending\(.*unresolved\.length>0/);
  assert.match(panel,/if\(row\.status==='applied'\) outstanding\.delete\(row\.id\)/);
  assert.match(panel,/x\('discard'\)/);
  assert.doesNotMatch(panel,/onPending\(false\)/);
});
