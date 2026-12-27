// src/vfx/avatar/mediaProvider.js
//
// Shim for animama's `@/lib/runtime-content/AnimaRuntimeMediaCatalog`. The
// client only needs the empty provider as default; the actual catalog is
// passed in when the controller is created.

export const EMPTY_RUNTIME_MEDIA_PROVIDER = {
  listParticleVFX: () => [],
  getParticlePreloadIds: () => [],
  resolveParticleVFX: async () => null,
  listAvatarVFX: () => [],
  resolveAvatarVFX: () => null,
  loadAvatarVFX: async () => null,
  listSceneVFX: () => [],
  resolveSceneVFX: () => null,
  loadSceneVFX: async () => null,
  listAudio: () => [],
  resolveAudio: async () => null,
};
