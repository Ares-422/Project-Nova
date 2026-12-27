// src/core/WindManager.js
//
// Step 2 of 3 (collider -> wind -> jiggle tuning).
//
// SpringBone reacts to inertia and gravity. This manager adds ambient wind to
// hair, tail and cat-ear chains, and transient impulses to bust springs during camera drags.
//
// IMPORTANT CATCH (see diagnosis from step 1): hair/tail/cat-ear have
// gravityPower=0 in the model export - gravityDir * 0 = 0, so wind would have
// NO effect at all without an additional change. That is why init() raises the
// gravityPower of the wind target chains once to a small value
// (config.baseGravityPower) if it is 0. Chains that already bring their own
// gravityPower in the model are NOT overwritten.
//
// update() must run BEFORE vrmController.update() in the render loop (see
// app.js#_update) - the verlet integration in vrm.update() reads
// settings.gravityDir directly for the current frame.

import { createLogger } from '../utils/helpers.js';
import { categorizeSpringBone } from '../utils/springBoneCategories.js';
import { CONFIG } from '../../config/default.config.js';

const logger = createLogger('WindManager', CONFIG.debug.logLevel);

/**
 * Lightweight pseudo noise from three offset sine waves. For
 * "wind" this is completely sufficient - real Perlin/Simplex noise would be
 * one more dependency here for a barely noticeable quality gain.
 * The return value is roughly in the range [-1, 1].
 */
function pseudoNoise(t, seed) {
  return (
    Math.sin(t * 0.9 + seed) * 0.5 +
    Math.sin(t * 0.37 + seed * 2.7) * 0.3 +
    Math.sin(t * 1.7 + seed * 5.1) * 0.2
  );
}

export class WindManager {
  constructor(vrm) {
    this.manager = vrm?.springBoneManager ?? null;
    this._targets = []; // { joint, baseDir: THREE.Vector3, seed: number }
    this._time = 0;
    this.enabled = false;

    // Controlled from outside (timeline channels hair.windX / windZ / loose / gain).
    // x/z -1..1 push the hair sideways / forward-back, loose 0..1 makes it floppier,
    // gain scales the constant wind noise.
    this._external = { x: 0, z: 0, loose: 0, gain: 1 };
    this._externalCategories = ['hair'];
    this._appliedLoose = 0;
    this._bustImpulse = { x: 0, z: 0 };
    this._bustWasActive = false;
    // Transient impulses per category (e.g. tail wagging from IdleLife).
    // Only affect categories that are already collected (CONFIG.wind.categories).
    this._catImpulse = {};
    this._catImpulseWasActive = false;
  }

  get _catImpulseNow() {
    return Object.values(this._catImpulse).some((v) => v.x !== 0 || v.z !== 0);
  }

  /** True while an external push / loose / gain differs from neutral. */
  get _externalNow() {
    const e = this._external;
    return e.x !== 0 || e.z !== 0 || e.loose !== 0 || e.gain !== 1 || this._appliedLoose !== 0;
  }

  /** Same, plus one more frame after it went neutral, so the base direction is written back. */
  get externalActive() {
    return this._externalNow || this._externalWasActive === true;
  }

  /** Collects wind and drag target chains based on the categories from the config. */
  init(config) {
    if (!this.manager) {
      logger.warn('No SpringBoneManager on this VRM - wind skipped.');
      return;
    }
    this.enabled = !!config?.enabled;
    const categories = new Set(this.enabled ? config?.categories || [] : []);
    categories.add('bust');
    if (!this.enabled) {
      logger.info('Wind disabled (CONFIG.wind.enabled=false).');
    }
    this._collect(config, categories);
  }

  /**
   * Collects the joints. Also used when the constant wind is off but the timeline still wants to push
   * the hair: then only the categories in `this._externalCategories` are collected.
   */
  _collect(config, categories = config?.categories) {
    const wantedCategories = new Set(categories || []);
    this._targets = [];
    this._collectedFor = [...wantedCategories].sort().join(',');
    let seedCounter = 0;

    for (const joint of this.manager.joints) {
      const boneName = joint.bone?.name || '';
      const category = categorizeSpringBone(boneName);
      if (!wantedCategories.has(category)) continue;

      // See module comment above: without gravityPower > 0, gravityDir has no
      // effect at all. The model value stays untouched if it is already > 0.
      if (joint.settings.gravityPower <= 0 && config.baseGravityPower > 0) {
        joint.settings.gravityPower = config.baseGravityPower;
      }

      this._targets.push({
        joint,
        category,
        baseDir: joint.settings.gravityDir.clone(),
        baseStiffness: joint.settings.stiffness,
        baseDrag: joint.settings.dragForce,
        seed: seedCounter++ * 13.37,
      });
    }

    logger.info(
      `Wind active for ${this._targets.length} joints (categories: ${[...wantedCategories].join(', ') || '-'}), ` +
        `baseGravityPower=${config.baseGravityPower}`,
    );
  }

  /** Call every frame BEFORE vrmController.update() (see module comment). */
  update(deltaTime, config) {
    const external = this.externalActive;
    const bustActive = this._bustImpulse.x !== 0 || this._bustImpulse.z !== 0 || this._bustWasActive;
    const catActive = this._catImpulseNow || this._catImpulseWasActive;
    if (!this.enabled && !external && !bustActive && !catActive) return;

    // Wind is off, but timeline pushes and camera-drag impulses still need targets.
    if (!this.enabled) {
      const categories = new Set(external ? this._externalCategories : []);
      if (bustActive) categories.add('bust');
      const collectedFor = [...categories].sort().join(',');
      if (this._collectedFor !== collectedFor) {
        if (!this.manager) return;
        this._collect(config, categories);
      }
    }
    if (!this._targets.length) return;

    this._time += deltaTime * (config?.speed ?? 0.3);
    const strength = this.enabled ? (config?.strength ?? 0.15) * this._external.gain : 0;
    const pushScale = config?.pushStrength ?? 0.6;
    const loose = this._external.loose;
    const looseChanged = loose !== this._appliedLoose;

    for (const t of this._targets) {
      const isBust = t.category === 'bust';
      const windy = this.enabled && !isBust;
      const nx = windy ? pseudoNoise(this._time, t.seed) : 0;
      const nz = windy ? pseudoNoise(this._time + 31.4, t.seed) : 0;
      const pushed = !isBust && this._externalCategories.includes(t.category);
      const px = pushed ? this._external.x * pushScale : 0;
      const pz = pushed ? this._external.z * pushScale : 0;
      const ci = this._catImpulse[t.category];
      const bx = (isBust ? this._bustImpulse.x : 0) + (ci ? ci.x : 0);
      const bz = (isBust ? this._bustImpulse.z : 0) + (ci ? ci.z : 0);

      // Only deflect sideways/forward (X/Z), Y (the actual gravity direction,
      // downward) stays dominant - otherwise the hair "floats" instead of
      // blowing.
      t.joint.settings.gravityDir
        .set(t.baseDir.x + nx * strength + px + bx, t.baseDir.y, t.baseDir.z + nz * strength + pz + bz)
        .normalize();

      // A push needs gravityPower > 0 to have any effect (see module comment).
      if (pushed && (px !== 0 || pz !== 0) && t.joint.settings.gravityPower <= 0) {
        t.joint.settings.gravityPower = config?.baseGravityPower > 0 ? config.baseGravityPower : 0.08;
      }

      if (looseChanged && pushed) {
        t.joint.settings.stiffness = t.baseStiffness * (1 - 0.8 * loose);
        t.joint.settings.dragForce = t.baseDrag * (1 - 0.6 * loose);
      }
    }
    if (looseChanged) this._appliedLoose = loose;
    this._externalWasActive = this._externalNow;
    this._bustWasActive = this._bustImpulse.x !== 0 || this._bustImpulse.z !== 0;
    this._catImpulseWasActive = this._catImpulseNow;
  }

  /**
   * Impulses on all joints of a category ('tail', 'catEar', 'hair' ...).
   * Applied in the next update(); {x:0,z:0} removes the impulse.
   * Only takes effect if the category was collected by the wind configuration.
   */
  setCategoryImpulse(category, { x = 0, z = 0 } = {}) {
    const clampImpulse = (value) => (Number.isFinite(value) ? Math.min(0.8, Math.max(-0.8, value)) : 0);
    this._catImpulse[category] = { x: clampImpulse(x), z: clampImpulse(z) };
  }

  setBustImpulse({ x = 0, z = 0 } = {}) {
    const clampImpulse = (value) => (Number.isFinite(value) ? Math.min(0.8, Math.max(-0.8, value)) : 0);
    this._bustImpulse.x = clampImpulse(x);
    this._bustImpulse.z = clampImpulse(z);
  }

  /**
   * Called by the timeline every frame. Values are stored and applied in the next update().
   * @param {{x?:number,z?:number,loose?:number,gain?:number}} v
   */
  setExternal({ x = 0, z = 0, loose = 0, gain = 1 } = {}) {
    const c = (n, lo, hi, d) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
    this._external.x = c(x, -1, 1, 0);
    this._external.z = c(z, -1, 1, 0);
    this._external.loose = c(loose, 0, 1, 0);
    this._external.gain = c(gain, 0, 3, 1);
  }

  resetExternal() {
    this.setExternal({});
  }

  /** For live toggling (e.g. debug UI) - rebuilds the target list on "on". */
  setEnabled(enabled, config) {
    if (enabled && !this.enabled) {
      this.init({ ...config, enabled: true });
      return;
    }
    if (!enabled) {
      // Restore the original gravityDir so that "wind off" does not remain
      // stuck on the last wind gust.
      for (const t of this._targets) t.joint.settings.gravityDir.copy(t.baseDir);
      this.enabled = false;
      this._collectedFor = null; // external-only mode re-collects just the hair
    }
  }
}
