// src/core/idleLife/body.js
// Body, breathing, wind and writing to the model.

import { clamp } from '../../utils/helpers.js';
import { eulerToQuat, mulQuat, noise, smooth } from './shared.js';

/** Methods of IdleLife; `this` is the IdleLife instance. */
export const bodyMethods = {
  // ------------------------------------------------------------------ #
  //  Body & creature
  // ------------------------------------------------------------------ #

  _updateBody(dt, we) {
    const b = this.cfg.body;

    if (b.weightShift.enabled) {
      const s = this._shift;
      s.timer -= dt;
      if (s.timer <= 0 && this.quiet) {
        // mostly switches sides, sometimes stays on the same side
        s.target = this.rng() < 0.8 ? (s.target >= 0 ? -1 : 1) : s.target;
        if (s.target === 0) s.target = this.rng() < 0.5 ? -1 : 1;
        s.timer =
          this._rand(b.weightShift.minIntervalSec, b.weightShift.maxIntervalSec) * (1 + this.tired * 0.5);
      }
      s.cur += (s.target - s.cur) * (1 - Math.exp(-dt * b.weightShift.speed));
      const roll = b.weightShift.roll * s.cur;
      this._bone('hips', 0, 0, roll);
      this._bone('spine', 0, 0, -roll * 0.65);
      this._bone('chest', 0, 0, -roll * 0.5);
      this._bone('head', 0, 0, -roll * 0.35);
      this._acc.hipsX += b.weightShift.translate * s.cur;
    }
  },

  _updateCreature(dt, we) {
    const c = this.cfg.creature;
    const T = this.time + this._phase;
    if (c.ears.enabled) {
      for (const ear of this._ears) {
        const n1 = noise(T * 0.6, ear.seed);
        const n2 = noise(T * 0.45 + 9, ear.seed + 4);
        const a = c.ears.drift;
        this._acc.ear[ear.side].x += 0.03 * a * n1;
        this._acc.ear[ear.side].z += 0.04 * a * n2;
      }
    }
    if (c.tail.enabled) {
      this._acc.tailX +=
        c.tail.sway * Math.sin(this.time * Math.PI * 2 * 0.25 + this._phase) * (1 - 0.6 * this.tired);
    }
  },

  /**
   * Whole-body breathing. A shared breath curve drives chest, spine,
   * shoulders, arms, head, hips, legs AND the spring bones (bust, hair,
   * ears, tail) so that everything "breathes along" together. Output goes into the
   * breath accumulator (_accB), which is faded in independently of the idle weight.
   *
   * Signs (VRM1, model faces +Z): pitch x>0 = forward/down, shoulder z>0
   * left = raise, right z<0 = raise. Inhale = chest backwards (x<0).
   */
  _updateBreathing(dt) {
    const B = this.breath;
    const k = B.intensity;
    if (!(k > 0)) return;

    // Breath phase with slight variation of tempo and depth
    const T = this.time + this._phase;
    this._bphase += dt * B.rate * (1 + 0.07 * noise(T * 0.21, 4.2));
    const p = this._bphase - Math.floor(this._bphase);
    // Inhale faster, short pause at the top, slow exhale
    const wave = p < 0.42 ? smooth(p / 0.42) : p < 0.5 ? 1 : 1 - smooth((p - 0.5) / 0.5);
    const depth = 1 + 0.15 * noise(T * 0.13, 8.8);
    const bc = (wave - 0.5) * 2 * depth; // -1 (empty) .. +1 (full)

    const bone = (name, x, y, z) => this._bone(name, x, y, z, this._accB);

    // Torso
    bone('upperChest', -0.024 * bc * B.chest * k, 0, 0);
    bone('chest', -0.02 * bc * B.chest * k, 0, 0);
    bone('spine', -0.01 * bc * B.spine * k, 0, 0);
    bone('hips', 0.008 * bc * B.hips * k, 0, 0);
    this._accB.hipsY += 0.0022 * bc * B.hips * k;

    // Shoulders & arms: raise on inhale, arms swing slightly along
    const sh = 0.03 * bc * B.shoulders * k;
    bone('leftShoulder', 0, 0, sh);
    bone('rightShoulder', 0, 0, -sh);
    const arm = 0.014 * bc * B.arms * k;
    bone('leftUpperArm', 0, 0, arm);
    bone('rightUpperArm', 0, 0, -arm);
    bone('leftLowerArm', 0.006 * bc * B.arms * k, 0, 0);
    bone('rightLowerArm', 0.006 * bc * B.arms * k, 0, 0);

    // Head rises minimally on inhale
    bone('neck', -0.006 * bc * B.head * k, 0, 0);
    bone('head', -0.008 * bc * B.head * k, 0, 0);

    // Legs: weight works along (thigh/knee minimally in opposite directions)
    const leg = 0.01 * bc * B.legs * k;
    bone('leftUpperLeg', leg, 0, 0);
    bone('rightUpperLeg', leg, 0, 0);
    bone('leftLowerLeg', -0.7 * leg, 0, 0);
    bone('rightLowerLeg', -0.7 * leg, 0, 0);

    // Ears, tail, hair, bust: spring bones/impulses follow the breath
    for (const ear of this._ears) {
      const sgn = ear.side === 'L' ? 1 : -1;
      this._accB.ear[ear.side].x += 0.05 * bc * B.ears * k;
      this._accB.ear[ear.side].z += 0.03 * sgn * bc * B.ears * k;
    }
    this._accB.tailX += 0.05 * bc * B.tail * k;
    this._accB.wind.hair += 0.07 * bc * B.hair * k;
    this._accB.wind.bust += 0.16 * bc * B.bust * k;
    this._accB.wind.catEar += 0.05 * bc * B.ears * k;
  },

  // ------------------------------------------------------------------ #
  //  Output
  // ------------------------------------------------------------------ #

  _hasChannel(name) {
    let v = this._channelCache.get(name);
    if (v === undefined) {
      v = !!(this.vrm.expressionManager?.getExpression?.(name) || this.vrm.hasCustomMorph?.(name));
      this._channelCache.set(name, v);
    }
    return v;
  },

  _flush(we) {
    const names = new Set([...this._acc.face.keys(), ...this._lastWritten.keys()]);
    for (const name of names) {
      const target = clamp((this._acc.face.get(name) || 0) * we, 0, 1);
      const last = this._lastWritten.get(name) || 0;
      if (target === 0 && last === 0) {
        this._lastWritten.delete(name);
        continue;
      }
      if (!this._hasChannel(name)) continue;
      this.vrm.setExpression(name, target);
      if (target === 0) this._lastWritten.delete(name);
      else this._lastWritten.set(name, target);
    }
  },

  _silenceOutputs() {
    this._acc = this._newAcc();
    this._accB = this._newAcc();
    this._flush(0);
    this._applyEars(0, 0);
    this._applyWind(0, 0);
    this._publishToIdle(0);
  },

  /** Applies the collected bone offsets additively to the RAW bones (see file header). */
  _applyBones(w, acc) {
    if (w <= 0 || !acc) return;
    for (const [name, o] of acc.bones) {
      const bone = this.vrm.getRawBoneNode?.(name);
      if (!bone?.quaternion) continue;
      const delta = eulerToQuat(o.x * w, o.y * w, o.z * w);
      const q = mulQuat(bone.quaternion, delta);
      bone.quaternion.set(q.x, q.y, q.z, q.w);
    }
    if (acc.hipsX || acc.hipsY) {
      const hips = this.vrm.getRawBoneNode?.('hips');
      if (hips?.position) {
        hips.position.x += acc.hipsX * w;
        hips.position.y += acc.hipsY * w;
      }
    }
  },

  /** Ears: ABSOLUTE (rest * delta), idle share + breath share weighted separately. */
  _applyEars(we, bwe) {
    for (const ear of this._ears) {
      const a = this._acc?.ear?.[ear.side] || { x: 0, y: 0, z: 0 };
      const b = this._accB?.ear?.[ear.side] || { x: 0, y: 0, z: 0 };
      const delta = eulerToQuat(a.x * we + b.x * bwe, a.y * we + b.y * bwe, a.z * we + b.z * bwe);
      const q = mulQuat(ear.rest, delta);
      ear.node.quaternion.set(q.x, q.y, q.z, q.w);
    }
  },

  /** Tail/hair/ears/bust via the spring bones (WindManager impulses). */
  _applyWind(we, bwe) {
    if (!this.wind?.setCategoryImpulse) return;
    const a = this._acc || this._newAcc();
    const b = this._accB || this._newAcc();
    this.wind.setCategoryImpulse('tail', { x: a.tailX * we + b.tailX * bwe, z: 0 });
    this.wind.setCategoryImpulse('hair', { x: 0, z: a.wind.hair * we + b.wind.hair * bwe });
    this.wind.setCategoryImpulse('bust', { x: 0, z: a.wind.bust * we + b.wind.bust * bwe });
    this.wind.setCategoryImpulse('catEar', { x: 0, z: a.wind.catEar * we + b.wind.catEar * bwe });
  },
};
