// src/core/motionBlocks/bones.js
// Writes positions, rotations and eyelids to the model.

import * as THREE from 'three';
import {
  BONE_ROTATION_SMOOTHING,
  CONTROLLED_POSITION_BONES,
  CONTROLLED_ROTATION_BONES,
  ROTATION_AXES,
} from './constants.js';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const bonesMethods = {
  // If no animation has rewritten the bone since our last change
  // (e.g. the head has no animation track), our offset is still in it and would add up
  // every frame (head spins endlessly). So it is undone first.
  _restoreControlledBones() {
    for (const boneName of CONTROLLED_ROTATION_BONES) {
      const bone = this.vrm.getBoneNode(boneName);
      const final = this._finalQuat.get(boneName);
      const pre = this._preQuat.get(boneName);
      if (!bone || !final || !pre) continue;

      if (bone.quaternion.equals(final)) {
        bone.quaternion.copy(pre);
      }
    }
    for (const boneName of CONTROLLED_POSITION_BONES) {
      const bone = this.vrm.getBoneNode(boneName);
      const final = this._finalPosition.get(boneName);
      const pre = this._prePosition.get(boneName);
      if (!bone || !final || !pre) continue;

      if (bone.position.equals(final)) {
        bone.position.copy(pre);
      }
    }
  },

  _applyBonePositions() {
    for (const boneName of CONTROLLED_POSITION_BONES) {
      const bone = this.vrm.getBoneNode(boneName);
      if (!bone) continue;

      let pre = this._prePosition.get(boneName);
      if (!pre) {
        pre = new THREE.Vector3();
        this._prePosition.set(boneName, pre);
      }
      pre.copy(bone.position);

      const target = this.bonePositionTargets.get(boneName);
      if (target) bone.position.copy(target);

      let final = this._finalPosition.get(boneName);
      if (!final) {
        final = new THREE.Vector3();
        this._finalPosition.set(boneName, final);
      }
      final.copy(bone.position);
    }
  },

  _applyBoneRotations(deltaTime) {
    for (const boneName of CONTROLLED_ROTATION_BONES) {
      const bone = this.vrm.getBoneNode(boneName);
      if (!bone) continue;

      let pre = this._preQuat.get(boneName);
      if (!pre) {
        pre = new THREE.Quaternion();
        this._preQuat.set(boneName, pre);
      }
      pre.copy(bone.quaternion);

      const target = this.boneRotationTargets.get(boneName);
      const offsets = this.boneRotationOffsets.get(boneName);
      for (const axis of ROTATION_AXES) {
        offsets[axis] = THREE.MathUtils.damp(
          offsets[axis],
          THREE.MathUtils.degToRad(target[axis]),
          BONE_ROTATION_SMOOTHING,
          deltaTime,
        );
        bone.rotation[axis] += offsets[axis];
      }

      // Absolute pose: smoothly blend from the current animation to the target angle.
      const absTarget = this.absEuler.get(boneName);
      if (absTarget) {
        const weight = THREE.MathUtils.damp(
          this.absWeight.get(boneName) ?? 0,
          this.absActive.has(boneName) ? 1 : 0,
          BONE_ROTATION_SMOOTHING,
          deltaTime,
        );
        this.absWeight.set(boneName, weight);

        if (weight > 0.001) {
          this._tmpEuler.set(
            THREE.MathUtils.degToRad(absTarget.x),
            THREE.MathUtils.degToRad(absTarget.y),
            THREE.MathUtils.degToRad(absTarget.z),
            'XYZ',
          );
          this._tmpQuat.setFromEuler(this._tmpEuler);
          bone.quaternion.slerp(this._tmpQuat, weight);
        } else if (!this.absActive.has(boneName)) {
          this.absWeight.set(boneName, 0);
          this.absEuler.delete(boneName);
        }
      }

      let final = this._finalQuat.get(boneName);
      if (!final) {
        final = new THREE.Quaternion();
        this._finalQuat.set(boneName, final);
      }
      final.copy(bone.quaternion);
    }
  },

  _applyEyelidOpenness() {
    const { both, left, right } = this.eyelidOpennessTargets;
    if (both === null && left === null && right === null) return;

    const openness = {
      left: left ?? both ?? 1,
      right: right ?? both ?? 1,
    };
    const hasLeft = this._hasExpression('blinkLeft');
    const hasRight = this._hasExpression('blinkRight');

    if (this._hasExpression('blink')) {
      const blinkValue = hasLeft || hasRight ? 0 : 1 - (openness.left + openness.right) / 2;
      this.expressions.setExpressionValue('blink', blinkValue);
    }

    if (hasLeft) {
      this.expressions.setExpressionValue('blinkLeft', 1 - openness.left);
    }
    if (hasRight) {
      this.expressions.setExpressionValue('blinkRight', 1 - openness.right);
    }
  },
};
