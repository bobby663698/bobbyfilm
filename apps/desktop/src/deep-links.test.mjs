import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinks, linkFromArgv, parseLink } from './deep-links.mjs';

test('only bobbyfilm://community/<owner>/<name> is taken, strictly', () => {
  assert.deepEqual(parseLink('bobbyfilm://community/bobbyfilm/replicate'), { kind: 'community', uid: 'bobbyfilm/replicate' });
  assert.deepEqual(parseLink('bobbyfilm://community/some-one/my.skill_2'), { kind: 'community', uid: 'some-one/my.skill_2' });
  for (const bad of ['https://community/a/b', 'bobbyfilm://community/a', 'bobbyfilm://community/a/b/c', 'bobbyfilm://settings/a/b',
    'bobbyfilm://community/../etc', 'bobbyfilm://community/a/%2e%2e', 'bobbyfilm://community/-a/b', `bobbyfilm://community/a/${'x'.repeat(80)}`, 42, null]) {
    assert.equal(parseLink(bad), null, String(bad));
  }
});

test('a link is found among a process\'s arguments, kept until the page takes it once, or sent when it is up', () => {
  assert.equal(linkFromArgv(['/app', '--flag', 'bobbyfilm://community/a/b']), 'bobbyfilm://community/a/b');
  assert.equal(linkFromArgv(['/app']), null);
  const sent = [];
  let up = false;
  const links = createLinks({ send: (link) => (up ? (sent.push(link), true) : false) });
  links.came('bobbyfilm://community/a/b');
  links.came('bobbyfilm://evil');
  assert.deepEqual(links.take(), { kind: 'community', uid: 'a/b' });
  assert.equal(links.take(), null);
  up = true;
  links.came('bobbyfilm://community/c/d');
  assert.deepEqual(sent, [{ kind: 'community', uid: 'c/d' }]);
  assert.equal(links.take(), null);
});
