import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../config/default.config.js';
import { SpringBonePhysics } from '../src/core/SpringBonePhysics.js';

function makeJoint(name, hitRadius = 0.03) {
  return {
    bone: { name },
    settings: { stiffness: 0.75, dragForce: 0.05, gravityPower: 0, hitRadius },
    colliderGroups: [],
  };
}

test('bust spring bones get damped movement tuning and an upper-chest collider', () => {
  const chestCollider = { name: 'J_Bip_C_UpperChest' };
  const left = makeJoint('J_Sec_L_Bust1');
  const right = makeJoint('J_Sec_R_Bust1');
  const manager = {
    joints: [left, right],
    colliderGroups: [chestCollider],
  };
  const physics = new SpringBonePhysics({ springBoneManager: manager });

  physics.apply(CONFIG.springBonePhysics);

  for (const joint of [left, right]) {
    assert.ok(joint.settings.stiffness > 0.3 && joint.settings.stiffness < 0.75);
    assert.ok(joint.settings.dragForce > 0.02 && joint.settings.dragForce < 0.05);
    assert.equal(joint.settings.gravityPower, CONFIG.springBonePhysics.categories.bust.gravityPower);
    assert.ok(joint.settings.gravityPower < 0.1, 'limit gravity-induced downward sag');
    assert.deepEqual(joint.colliderGroups, [chestCollider]);
  }

  const firstApply = { ...left.settings };
  physics.apply(CONFIG.springBonePhysics);
  assert.deepEqual(left.settings, firstApply, 'reapplying config must not compound the tuning');
});

test('hair spring bones use a larger collision radius and body/arm colliders', () => {
  const hair = makeJoint('J_Sec_Hair1_01', 0.01);
  const colliders = CONFIG.springBonePhysics.categories.hair.colliderGroups.map((name) => ({ name }));
  const physics = new SpringBonePhysics({
    springBoneManager: { joints: [hair], colliderGroups: colliders },
  });

  physics.apply(CONFIG.springBonePhysics);

  assert.ok(hair.settings.hitRadius >= 0.018, 'increase the spring radius to reduce body clipping');
  assert.deepEqual(
    hair.colliderGroups.map(({ name }) => name).sort(),
    colliders.map(({ name }) => name).sort(),
  );
});
