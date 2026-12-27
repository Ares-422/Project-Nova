import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AvatarVFXRuntime } from '../src/vfx/avatar/AvatarVFXRuntime.js';

function createRuntime({ activateEffect }) {
  const snapshot = { activeEffects: [], attachmentEffects: [] };
  const controller = {
    findUnavailableFacePart: () => null,
    applyAttachmentVFX: async ({ effectId }) => {
      if (activateEffect) snapshot.attachmentEffects.push({ appliedEffectId: effectId });
    },
    getSnapshot: () => snapshot,
  };
  const runtime = new AvatarVFXRuntime({});
  runtime.controller = controller;
  runtime.target = { vfxController: controller };
  runtime.provider = {
    resolveAvatarVFX: () => ({ id: 'test-effect', kind: 'body' }),
  };
  return runtime;
}

test('play returns true only after the effect becomes active', async () => {
  assert.equal(await createRuntime({ activateEffect: true }).play('test-effect'), true);
  assert.equal(await createRuntime({ activateEffect: false }).play('test-effect'), false);
});
