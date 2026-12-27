// src/vfx/particle/runtime.js
//
// 1:1-Port aus animama (avatar/particle-vfx/runtime.ts). Transform-Normalisierung,
// Avatar-Frame-Ausrichtung, Anker-Aufloesung und die kopf-proportionale
// Platzierung der Partikel-Effekte.
//
// Der Client nimmt statt eines `Avatar`-Objekts das `vrm` (avatar.vrm -> vrm,
// avatar.scene -> vrm.scene).

import * as THREE from 'three';

import {
  bodyHeightFromReference,
  headSized,
  REFERENCE_AVATAR_BODY,
  SPINE_BONES,
  torsoSizeScale,
} from './avatarProportions.js';
import {
  HUMANOID_ANCHOR_BONE_CANDIDATES,
  resolveHumanoidAnchorObject,
} from './humanoidAnchors.js';
import { isVrm0 } from './skeleton.js';
import { PARTICLE_VFX_ANCHORS } from './types.js';

/** Die Identitaets-Transform: kein Offset oder Rotation, Einheits-Skalierung. */
export function createDefaultParticleVFXTransform() {
  return {
    offset: { x: 0, y: 0, z: 0 },
    depthOffset: 0,
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  };
}

export function isParticleVFXAnchor(value) {
  return (
    typeof value === 'string' &&
    PARTICLE_VFX_ANCHORS.includes(value)
  );
}

export function cloneParticleVFXTransform(transform) {
  return {
    offset: { ...transform.offset },
    depthOffset: transform.depthOffset,
    rotation: { ...transform.rotation },
    scale: { ...transform.scale },
  };
}

export function normalizeParticleVFXTransform(value) {
  return mergeParticleVFXTransform(createDefaultParticleVFXTransform(), value);
}

export function mergeParticleVFXTransform(base, override) {
  const next = cloneParticleVFXTransform(base);
  if (!override) return next;

  next.offset = mergeAxisTriple(next.offset, override.offset);
  next.rotation = mergeAxisTriple(next.rotation, override.rotation);
  next.scale = mergeAxisTriple(next.scale, override.scale);
  if (
    typeof override.depthOffset === 'number' &&
    Number.isFinite(override.depthOffset)
  ) {
    next.depthOffset = override.depthOffset;
  }
  return next;
}

/**
 * Die Skalierung, mit der ein am `anchor` verankertes Partikel-Effekt auf
 * einem Avatar dieser Proportionen platziert wird: seine Koerpergroesse gegen
 * die der Included Avatars (bodyEffectScale). Auf einem big-headed Avatar am
 * Kopf die Kopf-Groesse selbst, an Hand/Fuss die gemessene Arm-/Beinglaenge
 * und sonst die Torso-Groesse (torsoSizeScale). Exakt 1 auf den Included Avatars.
 */
export function particleVFXPlacementScale(proportions, anchor) {
  const { body, bodyScale } = proportions;
  switch (anchor) {
    case 'head':
      return headSized(proportions, bodyScale, proportions.headScale);
    case 'leftHand':
    case 'rightHand':
      return headSized(
        proportions,
        bodyScale,
        body?.armLength
          ? body.armLength / REFERENCE_AVATAR_BODY.armLength
          : bodyScale,
      );
    case 'leftFoot':
    case 'rightFoot':
      return headSized(
        proportions,
        bodyScale,
        body?.legLength
          ? body.legLength / REFERENCE_AVATAR_BODY.legLength
          : bodyScale,
      );
    default:
      return headSized(
        proportions,
        bodyScale,
        torsoSizeScale(body) ?? bodyScale,
      );
  }
}

/**
 * Eine Transform, wie sie auf einem Avatar `scale` mal so gross wie die
 * Included Avatars platziert wird: Offsets und Scale multipliziert, Rotation
 * behalten.
 */
export function scaleParticleVFXTransform(transform, scale) {
  const next = cloneParticleVFXTransform(transform);
  if (scale === 1) return next;
  for (const axis of ['x', 'y', 'z']) {
    next.offset[axis] *= scale;
    next.scale[axis] *= scale;
  }
  next.depthOffset *= scale;
  return next;
}

/**
 * Wo `anchor` auf den Included Avatars und auf einem Avatar dieser
 * Proportionen steht, als Hoehen vom Kopf-Bone (m). Null fuer Haende und
 * Fuesse, und ohne gemessene Landmarks.
 */
function particleVFXAnchorHeights(proportions, anchor) {
  const body = proportions.body;
  if (!body) return null;
  if (anchor === 'root') {
    return body.heights.ground === undefined
      ? null
      : {
          reference: REFERENCE_AVATAR_BODY.heights.ground,
          measured: body.heights.ground,
        };
  }
  const bones = HUMANOID_ANCHOR_BONE_CANDIDATES[anchor];
  for (const bone of bones) {
    if (bone === 'head') return { reference: 0, measured: 0 };
    if (!isSpineBone(bone)) return null;
    const measured = body.spineBones[bone];
    if (measured !== undefined) {
      return { reference: REFERENCE_AVATAR_BODY.heights[bone], measured };
    }
  }
  return null;
}

function isSpineBone(bone) {
  return SPINE_BONES.includes(bone);
}

/**
 * Die Seiten-/Tiefen-Skalierung auf Hoehe `height` vom Kopf-Bone: die
 * gemessene Torso-Breite ueber der ihren an und unter den Schultern, die
 * Kopf-Groesse an und ueber dem Kopf-Bone, dazwischen blendend.
 */
function particleVFXSidewaysScale(proportions, height) {
  const torsoWidth = proportions.body?.torsoWidth;
  const torso = torsoWidth
    ? torsoWidth / REFERENCE_AVATAR_BODY.torsoWidth
    : proportions.bodyScale;
  const shoulders = REFERENCE_AVATAR_BODY.heights.shoulders;
  if (height <= shoulders) return torso;
  if (height >= 0) return proportions.headScale;
  return THREE.MathUtils.lerp(
    torso,
    proportions.headScale,
    (height - shoulders) / -shoulders,
  );
}

/**
 * Ob Partikel-Effekte am `anchor` durch die Landmarks des Koerpers platziert
 * werden (placeParticleVFXOffset): ein big head mit gemessenen Landmarks, am
 * Root, Torso oder Kopf. Nie auf den Included Avatars.
 */
export function placesParticleVFXOnBody(proportions, anchor) {
  return (
    proportions.bigHead > 0 &&
    particleVFXAnchorHeights(proportions, anchor) !== null
  );
}

/**
 * Der Offset vom `anchor`, im Avatar-Frame, an dem ein auf den Included
 * Avatars `offset` von ihm authored Punkt auf einem Avatar dieser Proportionen
 * landet.
 */
export function placeParticleVFXOffset(proportions, anchor, offset) {
  const scale = particleVFXPlacementScale(proportions, anchor);
  const scaled = {
    x: offset.x * scale,
    y: offset.y * scale,
    z: offset.z * scale,
  };
  const anchorHeights =
    proportions.bigHead > 0
      ? particleVFXAnchorHeights(proportions, anchor)
      : null;
  if (!anchorHeights) return scaled;
  const height = anchorHeights.reference + offset.y;
  const sideways = particleVFXSidewaysScale(proportions, height);
  return {
    x: headSized(proportions, scaled.x, offset.x * sideways),
    y: headSized(
      proportions,
      scaled.y,
      bodyHeightFromReference(proportions, height) - anchorHeights.measured,
    ),
    z: headSized(proportions, scaled.z, offset.z * sideways),
  };
}

/**
 * Eine Transform, wie sie auf einem Avatar dieser Proportionen am `anchor`
 * platziert wird. Exakt die authored Transform auf den Included Avatars.
 */
export function placeParticleVFXTransform(transform, proportions, anchor) {
  const next = scaleParticleVFXTransform(
    transform,
    particleVFXPlacementScale(proportions, anchor),
  );
  if (!placesParticleVFXOnBody(proportions, anchor)) return next;
  next.offset = placeParticleVFXOffset(
    proportions,
    anchor,
    getParticleVFXCombinedOffset(transform),
  );
  next.depthOffset = 0;
  return next;
}

export function getParticleVFXCombinedOffset(transform) {
  return {
    x: transform.offset.x,
    y: transform.offset.y,
    z: transform.offset.z + transform.depthOffset,
  };
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Partikel-Effekte werden im Avatar-Frame platziert: Avatar-Scene-lokale
 * Koordinaten so gedreht, dass +Z die Vorwaertsrichtung des Avatars ist, wie
 * in den VRM-1-Szenen, auf denen Effekte authored werden. three-vrm dreht eine
 * VRM-0-Szene halb um Y, damit sie nach +Z zeigt; der Avatar-Frame macht diese
 * Drehung rueckgaengig.
 */
function particleVFXAvatarFrameTurn(vrm) {
  return isVrm0(vrm) ? Math.PI : 0;
}

/** Dreht eine Wurzel unter der Avatar-Scene, damit ihr lokaler Raum der Avatar-Frame ist. */
export function alignParticleVFXRootToAvatar(root, vrm) {
  root.rotation.set(0, particleVFXAvatarFrameTurn(vrm), 0);
  root.updateMatrixWorld(true);
}

/** Wandelt einen Weltpunkt in den Avatar-Frame um, in place. */
export function worldToParticleVFXAvatarFrame(vrm, point) {
  const scene = vrm?.scene;
  if (!scene) return point;
  scene.worldToLocal(point);
  return point.applyAxisAngle(Y_AXIS, -particleVFXAvatarFrameTurn(vrm));
}

/**
 * Loest einen Anker-Bone plus den Transform-Offset im Avatar-Frame auf
 * (siehe alignParticleVFXRootToAvatar).
 */
export function resolveParticleVFXAnchorLocalPosition(args) {
  const scene = args.vrm?.scene;
  if (!scene) return null;

  scene.updateMatrixWorld(true);
  const combinedOffset = getParticleVFXCombinedOffset(
    args.transform ?? normalizeParticleVFXTransform(null),
  );

  if (args.anchor === 'root') {
    return {
      requestedAnchor: args.anchor,
      resolvedAnchor: 'root',
      boneName: null,
      position: combinedOffset,
      warning: null,
    };
  }

  const resolved = resolveHumanoidAnchorObject(args.vrm, args.anchor);
  if (resolved?.boneName) {
    const boneNode = resolved.object;
    boneNode.updateMatrixWorld(true);
    const localPosition = worldToParticleVFXAvatarFrame(
      args.vrm,
      boneNode.getWorldPosition(new THREE.Vector3()),
    );
    localPosition.add(
      new THREE.Vector3(combinedOffset.x, combinedOffset.y, combinedOffset.z),
    );

    return {
      requestedAnchor: args.anchor,
      resolvedAnchor: args.anchor,
      boneName: resolved.boneName,
      position: vectorToAxisTriple(localPosition),
      warning: resolved.fellBack
        ? `Particle VFX anchor "${args.anchor}" fell back to VRM bone "${resolved.boneName}".`
        : null,
    };
  }

  return {
    requestedAnchor: args.anchor,
    resolvedAnchor: 'root',
    boneName: null,
    position: combinedOffset,
    warning: `Particle VFX anchor "${args.anchor}" could not resolve a VRM bone and fell back to root.`,
  };
}

function mergeAxisTriple(base, override) {
  return {
    x: readFiniteNumber(override?.x, base.x),
    y: readFiniteNumber(override?.y, base.y),
    z: readFiniteNumber(override?.z, base.z),
  };
}

function readFiniteNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function vectorToAxisTriple(vector) {
  return {
    x: vector.x,
    y: vector.y,
    z: vector.z,
  };
}
