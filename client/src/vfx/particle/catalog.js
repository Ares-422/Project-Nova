// src/vfx/particle/catalog.js
//
// Builds the particle FX catalog from the local content manifest
// (client/vfx/particle/catalog.json). Purely offline: all descriptors
// (`<stem>/<stem>.json`) and prefabs (`<stem>/particle.json`) are local.
// Matches animama (avatar/particle-vfx/catalog.ts), which reads at build time
// via import.meta.glob - here at runtime via fetch.

import { parseParticleVFXRuntimeConfig } from './runtimeConfig.js';

const CATALOG_URL = new URL('../../../vfx/particle/catalog.json', import.meta.url);

export async function loadParticleVFVCatalog() {
  const response = await fetch(CATALOG_URL);
  if (!response.ok) {
    throw new Error(`particle catalog HTTP ${response.status}`);
  }
  const manifest = await response.json();
  const stems = Array.isArray(manifest.effects) ? manifest.effects : [];

  const entries = [];
  for (const stem of stems) {
    try {
      const descriptorUrl = new URL(`quark/${stem}/${stem}.json`, CATALOG_URL);
      const descriptorResponse = await fetch(descriptorUrl);
      if (!descriptorResponse.ok) {
        throw new Error(`HTTP ${descriptorResponse.status}`);
      }
      const descriptor = await descriptorResponse.json();
      const slot = descriptor?.runtime_defaults?.slots?.particle_vfx;
      if (descriptor?.content_type !== 'particle_effect' || !slot) {
        throw new Error('not a particle_effect descriptor');
      }
      entries.push({
        id: stem,
        label: slot.label ?? descriptor.name ?? stem,
        description: slot.description ?? descriptor.description ?? '',
        assetPath: new URL(`quark/${stem}/particle.json`, CATALOG_URL).href,
        ...parseParticleVFXRuntimeConfig(slot),
      });
    } catch (error) {
      console.warn(
        `[ParticleVFX] Effect '${stem}' could not be loaded`,
        error,
      );
    }
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  return entries;
}
