import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MotionBlockController } from '../src/core/MotionBlockController.js';

function setup() {
  const bones = new Map(
    [
      'leftEye',
      'rightEye',
      'neck',
      'head',
      'hips',
      'spine',
      'chest',
      'upperChest',
      'leftShoulder',
      'rightShoulder',
      'leftFoot',
      'leftToes',
      'rightFoot',
      'rightToes',
      'leftUpperArm',
      'leftLowerArm',
      'rightUpperArm',
      'rightLowerArm',
      'leftHand',
      'leftIndexProximal',
      'leftMiddleIntermediate',
      'leftRingDistal',
      'rightHand',
      'rightThumbMetacarpal',
      'rightLittleDistal',
      'leftUpperLeg',
      'leftLowerLeg',
      'rightUpperLeg',
      'rightLowerLeg',
    ].map((name) => [name, new THREE.Object3D()]),
  );
  const availableExpressions = new Set(['blink', 'blinkLeft', 'blinkRight']);
  const expressionValues = new Map();
  const vrm = {
    getBoneNode: (name) => bones.get(name) ?? null,
    hasCustomMorph: () => false,
  };
  const expressions = {
    getAvailableExpressions: () => [...availableExpressions],
    setExpressionValue: (name, value) => expressionValues.set(name, value),
  };
  const poseModes = [];
  const idle = { setPoseActive: (active) => poseModes.push(active) };
  const controller = new MotionBlockController(vrm, expressions, idle);

  return { bones, controller, expressionValues, poseModes };
}

test('bone rotation controls add degree offsets and smoothly return to the animation baseline', () => {
  const { bones, controller } = setup();
  const baseline = new Map();
  for (const [name, bone] of bones) {
    bone.rotation.set(0.1, -0.2, 0.3);
    baseline.set(name, bone.rotation.clone());
  }
  const restoreBaseline = () => {
    for (const [name, bone] of bones) bone.rotation.copy(baseline.get(name));
  };

  controller.setBoneRotation('neck', 'x', 20);
  controller.setBoneRotation('leftEye', 'y', -12);
  controller.setBoneRotation('rightEye', 'z', 8);
  controller.setBoneRotation('head', 'z', -15);
  controller.setBoneRotation('hips', 'y', 25);
  controller.setBoneRotation('spine', 'z', -10);
  controller.setBoneRotation('chest', 'x', 15);
  controller.setBoneRotation('upperChest', 'y', -20);
  controller.setBoneRotation('leftUpperArm', 'x', 30);
  controller.setBoneRotation('leftLowerArm', 'z', -45);
  controller.setBoneRotation('rightUpperArm', 'y', 60);
  controller.setBoneRotation('rightLowerArm', 'x', -90);
  controller.setBoneRotation('leftHand', 'z', 35);
  controller.setBoneRotation('leftIndexProximal', 'x', -25);
  controller.setBoneRotation('leftMiddleIntermediate', 'y', 15);
  controller.setBoneRotation('leftRingDistal', 'z', -10);
  controller.setBoneRotation('rightHand', 'y', -40);
  controller.setBoneRotation('rightThumbMetacarpal', 'x', 20);
  controller.setBoneRotation('rightLittleDistal', 'z', 12);
  controller.setBoneRotation('leftUpperLeg', 'z', 35);
  controller.setBoneRotation('leftLowerLeg', 'x', -25);
  controller.setBoneRotation('rightUpperLeg', 'y', -70);
  controller.setBoneRotation('rightLowerLeg', 'z', 15);
  for (let i = 0; i < 240; i++) {
    restoreBaseline();
    controller.update(1 / 60);
  }
  const radians = (degrees) => (degrees * Math.PI) / 180;
  assert.ok(Math.abs(bones.get('neck').rotation.x - (0.1 + radians(20))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftEye').rotation.y - (-0.2 - radians(12))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightEye').rotation.z - (0.3 + radians(8))) < 1e-4);
  assert.ok(Math.abs(bones.get('head').rotation.z - (0.3 - radians(15))) < 1e-4);
  assert.ok(Math.abs(bones.get('hips').rotation.y - (-0.2 + radians(25))) < 1e-4);
  assert.ok(Math.abs(bones.get('spine').rotation.z - (0.3 - radians(10))) < 1e-4);
  assert.ok(Math.abs(bones.get('chest').rotation.x - (0.1 + radians(15))) < 1e-4);
  assert.ok(Math.abs(bones.get('upperChest').rotation.y - (-0.2 - radians(20))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftUpperArm').rotation.x - (0.1 + radians(30))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftLowerArm').rotation.z - (0.3 - radians(45))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightUpperArm').rotation.y - (-0.2 + radians(60))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightLowerArm').rotation.x - (0.1 - radians(90))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftHand').rotation.z - (0.3 + radians(35))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftIndexProximal').rotation.x - (0.1 - radians(25))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftMiddleIntermediate').rotation.y - (-0.2 + radians(15))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftRingDistal').rotation.z - (0.3 - radians(10))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightHand').rotation.y - (-0.2 - radians(40))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightThumbMetacarpal').rotation.x - (0.1 + radians(20))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightLittleDistal').rotation.z - (0.3 + radians(12))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftUpperLeg').rotation.z - (0.3 + radians(35))) < 1e-4);
  assert.ok(Math.abs(bones.get('leftLowerLeg').rotation.x - (0.1 - radians(25))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightUpperLeg').rotation.y - (-0.2 - radians(70))) < 1e-4);
  assert.ok(Math.abs(bones.get('rightLowerLeg').rotation.z - (0.3 + radians(15))) < 1e-4);

  controller.resetBoneRotations();
  for (let i = 0; i < 360; i++) {
    restoreBaseline();
    controller.update(1 / 60);
  }
  for (const [name, bone] of bones) {
    const original = baseline.get(name);
    assert.ok(Math.abs(bone.rotation.x - original.x) < 1e-10, `${name}.x should return to baseline`);
    assert.ok(Math.abs(bone.rotation.y - original.y) < 1e-10, `${name}.y should return to baseline`);
    assert.ok(Math.abs(bone.rotation.z - original.z) < 1e-10, `${name}.z should return to baseline`);
  }
});

test('eyelid openness controls support bilateral defaults and per-eye overrides', () => {
  const { controller, expressionValues } = setup();

  controller.setEyelidOpenness('both', 0.6);
  controller.update(1 / 60);
  assert.equal(expressionValues.get('blink'), 0);
  assert.equal(expressionValues.get('blinkLeft'), 0.4);
  assert.equal(expressionValues.get('blinkRight'), 0.4);

  controller.setEyelidOpenness('left', 0.2);
  controller.update(1 / 60);
  assert.equal(expressionValues.get('blinkLeft'), 0.8);
  assert.equal(expressionValues.get('blinkRight'), 0.4);

  controller.resetEyelidControls();
  assert.equal(controller.getEyelidOpenness('left'), 1);
  assert.equal(controller.getEyelidOpenness('right'), 1);
  assert.equal(expressionValues.get('blink'), 0);
  assert.equal(expressionValues.get('blinkLeft'), 0);
  assert.equal(expressionValues.get('blinkRight'), 0);
});

const THINKING = {
  offsets: { head: { x: 8, z: 7, y: -8 } },
  absolute: {
    leftUpperArm: { x: 51.4, y: -60.1, z: -13.1 },
    leftLowerArm: { x: 0, y: -113, z: 0 },
    rightUpperArm: { x: -20.6, y: 48.5, z: 56.4 },
    rightLowerArm: { x: 0, y: 144.1, z: 0 },
  },
};
const HIPS = { absolute: { leftUpperArm: { x: 82.6, y: -33.7, z: -1.9 } } };

test('applyPose replaces previous offsets and rejects nothing it can sanitize', () => {
  const { controller } = setup();
  controller.applyPose({ offsets: { rightUpperArm: { z: -125 } } });
  assert.equal(controller.getBoneRotation('rightUpperArm', 'z'), -125);
  controller.applyPose({ offsets: { spine: { x: 15 } } });
  assert.equal(controller.getBoneRotation('rightUpperArm', 'z'), 0);
  assert.equal(controller.getBoneRotation('spine', 'x'), 15);
  controller.applyPose({});
  assert.equal(controller.getBoneRotation('spine', 'x'), 0);
  assert.doesNotThrow(() => controller.applyPose({ offsets: { tail: { x: 1 } } }));
});

test('applying and resetting a pose toggles idle pose mode', () => {
  const { controller, poseModes } = setup();
  controller.applyPose({ absolute: { leftUpperArm: { x: 30 } } });
  assert.equal(controller.poseActive, true);
  assert.equal(poseModes.at(-1), true);

  controller.resetPose();
  assert.equal(controller.poseActive, false);
  assert.equal(poseModes.at(-1), false);

  controller.applyPose({ absolute: { leftUpperArm: { x: 30 } } });
  controller.resetBoneRotations();
  assert.equal(controller.poseActive, false, 'resetting all rotations releases pose mode');
});

test('offsets do not accumulate on bones that no animation rewrites', () => {
  const { bones, controller } = setup();
  controller.applyPose(THINKING);
  for (let i = 0; i < 600; i += 1) controller.update(1 / 60);

  const head = bones.get('head');
  const settled = head.rotation.clone();
  for (let i = 0; i < 600; i += 1) controller.update(1 / 60);

  assert.ok(Math.abs(head.rotation.x - settled.x) < 1e-6);
  assert.ok(Math.abs(head.rotation.y - settled.y) < 1e-6);
  assert.ok(Math.abs(head.rotation.z - settled.z) < 1e-6);
  assert.ok(Math.abs(THREE.MathUtils.radToDeg(head.rotation.x) - 8) < 0.5);

  controller.applyPose({});
  for (let i = 0; i < 600; i += 1) controller.update(1 / 60);
  assert.ok(Math.abs(head.rotation.x) < 1e-3);
});

test('absolute arm poses reach the target regardless of animation and fade back to it', () => {
  const { bones, controller } = setup();
  const arm = bones.get('leftUpperArm');
  const baseline = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, THREE.MathUtils.degToRad(-65)));

  controller.applyPose(HIPS);
  for (let i = 0; i < 600; i += 1) {
    arm.quaternion.copy(baseline); // animation writes every frame
    controller.update(1 / 60);
  }
  const target = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...[82.6, -33.7, -1.9].map(THREE.MathUtils.degToRad), 'XYZ'),
  );
  assert.ok(arm.quaternion.angleTo(target) < 0.01);

  controller.applyPose({});
  for (let i = 0; i < 600; i += 1) {
    arm.quaternion.copy(baseline);
    controller.update(1 / 60);
  }
  assert.ok(arm.quaternion.angleTo(baseline) < 0.01);

  // Also without an animation (bone not rewritten) it returns to the baseline
  arm.quaternion.copy(baseline);
  controller.applyPose(HIPS);
  for (let i = 0; i < 300; i += 1) controller.update(1 / 60);
  controller.applyPose({});
  for (let i = 0; i < 600; i += 1) controller.update(1 / 60);
  assert.ok(arm.quaternion.angleTo(baseline) < 0.01);
});

test('captureAnimatedPose snapshots the current animation rotations without eye bones', () => {
  const { bones, controller } = setup();
  bones
    .get('leftUpperArm')
    .rotation.set(
      THREE.MathUtils.degToRad(170),
      THREE.MathUtils.degToRad(-160),
      THREE.MathUtils.degToRad(155),
    );
  bones.get('leftLowerArm').rotation.z = THREE.MathUtils.degToRad(-145.123);
  bones.get('leftHand').rotation.y = THREE.MathUtils.degToRad(150);
  bones.get('leftIndexProximal').rotation.z = THREE.MathUtils.degToRad(100.123);
  bones.get('leftLowerLeg').rotation.y = THREE.MathUtils.degToRad(145.654);
  bones.get('leftShoulder').rotation.z = THREE.MathUtils.degToRad(-19.321);
  bones.get('rightShoulder').rotation.x = THREE.MathUtils.degToRad(13.579);
  bones.get('leftFoot').rotation.y = THREE.MathUtils.degToRad(22.164);
  bones.get('leftToes').rotation.x = THREE.MathUtils.degToRad(-18.427);
  bones.get('rightFoot').rotation.z = THREE.MathUtils.degToRad(11.246);
  bones.get('rightToes').rotation.y = THREE.MathUtils.degToRad(-9.813);
  bones.get('hips').position.set(0.11234, 0.98765, -0.07654);
  const sourceRotations = new Map(
    [
      'leftUpperArm',
      'leftLowerArm',
      'leftHand',
      'leftIndexProximal',
      'leftLowerLeg',
      'leftShoulder',
      'rightShoulder',
      'leftFoot',
      'leftToes',
      'rightFoot',
      'rightToes',
    ].map((name) => [name, bones.get(name).quaternion.clone()]),
  );
  const sourceHipsPosition = bones.get('hips').position.clone();
  controller.update(1 / 60);

  const snapshot = controller.captureAnimatedPose();
  assert.deepEqual(snapshot.offsets, {});
  assert.deepEqual(snapshot.positions.hips, {
    x: sourceHipsPosition.x,
    y: sourceHipsPosition.y,
    z: sourceHipsPosition.z,
  });
  for (const [boneName, sourceRotation] of sourceRotations) {
    const angles = snapshot.absolute[boneName];
    const capturedRotation = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...['x', 'y', 'z'].map((axis) => THREE.MathUtils.degToRad(angles[axis])), 'XYZ'),
    );
    assert.ok(
      sourceRotation.angleTo(capturedRotation) < 1e-6,
      `${boneName} capture should preserve orientation`,
    );
  }
  assert.equal(Object.hasOwn(snapshot.absolute, 'leftEye'), false);

  bones.get('hips').position.set(-0.2, 0.3, 0.4);
  controller.applyPose(snapshot, { immediate: true });
  controller.update(1 / 60);
  assert.ok(bones.get('hips').position.distanceTo(sourceHipsPosition) < 1e-9);
  assert.deepEqual(controller.getPoseSnapshot().positions.hips, snapshot.positions.hips);
  for (const [boneName, sourceRotation] of sourceRotations) {
    assert.ok(
      bones.get(boneName).quaternion.angleTo(sourceRotation) < 1e-6,
      `${boneName} should immediately match the captured frame`,
    );
  }
});
