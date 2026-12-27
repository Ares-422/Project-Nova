// src/core/IdleLife.js
//
// "Liveliness" layer for the idle state. Runs in addition to
// IdleAnimationManager (head, blinking, microsaccades, sway) and adds:
//
//   Face      Brow micro-movement, resting mouth + breath puff, pupil breathing,
//             lids follow the gaze (lid bias for IdleAnimationManager)
//   Gaze      Gaze jumps: camera, chat input field (while typing), side,
//             upwards, mouse following, focus reaction
//   Body      Weight shifting, shoulder breathing, procedural gestures
//             (shrug, sigh, curious head tilt)
//   Creature  Ear drift + ear flick (CatEar1_*), tail sway/wag
//             (via WindManager.setCategoryImpulse)
//   Behavior  random intervals, no repetition of the same action,
//             tiredness when idle for a long time (lids, slower blinking,
//             yawning), reset on mouse/keyboard/focus/speaking
//
// IMPORTANT regarding call order: update() MUST run after vrmController.update()
// (directly after idleAnimationManager.update()). Body offsets are applied
// additively to the RAW bones; VRMHumanoidRig.update() overwrites
// them anew every frame from the normalized bones, so nothing
// accumulates. The ears (CatEar1_*) are not humanoid/spring bones and are
// therefore set ABSOLUTELY (rest quaternion * delta).
//
// The file deliberately has no THREE dependency (only quaternion math by
// hand) so that it can be unit-tested in Node.

import { clamp } from '../utils/helpers.js';
import { DEFAULTS, NOP_LOGGER, deepMerge, smooth } from './idleLife/shared.js';
import { addMethods } from '../utils/mixin.js';
import { inputMethods } from './idleLife/input.js';
import { faceMethods } from './idleLife/face.js';
import { gazeMethods } from './idleLife/gaze.js';
import { gesturesMethods } from './idleLife/gestures.js';
import { bodyMethods } from './idleLife/body.js';
export { envelope } from './idleLife/shared.js';
export { keyframes } from './idleLife/shared.js';

// ---------------------------------------------------------------------------
// IdleLife
// ---------------------------------------------------------------------------

export class IdleLife {
  /**
   * @param {object} opts
   * @param {object} opts.vrm      VRMController (setExpression, hasCustomMorph, getRawBoneNode, vrm.scene)
   * @param {object} opts.idle     IdleAnimationManager
   * @param {object} [opts.wind]   WindManager (setCategoryImpulse)
   * @param {object} [opts.audio]  AudioManager (isPlaying)
   * @param {object} [opts.config] Overrides DEFAULTS (CONFIG.idle.life)
   * @param {() => number} [opts.rng]
   * @param {object} [opts.window] injectable for tests
   * @param {object} [opts.logger]
   */
  constructor({
    vrm,
    idle,
    wind = null,
    audio = null,
    config = {},
    rng = Math.random,
    window: win,
    logger,
  } = {}) {
    this.vrm = vrm;
    this.idle = idle;
    this.wind = wind;
    this.audio = audio;
    this.cfg = deepMerge(DEFAULTS, config);
    this.rng = rng;
    this.logger = logger || NOP_LOGGER;
    this.win = win ?? (typeof window !== 'undefined' ? window : null);

    this.time = 0;
    this.w = 0; // 0..1 fade-in weight (linear), eased via smooth()
    this.quiet = false;

    // Face
    this._pulses = [];
    this._browTimer = this._rand(1.5, 4);
    this._lastBrow = null;
    this._lastWritten = new Map();
    this._channelCache = new Map();
    this._phase = this._rand(0, 100);

    // Gaze
    this._gaze = null;
    this._gazeCooldown = this._rand(2, 5);
    this._lastGaze = null;
    this._mouse = { x: 0, y: 0, t: -999, inside: false };
    this._typingUntil = -1;

    // Body
    this._shift = { target: 0, cur: 0, timer: this._rand(5, 10) };

    // Breathing (own weight: also runs outside calm idle)
    this.breath = { ...this.cfg.breathing };
    this.bw = 0;
    this._bphase = this._rand(0, 1);

    // Gestures
    this._gestures = [];
    this._gestureTimer = this._rand(
      this.cfg.gestures.minIntervalSec * 0.5,
      this.cfg.gestures.maxIntervalSec * 0.7,
    );
    this._lastGesture = null;

    // Tiredness
    this.idleSec = 0;
    this.tired = 0;
    this._yawnTimer = this._rand(this.cfg.tired.yawnMinIntervalSec, this.cfg.tired.yawnMaxIntervalSec);

    // Ears
    this._ears = [];
    this._initEars();

    // Debug / Tests
    this.stats = { gazes: 0, gestures: 0, yawns: 0, brows: 0 };

    this._handlers = [];
    this._bindInput();
  }

  dispose() {
    for (const [target, type, fn] of this._handlers) target.removeEventListener(type, fn);
    this._handlers = [];
    this._endGaze(false);
    this._silenceOutputs();
  }

  /** Change breathing settings at runtime (Shader tab, subsets allowed). */
  configureBreathing(values = {}) {
    for (const [k, v] of Object.entries(values)) {
      if (k in this.breath && Number.isFinite(v)) this.breath[k] = v;
    }
  }

  /** Trigger gestures on purpose (debug/tests): shrug, sigh, curiousTilt, earFlick, tailSwish, yawn. */
  triggerGesture(name, params) {
    this._startGesture(name, params);
  }

  // ------------------------------------------------------------------ #
  //  Frame
  // ------------------------------------------------------------------ #

  update(dt) {
    if (!this.cfg.enabled || !this.vrm?.vrm || !(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;

    const idle = this.idle;
    const poseActive = !!idle?.poseActive;
    const wasQuiet = this.quiet;
    this.quiet =
      !!idle &&
      idle.activeState === 'idle' &&
      !idle.isTransitioning &&
      !idle.movementLocked &&
      !this.audio?.isPlaying &&
      !idle.movementController?.isPlayingExternal;

    // Activity (speaking, listening, clips ...) resets tiredness.
    if (!this.quiet) this.idleSec = 0;

    const fadeStep = this.quiet
      ? dt / Math.max(0.01, this.cfg.fadeInSec)
      : -dt / Math.max(0.01, this.cfg.fadeOutSec);
    this.w = clamp(this.w + fadeStep, 0, 1);
    const we = smooth(this.w);

    if (wasQuiet && !this.quiet) this._onLeaveQuiet();

    this._updateTired(dt);

    // Breath weight: full in calm idle, otherwise activeFactor, lower during clips
    // (clips often bring their own breathing).
    let bTarget = 0;
    if (!poseActive && this.quiet) bTarget = 1;
    else if (idle?.movementController?.isPlayingExternal) bTarget = Math.min(this.breath.activeFactor, 0.4);
    else if (idle && !poseActive) bTarget = this.breath.activeFactor;
    this.bw += (bTarget - this.bw) * (1 - Math.exp(-dt * 2));
    if (Math.abs(bTarget - this.bw) < 0.002) this.bw = bTarget;
    const bwe = smooth(this.bw);

    const ambientOn = this.w > 0 || this.quiet;
    if (!ambientOn && bwe <= 0.001) {
      // Nothing left to do - zero everything once (flush only writes changes).
      this._acc = this._newAcc();
      this._accB = this._newAcc();
      this._flush(0);
      this._publishToIdle(0);
      this._applyEars(0, 0);
      this._applyWind(0, 0);
      return;
    }

    this._acc = this._newAcc();
    this._accB = this._newAcc();

    if (ambientOn) {
      this._updateFaceAmbient(dt, we);
      this._updateGaze(dt);
      this._updateGestures(dt);
      if (poseActive) {
        this._acc.bones.clear();
        this._acc.hipsX = 0;
        this._acc.hipsY = 0;
        for (const ear of Object.values(this._acc.ear)) {
          ear.x = 0;
          ear.y = 0;
          ear.z = 0;
        }
        this._acc.tailX = 0;
        this._acc.wind.hair = 0;
        this._acc.wind.bust = 0;
        this._acc.wind.catEar = 0;
      } else {
        this._updateBody(dt, we);
        this._updateCreature(dt, we);
      }
      this._updateLids(we);
    } else {
      this._publishToIdle(0);
    }
    if (!poseActive) this._updateBreathing(dt);

    this._flush(ambientOn ? we : 0);
    this._applyBones(we, this._acc);
    this._applyBones(bwe, this._accB);
    if (!poseActive) this._applyEars(we, bwe);
    this._applyWind(poseActive ? 0 : we, poseActive ? 0 : bwe);
  }

  _newAcc() {
    return {
      face: new Map(),
      bones: new Map(),
      ear: { L: { x: 0, y: 0, z: 0 }, R: { x: 0, y: 0, z: 0 } },
      hipsX: 0,
      hipsY: 0,
      tailX: 0,
      wind: { hair: 0, bust: 0, catEar: 0 },
      lid: 0,
    };
  }

  _face(name, v) {
    if (v) this._acc.face.set(name, (this._acc.face.get(name) || 0) + v);
  }

  _bone(name, x = 0, y = 0, z = 0, acc = this._acc) {
    const b = acc.bones.get(name) || { x: 0, y: 0, z: 0 };
    b.x += x;
    b.y += y;
    b.z += z;
    acc.bones.set(name, b);
  }

  /** For debug/tests. */
  snapshot() {
    return {
      time: this.time,
      weight: this.w,
      breathWeight: this.bw,
      quiet: this.quiet,
      tired: this.tired,
      idleSec: this.idleSec,
      gaze: this._gaze?.kind ?? null,
      gestures: this._gestures.map((g) => g.name),
      stats: { ...this.stats },
    };
  }
}

addMethods(IdleLife, inputMethods, faceMethods, gazeMethods, gesturesMethods, bodyMethods);
