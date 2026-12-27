import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSegments,
  computeRevealTimes,
  visibleCount,
  segmentWeight,
} from '../src/utils/subtitleTiming.js';

test('splitSegments: words and letters', () => {
  assert.deepEqual(splitSegments('  Hello   lovely World '), ['Hello', 'lovely', 'World']);
  assert.deepEqual(splitSegments('Hi!', 'letter'), ['H', 'i', '!']);
  assert.deepEqual(splitSegments(''), []);
});

test('Punctuation increases the weight (speech pause)', () => {
  assert.ok(segmentWeight('Hello.') > segmentWeight('Hello'));
  assert.ok(segmentWeight('Hello,') > segmentWeight('Hello'));
  assert.ok(segmentWeight('Hello.') > segmentWeight('Hello,'));
});

test('computeRevealTimes: starts at 0, rises monotonically, ends before the audio length', () => {
  const segs = ['This', 'is', 'a', 'longer', 'sentence.'];
  const times = computeRevealTimes(segs, 10, 0.85);
  assert.equal(times.length, segs.length);
  assert.equal(times[0], 0);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] > times[i - 1]);
  assert.ok(times.at(-1) < 10 * 0.85);
});

test('longer words get more time than short ones', () => {
  const [t0, t1, t2] = computeRevealTimes(['a', 'bbbbbbbbbb', 'c'], 6);
  assert.ok(t2 - t1 > t1 - t0);
});

test('invalid duration falls back to 4 s', () => {
  const a = computeRevealTimes(['x', 'y'], NaN);
  const b = computeRevealTimes(['x', 'y'], 4);
  assert.deepEqual(a, b);
  assert.deepEqual(computeRevealTimes([], 5), []);
});

test('visibleCount: binary search', () => {
  const times = [0, 1, 2.5, 4];
  assert.equal(visibleCount(times, -1), 0);
  assert.equal(visibleCount(times, 0), 1);
  assert.equal(visibleCount(times, 2.4), 2);
  assert.equal(visibleCount(times, 2.5), 3);
  assert.equal(visibleCount(times, 99), 4);
});
