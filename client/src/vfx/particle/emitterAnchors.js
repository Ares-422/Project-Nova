// src/vfx/particle/emitterAnchors.js
//
// 1:1 port from animama (avatar/particle-vfx/emitterAnchors.ts). Binds each
// particle emitter to its authored point and re-places it as needed through the
// landmarks of a big-headed avatar.
//
// The client takes the `vrm` instead of an `Avatar` object.

import { Group, Vector3 } from 'three';

import {
  isParticleVFXAnchor,
  placeParticleVFXOffset,
  placesParticleVFXOnBody,
  resolveParticleVFXAnchorLocalPosition,
} from './runtime.js';

/** Keeps the authored offset of an emitter root separate from the effect placement. */
export function createParticleVFXEffectContainer(object) {
  if (object.type !== 'ParticleEmitter') return object;
  const container = new Group();
  container.add(object);
  return container;
}

/** Captures authored offsets before a runtime anchor adjustment is applied. */
export function createParticleVFXEmitterAnchorBindings(object) {
  const emitters = [];
  object.traverse((child) => {
    if (child.type !== 'ParticleEmitter') return;
    const anchor = child.userData.animamaParticleAnchor;
    if (anchor !== undefined && !isParticleVFXAnchor(anchor)) {
      throw new Error(
        `Particle emitter "${child.name || child.uuid}" has unsupported anchor "${String(anchor)}".`,
      );
    }
    emitters.push({
      object: child,
      anchor: isParticleVFXAnchor(anchor) ? anchor : null,
      authoredPosition: child.position.clone(),
      targetWorldPosition: new Vector3(),
    });
  });
  return { object, emitters };
}

/**
 * Places each emitter where its authored point lands on a big-headed avatar
 * (placeParticleVFXOffset), instead of where the effect's single scale puts it,
 * and keeps that as the authored position for anchor updates. Call once, after
 * the effect container is placed.
 */
export function placeParticleVFXEmittersOnBody(args) {
  const { bindings, proportions, defaultAnchor, scale } = args;
  const frame = bindings.object.parent;
  if (
    !frame ||
    !(scale > 0) ||
    ![defaultAnchor, ...bindings.emitters.map((emitter) => emitter.anchor)].some(
      (anchor) => anchor && placesParticleVFXOnBody(proportions, anchor),
    )
  ) {
    return;
  }
  // In the avatar frame (the container's parent): the container stands at its
  // anchor plus `placedOffset`, and each emitter `scale` times its authored
  // distance from the container.
  bindings.object.updateWorldMatrix(true, true);
  const origin = bindings.object.position;
  const toFrame = frame.matrixWorld.clone().invert();
  for (const emitter of bindings.emitters) {
    const authored = emitter.object
      .getWorldPosition(new Vector3())
      .applyMatrix4(toFrame)
      .sub(origin)
      .divideScalar(scale);
    const placed = placeParticleVFXOffset(
      proportions,
      emitter.anchor ?? defaultAnchor,
      {
        x: args.authoredOffset.x + authored.x,
        y: args.authoredOffset.y + authored.y,
        z: args.authoredOffset.z + authored.z,
      },
    );
    emitter.targetWorldPosition
      .set(
        origin.x + placed.x - args.placedOffset.x,
        origin.y + placed.y - args.placedOffset.y,
        origin.z + placed.z - args.placedOffset.z,
      )
      .applyMatrix4(frame.matrixWorld);
  }
  // Object3D traversal is parent-first, so each parent's final matrix is ready.
  for (const emitter of bindings.emitters) {
    const parent = emitter.object.parent;
    emitter.object.position.copy(
      parent
        ? parent.worldToLocal(emitter.targetWorldPosition.clone())
        : emitter.targetWorldPosition,
    );
    emitter.object.updateWorldMatrix(false, true);
    emitter.authoredPosition.copy(emitter.object.position);
  }
}

/**
 * Replaces only each emitter's anchor contribution and keeps authored parent
 * transforms and offsets. Two passes prevent nested emitters from inheriting an
 * ancestor's override, and resetting the offsets prevents frame-to-frame drift.
 */
export function updateParticleVFXEmitterAnchors(args) {
  const { bindings, vrm, defaultAnchor } = args;
  if (!vrm || !bindings.emitters.some((emitter) => emitter.anchor)) return [];
  const base = resolveParticleVFXAnchorLocalPosition({
    vrm,
    anchor: defaultAnchor,
  });
  if (!base) return [];
  const warnings = [];
  const anchors = new Map();
  const container = bindings.object.parent;
  container?.updateWorldMatrix(true, false);
  const containerOrigin =
    container?.getWorldPosition(new Vector3()) ?? new Vector3();
  for (const emitter of bindings.emitters) {
    emitter.object.position.copy(emitter.authoredPosition);
  }
  bindings.object.updateWorldMatrix(true, true);
  for (const emitter of bindings.emitters) {
    emitter.object.getWorldPosition(emitter.targetWorldPosition);
    if (!emitter.anchor || emitter.anchor === defaultAnchor) continue;
    let delta = anchors.get(emitter.anchor);
    if (!delta) {
      const resolved = resolveParticleVFXAnchorLocalPosition({
        vrm,
        anchor: emitter.anchor,
      });
      if (!resolved) continue;
      if (resolved.warning) warnings.push(resolved.warning);
      delta = new Vector3(
        resolved.position.x - base.position.x,
        resolved.position.y - base.position.y,
        resolved.position.z - base.position.z,
      );
      // Anchor deltas are avatar-local distances; parent scale/rotation must be
      // applied exactly once.
      if (container) delta = container.localToWorld(delta).sub(containerOrigin);
      anchors.set(emitter.anchor, delta);
    }
    emitter.targetWorldPosition.add(delta);
  }
  // Object3D traversal is parent-first.
  for (const emitter of bindings.emitters) {
    const parent = emitter.object.parent;
    emitter.object.position.copy(
      parent
        ? parent.worldToLocal(emitter.targetWorldPosition.clone())
        : emitter.targetWorldPosition,
    );
    emitter.object.updateWorldMatrix(false, true);
  }
  return warnings;
}
