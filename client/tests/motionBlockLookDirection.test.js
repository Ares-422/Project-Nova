import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MotionBlockController } from '../src/core/MotionBlockController.js';

function setup() {
  const bones = new Map(['leftEye', 'rightEye', 'neck', 'head'].map((n) => [n, new THREE.Object3D()]));
  const vrm = { getBoneNode: (n) => bones.get(n) ?? null, hasCustomMorph: () => false };
  const expressions = { getAvailableExpressions: () => [], setExpressionValue() {} };
  const idle = { eyeLookAtTarget: new THREE.Object3D() };
  idle.eyeLookAtTarget.position.set(0, 0, 5);
  return { bones, controller: new MotionBlockController(vrm, expressions, idle), idle };
}

const run = (c, s) => {
  for (let i = 0; i < s * 60; i++) c.update(1 / 60);
};

test('setLookDirection turns the eyes toward the requested direction and releases cleanly', () => {
  const { bones, controller, idle } = setup();
  run(controller, 0.5);
  assert.equal(bones.get('leftEye').rotation.y, 0);

  controller.setLookDirection(1, 0, 1);
  run(controller, 1);
  assert.ok(idle.eyeLookAtTarget.position.x > 6, 'look target moved right');
  const right = bones.get('leftEye').rotation.y;
  assert.ok(Math.abs(right) > 0.2, `eye rotated (${right})`);

  controller.setLookDirection(-1, 0, 1);
  run(controller, 1);
  assert.ok(bones.get('leftEye').rotation.y * right < 0, 'opposite direction flips the eye rotation');

  controller.setLookDirection(0, 1, 1);
  run(controller, 1);
  assert.ok(bones.get('rightEye').rotation.x !== 0, 'looking up rotates around X');

  controller.setLookDirection(0, 0, 0);
  run(controller, 1.5);
  assert.ok(Math.abs(bones.get('leftEye').rotation.y) < 1e-3, 'released');
  assert.ok(Math.abs(bones.get('leftEye').rotation.x) < 1e-3, 'released');
});

test('setLookDirection validates and clamps input', () => {
  const { controller } = setup();
  assert.throws(() => controller.setLookDirection(NaN, 0), TypeError);
  controller.setLookDirection(9, -9, 5);
  assert.deepEqual({ ...controller.lookOverride }, { x: 1, y: -1, weight: 1 });
  controller.resetLookDirection();
  assert.equal(controller.lookOverride.weight, 0);
});
