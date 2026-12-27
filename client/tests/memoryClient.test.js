import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryClient, MemoryError } from '../src/managers/MemoryClient.js';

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

test('load: GET /memory', async () => {
  let call;
  globalThis.fetch = async (url, init) => {
    call = { url, init };
    return jsonResponse(200, { notes: [] });
  };
  const data = await new MemoryClient('http://localhost:9000/').load();
  assert.deepEqual(data, { notes: [] });
  assert.equal(call.url, 'http://localhost:9000/memory');
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.body, undefined);
});

test('addNote: POST with trimmed text, "when" only if set', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(201, { id: 7 });
  };
  const c = new MemoryClient('http://x');
  assert.deepEqual(await c.addNote({ kind: 'moment', text: '  User has an exam ', when: ' friday ' }), {
    id: 7,
  });
  await c.addNote({ text: 'User likes tea', when: '  ' });
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    kind: 'moment',
    text: 'User has an exam',
    when: 'friday',
  });
  assert.deepEqual(JSON.parse(calls[1].init.body), { kind: 'fact', text: 'User likes tea' });
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
});

test('edit/delete use the right paths and methods', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([init.method, url]);
    return jsonResponse(200, { status: 'ok' });
  };
  const c = new MemoryClient('http://x');
  await c.editNote(3, 'User likes tea');
  await c.deleteNote(3);
  await c.deleteNotepadEntry(0);
  await c.deleteEpisode(9);
  assert.deepEqual(calls, [
    ['PATCH', 'http://x/memory/notes/3'],
    ['DELETE', 'http://x/memory/notes/3'],
    ['DELETE', 'http://x/memory/notepad/0'],
    ['DELETE', 'http://x/memory/episodes/9'],
  ]);
});

for (const [status, kind] of [
  [401, 'auth'],
  [404, 'notfound'],
  [422, 'invalid'],
  [429, 'busy'],
  [503, 'unavailable'],
  [500, 'server'],
]) {
  test(`HTTP ${status} -> ${kind}`, async () => {
    globalThis.fetch = async () => jsonResponse(status, { detail: 'Note must be a sentence.' });
    await assert.rejects(
      new MemoryClient('http://x').load(),
      (e) => e instanceof MemoryError && e.kind === kind && e.status === status,
    );
  });
}

test('422 shows the server reason', async () => {
  globalThis.fetch = async () => jsonResponse(422, { detail: 'Note must be a sentence.' });
  await assert.rejects(
    new MemoryClient('http://x').addNote({ text: 'I like tea' }),
    /Note must be a sentence\./,
  );
});

test('network error -> network, abort -> timeout', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(new MemoryClient('http://x').load(), (e) => e.kind === 'network');
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
      );
    });
  await assert.rejects(new MemoryClient('http://x', { timeoutMs: 20 }).load(), (e) => e.kind === 'timeout');
});
