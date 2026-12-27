import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ChatClient, ChatError } from '../src/managers/ChatClient.js';

let realFetch;
beforeEach(() => {
  realFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const jsonResponse = (status, body = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('sends POST /message with text and source', async () => {
  let call;
  globalThis.fetch = async (url, init) => {
    call = { url, init };
    return jsonResponse(200, { status: 'ok', message_id: 'abc' });
  };
  const id = await new ChatClient('http://localhost:9000/').send('  Hello  ');
  assert.equal(id, 'abc');
  assert.equal(call.url, 'http://localhost:9000/message');
  assert.equal(call.init.method, 'POST');
  assert.deepEqual(JSON.parse(call.init.body), { text: 'Hello', source: 'web_ui' });
  assert.equal(call.init.headers['Content-Type'], 'application/json');
});

test('empty text is not sent', async () => {
  globalThis.fetch = async () => {
    throw new Error('must not be called');
  };
  await assert.rejects(new ChatClient().send('   '), (e) => e instanceof ChatError && e.kind === 'empty');
});

for (const [status, kind] of [
  [401, 'auth'],
  [429, 'busy'],
  [500, 'server'],
]) {
  test(`HTTP ${status} -> ${kind}`, async () => {
    globalThis.fetch = async () => jsonResponse(status);
    await assert.rejects(new ChatClient().send('x'), (e) => e instanceof ChatError && e.kind === kind);
  });
}

test('network error -> network', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(new ChatClient().send('x'), (e) => e.kind === 'network');
});

test('timeout -> timeout', async () => {
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('abort'), { name: 'AbortError' })),
      );
    });
  await assert.rejects(new ChatClient('http://x', { timeoutMs: 20 }).send('x'), (e) => e.kind === 'timeout');
});
