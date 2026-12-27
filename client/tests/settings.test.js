import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserSettings, SETTINGS_DEFAULTS, SETTINGS_KEY } from '../src/utils/settings.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
    data,
  };
}

test('defaults without stored data', () => {
  const s = new UserSettings(fakeStorage());
  assert.deepEqual(s.values, SETTINGS_DEFAULTS);
});

test('changes are stored and reported', () => {
  const storage = fakeStorage();
  const s = new UserSettings(storage);
  const calls = [];
  s.onChange((k, v) => calls.push([k, v]));
  s.set('volume', 0.4);
  s.set('volume', 0.4); // unchanged -> no second call
  assert.deepEqual(calls, [['volume', 0.4]]);
  assert.equal(JSON.parse(storage.data[SETTINGS_KEY]).volume, 0.4);
});

test('stored values are loaded, wrong types discarded', () => {
  const storage = fakeStorage({
    [SETTINGS_KEY]: JSON.stringify({ volume: 0.2, muted: 'yes', quality: 'low' }),
  });
  const s = new UserSettings(storage);
  assert.equal(s.get('volume'), 0.2);
  assert.equal(s.get('muted'), false); // string instead of boolean -> default
  assert.equal(s.get('quality'), 'low');
});

test('broken JSON and missing storage do not interfere', () => {
  assert.doesNotThrow(() => new UserSettings(fakeStorage({ [SETTINGS_KEY]: '{broken' })));
  const s = new UserSettings(null);
  s.set('muted', true);
  assert.equal(s.get('muted'), true);
});

test('unknown keys are ignored', () => {
  const s = new UserSettings(fakeStorage());
  s.set('doesNotExist', 1);
  assert.equal(s.get('doesNotExist'), undefined);
});
