import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LipSyncManager } from '../src/managers/LipSyncManager.js';

test('LipSyncManager prefers Rhubarb cues and maps each cue to current visemes', () => {
  const values = new Map();
  const expressionManager = {
    vrm: { expressionManager: {} },
    hasExpression: (name) => ['aa', 'ee', 'ih', 'oh', 'ou'].includes(name),
    setExpressionValue: (name, value) => values.set(name, value),
  };
  const audioManager = {
    isPlaying: true,
    getCurrentTime: () => 0.4,
    getAnalyserData: () => null,
    getRMS: () => 0.35,
  };

  const manager = new LipSyncManager(expressionManager, audioManager);
  manager.setCueTimeline([
    { start: 0.5, end: 1.0, visemes: { ee: 1 } },
    { start: 0.2, end: 0.6, visemes: { aa: 0.85, ih: 0.15 } },
  ]);

  manager.update();

  assert.equal(values.get('aa'), 0.17);
  assert.equal(values.get('ih'), 0.03);
  assert.equal(values.get('ee'), 0);
});

test('LipSyncManager falls back to spectral analysis when no cue timeline exists', () => {
  const expressionManager = {
    vrm: { expressionManager: {} },
    hasExpression: (name) => ['aa', 'ee', 'ih', 'oh', 'ou'].includes(name),
    setExpressionValue: () => {},
  };
  const audioManager = {
    isPlaying: true,
    getAnalyserData: () => ({
      timeData: new Uint8Array([128, 128, 128, 128]),
      freqData: new Uint8Array([0, 0, 255, 0]),
    }),
  };

  const manager = new LipSyncManager(expressionManager, audioManager);
  manager.setCueTimeline([]);
  assert.doesNotThrow(() => manager.update());
});
