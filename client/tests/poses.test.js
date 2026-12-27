import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { slugifyPoseName, normalizePose, isValidPoseId, clampPoseBoneAxis } from '../src/utils/poses.js';
import { PoseClient, PoseError } from '../src/managers/PoseClient.js';
import { MotionBlockController } from '../src/core/MotionBlockController.js';

let realFetch;
beforeEach(() => {
  realFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
const jsonResponse = (status, body = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('slugifyPoseName: umlauts, special characters, length', () => {
  assert.equal(slugifyPoseName('Hands on hips'), 'hands_on_hips');
  assert.equal(slugifyPoseName('Hände in die Hüften'), 'haende_in_die_hueften');
  assert.equal(slugifyPoseName('  Tired / Slouched!! '), 'tired_slouched');
  assert.equal(slugifyPoseName('Café Straße'), 'cafe_strasse');
  assert.equal(slugifyPoseName('!!!'), '');
  assert.ok(slugifyPoseName('a'.repeat(200)).length <= 64);
  assert.ok(isValidPoseId(slugifyPoseName('Wave (right)')));
  assert.ok(!isValidPoseId('../evil'));
  assert.ok(!isValidPoseId(''));
});

test('normalizePose: unknown bones/axes dropped, values clamped, absolute wins', () => {
  const pose = normalizePose({
    name: '  Test ',
    offsets: {
      head: { x: 12.345, q: 1 },
      tail: { x: 5 },
      chest: { y: 0 },
      leftUpperArm: { z: 5 },
      leftHand: { z: 12.34 },
      rightIndexProximal: { x: 7.89 },
      leftShoulder: { z: 21.25 },
      rightFoot: { x: -14.75 },
    },
    absolute: { leftUpperArm: { x: 999, y: 'abc' } },
    positions: { hips: { x: 0.01234, y: 10.5, z: -0.5 }, head: { x: 2 } },
  });
  assert.equal(pose.name, 'Test');
  assert.deepEqual(pose.offsets, {
    head: { x: 12.345 },
    leftHand: { z: 12.34 },
    rightIndexProximal: { x: 7.89 },
    leftShoulder: { z: 21.25 },
    rightFoot: { x: -14.75 },
  });
  assert.deepEqual(pose.absolute, { leftUpperArm: { x: 180, y: 0, z: 0 } });
  assert.deepEqual(pose.positions, { hips: { x: 0.01234, y: 10, z: -0.5 } });
  assert.deepEqual(normalizePose(null).offsets, {});
});

test('pose rotation limits preserve the full Euler range for limbs and fingers', () => {
  assert.equal(clampPoseBoneAxis('leftUpperArm', 'x', 300), 180);
  assert.equal(clampPoseBoneAxis('rightLowerArm', 'y', -300), -180);
  assert.equal(clampPoseBoneAxis('rightHand', 'z', 300), 180);
  assert.equal(clampPoseBoneAxis('leftIndexProximal', 'x', -300), -180);
  assert.equal(clampPoseBoneAxis('leftRingIntermediate', 'z', 100), 100);

  const pose = normalizePose({
    absolute: {
      leftUpperArm: { x: 300, y: -300, z: 300 },
      leftLowerArm: { x: 300, y: 300, z: 300 },
    },
  });
  assert.deepEqual(pose.absolute.leftUpperArm, { x: 180, y: -180, z: 180 });
  assert.deepEqual(pose.absolute.leftLowerArm, { x: 180, y: 180, z: 180 });
});

test('PoseClient.list: GET /poses/list, filters invalid ids, name fallback', async () => {
  let call;
  globalThis.fetch = async (url, init) => {
    call = { url, init };
    return jsonResponse(200, {
      poses: [
        { id: 'a', pose: { name: '', offsets: { head: { x: 3 } } } },
        { id: '../x', pose: { name: 'evil' } },
      ],
      errors: [{ file: 'broken.json', error: 'x' }],
    });
  };
  const data = await new PoseClient('http://localhost:8002/').list();
  assert.equal(call.url, 'http://localhost:8002/poses/list');
  assert.equal(data.poses.length, 1);
  assert.equal(data.poses[0].pose.name, 'a');
  assert.deepEqual(data.poses[0].pose.offsets, { head: { x: 3 } });
  assert.equal(data.errors.length, 1);
});

test('PoseClient.save/remove: PUT/DELETE, normalized body, error kinds', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, { ok: true });
  };
  const c = new PoseClient('http://x');
  await c.save('mine', { name: 'Mine', offsets: { head: { x: 4.04 } } });
  assert.equal(calls[0].url, 'http://x/api/poses/mine');
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body).offsets, { head: { x: 4.04 } });
  await c.remove('mine');
  assert.equal(calls[1].init.method, 'DELETE');

  assert.throws(() => c.save('../evil', { name: 'x' }), PoseError);
  assert.throws(() => c.save('ok', { name: '  ' }), PoseError);

  globalThis.fetch = async () => jsonResponse(401);
  await assert.rejects(c.save('mine', { name: 'x' }), (e) => e.kind === 'auth');
  globalThis.fetch = async () => jsonResponse(422, { detail: 'broken' });
  await assert.rejects(c.save('mine', { name: 'x' }), (e) => e.kind === 'invalid' && e.message === 'broken');
  globalThis.fetch = async () =>
    jsonResponse(422, {
      detail: [
        {
          loc: ['body', 'absolute', 'leftLowerArm', 'z'],
          msg: 'Input should be less than or equal to 100',
        },
      ],
    });
  await assert.rejects(
    c.save('mine', { name: 'x' }),
    (e) =>
      e.kind === 'invalid' &&
      e.message === 'absolute.leftLowerArm.z: Input should be less than or equal to 100',
  );
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(c.list(), (e) => e.kind === 'network');
});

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
      'leftUpperArm',
      'leftLowerArm',
      'rightUpperArm',
      'rightLowerArm',
      'leftUpperLeg',
      'leftLowerLeg',
      'rightUpperLeg',
      'rightLowerLeg',
    ].map((n) => [n, new THREE.Object3D()]),
  );
  const vrm = { getBoneNode: (n) => bones.get(n) ?? null, hasCustomMorph: () => false };
  const expressions = { getAvailableExpressions: () => [], setExpressionValue() {} };
  return { bones, controller: new MotionBlockController(vrm, expressions, {}) };
}

test('getPoseSnapshot is the inverse of applyPose and ignores the eyes', () => {
  const { controller } = setup();
  const def = {
    offsets: { head: { x: 8, z: -2.5 }, chest: { x: -2 } },
    absolute: { rightUpperArm: { x: 82.6, y: 33.7, z: 1.9 }, rightLowerArm: { x: 0, y: 101.4, z: 0 } },
  };
  controller.applyPose(def);
  controller.setBoneRotation('leftEye', 'y', 20);
  const snap = controller.getPoseSnapshot();
  assert.deepEqual(snap.offsets, def.offsets);
  assert.deepEqual(snap.absolute, def.absolute);

  controller.applyPose({});
  assert.equal(controller.absEuler.size, 0, 'resetPose clears stale absolute targets');
  assert.deepEqual(controller.getPoseSnapshot().offsets, {});
  assert.equal(controller.getBoneRotation('leftEye', 'y'), 20, 'applyPose does not touch the eyes');
});

test('setBoneAbsolute keeps the current rotation without a jump and can switch back', () => {
  const { bones, controller } = setup();
  const arm = bones.get('leftUpperArm');
  arm.rotation.set(0, 0, THREE.MathUtils.degToRad(-65));
  const before = arm.quaternion.clone();

  controller.setBoneAbsolute('leftUpperArm', true);
  assert.ok(controller.isBoneAbsolute('leftUpperArm'));
  assert.ok(Math.abs(controller.getBoneRotation('leftUpperArm', 'z') + 65) < 0.1);
  for (let i = 0; i < 120; i += 1) controller.update(1 / 60);
  assert.ok(arm.quaternion.angleTo(before) < 0.01);

  controller.setBoneRotation('leftUpperArm', 'z', -40);
  for (let i = 0; i < 120; i += 1) controller.update(1 / 60);
  assert.ok(Math.abs(THREE.MathUtils.radToDeg(arm.rotation.z) + 40) < 0.2);

  controller.setBoneAbsolute('leftUpperArm', false);
  assert.ok(!controller.isBoneAbsolute('leftUpperArm'));
  assert.deepEqual(controller.getPoseSnapshot().absolute, {});
  assert.throws(() => controller.setBoneAbsolute('nope', true), RangeError);
});

test('AnimationLibrary: server list preferred, folder listing as fallback, errors when neither works', async () => {
  const { AnimationLibrary, parseDirectoryListing, animationTypeOf } =
    await import('../src/managers/AnimationLibrary.js');
  assert.equal(animationTypeOf('a.FBX'), 'mixamo');
  assert.equal(animationTypeOf('a.vrma'), 'vrma');
  assert.equal(animationTypeOf('idle.json'), null);
  assert.deepEqual(
    parseDirectoryListing(
      '<a href="/src/animations/gesture_a.vrma">x</a><a href="idle_default.json">j</a><a href="run%20fast.fbx">r</a><a href="../">up</a>',
    ),
    ['gesture_a.vrma', 'run fast.fbx'],
  );

  const lib = new AnimationLibrary({ serverUrl: 'http://s:1/', folderUrl: './src/animations' });
  globalThis.fetch = async (url) =>
    url.endsWith('/animations/files')
      ? jsonResponse(200, { files: [{ file: 'b.vrma' }, { file: 'A.fbx' }, { file: 'x.json' }] })
      : (() => {
          throw new Error('not expected');
        })();
  assert.deepEqual(
    (await lib.list()).map((f) => [f.file, f.type, f.url]),
    [
      ['A.fbx', 'mixamo', './src/animations/A.fbx'],
      ['b.vrma', 'vrma', './src/animations/b.vrma'],
    ],
  );

  globalThis.fetch = async (url) => {
    if (url.includes('s:1')) throw new TypeError('down');
    return { ok: true, status: 200, text: async () => '<a href="c.vrma">c</a>' };
  };
  assert.deepEqual(
    (await lib.list()).map((f) => f.file),
    ['c.vrma'],
  );

  globalThis.fetch = async () => {
    throw new TypeError('down');
  };
  await assert.rejects(lib.list(), /unreachable/);
});
