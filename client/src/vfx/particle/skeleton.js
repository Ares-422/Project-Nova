// src/vfx/particle/skeleton.js
//
// Vanilla-JS-Port der Teile aus animama (avatar/poses/poseRetargeting +
// avatar/poses/anatomy/arms), die die Partikel-Platzierung braucht:
// isVrm0, das kanonische Rest-Skelett (CanonicalSkeleton) und avatarScale.
// Nur diese Teilmengen, damit das VFX-Modul nicht das komplette Rig-System
// mitschleppen muss.

import { VRMHumanBoneList, VRMHumanBoneParentMap } from '@pixiv/three-vrm';
import { Vector3 } from 'three';

/** Rest-Hoehe (Kopf-Bone ueber den Fuessen), fuer die Kontakt-Offsets authored sind. */
export const CONTACT_REFERENCE_HEIGHT = 1.25;

/** VRM 0 erkennen (drei-vrm legt `metaVersion === "0"` an). */
export function isVrm0(vrm) {
  return vrm?.meta?.metaVersion === '0';
}

/**
 * Das Rest-Skelett eines Avatars im kanonischen Model-Space, einmal pro Avatar
 * gebaut. Jeder vorhandene Humanoid-Bone haengt an seinem naechsten vorhandenen
 * Vorfahren aus three-arms `VRMHumanBoneParentMap`; sein Rest-Offset ist die
 * Normalized-Node-Position (three-vrm legt jede Normalized-Node auf ihren
 * Rest-Welt-Offset zu diesem Vorfahren). Bei VRM 0 werden x/z gespiegelt.
 */
export class CanonicalSkeleton {
  constructor(vrm) {
    const vrm0 = isVrm0(vrm);
    const bones = [];
    const parents = [];
    this.indices = new Map();
    this.restOffsets = [];
    this.restPositions = [];

    // VRMHumanBoneList listet jeden Parent vor seinen Kindern.
    for (const bone of VRMHumanBoneList) {
      const node = vrm.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      let parent = VRMHumanBoneParentMap[bone];
      while (parent && !this.indices.has(parent)) {
        parent = VRMHumanBoneParentMap[parent];
      }
      const parentIndex = parent ? this.indices.get(parent) : -1;
      const { x, y, z } = node.position;
      const offset = vrm0 ? new Vector3(-x, y, -z) : new Vector3(x, y, z);
      this.indices.set(bone, bones.length);
      bones.push(bone);
      parents.push(parentIndex);
      this.restOffsets.push(offset);
      this.restPositions.push(
        parentIndex < 0
          ? offset.clone()
          : offset.clone().add(this.restPositions[parentIndex]),
      );
    }

    if (!this.indices.has('hips')) {
      throw new Error('The Avatar has no hips bone.');
    }
    this.bones = bones;
    this.parents = parents;
  }

  has(bone) {
    return this.indices.has(bone);
  }

  /** Index eines vorhandenen Bones, oder −1. */
  indexOf(bone) {
    return this.indices.get(bone) ?? -1;
  }

  /** Rest-(T-Pose-)Position im kanonischen Model-Space. Geteilt; nicht mutieren. */
  restPosition(bone) {
    const index = this.indexOf(bone);
    return index < 0 ? null : this.restPositions[index];
  }
}

/**
 * `avatarScale` eines Skeletts: Rest-Kopf-Bone-Hoehe ueber den Fuessen, geteilt
 * durch die Referenz-Hoehe. Kontakte skalieren damit.
 */
export function avatarScale(skeleton) {
  const head = skeleton.restPosition('head');
  const foot = skeleton.restPosition('leftFoot');
  if (!head || !foot) {
    throw new Error('The Avatar lacks a head or foot bone.');
  }
  return (head.y - foot.y) / CONTACT_REFERENCE_HEIGHT;
}
