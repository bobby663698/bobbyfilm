import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cookie } from './http.mjs';

/** Only the headers are read: a plain object stands in for an IncomingMessage. */
const withCookie = (value) => ({ headers: value === undefined ? {} : { cookie: value } });

test('a cookie is read as it was written, or left alone when its % escapes are broken', () => {
  assert.equal(cookie(withCookie('editor=ok'), 'editor'), 'ok');
  assert.equal(cookie(withCookie('editor=hello%20world; other=1'), 'editor'), 'hello world');
  assert.equal(cookie(withCookie('other=1; editor=ok'), 'editor'), 'ok');
  for (const broken of ['editor=%ZZ', 'editor=abc%', 'editor=%E0%A4%A', 'editor=%', 'editor=%zz; other=1']) {
    assert.equal(cookie(withCookie(broken), 'editor'), null, broken);
  }
  assert.equal(cookie(withCookie(), 'editor'), null, 'no cookie header');
  assert.equal(cookie(withCookie('other=1'), 'editor'), null, 'another cookie only');
});
