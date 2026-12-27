import test from 'node:test';
import assert from 'node:assert/strict';
import { IdleAnimationManager } from '../src/managers/IdleAnimationManager.js';

test('thinking uses procedural movement instead of a repeating pose clip', () => {
  const poseChanges = [];
  const movementController = {
    setAdditiveWeight: (...args) => poseChanges.push(args),
  };
  const manager = new IdleAnimationManager({}, {}, null, movementController);

  manager.setState('thinking');
  assert.equal(manager.activeState, 'thinking');
  assert.deepEqual(poseChanges, []);

  manager.setState('listening');
  assert.deepEqual(poseChanges, [['pose_listening', 1, 0.4]]);

  manager.setState('thinking');
  assert.deepEqual(poseChanges, [
    ['pose_listening', 1, 0.4],
    ['pose_listening', 0, 0.4],
  ]);
});

test('pose mode pauses the base idle and suppresses its head and body writes', () => {
  const paused = [];
  const movementController = { setIdleAnimationsPaused: (value) => paused.push(value) };
  const manager = new IdleAnimationManager({}, {}, null, movementController);
  manager.vrm = {
    getBoneNode: () => {
      throw new Error('pose mode must not write skeleton bones');
    },
  };

  manager.setPoseActive(true);
  assert.equal(manager.poseActive, true);
  assert.deepEqual(paused, [true]);
  assert.doesNotThrow(() => manager._applyToVRM());

  manager.setPoseActive(false);
  assert.deepEqual(paused, [true, false]);
});
