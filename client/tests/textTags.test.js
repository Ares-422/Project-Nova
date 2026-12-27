import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripTags } from '../src/utils/textTags.js';

test('removes EMOTION, EXPRESSION and ANIMATION tags', () => {
  const input = '[EMOTION:happy 0.8] Hello [EXPRESSION:smile 1.0]World[ANIMATION:gesture_waving]!';
  assert.equal(stripTags(input), 'Hello World!');
});

test('empty and missing input', () => {
  assert.equal(stripTags(''), '');
  assert.equal(stripTags(null), '');
  assert.equal(stripTags(undefined), '');
});

test('normalizes spaces and line breaks', () => {
  assert.equal(stripTags('a   b\n\n\n\nc'), 'a b\n\nc');
});
