// src/vfx/avatar/AvatarVFXRuntime.js
//
// Client facade for the ported avatar VFX runtime. Connects:
//   - loadAvatarVFVCatalog()  -> content provider (client/vfx/avatar)
//   - createAvatarTarget()    -> avatar adapter over the VRMController
//   - AvatarVFXController     -> animama's 1:1 runtime
//   - applyAvatarVFXEffectById()-> dispatch by effect kind
//
// Functionally matches animama's Avatar.vfxController + its scene-level calls,
// just without React/TS and testable via the debug menu.

import { createLogger } from '../../utils/helpers.js';
import { loadAvatarVFVCatalog } from './catalog.js';
import { createAvatarTarget, disposeAvatarTarget } from './avatarTarget.js';
import { AvatarVFXController } from './AvatarVFXController.js';
import { applyAvatarVFXEffectById } from './runtime.js';

const logger = createLogger('AvatarVFXRuntime', 'info');

const EMPTY_SNAPSHOT = {
  catalog: [],
  targetBindings: [],
  activeEffects: [],
  attachmentEffects: [],
  flatten: [],
  warnings: [],
  issues: [],
};

export class AvatarVFXRuntime {
  constructor(vrmController) {
    this.vrmController = vrmController;
    this.provider = null;
    this.target = null;
    this.controller = null;
    this._catalogEntries = [];
    this._initialized = false;
  }

  /**
   * Loads the catalog and builds target + controller. Needs a loaded
   * VRMController (vrm + gltf). Fails quietly: avatar VFX is optional and
   * must not prevent app startup.
   */
  async init() {
    if (this._initialized) return;
    if (!this.vrmController?.vrm) {
      logger.warn('Avatar-VFX: no loaded VRM, runtime is skipped.');
      return;
    }

    this.provider = await loadAvatarVFVCatalog().catch((error) => {
      logger.warn('Avatar-VFX catalog could not be loaded', error);
      return null;
    });
    if (!this.provider) return;

    this.target = createAvatarTarget(this.vrmController);
    this.controller = new AvatarVFXController(this.target, this.provider);
    this.target.vfxController = this.controller;

    this._catalogEntries = this.provider.listAll().map((record) => ({
      id: record.id,
      label: record.label,
      kind: record.kind,
      description: record.description,
    }));
    this._initialized = true;
    logger.info(`Avatar-VFX ready (${this._catalogEntries.length} effects).`);
  }

  isReady() {
    return this._initialized && Boolean(this.controller);
  }

  /** Catalog for the debug menu: { id, label, kind, description }. */
  getCatalog() {
    return this._catalogEntries;
  }

  getSnapshot() {
    if (!this.controller) return EMPTY_SNAPSHOT;
    return this.controller.getSnapshot();
  }

  /**
   * Plays an effect. Returns false if the effect is unknown or a required
   * face part is missing. The effect ID is used as appliedId, so the debug
   * menu has the same handle for stopping.
   */
  async play(effectId) {
    if (!this.controller) return false;
    const entry = this.provider?.resolveAvatarVFX(effectId) ?? null;
    if (!entry) {
      logger.warn(`Avatar-VFX: effect '${effectId}' not found.`);
      return false;
    }
    const applied = await applyAvatarVFXEffectById({
      avatar: this.target,
      effectId,
      appliedEffectId: effectId,
      effectEntry: entry,
    });
    if (!applied) return false;
    const snapshot = this.controller.getSnapshot();
    return [...snapshot.activeEffects, ...snapshot.attachmentEffects]
      .some((effect) => effect.appliedEffectId === effectId);
  }

  stop(appliedEffectId) {
    this.controller?.removeEffect(appliedEffectId);
  }

  stopAll() {
    this.controller?.clearAllEffects();
  }

  update(delta) {
    this.controller?.update(delta);
  }

  dispose() {
    this.controller?.dispose();
    disposeAvatarTarget(this.target);
    this.controller = null;
    this.target = null;
    this.provider = null;
    this._catalogEntries = [];
    this._initialized = false;
  }
}
