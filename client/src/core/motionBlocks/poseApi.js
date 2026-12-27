// src/core/motionBlocks/poseApi.js
// Applying and capturing poses.

import * as THREE from 'three';
import { clampPoseBoneAxis, normalizePose } from '../../utils/poses.js';
import { CONTROLLED_ROTATION_BONES, ROTATION_AXES } from './constants.js';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const poseApiMethods = {
  /**
   * Applies a pose definition (see utils/poses.js): `offsets` are added on top of the
   * animation, `absolute` replaces rotations, and `positions` overrides local bone
   * positions. `immediate` skips the rotation blend for frame snapshots and editor loads.
   * Bones not mentioned return to 0; the eyes are left untouched.
   */
  applyPose(definition, { immediate = false } = {}) {
    const pose = normalizePose(definition);

    this.resetPose();
    for (const [boneName, axes] of Object.entries(pose.absolute)) {
      this.absEuler.set(boneName, {
        x: clampPoseBoneAxis(boneName, 'x', axes.x),
        y: clampPoseBoneAxis(boneName, 'y', axes.y),
        z: clampPoseBoneAxis(boneName, 'z', axes.z),
      });
      if (immediate) this.absWeight.set(boneName, 1);
      this.absActive.add(boneName);
    }
    for (const [boneName, axes] of Object.entries(pose.positions)) {
      const bone = this.vrm.getBoneNode(boneName);
      if (!bone) continue;
      const target = bone.position.clone();
      for (const axis of ROTATION_AXES) {
        if (axes[axis] !== undefined) target[axis] = axes[axis];
      }
      this.bonePositionTargets.set(boneName, target);
    }
    for (const [boneName, axes] of Object.entries(pose.offsets)) {
      for (const [axis, degrees] of Object.entries(axes)) {
        this.setBoneRotation(boneName, axis, degrees);
      }
    }
    this.setPoseActive(
      Object.keys(pose.absolute).length > 0 ||
        Object.keys(pose.offsets).length > 0 ||
        Object.keys(pose.positions).length > 0,
    );
  },

  setPoseActive(active) {
    const next = Boolean(active);
    if (this.poseActive === next) return;
    this.poseActive = next;
    this.idle?.setPoseActive?.(this.poseActive);
  },

  /** Current slider/pose values as a saveable definition (without a name). */
  getPoseSnapshot() {
    const offsets = {};
    const absolute = {};
    const positions = {};
    for (const boneName of this.boneRotationTargets.keys()) {
      if (boneName === 'leftEye' || boneName === 'rightEye') continue;

      if (this.absActive.has(boneName)) {
        absolute[boneName] = { ...this.absEuler.get(boneName) };
        continue;
      }

      const axes = {};
      for (const axis of ROTATION_AXES) {
        const value = this.boneRotationTargets.get(boneName)[axis];
        if (value !== 0) axes[axis] = value;
      }
      if (Object.keys(axes).length) offsets[boneName] = axes;
    }
    for (const [boneName, target] of this.bonePositionTargets) {
      positions[boneName] = { x: target.x, y: target.y, z: target.z };
    }
    return normalizePose({ offsets, absolute, positions });
  },

  /** Captures animated body rotations and hips translation as a reusable pose. */
  captureAnimatedPose() {
    const absolute = {};
    const positions = {};
    const euler = new THREE.Euler();
    for (const boneName of CONTROLLED_ROTATION_BONES) {
      if (boneName === 'leftEye' || boneName === 'rightEye') continue;
      const bone = this.vrm.getBoneNode(boneName);
      if (!bone) continue;

      const animationRotation = this._preQuat.get(boneName) ?? bone.quaternion;
      euler.setFromQuaternion(animationRotation, 'XYZ');
      absolute[boneName] = {
        x: THREE.MathUtils.radToDeg(euler.x),
        y: THREE.MathUtils.radToDeg(euler.y),
        z: THREE.MathUtils.radToDeg(euler.z),
      };
    }
    const hips = this.vrm.getBoneNode('hips');
    if (hips) {
      const position = this._prePosition.get('hips') ?? hips.position;
      positions.hips = { x: position.x, y: position.y, z: position.z };
    }
    return normalizePose({ absolute, positions });
  },

  isBoneAbsolute(boneName) {
    return this.absActive.has(boneName);
  },

  /**
   * Switches a bone between offset mode and absolute mode. When switching to absolute,
   * the current bone rotation is taken as the starting value (no visual jump).
   */
  setBoneAbsolute(boneName, enabled) {
    const target = this.boneRotationTargets.get(boneName);
    if (!target) {
      throw new RangeError(`Unsupported bone rotation: ${boneName}`);
    }
    if (Boolean(enabled) === this.absActive.has(boneName)) return;

    if (!enabled) {
      this.absActive.delete(boneName);
      return;
    }

    const bone = this.vrm.getBoneNode(boneName);
    const euler = new THREE.Euler();
    if (bone) euler.setFromQuaternion(bone.quaternion, 'XYZ');
    this.absEuler.set(boneName, {
      x: THREE.MathUtils.radToDeg(euler.x),
      y: THREE.MathUtils.radToDeg(euler.y),
      z: THREE.MathUtils.radToDeg(euler.z),
    });
    this.absWeight.set(boneName, 1);
    this.absActive.add(boneName);

    const offsets = this.boneRotationOffsets.get(boneName);
    for (const axis of ROTATION_AXES) {
      target[axis] = 0;
      offsets[axis] = 0;
    }
  },
};
