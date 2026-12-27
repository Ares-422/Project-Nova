// src/core/idleLife/input.js
// Random helpers, ears and pointer input.

import { clamp } from '../../utils/helpers.js';

/** Methods of IdleLife; `this` is the IdleLife instance. */
export const inputMethods = {
  // ------------------------------------------------------------------ #
  //  Setup
  // ------------------------------------------------------------------ #

  _rand(a, b) {
    return a + (b - a) * this.rng();
  },

  _pick(options, last) {
    const pool = options.filter(([name]) => name !== last);
    const list = pool.length ? pool : options;
    const total = list.reduce((s, [, wgt]) => s + wgt, 0);
    let r = this.rng() * total;
    for (const [name, wgt] of list) {
      r -= wgt;
      if (r <= 0) return name;
    }
    return list[list.length - 1][0];
  },

  _initEars() {
    const scene = this.vrm?.vrm?.scene;
    if (!scene?.traverse) return;
    scene.traverse((o) => {
      const name = o.name || '';
      // CatEar1_* = root bone (not a spring joint); CatEar2_* are the simulated chains.
      if (!/CatEar1/i.test(name) || /CatEar2/i.test(name)) return;
      const side = /(^|_)L(_|\d|$)/.test(name) ? 'L' : /(^|_)R(_|\d|$)/.test(name) ? 'R' : null;
      if (!side || !o.quaternion) return;
      this._ears.push({
        node: o,
        side,
        rest: { x: o.quaternion.x, y: o.quaternion.y, z: o.quaternion.z, w: o.quaternion.w },
        seed: this._rand(0, 50),
      });
    });
    this.logger.debug(`IdleLife: ${this._ears.length} ear bone(s) found`);
  },

  _bindInput() {
    const win = this.win;
    if (!win?.addEventListener) return;
    const on = (target, type, fn) => {
      target.addEventListener(type, fn, { passive: true });
      this._handlers.push([target, type, fn]);
    };
    on(win, 'mousemove', (e) => {
      const w = win.innerWidth || 1,
        h = win.innerHeight || 1;
      this._mouse.x = clamp((e.clientX / w) * 2 - 1, -1, 1);
      this._mouse.y = clamp(1 - (e.clientY / h) * 2, -1, 1);
      this._mouse.t = this.time;
      this._mouse.inside = true;
      this.idleSec = 0;
    });
    on(win, 'pointerdown', () => {
      this.idleSec = 0;
    });
    on(win, 'keydown', (e) => {
      this.idleSec = 0;
      const tag = String(e?.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') this._typingUntil = this.time + 1.5;
    });
    on(win, 'focus', () => this._onFocus());
    on(win, 'mouseout', (e) => {
      if (!e.relatedTarget) this._mouse.inside = false;
    });
    if (win.document?.addEventListener) {
      on(win.document, 'visibilitychange', () => {
        if (win.document.visibilityState === 'visible') this._onFocus();
      });
    }
  },

  // ------------------------------------------------------------------ #
  //  Triggers from outside
  // ------------------------------------------------------------------ #

  /** Window regains focus: briefly "perk up". */
  _onFocus() {
    this.idleSec = 0;
    if (!this.cfg.enabled || !this.quiet) return;
    this._pulses.push({ ch: { Fcl_BRW_Surprised: 0.3 }, t: 0, a: 0.12, h: 0.8, r: 0.7 });
    this._startGaze('camera', 2.2);
    this._startGesture('earFlick', { side: 'both' });
  },

  _onLeaveQuiet() {
    // Speaking/animation starts: discard running things immediately so that nothing
    // carries over into the new state. Do NOT write gaze targets back, the
    // new state has set its own targets.
    this._endGaze(false);
    this._gestures = [];
    this._pulses = [];
  },
};
