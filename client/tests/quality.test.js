import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveQuality, effectivePixelRatio, QUALITY_PRESETS } from '../src/utils/quality.js';

test('explicit choice is applied', () => {
  assert.equal(resolveQuality('low', {}), 'low');
  assert.equal(resolveQuality('high', { coarsePointer: true }), 'high');
});

test('auto: weak or mobile devices -> low, otherwise high', () => {
  assert.equal(resolveQuality('auto', { hardwareConcurrency: 16, deviceMemory: 16 }), 'high');
  assert.equal(resolveQuality('auto', { hardwareConcurrency: 4 }), 'low');
  assert.equal(resolveQuality('auto', { deviceMemory: 2 }), 'low');
  assert.equal(resolveQuality('auto', { coarsePointer: true, hardwareConcurrency: 8 }), 'low');
  assert.equal(resolveQuality('auto', {}), 'high');
});

test('Pixel ratio is capped by the profile, but never below 1', () => {
  assert.equal(effectivePixelRatio(3, 'high'), QUALITY_PRESETS.high.maxPixelRatio);
  assert.equal(effectivePixelRatio(3, 'low'), 1);
  assert.equal(effectivePixelRatio(1.5, 'high'), 1.5);
  assert.equal(effectivePixelRatio(0, 'high'), 1);
});
