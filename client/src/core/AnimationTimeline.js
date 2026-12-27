// src/core/AnimationTimeline.js
//
// Pure data model for custom timeline animations (no THREE / DOM, fully unit-testable).
//
// A clip is one JSON document:
//   {
//     "name": "Curious glance", "version": "1.0",
//     "description": "looks left, then right",     // optional; shown to the LLM so it knows when to use the clip
//     "duration": 3.0, "loop": false,
//     "blendIn": 0.25, "blendOut": 0.35,           // fade seconds = transition to/from other clips
//     "channels": {
//       "bone.head.y":   [{ "t": 0, "v": 0 }, { "t": 1, "v": 18, "ease": "easeInOut" }],
//       "emotion.happy": [{ "t": 0.5, "v": 0 }, { "t": 1.0, "v": 0.8 }],
//       "eyelid.both":   [...],                    // 1 = open, 0 = closed
//       "pupil.x":       [...],                    // -1 (left) .. 1 (right)
//       "pupil.y":       [...],                    // -1 (down) .. 1 (up)
//       "mouth.oh":      [...],                    // visemes aa ee ih oh ou, 0..1
//       "morph.Fcl_BRW_Angry": [...]               // any custom morph, 0..1
//       "hair.windX":    [...],                    // -1..1 push hair sideways (gusts: use "overshoot")
//       "hair.windZ":    [...],                    // -1..1 push hair back / forward
//       "hair.loose":    [...],                    // 0..1 floppier hair (less stiffness / drag)
//       "hair.gain":     [...],                    // 0..3 multiplier of the constant wind noise (1 = normal)
//       "iris.jelly":    [...],                    // 0..2 strength of the wobbly iris on blinks (1 = normal)
//       "iris.squash":   [...],                    // -1..1 manual iris squash (wobbles back when released)
//       "iris.scale":    [...]                     // 0.5..1.5 constant iris size
//     },
//     "blocks": [{ "name": "head.nod", "start": 1.0, "end": 2.0 }],   // motion blocks on/off
//     "vfx":    [{ "kind": "particle", "id": "sparkle", "time": 1.2, "stopAt": 2.5 }]
//   }
//
// `ease` of a keyframe shapes the segment that LEAVES this keyframe.

import { clamp } from '../utils/helpers.js';

export const CLIP_VERSION = '1.0';
export const MAX_DURATION = 600;
export const MAX_KEYS_PER_CHANNEL = 2000;
export const MAX_CHANNELS = 200;
export const MAX_EVENTS = 500;

export const MOUTH_VISEMES = ['aa', 'ee', 'ih', 'oh', 'ou'];
export const EYELID_SIDES = ['both', 'left', 'right'];
export const VFX_KINDS = ['scene', 'particle', 'avatar'];

export const MAX_DESCRIPTION = 160;

const cleanDescription = (v) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION) : '';
const round3 = (v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------
// Easing
// ---------------------------------------------------------------------------

const c1 = 1.70158;
const c3 = c1 + 1;

export const EASINGS = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  smooth: (t) => t * t * (3 - 2 * t),
  // Anime-style snap with a small overshoot.
  overshoot: (t) => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2),
  // Value jumps to the next key at the very end of the segment.
  hold: (t) => (t >= 1 ? 1 : 0),
};
export const EASE_NAMES = Object.keys(EASINGS);

export function ease(name, t) {
  const fn = EASINGS[name] ?? EASINGS.linear;
  return fn(clamp(t, 0, 1));
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export const HAIR_RANGES = {
  windX: { min: -1, max: 1, def: 0 },
  windZ: { min: -1, max: 1, def: 0 },
  loose: { min: 0, max: 1, def: 0 },
  gain: { min: 0, max: 3, def: 1 },
};
export const IRIS_RANGES = {
  jelly: { min: 0, max: 2, def: 1 },
  squash: { min: -1, max: 1, def: 0 },
  scale: { min: 0.5, max: 1.5, def: 1 },
};

/**
 * @returns {{type:'bone'|'emotion'|'eyelid'|'pupil'|'mouth'|'morph'|'hair'|'iris', target:string, axis?:string,
 *            min:number, max:number, def:number} | null}
 */
export function parseChannel(name) {
  if (typeof name !== 'string') return null;
  let m;
  if ((m = /^bone\.([A-Za-z]{2,40})\.([xyz])$/.exec(name))) {
    return { type: 'bone', target: m[1], axis: m[2], min: -180, max: 180, def: 0 };
  }
  if ((m = /^emotion\.([A-Za-z0-9_]{1,40})$/.exec(name))) {
    return { type: 'emotion', target: m[1], min: 0, max: 1, def: 0 };
  }
  if ((m = /^eyelid\.(both|left|right)$/.exec(name))) {
    return { type: 'eyelid', target: m[1], min: 0, max: 1, def: 1 };
  }
  if ((m = /^pupil\.([xy])$/.exec(name))) {
    return { type: 'pupil', target: m[1], axis: m[1], min: -1, max: 1, def: 0 };
  }
  if ((m = /^mouth\.(aa|ee|ih|oh|ou)$/.exec(name))) {
    return { type: 'mouth', target: m[1], min: 0, max: 1, def: 0 };
  }
  if ((m = /^morph\.([A-Za-z0-9_.\-]{1,60})$/.exec(name))) {
    return { type: 'morph', target: m[1], min: 0, max: 1, def: 0 };
  }
  if ((m = /^hair\.(windX|windZ|loose|gain)$/.exec(name))) {
    const r = HAIR_RANGES[m[1]];
    return { type: 'hair', target: m[1], ...r };
  }
  if ((m = /^iris\.(jelly|squash|scale)$/.exec(name))) {
    const r = IRIS_RANGES[m[1]];
    return { type: 'iris', target: m[1], ...r };
  }
  return null;
}

export const channelDefault = (name) => parseChannel(name)?.def ?? 0;

export function channelLabel(name) {
  const c = parseChannel(name);
  if (!c) return name;
  switch (c.type) {
    case 'bone':
      return `${c.target} ${c.axis.toUpperCase()}°`;
    case 'emotion':
      return `Emotion · ${c.target}`;
    case 'eyelid':
      return `Eyelid · ${c.target} (1 open, 0 closed)`;
    case 'pupil':
      return `Pupil ${c.axis.toUpperCase()} (${c.axis === 'x' ? '← −1 … +1 →' : '↓ −1 … +1 ↑'})`;
    case 'mouth':
      return `Mouth · ${c.target}`;
    case 'hair':
      return `Hair · ${{ windX: 'wind sideways (−1 … +1)', windZ: 'wind back/front (−1 … +1)', loose: 'floppiness (0 … 1)', gain: 'wind gain (1 = normal)' }[c.target]}`;
    case 'iris':
      return `Iris · ${{ jelly: 'jelly strength (1 = normal)', squash: 'squash push (−1 … +1)', scale: 'size (1 = normal)' }[c.target]}`;
    default:
      return `Morph · ${c.target}`;
  }
}

// ---------------------------------------------------------------------------
// Clip creation / validation
// ---------------------------------------------------------------------------

export function createEmptyClip(name = 'New animation') {
  return {
    name,
    version: CLIP_VERSION,
    duration: 3,
    loop: false,
    blendIn: 0.25,
    blendOut: 0.35,
    channels: {},
    blocks: [],
    vfx: [],
  };
}

export function slugify(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function cleanKeys(raw, info, duration) {
  if (!Array.isArray(raw)) return [];
  const keys = [];
  for (const k of raw.slice(0, MAX_KEYS_PER_CHANNEL)) {
    if (!k || typeof k !== 'object') continue;
    const t = Number(k.t);
    const v = Number(k.v);
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
    const key = { t: round3(clamp(t, 0, duration)), v: round3(clamp(v, info.min, info.max)) };
    if (typeof k.ease === 'string' && EASINGS[k.ease] && k.ease !== 'linear') key.ease = k.ease;
    keys.push(key);
  }
  keys.sort((a, b) => a.t - b.t);
  // Two keys at exactly the same time: the later one wins.
  return keys.filter((k, i) => !(i + 1 < keys.length && keys[i + 1].t === k.t));
}

/**
 * Sanitizes a (possibly hand-written / imported) clip: unknown channels are dropped, numbers are
 * clamped to their range, keys sorted, events limited. Always returns a usable clip.
 */
export function normalizeClip(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const duration = round3(clamp(num(src.duration, 3), 0.1, MAX_DURATION));
  const clip = {
    name:
      String(src.name ?? 'Untitled')
        .trim()
        .slice(0, 60) || 'Untitled',
    version: CLIP_VERSION,
    duration,
    loop: Boolean(src.loop),
    blendIn: round3(clamp(num(src.blendIn, 0.25), 0, duration)),
    blendOut: round3(clamp(num(src.blendOut, 0.35), 0, duration)),
    channels: {},
    blocks: [],
    vfx: [],
  };
  const description = cleanDescription(src.description);
  if (description) clip.description = description;

  if (src.channels && typeof src.channels === 'object') {
    for (const name of Object.keys(src.channels).slice(0, MAX_CHANNELS)) {
      const info = parseChannel(name);
      if (!info) continue;
      const keys = cleanKeys(src.channels[name], info, duration);
      if (keys.length) clip.channels[name] = keys;
    }
  }

  if (Array.isArray(src.blocks)) {
    for (const b of src.blocks.slice(0, MAX_EVENTS)) {
      if (!b || typeof b.name !== 'string' || !/^[A-Za-z0-9_.]{1,60}$/.test(b.name)) continue;
      const start = clamp(num(b.start, NaN), 0, duration);
      const end = clamp(num(b.end, NaN), 0, duration);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      clip.blocks.push({ name: b.name, start: round3(start), end: round3(end) });
    }
    clip.blocks.sort((a, b) => a.start - b.start);
  }

  if (Array.isArray(src.vfx)) {
    for (const e of src.vfx.slice(0, MAX_EVENTS)) {
      if (!e || !VFX_KINDS.includes(e.kind) || typeof e.id !== 'string' || !e.id || e.id.length > 100)
        continue;
      const time = clamp(num(e.time, NaN), 0, duration);
      if (!Number.isFinite(time)) continue;
      const event = { kind: e.kind, id: e.id, time: round3(time) };
      const stopAt = Number(e.stopAt);
      if (e.stopAt != null && Number.isFinite(stopAt) && stopAt > time) {
        event.stopAt = round3(clamp(stopAt, 0, duration));
      }
      clip.vfx.push(event);
    }
    clip.vfx.sort((a, b) => a.time - b.time);
  }

  return clip;
}

/** Sequence = clips played one after another with crossfade (transition) between them. */
export function normalizeSequence(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const steps = [];
  if (Array.isArray(src.steps)) {
    for (const s of src.steps.slice(0, 100)) {
      if (!s || typeof s.clip !== 'string' || !s.clip) continue;
      steps.push({ clip: s.clip.slice(0, 80), transition: round3(clamp(num(s.transition, 0.3), 0, 10)) });
    }
  }
  const sequence = {
    name:
      String(src.name ?? 'Sequence')
        .trim()
        .slice(0, 60) || 'Sequence',
    loop: Boolean(src.loop),
    steps,
  };
  const description = cleanDescription(src.description);
  if (description) sequence.description = description;
  return sequence;
}

/**
 * Turns the steps of a sequence into player steps [{clip: <clip object>, transition}].
 * Steps whose clip does not exist (any more) are left out.
 * @param {{steps:{clip:string, transition:number}[]}} sequence
 * @param {(name:string) => object|null} getClip
 */
export function resolveSequenceSteps(sequence, getClip) {
  return (sequence?.steps ?? [])
    .map((s) => ({ clip: getClip(s.clip), transition: s.transition }))
    .filter((s) => s.clip);
}

// ---------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------

export function sampleKeys(keys, t, def = 0) {
  if (!keys || !keys.length) return def;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;

  // Binary search for the segment [k0, k1] containing t.
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const k0 = keys[lo];
  const k1 = keys[hi];
  const span = k1.t - k0.t;
  const u = span > 0 ? (t - k0.t) / span : 1;
  return k0.v + (k1.v - k0.v) * ease(k0.ease ?? 'linear', u);
}

/** All channel values of a clip at time t (seconds). */
export function sampleClip(clip, t) {
  const out = new Map();
  for (const [name, keys] of Object.entries(clip.channels)) {
    out.set(name, sampleKeys(keys, t, channelDefault(name)));
  }
  return out;
}

/** Motion blocks that are switched on at time t. */
export function activeBlocksAt(clip, t) {
  const names = new Set();
  for (const b of clip.blocks) {
    if (t >= b.start && t < b.end) names.add(b.name);
  }
  return names;
}

/**
 * VFX start/stop events whose time lies in (from, to]. `from` < 0 means "include t = 0".
 * Returns [{action:'play'|'stop', event}] ordered by time.
 */
export function vfxEventsBetween(clip, from, to) {
  const out = [];
  const inRange = (time) => (time > from || (from < 0 && time === 0)) && time <= to;
  for (const e of clip.vfx) {
    if (inRange(e.time)) out.push({ action: 'play', time: e.time, event: e });
    if (e.stopAt != null && inRange(e.stopAt)) out.push({ action: 'stop', time: e.stopAt, event: e });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Fade envelope of a non-looping clip near its end (0..1, smoothstep). */
export function tailEnvelope(clip, t) {
  if (clip.loop || clip.blendOut <= 0) return 1;
  return EASINGS.smooth(clamp((clip.duration - t) / clip.blendOut, 0, 1));
}

// ---------------------------------------------------------------------------
// Editing helpers (used by the editor UI)
// ---------------------------------------------------------------------------

export function setKey(clip, channel, t, v, easeName) {
  const info = parseChannel(channel);
  if (!info) throw new RangeError(`Unknown channel: ${channel}`);
  const keys = (clip.channels[channel] ??= []);
  const time = round3(clamp(t, 0, clip.duration));
  const value = round3(clamp(v, info.min, info.max));
  const existing = keys.find((k) => Math.abs(k.t - time) < 0.0005);
  if (existing) {
    existing.v = value;
    if (easeName !== undefined) {
      if (easeName && easeName !== 'linear') existing.ease = easeName;
      else delete existing.ease;
    }
  } else {
    const key = { t: time, v: value };
    if (easeName && easeName !== 'linear') key.ease = easeName;
    keys.push(key);
    keys.sort((a, b) => a.t - b.t);
  }
  return clip;
}

export function removeKey(clip, channel, index) {
  const keys = clip.channels[channel];
  if (!keys) return clip;
  keys.splice(index, 1);
  if (!keys.length) delete clip.channels[channel];
  return clip;
}

/** Quick helper: a blink (open -> closed -> open) centred on time t. */
export function addBlink(
  clip,
  t,
  { closeTime = 0.06, holdTime = 0.04, openTime = 0.09, side = 'both' } = {},
) {
  const ch = `eyelid.${side}`;
  setKey(clip, ch, t - closeTime, 1, 'easeIn');
  setKey(clip, ch, t, 0, 'hold');
  setKey(clip, ch, t + holdTime, 0, 'easeOut');
  setKey(clip, ch, t + holdTime + openTime, 1);
  return clip;
}

export function clipFromJson(text) {
  return normalizeClip(JSON.parse(text));
}
