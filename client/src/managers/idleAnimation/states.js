// src/managers/idleAnimation/states.js
// Behaviour per state: idle, listening, thinking, talking.

import { rand } from '../../utils/helpers.js';

/** Methods of IdleAnimationManager; `this` is the IdleAnimationManager instance. */
export const statesMethods = {
  // ------------------------------------------------------------------ #
  //  State: idle - look-around with look-at-user
  // ------------------------------------------------------------------ #

  _updateIdleState(deltaTime, cfg) {
    this.headTimer += deltaTime;
    this.eyeTimer += deltaTime;

    if (this.idleLookingAtUser) {
      this.idleLookAtUserTimer -= deltaTime;
      if (this.idleLookAtUserTimer <= 0) {
        this.idleLookingAtUser = false;
        this.headTimer = 0;
      }
    } else if (this.headTimer > cfg.lookDuration) {
      if (Math.random() < cfg.lookAtUserChance) {
        this.idleLookingAtUser = true;
        this.idleLookAtUserTimer = rand(cfg.lookAtUserDurationMin, cfg.lookAtUserDurationMax);
        this.headTgt.x = 0;
        this.headTgt.y = 0;
        this.headTgt.z = 0;
        if (cfg.lookAtUserEyeReset) this.eyeTgtPos.set(0, 0, 5);
        this.headTimer = 0;
      } else if (Math.random() < cfg.lookChangeChance) {
        const angle = Math.random() * Math.PI * 2;
        const rangeMult = 0.6 + Math.random() * 0.4;

        this.headTgt.x = Math.sin(angle) * cfg.headRangeX * rangeMult;
        this.headTgt.y = Math.cos(angle) * cfg.headRangeY * rangeMult;
        this.headTgt.z = rand(-cfg.headRangeZ, cfg.headRangeZ) * rangeMult;

        this.eyeTgtPos.x = Math.sin(angle) * cfg.eyeRange;
        this.eyeTgtPos.y = Math.cos(angle) * cfg.eyeRange * 0.4;
        this.eyeTgtPos.z = 5 + Math.cos(angle) * 1.5;

        this.headTimer = 0;
      }
    }

    this._updateHeadPhysics(deltaTime);
    this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, 0.025);
  },

  // ------------------------------------------------------------------ #
  //  State: listening - focus on user, side glances, deterministic nods
  // ------------------------------------------------------------------ #

  _updateListeningState(deltaTime, cfg) {
    this.headTimer += deltaTime;
    this.eyeTimer += deltaTime;

    if (this.listeningSideLook) {
      this.listeningSideLookTimer -= deltaTime;
      if (this.listeningSideLookTimer <= 0) {
        this.listeningSideLook = false;
        this.headTgt.y = 0;
        this.eyeTgtPos.set(0, 0, 5);
      }
    } else if (Math.random() < cfg.sideLookChance * deltaTime) {
      this.listeningSideLook = true;
      this.listeningSideLookTimer = rand(cfg.sideLookDurationMin, cfg.sideLookDurationMax);
      this.listeningSideDirection = Math.random() < 0.5 ? -1 : 1;

      this.headTgt.y = cfg.sideLookHeadTurn * this.listeningSideDirection;
      this.eyeTgtPos.x = cfg.sideLookEyeRange * this.listeningSideDirection;
      this.eyeTgtPos.y = 0;
      this.eyeTgtPos.z = 5;
    }

    // Deterministic nods: run on a fixed cycle, not randomly.
    const nodCycleDuration = cfg.nodCycleDuration || 2.5;
    const nodActivePortion = cfg.nodActivePortion || 0.4;
    const cycleTime = this.stateTimer % nodCycleDuration;
    const cyclePhase = cycleTime / nodCycleDuration;

    if (!this.listeningSideLook) {
      if (cyclePhase < nodActivePortion) {
        const nodProgress = cyclePhase / nodActivePortion;
        const nodPhase = nodProgress * Math.PI * 2 * (cfg.nodCount || 2);
        const nodAmount = Math.sin(nodPhase) * this.config.headNod * cfg.nodIntensity;
        this.headTgt.x = nodAmount;
      } else {
        this.headTgt.x *= 0.9;
      }

      if (cfg.focusOnUser && this.eyeTimer > 2.0) {
        this.eyeTgtPos.x = rand(-1, 1);
        this.eyeTgtPos.y = rand(-0.5, 0.5);
        this.eyeTgtPos.z = 5;
        this.eyeTimer = 0;
      }
    }

    this._updateHeadPhysics(deltaTime);
    this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, 0.03);
  },

  // ------------------------------------------------------------------ #
  //  State: thinking - Eyes-lead-Head, kontemplative Blickrichtungen
  // ------------------------------------------------------------------ #

  _updateThinkingState(deltaTime, cfg) {
    this.headTimer += deltaTime;
    this.eyeTimer += deltaTime;
    this.eyeLeadTimer += deltaTime;

    if (this.thinkingLookingAtUser) {
      this.thinkingLookAtUserTimer -= deltaTime;
      if (this.thinkingLookAtUserTimer <= 0) {
        this.thinkingLookingAtUser = false;
        this.headTimer = 0;
      }
    } else if (this.headTimer > cfg.lookDuration) {
      if (Math.random() < cfg.lookAtUserChance) {
        this.thinkingLookingAtUser = true;
        this.thinkingLookAtUserTimer = rand(cfg.lookAtUserDurationMin, cfg.lookAtUserDurationMax);
        this.eyeTgtPos.set(0, 0, 5);
        this._pendingHeadTarget = { x: 0, y: 0, z: 0 };
        this.eyeLeadTimer = 0;
        this.headTimer = 0;
      } else if (Math.random() < cfg.lookChangeChance) {
        const angle = Math.random() * Math.PI * 1.6 - Math.PI * 0.3;
        const upBias = cfg.lookUpBias * 0.25;

        const newHeadX = Math.sin(angle) * cfg.headRangeX + upBias;
        const newHeadY = Math.cos(angle) * cfg.headRangeY;
        const newHeadZ = rand(-cfg.headRangeZ, cfg.headRangeZ);

        // Eyes move FIRST - the head follows only after eyeLeadTime.
        const eyeSync = Math.random() < cfg.eyeHeadSync;
        if (eyeSync) {
          this.eyeTgtPos.x = Math.sin(angle) * cfg.eyeRange * cfg.eyeLeadAmount;
          this.eyeTgtPos.y = (cfg.eyeRange * 0.6 + upBias * 10) * cfg.eyeLeadAmount;
          this.eyeTgtPos.z = 4;
        } else {
          const divergeAngle = Math.random() * Math.PI * 2;
          this.eyeTgtPos.x = Math.sin(divergeAngle) * cfg.eyeRange * 0.6;
          this.eyeTgtPos.y = cfg.eyeRange * 0.4;
          this.eyeTgtPos.z = 5;
        }

        this._pendingHeadTarget = { x: newHeadX, y: newHeadY, z: newHeadZ };
        this.eyeLeadTimer = 0;
        this.headTimer = 0;
      }
    }

    if (this._pendingHeadTarget && this.eyeLeadTimer >= cfg.eyeLeadTime) {
      this.headTgt.x = this._pendingHeadTarget.x;
      this.headTgt.y = this._pendingHeadTarget.y;
      this.headTgt.z = this._pendingHeadTarget.z;
      this._pendingHeadTarget = null;
    }

    this._updateHeadPhysics(deltaTime);
    this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, 0.04);
  },

  // ------------------------------------------------------------------ #
  //  State: talking - variable nod intensity/frequency + tilts
  // ------------------------------------------------------------------ #

  _updateTalkingState(deltaTime, cfg) {
    this.headTimer += deltaTime;
    this.eyeTimer += deltaTime;
    this.talkingNodPhase += deltaTime;

    // Smooth the speech energy (RMS) - drives the upper-body/shoulder
    // movement further below in _applyToVRM() so that while speaking more
    // actually moves than just the head (see the conflict comment there for
    // why it is set additively instead of absolutely).
    const rms = this.lipSyncManager?.getCurrentRMS?.() ?? 0;
    this._talkEnergy += (rms - this._talkEnergy) * Math.min(1, deltaTime * 5);
    this._talkSwayPhase += deltaTime;

    // Periodically re-randomize the nod parameters for natural variation.
    if (this.stateTimer > this.talkingNextNodChange) {
      const freqVariation = 1 + (Math.random() * 2 - 1) * cfg.nodFrequencyVariation;
      this.talkingCurrentNodFreq = cfg.nodFrequency * freqVariation;

      const intensityVariation = 1 + (Math.random() * 2 - 1) * cfg.nodIntensityVariation;
      this.talkingCurrentNodIntensity = cfg.nodIntensity * intensityVariation;

      this.talkingNextNodChange = this.stateTimer + cfg.nodChangeInterval * (0.7 + Math.random() * 0.6);
    }

    // Actively nod 85% of the time, with micro-pauses in between.
    const nodActive = Math.random() > 0.15;
    if (nodActive) {
      const nodPhase = (this.talkingNodPhase * this.talkingCurrentNodFreq * Math.PI * 2) % (Math.PI * 2);
      const rawNod = Math.sin(nodPhase);
      const nodVariation = rawNod * (0.7 + Math.random() * 0.3);
      const nodStrength = nodVariation * this.talkingCurrentNodIntensity * cfg.nodVariation;
      this.headTgt.x = nodStrength * this.config.headNod;
    } else {
      this.headTgt.x *= 0.9;
    }

    // Head tilts for emphasis.
    if (Math.random() < cfg.tiltChance * deltaTime) {
      const tiltDirection = Math.random() < 0.5 ? -1 : 1;
      this.headTgt.z = cfg.tiltIntensity * tiltDirection * (0.6 + Math.random() * 0.4);
    }

    // Occasional head turns for emphasis (rarer than tilts).
    if (Math.random() < cfg.occasionalTurn * deltaTime * 0.5) {
      this.headTgt.y = rand(-this.config.headTurn * 0.15, this.config.headTurn * 0.15);
    }

    // Gentle decay of turns/tilts (not abrupt).
    this.headTgt.y *= 0.95;
    this.headTgt.z *= 0.94;

    if (this.eyeTimer > 2.5) {
      const eyeShift = Math.random() * 0.4 - 0.2;
      this.eyeTgtPos.x = Math.sin(eyeShift) * cfg.eyeRange * 0.3;
      this.eyeTgtPos.y = rand(-1, 1);
      this.eyeTgtPos.z = 5;
      this.eyeTimer = 0;
    }

    this._updateHeadPhysics(deltaTime);
    this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, 0.025);
  },

  // ------------------------------------------------------------------ #
  //  Animation cues (audio-driven, taken over unchanged from Fix #2)
  // ------------------------------------------------------------------ #

  _updateScheduledCues(deltaTime) {
    if (!this.audioManager || !this.audioManager.isPlaying) return;

    const t = this.audioManager.getCurrentTime();

    for (const cue of this._scheduledCues) {
      if (!cue.started && t >= cue.start) {
        cue.started = true;
        if (cue.name) this.vrm.setExpression(cue.name, 1.0);
      }
      if (!cue.ended && cue.started && cue.duration > 0 && t >= cue.start + cue.duration) {
        cue.ended = true;
        if (cue.name) this.vrm.setExpression(cue.name, 0.0);
      }
    }

    this._scheduledCues = this._scheduledCues.filter((c) => !c.ended);
  },
};
