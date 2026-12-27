// src/managers/idleAnimation/procedural.js
// Blinking, head, breathing, sway and smile.

import { CONFIG } from '../../../config/default.config.js';
import { lerp, rand } from '../../utils/helpers.js';
import { logger } from './shared.js';

/** Methods of IdleAnimationManager; `this` is the IdleAnimationManager instance. */
export const proceduralMethods = {
  _updateBlink(deltaTime) {
    const blinkCfg = CONFIG.idle.blink || {};
    this.blinkTimer += deltaTime;
    if (this.blinkTimer > this.nextBlink) {
      this.blinkTimer = 0;
      this.nextBlink = rand(this.config.blinkMin, this.config.blinkMax) * (this.lifeBlinkIntervalScale || 1);
      this._chooseBlinkStyle(blinkCfg);
    }
    const speed = this.config.blinkSpeed * (this.lifeBlinkSpeedScale || 1);
    const blinkDelta = (this.blinkTimer < 0.1 ? deltaTime : -deltaTime) * speed;
    this.blinkVal = Math.max(0, Math.min(1, this.blinkVal + blinkDelta));

    // Base closure (tired / looking down) acts like an eyelid floor.
    const bias = Math.max(0, Math.min(0.6, this.lifeLidBias || 0));
    const hasSideBlink = !!(
      this.vrm.expressionManager?.getExpression?.('blinkLeft') &&
      this.vrm.expressionManager?.getExpression?.('blinkRight')
    );

    if (this._blinkStyle === 'both' || !hasSideBlink) {
      this.vrm.setExpression('blink', Math.max(this.blinkVal, bias));
      if (hasSideBlink) {
        this.vrm.setExpression('blinkLeft', 0);
        this.vrm.setExpression('blinkRight', 0);
      }
    } else {
      // One-sided blink (wink): the base closure stays on both
      // eyes, only the chosen side closes additionally down to blinkVal.
      const extra = Math.max(0, this.blinkVal - bias);
      this.vrm.setExpression('blink', bias);
      this.vrm.setExpression('blinkLeft', this._blinkStyle === 'left' ? extra : 0);
      this.vrm.setExpression('blinkRight', this._blinkStyle === 'right' ? extra : 0);
    }
    // FIX: this used to still contain this.vrm.setExpression('neutral', 1.0) -
    // that was taken 1:1 from Riko even though the comment at the top of the
    // file explicitly lists it as "deliberately not adopted" (conflicts with
    // ExpressionManager.applyManifestBlend). Because it ran EVERY frame, it
    // reset the neutral value computed by applyManifestBlend back to full
    // strength 60x/sec and thus bleached/damped every emotion.
    // ExpressionManager.reset()/resetExpressions() already sets neutral
    // correctly when a reset is actually intended.
  },

  /**
   * Determines the next blink: both-sided (normal case), one-sided (rare)
   * or a double blink (shortly after the previous blink).
   */
  _chooseBlinkStyle(cfg = {}) {
    const asym = cfg.asymmetricChance ?? 0.12;
    const dbl = cfg.doubleChance ?? 0.15;
    const gap = cfg.doubleGapSec ?? [0.28, 0.4];

    // Double blink: the follow-up blink comes after only a short pause and
    // has the same style - never two double blinks in a row.
    if (!this._lastBlinkWasDouble && Math.random() < dbl) {
      this._lastBlinkWasDouble = true;
      this.nextBlink = rand(gap[0], gap[1]);
      return;
    }
    this._lastBlinkWasDouble = false;
    this._blinkStyle = Math.random() < asym ? (Math.random() < 0.5 ? 'left' : 'right') : 'both';
  },

  _updateTransition(deltaTime) {
    if (this.isTransitioning) {
      this.transitionTimer += deltaTime;
      const isCentered = this._centerHead(deltaTime, this.config.transitionEaseSpeed);

      const minTransitionTime = 0.4;
      if (isCentered && this.transitionTimer >= minTransitionTime) {
        this.isTransitioning = false;
        this.movementLocked = true;
        this.movementLockTimer = 0;
        this.headVelocity = { x: 0, y: 0, z: 0 };
        logger.debug(`Transition complete, movement locked for ${this.config.transitionLockDuration}s`);
      }
    } else if (this.movementLocked) {
      this.movementLockTimer += deltaTime;
      this.headTgt = { x: 0, y: 0, z: 0 };
      this._updateHeadPhysics(deltaTime);
      this.eyeTgtPos.set(0, 0, 5);
      this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, 0.05);

      if (this.movementLockTimer >= this.config.transitionLockDuration) {
        this.movementLocked = false;
        logger.debug(`Movement unlocked, ${this.activeState} animations starting`);
      }
    }
  },

  _centerHead(deltaTime, easeSpeed) {
    this.headCur.x += (0 - this.headCur.x) * easeSpeed;
    this.headCur.y += (0 - this.headCur.y) * easeSpeed;
    this.headCur.z += (0 - this.headCur.z) * easeSpeed;
    this.headVelocity.x *= 0.9;
    this.headVelocity.y *= 0.9;
    this.headVelocity.z *= 0.9;

    this.eyeTgtPos.set(0, 0, 5);
    this.eyeLookAtTarget.position.lerp(this.eyeTgtPos, easeSpeed * 1.5);

    const threshold = 0.02;
    return (
      Math.abs(this.headCur.x) < threshold &&
      Math.abs(this.headCur.y) < threshold &&
      Math.abs(this.headCur.z) < threshold
    );
  },

  _updateHeadPhysics(deltaTime) {
    const stateMultiplier = this.config.stateAcceleration[this.activeState] || 1.0;
    const acc = this.config.headAcceleration * stateMultiplier;
    const damp = this.config.headDamping;

    const smoothEase = (cur, tgt, vel) => {
      const diff = tgt - cur;
      const force = diff * acc;
      const newVel = (vel + force) * damp;
      const newVal = cur + newVel * deltaTime * 60;
      return { value: newVal, velocity: newVel };
    };

    let res = smoothEase(this.headCur.x, this.headTgt.x, this.headVelocity.x);
    this.headCur.x = res.value;
    this.headVelocity.x = res.velocity;

    res = smoothEase(this.headCur.y, this.headTgt.y, this.headVelocity.y);
    this.headCur.y = res.value;
    this.headVelocity.y = res.velocity;

    res = smoothEase(this.headCur.z, this.headTgt.z, this.headVelocity.z);
    this.headCur.z = res.value;
    this.headVelocity.z = res.velocity;
  },

  _updateBreathing(deltaTime) {
    this.breathingPhase += deltaTime * this.config.breathingSpeed * Math.PI * 2;
    const breathVal = (Math.sin(this.breathingPhase) + 1) * 0.5;
    const breathOffset = breathVal * this.config.breathingIntensity;

    const chest = this.vrm.getBoneNode('chest') || this.vrm.getBoneNode('upperChest');
    if (chest) chest.rotation.x = breathOffset;

    const spine = this.vrm.getBoneNode('spine');
    if (spine) spine.rotation.x = breathOffset * 0.5 + this.bodyCur.x;
  },

  _updateMicrosaccades(deltaTime) {
    this.microsaccadeTimer += deltaTime;
    if (this.microsaccadeTimer > this.microsaccadeInterval) {
      if (Math.random() < this.config.microsaccadeChance) {
        const jitterX = (Math.random() - 0.5) * this.config.microsaccadeAmount;
        const jitterY = (Math.random() - 0.5) * this.config.microsaccadeAmount * 0.5;
        this.eyeLookAtTarget.position.x += jitterX;
        this.eyeLookAtTarget.position.y += jitterY;
      }
      this.microsaccadeInterval = 1.0 + Math.random() * 2.0;
      this.microsaccadeTimer = 0;
    }
  },

  /**
   * Gentle, random body sway (in addition to breathing). Pauses while an
   * external full-body animation runs (gesture_/emotion_/random idle_), so
   * it does not compete with that animation's own spine movement.
   */
  _updateBodySway(deltaTime) {
    if (this.movementController?.isPlayingExternal) return;

    this.bodyTimer += deltaTime;
    if (this.bodyTimer > 2.8) {
      this.bodyTgt.x = rand(-this.config.sway * 0.5, this.config.sway * 0.5);
      this.bodyTimer = 0;
    }
    this.bodyCur.x += (this.bodyTgt.x - this.bodyCur.x) * 0.01;
  },

  /**
   * Keeps the arms in a relaxed pose down (the VRM rest pose is mostly a T-pose).
   * Pauses during external full-body animations so their own
   * arm movement (e.g. in gesture_wave) is not overwritten.
   */
  /**
   * Spontaneous smile: at random intervals fades the visemes ee/oh/ou to the
   * target values configured by the user (produces a subtle, natural smiling
   * look instead of a broad 'happy' expression). Runs ONLY in the pure idle
   * state - aborts immediately as soon as talking/listening/thinking begins,
   * so it does not fight LipSync over the same blendshapes.
   */
  _updateSpontaneousSmile(deltaTime) {
    const cfg = CONFIG.idle.spontaneousSmile;
    if (!cfg?.enabled) return;

    const em = this.vrm.expressionManager;
    if (!em) return;

    // Combine visemes + raw morphs into a single target list.
    const smileTargets = { ...cfg.targets, ...(cfg.morphs || {}) };
    const setSmileChannel = (key, value) => {
      if (em.getExpression(key)) em.setValue(key, value);
      else if (this.vrm.hasCustomMorph?.(key)) this.vrm.setCustomMorphValue(key, value);
    };

    const notIdle = this.activeState !== 'idle' || this.isTransitioning || this.movementLocked;
    const talkingAudio = this.audioManager?.isPlaying;

    // State change during an ongoing smile -> abort cleanly instead of
    // leaving the visemes stuck at an intermediate value.
    if (notIdle || talkingAudio) {
      if (this._smilePhase !== 'waiting') {
        for (const key of Object.keys(this._smileValues)) {
          setSmileChannel(key, 0);
          this._smileValues[key] = 0;
        }
        this._smilePhase = 'waiting';
        this._smileWaitTimer = 0;
        this._smileNextAt = rand(cfg.minIntervalSec, cfg.maxIntervalSec);
      }
      return;
    }

    const targets = smileTargets;

    switch (this._smilePhase) {
      case 'waiting':
        this._smileWaitTimer += deltaTime;
        if (this._smileWaitTimer >= this._smileNextAt) {
          this._smilePhase = 'fadeIn';
          this._smilePhaseTimer = 0;
        }
        break;

      case 'fadeIn': {
        this._smilePhaseTimer += deltaTime;
        const t = Math.min(1, this._smilePhaseTimer / cfg.fadeInSec);
        for (const key of Object.keys(targets)) {
          this._smileValues[key] = lerp(0, targets[key], t);
        }
        if (t >= 1) {
          this._smilePhase = 'hold';
          this._smilePhaseTimer = 0;
        }
        break;
      }

      case 'hold':
        this._smilePhaseTimer += deltaTime;
        if (this._smilePhaseTimer >= cfg.holdSec) {
          this._smilePhase = 'fadeOut';
          this._smilePhaseTimer = 0;
        }
        break;

      case 'fadeOut': {
        this._smilePhaseTimer += deltaTime;
        const t = Math.min(1, this._smilePhaseTimer / cfg.fadeOutSec);
        for (const key of Object.keys(targets)) {
          this._smileValues[key] = lerp(targets[key], 0, t);
        }
        if (t >= 1) {
          this._smilePhase = 'waiting';
          this._smileWaitTimer = 0;
          this._smileNextAt = rand(cfg.minIntervalSec, cfg.maxIntervalSec);
        }
        break;
      }
    }

    if (this._smilePhase !== 'waiting') {
      for (const key of Object.keys(this._smileValues)) {
        setSmileChannel(key, this._smileValues[key]);
      }
    }
  },

  _applyRestArmPose() {
    // FIX: previously paused ONLY during external one-offs (gestures/emotions),
    // not during the permanently running base idle animation. As a result two
    // systems fought over the same arm bones every frame - visible as arms
    // suddenly swinging far out in the breathing rhythm.
    if (this.movementController?.isPlayingExternal || this.movementController?.baseAction) return;

    const leftArm = this.vrm.getBoneNode('leftUpperArm');
    const rightArm = this.vrm.getBoneNode('rightUpperArm');
    if (leftArm) leftArm.rotation.z = -1.2;
    if (rightArm) rightArm.rotation.z = 1.2;
  },

  _applyToVRM() {
    if (this.poseActive) return;

    // Prefer the neck, but fall back to the head. Several VRMs expose a head
    // bone without a normalized neck mapping; previously that made all idle
    // head motion silently disappear.
    const neck = this.vrm.getBoneNode('neck') || this.vrm.getRawBoneNode?.('neck');
    const head = this.vrm.getBoneNode('head') || this.vrm.getRawBoneNode?.('head');
    if (neck) {
      neck.rotation.x = this.headCur.x;
      neck.rotation.y = this.headCur.y;
      neck.rotation.z = this.headCur.z;
      neck.updateMatrix();
    } else if (head) {
      head.rotation.x = this.headCur.x;
      head.rotation.y = this.headCur.y;
      head.rotation.z = this.headCur.z;
      head.updateMatrix();
    } else {
      logger.warn('Idle head motion: neither normalized nor raw head/neck bone found');
    }

    this._applyRestArmPose();

    const spine = this.vrm.getBoneNode('spine');
    if (spine) spine.rotation.x = this.bodyCur.x;

    // Audio-reactive upper-body movement, only while actually speaking.
    // Additive on top of the value set by the base idle animation this
    // frame - see the _applyRestArmPose comment on why additive instead of
    // absolute matters, to avoid reproducing the same conflict.
    if (this.activeState === 'talking' && this._talkEnergy > 0.001) {
      const energy = Math.min(1, this._talkEnergy * 6);
      const chest = this.vrm.getBoneNode('upperChest') || this.vrm.getBoneNode('chest');
      const lShoulder = this.vrm.getBoneNode('leftShoulder');
      const rShoulder = this.vrm.getBoneNode('rightShoulder');

      if (chest) {
        chest.rotation.z += Math.sin(this._talkSwayPhase * 2.6) * energy * 0.03;
        chest.rotation.x += energy * 0.02;
      }
      if (lShoulder) {
        lShoulder.rotation.z += Math.sin(this._talkSwayPhase * 3.1) * energy * 0.04;
      }
      if (rShoulder) {
        rShoulder.rotation.z -= Math.sin(this._talkSwayPhase * 3.1 + 0.6) * energy * 0.04;
      }
    }
  },
};
