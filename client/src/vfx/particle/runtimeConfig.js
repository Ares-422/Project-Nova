// src/vfx/particle/runtimeConfig.js
//
// 1:1 port from animama (avatar/particle-vfx/runtimeConfig.ts, read direction
// only). Decodes the runtime defaults stored in the descriptor
// (`runtime_defaults.slots.particle_vfx`) into catalog fields.

import {
  createDefaultParticleVFXTransform,
  isParticleVFXAnchor,
  normalizeParticleVFXTransform,
} from './runtime.js';

/** Decodes stored runtime defaults uniformly for playback. */
export function parseParticleVFXRuntimeConfig(config, fallback) {
  const transform = normalizeParticleVFXTransform(
    recordValue(config.transform)
      ? {
          offset: axisValue(config.transform, 'offset'),
          rotation: axisValue(config.transform, 'rotation'),
          scale: axisValue(config.transform, 'scale'),
          depthOffset: finiteNumber(recordValue(config.transform)?.depth_offset),
        }
      : undefined,
  );
  const shapeAutoFit =
    particleShapeAutoFit(config.shape_auto_fit) ?? fallback?.shapeAutoFit;
  return {
    defaultAnchor: isParticleVFXAnchor(config.anchor)
      ? config.anchor
      : (fallback?.defaultAnchor ?? 'root'),
    defaultDurationSec:
      positiveNumber(config.duration_seconds) ??
      fallback?.defaultDurationSec ??
      1,
    defaultFollowAnchor:
      typeof config.follow_anchor === 'boolean'
        ? config.follow_anchor
        : (fallback?.defaultFollowAnchor ?? true),
    defaultTransform: recordValue(config.transform)
      ? transform
      : (fallback?.defaultTransform ?? createDefaultParticleVFXTransform()),
    preloadTier:
      config.preload_tier === 'tier_a'
        ? 'tierA'
        : config.preload_tier === 'tier_b'
          ? 'tierB'
          : config.preload_tier === 'none'
            ? 'none'
            : (fallback?.preloadTier ?? 'none'),
    performanceBudget: {
      maxDurationSec: Math.min(
        30,
        positiveNumber(config.max_duration_seconds) ??
          Math.max(
            positiveNumber(config.duration_seconds) ?? 30,
            fallback?.performanceBudget.maxDurationSec ?? 0,
          ),
      ),
      maxParticles: Math.min(
        512,
        positiveInteger(config.max_particles) ??
          fallback?.performanceBudget.maxParticles ??
          512,
      ),
      loopingAllowed:
        typeof config.looping_allowed === 'boolean'
          ? config.looping_allowed
          : (fallback?.performanceBudget.loopingAllowed ?? true),
      canCoexist:
        typeof config.can_coexist === 'boolean'
          ? config.can_coexist
          : (fallback?.performanceBudget.canCoexist ?? true),
    },
    ...(shapeAutoFit ? { shapeAutoFit } : {}),
  };
}

function recordValue(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;
}

function axisValue(value, key) {
  const axis = recordValue(recordValue(value)?.[key]);
  return axis
    ? {
        x: finiteNumber(axis.x),
        y: finiteNumber(axis.y),
        z: finiteNumber(axis.z),
      }
    : undefined;
}

function particleShapeAutoFit(value) {
  const raw = recordValue(value);
  if (raw?.kind !== 'avatar_bounds_rectangle') return undefined;
  const dimensions = (input) => {
    const candidate = recordValue(input);
    if (!candidate) return undefined;
    const width = finiteNumber(candidate.width);
    const height = finiteNumber(candidate.height);
    return width === undefined && height === undefined
      ? undefined
      : {
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height }),
        };
  };
  const emitterNames = Array.isArray(raw.emitter_names)
    ? raw.emitter_names.filter(
        (name) => typeof name === 'string' && name.length > 0,
      )
    : undefined;
  return {
    kind: 'avatarBoundsRectangle',
    ...(dimensions(raw.padding) ? { padding: dimensions(raw.padding) } : {}),
    ...(dimensions(raw.min_size) ? { minSize: dimensions(raw.min_size) } : {}),
    ...(dimensions(raw.max_size) ? { maxSize: dimensions(raw.max_size) } : {}),
    ...(emitterNames?.length ? { emitterNames } : {}),
  };
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function positiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function positiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : null;
}
