import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LipSyncManager } from '../src/managers/LipSyncManager.js';

function makeRig() {
  const values = new Map();
  const audio = { isPlaying: true, time: 0, getCurrentTime: () => audio.time, getAnalyserData: () => null };
  const expressions = {
    vrm: { expressionManager: {} },
    hasExpression: (name) => ['aa', 'ee', 'ih', 'oh', 'ou'].includes(name),
    setExpressionValue: (name, value) => values.set(name, value),
  };
  return { values, audio, lip: new LipSyncManager(expressions, audio) };
}

/** Runs update() with a fake 60 fps clock, so the smoothing does not depend on the test machine. */
function runFrames(t, lip, frames) {
  let now = 0;
  t.mock.method(performance, 'now', () => (now += 1000 / 60));
  for (let i = 0; i < frames; i++) lip.update();
}

test('the mouth closes again after the last cue', (t) => {
  const { values, audio, lip } = makeRig();
  lip.setCueTimeline([{ start: 0, end: 0.2, visemes: { aa: 1 } }]);
  audio.time = 0.1;
  runFrames(t, lip, 10);
  assert.ok(values.get('aa') > 0.5);
  audio.time = 0.3;
  runFrames(t, lip, 60);
  assert.ok(values.get('aa') < 0.01);
});

test('a new empty timeline removes the cues of the previous reply', () => {
  const { values, lip } = makeRig();
  lip.setCueTimeline([{ start: 0, end: 1, visemes: { aa: 1 } }]);
  lip.setCueTimeline([]);
  lip.update(); // no analyser data and no cues: nothing to do
  assert.equal(values.size, 0);
});
