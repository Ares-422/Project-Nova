import * as THREE from 'three';
import { IrisJelly } from './IrisJelly.js';
import { CATALOG, CONTROLLED_ROTATION_BONES } from './motionBlocks/constants.js';
import { addMethods } from '../utils/mixin.js';
import { poseApiMethods } from './motionBlocks/poseApi.js';
import { manualControlsMethods } from './motionBlocks/manualControls.js';
import { mathMethods } from './motionBlocks/math.js';
import { bonesMethods } from './motionBlocks/bones.js';
import { headAndGazeMethods } from './motionBlocks/headAndGaze.js';
import { expressionsMethods } from './motionBlocks/expressions.js';

export class MotionBlockController {
  constructor(vrmController, expressionManager, idleAnimationManager) {
    this.vrm = vrmController;
    this.expressions = expressionManager;
    this.idle = idleAnimationManager;
    this.poseActive = false;

    this.active = new Set();
    this.time = 0;

    // Each block has its own blend value:
    // 0 = completely off
    // 1 = completely on
    this.blends = new Map();

    // Transition duration in seconds.
    // 0.20 = 200 ms
    this._blendDuration = 0.2;
    this._blendSpeed = 1 / this._blendDuration;

    this._headOffset = new THREE.Euler();

    // Store the last head offset set by the controller,
    // so it can be removed cleanly in the next frame.
    this._lastHeadApplied = new Map();

    // Same for the eyes.
    this._lastEyeApplied = new Map();

    this.boneRotationTargets = new Map(CONTROLLED_ROTATION_BONES.map((name) => [name, { x: 0, y: 0, z: 0 }]));
    this.boneRotationOffsets = new Map(CONTROLLED_ROTATION_BONES.map((name) => [name, { x: 0, y: 0, z: 0 }]));
    this.eyelidOpennessTargets = { both: null, left: null, right: null };

    // Direct pupil direction (used by the timeline player).
    // x/y in -1..1 (x: -1 = avatar's left … +1 = right, y: -1 = down … +1 = up), weight 0..1.
    this.lookOverride = { x: 0, y: 0, weight: 0 };

    // Wobbly iris on blinks (per-iris vertex deformation, see core/IrisJelly.js).
    this.irisJelly = new IrisJelly(vrmController);

    // Absolute pose targets (degrees) + blend weight per bone.
    this.absEuler = new Map();
    this.absActive = new Set();
    this.absWeight = new Map();
    // Bone state before/after our changes, so they can be undone next frame
    // if no animation rewrites the bone.
    this._preQuat = new Map();
    this._finalQuat = new Map();
    this._prePosition = new Map();
    this._finalPosition = new Map();
    this.bonePositionTargets = new Map();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpEuler = new THREE.Euler();
  }

  static getCatalog() {
    return CATALOG;
  }

  setActive(name, enabled) {
    if (enabled) {
      this.active.add(name);

      // If the block was completely off before,
      // it starts at 0 and slowly blends up to 1.
      if (!this.blends.has(name)) {
        this.blends.set(name, 0);
      }

      return;
    }

    // Important:
    // Do not delete immediately.
    // The blend value first runs slowly from e.g. 1 down to 0.
    this.active.delete(name);

    if (!this.blends.has(name)) {
      this.blends.set(name, 1);
    }
  }

  reset() {
    // Fade out smoothly on reset as well.
    for (const name of [...this.active]) {
      this.setActive(name, false);
    }

    this.active.clear();
  }

  isActive(name) {
    return this.active.has(name);
  }

  update(deltaTime = 1 / 60) {
    // Clamp extremely large delta times,
    // so nothing jumps when switching tabs etc.
    deltaTime = Math.max(0, Math.min(deltaTime, 0.1));

    this.time += deltaTime;

    this._restoreControlledBones();

    // This controller runs after vrm.update().
    this._applyHeadBlocks(deltaTime);
    this._applyLookBlocks(deltaTime);
    this._applyBoneRotations(deltaTime);
    this._applyBonePositions();
    this._applyExpressionBlocks(deltaTime);
    this._applyEyelidOpenness();
    this.irisJelly.update(deltaTime);
    this.vrm.humanoid?.update();
  }
}

addMethods(
  MotionBlockController,
  poseApiMethods,
  manualControlsMethods,
  mathMethods,
  bonesMethods,
  headAndGazeMethods,
  expressionsMethods,
);
