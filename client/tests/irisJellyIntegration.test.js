import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MotionBlockController } from '../src/core/MotionBlockController.js';

test('eyelid control through MotionBlockController makes iris meshes jelly-squash and settle', () => {
  const bones = new Map(['leftEye', 'rightEye', 'neck', 'head'].map((n) => [n, new THREE.Object3D()]));
  const values = new Map();
  const scene = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [-0.6, -0.1, 0, -0.4, -0.1, 0, -0.5, 0.1, 0, 0.4, -0.1, 0, 0.6, -0.1, 0, 0.5, 0.1, 0],
      3,
    ),
  );
  geometry.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      4,
    ),
  );
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
      4,
    ),
  );
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  const irisMesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ name: 'EyeIris' }));
  irisMesh.bind(new THREE.Skeleton([bones.get('leftEye'), bones.get('rightEye')]));
  scene.add(irisMesh);
  const vrm = {
    getBoneNode: (n) => bones.get(n) ?? null,
    getRawBoneNode: (n) => bones.get(n) ?? null,
    vrm: { scene, expressionManager: { getValue: (n) => values.get(n) ?? 0 } },
    hasCustomMorph: () => false,
  };
  const expressions = {
    getAvailableExpressions: () => ['blink'],
    setExpressionValue: (n, v) => {
      values.set(n, v);
      return true;
    },
  };
  const idle = { eyeLookAtTarget: new THREE.Object3D() };
  const mb = new MotionBlockController(vrm, expressions, idle);
  mb._hasExpression = (n) => n === 'blink';

  const run = (s) => {
    for (let i = 0; i < s * 60; i++) mb.update(1 / 60);
  };
  const leftHeight = () => {
    const position = irisMesh.geometry.getAttribute('position');
    return (
      Math.max(position.getY(0), position.getY(1), position.getY(2)) -
      Math.min(position.getY(0), position.getY(1), position.getY(2))
    );
  };
  const baseHeight = leftHeight();
  run(0.3);
  assert.equal(leftHeight(), baseHeight);

  mb.setEyelidOpenness('both', 0); // close
  run(0.2);
  assert.ok(leftHeight() < baseHeight * 0.9, 'squashed while closed');

  mb.setEyelidOpenness('both', 1); // open
  let over = 0;
  for (let i = 0; i < 40; i++) {
    mb.update(1 / 60);
    over = Math.max(over, leftHeight());
  }
  assert.ok(over > baseHeight * 1.02, 'wobbles past 1 when opening');
  run(4);
  assert.ok(Math.abs(leftHeight() - baseHeight) < 1e-3, 'settles back');

  mb.irisJelly.configure({ enabled: false });
  assert.equal(irisMesh.geometry, geometry, 'switching it off restores the original geometry');
});
