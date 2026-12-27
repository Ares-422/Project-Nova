// src/core/idleLife/shared.js
// Default settings and math helpers.

import { clamp } from '../../utils/helpers.js';

export const DEFAULTS = {
  enabled: true,
  fadeInSec: 1.2, // fade in as soon as "calm idle" again
  fadeOutSec: 0.35, // fade out as soon as speaking/animating

  face: {
    brows: { enabled: true, minIntervalSec: 3.5, maxIntervalSec: 9, amount: 0.2 },
    restMouth: { enabled: true, amount: 0.05 },
    breathMouth: { enabled: true, amount: 0.04, hz: 0.22 },
    pupil: { enabled: true, amount: 0.08, hz: 0.12 },
    gazeLids: { enabled: true, down: 0.2, upWide: 0.08 },
  },

  gaze: {
    enabled: true,
    minIntervalSec: 3.5,
    maxIntervalSec: 8,
    rangeX: 3.5, // same units as eyeTgtPos (target is at z=5)
    rangeY: 1.5,
    headFollow: 0.18, // how strongly the head follows the gaze (rad)
    eyeLeadSec: 0.12, // eyes lead the head
    mouseFollow: true,
    mouseHoldSec: 2.5, // the gaze follows for this long after the last mouse movement
    mouseFollowChance: 1.2, // per second, while the mouse is moving
    typingLook: true, // look down when typing into the input field
  },

  body: {
    weightShift: {
      enabled: true,
      minIntervalSec: 9,
      maxIntervalSec: 18,
      roll: 0.03,
      translate: 0.008,
      speed: 0.9,
    },
  },

  gestures: {
    enabled: true,
    minIntervalSec: 12,
    maxIntervalSec: 28,
    weights: { shrug: 1, sigh: 1, curiousTilt: 1.5, earFlick: 2, tailSwish: 1.5 },
  },

  creature: {
    ears: { enabled: true, drift: 0.5, flickAmount: 1.0 },
    tail: { enabled: true, sway: 0.1, swishAmount: 0.55 },
  },

  // Whole-body breathing. Also runs outside calm idle (activeFactor) and
  // is controlled at runtime via configureBreathing() from the Shader tab.
  breathing: {
    intensity: 2, // overall strength (1 = old value, 2 = clearly visible)
    rate: 0.24, // breaths per second (0.24 = ~14/min)
    activeFactor: 0.75, // share while speaking/listening/thinking
    chest: 1,
    spine: 1,
    shoulders: 1,
    arms: 1,
    head: 1,
    hips: 1,
    legs: 1,
    bust: 1,
    hair: 1,
    ears: 1,
    tail: 1,
  },

  tired: {
    enabled: true,
    startSec: 90, // calm idle for this long until tiredness sets in
    rampSec: 240, // after that, this long until full tiredness
    lids: 0.28, // max. lid bias at full tiredness
    blinkSlow: 0.4, // blink speed -40 %
    blinkIntervalScale: 0.6,
    yawn: true,
    yawnMinIntervalSec: 35,
    yawnMaxIntervalSec: 80,
    yawnAtTired: 0.7,
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const smooth = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

export function deepMerge(base, over) {
  if (!over || typeof over !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object'
        ? deepMerge(base[k], v)
        : v;
  }
  return out;
}

/** Envelope: attack a, hold h, release r (all in seconds). */
export function envelope(t, a, h, r) {
  if (t <= 0) return 0;
  if (t < a) return smooth(t / a);
  if (t < a + h) return 1;
  if (t < a + h + r) return 1 - smooth((t - a - h) / r);
  return 0;
}

/** Keyframe curve with smoothstep between [[t, v], ...]. */
export function keyframes(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

/** Soft pseudo-noise in -1..1. */
export function noise(t, seed) {
  return (
    Math.sin(t * 0.9 + seed) * 0.5 +
    Math.sin(t * 0.37 + seed * 2.7) * 0.3 +
    Math.sin(t * 1.7 + seed * 5.1) * 0.2
  );
}

export function eulerToQuat(x, y, z) {
  const c1 = Math.cos(x / 2),
    c2 = Math.cos(y / 2),
    c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2),
    s2 = Math.sin(y / 2),
    s3 = Math.sin(z / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

export function mulQuat(a, b) {
  const q = {
    x: a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
    y: a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
    z: a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  q.x /= len;
  q.y /= len;
  q.z /= len;
  q.w /= len;
  return q;
}

export const NOP_LOGGER = { debug() {}, info() {}, warn() {} };
