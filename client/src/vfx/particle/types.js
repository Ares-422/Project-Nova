// src/vfx/particle/types.js
//
// Runtime constants from animama (avatar/particle-vfx/types.ts). The TypeScript
// types are dropped in the vanilla-JS port; only the anchor and preload-tier
// lists are needed.

export const PARTICLE_VFX_ANCHORS = [
  'root',
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftHand',
  'rightHand',
  'leftFoot',
  'rightFoot',
];

export const PARTICLE_VFX_PRELOAD_TIERS = ['tierA', 'tierB', 'none'];
