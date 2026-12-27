import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LipSyncManager } from '../src/managers/LipSyncManager.js';
import { ExpressionManager } from '../src/managers/ExpressionManager.js';

const VISEMES = ['aa', 'ee', 'ih', 'oh', 'ou'];

/** Minimal VRM stand-in that stores expression values. */
function makeRig() {
  const values = new Map();
  const vrm = {
    expressionManager: { getExpression: () => ({}) },
    isLoaded: true,
    setExpression: (name, v) => {
      values.set(name, v);
      return true;
    },
    getExpressionValue: (name) => values.get(name) ?? 0,
    getAvailableExpressions: () => [...values.keys()],
    resetExpressions: () => values.clear(),
  };
  const em = new ExpressionManager(vrm);
  em.init();
  return { values, em, vrm };
}

function loudAudio(freqPeakIndex = 2) {
  const timeData = new Uint8Array(64).map((_, i) => (i % 2 ? 128 + 90 : 128 - 90));
  const freqData = new Uint8Array(8);
  freqData[freqPeakIndex] = 255;
  return { isPlaying: true, getAnalyserData: () => ({ timeData, freqData }) };
}

function runFrames(manager, frames, stepMs = 16) {
  const realNow = performance.now.bind(performance);
  let t = realNow();
  performance.now = () => t;
  try {
    for (let i = 0; i < frames; i++) {
      manager.update();
      t += stepMs;
    }
  } finally {
    performance.now = realNow;
  }
}

test('visemes never add up to more than maxTotal, even for loud speech', () => {
  const { values, em } = makeRig();
  const audio = loudAudio(7); // bright spectrum -> "ee" region
  const lip = new LipSyncManager(em, audio);
  runFrames(lip, 120);
  const sum = VISEMES.reduce((s, k) => s + (values.get(k) ?? 0), 0);
  assert.ok(sum <= lip.config.maxTotal + 1e-6, `sum ${sum} exceeds maxTotal`);
  assert.ok((values.get('aa') ?? 0) <= lip.config.visemeCaps.aa + 1e-6);
  assert.ok((values.get('ee') ?? 0) <= lip.config.visemeCaps.ee + 1e-6);
});

test('mouth opens quickly and closes more slowly (attack < release)', () => {
  const { values, em } = makeRig();
  const audio = loudAudio(2);
  const lip = new LipSyncManager(em, audio);
  runFrames(lip, 6); // ~100 ms of speech
  const opened = values.get('aa') ?? 0;
  assert.ok(opened > 0.2, `expected an open mouth after 100 ms, got ${opened}`);

  // Silence: the level falls but has not vanished after one frame
  audio.getAnalyserData = () => ({ timeData: new Uint8Array(64).fill(128), freqData: new Uint8Array(8) });
  runFrames(lip, 1);
  const afterOne = values.get('aa');
  assert.ok(afterOne > 0 && afterOne < opened, 'release must be gradual');
});

test('emotions are ducked while speaking and fully restored afterwards', () => {
  const { values, em } = makeRig();
  values.set('happy', 0.8);
  const audio = loudAudio(2);
  const lip = new LipSyncManager(em, audio);

  runFrames(lip, 60);
  assert.ok(values.get('happy') < 0.8 - 0.1, `happy should be ducked, got ${values.get('happy')}`);

  audio.isPlaying = false;
  runFrames(lip, 2);
  assert.ok(
    Math.abs(values.get('happy') - 0.8) < 1e-6,
    `happy should be restored, got ${values.get('happy')}`,
  );
});

test('an emotion set during speech becomes the new wanted value (no compounding)', () => {
  const { values, em } = makeRig();
  values.set('happy', 0.8);
  const audio = loudAudio(2);
  const lip = new LipSyncManager(em, audio);
  runFrames(lip, 30);
  em.vrm.setExpression('happy', 0.3); // e.g. a new [EXPRESSION:...] tag
  runFrames(lip, 30);
  audio.isPlaying = false;
  runFrames(lip, 2);
  assert.ok(Math.abs(values.get('happy') - 0.3) < 1e-6, `expected 0.3, got ${values.get('happy')}`);
});
