// src/core/MToonTuner.js
//
// Ported from Riko (client/core/mtoonTuner.js), taken over 1:1 - the logic is
// model-/architecture-independent and only needs a loaded vrm object.
//
// The character is rendered with MToon, a CARTOON shader: instead of a soft
// gradient from light to dark there is a hard edge with a flat "shadow" color
// on the dark side. Normal Three.js lights barely move that edge - that is why
// a VRM lit only by lights almost always looks flat. The gradient itself is a
// material setting, not a light setting (see diagnosis: Nova previously had no
// MToon tuning at all, only Directional+Ambient+Fill-Light).
//
// Every control below is a DELTA or MULTIPLIER on what the model brings along
// (exception: the rim block, which models almost never pre-populate). All-null
// therefore means "unchanged", and reset() truly restores the shipping state.

import * as THREE from 'three';

const KEYS = [
  'shadeColorFactor',
  'shadingShiftFactor',
  'shadingToonyFactor',
  'parametricRimColorFactor',
  'parametricRimFresnelPowerFactor',
  'parametricRimLiftFactor',
  'rimLightingMixFactor',
];

export class MToonTuner {
  constructor(vrm) {
    this.materials = [];
    this.originals = new Map();

    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m?.isMToonMaterial || this.originals.has(m)) continue;
        const snap = {};
        for (const k of KEYS) {
          const v = m[k];
          snap[k] = v?.isColor ? v.clone() : v;
        }
        this.originals.set(m, snap);
        this.materials.push(m);
      }
    });

    console.log(
      `[mtoon] found ${this.materials.length} MToon materials` +
        (this.materials.length ? '' : ' - this model is not toon-shaded, the controls have no effect'),
    );
    this._tint = new THREE.Color();
    this._tmp = new THREE.Color();
  }

  apply(s) {
    if (!s || !s.enabled) return this.reset();

    this._tint.set(s.shadeTint);
    for (const m of this.materials) {
      const o = this.originals.get(m);

      // Shadow color: starts at the model's own and is shifted toward
      // (own x tint). Strength 0 leaves it exactly as shipped.
      this._tmp.copy(o.shadeColorFactor).multiply(this._tint);
      m.shadeColorFactor.copy(o.shadeColorFactor).lerp(this._tmp, s.shadeStrength);

      m.shadingShiftFactor = THREE.MathUtils.clamp(o.shadingShiftFactor + s.shadingShift, -1, 1);
      m.shadingToonyFactor = THREE.MathUtils.clamp(o.shadingToonyFactor + s.shadingToony, 0, 1);

      // Rim light: set absolutely, because a model that already ships with
      // rim is rare - this is the control for the typical anime edge glow.
      m.parametricRimColorFactor.set(s.rimColor);
      m.rimLightingMixFactor = s.rimMix;
      m.parametricRimFresnelPowerFactor = s.rimFresnel;
      m.parametricRimLiftFactor = s.rimLift;

      m.needsUpdate = true;
    }
  }

  reset() {
    for (const m of this.materials) {
      const o = this.originals.get(m);
      for (const k of KEYS) {
        if (m[k]?.isColor) m[k].copy(o[k]);
        else m[k] = o[k];
      }
      m.needsUpdate = true;
    }
    console.log('[mtoon] all materials reset to their shipping state');
  }
}
