// src/core/idleLife/gaze.js
// Idle gaze movements.

import { smooth } from './shared.js';

/** Methods of IdleLife; `this` is the IdleLife instance. */
export const gazeMethods = {
  // ------------------------------------------------------------------ #
  //  Gaze
  // ------------------------------------------------------------------ #

  _updateGaze(dt) {
    const g = this.cfg.gaze;
    if (!g.enabled || !this.idle?.eyeTgtPos) return;

    // Trigger mouse following
    const mouseRecent = this.time - this._mouse.t < 0.6;
    if (
      g.mouseFollow &&
      this._mouse.inside &&
      mouseRecent &&
      !this._gaze &&
      this.quiet &&
      this.rng() < dt * g.mouseFollowChance
    ) {
      this._startGaze('mouse');
    }

    // Typing -> look at the input field
    const typing = this.time < this._typingUntil;
    if (g.typingLook && typing && this.quiet && (!this._gaze || this._gaze.kind === 'mouse')) {
      this._endGaze(true);
      this._startGaze('input', 1.5);
    }

    if (!this._gaze) {
      this._gazeCooldown -= dt;
      if (this._gazeCooldown <= 0 && this.quiet && !this.idle.idleLookingAtUser) {
        const kind = this._pick(
          [
            ['camera', 3],
            ['input', 2.2],
            ['side', 3],
            ['up', 1.2],
          ],
          this._lastGaze,
        );
        this._startGaze(kind);
      }
      return;
    }

    const s = this._gaze;
    s.t += dt;

    if (s.kind === 'mouse') {
      s.goal.x = this._mouse.x * g.rangeX;
      s.goal.y = this._mouse.y * g.rangeY;
      if (this.time - this._mouse.t < g.mouseHoldSec && s.t < 12) s.dur = s.t + 0.5;
    } else if (s.kind === 'input' && typing) {
      s.dur = Math.max(s.dur, s.t + 0.5);
    }

    if (s.t >= s.dur || !this.quiet) {
      this._endGaze(this.quiet);
      return;
    }

    const idle = this.idle;
    idle.eyeTgtPos.set(s.goal.x, s.goal.y, 5);
    const k = 1 - Math.exp(-dt * 9); // eyes fast, head follows delayed
    const pos = idle.eyeLookAtTarget.position;
    pos.x += (s.goal.x - pos.x) * k;
    pos.y += (s.goal.y - pos.y) * k;

    const headRamp = smooth((s.t - g.eyeLeadSec) / 0.4) * s.headFactor;
    idle.headTgt.x = s.savedHead.x + (-s.goal.y / Math.max(0.001, g.rangeY)) * 0.1 * headRamp;
    idle.headTgt.y = s.savedHead.y + (s.goal.x / Math.max(0.001, g.rangeX)) * g.headFollow * headRamp;
  },

  _startGaze(kind, duration) {
    const g = this.cfg.gaze;
    if (!g.enabled || !this.idle?.eyeTgtPos || !this.idle.headTgt) return false;
    const sign = this.rng() < 0.5 ? -1 : 1;
    let goal = { x: 0, y: 0 };
    let dur = duration ?? 2;
    let headFactor = 0.6;
    switch (kind) {
      case 'camera':
        dur = duration ?? this._rand(1.5, 3);
        headFactor = 0.2;
        break;
      case 'input':
        goal = { x: this._rand(-0.6, 0.6), y: -g.rangeY * 0.9 };
        dur = duration ?? this._rand(1.5, 3);
        headFactor = 0.5;
        break;
      case 'side':
        goal = { x: sign * this._rand(0.6, 1) * g.rangeX, y: this._rand(-0.2, 0.3) * g.rangeY };
        dur = duration ?? this._rand(0.5, 1.1);
        headFactor = 0.25;
        break;
      case 'up':
        goal = { x: sign * g.rangeX * 0.5, y: g.rangeY * 0.8 };
        dur = duration ?? this._rand(0.8, 1.6);
        headFactor = 0.4;
        break;
      case 'mouse':
        goal = { x: this._mouse.x * g.rangeX, y: this._mouse.y * g.rangeY };
        dur = 0.5;
        headFactor = 0.7;
        break;
      default:
        return false;
    }
    this._gaze = {
      kind,
      goal,
      dur,
      t: 0,
      headFactor,
      savedEye: { x: this.idle.eyeTgtPos.x, y: this.idle.eyeTgtPos.y, z: this.idle.eyeTgtPos.z },
      savedHead: { x: this.idle.headTgt.x, y: this.idle.headTgt.y, z: this.idle.headTgt.z },
    };
    this._lastGaze = kind;
    this.stats.gazes++;
    return true;
  },

  _endGaze(restore) {
    const s = this._gaze;
    if (!s) return;
    if (restore && this.idle?.eyeTgtPos && this.idle.headTgt) {
      this.idle.eyeTgtPos.set(s.savedEye.x, s.savedEye.y, s.savedEye.z);
      this.idle.headTgt.x = s.savedHead.x;
      this.idle.headTgt.y = s.savedHead.y;
    }
    this._gaze = null;
    this._gazeCooldown =
      this._rand(this.cfg.gaze.minIntervalSec, this.cfg.gaze.maxIntervalSec) * (1 + this.tired);
  },
};
