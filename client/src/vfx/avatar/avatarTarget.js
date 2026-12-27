// src/vfx/avatar/avatarTarget.js
//
// Adapter: builds an `Avatar`-shaped object from the client's `VRMController`,
// as the ported avatar VFX modules from animama expect. In animama the `Avatar`
// class provides all these fields itself (scene, sourceGltf, sourceKey/sourceUrl,
// facePartMap, faceLandmarks, faceTextureAnchors, getFaceLandmarksSnapshot(),
// getFaceTextureAnchorsSnapshot(), setExpression(), clearExpressionOverride()).
// The client does not know this class, so this adapter exposes the same
// surface - without React/TS.

import { AvatarFaceLandmarks } from './AvatarFaceLandmarks.js';
import { AvatarFaceTextureAnchors } from './AvatarFaceTextureAnchors.js';
import { detectAvatarFaceParts } from './faceParts.js';
import { setAvatarFaceSize } from '../particle/avatarProportions.js';

/**
 * Creates the avatar target for the avatar VFX runtime.
 * `vrmController` must be loaded (vrm + gltf present).
 */
export function createAvatarTarget(vrmController) {
  const vrm = vrmController?.vrm ?? null;
  if (!vrm) {
    throw new Error('createAvatarTarget: VRMController is not loaded.');
  }
  const sourceGltf = vrmController.gltf ?? null;
  const sourceKey = vrmController.sourceKey ?? vrmController.sourceUrl ?? 'client-avatar';
  const sourceUrl = vrmController.sourceUrl ?? sourceKey;

  const target = {
    vrm,
    scene: vrm.scene,
    sourceGltf,
    sourceKey,
    sourceUrl,
    facePartMap: null,
    faceLandmarks: null,
    faceTextureAnchors: null,
    vfxController: null,
  };

  // Face-part detection like in animama Avatar._detectFaceParts: an
  // unusual model must not make loading fail.
  try {
    target.facePartMap = detectAvatarFaceParts(vrm, sourceGltf, {
      sourceKey,
      sourceUrl,
    });
  } catch (error) {
    target.facePartMap = null;
    console.warn('[AvatarVFX] Face-part detection failed', error);
  }

  target.faceLandmarks = new AvatarFaceLandmarks(target);
  target.faceTextureAnchors = new AvatarFaceTextureAnchors(target);

  // Like animama Avatar._measureProportions: registers the measured face for the
  // proportions computation, so hover/body placement follows the face instead of
  // the head box. If the face is missing, it silently falls back to the head box.
  try {
    setAvatarFaceSize(vrm, target.faceTextureAnchors?.getFaceExtent?.() ?? null);
  } catch (error) {
    console.warn('[AvatarVFX] Proportion measurement failed', error);
  }

  target.getFaceLandmarksSnapshot = () =>
    target.faceLandmarks?.getSnapshot() ?? null;
  target.getFaceTextureAnchorsSnapshot = () =>
    target.faceTextureAnchors?.getSnapshot() ?? null;

  // The VFX controller forces a blink on `eye_hover` with forceBlink.
  // Write directly to the VRM expression manager (like animama's
  // expression override), without the CONFIG intensity limits.
  target.setExpression = (name, value) => {
    const manager = vrm.expressionManager;
    if (!manager?.getExpression?.(name)) return false;
    manager.setValue(name, Math.max(0, Math.min(1, Number(value) || 0)));
    return true;
  };
  target.clearExpressionOverride = (name) => {
    const manager = vrm.expressionManager;
    if (manager?.getExpression?.(name)) {
      manager.setValue(name, 0);
    }
  };

  return target;
}

/** Cleans up the target's face helper objects. */
export function disposeAvatarTarget(target) {
  target?.faceTextureAnchors?.dispose?.();
  target?.faceLandmarks?.dispose?.();
}
