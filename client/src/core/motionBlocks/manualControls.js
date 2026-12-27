// src/core/motionBlocks/manualControls.js
// Manual bone, eyelid and look controls (debug panel).

import * as THREE from 'three';
import { clampPoseBoneAxis } from '../../utils/poses.js';
import { ROTATION_AXES } from './constants.js';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const manualControlsMethods = {
  setBoneRotation(boneName, axis, degrees) {
    const target = this.boneRotationTargets.get(boneName);
    if (!target || !ROTATION_AXES.includes(axis)) {
      throw new RangeError(`Unsupported bone rotation: ${boneName}.${axis}`);
    }
    if (!Number.isFinite(degrees)) {
      throw new TypeError('Bone rotation must be a finite number of degrees');
    }

    const clamped = clampPoseBoneAxis(boneName, axis, degrees);
    if (this.absActive.has(boneName)) {
      this.absEuler.get(boneName)[axis] = clamped;
      return;
    }
    target[axis] = clamped;
  },

  getBoneRotation(boneName, axis) {
    const target = this.boneRotationTargets.get(boneName);
    if (!target || !ROTATION_AXES.includes(axis)) {
      throw new RangeError(`Unsupported bone rotation: ${boneName}.${axis}`);
    }

    if (this.absActive.has(boneName)) {
      return this.absEuler.get(boneName)[axis];
    }
    return target[axis];
  },

  // Like resetBoneRotations(), but leaves the eye rotations untouched.
  resetPose() {
    this.setPoseActive(false);
    this.absActive.clear();
    for (const [boneName, target] of this.boneRotationTargets) {
      if (boneName === 'leftEye' || boneName === 'rightEye') continue;
      for (const axis of ROTATION_AXES) {
        target[axis] = 0;
      }
    }
    this.absEuler.clear();
    this.bonePositionTargets.clear();
    for (const boneName of this.absWeight.keys()) {
      this.absWeight.set(boneName, 0);
    }
  },

  resetBoneRotations() {
    this.setPoseActive(false);
    this.absActive.clear();
    for (const target of this.boneRotationTargets.values()) {
      for (const axis of ROTATION_AXES) {
        target[axis] = 0;
      }
    }
    this.bonePositionTargets.clear();
  },

  setEyelidOpenness(side, openness) {
    if (!['both', 'left', 'right'].includes(side)) {
      throw new RangeError(`Unsupported eyelid side: ${side}`);
    }
    if (!Number.isFinite(openness)) {
      throw new TypeError('Eyelid openness must be a finite number');
    }

    this.eyelidOpennessTargets[side] = THREE.MathUtils.clamp(openness, 0, 1);
    if (side === 'both') {
      this.eyelidOpennessTargets.left = null;
      this.eyelidOpennessTargets.right = null;
    }
  },

  getEyelidOpenness(side) {
    if (!['both', 'left', 'right'].includes(side)) {
      throw new RangeError(`Unsupported eyelid side: ${side}`);
    }

    return (
      this.eyelidOpennessTargets[side] ?? (side === 'both' ? null : this.eyelidOpennessTargets.both) ?? 1
    );
  },

  /**
   * Points the pupils in a direction (-1..1 per axis). `weight` blends between the normal gaze
   * (idle / look blocks) and this direction; 0 releases control.
   */
  setLookDirection(x, y, weight = 1) {
    if (![x, y, weight].every(Number.isFinite)) {
      throw new TypeError('Look direction must be finite numbers');
    }
    this.lookOverride.x = THREE.MathUtils.clamp(x, -1, 1);
    this.lookOverride.y = THREE.MathUtils.clamp(y, -1, 1);
    this.lookOverride.weight = THREE.MathUtils.clamp(weight, 0, 1);
  },

  resetLookDirection() {
    this.lookOverride.x = 0;
    this.lookOverride.y = 0;
    this.lookOverride.weight = 0;
  },

  resetEyelidControls() {
    this.eyelidOpennessTargets.both = null;
    this.eyelidOpennessTargets.left = null;
    this.eyelidOpennessTargets.right = null;
    for (const expression of ['blink', 'blinkLeft', 'blinkRight']) {
      if (this._hasExpression(expression)) {
        this.expressions.setExpressionValue(expression, 0);
      }
    }
  },
};
