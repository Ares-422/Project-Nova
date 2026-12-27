// src/vfx/particle/boneClasses.js
//
// 1:1 port from animama (avatar/vfx/boneClasses.ts). Classifies a bone relative
// to the humanoid head: eye, a bone lying under the head, a spring bone under
// the head (hair/ears/accessories), neck, or elsewhere (body).

/**
 * A cached classification result for `vrm`'s raw bones. The head-box measurement
 * (avatarProportions) finds the head vertices through the same classification.
 */
export function createBoneClassifier(vrm) {
  const humanoid = vrm.humanoid;
  const head = humanoid?.getRawBoneNode('head') ?? null;
  const neck = humanoid?.getRawBoneNode('neck') ?? null;
  const leftEye = humanoid?.getRawBoneNode('leftEye') ?? null;
  const rightEye = humanoid?.getRawBoneNode('rightEye') ?? null;
  const springs = new Set();
  vrm.springBoneManager?.joints.forEach((joint) => springs.add(joint.bone));
  const cache = new Map();

  return (bone) => {
    if (!bone || !head) return 'other';
    const cached = cache.get(bone);
    if (cached) return cached;

    let side = null;
    let underHead = false;
    let underNeck = false;
    for (let node = bone; node; node = node.parent) {
      if (node === leftEye) side ??= 'eye_left';
      if (node === rightEye) side ??= 'eye_right';
      if (node === head) {
        underHead = true;
        break;
      }
      if (node === neck) underNeck = true;
    }

    const result = underHead
      ? (side ?? (springs.has(bone) ? 'spring_head' : 'head'))
      : underNeck
        ? 'neck'
        : 'other';
    cache.set(bone, result);
    return result;
  };
}
