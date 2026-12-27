// src/interaction/TouchInteractionManager.js
//
// Ported from Riko (client/interaction/vrmClickDetector.js +
// touchRegionMap.js) and adapted to our architecture:
//
// - Riko raycasts against VRoid-specific bone names (e.g. "L_CatEar",
//   "FaceEye") and sends the result via HTTP to its own server
//   (sendClickInteraction). Both are model-specific and bound to Riko's
//   backend, so they cannot be reused as-is.
// - Instead, here: the region is determined via the NEAREST VRM humanoid
//   bone (standard bones that EVERY valid VRM has - model-
//   independent), and the reaction runs purely locally via the already
//   existing MovementController/ExpressionManager (no server dependency).
// - Drag-vs-click detection, cooldown and click-pulse effect are
//   conceptually taken from Riko (same values), just rewritten for our
//   manager interfaces (playVRMA/movementLocked/blendToExpression).
//
// Reason for this file: Nova previously had NO click/touch detection
// on the character at all - yet the matching gesture files
// (gesture_headpat.vrma, gesture_touch_ears.vrma, gesture_headpat_swat.vrma,
// gesture_headpat_cover.vrma, ...) were already sitting unused in the animations folder.

import * as THREE from 'three';
import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';

const logger = createLogger('TouchInteractionManager', CONFIG.debug.logLevel);

const DRAG_THRESHOLD_PX = 5; // more mouse movement than this = drag, not a click
const MAX_CLICK_DURATION_MS = 250; // held longer = not a click
const CLICK_COOLDOWN_MS = 500; // minimum delay between two triggered reactions

// Candidate bones per body region. All standard VRM humanoid bones -
// works independently of the concrete model (no VRoid-specific
// bone naming needed like with Riko).
const REGION_BONES = {
  head: ['head'],
  neck: ['neck'],
  chest: ['upperChest', 'chest'],
  belly: ['spine', 'hips'],
  leftArm: ['leftUpperArm', 'leftLowerArm', 'leftShoulder'],
  rightArm: ['rightUpperArm', 'rightLowerArm', 'rightShoulder'],
  leftHand: ['leftHand'],
  rightHand: ['rightHand'],
};

// Region -> reaction: gesture pool (chosen randomly) + optional short
// emotion. All clips already exist in the project (client/src/animations/).
const REGION_REACTIONS = {
  head: { gestures: ['gesture_headpat', 'gesture_headpat', 'gesture_touch_ears'], emotion: 'happy' },
  neck: { gestures: ['gesture_headpat_cover', 'gesture_touch_ears'], emotion: 'surprised' },
  chest: { gestures: ['gesture_headpat_swat', 'gesture_stop_it'], emotion: 'angry' },
  belly: { gestures: ['gesture_shrugging', 'gesture_stop_it'], emotion: 'surprised' },
  leftArm: { gestures: ['gesture_waving', 'gesture_ThumbsUp'], emotion: 'happy' },
  rightArm: { gestures: ['gesture_waving', 'gesture_ThumbsUp'], emotion: 'happy' },
  leftHand: { gestures: ['gesture_ThumbsUp', 'gesture_salute'], emotion: null },
  rightHand: { gestures: ['gesture_ThumbsUp', 'gesture_salute'], emotion: null },
  other: { gestures: ['gesture_woah', 'gesture_Acknowledging'], emotion: null },
};

export class TouchInteractionManager {
  /**
   * @param {object} sceneManager - for renderer/camera
   * @param {object} vrmController
   * @param {object} movementController - for playing the reaction gesture
   * @param {object} idleAnimationManager - for locking idle motion while the gesture runs
   * @param {object} expressionManager - for the short emotion reaction
   */
  constructor(sceneManager, vrmController, movementController, idleAnimationManager, expressionManager) {
    this.sceneManager = sceneManager;
    this.vrmController = vrmController;
    this.movementController = movementController;
    this.idleAnimationManager = idleAnimationManager;
    this.expressionManager = expressionManager;

    this._removeAnimationFinishedListener = this.movementController.onFinished(() => {
      this.expressionManager?.resetSmooth();
    });

    this.raycaster = new THREE.Raycaster();
    this.raycaster.firstHitOnly = true;
    this.mouse = new THREE.Vector2();

    this.meshes = [];
    this._boneWorldPos = new THREE.Vector3();
    this._hitPoint = new THREE.Vector3();

    this._lastReactionTime = 0;
    this._pointerDownTime = 0;
    this._pointerDownPos = { x: 0, y: 0 };
    this._isDragging = false;

    this.enabled = true;

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);

    this._injectClickEffectStyles();
  }

  init() {
    const vrm = this.vrmController.vrm;
    if (!vrm) {
      logger.warn('VRM not loaded yet - TouchInteractionManager cannot be initialized');
      return;
    }

    this.meshes = [];
    vrm.scene.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) this.meshes.push(obj);
    });

    const dom = this.sceneManager.renderer.domElement;
    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerup', this._onPointerUp);

    logger.info(`TouchInteractionManager initialized (${this.meshes.length} meshes, click detection active)`);
  }

  _handlePointerDown(event) {
    this._pointerDownTime = performance.now();
    this._pointerDownPos = { x: event.clientX, y: event.clientY };
    this._isDragging = false;
  }

  _handlePointerMove(event) {
    if (this._pointerDownTime === 0) return;
    const dx = event.clientX - this._pointerDownPos.x;
    const dy = event.clientY - this._pointerDownPos.y;
    if (Math.sqrt(dx * dx + dy * dy) > DRAG_THRESHOLD_PX) {
      this._isDragging = true;
    }
  }

  _handlePointerUp(event) {
    const heldMs = performance.now() - this._pointerDownTime;
    const wasClick = !this._isDragging && heldMs <= MAX_CLICK_DURATION_MS;
    this._pointerDownTime = 0;

    if (!wasClick || !this.enabled) return;
    this._tryTriggerReaction(event);
  }

  _tryTriggerReaction(event) {
    const now = performance.now();
    if (now - this._lastReactionTime < CLICK_COOLDOWN_MS) return;
    if (!this.meshes.length) return;

    const dom = this.sceneManager.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.sceneManager.camera);
    const hits = this.raycaster.intersectObjects(this.meshes, false);
    if (!hits.length) return;

    const hit = hits[0];
    const region = this._resolveRegion(hit.point);
    if (!region) return;

    this._lastReactionTime = now;
    this._playReaction(region);
    this._spawnClickEffect(event.clientX, event.clientY);

    logger.debug(`Touch reaction triggered: region="${region}"`);
  }

  /** Finds the body region via the nearest humanoid bone world position to the hit point. */
  _resolveRegion(hitPoint) {
    let bestRegion = null;
    let bestDist = Infinity;

    for (const [region, boneNames] of Object.entries(REGION_BONES)) {
      for (const boneName of boneNames) {
        const bone = this.vrmController.getBoneNode(boneName);
        if (!bone) continue;
        bone.getWorldPosition(this._boneWorldPos);
        const dist = this._boneWorldPos.distanceTo(hitPoint);
        if (dist < bestDist) {
          bestDist = dist;
          bestRegion = region;
        }
      }
    }

    // Rough safety threshold: hits that are far from every known bone
    // (e.g. hair/skirts/accessories far from the torso) land in the
    // generic "other" pool instead of being assigned to a randomly
    // nearest region.
    if (bestRegion === null || bestDist > 0.35) return 'other';
    return bestRegion;
  }

  async _playReaction(region) {
    const reaction = REGION_REACTIONS[region] || REGION_REACTIONS.other;
    const gestureName = reaction.gestures[Math.floor(Math.random() * reaction.gestures.length)];
    const url = `${CONFIG.paths.idleAnimations}${gestureName}.vrma`;

    if (reaction.emotion && this.expressionManager) {
      this.expressionManager.blendToExpression(reaction.emotion, 0.25, 0.7);
    }

    // Same lock/unlock pattern as the random idle/manifest
    // animations in app.js: idle head/eye motion pauses while the
    // gesture runs, so they don't fight each other.
    this.idleAnimationManager.movementLocked = true;
    try {
      const duration = await this.movementController.playVRMA(url, false);
      const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1.0;
      setTimeout(
        () => {
          this.idleAnimationManager.movementLocked = false;
        },
        safeDuration * 1000 + 800,
      );
    } catch (err) {
      logger.warn(`Touch reaction gesture '${gestureName}' could not be played`, err);
      this.idleAnimationManager.movementLocked = false;
    }
  }

  _injectClickEffectStyles() {
    if (document.getElementById('touch-interaction-styles')) return;
    const style = document.createElement('style');
    style.id = 'touch-interaction-styles';
    style.textContent = `
      .touch-interaction-pulse {
        position: fixed;
        width: 24px;
        height: 24px;
        margin-left: -12px;
        margin-top: -12px;
        border-radius: 50%;
        border: 2px solid rgba(255, 255, 255, 0.85);
        pointer-events: none;
        z-index: 9998;
        animation: touch-interaction-pulse-anim 0.45s ease-out forwards;
      }
      @keyframes touch-interaction-pulse-anim {
        0%   { transform: scale(0.4); opacity: 0.9; }
        100% { transform: scale(2.2); opacity: 0; }
      }
    `;
    document.head.appendChild(style);
  }

  _spawnClickEffect(x, y) {
    const el = document.createElement('div');
    el.className = 'touch-interaction-pulse';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 500);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
  }

  dispose() {
    const dom = this.sceneManager?.renderer?.domElement;
    if (dom) {
      dom.removeEventListener('pointerdown', this._onPointerDown);
      dom.removeEventListener('pointermove', this._onPointerMove);
      dom.removeEventListener('pointerup', this._onPointerUp);
    }
    this._removeAnimationFinishedListener?.();
    this._removeAnimationFinishedListener = null;
    this.meshes = [];
    logger.info('TouchInteractionManager disposed');
  }
}
