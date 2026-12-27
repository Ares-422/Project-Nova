// src/core/idleLife/gestures.js
// Idle gestures such as stretching.

import { envelope, keyframes } from './shared.js';

/** Methods of IdleLife; `this` is the IdleLife instance. */
export const gesturesMethods = {
  // ------------------------------------------------------------------ #
  //  Gestures
  // ------------------------------------------------------------------ #

  _updateGestures(dt) {
    const cfg = this.cfg.gestures;
    if (cfg.enabled && this.quiet) {
      this._gestureTimer -= dt;
      if (this._gestureTimer <= 0 && this._gestures.length < 2) {
        const w = cfg.weights;
        const options = Object.entries(w).filter(
          ([name, wgt]) =>
            wgt > 0 &&
            !(name === 'earFlick' && !this._ears.length && !this.cfg.creature.ears.enabled) &&
            !this._gestures.some((g) => g.name === name),
        );
        if (options.length) this._startGesture(this._pick(options, this._lastGesture));
        this._gestureTimer = this._rand(cfg.minIntervalSec, cfg.maxIntervalSec) * (1 + this.tired * 0.8);
      }
    }

    for (let i = this._gestures.length - 1; i >= 0; i--) {
      const g = this._gestures[i];
      g.t += dt;
      if (g.t >= g.dur) {
        this._gestures.splice(i, 1);
        continue;
      }
      this._evalGesture(g);
    }
  },

  _startGesture(name, params = {}) {
    const durations = { shrug: 2.0, sigh: 3.0, curiousTilt: 2.6, earFlick: 0.45, tailSwish: 2.6, yawn: 3.6 };
    if (!durations[name]) return false;
    this._gestures.push({
      name,
      t: 0,
      dur: durations[name],
      side:
        params.side ||
        (name === 'earFlick'
          ? this._pick([
              ['L', 1],
              ['R', 1],
              ['both', 0.6],
            ])
          : this.rng() < 0.5
            ? -1
            : 1),
    });
    if (name !== 'yawn') this._lastGesture = name;
    this.stats.gestures++;
    if (name === 'yawn') this.stats.yawns++;
    return true;
  },

  _evalGesture(g) {
    const t = g.t;
    switch (g.name) {
      case 'shrug': {
        const e = envelope(t, 0.35, 0.7, 0.8);
        this._bone('leftShoulder', 0, 0, 0.14 * e);
        this._bone('rightShoulder', 0, 0, -0.14 * e);
        this._bone('head', 0, 0, 0.05 * e * (g.side === 'L' ? 1 : g.side === 'R' ? -1 : g.side));
        this._face('Fcl_BRW_Sorrow', 0.35 * e);
        this._face('Fcl_MTH_Down', 0.2 * e);
        break;
      }
      case 'sigh': {
        const sh = keyframes(t, [
          [0, 0],
          [1.0, 0.05],
          [1.8, -0.06],
          [2.4, -0.06],
          [3.0, 0],
        ]);
        const nod = keyframes(t, [
          [0, 0],
          [1.0, -0.02],
          [1.8, 0.05],
          [2.4, 0.05],
          [3.0, 0],
        ]);
        this._bone('leftShoulder', 0, 0, sh);
        this._bone('rightShoulder', 0, 0, -sh);
        this._bone('chest', nod * 0.6, 0, 0);
        this._bone('head', nod, 0, 0);
        this._face('aa', 0.12 * envelope(t - 1.0, 0.3, 0.5, 1.0));
        this._face('Fcl_MTH_Small', 0.1 * envelope(t - 1.0, 0.3, 0.8, 0.8));
        this._face('Fcl_BRW_Sorrow', 0.15 * envelope(t - 0.8, 0.5, 1.0, 0.8));
        break;
      }
      case 'curiousTilt': {
        const e = keyframes(t, [
          [0, 0],
          [0.5, 1],
          [1.8, 1],
          [2.6, 0],
        ]);
        const side = typeof g.side === 'number' ? g.side : 1;
        this._bone('head', 0, 0, 0.09 * e * side);
        this._face('Fcl_BRW_Surprised', 0.18 * e);
        this._acc.ear.L.x += 0.06 * e;
        this._acc.ear.R.x += 0.06 * e;
        break;
      }
      case 'earFlick': {
        const e = keyframes(t, [
          [0, 0],
          [0.07, 1],
          [0.15, 0.2],
          [0.24, 0.8],
          [0.45, 0],
        ]);
        const amt = this.cfg.creature.ears.flickAmount;
        const add = (side, dir) => {
          this._acc.ear[side].z += 0.35 * e * amt * dir;
          this._acc.ear[side].x += 0.15 * e * amt;
        };
        if (g.side === 'L' || g.side === 'both') add('L', 1);
        if (g.side === 'R' || g.side === 'both') add('R', -1);
        break;
      }
      case 'tailSwish': {
        const e = envelope(t, 0.2, 1.6, 0.8);
        this._acc.tailX += this.cfg.creature.tail.swishAmount * Math.sin(t * Math.PI * 2 * 1.5) * e;
        break;
      }
      case 'yawn': {
        const mouth = keyframes(t, [
          [0, 0],
          [1.2, 0.85],
          [2.4, 0.85],
          [3.4, 0],
        ]);
        const eyes = keyframes(t, [
          [0, 0],
          [0.9, 0.6],
          [2.5, 0.6],
          [3.5, 0],
        ]);
        const head = keyframes(t, [
          [0, 0],
          [1.2, -0.1],
          [2.4, -0.1],
          [3.5, 0],
        ]);
        const sh = keyframes(t, [
          [0, 0],
          [1.2, 0.06],
          [2.4, 0.06],
          [3.5, 0],
        ]);
        this._face('aa', mouth);
        this._face('Fcl_EYE_Joy', eyes);
        this._face('Fcl_BRW_Surprised', 0.2 * eyes);
        this._bone('head', head, 0, 0);
        this._bone('chest', -0.03 * mouth, 0, 0);
        this._bone('leftShoulder', 0, 0, sh);
        this._bone('rightShoulder', 0, 0, -sh);
        break;
      }
      default:
        break;
    }
  },
};
