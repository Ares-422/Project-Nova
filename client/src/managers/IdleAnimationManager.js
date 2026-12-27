// src/managers/IdleAnimationManager.js
//
// Procedural idle/state behavior (head, eyes, blinking, breathing, body
// sway). Rich state system ported from the 2nd client
// (animation/animationManager.js) and adapted to our architecture:
//
// - Look-at-user with probability + timer (idle, thinking)
// - Side glances while listening (listening)
// - Eyes-lead-head timing while thinking (thinking)
// - Variable nod intensity/frequency with periodic re-randomize +
//   head tilts for emphasis (talking)
//
// Deliberately NOT adopted (see planning notes):
// - Forced `setExpression('neutral', 1.0)` every frame - conflicts with
//   our manifest blending (ExpressionManager.applyManifestBlend), which
//   computes 'neutral' deliberately instead of overwriting it constantly.
// - `applyEyeMovement()` (never called in the original client either, dead
//   code - our existing vrm.lookAt.target system covers that).
// - Audio/LipSync handling - our own LipSyncManager takes care of that unchanged.

import * as THREE from 'three';
import { CONFIG } from '../../config/default.config.js';
import { loadJSON, rand } from '../utils/helpers.js';
import { VALID_STATES, logger } from './idleAnimation/shared.js';
import { addMethods } from '../utils/mixin.js';
import { configMethods } from './idleAnimation/config.js';
import { proceduralMethods } from './idleAnimation/procedural.js';
import { statesMethods } from './idleAnimation/states.js';

export class IdleAnimationManager {
  /**
   * @param {object} vrmController
   * @param {object} sceneManager
   * @param {object|null} audioManager - for scheduleCues timing (audio timeline)
   * @param {object|null} movementController - for gating of the arms-down pose/
   *   body sway during external full-body animations (gesture_/emotion_/
   *   random idle_). Optional - without a movementController the arm pose/
   *   body sway always run (no conflict, since then no external one-offs exist anyway).
   */
  constructor(vrmController, sceneManager, audioManager = null, movementController = null) {
    this.vrm = vrmController;
    this.sceneManager = sceneManager;
    this.audioManager = audioManager;
    this.movementController = movementController;

    // ===== State =====
    this.activeState = 'idle';
    this.previousState = 'idle';
    this.stateTimer = 0;
    this.isTransitioning = false;
    this.transitionTimer = 0;
    this.movementLocked = false;
    this.movementLockTimer = 0;
    this.poseActive = false;

    // ===== Head =====
    this.headTimer = 0;
    this.headTgt = { x: 0, y: 0, z: 0 };
    this.headCur = { x: 0, y: 0, z: 0 };
    this.headVelocity = { x: 0, y: 0, z: 0 };

    // ===== Eyes =====
    this.eyeLookAtTarget = new THREE.Object3D();
    this.eyeLookAtTarget.position.set(0, 0, 5);
    // Add as a child of the VRM scene, NOT as a standalone object -
    // otherwise vrm.lookAt can compute the world position incorrectly if the
    // VRM scene itself is translated/rotated (see 2nd client).
    if (this.vrm.vrm?.scene) {
      this.vrm.vrm.scene.add(this.eyeLookAtTarget);
    }
    this.eyeTgtPos = new THREE.Vector3(0, 0, 5);
    this.eyeTimer = 0;
    this.eyeLeadTimer = 0; // timer for eyes-lead-head (thinking)
    this._pendingHeadTarget = null;

    // ===== Blinking =====
    this.blinkTimer = 0;
    this.nextBlink = 0;
    this.blinkVal = 0;
    this._blinkStyle = 'both'; // 'both' | 'left' | 'right'
    this._lastBlinkWasDouble = false;
    // Set by IdleLife (tiredness / looking down):
    this.lifeLidBias = 0; // 0..0.6 base closure of the eyelids
    this.lifeBlinkSpeedScale = 1; // <1 = slower blinks
    this.lifeBlinkIntervalScale = 1; // >1 = less frequent blinks

    // ===== Idle: Look-at-User =====
    this.idleLookingAtUser = false;
    this.idleLookAtUserTimer = 0;

    // ===== Listening: side glances =====
    this.listeningSideLook = false;
    this.listeningSideLookTimer = 0;
    this.listeningSideDirection = 1;

    // ===== Thinking: Look-at-User =====
    this.thinkingLookingAtUser = false;
    this.thinkingLookAtUserTimer = 0;

    // ===== Talking: variable nod parameters (1:1 Riko values) =====
    this.talkingNodPhase = 0;
    this.talkingCurrentNodFreq = 2.0;
    this.talkingCurrentNodIntensity = 0.2;
    this.talkingNextNodChange = 0;

    // ===== Breathing =====
    this.breathingPhase = 0;

    // ===== Microsaccades =====
    this.microsaccadeTimer = 0;
    this.microsaccadeInterval = 2.0;

    // ===== Body sway (in addition to breathing) =====
    this.bodyTimer = 0;
    this.bodyTgt = { x: 0 };
    this.bodyCur = { x: 0 };

    // ===== Spontaneous smile =====
    this._smilePhase = 'waiting'; // 'waiting' | 'fadeIn' | 'hold' | 'fadeOut'
    this._smileWaitTimer = 0;
    this._smileNextAt = rand(
      CONFIG.idle.spontaneousSmile?.minIntervalSec ?? 8,
      CONFIG.idle.spontaneousSmile?.maxIntervalSec ?? 18,
    );
    this._smilePhaseTimer = 0;
    this._smileValues = { ee: 0, oh: 0, ou: 0 };
    // Additional raw morphs (e.g. Fcl_MTH_Joy, Fcl_EYE_Joy, Fcl_HA_Fung1) so
    // the eyes/teeth smile along - see CONFIG.idle.spontaneousSmile.morphs.
    for (const key of Object.keys(CONFIG.idle.spontaneousSmile?.morphs || {})) {
      this._smileValues[key] = 0;
    }

    // ===== Audio-reactive upper-body movement while speaking =====
    // lipSyncManager is assigned by app.js after construction
    // (see app.js) so that the same RMS calculation used for the LipSync
    // also drives the upper body/shoulders instead of just the mouth.
    this.lipSyncManager = null;
    this._talkEnergy = 0;
    this._talkSwayPhase = 0;

    // ===== Cues (animation_cues from the VRM server, tied to the audio timeline) =====
    this._scheduledCues = [];

    // Configuration (overridden by the plugin, see loadPlugin())
    this.config = {
      headNod: 0.2,
      headTurn: 0.13,
      headTilt: 0.15,

      breathingSpeed: CONFIG.idle.breathingSpeed,
      breathingIntensity: CONFIG.idle.breathingIntensity,
      microsaccadeChance: CONFIG.idle.microsaccadeChance,
      microsaccadeAmount: CONFIG.idle.microsaccadeAmount,

      sway: 0.1,

      blinkMin: CONFIG.idle.blinkMin,
      blinkMax: CONFIG.idle.blinkMax,
      blinkSpeed: CONFIG.idle.blinkSpeed,

      transitionLockDuration: CONFIG.idle.movementLockDuration,
      transitionEaseSpeed: 0.08,

      headAcceleration: CONFIG.idle.headAcceleration,
      headDamping: CONFIG.idle.headDamping,

      // Head physics speed differs per state (listening/talking
      // respond noticeably faster than the calm idle).
      stateAcceleration: {
        idle: 1.0,
        listening: 5.0,
        thinking: 2.0,
        talking: 1.5,
      },
    };

    this.stateConfig = {};
    this._initDefaultConfig();

    this.plugin = null;
    this.currentPluginName = CONFIG.idle.defaultPlugin;
  }

  // ------------------------------------------------------------------ #
  //  Plugin configuration (idle_default.json / idle_active.json)
  // ------------------------------------------------------------------ #

  async loadPlugin(pluginName = CONFIG.idle.defaultPlugin) {
    const url = `${CONFIG.paths.idleAnimations}${pluginName}`;

    try {
      this.plugin = await loadJSON(url);
      this.currentPluginName = pluginName;
      logger.info(`Loaded idle plugin: ${this.plugin.name} v${this.plugin.version}`);
      this._applyPluginConfig();
      return true;
    } catch (err) {
      logger.error(`Failed to load plugin ${pluginName}, using defaults`, err);
      this._initDefaultConfig();
      return false;
    }
  }

  async changePlugin(pluginName) {
    if (pluginName === this.currentPluginName) return true;
    logger.info(`Changing idle plugin to ${pluginName}`);
    return await this.loadPlugin(pluginName);
  }

  // ------------------------------------------------------------------ #
  //  State changes
  // ------------------------------------------------------------------ #

  setState(newState) {
    if (!VALID_STATES.includes(newState)) {
      logger.warn(`Invalid state: ${newState}`);
      return;
    }
    if (this.activeState === newState) return;

    logger.debug(`State transition: ${this.activeState} -> ${newState}`);

    this.previousState = this.activeState;
    this.activeState = newState;
    this.stateTimer = 0;
    this.isTransitioning = true;
    this.transitionTimer = 0;
    this.movementLocked = false;
    this.movementLockTimer = 0;

    // Reset targets to center for a clean transition.
    this.headTgt = { x: 0, y: 0, z: 0 };
    this.eyeTgtPos.set(0, 0, 5);
    this.headTimer = 0;
    this.eyeTimer = 0;
    this.eyeLeadTimer = 0;
    this._pendingHeadTarget = null;

    // Reset state-specific tracking.
    this.idleLookingAtUser = false;
    this.idleLookAtUserTimer = 0;
    this.listeningSideLook = false;
    this.listeningSideLookTimer = 0;
    this.thinkingLookingAtUser = false;
    this.thinkingLookAtUserTimer = 0;
    this.talkingNextNodChange = 0;

    // Fade the state-specific additive pose in/out (see CONFIG.idle.
    // statePoses). Only fade out the previous pose if the new state does not
    // use the same pose (currently each state has at most one).
    const poseCfg = CONFIG.idle.statePoses;
    if (poseCfg?.enabled && this.movementController?.setAdditiveWeight) {
      const prevHasPose = !!poseCfg.clips[this.previousState];
      const nextHasPose = !!poseCfg.clips[newState];
      if (prevHasPose) {
        this.movementController.setAdditiveWeight(`pose_${this.previousState}`, 0, poseCfg.fadeSeconds);
      }
      if (nextHasPose) {
        this.movementController.setAdditiveWeight(`pose_${newState}`, 1, poseCfg.fadeSeconds);
      }
    }
  }

  setMovementLockDuration(duration) {
    this.config.transitionLockDuration = Math.max(0, duration);
  }

  getState() {
    return this.activeState;
  }

  isMovementLocked() {
    return this.movementLocked || this.isTransitioning;
  }

  setPoseActive(active) {
    const next = Boolean(active);
    if (this.poseActive === next) return;
    this.poseActive = next;
    this.movementController?.setIdleAnimationsPaused?.(next);
  }

  // ------------------------------------------------------------------ #
  //  Pro Frame
  // ------------------------------------------------------------------ #

  update(deltaTime) {
    if (!this.vrm.vrm) return;

    if (this.vrm.lookAt && this.vrm.lookAt.target !== this.eyeLookAtTarget) {
      this.vrm.lookAt.target = this.eyeLookAtTarget;
    }

    this._updateBlink(deltaTime);
    this._updateTransition(deltaTime);

    if (!this.isTransitioning && !this.movementLocked) {
      const cfg = this.stateConfig[this.activeState] || {};
      switch (this.activeState) {
        case 'idle':
          this._updateIdleState(deltaTime, cfg);
          break;
        case 'listening':
          this._updateListeningState(deltaTime, cfg);
          break;
        case 'thinking':
          this._updateThinkingState(deltaTime, cfg);
          break;
        case 'talking':
          this._updateTalkingState(deltaTime, cfg);
          break;
      }
    }

    this._updateScheduledCues(deltaTime);
    this._updateMicrosaccades(deltaTime);
    this._updateSpontaneousSmile(deltaTime);

    // Body sway 1:1 like Riko - NO extra breathing (Riko has none)
    // Removing breathing on chest/spine - it caused doubled, restless movement.
    const swayFreq = 2.8;
    const swayEase = 0.01;
    this.bodyTimer += deltaTime;
    if (this.bodyTimer > swayFreq) {
      this.bodyTgt.x = rand(-this.config.sway * 0.5, this.config.sway * 0.5);
      this.bodyTimer = 0;
    }
    this.bodyCur.x += (this.bodyTgt.x - this.bodyCur.x) * swayEase;

    this._applyToVRM();

    this.stateTimer += deltaTime;
  }

  scheduleCues(cues = []) {
    if (!Array.isArray(cues)) return;
    this._scheduledCues = cues.map((c) => ({
      name: c.name,
      start: (c.offset_ms ?? c.start_ms ?? 0) / 1000,
      duration: (c.duration_ms ?? 0) / 1000,
      started: false,
      ended: false,
    }));
  }

  clearScheduledCues() {
    this._scheduledCues = [];
  }

  dispose() {
    this._scheduledCues = [];
    logger.info('IdleAnimationManager disposed');
  }
}

addMethods(IdleAnimationManager, configMethods, proceduralMethods, statesMethods);
