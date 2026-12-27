// src/core/motionBlocks/math.js
// Blend and wave helpers.

import * as THREE from 'three';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const mathMethods = {
  _blend(name, deltaTime) {
    const current = this.blends.get(name) ?? 0;
    const target = this.active.has(name) ? 1 : 0;

    const next = THREE.MathUtils.damp(current, target, this._blendSpeed, deltaTime);

    // Once the block is practically fully faded out,
    // we remove its blend entry.
    if (target === 0 && next < 0.0005) {
      this.blends.delete(name);
      return 0;
    }

    this.blends.set(name, next);

    return next;
  },

  _wave(name, amplitude, frequency, deltaTime) {
    const blend = this._blend(name, deltaTime);

    return Math.sin(this.time * frequency) * amplitude * blend;
  },

  _doublePulse(name, amplitude, frequency, deltaTime) {
    const blend = this._blend(name, deltaTime);

    if (blend <= 0) {
      return 0;
    }

    const phase = (this.time * frequency) % 2;

    const pulse = phase < 0.35 || (phase > 0.6 && phase < 0.95) ? -amplitude : 0;

    return pulse * blend;
  },
};
