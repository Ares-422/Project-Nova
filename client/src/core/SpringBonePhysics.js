// src/core/SpringBonePhysics.js
//
// Step 1 of 3 (collider -> wind -> jiggle tuning, see agreement):
// Builds on the VRM's own spring bone system (@pixiv/three-vrm-springbone,
// part of @pixiv/three-vrm). That already runs automatically via vrm.update()
// in the render loop - here we ONLY, once at load, (a) fill in the collider
// assignment missing in the model and (b) apply the motion strength per
// chain category from the config. No own update loop needed, three-vrm keeps
// simulating on its own with the values set here.
//
// Diagnosis on Nova_3.vrm: 42 spring bone chains are present in the model
// (31 hair, 2 bust/jiggle, 2 cat ears, 1 fox tail, 6 coat hem),
// plus 22 body colliders in 10 groups (spine, chest, neck, head, arms).
// BUT: 11 of the 42 chains (including BOTH bust chains) had no collider group
// assigned in the export - so they could clip unbraked through the
// upper body/arms. And the hair chains had dragForce=0.4,
// which kills the residual sway very quickly ("moves, but not enough").
//
// Categorization runs via the bone name (e.g. "J_Sec_Hair3_01",
// "J_Sec_L_Bust1") rather than spring group names, because three-vrm at
// runtime only knows a flat list of all joints, no spring group
// membership anymore (see VRMSpringBoneJoint - no "spring name" field).
//
// IMPORTANT: The collider group names (e.g. "J_Bip_C_UpperChest") in
// config/default.config.js are VRoid standard bone names from Nova_3.vrm.
// With a model change to a different rig the matching may not work -
// for that there is a warning in the log (see below), not a crash.

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';
import { categorizeSpringBone, sideOfSpringBone } from '../utils/springBoneCategories.js';

const logger = createLogger('SpringBonePhysics', CONFIG.debug.logLevel);

export class SpringBonePhysics {
  constructor(vrm) {
    this.vrm = vrm;
    this.manager = vrm?.springBoneManager ?? null;
    // Model original values per joint so stiffnessMul/dragForceMul act relative
    // to the original - if apply() is called multiple times (e.g. live tuning
    // in the DebugSystem), multipliers would otherwise accumulate.
    this._baseline = new Map();
  }

  /**
   * Applies collider assignment + motion parameters from the config.
   * Safe to call multiple times (e.g. after a config change at
   * runtime) - multipliers always act relative to the model original.
   */
  apply(config) {
    if (!this.manager) {
      logger.warn(
        'No SpringBoneManager on this VRM - collider/physics tuning skipped (model has no spring bone data).',
      );
      return;
    }
    if (!config?.enabled) {
      logger.info(
        'SpringBonePhysics tuning disabled (CONFIG.springBonePhysics.enabled=false) - model original values stay untouched.',
      );
      return;
    }

    const groupsByName = new Map(this.manager.colliderGroups.map((g) => [g.name, g]));
    let assignedColliders = 0;
    let tunedJoints = 0;
    const missingGroupWarnings = new Set();

    for (const joint of this.manager.joints) {
      const boneName = joint.bone?.name || '';
      const category = categorizeSpringBone(boneName);
      const catCfg = config.categories?.[category];
      if (!catCfg) continue;

      if (!this._baseline.has(joint)) {
        this._baseline.set(joint, { ...joint.settings });
      }
      const base = this._baseline.get(joint);

      // 1. Add configured colliders that are still MISSING on the chain - not
      // only when it is completely empty. FIX: previously a chain with already
      // (partially) assigned colliders was skipped entirely, so groups added
      // later in the config (e.g. spine for hair) never reached chains that
      // already had some colliders from the export - exactly that let long hair
      // clip through the back. Intentionally collider-free chains remain
      // possible: just leave catCfg.colliderGroups empty/null for that category.
      if (catCfg.colliderGroups) {
        const side = sideOfSpringBone(boneName);
        const wanted = Array.isArray(catCfg.colliderGroups)
          ? catCfg.colliderGroups
          : catCfg.colliderGroups[side] || [];
        const already = new Set(joint.colliderGroups.map((g) => g.name));
        for (const name of wanted) {
          if (already.has(name)) continue;
          const group = groupsByName.get(name);
          if (group) {
            joint.colliderGroups.push(group);
            assignedColliders++;
          } else {
            missingGroupWarnings.add(name);
          }
        }
      }

      // 2. Scale motion strength relative to the model original - this is the
      // config lever for "moves, but not enough" (dragForceMul < 1 = less
      // damping = longer visible residual sway).
      if (catCfg.stiffnessMul != null) joint.settings.stiffness = base.stiffness * catCfg.stiffnessMul;
      if (catCfg.dragForceMul != null) joint.settings.dragForce = base.dragForce * catCfg.dragForceMul;
      if (catCfg.gravityPower != null) joint.settings.gravityPower = catCfg.gravityPower;
      if (catCfg.hitRadiusMul != null) joint.settings.hitRadius = base.hitRadius * catCfg.hitRadiusMul;

      tunedJoints++;
    }

    for (const name of missingGroupWarnings) {
      logger.warn(
        `Collider group '${name}' not found in the model - check the config entry (maybe a different rig/model is loaded).`,
      );
    }
    logger.info(
      `SpringBone physics applied: ${assignedColliders} collider assignment(s) added, ${tunedJoints} joints tuned.`,
    );
  }
}
