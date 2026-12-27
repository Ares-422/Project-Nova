// src/core/ToonSettings.js
//
// Settings for the Endfield-style toon shader (core/ToonShader.js), the
// scene lighting and breathing (core/IdleLife.js).
//
// This file deliberately has NO THREE dependency: schema, defaults, presets,
// validation and JSON import/export are pure data logic and therefore testable
// in Node. The debug panel builds its controls directly from SHADER_SCHEMA.
//
// JSON-Format (Export):
//   {
//     "format": "nova-shader-settings",
//     "version": 1,
//     "name": "my-look",
//     "preset": "endfield",
//     "exportedAt": "2026-11-26T20:00:00.000Z",
//     "settings": { "enabled": true, "shadow": { ... }, "rim": { ... }, ... }
//   }
// On import a "bare" settings object is also accepted. Unknown keys are
// discarded, missing ones fall back to the default, numbers are clamped to the
// allowed range (see warnings in the result).

export const SETTINGS_FORMAT = 'nova-shader-settings';
export const SETTINGS_VERSION = 1;
export const STORAGE_KEY = 'nova.shader.settings';

const range = (path, label, min, max, step, def, hint) => ({
  type: 'range',
  path,
  label,
  min,
  max,
  step,
  def,
  hint,
});
const color = (path, label, def, hint) => ({ type: 'color', path, label, def, hint });
const toggle = (path, label, def, hint) => ({ type: 'toggle', path, label, def, hint });
const text = (path, label, def, hint) => ({ type: 'text', path, label, def, hint });

/**
 * Groups -> controls. `def` is the default of the "endfield" preset.
 * Order = order in the tab.
 */
export const SHADER_SCHEMA = [
  {
    id: 'main',
    title: 'General',
    open: true,
    controls: [
      toggle('enabled', 'Endfield shader', true, "Off = the model's original MToon, unchanged."),
      range(
        'base.shadingShift',
        'Shadow shift',
        -0.4,
        0.4,
        0.01,
        0.03,
        'Moves the shadow boundary (MToon shadingShift, relative to the model).',
      ),
      range(
        'base.shadingToony',
        'Edge softness',
        -0.5,
        0.1,
        0.01,
        -0.12,
        'Negative = softer shadow edge, 0 = as in the model.',
      ),
    ],
  },
  {
    id: 'shadow',
    title: 'Shadow colour & depth',
    open: true,
    controls: [
      range(
        'shadow.albedoMix',
        'Texture in shadow',
        0,
        1,
        0.01,
        0.8,
        'How much of the shadow colour comes from the texture: preserves painted detail in shadow.',
      ),
      color(
        'shadow.color',
        'Shadow tint',
        '#a6a0d8',
        'Cool tint of the shadows (multiplied with the texture).',
      ),
      range('shadow.value', 'Shadow brightness', 0.3, 1, 0.01, 0.66),
      range('shadow.saturation', 'Shadow saturation', 0.5, 1.8, 0.01, 1.15),
      range(
        'shadow.coreStrength',
        'Core shadow',
        0,
        1,
        0.01,
        0.6,
        'Second, darker shadow step for more depth.',
      ),
      range('shadow.coreThreshold', 'Core threshold', -1, 0.3, 0.01, -0.25),
      range('shadow.coreSoftness', 'Core softness', 0.01, 0.6, 0.01, 0.16),
      color('shadow.coreColor', 'Core tint', '#8f86c0'),
      range('shadow.coreValue', 'Core brightness', 0.3, 1, 0.01, 0.75),
      range(
        'shadow.castCore',
        'Cast shadow → core',
        0,
        1,
        0.01,
        0.7,
        'How strongly cast shadows use the dark step.',
      ),
      color(
        'shadow.termColor',
        'Terminator blush',
        '#ff9f8c',
        'Warm fringe at the light/dark boundary (makes skin/fabric look alive).',
      ),
      range('shadow.termStrength', 'Blush strength', 0, 1, 0.01, 0.28),
      range('shadow.termWidth', 'Blush width', 0.02, 0.5, 0.01, 0.14),
    ],
  },
  {
    id: 'depth',
    title: 'Form & detail',
    open: false,
    controls: [
      range(
        'depth.hemiStrength',
        'Underside darkening',
        0,
        1,
        0.01,
        0.22,
        'Surfaces facing downwards get darker.',
      ),
      color('depth.groundColor', 'Ground bounce tint', '#a99bc4'),
      range(
        'depth.heightStrength',
        'Low-body darkening',
        0,
        1,
        0.01,
        0.2,
        'Slightly darkens feet/legs (ground contact).',
      ),
      range('depth.heightBottom', 'Darkening bottom (y)', -0.5, 1.5, 0.01, 0.2),
      range('depth.heightTop', 'Darkening top (y)', 0, 2.2, 0.01, 1.1),
      range(
        'depth.crease',
        'Crease darkening (experimental)',
        0,
        1,
        0.01,
        0,
        'Darkens edges based on the change in mesh normals. Can look visibly faceted on coarse meshes.',
      ),
      range('depth.creaseScale', 'Crease sensitivity', 0, 120, 1, 20),
      range(
        'detail.normalBoost',
        'Normal map strength',
        0.5,
        3,
        0.05,
        1.3,
        'Strengthens existing normal maps (only materials that have a normal map).',
      ),
      range('grade.saturation', 'Texture saturation', 0.5, 1.6, 0.01, 1.06),
    ],
  },
  {
    id: 'rim',
    title: 'Rim light',
    open: false,
    controls: [
      range('rim.strength', 'Strength', 0, 2, 0.01, 0.7),
      color('rim.color', 'Colour', '#d7ecff'),
      range('rim.power', 'Width (power)', 0.5, 8, 0.05, 3.2, 'Smaller = wider rim.'),
      range('rim.threshold', 'Step threshold', 0, 1, 0.01, 0.45, 'Toon edge of the rim.'),
      range('rim.softness', 'Step softness', 0.01, 0.6, 0.01, 0.12),
      range('rim.lift', 'Lift', -0.5, 0.5, 0.01, 0),
      range(
        'rim.lightSide',
        'Follow rim light',
        0,
        1,
        0.01,
        0.75,
        '1 = rim only on the side of the rim light source, 0 = all around.',
      ),
      range(
        'rim.azimuth',
        'Light azimuth',
        -180,
        180,
        1,
        135,
        'Relative to the camera: 0 = from the front, 180 = from behind.',
      ),
      range('rim.elevation', 'Light elevation', -60, 80, 1, 25),
      range('rim.albedo', 'Tint by texture', 0, 1, 0.01, 0.35),
    ],
  },
  {
    id: 'specular',
    title: 'Specular highlight',
    open: false,
    controls: [
      range('specular.strength', 'Strength', 0, 2, 0.01, 0.4),
      color('specular.color', 'Colour', '#fff6e6'),
      range('specular.size', 'Size', 0.002, 0.5, 0.002, 0.008),
      range('specular.softness', 'Edge softness', 0.001, 0.3, 0.001, 0.004),
      range('specular.albedo', 'Tint by texture', 0, 1, 0.01, 0.3),
      range('specular.hair', 'Hair', 0, 3, 0.05, 1.3),
      range('specular.cloth', 'Cloth', 0, 3, 0.05, 0.25),
      range('specular.skin', 'Skin', 0, 2, 0.05, 0),
    ],
  },
  {
    id: 'outline',
    title: 'Outline',
    open: false,
    controls: [
      range('outline.widthScale', 'Width', 0, 3, 0.01, 0.9, 'Multiplier on the model outline width.'),
      color('outline.color', 'Colour', '#3a2c33'),
      range('outline.colorMix', 'Use colour', 0, 1, 0.01, 0.5, '0 = model colour, 1 = colour above.'),
      range(
        'outline.albedo',
        'Colour from texture',
        0,
        1,
        0.01,
        0.55,
        'Outline takes a dark texture colour instead of a uniform colour (Endfield lines).',
      ),
      range('outline.lightingMix', 'Affected by light', 0, 1, 0.01, 0.6),
    ],
  },
  {
    id: 'lighting',
    title: 'Scene lighting',
    open: false,
    controls: [
      toggle(
        'lighting.enabled',
        'Override scene lights',
        true,
        'Off = lights from config/default.config.js.',
      ),
      range('lighting.exposure', 'Exposure', 0.4, 2, 0.01, 1),
      range('lighting.keyIntensity', 'Key intensity', 0, 4, 0.01, 1.15),
      color('lighting.keyColor', 'Key colour', '#fff4e8'),
      range(
        'lighting.keyAzimuth',
        'Key azimuth',
        -180,
        180,
        1,
        27,
        '0 = from the front (model view direction), positive = model left (screen right).',
      ),
      range('lighting.keyElevation', 'Key elevation', -10, 89, 1, 36),
      range('lighting.fillIntensity', 'Fill intensity', 0, 2, 0.01, 0.6),
      color('lighting.fillColor', 'Fill colour', '#dbe4ff'),
      range('lighting.ambientIntensity', 'Ambient intensity', 0, 2, 0.01, 0.72),
    ],
  },
  {
    id: 'rules',
    title: 'Material rules',
    open: false,
    controls: [
      text(
        'rules.exclude',
        'Excluded (regex)',
        'eye|brow|mouth|teeth|tooth|lash|highlight',
        'Material names the shader does NOT touch (eyes, brows ...).',
      ),
      text('rules.hair', 'Hair (regex)', 'hair'),
      text('rules.skin', 'Skin (regex)', 'skin'),
    ],
  },
  {
    id: 'breathing',
    title: 'Breathing',
    open: true,
    controls: [
      range(
        'breathing.intensity',
        'Overall intensity',
        0,
        4,
        0.05,
        2,
        '1 = previous value, 2 = clearly visible, 4 = very strong.',
      ),
      range('breathing.rate', 'Breaths per second', 0.08, 0.7, 0.01, 0.24),
      range(
        'breathing.activeFactor',
        'While talking / listening',
        0,
        1,
        0.01,
        0.75,
        'Breathing also runs outside calm idle, at this fraction.',
      ),
      range('breathing.chest', 'Chest', 0, 3, 0.05, 1),
      range('breathing.spine', 'Spine', 0, 3, 0.05, 1),
      range('breathing.shoulders', 'Shoulders', 0, 3, 0.05, 1),
      range('breathing.arms', 'Arms', 0, 3, 0.05, 1),
      range('breathing.head', 'Head', 0, 3, 0.05, 1),
      range('breathing.hips', 'Hips', 0, 3, 0.05, 1),
      range('breathing.legs', 'Legs', 0, 3, 0.05, 1),
      range('breathing.bust', 'Bust', 0, 3, 0.05, 1),
      range('breathing.hair', 'Hair', 0, 3, 0.05, 1),
      range('breathing.ears', 'Ears', 0, 3, 0.05, 1),
      range('breathing.tail', 'Tail', 0, 3, 0.05, 1),
    ],
  },
];

export const CONTROLS = SHADER_SCHEMA.flatMap((g) => g.controls);
const CONTROL_BY_PATH = new Map(CONTROLS.map((c) => [c.path, c]));

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

export function getPath(obj, path) {
  let cur = obj;
  for (const key of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[key];
  }
  return cur;
}

export function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (cur[keys[i]] == null || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}

// ---------------------------------------------------------------------------
// Presets (only deviations from the default = "endfield")
// ---------------------------------------------------------------------------

export const PRESETS = {
  endfield: {
    label: 'Endfield (default)',
    values: {},
  },
  soft: {
    label: 'Soft pastel',
    values: {
      'base.shadingToony': -0.3,
      'shadow.value': 0.78,
      'shadow.color': '#c2b8e6',
      'shadow.coreStrength': 0.3,
      'shadow.termStrength': 0.4,
      'depth.crease': 0,
      'rim.strength': 0.55,
      'specular.strength': 0.3,
      'outline.widthScale': 0.7,
      'outline.colorMix': 0.4,
    },
  },
  crisp: {
    label: 'Crisp / high contrast',
    values: {
      'base.shadingToony': 0.05,
      'shadow.value': 0.5,
      'shadow.coreStrength': 0.85,
      'shadow.coreValue': 0.62,
      'shadow.termStrength': 0.15,
      'depth.crease': 0,
      'rim.strength': 1.0,
      'rim.softness': 0.05,
      'specular.strength': 0.7,
      'specular.softness': 0.004,
      'outline.widthScale': 1.2,
      'outline.lightingMix': 0.3,
    },
  },
  original: {
    label: 'Original (shader off)',
    values: { enabled: false, 'lighting.enabled': false },
  },
};

export function buildDefaults() {
  const out = {};
  for (const c of CONTROLS) setPath(out, c.path, c.def);
  return out;
}

export function buildPreset(name) {
  const preset = PRESETS[name];
  const out = buildDefaults();
  if (!preset) return out;
  for (const [path, value] of Object.entries(preset.values)) setPath(out, path, value);
  return out;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function toHexColor(v) {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return `#${Math.max(0, Math.min(0xffffff, Math.round(v)))
      .toString(16)
      .padStart(6, '0')}`;
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase();
  return null;
}

/** Validates ONE value against its control. Returns {value, warning?}. */
export function sanitizeValue(control, raw) {
  switch (control.type) {
    case 'range': {
      const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      if (typeof n !== 'number' || !Number.isFinite(n)) {
        return { value: control.def, warning: `${control.path}: not a number, used default ${control.def}` };
      }
      const clamped = Math.min(control.max, Math.max(control.min, n));
      return clamped === n
        ? { value: n }
        : {
            value: clamped,
            warning: `${control.path}: ${n} is outside ${control.min}..${control.max}, clamped to ${clamped}`,
          };
    }
    case 'color': {
      const hex = toHexColor(raw);
      return hex
        ? { value: hex }
        : { value: control.def, warning: `${control.path}: invalid colour, used default ${control.def}` };
    }
    case 'toggle': {
      if (typeof raw === 'boolean') return { value: raw };
      if (raw === 1 || raw === 'true') return { value: true };
      if (raw === 0 || raw === 'false') return { value: false };
      return { value: control.def, warning: `${control.path}: not true/false, used default` };
    }
    case 'text': {
      if (typeof raw !== 'string')
        return { value: control.def, warning: `${control.path}: not a string, used default` };
      const s = raw.slice(0, 200);
      try {
        new RegExp(s, 'i');
      } catch {
        return { value: control.def, warning: `${control.path}: invalid regular expression, used default` };
      }
      return { value: s };
    }
    default:
      return { value: control.def };
  }
}

/**
 * Builds a complete, valid settings object from arbitrary input.
 * Missing values come from `base` (default: the defaults), unknown ones are discarded.
 */
export function sanitizeSettings(raw, base = buildDefaults()) {
  const warnings = [];
  const out = {};
  const unknown = [];

  for (const c of CONTROLS) {
    const given = getPath(raw, c.path);
    if (given === undefined) {
      setPath(out, c.path, getPath(base, c.path));
      continue;
    }
    const { value, warning } = sanitizeValue(c, given);
    if (warning) warnings.push(warning);
    setPath(out, c.path, value);
  }

  // Unknown keys (informational only; this is how typos get noticed)
  const walk = (obj, prefix) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (CONTROL_BY_PATH.has(path)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, path);
      else unknown.push(path);
    }
  };
  walk(raw, '');
  if (unknown.length)
    warnings.push(
      `Ignored unknown keys: ${unknown.slice(0, 8).join(', ')}${unknown.length > 8 ? ' ...' : ''}`,
    );

  return { settings: out, warnings };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export class ShaderSettings {
  /**
   * @param {object} [opts]
   * @param {Storage|null} [opts.storage]  default: localStorage (if available)
   * @param {string} [opts.storageKey]
   */
  constructor({ storage, storageKey = STORAGE_KEY } = {}) {
    this.storage =
      storage !== undefined
        ? storage
        : (() => {
            try {
              return globalThis.localStorage ?? null;
            } catch {
              return null;
            }
          })();
    this.storageKey = storageKey;
    this.listeners = new Set();
    this.presetName = 'endfield';
    this.name = '';
    this.values = buildPreset('endfield');
    this._saveTimer = null;
  }

  get() {
    return this.values;
  }

  getValue(path) {
    return getPath(this.values, path);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(info) {
    for (const fn of this.listeners) {
      try {
        fn(this.values, info);
      } catch (err) {
        console.warn('[ToonSettings] Listener error:', err);
      }
    }
    this._scheduleSave();
  }

  /** Sets a control (validated/clamped). Returns the value that was actually set. */
  set(path, value) {
    const control = CONTROL_BY_PATH.get(path);
    if (!control) throw new Error(`Unknown shader parameter: ${path}`);
    const { value: v } = sanitizeValue(control, value);
    setPath(this.values, path, v);
    this.presetName = 'custom';
    this._emit({ path, source: 'set' });
    return v;
  }

  applyPreset(name) {
    if (!PRESETS[name]) throw new Error(`Unknown preset: ${name}`);
    this.values = buildPreset(name);
    this.presetName = name;
    this._emit({ source: 'preset', preset: name });
    return this.values;
  }

  reset() {
    return this.applyPreset('endfield');
  }

  /**
   * Loads JSON text or an object (export format or bare settings object).
   * @returns {{ok:boolean, warnings:string[], error?:string}}
   */
  load(input) {
    let data = input;
    if (typeof input === 'string') {
      try {
        data = JSON.parse(input);
      } catch (err) {
        return { ok: false, warnings: [], error: `Not valid JSON: ${err.message}` };
      }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, warnings: [], error: 'Expected a JSON object.' };
    }

    const warnings = [];
    let settingsObj = data;
    let preset = 'custom';
    let name = '';
    if (data.format !== undefined || data.settings !== undefined) {
      if (data.format !== undefined && data.format !== SETTINGS_FORMAT) {
        return {
          ok: false,
          warnings,
          error: `Unknown format "${data.format}" (expected "${SETTINGS_FORMAT}").`,
        };
      }
      if (typeof data.version === 'number' && data.version > SETTINGS_VERSION) {
        warnings.push(
          `File comes from a newer version (${data.version} > ${SETTINGS_VERSION}); unknown values are ignored.`,
        );
      }
      settingsObj = data.settings;
      if (!settingsObj || typeof settingsObj !== 'object') {
        return { ok: false, warnings, error: 'Field "settings" is missing.' };
      }
      preset = typeof data.preset === 'string' ? data.preset : 'custom';
      name = typeof data.name === 'string' ? data.name.slice(0, 80) : '';
    }

    const result = sanitizeSettings(settingsObj);
    warnings.push(...result.warnings);
    this.values = result.settings;
    this.presetName = PRESETS[preset] ? preset : 'custom';
    this.name = name;
    this._emit({ source: 'import' });
    return { ok: true, warnings };
  }

  toJSON(name = this.name) {
    return {
      format: SETTINGS_FORMAT,
      version: SETTINGS_VERSION,
      name: name || '',
      preset: this.presetName,
      exportedAt: new Date().toISOString(),
      settings: JSON.parse(JSON.stringify(this.values)),
    };
  }

  exportString(name) {
    return JSON.stringify(this.toJSON(name), null, 2);
  }

  // ---- Persistence (localStorage) -----------------------------------------

  _scheduleSave() {
    if (!this.storage) return;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveLocal(), 250);
  }

  saveLocal() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.storageKey, this.exportString());
      return true;
    } catch {
      return false;
    }
  }

  /** At startup: load the saved state (silently, without listeners). */
  loadLocal() {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (data?.format !== SETTINGS_FORMAT || !data.settings) return false;
      this.values = sanitizeSettings(data.settings).settings;
      this.presetName = PRESETS[data.preset] ? data.preset : 'custom';
      this.name = typeof data.name === 'string' ? data.name : '';
      return true;
    } catch {
      return false;
    }
  }

  dispose() {
    clearTimeout(this._saveTimer);
    this.listeners.clear();
  }
}
