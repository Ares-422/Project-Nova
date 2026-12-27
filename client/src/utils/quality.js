// src/utils/quality.js
//
// Quality profiles for weaker devices. "auto" picks based on rough
// hardware hints; the user can force 'low'/'high' in the settings.

export const QUALITY_PRESETS = {
  low: { maxPixelRatio: 1, shadows: false, shadowMapSize: 512, bokeh: false },
  high: { maxPixelRatio: 2, shadows: true, shadowMapSize: 1024, bokeh: true },
};

export const QUALITY_CHOICES = ['auto', 'low', 'high'];

/**
 * @param {'auto'|'low'|'high'} setting
 * @param {{hardwareConcurrency?:number, deviceMemory?:number, coarsePointer?:boolean}} [hw]
 * @returns {'low'|'high'}
 */
export function resolveQuality(setting, hw = detectHardware()) {
  if (setting === 'low' || setting === 'high') return setting;
  const weakCpu = (hw.hardwareConcurrency ?? 8) <= 4;
  const weakRam = (hw.deviceMemory ?? 8) <= 4;
  return hw.coarsePointer || weakCpu || weakRam ? 'low' : 'high';
}

export function detectHardware() {
  const nav = globalThis.navigator ?? {};
  let coarsePointer = false;
  try {
    coarsePointer = !!globalThis.matchMedia?.('(pointer: coarse)').matches;
  } catch (_) {
    /* ignore */
  }
  return {
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    coarsePointer,
  };
}

/** Effective pixel ratio: device ratio, capped by the profile. */
export function effectivePixelRatio(deviceRatio, quality) {
  const cap = QUALITY_PRESETS[quality]?.maxPixelRatio ?? 2;
  return Math.max(1, Math.min(deviceRatio || 1, cap));
}
