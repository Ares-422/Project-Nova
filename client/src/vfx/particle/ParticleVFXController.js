// src/vfx/particle/ParticleVFXController.js
//
// 1:1 port from animama (avatar/particle-vfx/ParticleVFXController.ts), without
// React/TypeScript. Host for avatar-bound three.quarks particle effects.
//
// Deliberately pure Three.js: the app owns the lifecycle, and active particle
// objects live under `vrm.scene`, so existing avatar transform controls move
// them along. Their root is rotated into the avatar frame
// (alignParticleVFXRootToAvatar), so effects are aligned the same on VRM 0 and
// VRM 1.
//
// Compared to the reference: the catalog is passed in directly and resolved by
// id, instead of via a media provider.

import * as THREE from 'three';

import { measureAvatarProportions } from './avatarProportions.js';
import {
  applyParticleVFXRectangleShapeAutoFit,
  PARTICLE_VFX_ROOT_OBJECT_NAME,
  resolveParticleVFXAvatarBoundsRectangleFit,
} from './autoFit.js';
import {
  createParticleVFXEffectContainer,
  createParticleVFXEmitterAnchorBindings,
  placeParticleVFXEmittersOnBody,
  updateParticleVFXEmitterAnchors,
} from './emitterAnchors.js';
import { createParticleVFXBatchedRenderer } from './batchedRenderer.js';
import { cloneParticleVFXPrefab } from './quarksClone.js';
import {
  alignParticleVFXRootToAvatar,
  cloneParticleVFXTransform,
  getParticleVFXCombinedOffset,
  mergeParticleVFXTransform,
  particleVFXPlacementScale,
  placeParticleVFXTransform,
  resolveParticleVFXAnchorLocalPosition,
} from './runtime.js';

const MAX_WARNING_COUNT = 8;
const MAX_ACTIVE_PARTICLE_EFFECTS = 4;
const MAX_ACTIVE_PARTICLES = 512;
/** The longest particles of a stopped effect may linger. */
const FINISH_MAX_SEC = 3;

export class ParticleVFXController {
  constructor(vrmController, catalog = []) {
    this._vrmController = vrmController;
    this._vrm = vrmController?.vrm ?? null;
    this._catalog = catalog;
    this._catalogById = new Map(catalog.map((entry) => [entry.id, entry]));

    // Parent of every active effect. Its rotation belongs to
    // alignParticleVFXRootToAvatar (the avatar frame); do not reset it.
    this._root = new THREE.Group();
    this._prefabPromises = new Map();
    this._loadedPrefabs = new Map();
    this._loadedEffectIds = new Set();
    this._activeInstances = new Map();
    /** Stopped effects whose particles live out their life (clearEffect with `finish`). */
    this._finishingInstances = new Map();
    this._emitterAnchors = new Map();
    this._requestVersions = new Map();
    this._pendingAppliedIds = new Set();
    this._pendingReservations = new Map();
    this._quarksPromise = null;
    this._quarks = null;
    this._batchRenderer = null;
    this._warnings = [];
    this._lastError = null;
    this._isDisposed = false;

    this._root.name = PARTICLE_VFX_ROOT_OBJECT_NAME;
    this._root.userData.animamaParticleVFXRoot = true;
    this._root.matrixAutoUpdate = true;
    alignParticleVFXRootToAvatar(this._root, this._vrm);
    this._vrm?.scene?.add(this._root);
    this._snapshot = this._createSnapshot();
  }

  getCatalog() {
    return this._catalog;
  }

  getSnapshot() {
    return this._snapshot;
  }

  /** Convenient debug entry: plays a catalog effect with its defaults. */
  play(effectId) {
    return this.playEffect({ effectId });
  }

  /** Convenient debug entry: stops an effect (particles briefly live out). */
  stop(effectId) {
    return this.clearEffect(effectId, { finish: true });
  }

  /** Convenient debug entry: stops all effects immediately. */
  stopAll() {
    this.clearAll();
  }

  async preloadEffect(effectId) {
    if (this._isDisposed) return false;

    const effect = this._resolveEffect(effectId);
    if (!effect) {
      this._pushWarning(`Unknown particle VFX effect "${effectId}".`);
      return false;
    }

    try {
      await this._loadPrefab(effect.id, effect.assetPath);
      if (this._isDisposed) return false;
      this._lastError = null;
      this._emit();
      return true;
    } catch (error) {
      if (this._isDisposed) return false;
      this._lastError = error instanceof Error ? error.message : String(error);
      this._pushWarning(
        `Particle VFX "${effect.id}" failed to preload: ${this._lastError}`,
      );
      return false;
    }
  }

  async preloadCatalogTier(preloadTier, options = {}) {
    if (this._isDisposed) {
      return { requestedCount: 0, loadedCount: 0, failedCount: 0 };
    }

    const effectIds = this._catalog
      .filter((entry) => entry.preloadTier === preloadTier)
      .map((entry) => entry.id);
    const concurrency = Math.max(1, Math.floor(options.concurrency ?? 2));
    let loadedCount = 0;
    let failedCount = 0;
    let index = 0;

    const workers = Array.from(
      { length: Math.min(concurrency, effectIds.length) },
      async () => {
        while (index < effectIds.length && !this._isDisposed) {
          const effectId = effectIds[index];
          index += 1;
          if (await this.preloadEffect(effectId)) {
            loadedCount += 1;
          } else {
            failedCount += 1;
          }
        }
      },
    );

    await Promise.all(workers);
    return {
      requestedCount: effectIds.length,
      loadedCount,
      failedCount,
    };
  }

  async playEffect(request) {
    if (this._isDisposed || request.signal?.aborted) return false;

    const effect = this._resolveEffect(request.effectId);
    if (this._isDisposed || request.signal?.aborted) return false;
    if (!effect) {
      this._pushWarning(`Unknown particle VFX effect "${request.effectId}".`);
      return false;
    }

    const appliedId = request.appliedId?.trim() || effect.id;
    const lifetimeRequest = request.lifetime;
    let lifetime;
    let durationWasCapped = false;
    if (lifetimeRequest?.kind === 'manual') {
      if (!effect.performanceBudget.loopingAllowed) {
        this._pushWarning(
          `Particle VFX "${effect.id}" cannot use manual lifetime because its catalog budget does not allow looping.`,
        );
        return false;
      }
      lifetime = { kind: 'manual' };
    } else {
      const requestedDurationSec =
        lifetimeRequest?.kind === 'duration' &&
        typeof lifetimeRequest.durationSec === 'number' &&
        Number.isFinite(lifetimeRequest.durationSec)
          ? Math.max(0.05, lifetimeRequest.durationSec)
          : typeof request.durationSec === 'number' &&
              Number.isFinite(request.durationSec)
            ? Math.max(0.05, request.durationSec)
            : effect.defaultDurationSec;
      const durationSec = Math.max(
        0.05,
        Math.min(requestedDurationSec, effect.performanceBudget.maxDurationSec),
      );
      lifetime = { kind: 'duration', durationSec };
      durationWasCapped = durationSec < requestedDurationSec;
    }

    const otherActiveInstances = Array.from(
      this._activeInstances.entries(),
    ).flatMap(([activeId, instance]) =>
      activeId === appliedId ? [] : [instance],
    );
    const otherPendingReservations = Array.from(
      this._pendingReservations.entries(),
    ).flatMap(([pendingId, reservation]) =>
      pendingId === appliedId ? [] : [reservation],
    );
    const hasExclusiveEffect = [
      ...otherActiveInstances.map(
        (instance) => instance.effect.performanceBudget,
      ),
      ...otherPendingReservations,
    ].some((budget) => !budget.canCoexist);
    const clearsConflicts =
      !effect.performanceBudget.canCoexist || hasExclusiveEffect;
    if (clearsConflicts) {
      this.clearAll();
    } else if (
      otherActiveInstances.length + otherPendingReservations.length >=
      MAX_ACTIVE_PARTICLE_EFFECTS
    ) {
      this._pushWarning('Particle VFX concurrency limit reached.');
      return false;
    }
    const activeParticleBudget = clearsConflicts
      ? 0
      : [
          ...otherActiveInstances.map(
            (instance) => instance.effect.performanceBudget,
          ),
          ...otherPendingReservations,
        ].reduce((total, budget) => total + budget.maxParticles, 0);
    if (
      activeParticleBudget + effect.performanceBudget.maxParticles >
      MAX_ACTIVE_PARTICLES
    ) {
      this._pushWarning('Particle VFX active-particle budget reached.');
      return false;
    }
    const anchor = request.anchor ?? effect.defaultAnchor;
    const transform = mergeParticleVFXTransform(
      effect.defaultTransform,
      request.transform,
    );
    // Authored on the included avatars; placed proportionally to this one.
    const proportions = measureAvatarProportions(this._vrm);
    const placement = placeParticleVFXTransform(transform, proportions, anchor);
    const fallbackResolvedAnchor = this._resolveAnchor(anchor, placement);
    if (!fallbackResolvedAnchor) {
      this._pushWarning(`Particle VFX "${effect.id}" could not resolve a host.`);
      return false;
    }
    const autoFitResult = resolveParticleVFXAvatarBoundsRectangleFit({
      vrm: this._vrm,
      transform: placement,
      shapeAutoFit: effect.shapeAutoFit,
    });
    if (autoFitResult.warning) {
      this._pushWarning(`Particle VFX "${effect.id}": ${autoFitResult.warning}`);
    }

    this.clearEffect(appliedId);
    const requestVersion = this._bumpRequestVersion(appliedId);
    this._pendingAppliedIds.add(appliedId);
    this._pendingReservations.set(appliedId, {
      canCoexist: effect.performanceBudget.canCoexist,
      maxParticles: effect.performanceBudget.maxParticles,
    });

    let object = null;
    try {
      const quarks = await this._ensureQuarks();
      const batchRenderer = this._batchRenderer;
      if (
        !batchRenderer ||
        request.signal?.aborted ||
        !this._isCurrentRequest(appliedId, requestVersion)
      ) {
        return false;
      }

      const prefab = await this._loadPrefab(effect.id, effect.assetPath);
      if (
        request.signal?.aborted ||
        !this._isCurrentRequest(appliedId, requestVersion)
      ) {
        return false;
      }

      object = createParticleVFXEffectContainer(cloneParticleVFXPrefab(prefab));
      object.name = `ParticleVFX:${effect.id}:${appliedId}`;
      object.frustumCulled = false;
      object.traverse((child) => {
        child.frustumCulled = false;
      });
      const resolvedAnchor = fallbackResolvedAnchor;
      const autoFitPlacement = autoFitResult.fit;
      if (autoFitPlacement) {
        const patchedCount = applyParticleVFXRectangleShapeAutoFit({
          object,
          shapeAutoFit: effect.shapeAutoFit,
          width: autoFitPlacement.width,
          height: autoFitPlacement.height,
        });
        if (patchedCount === 0) {
          this._pushWarning(
            `Particle VFX "${effect.id}" requested avatar-bounds rectangle auto-fit, but no matching rectangle emitters were found; using anchor placement.`,
          );
        }
      }
      const emitterAnchors = createParticleVFXEmitterAnchorBindings(object);
      applyInitialInstanceTransform(object, resolvedAnchor, placement);
      this._root.add(object);
      placeParticleVFXEmittersOnBody({
        bindings: emitterAnchors,
        proportions,
        defaultAnchor: anchor,
        authoredOffset: getParticleVFXCombinedOffset(transform),
        placedOffset: getParticleVFXCombinedOffset(placement),
        scale: particleVFXPlacementScale(proportions, anchor),
      });
      for (const warning of updateParticleVFXEmitterAnchors({
        bindings: emitterAnchors,
        vrm: this._vrm,
        defaultAnchor: anchor,
      })) {
        this._pushWarning(warning);
      }

      quarks.QuarksUtil.addToBatchRenderer(object, batchRenderer);
      quarks.QuarksUtil.setAutoDestroy(object, false);
      quarks.QuarksUtil.play(object);

      const usesWorldSpace = this._usesWorldSpaceParticleSystems(object);
      const requestedFollowAnchor =
        request.followAnchor ?? effect.defaultFollowAnchor;
      const followAnchor = requestedFollowAnchor && !usesWorldSpace;
      this._emitterAnchors.set(appliedId, emitterAnchors);
      this._activeInstances.set(appliedId, {
        appliedId,
        ownerId: request.ownerId ?? null,
        effect,
        anchor,
        lifetime,
        durationSec: lifetime.kind === 'duration' ? lifetime.durationSec : null,
        elapsedSec: 0,
        transform,
        placement,
        followAnchor,
        usesWorldSpace,
        object,
        resolvedAnchor,
      });
      this._lastError = null;
      if (resolvedAnchor.warning) {
        this._pushWarning(resolvedAnchor.warning);
      }
      if (usesWorldSpace && requestedFollowAnchor) {
        this._pushWarning(
          `Particle VFX "${effect.id}" uses world-space emitters, so continuous anchor follow is disabled for this instance.`,
        );
      }
      if (durationWasCapped) {
        const durationSec =
          lifetime.kind === 'duration' ? lifetime.durationSec : 0;
        this._pushWarning(
          `Particle VFX "${effect.id}" duration was capped at ${durationSec.toFixed(2)}s by its catalog budget.`,
        );
      }
      if (
        !resolvedAnchor.warning &&
        (!usesWorldSpace || !requestedFollowAnchor) &&
        !durationWasCapped
      ) {
        this._emit();
      }
      return true;
    } catch (error) {
      if (object) {
        this._safeRemoveObject(object);
      }
      if (
        request.signal?.aborted ||
        !this._isCurrentRequest(appliedId, requestVersion)
      ) {
        return false;
      }
      this._lastError = error instanceof Error ? error.message : String(error);
      this._pushWarning(
        `Particle VFX "${effect.id}" failed to play: ${this._lastError}`,
      );
      return false;
    } finally {
      if (this._requestVersions.get(appliedId) === requestVersion) {
        this._pendingAppliedIds.delete(appliedId);
        this._pendingReservations.delete(appliedId);
      }
    }
  }

  /**
   * Stops the effect `appliedId`. With `finish` it stops emitting and its
   * particles live out their life (at most FINISH_MAX_SEC) before it is removed.
   * Without `finish` everything goes immediately.
   */
  clearEffect(appliedId, options = {}) {
    if (this._isDisposed) return false;
    this._bumpRequestVersion(appliedId);
    this._pendingAppliedIds.delete(appliedId);
    this._pendingReservations.delete(appliedId);
    const removedFinishing =
      !options.finish && this._removeFinishingInstance(appliedId);
    const instance = this._activeInstances.get(appliedId);
    if (!instance) {
      if (removedFinishing) this._emit();
      return false;
    }

    this._activeInstances.delete(appliedId);
    if (!options.finish || !this._beginFinishing(instance)) {
      this._removeInstance(instance);
    }
    this._emit();
    return true;
  }

  clearAll() {
    if (this._isDisposed) return;
    for (const appliedId of this._pendingAppliedIds) {
      this._bumpRequestVersion(appliedId);
    }
    this._pendingAppliedIds.clear();
    this._pendingReservations.clear();
    for (const instance of this._activeInstances.values()) {
      this._removeInstance(instance);
    }
    this._activeInstances.clear();
    for (const appliedId of Array.from(this._finishingInstances.keys())) {
      this._removeFinishingInstance(appliedId);
    }
    this._emit();
  }

  /** Removes now the particles of every fading effect (resets and previews). */
  clearFinishingEffects() {
    if (this._isDisposed || this._finishingInstances.size === 0) return;
    for (const appliedId of Array.from(this._finishingInstances.keys())) {
      this._removeFinishingInstance(appliedId);
    }
    this._emit();
  }

  update(deltaSec) {
    if (this._isDisposed || !Number.isFinite(deltaSec) || deltaSec < 0) return;

    const expiredIds = [];
    for (const instance of this._activeInstances.values()) {
      instance.elapsedSec += deltaSec;
      if (instance.followAnchor) {
        const resolvedAnchor = this._resolveAnchor(
          instance.anchor,
          instance.placement,
        );
        if (resolvedAnchor) {
          instance.resolvedAnchor = resolvedAnchor;
          applyInstancePosition(instance.object, resolvedAnchor);
          const bindings = this._emitterAnchors.get(instance.appliedId);
          if (bindings) {
            updateParticleVFXEmitterAnchors({
              bindings,
              vrm: this._vrm,
              defaultAnchor: instance.anchor,
            });
          }
        }
      }
      if (
        instance.lifetime.kind === 'duration' &&
        instance.elapsedSec >= instance.lifetime.durationSec
      ) {
        expiredIds.push(instance.appliedId);
      }
    }

    this._batchRenderer?.update(deltaSec);

    const wasFinishing = this._finishingInstances.size > 0;
    for (const [appliedId, finishing] of Array.from(this._finishingInstances)) {
      finishing.elapsedSec += deltaSec;
      if (
        finishing.elapsedSec >= FINISH_MAX_SEC ||
        this._countLiveParticles(finishing.instance) === 0
      ) {
        this._removeFinishingInstance(appliedId);
      }
    }
    // A timed effect that has finished its run lets its last particles fade out.
    for (const appliedId of expiredIds) {
      this.clearEffect(appliedId, { finish: true });
    }
    if (
      this._activeInstances.size > 0 ||
      expiredIds.length > 0 ||
      wasFinishing
    ) {
      this._emit();
    }
  }

  dispose() {
    if (this._isDisposed) return;
    this.clearAll();
    this._isDisposed = true;
    this._disposeBatchRenderer();
    this._disposeLoadedPrefabs();
    this._root.parent?.remove(this._root);
    this._prefabPromises.clear();
    this._loadedPrefabs.clear();
    this._loadedEffectIds.clear();
    this._requestVersions.clear();
    this._pendingAppliedIds.clear();
    this._pendingReservations.clear();
    this._warnings = [];
    this._lastError = null;
    this._snapshot = this._createSnapshot();
  }

  _resolveEffect(effectId) {
    return this._catalogById.get(effectId) ?? null;
  }

  _bumpRequestVersion(appliedId) {
    const nextVersion = (this._requestVersions.get(appliedId) ?? 0) + 1;
    this._requestVersions.set(appliedId, nextVersion);
    return nextVersion;
  }

  _isCurrentRequest(appliedId, version) {
    return !this._isDisposed && this._requestVersions.get(appliedId) === version;
  }

  async _ensureQuarks() {
    if (this._quarks) return this._quarks;
    if (!this._quarksPromise) {
      this._quarksPromise = import('three.quarks');
    }
    const quarks = await this._quarksPromise;
    this._quarks = quarks;
    if (this._isDisposed) return quarks;
    if (!this._batchRenderer) {
      this._batchRenderer = createParticleVFXBatchedRenderer(quarks);
      this._batchRenderer.name = 'AnimamaParticleVFXBatchedRenderer';
      this._root.add(this._batchRenderer);
    }
    return quarks;
  }

  _loadPrefab(effectId, assetPath) {
    const existing = this._prefabPromises.get(effectId);
    if (existing) return existing;

    const promise = this._ensureQuarks()
      .then(
        (quarks) =>
          new Promise((resolve, reject) => {
            const loader = new quarks.QuarksLoader();
            loader.load(
              assetPath,
              (object) => {
                object.name = object.name || `ParticleVFXPrefab:${effectId}`;
                if (this._isDisposed) {
                  this._disposePrefabParticleSystemResources(object);
                  disposeObjectTree(object);
                  resolve(object);
                  return;
                }
                this._loadedPrefabs.set(effectId, object);
                this._loadedEffectIds.add(effectId);
                this._emit();
                resolve(object);
              },
              undefined,
              (error) => {
                reject(error);
              },
            );
          }),
      )
      .catch((error) => {
        this._prefabPromises.delete(effectId);
        throw error;
      });
    this._prefabPromises.set(effectId, promise);
    return promise;
  }

  _resolveAnchor(anchor, transform) {
    return resolveParticleVFXAnchorLocalPosition({
      vrm: this._vrm,
      anchor,
      transform,
    });
  }

  /**
   * Stops emitting for `instance` and keeps it in `_finishingInstances`. False
   * if it has no live particles (or quarks cannot end emitting).
   */
  _beginFinishing(instance) {
    const quarks = this._quarks;
    if (!quarks || this._countLiveParticles(instance) === 0) return false;
    try {
      // endEmit stops emitting over time; a looping system restarts its bursts
      // every cycle, so it also stops the looping.
      for (const system of this._collectParticleSystems(instance.object)) {
        system.looping = false;
      }
      quarks.QuarksUtil.endEmit(instance.object);
    } catch {
      return false;
    }
    // It stays where it was stopped: its anchors no longer follow the avatar.
    this._emitterAnchors.delete(instance.appliedId);
    this._finishingInstances.set(instance.appliedId, {
      instance,
      elapsedSec: 0,
    });
    return true;
  }

  _countLiveParticles(instance) {
    return this._collectParticleSystems(instance.object).reduce(
      (total, system) => total + (system.particleNum ?? 0),
      0,
    );
  }

  /** Removes now the particles of a fading effect; false if none had this id. */
  _removeFinishingInstance(appliedId) {
    const finishing = this._finishingInstances.get(appliedId);
    if (!finishing) return false;
    this._finishingInstances.delete(appliedId);
    this._safeRemoveObject(finishing.instance.object);
    return true;
  }

  _removeInstance(instance) {
    this._emitterAnchors.delete(instance.appliedId);
    this._safeRemoveObject(instance.object);
  }

  _safeRemoveObject(object) {
    try {
      this._removeObject(object);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this._pushWarning(`Particle VFX cleanup failed: ${message}`);
    }
  }

  _removeObject(object) {
    const quarks = this._quarks;
    if (quarks) {
      try {
        quarks.QuarksUtil.stop(object);
      } catch {
        // Continue cleanup even if a faulty effect cannot be stopped cleanly.
      }
      for (const system of this._collectParticleSystems(object)) {
        if (typeof system.dispose === 'function') {
          system.dispose();
        } else {
          this._batchRenderer?.deleteSystem(system);
        }
      }
    }
    object.parent?.remove(object);
  }

  _collectParticleSystems(object) {
    const quarks = this._quarks;
    if (!quarks) return [];

    const systems = new Set();
    quarks.QuarksUtil.runOnAllParticleEmitters(object, (emitter) => {
      systems.add(emitter.system);
    });
    return Array.from(systems);
  }

  _usesWorldSpaceParticleSystems(object) {
    return this._collectParticleSystems(object).some(
      (system) => system.worldSpace === true,
    );
  }

  _disposeBatchRenderer() {
    const batchRenderer = this._batchRenderer;
    if (!batchRenderer) return;

    const batches = batchRenderer.batches ?? [];
    for (const batch of batches) {
      try {
        batch.dispose?.();
      } catch {
        // Disposing of the avatar should continue even if a single batch fails.
      }
      disposeMaterial(batch.material);
      batch.parent?.remove(batch);
    }
    batchRenderer.parent?.remove(batchRenderer);
    this._batchRenderer = null;
  }

  _disposeLoadedPrefabs() {
    for (const prefab of this._loadedPrefabs.values()) {
      this._disposePrefabParticleSystemResources(prefab);
      disposeObjectTree(prefab);
    }
  }

  _disposePrefabParticleSystemResources(prefab) {
    const systems = this._collectParticleSystems(prefab);
    const geometries = new Set();
    const materials = new Set();

    for (const system of systems) {
      if (system.instancingGeometry) geometries.add(system.instancingGeometry);
      collectMaterials(system.material, materials);
      system.dispose?.();
    }
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const material of materials) {
      disposeMaterial(material);
    }
  }

  _createSnapshot() {
    const activeInstances = Array.from(this._activeInstances.values())
      .map((instance) => ({
        appliedId: instance.appliedId,
        ownerId: instance.ownerId,
        effectId: instance.effect.id,
        effectLabel: instance.effect.label,
        assetPath: instance.effect.assetPath,
        anchor: instance.anchor,
        resolvedAnchor: instance.resolvedAnchor.resolvedAnchor,
        boneName: instance.resolvedAnchor.boneName,
        lifetime: { ...instance.lifetime },
        durationSec: instance.durationSec,
        elapsedSec: instance.elapsedSec,
        followAnchor: instance.followAnchor,
        usesWorldSpace: instance.usesWorldSpace,
        transform: cloneParticleVFXTransform(instance.transform),
      }))
      .sort((left, right) => left.appliedId.localeCompare(right.appliedId));

    return {
      catalog: this._catalog,
      activeInstances,
      activeCount: activeInstances.length,
      finishingCount: this._finishingInstances.size,
      loadedEffectIds: Array.from(this._loadedEffectIds).sort(),
      loadedCount: this._loadedEffectIds.size,
      warnings: [...this._warnings],
      lastError: this._lastError,
    };
  }

  _pushWarning(message) {
    const trimmed = message.trim();
    if (!trimmed) return;
    this._warnings = Array.from(new Set([...this._warnings, trimmed])).slice(
      -MAX_WARNING_COUNT,
    );
    this._emit();
  }

  _emit() {
    this._snapshot = this._createSnapshot();
  }
}

function disposeObjectTree(object) {
  const geometries = new Set();
  const materials = new Set();

  object.traverse((child) => {
    const maybeGeometry = child.geometry;
    if (maybeGeometry) geometries.add(maybeGeometry);

    collectMaterials(child.material, materials);
  });

  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    disposeMaterial(material);
  }
}

function collectMaterials(material, materials) {
  if (!material) return;
  if (Array.isArray(material)) {
    for (const item of material) materials.add(item);
    return;
  }
  materials.add(material);
}

function disposeMaterial(material) {
  if (!material) return;
  const materials = Array.isArray(material) ? material : [material];
  const textures = new Set();

  for (const item of materials) {
    for (const value of Object.values(item)) {
      if (value instanceof THREE.Texture) {
        textures.add(value);
      } else {
        const maybeTexture = value;
        if (
          maybeTexture?.isTexture &&
          typeof maybeTexture.dispose === 'function'
        ) {
          textures.add(maybeTexture);
        }
      }
    }
    item.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
  }
}

function applyInitialInstanceTransform(object, resolvedAnchor, transform) {
  applyInstancePosition(object, resolvedAnchor);
  object.rotation.set(
    object.rotation.x + transform.rotation.x,
    object.rotation.y + transform.rotation.y,
    object.rotation.z + transform.rotation.z,
  );
  object.scale.set(transform.scale.x, transform.scale.y, transform.scale.z);
  object.updateMatrixWorld(true);
}

function applyInstancePosition(object, resolvedAnchor) {
  object.position.set(
    resolvedAnchor.position.x,
    resolvedAnchor.position.y,
    resolvedAnchor.position.z,
  );
  object.updateMatrixWorld(true);
}
