// src/core/AnimationMixerController.js

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { mixamoVRMRigMap } from '../utils/mixamoVRMRigMap.js';
import { CONFIG } from '../../config/default.config.js';
import { createLogger, resolvePath } from '../utils/helpers.js';

const logger = createLogger('AnimationMixerController', CONFIG.debug.logLevel);

export class AnimationMixerController {
  constructor(vrmController, sceneManager) {
    this.vrm = vrmController;
    this.sceneManager = sceneManager;
    this.mixer = null;
    this.currentAction = null;
    this.isPlaying = false;
    this.type = null;
    this._onFinishedCallback = null;
    this._fadeDuration = 0.3;
  }

  init() {
    if (!this.vrm.vrm) {
      throw new Error('VRM not loaded, cannot initialize AnimationMixerController');
    }

    this.mixer = new THREE.AnimationMixer(this.vrm.vrm.scene);
    this.mixer.addEventListener('finished', (e) => {
      if (this._onFinishedCallback) {
        this._onFinishedCallback(e);
      }
      this.isPlaying = false;
      this.currentAction = null;
      this.type = null;
      logger.debug('Animation finished');
    });

    logger.info('AnimationMixerController initialized');
  }

  /**
   * @returns {Promise<number>} clip length in seconds (for local timing at
   *   the caller, e.g. movementLocked unlock - see app.js).
   */
  async playMixamo(url, loop = false) {
    if (!this.mixer) this.init();

    try {
      const clip = await this._loadMixamoClip(url);
      const action = this.mixer.clipAction(clip);
      if (loop) {
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = false;
      } else {
        action.setLoop(THREE.LoopOnce);
        action.clampWhenFinished = true;
      }
      action.reset().play();

      this._crossFadeTo(action);
      this.isPlaying = true;
      this.type = 'mixamo';

      logger.info(`Playing Mixamo animation: ${url.split('/').pop()} (loop=${loop})`);
      return clip.duration;
    } catch (err) {
      logger.error('Failed to play Mixamo animation', err);
      throw err;
    }
  }

  /**
   * @returns {Promise<number>} clip length in seconds.
   */
  async playVRMA(url, loop = false) {
    if (!this.mixer) this.init();

    try {
      const clip = await this._loadVRMAClip(url);
      const action = this.mixer.clipAction(clip);
      if (loop) {
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = false;
      } else {
        action.setLoop(THREE.LoopOnce);
        action.clampWhenFinished = true;
      }
      action.reset().play();

      this._crossFadeTo(action);
      this.isPlaying = true;
      this.type = 'vrma';

      logger.info(`Playing VRMA animation: ${url.split('/').pop()} (loop=${loop})`);
      return clip.duration;
    } catch (err) {
      logger.error('Failed to play VRMA animation', err);
      throw err;
    }
  }

  stop(fadeOutDuration = 0.2) {
    if (this.currentAction) {
      if (fadeOutDuration > 0) {
        this.currentAction.fadeOut(fadeOutDuration);
      } else {
        this.currentAction.stop();
      }
      this.currentAction = null;
    }
    this.isPlaying = false;
    this.type = null;
    logger.debug('Animation stopped');
  }

  update(deltaTime) {
    if (this.mixer) {
      this.mixer.update(deltaTime);
    }
  }

  onFinished(callback) {
    this._onFinishedCallback = callback;
  }

  setFadeDuration(duration) {
    this._fadeDuration = Math.max(0, duration);
  }

  async _loadMixamoClip(url) {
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
    const vrmHipsHeight = this.vrm.vrm.humanoid.normalizedRestPose.hips.position[1];
    // Guard against division by zero or negative motion hips height
    const hipsPositionScale = motionHipsHeight > 0 ? vrmHipsHeight / motionHipsHeight : 1;

    const rigMap = { ...mixamoVRMRigMap };
    Object.keys(mixamoVRMRigMap).forEach((k) => {
      const alt = k.replace('mixamorig', 'mixamo');
      if (!rigMap[alt]) {
        rigMap[alt] = mixamoVRMRigMap[k];
      }
    });

    for (const track of clip.tracks) {
      const trackSplitted = track.name.split('.');
      if (trackSplitted.length < 2) continue;

      const mixamoRigName = trackSplitted[0];
      const vrmBoneName = rigMap[mixamoRigName];
      const vrmNodeName = this.vrm.humanoid?.getNormalizedBoneNode(vrmBoneName)?.name;
      const mixamoRigNode =
        asset.getObjectByName(mixamoRigName) ||
        asset.getObjectByName(mixamoRigName.replace('mixamorig', 'mixamo'));

      if (vrmNodeName && mixamoRigNode) {
        const propertyName = trackSplitted[1];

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
            const isVRM0 = this.vrm.vrm.meta?.metaVersion === '0';
            return isVRM0 && i % 2 === 0 ? -v : v;
          });

          tracks.push(
            new THREE.QuaternionKeyframeTrack(`${vrmNodeName}.${propertyName}`, track.times, values),
          );
        } else if (track instanceof THREE.VectorKeyframeTrack) {
          const values = track.values.map((v, i) => {
            const isVRM0 = this.vrm.vrm.meta?.metaVersion === '0';
            const modified = isVRM0 && i % 3 !== 1 ? -v : v;
            return modified * hipsPositionScale;
          });

          tracks.push(new THREE.VectorKeyframeTrack(`${vrmNodeName}.${propertyName}`, track.times, values));
        }
      }
    }

    return new THREE.AnimationClip('vrmAnimation', clip.duration, tracks);
  }

  async _loadVRMAClip(url) {
    const loader = this.vrm.loader;
    const gltf = await loader.loadAsync(resolvePath(url));
    const vrmAnimation = gltf.userData.vrmAnimations?.[0];

    if (!vrmAnimation) {
      throw new Error('No VRM animation found in file');
    }

    const clip = createVRMAnimationClip(vrmAnimation, this.vrm.vrm);
    return clip;
  }

  _crossFadeTo(newAction) {
    if (this.currentAction && this.currentAction !== newAction) {
      this.currentAction.crossFadeTo(newAction, this._fadeDuration, false);
    }
    this.currentAction = newAction;
  }

  dispose() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.currentAction = null;
    this.isPlaying = false;
    logger.info('AnimationMixerController disposed');
  }
}
