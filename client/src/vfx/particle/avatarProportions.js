// src/vfx/particle/avatarProportions.js
//
// 1:1 port from animama (avatar/avatarProportions.ts). Measures the face, head
// and body size of an avatar once per loaded VRM, in order to place head art,
// hand-to-face contacts and camera framing on avatars whose heads are much
// larger than an adult's (chibi, mascot, robot).
//
// Effects are authored on the included avatars, whose faces lie below a fifth
// of the head-bone height above the feet. These proportions preserve current
// behavior exactly: placement follows the body size as before. Only a head that
// outgrows it shifts placement to the size of the face itself (headSized).
//
// Replaces the `Avatar` reference with the `vrm` itself and the logger with
// console.warn.

import * as THREE from 'three';

import { createBoneClassifier } from './boneClasses.js';
import {
  avatarScale,
  CanonicalSkeleton,
  CONTACT_REFERENCE_HEIGHT,
} from './skeleton.js';

/** The face size of the included avatars (m): the larger of height and width. */
export const REFERENCE_FACE_SIZE = 0.22;

/** The head-box size of the included avatars (m), the stand-in without a measured face. */
export const REFERENCE_HEAD_SIZE = 0.25;

/** Share of the head-bone height above the feet at which a head counts as fully big-headed. */
export const BIG_HEAD_SHARE = { start: 0.3, full: 0.4 };

/** Size band (avatarScale) in which body effects keep their authored meters. */
export const BODY_EFFECT_SCALE_BAND = { min: 0.91, max: 1.2 };

/** The scale that body effects assume on a model with `avatarScale` = `size`. */
export function bodyEffectScale(size) {
  if (size < BODY_EFFECT_SCALE_BAND.min) {
    return size / BODY_EFFECT_SCALE_BAND.min;
  }
  if (size > BODY_EFFECT_SCALE_BAND.max) {
    return size / BODY_EFFECT_SCALE_BAND.max;
  }
  return 1;
}

/** Points down the body between which effects are placed, from top to bottom. */
export const BODY_LANDMARKS = [
  'neck',
  'shoulders',
  'upperChest',
  'chest',
  'spine',
  'hips',
  'feet',
  'ground',
];

/** Bones along the spine that are also body landmarks. */
export const SPINE_BONES = ['neck', 'upperChest', 'chest', 'spine', 'hips'];

/**
 * The body measurements of the included avatars at `avatarScale` 1 (Annie and
 * Andrew averaged, each over their size), against which a big-headed avatar is
 * read (bodyHeightFromReference).
 */
export const REFERENCE_AVATAR_BODY = {
  heights: {
    neck: -0.08,
    shoulders: -0.118,
    upperChest: -0.204,
    chest: -0.309,
    spine: -0.422,
    hips: -0.48,
    feet: -1.25,
    ground: -1.35,
  },
  spineBones: {},
  torsoWidth: 0.178,
  armLength: 0.44,
  legLength: 0.73,
};

/**
 * The geometric mean of torso height (hips to neck) and torso width
 * (torsoWidth), each over the reference. Null without either measurement.
 */
export function torsoSizeScale(body) {
  const neck = body?.heights.neck;
  const hips = body?.heights.hips;
  const width = body?.torsoWidth;
  if (neck === undefined || hips === undefined || !width) return null;
  const reference = REFERENCE_AVATAR_BODY.heights;
  const height = (neck - hips) / (reference.neck - reference.hips);
  return height > 0
    ? Math.sqrt(height * (width / REFERENCE_AVATAR_BODY.torsoWidth))
    : null;
}

/** The top edge of the head above the head-bone height, on the included avatars. */
export const REFERENCE_TOP_OVER_HEAD_BONE = 1.15;

/** Share of skin weight on head and eye bones at which a vertex counts as head. */
const HEAD_VERTEX_SHARE = 0.5;
const HEAD_CLASSES = new Set(['head', 'eye_left', 'eye_right']);

/** Proportions that change nothing: the placement of the included avatars. */
export const NEUTRAL_AVATAR_PROPORTIONS = Object.freeze({
  headBox: null,
  measuredFrom: null,
  headSize: 0,
  headScale: 1,
  avatarScale: 1,
  bodyScale: 1,
  bigHead: 0,
  body: null,
});

/** The head box, measured at most once per VRM, on first read (the expensive part). */
const headBoxes = new WeakMap();
/** The meshes each VRM showed on first measurement, so effect geometry stays excluded. */
const modelMeshes = new WeakMap();
/** Face sizes registered by `Avatar`, per VRM. */
const faceSizes = new WeakMap();
const measured = new WeakMap();

/** Remember `vrm`'s visible meshes once: a cheap walk, unlike the head box. */
function rememberModelMeshes(vrm) {
  if (modelMeshes.has(vrm)) return;
  const meshes = [];
  vrm.scene?.traverseVisible((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object);
  });
  modelMeshes.set(vrm, meshes);
}

/**
 * Registers the face measured for `vrm` (in the space of the normalized head
 * bone; null if none was found), so the proportions follow the face instead of
 * the head box.
 */
export function setAvatarFaceSize(vrm, face) {
  rememberModelMeshes(vrm);
  const size =
    face && !face.isEmpty() ? face.getSize(new THREE.Vector3()) : null;
  if (size && Math.max(size.x, size.y) > 0) {
    faceSizes.set(vrm, Math.max(size.x, size.y));
  } else {
    faceSizes.delete(vrm);
  }
  measured.delete(vrm);
}

/** The proportions of `vrm`, measured on first request and kept for this VRM. */
export function measureAvatarProportions(vrm) {
  if (!vrm) return NEUTRAL_AVATAR_PROPORTIONS;
  rememberModelMeshes(vrm);
  let proportions = measured.get(vrm);
  if (!proportions) {
    proportions = computeProportions(vrm);
    measured.set(vrm, proportions);
  }
  return proportions;
}

function computeProportions(vrm) {
  const skeleton = canonicalSkeletonOf(vrm);
  const size = skeleton ? avatarScaleOf(skeleton) : null;
  const face = faceSizes.get(vrm);
  // The head box is the expensive part. Only a missing face (it steps in) and a
  // large head (head art keeps distance from its top edge) read it; every other
  // use goes through headSized at weight 0.
  const faceBigHead = face ? bigHeadWeight(face, size) : 0;
  const headBox = !face || faceBigHead > 0 ? headBoxOf(vrm) : null;
  const boxSize = headBox
    ? Math.max(headBox.max.y - headBox.min.y, headBox.max.x - headBox.min.x)
    : 0;
  const measuredFrom = face ? 'face' : headBox ? 'head_box' : null;
  const headSize = face ?? boxSize;
  const bigHead = face ? faceBigHead : bigHeadWeight(headSize, size);
  return {
    headBox,
    measuredFrom,
    headSize,
    headScale:
      measuredFrom === 'face'
        ? headSize / REFERENCE_FACE_SIZE
        : measuredFrom === 'head_box'
          ? headSize / REFERENCE_HEAD_SIZE
          : 1,
    avatarScale: size ?? 1,
    bodyScale: size ? bodyEffectScale(size) : 1,
    bigHead,
    body: skeleton && size && bigHead > 0 ? measureBody(skeleton) : null,
  };
}

/** The big-head weight (BIG_HEAD_SHARE) of a face/head box `headSize` on a model `size`. */
function bigHeadWeight(headSize, size) {
  const share = size ? headSize / (size * CONTACT_REFERENCE_HEIGHT) : 0;
  return THREE.MathUtils.clamp(
    (share - BIG_HEAD_SHARE.start) / (BIG_HEAD_SHARE.full - BIG_HEAD_SHARE.start),
    0,
    1,
  );
}

/** The head box of `vrm`, measured once; null (logged) if it does not work. */
function headBoxOf(vrm) {
  if (headBoxes.has(vrm)) return headBoxes.get(vrm) ?? null;
  let box = null;
  try {
    const head = vrm.humanoid?.getNormalizedBoneNode('head') ?? null;
    box = head ? measureHeadBounds(vrm, head, modelMeshes.get(vrm)) : null;
  } catch (error) {
    console.warn(
      '[ParticleVFX] Head could not be measured; head art keeps body-sized placement',
      error,
    );
  }
  headBoxes.set(vrm, box);
  return box;
}

/** The rest skeleton of `vrm`, or null without hips, head or feet. */
function canonicalSkeletonOf(vrm) {
  const humanoid = vrm.humanoid;
  if (
    !humanoid?.getNormalizedBoneNode('hips') ||
    !humanoid.getNormalizedBoneNode('head') ||
    !humanoid.getNormalizedBoneNode('leftFoot')
  ) {
    return null;
  }
  return new CanonicalSkeleton(vrm);
}

/** `avatarScale` of the skeleton, or null without a positive head height. */
function avatarScaleOf(skeleton) {
  const size = avatarScale(skeleton);
  return Number.isFinite(size) && size > 0 ? size : null;
}

/** Each landmark its bones: one, or a pair whose heights are averaged. */
const LANDMARK_BONES = {
  neck: ['neck'],
  shoulders: ['leftUpperArm', 'rightUpperArm'],
  upperChest: ['upperChest'],
  chest: ['chest'],
  spine: ['spine'],
  hips: ['hips'],
  feet: ['leftFoot', 'rightFoot'],
};

/** The skeleton's `AvatarBody`; its head lies above its feet. */
function measureBody(skeleton) {
  const headY = skeleton.restPosition('head').y;
  const heights = {};
  // From top to bottom, keep only landmarks below the one above, so the heights decrease.
  let above = 0;
  for (const landmark of BODY_LANDMARKS) {
    let height;
    if (landmark === 'ground') {
      height = -headY;
    } else {
      const ys = LANDMARK_BONES[landmark]
        .map((bone) => skeleton.restPosition(bone)?.y)
        .filter((y) => y !== undefined);
      height = ys.length
        ? ys.reduce((sum, y) => sum + y, 0) / ys.length - headY
        : null;
    }
    if (height === null || !(height < above)) continue;
    heights[landmark] = height;
    above = height;
  }
  const halfWidth = (left, right) => {
    const a = skeleton.restPosition(left);
    const b = skeleton.restPosition(right);
    return a && b ? Math.abs(a.x - b.x) / 2 : null;
  };
  const shoulders = halfWidth('leftUpperArm', 'rightUpperArm');
  const hips = halfWidth('leftUpperLeg', 'rightUpperLeg');
  const spineBones = {};
  for (const bone of SPINE_BONES) {
    const position = skeleton.restPosition(bone);
    if (position) spineBones[bone] = position.y - headY;
  }
  return {
    heights,
    spineBones,
    torsoWidth: shoulders && hips ? shoulders + hips : null,
    armLength: limbLength(skeleton, ['UpperArm', 'LowerArm', 'Hand']),
    legLength: limbLength(skeleton, ['UpperLeg', 'LowerLeg', 'Foot']),
  };
}

/** The longer side of the rest length along the limb bones, or null. */
function limbLength(skeleton, parts) {
  let longest = null;
  for (const side of ['left', 'right']) {
    const points = parts.map((part) => skeleton.restPosition(`${side}${part}`));
    if (points.some((point) => !point)) continue;
    let length = 0;
    for (let at = 1; at < points.length; at += 1) {
      length += points[at].distanceTo(points[at - 1]);
    }
    if (length > 0 && (longest === null || length > longest)) longest = length;
  }
  return longest;
}

/**
 * The height below the head bone of the proportions that corresponds to a point
 * `height` meters from the head bone of the included avatars: between two of
 * their landmarks the same fraction between the local ones; below the lowest by
 * body size; above the head bone by headScale.
 */
export function bodyHeightFromReference(proportions, height) {
  if (height >= 0) return height * proportions.headScale;
  const measuredHeights = proportions.body?.heights ?? {};
  let reference = 0;
  let placed = 0;
  for (const landmark of BODY_LANDMARKS) {
    const to = measuredHeights[landmark];
    if (to === undefined) continue;
    const from = REFERENCE_AVATAR_BODY.heights[landmark];
    if (height >= from) {
      return placed + ((height - reference) / (from - reference)) * (to - placed);
    }
    reference = from;
    placed = to;
  }
  return placed + (height - reference) * proportions.bodyScale;
}

/**
 * A size for head-placed things on avatar `proportions`: `bodySized` for adult
 * proportions, `headSized` for a fully big-headed one, and in between on the
 * ramp. Exactly `bodySized` on the included avatars.
 */
export function headSized(proportions, bodySized, headSizedValue) {
  const weight = proportions.bigHead;
  if (weight <= 0) return bodySized;
  if (weight >= 1) return headSizedValue;
  return bodySized + (headSizedValue - bodySized) * weight;
}

/**
 * The bounds, in the frame of `space`, of all visible vertices of `vrm` that are
 * predominantly skinned to head or eye bones (HEAD_VERTEX_SHARE), as currently
 * posed. Null without a head bone or head vertices.
 */
export function measureHeadBounds(vrm, space, meshes) {
  if (!vrm.humanoid?.getRawBoneNode('head')) return null;
  const classify = createBoneClassifier(vrm);
  const isHead = (node) => HEAD_CLASSES.has(classify(node));
  vrm.scene.updateMatrixWorld(true);
  space.updateWorldMatrix(true, false);
  const toSpace = space.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  const addHeadVertices = (object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry;
    const position = geometry.getAttribute('position');
    if (!position) return;
    const skinIndex = geometry.getAttribute('skinIndex');
    const skinWeight = geometry.getAttribute('skinWeight');
    const skinned =
      object instanceof THREE.SkinnedMesh && skinIndex && skinWeight
        ? object
        : null;
    if (!skinned && !isHead(object.parent)) return;
    const bones = skinned?.skeleton.bones ?? [];
    const headBones = bones.map((bone) => isHead(bone));
    if (skinned && !headBones.some(Boolean)) return;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      if (skinned) {
        let total = 0;
        let head = 0;
        for (let slot = 0; slot < skinIndex.itemSize; slot += 1) {
          const weight = skinWeight.getComponent(vertex, slot);
          if (weight <= 0) continue;
          total += weight;
          if (headBones[skinIndex.getComponent(vertex, slot)]) head += weight;
        }
        if (total <= 0 || head / total < HEAD_VERTEX_SHARE) continue;
      }
      object.getVertexPosition(vertex, point);
      box.expandByPoint(
        point.applyMatrix4(object.matrixWorld).applyMatrix4(toSpace),
      );
    }
  };
  if (meshes) meshes.forEach(addHeadVertices);
  else vrm.scene.traverseVisible(addHeadVertices);
  return box.isEmpty() ? null : box;
}
