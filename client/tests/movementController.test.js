import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MovementController } from '../src/core/MovementController.js';

test('external animation can be paused and resumed without losing its playing state', () => {
  const controller = new MovementController(null, null);
  controller.mixer = { timeScale: 1 };
  controller.isPlayingExternal = true;

  assert.equal(controller.pause(), true);
  assert.equal(controller.isPaused, true);
  assert.equal(controller.mixer.timeScale, 0);
  assert.equal(controller.pause(), false, 'pausing twice is a no-op');
  assert.equal(controller.isPlayingExternal, true);

  assert.equal(controller.resume(), true);
  assert.equal(controller.isPaused, false);
  assert.equal(controller.mixer.timeScale, 1);
  assert.equal(controller.isPlayingExternal, true);
});

test('pause is unavailable when no external animation is playing', () => {
  const controller = new MovementController(null, null);
  controller.mixer = { timeScale: 1 };

  assert.equal(controller.pause(), false);
  assert.equal(controller.mixer.timeScale, 1);
  assert.equal(controller.isPaused, false);
});

test('pose mode pauses idle animation actions and resumes them on release', () => {
  const controller = new MovementController(null, null);
  controller.setIdleAnimationsPaused(true);
  assert.equal(controller.idleAnimationsPaused, true, 'pause state is remembered before actions exist');

  controller.baseAction = { paused: false };
  const additive = { paused: false };
  controller.additiveActions.set('pose_listening', additive);
  controller.setIdleAnimationsPaused(true);
  assert.equal(controller.baseAction.paused, true);
  assert.equal(additive.paused, true);

  controller.setIdleAnimationsPaused(false);
  assert.equal(controller.baseAction.paused, false);
  assert.equal(additive.paused, false);
});
