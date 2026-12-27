// src/utils/springBoneCategories.js
//
// Shared bone-name categorization for everything that builds on the VRM's own
// spring bone system (core/SpringBonePhysics.js, core/WindManager.js).
// Extracted so both use exactly the same categorization instead of
// maintaining two potentially diverging copies.
//
// Tested against the real bone names from Nova_3.vrm: all 206 joints of the
// 42 spring bone chains are assigned correctly (167 hair, 20 coatSkirt,
// 7 tail, 6 bust, 6 catEar, 0 unclassified).

const CATEGORY_PATTERNS = [
  ['bust', /Bust/i],
  ['catEar', /CatEar/i],
  ['tail', /Tail/i],
  ['coatSkirt', /CoatSkirt|Skirt/i],
  ['hair', /Hair/i],
];

export function categorizeSpringBone(boneName) {
  for (const [key, pattern] of CATEGORY_PATTERNS) {
    if (pattern.test(boneName)) return key;
  }
  return 'other';
}

export function sideOfSpringBone(boneName) {
  if (/(^|_)L(_|\d|$)/.test(boneName)) return 'left';
  if (/(^|_)R(_|\d|$)/.test(boneName)) return 'right';
  return null;
}
