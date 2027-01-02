import test from 'node:test';
import assert from 'node:assert/strict';
import { sseReader, startPublicCommunity } from './community-live.mjs';
import { indexTag } from './community-index.mjs';

test('SSE chunks split at CRLF preserve the event name and multiline JSON', () => {
  const heard = [];
  const read = sseReader(e => heard.push(e));
  read('event: index\r');
  read('\ndata: {\r\ndata: "tag":"new"}\r');
  read('\n\r\n');
  assert.deepEqual(heard, [{ event: 'index', data: { tag: 'new' } }]);
});

test('one anonymous live connection relays only public changes and clears its tag on stop', async t => {
  const messages = [];
  let headers;
  const signal = Promise.withResolvers();
  const events = startPublicCommunity({
    publish(event) {
      messages.push(event);
      if (event.change === 'social') signal.resolve();
    },
    fetch: async (_url, init) => {
      headers = init.headers;
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode('event: hello\ndata: {"index":"v1"}\n\nevent: index\ndata: {"tag":"v2"}\n\n' +
          'event: notifications\ndata: {"unread":12}\n\nevent: social\ndata: {"ids":["example:qa/film"]}\n\n'));
        init.signal.addEventListener('abort', () => c.close(), { once: true });
      } }), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  t.after(() => events.stop());
  await signal.promise;
  assert.equal(headers.authorization, undefined);
  assert.equal(events.state().live, true);
  assert.equal(indexTag(), 'v2');
  assert.deepEqual(messages, [
    { type: 'community', live: true },
    { type: 'community', change: 'index' },
    { type: 'community', change: 'index' },
    { type: 'community', change: 'social', ids: ['example:qa/film'] },
  ]);
  events.stop();
  assert.equal(indexTag(), null);
});
