import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteAskKey, mustConfirmDelete } from './timeline-delete.ts';

/* CUT01: "Don't ask again" must not skip nested-reference or main-timeline confirmations, nor leak across projects */
test('delete confirmation is scoped to the project and never skipped for nested or main timelines', () => {
  assert.notEqual(deleteAskKey('project-a'), deleteAskKey('project-b'));
  assert.equal(deleteAskKey('project-a'), 'bobbyfilm.cut.timelines.deleteAsk:project-a');
  assert.equal(mustConfirmDelete({ askAgain: true, isMain: false, holders: [] }), true);
  assert.equal(mustConfirmDelete({ askAgain: false, isMain: false, holders: [] }), false, 'an ordinary timeline can skip the prompt');
  assert.equal(mustConfirmDelete({ askAgain: false, isMain: false, holders: ['Campaign A'] }), true, 'nested references always warn');
  assert.equal(mustConfirmDelete({ askAgain: false, isMain: true, holders: [] }), true, 'the main timeline always warns');
});
