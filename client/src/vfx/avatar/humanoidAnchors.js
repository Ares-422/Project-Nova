// src/vfx/avatar/humanoidAnchors.js
//
// Shim: the reference calls `resolveHumanoidAnchorObject(avatar, anchor)` with
// an `Avatar` object; the port in the particle folder takes the `vrm` directly.
// This wrapper accepts both, so the ported avatar modules can call
// `resolveHumanoidAnchorObject(avatar, anchor)` unchanged.

import { resolveHumanoidAnchorObject as resolveVrmAnchor } from '../particle/humanoidAnchors.js';

export function resolveHumanoidAnchorObject(avatarOrVrm, anchor) {
  const vrm = avatarOrVrm?.vrm ?? avatarOrVrm;
  return resolveVrmAnchor(vrm, anchor);
}
