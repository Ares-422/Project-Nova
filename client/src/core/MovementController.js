// src/core/MovementController.js
//
// Replaces the earlier AnimationMixerController.js. Single-mixer architecture
// (ported + adapted from the 2nd client, see planning notes):
//
// - ONE THREE.AnimationMixer for EVERYTHING: base idle loop, external one-off
//   animations (gesture_/emotion_/random idle_) AND an additive
//   gesture layer (e.g. waving OVER the idle pose, without replacing it).
// - Every transition is a native crossfade in which the weight sum of the
//   two participating actions always stays ~1.0 - this prevents the
//   T-pose blending problem that can occur with isolated mixer actions
//   without shared weight control.
// - External one-offs fade natively back to the base idle animation instead
//   of simply disappearing (no residual pose flash).
//
// Preserved interface to app.js (compatibility with our
// manifest architecture): playMixamo(url, loop)/playVRMA(url, loop) still
// return Promise<number> (clip length in seconds), stop()/update()
// unchanged and usable.

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { mixamoVRMRigMap } from '../utils/mixamoVRMRigMap.js';
import { stripRootMotionFromClip } from '../utils/clipUtils.js';
import { CONFIG } from '../../config/default.config.js';
import { createLogger, resolvePath } from '../utils/helpers.js';

const logger = createLogger('MovementController', CONFIG.debug.logLevel);

export class MovementController {
  constructor(vrmController, sceneManager) {
    this.vrmController = vrmController;
    this.sceneManager = sceneManager;
    this.mixer = null;

    // Base layer: ONE permanent loop (default: idle_generic), paused while a
    // pose owns the skeleton.
    this.baseAction = null;
    this.baseClip = null;
    this.idleAnimationsPaused = false;

    // Additive gesture layer (e.g. waving over the idle pose).
    this.additiveClips = new Map();
    this.additiveActions = new Map();

    // Which action currently drives the mixer.
    this._activeAction = null;
    this._externalAction = null;
    this._externalFinishListener = null;

    // For IdleAnimationManager gating (arms-down pose/body sway should
    // pause while an external full-body animation is running).
    this.isPlayingExternal = false;
    this.isPlaying = false; // backward compatibility (old property)
    this.isPaused = false;
    this.type = null; // 'mixamo' | 'vrma' | null

    this.crossFadeDuration = 0.35; // base <-> base (currently unused, single layer)
    this.externalFadeDuration = 0.65; // everything involving a one-off
    this._onFinishedCallbacks = new Set();
  }

  init() {
    if (!this.vrmController.vrm) {
      throw new Error('VRM not loaded, cannot initialize MovementController');
    }
    this.mixer = new THREE.AnimationMixer(this.vrmController.vrm.scene);
    logger.info('MovementController initialized');
  }

  // ------------------------------------------------------------------ #
  //  Base idle layer
  // ------------------------------------------------------------------ #

  /**
   * Loads a permanent, endlessly looping base animation (default: the
   * designated idle_ clip, see CONFIG.animationServer.baseIdleClip).
   * Runs during normal idle; held poses pause it. External one-offs blend
   * in/out natively so that no T-pose blending occurs. If loading fails, the
   * avatar stays in the VRM rest pose (fail-soft, as everywhere else here).
   */
  async loadBaseIdleAnimation(url) {
    if (!this.mixer) this.init();
    try {
      const clip = await this._loadMixamoClip(url, {
        stripRootMotion: true,
        clipName: 'base_idle',
        stripHeadTracks: true,
      });
      this.baseClip = clip;
      this.baseAction = this.mixer.clipAction(clip);
      this.baseAction.setLoop(THREE.LoopRepeat, Infinity);
      this.baseAction.clampWhenFinished = false;
      this._setWeight(this.baseAction, 1.0);
      this.baseAction.play();
      this.baseAction.paused = this.idleAnimationsPaused;
      this._activeAction = this.baseAction;
      logger.info(`Base idle animation loaded: ${url.split('/').pop()}`);
      return true;
    } catch (err) {
      logger.error('Base idle animation could not be loaded - avatar stays in rest pose.', err);
      return false;
    }
  }

  setIdleAnimationsPaused(paused) {
    this.idleAnimationsPaused = Boolean(paused);
    if (this.baseAction) this.baseAction.paused = this.idleAnimationsPaused;
    for (const action of this.additiveActions.values()) {
      action.paused = this.idleAnimationsPaused;
    }
  }

  // ------------------------------------------------------------------ #
  //  Additive gesture layer
  // ------------------------------------------------------------------ #

  /**
   * Loads an animation as an ADDITIVE layer (e.g. a wave that lies over the
   * base idle pose instead of replacing it). Weight is controlled via
   * setAdditiveWeight()/playAdditiveOnce().
   */
  async loadAdditiveAnimation(url, name) {
    if (!this.mixer) this.init();
    const isVRMA = url.toLowerCase().endsWith('.vrma');
    try {
      let clip;
      if (isVRMA) {
        clip = await this._loadVRMAClip(url);
        clip = stripRootMotionFromClip(clip, this.vrmController.vrm);
        clip.name = name;
        THREE.AnimationUtils.makeClipAdditive(clip);
      } else {
        clip = await this._loadMixamoClip(url, { stripRootMotion: true, makeAdditive: true, clipName: name });
      }
      this.additiveClips.set(name, clip);
      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.blendMode = THREE.AdditiveAnimationBlendMode;
      this._setWeight(action, 0.0);
      action.play();
      action.paused = this.idleAnimationsPaused;
      this.additiveActions.set(name, action);
      logger.info(`Additive animation loaded (${isVRMA ? 'VRMA' : 'Mixamo'}): ${name}`);
      return true;
    } catch (err) {
      logger.error(`Additive animation '${name}' could not be loaded.`, err);
      return false;
    }
  }

  /** Sets the weight of an additive layer (0..1), optionally faded in over duration. */
  setAdditiveWeight(name, weight, duration = 0.25) {
    const action = this.additiveActions.get(name);
    if (!action) {
      logger.warn(`Additive layer '${name}' not loaded.`);
      return;
    }
    weight = THREE.MathUtils.clamp(weight, 0.0, 1.0);
    if (duration > 0) {
      const currentWeight = action.getEffectiveWeight();
      action._targetWeight = weight;
      action._weightTransitionSpeed = Math.abs(weight - currentWeight) / duration;
    } else {
      this._setWeight(action, weight);
    }
  }

  /** Plays an additive layer once (e.g. a single wave), then fades itself out again. */
  playAdditiveOnce(name, fadeIn = 0.25, fadeOut = 0.25) {
    const action = this.additiveActions.get(name);
    const clip = this.additiveClips.get(name);
    if (!action || !clip) {
      logger.warn(`Additive layer '${name}' not loaded.`);
      return;
    }
    action.setLoop(THREE.LoopOnce, 0);
    action.reset();
    this.setAdditiveWeight(name, 1.0, fadeIn);
    action.play();
    const fadeOutDelayMs = Math.max(0, clip.duration - fadeOut) * 1000;
    setTimeout(() => this.setAdditiveWeight(name, 0.0, fadeOut), fadeOutDelayMs);
  }

  // ------------------------------------------------------------------ #
  //  External one-off animations (gesture_/emotion_/random idle_)
  // ------------------------------------------------------------------ #

  /**
   * @returns {Promise<number>} Clip length in seconds (for local timing
   * by the caller, e.g. movementLocked unlock - see app.js).
   */
  async playMixamo(url, loop = false) {
    if (!this.mixer) this.init();
    try {
      const clip = await this._loadMixamoClip(url, { stripRootMotion: !loop });
      this._playExternalClip(clip, { loop, kind: 'mixamo' });
      logger.info(`Playing Mixamo animation: ${url.split('/').pop()} (loop=${loop})`);
      return clip.duration;
    } catch (err) {
      logger.error('Failed to play Mixamo animation', err);
      throw err;
    }
  }

  /**
   * @returns {Promise<number>} Clip length in seconds.
   */
  async playVRMA(url, loop = false) {
    if (!this.mixer) this.init();
    try {
      let clip = await this._loadVRMAClip(url);
      if (!loop) clip = stripRootMotionFromClip(clip, this.vrmController.vrm);
      this._playExternalClip(clip, { loop, kind: 'vrma' });
      logger.info(`Playing VRMA animation: ${url.split('/').pop()} (loop=${loop})`);
      return clip.duration;
    } catch (err) {
      logger.error('Failed to play VRMA animation', err);
      throw err;
    }
  }

  _playExternalClip(clip, { loop, kind }) {
    if (this.mixer) this.mixer.timeScale = 1;
    this.isPaused = false;
    this._removeExternalFinishListener();

    const newAction = this.mixer.clipAction(clip);
    if (loop) {
      newAction.setLoop(THREE.LoopRepeat, Infinity);
      newAction.clampWhenFinished = false;
    } else {
      newAction.setLoop(THREE.LoopOnce, 0);
      newAction.clampWhenFinished = true;
    }

    const previousExternal = this._externalAction;
    this._crossFadeTo(newAction, this.externalFadeDuration);
    this._externalAction = newAction;
    this.isPlayingExternal = true;
    this.isPlaying = true;
    this.type = kind;

    // Stop the old external action only after the crossfade has finished, otherwise
    // the pose jumps in the middle of the blend.
    if (previousExternal && previousExternal !== newAction) {
      const stale = previousExternal;
      setTimeout(
        () => {
          try {
            stale.stop();
          } catch (e) {
            /* already stopped */
          }
        },
        this.externalFadeDuration * 1000 + 100,
      );
    }

    if (!loop) {
      const listener = (e) => {
        if (e.action !== newAction) return;
        this._handleExternalFinished(newAction);
      };
      this._externalFinishListener = listener;
      this.mixer.addEventListener('finished', listener);
    }
  }

  _handleExternalFinished(action) {
    // Native crossfade back to the base idle animation instead of simply
    // disappearing - avoids a rest-pose flash.
    if (this.baseAction) {
      this._crossFadeTo(this.baseAction, this.externalFadeDuration);
    } else if (this._activeAction === action) {
      action.fadeOut(this.externalFadeDuration);
      this._activeAction = null;
    }

    const stale = action;
    setTimeout(
      () => {
        try {
          stale.stop();
        } catch (e) {
          /* already stopped */
        }
        if (this._externalAction === stale) this._externalAction = null;
      },
      this.externalFadeDuration * 1000 + 100,
    );

    this.isPlayingExternal = false;
    this.isPlaying = false;
    this.isPaused = false;
    this.type = null;
    this._removeExternalFinishListener();

    for (const callback of this._onFinishedCallbacks) callback(action);
  }

  /**
   * Stops the currently running external animation (e.g. a random idle
   * clip that is ended manually instead of running out on its own - see
   * app.js#_stopIdleClip). Blends natively back to the base idle animation.
   */
  stop(fadeOutDuration = 0.2) {
    if (this.mixer) this.mixer.timeScale = 1;
    this.isPaused = false;
    this._removeExternalFinishListener();
    if (this._externalAction) {
      const stale = this._externalAction;
      if (this.baseAction) {
        this._crossFadeTo(this.baseAction, fadeOutDuration);
      } else if (fadeOutDuration > 0) {
        stale.fadeOut(fadeOutDuration);
      } else {
        stale.stop();
      }
      setTimeout(
        () => {
          try {
            stale.stop();
          } catch (e) {
            /* already stopped */
          }
        },
        fadeOutDuration * 1000 + 100,
      );
      this._externalAction = null;
    }
    this.isPlayingExternal = false;
    this.isPlaying = false;
    this.type = null;
    logger.debug('External animation stopped');
  }

  pause() {
    if (!this.mixer || !this.isPlayingExternal || this.isPaused) return false;
    this.mixer.timeScale = 0;
    this.isPaused = true;
    return true;
  }

  resume() {
    if (!this.mixer || !this.isPaused) return false;
    this.mixer.timeScale = 1;
    this.isPaused = false;
    return true;
  }

  togglePause() {
    if (this.isPaused) {
      this.resume();
    } else {
      this.pause();
    }
    return this.isPaused;
  }

  onFinished(callback) {
    if (typeof callback === 'function') this._onFinishedCallbacks.add(callback);
    return () => this._onFinishedCallbacks.delete(callback);
  }

  setFadeDuration(duration) {
    this.externalFadeDuration = Math.max(0, duration);
  }

  // ------------------------------------------------------------------ #
  //  Per frame
  // ------------------------------------------------------------------ #

  update(deltaTime) {
    if (this.mixer) this.mixer.update(deltaTime);
    this._updateAdditiveWeightTransitions(deltaTime);
  }

  _updateAdditiveWeightTransitions(deltaTime) {
    for (const action of this.additiveActions.values()) {
      if (action._targetWeight !== undefined) {
        this._tickWeight(action, deltaTime);
      }
    }
  }

  _tickWeight(action, deltaTime) {
    const current = action.getEffectiveWeight();
    const target = action._targetWeight;
    const speed = action._weightTransitionSpeed || 1.0;
    if (Math.abs(current - target) < 0.01) {
      action.setEffectiveWeight(target);
      delete action._targetWeight;
      delete action._weightTransitionSpeed;
      return;
    }
    const direction = target > current ? 1 : -1;
    const next = current + direction * speed * deltaTime;
    action.setEffectiveWeight(direction > 0 ? Math.min(next, target) : Math.max(next, target));
  }

  // ------------------------------------------------------------------ #
  //  Internal helpers
  // ------------------------------------------------------------------ #

  _setWeight(action, weight) {
    if (!action) return;
    action.enabled = true;
    action.setEffectiveTimeScale(1);
    action.setEffectiveWeight(weight);
  }

  /**
   * Native crossfade between two actions on the same mixer. The
   * outgoing action fades 1 → 0, the new one 0 → 1, the sum stays ~1 -
   * so no rest-pose blending due to incomplete weights.
   */
  _crossFadeTo(newAction, duration) {
    if (!newAction || newAction === this._activeAction) return;
    newAction.reset();
    newAction.setEffectiveTimeScale(1);
    newAction.setEffectiveWeight(1);
    newAction.play();
    if (this._activeAction) {
      this._activeAction.crossFadeTo(newAction, duration, false);
    }
    this._activeAction = newAction;
  }

  _removeExternalFinishListener() {
    if (this._externalFinishListener) {
      try {
        this.mixer.removeEventListener('finished', this._externalFinishListener);
      } catch (e) {
        /* noop */
      }
      this._externalFinishListener = null;
    }
  }

  /**
   * Loads + retargets a Mixamo FBX clip onto the VRM skeleton.
   * Robustness features (rig map fallback mixamorig/mixamo, protection against
   * division by zero for hip height) are kept from the previous
   * implementation; new: stripRootMotion/makeAdditive
   * (ported from the 2nd client).
   */
  async _loadMixamoClip(
    url,
    { stripRootMotion = false, makeAdditive = false, clipName = null, stripHeadTracks = false } = {},
  ) {
    const loader = new FBXLoader();
    loader.setCrossOrigin('anonymous');

    const asset = await loader.loadAsync(resolvePath(url));

    let clip = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com');
    if (!clip && asset.animations?.length) {
      clip = asset.animations[0];
    }
    if (!clip) {
      throw new Error('No animation clip found in FBX file');
    }

    const tracks = [];
    const restRotationInverse = new THREE.Quaternion();
    const parentRestWorldRotation = new THREE.Quaternion();
    const _quatA = new THREE.Quaternion();

    const hips =
      asset.getObjectByName('mixamorigHips') ||
      asset.getObjectByName('mixamoHips') ||
      asset.getObjectByName('Hips');

    if (!hips) {
      throw new Error('Hips bone not found in Mixamo FBX');
    }

    const motionHipsHeight = hips.position.y;
    const vrmHipsHeight = this.vrmController.vrm.humanoid.normalizedRestPose.hips.position[1];
    // Protection against division by zero or negative hip height.
    const hipsPositionScale = motionHipsHeight > 0 ? vrmHipsHeight / motionHipsHeight : 1;

    const rigMap = { ...mixamoVRMRigMap };
    Object.keys(mixamoVRMRigMap).forEach((k) => {
      const alt = k.replace('mixamorig', 'mixamo');
      if (!rigMap[alt]) {
        rigMap[alt] = mixamoVRMRigMap[k];
      }
    });

    const hipsVrmBoneName = rigMap['mixamorigHips'] || 'hips';

    for (const track of clip.tracks) {
      const trackSplitted = track.name.split('.');
      if (trackSplitted.length < 2) continue;

      const mixamoRigName = trackSplitted[0];
      const vrmBoneName = rigMap[mixamoRigName];
      const vrmNodeName = this.vrmController.humanoid?.getNormalizedBoneNode(vrmBoneName)?.name;
      const mixamoRigNode =
        asset.getObjectByName(mixamoRigName) ||
        asset.getObjectByName(mixamoRigName.replace('mixamorig', 'mixamo'));

      if (vrmNodeName && mixamoRigNode) {
        const propertyName = trackSplitted[1];

        // The permanent base idle must never own the head/neck.
        // IdleAnimationManager applies procedural head motion after the mixer;
        // keeping these tracks in the clip can otherwise make the head appear
        // locked or cause the two systems to fight over the same bones.
        if (stripHeadTracks && propertyName === 'quaternion' && ['head', 'neck'].includes(vrmBoneName)) {
          continue;
        }

        mixamoRigNode.getWorldQuaternion(restRotationInverse).invert();
        if (mixamoRigNode.parent) {
          mixamoRigNode.parent.getWorldQuaternion(parentRestWorldRotation);
        }

        if (track instanceof THREE.QuaternionKeyframeTrack) {
          for (let i = 0; i < track.values.length; i += 4) {
            _quatA.fromArray(track.values, i);
            _quatA.premultiply(parentRestWorldRotation).multiply(restRotationInverse);
            _quatA.toArray(track.values, i);
          }

          const values = track.values.map((v, i) => {
            const isVRM0 = this.vrmController.vrm.meta?.metaVersion === '0';
            return isVRM0 && i % 2 === 0 ? -v : v;
          });

          tracks.push(
            new THREE.QuaternionKeyframeTrack(`${vrmNodeName}.${propertyName}`, track.times, values),
          );
        } else if (track instanceof THREE.VectorKeyframeTrack) {
          let values = track.values.map((v, i) => {
            const isVRM0 = this.vrmController.vrm.meta?.metaVersion === '0';
            const modified = isVRM0 && i % 3 !== 1 ? -v : v;
            return modified * hipsPositionScale;
          });

          // Remove root motion (X/Z), keep Y (vertical) -
          // ported from the 2nd client, extends our previous logic, which
          // could not do this before.
          if (stripRootMotion && vrmBoneName === hipsVrmBoneName && propertyName === 'position') {
            values = values.map((v, i) => {
              const component = i % 3;
              if (component === 0) return 0; // X
              if (component === 2) return 0; // Z
              return v; // Y stays (hopping/ducking)
            });
          }

          tracks.push(new THREE.VectorKeyframeTrack(`${vrmNodeName}.${propertyName}`, track.times, values));
        }
      }
    }

    const animationName =
      clipName ||
      url
        .split('/')
        .pop()
        .replace(/\.fbx$/i, '');
    let resultClip = new THREE.AnimationClip(animationName, clip.duration, tracks);

    if (makeAdditive) {
      THREE.AnimationUtils.makeClipAdditive(resultClip);
    }

    return resultClip;
  }

  async _loadVRMAClip(url) {
    const loader = this.vrmController.loader;
    const gltf = await loader.loadAsync(resolvePath(url));
    const vrmAnimation = gltf.userData.vrmAnimations?.[0];

    if (!vrmAnimation) {
      throw new Error('No VRM animation found in file');
    }

    return createVRMAnimationClip(vrmAnimation, this.vrmController.vrm);
  }

  dispose() {
    if (this.mixer) {
      this.mixer.timeScale = 1;
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.baseAction = null;
    this.baseClip = null;
    this.additiveClips.clear();
    this.additiveActions.clear();
    this._activeAction = null;
    this._externalAction = null;
    this.isPlaying = false;
    this.isPlayingExternal = false;
    this.isPaused = false;
    this._onFinishedCallbacks.clear();
    logger.info('MovementController disposed');
  }
}
