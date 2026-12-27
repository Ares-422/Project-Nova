// src/vfx/particle/humanoidAnchors.js
//
// 1:1 port from animama (avatar/humanoidAnchors.ts). Resolves an anchor to the
// normalized humanoid bone that follows it (with a fallback chain), or to the
// avatar scene for "root". Instead of an `Avatar` object the client takes the
// `vrm` (avatar.vrm -> vrm, avatar.scene -> vrm.scene).
//
// Normalized bones carry the animated pose; objects parented under them follow
// it without further updates.

export const HUMANOID_ANCHORS = [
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

/**
 * Normalized bones tried in order per anchor. Optional VRM bones (e.g.
 * `upperChest`) may be missing, so each anchor falls back to the next bone that
 * every humanoid has.
 */
export const HUMANOID_ANCHOR_BONE_CANDIDATES = {
  root: [],
  hips: ['hips'],
  spine: ['spine', 'chest', 'hips'],
  chest: ['chest', 'upperChest', 'spine', 'hips'],
  neck: ['neck', 'head', 'chest', 'upperChest', 'spine'],
  head: ['head', 'neck', 'chest', 'upperChest', 'spine'],
  leftHand: ['leftHand', 'leftLowerArm', 'leftUpperArm', 'chest'],
  rightHand: ['rightHand', 'rightLowerArm', 'rightUpperArm', 'chest'],
  leftFoot: ['leftFoot', 'leftLowerLeg', 'leftUpperLeg', 'hips'],
  rightFoot: ['rightFoot', 'rightLowerLeg', 'rightUpperLeg', 'hips'],
};

/**
 * Resolves an anchor to the normalized humanoid bone that follows it, or to the
 * avatar scene for `root` or when no candidate exists. `fellBack` is true when a
 * fallback bone (or the root) steps in.
 */
export function resolveHumanoidAnchorObject(vrm, anchor) {
  const scene = vrm?.scene;
  if (!scene) return null;
  const candidates = HUMANOID_ANCHOR_BONE_CANDIDATES[anchor];
  for (const boneName of candidates) {
    const object = vrm?.humanoid?.getNormalizedBoneNode(boneName);
    if (!object) continue;
    return {
      requestedAnchor: anchor,
      resolvedAnchor: anchor,
      boneName,
      object,
      fellBack: boneName !== candidates[0],
    };
  }
  return {
    requestedAnchor: anchor,
    resolvedAnchor: 'root',
    boneName: null,
    object: scene,
    fellBack: anchor !== 'root',
  };
}
