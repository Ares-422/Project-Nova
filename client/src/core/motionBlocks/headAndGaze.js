// src/core/motionBlocks/headAndGaze.js
// Head blocks, look blocks and eye bones.

import * as THREE from 'three';
import { LOOK_TARGETS } from './constants.js';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const headAndGazeMethods = {
  // ============================================================
  // HEAD
  // ============================================================

  _applyHeadBlocks(deltaTime) {
    const neck = this.vrm.getBoneNode('neck');
    const head = this.vrm.getBoneNode('head');

    const bones = [];

    if (neck) {
      bones.push([neck, 0.45, 'neck']);
    }

    if (head && head !== neck) {
      bones.push([head, 0.55, 'head']);
    }

    if (!bones.length) {
      return;
    }

    // Remove the previous controller offset.
    // This leaves the actual idle animation untouched.
    for (const [bone, , key] of bones) {
      const previous = this._lastHeadApplied.get(key);

      if (!previous) {
        continue;
      }

      bone.rotation.x -= previous.x;
      bone.rotation.y -= previous.y;
      bone.rotation.z -= previous.z;
    }

    const offset = this._headOffset.set(0, 0, 0);

    // ------------------------------------------------------------
    // TILT
    // ------------------------------------------------------------

    offset.z += 0.22 * (this._blend('head.tilt.left', deltaTime) - this._blend('head.tilt.right', deltaTime));

    // ------------------------------------------------------------
    // TURN
    // ------------------------------------------------------------

    offset.y += 0.35 * (this._blend('head.turn.left', deltaTime) - this._blend('head.turn.right', deltaTime));

    // ------------------------------------------------------------
    // NOD
    // ------------------------------------------------------------

    offset.x += this._wave('head.nod', 0.12, 2.2, deltaTime);

    offset.x += this._wave('head.nod.small', 0.06, 3.2, deltaTime);

    offset.x += this._wave('head.nod.deep', 0.2, 1.4, deltaTime);

    offset.x += this._doublePulse('head.nod.double', 0.14, 1.8, deltaTime);

    // ------------------------------------------------------------
    // SHAKE
    // ------------------------------------------------------------

    offset.y += this._wave('head.shake', 0.16, 2.4, deltaTime);

    offset.y += this._wave('head.shake.small', 0.08, 3.5, deltaTime);

    offset.y += this._wave('head.shake.strong', 0.26, 1.7, deltaTime);

    // ------------------------------------------------------------
    // VERTICAL HEAD MOVEMENT
    // ------------------------------------------------------------

    offset.x -= 0.2 * this._blend('head.look_up', deltaTime);

    offset.x += 0.2 * Math.max(this._blend('head.look_down', deltaTime), this._blend('head.dip', deltaTime));

    offset.x -= 0.16 * this._blend('head.lean_forward', deltaTime);

    offset.x +=
      0.16 * Math.max(this._blend('head.lean_back', deltaTime), this._blend('head.pull_back', deltaTime));

    offset.x -= 0.08 * this._blend('head.raise', deltaTime);

    // ------------------------------------------------------------
    // CENTER
    // ------------------------------------------------------------

    // "center" is also blended in smoothly.
    const centerBlend = Math.max(
      this._blend('head.tilt.center', deltaTime),
      this._blend('head.turn.center', deltaTime),
    );

    const centerFactor = 1 - centerBlend;

    offset.x *= centerFactor;
    offset.y *= centerFactor;
    offset.z *= centerFactor;

    // ------------------------------------------------------------
    // APPLY
    // ------------------------------------------------------------

    this._lastHeadApplied.clear();

    for (const [bone, weight, key] of bones) {
      const applied = {
        x: offset.x * weight,
        y: offset.y * weight,
        z: offset.z * weight,
      };

      bone.rotation.x += applied.x;
      bone.rotation.y += applied.y;
      bone.rotation.z += applied.z;

      this._lastHeadApplied.set(key, applied);
    }
  },

  // ============================================================
  // LOOK / EYES
  // ============================================================

  _applyLookBlocks(deltaTime) {
    if (!this.idle?.eyeLookAtTarget) {
      return;
    }

    const target = new THREE.Vector3(0, 0, 5);

    let totalWeight = 0;

    const addTarget = (name, position) => {
      const weight = this._blend(name, deltaTime);

      if (weight <= 0) {
        return;
      }

      target.x += (position[0] - target.x) * weight;

      target.y += (position[1] - target.y) * weight;

      target.z += (position[2] - target.z) * weight;

      totalWeight = Math.min(1, totalWeight + weight);
    };

    // Normal look blocks.
    for (const [name, position] of Object.entries(LOOK_TARGETS)) {
      addTarget(name, position);
    }

    // ------------------------------------------------------------
    // EYE ROLL
    // ------------------------------------------------------------

    const roll = Math.max(
      this._blend('eyes.roll', deltaTime),
      this._blend('eyes.roll.left', deltaTime),
      this._blend('eyes.roll.right', deltaTime),
    );

    if (roll > 0) {
      const left = this.blends.get('eyes.roll.left') ?? 0;

      const right = this.blends.get('eyes.roll.right') ?? 0;

      const direction = left >= right ? -1 : 1;

      const rollTarget = [Math.sin(this.time * 2.4) * 7 * direction, Math.cos(this.time * 2.4) * 4, 4];

      target.x += (rollTarget[0] - target.x) * roll;

      target.y += (rollTarget[1] - target.y) * roll;

      target.z += (rollTarget[2] - target.z) * roll;

      totalWeight = Math.min(1, totalWeight + roll);
    }

    // ------------------------------------------------------------
    // GAZE SHIFT / SACCADE
    // ------------------------------------------------------------

    const gazeShift = Math.max(
      this._blend('eyes.gaze_shift', deltaTime),
      this._blend('eyes.saccade', deltaTime),
    );

    if (gazeShift > 0) {
      target.x += (Math.sin(this.time * 1.7) * 3 - target.x) * gazeShift;
    }

    // ------------------------------------------------------------
    // DIRECT PUPIL DIRECTION (timeline)
    // ------------------------------------------------------------

    const lookWeight = this.lookOverride.weight;

    if (lookWeight > 0) {
      const overridePosition = [this.lookOverride.x * 8, this.lookOverride.y * 5, 5];

      target.x += (overridePosition[0] - target.x) * lookWeight;
      target.y += (overridePosition[1] - target.y) * lookWeight;
      target.z += (overridePosition[2] - target.z) * lookWeight;
    }

    // Additional smoothing of the actual target.
    const targetLerp = 1 - Math.exp(-10 * deltaTime);

    this.idle.eyeLookAtTarget.position.lerp(target, targetLerp);

    this._applyEyeBones(deltaTime);
  },

  _applyEyeBones(deltaTime) {
    const target = this.idle.eyeLookAtTarget.position;

    const horizontal = -Math.atan2(target.x, Math.max(1, target.z)) * 0.72;

    const vertical = -Math.atan2(target.y, Math.max(1, target.z)) * 0.72;

    const lookNames = Object.keys(LOOK_TARGETS);

    const dynamicLookNames = [
      'eyes.roll',
      'eyes.roll.left',
      'eyes.roll.right',
      'eyes.gaze_shift',
      'eyes.gaze_flick',
      'eyes.saccade',
    ];

    let eyeBlend = this.lookOverride.weight;

    for (const name of lookNames) {
      eyeBlend = Math.max(eyeBlend, this.blends.get(name) ?? 0);
    }

    for (const name of dynamicLookNames) {
      eyeBlend = Math.max(eyeBlend, this.blends.get(name) ?? 0);
    }

    // ------------------------------------------------------------
    // ROLL
    // ------------------------------------------------------------

    let roll = 0;

    const rollAny = Math.max(
      this.blends.get('eyes.roll') ?? 0,

      this.blends.get('eyes.roll.left') ?? 0,

      this.blends.get('eyes.roll.right') ?? 0,
    );

    if (rollAny > 0) {
      const left = this.blends.get('eyes.roll.left') ?? 0;

      const right = this.blends.get('eyes.roll.right') ?? 0;

      const direction = left >= right ? -1 : 1;

      roll = Math.sin(this.time * 2.4) * 0.22 * direction * rollAny;
    }

    // ------------------------------------------------------------
    // APPLY EYE ROTATION
    // ------------------------------------------------------------

    for (const boneName of ['leftEye', 'rightEye']) {
      const eye = this.vrm.getBoneNode(boneName);

      if (!eye) {
        continue;
      }

      // Remove the old controller contribution.
      const previous = this._lastEyeApplied.get(boneName);

      if (previous) {
        eye.rotation.x -= previous.x;
        eye.rotation.y -= previous.y;
        eye.rotation.z -= previous.z;
      }

      const applied = {
        x: vertical * eyeBlend,
        y: horizontal * eyeBlend,
        z: roll,
      };

      eye.rotation.x += applied.x;
      eye.rotation.y += applied.y;
      eye.rotation.z += applied.z;

      this._lastEyeApplied.set(boneName, applied);
    }
  },
};
