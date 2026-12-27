// src/core/idleLife/face.js
// Tiredness, brows and eyelids.

import { clamp } from '../../utils/helpers.js';
import { envelope, noise } from './shared.js';

/** Methods of IdleLife; `this` is the IdleLife instance. */
export const faceMethods = {
  // ------------------------------------------------------------------ #
  //  Tiredness
  // ------------------------------------------------------------------ #

  _updateTired(dt) {
    const t = this.cfg.tired;
    if (!t.enabled) {
      this.tired = 0;
      return;
    }

    if (this.quiet) this.idleSec += dt;
    const target = clamp((this.idleSec - t.startSec) / Math.max(1, t.rampSec), 0, 1);
    // Tiredness comes slowly, goes away faster (attention).
    const rate = target > this.tired ? 0.2 : 0.5;
    this.tired += (target - this.tired) * (1 - Math.exp(-dt * rate));

    if (t.yawn && this.quiet && this.tired >= t.yawnAtTired) {
      this._yawnTimer -= dt;
      if (this._yawnTimer <= 0 && !this._gestures.some((g) => g.name === 'yawn')) {
        this._startGesture('yawn');
        this._yawnTimer = this._rand(t.yawnMinIntervalSec, t.yawnMaxIntervalSec);
        // After yawning you are briefly a bit more awake again.
        this.idleSec = Math.max(0, this.idleSec - t.rampSec * 0.35);
      }
    }
  },

  // ------------------------------------------------------------------ #
  //  Face
  // ------------------------------------------------------------------ #

  _updateFaceAmbient(dt, we) {
    const f = this.cfg.face;
    const T = this.time + this._phase;

    // --- Brows ---
    if (f.brows.enabled) {
      this._browTimer -= dt;
      if (this._browTimer <= 0 && this.quiet) {
        this._browTimer = this._rand(f.brows.minIntervalSec, f.brows.maxIntervalSec) * (1 + this.tired * 0.6);
        this._startBrowPulse(f.brows.amount);
      }
    }
    for (let i = this._pulses.length - 1; i >= 0; i--) {
      const p = this._pulses[i];
      p.t += dt;
      if (p.t > p.a + p.h + p.r) {
        this._pulses.splice(i, 1);
        continue;
      }
      const e = envelope(p.t, p.a, p.h, p.r);
      for (const [name, amp] of Object.entries(p.ch)) this._face(name, amp * e);
    }

    // --- Resting mouth: tiny, slowly wandering values so that the mouth never "freezes" ---
    if (f.restMouth.enabled) {
      const a = f.restMouth.amount;
      this._face('Fcl_MTH_Small', a * (0.55 + 0.45 * noise(T * 0.35, 1.3)));
      this._face('Fcl_MTH_Up', a * 0.7 * Math.max(0, noise(T * 0.27, 7.1)));
    }
    // --- Breath puff: the mouth opens a touch when exhaling ---
    if (f.breathMouth.enabled) {
      const s = Math.sin(this.time * f.breathMouth.hz * Math.PI * 2);
      this._face('aa', f.breathMouth.amount * Math.max(0, s));
    }
    // --- Pupil breathing ---
    if (f.pupil.enabled) {
      const s = 0.5 + 0.5 * Math.sin(this.time * f.pupil.hz * Math.PI * 2 + 1.7);
      this._face('Fcl_EYE_Spread', f.pupil.amount * (0.6 * s + 0.4 * (0.5 + 0.5 * noise(T * 0.5, 3.3))));
    }
  },

  _startBrowPulse(amount) {
    const kind = this._pick(
      [
        ['raise', 3],
        ['soft', 2],
        ['joy', 1.2],
        ['frown', 0.5],
      ],
      this._lastBrow,
    );
    this._lastBrow = kind;
    this.stats.brows++;
    const a = amount;
    switch (kind) {
      case 'raise':
        this._pulses.push({
          ch: { Fcl_BRW_Surprised: a * this._rand(0.5, 1) },
          t: 0,
          a: 0.25,
          h: this._rand(0.3, 1.0),
          r: 0.6,
        });
        break;
      case 'soft':
        this._pulses.push({
          ch: { Fcl_BRW_Sorrow: a * this._rand(0.4, 0.9) },
          t: 0,
          a: 0.5,
          h: this._rand(0.8, 1.8),
          r: 0.9,
        });
        break;
      case 'joy':
        this._pulses.push({ ch: { Fcl_BRW_Joy: a * 0.8 }, t: 0, a: 0.4, h: this._rand(0.6, 1.4), r: 0.8 });
        break;
      default:
        this._pulses.push({ ch: { Fcl_BRW_Angry: a * 0.45 }, t: 0, a: 0.4, h: this._rand(0.5, 1.0), r: 0.7 });
    }
  },

  /** Lids: follow the gaze and get heavier with tiredness. */
  _updateLids(we) {
    const f = this.cfg.face.gazeLids;
    const ly = this.idle?.eyeLookAtTarget?.position?.y ?? 0;
    const ry = Math.max(0.001, this.cfg.gaze.rangeY);
    let lid = 0;
    if (f.enabled) {
      lid = Math.max(lid, clamp(-ly / ry, 0, 1) * f.down);
      this._face('Fcl_EYE_Surprised', clamp(ly / ry, 0, 1) * f.upWide);
    }
    if (this.cfg.tired.enabled) lid = Math.max(lid, this.tired * this.cfg.tired.lids);
    this._acc.lid = lid;
    this._publishToIdle(we);
  },

  /** Passes lid bias/blink scaling on to IdleAnimationManager (which owns 'blink'). */
  _publishToIdle(we) {
    const idle = this.idle;
    if (!idle) return;
    const t = this.cfg.tired;
    idle.lifeLidBias = clamp((this._acc?.lid ?? 0) * we, 0, 0.6);
    idle.lifeBlinkSpeedScale = 1 - (t.enabled ? t.blinkSlow * this.tired * we : 0);
    idle.lifeBlinkIntervalScale = 1 + (t.enabled ? t.blinkIntervalScale * this.tired * we : 0);
  },
};
