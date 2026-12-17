import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage } from './window-error.ts';

test('what is said of a failure is its message, or nothing when there is none', () => {
  assert.equal(errorMessage(new Error('the page could not be drawn')), 'the page could not be drawn');
  assert.equal(errorMessage(new TypeError('x is not a function')), 'x is not a function');
  /* a failure that is only a string */
  assert.equal(errorMessage('something went wrong'), 'something went wrong');
  /* nothing to say: the page says so without it */
  assert.equal(errorMessage(undefined), '');
  assert.equal(errorMessage(null), '');
  assert.equal(errorMessage(''), '');
  assert.equal(errorMessage({}), '');
});
