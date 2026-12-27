import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getApiKey, withApiKey, apiKeyHeaders, API_KEY_STORAGE } from '../src/utils/apiKey.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    data,
  };
}

test('Key from the URL is read and remembered', () => {
  const storage = fakeStorage();
  assert.equal(getApiKey('?api_key=abc123', storage), 'abc123');
  assert.equal(storage.data[API_KEY_STORAGE], 'abc123');
});

test('Key from localStorage when the URL has none', () => {
  const storage = fakeStorage({ [API_KEY_STORAGE]: 'stored' });
  assert.equal(getApiKey('', storage), 'stored');
});

test('without a key: empty, URL and headers unchanged', () => {
  assert.equal(getApiKey('', fakeStorage()), '');
  assert.equal(withApiKey('ws://localhost:8000/ws', ''), 'ws://localhost:8000/ws');
  assert.deepEqual(apiKeyHeaders(''), {});
});

test('with a key: query parameter and header', () => {
  assert.equal(withApiKey('ws://localhost:8000/ws', 'k'), 'ws://localhost:8000/ws?api_key=k');
  assert.deepEqual(apiKeyHeaders('k'), { 'X-API-Key': 'k' });
});

test('if storage throws, an empty key is returned', () => {
  const broken = {
    getItem() {
      throw new Error('locked');
    },
    setItem() {
      throw new Error('locked');
    },
  };
  assert.equal(getApiKey('', broken), '');
});
