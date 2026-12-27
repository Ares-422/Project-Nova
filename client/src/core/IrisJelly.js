// src/core/IrisJelly.js
//
// "Jelly iris": every time an eye closes or opens, the iris squashes and wobbles back like pudding
// (a common VTuber-model effect).
//
// How it works
//   Per eye, a damped spring x follows the eyelid closure c (0 = open, 1 = closed):
//   x'' = ω² (amount·c + push − x) − 2ζω x'
//   With ζ < 1 the spring overshoots, so a fast blink makes the iris squash while the lid closes
//   and then wobble (overshoot, undershoot, settle) after it opened. Squash and size are applied
//   to iris/highlight vertices around each iris center, so resizing does not move the iris.
//
// Requirement on the model: iris/highlight must be a skinned mesh or material group with eye-bone weights.
// If the iris is painted into the face texture, it cannot be resized independently.
//
// Timeline channels (see AnimationTimeline.js):
//   iris.jelly  0..2  strength multiplier of the blink wobble (1 = config amount, 0 = off)
//   iris.squash -1..1 manual squash push (keyframe it to wobble without blinking)
//   iris.scale  0.5..1.5 constant iris size (wide "sparkly" eyes / small pupils)

import { clamp } from '../utils/helpers.js';

const MAX_STEP = 1 / 120; // spring sub-step, keeps the integration stable for large frame times

export const IRIS_JELLY_DEFAULTS = Object.freeze({
  enabled: true,
  amount: 0.18, // max squash at a fully closed lid (0.18 = 18 % flatter)
  bulge: 0.75, // sideways growth relative to the squash
  frequency: 5.5, // Hz of the wobble
  damping: 0.24, // 0 = never stops, 1 = no wobble
  maxSquash: 0.45, // hard limit so extreme keyframes cannot flip the mesh
  bones: Object.freeze({ left: 'leftEye', right: 'rightEye' }),
});

/** One damped spring. Exposed for tests. */
export class JellySpring {
  constructor() {
    this.x = 0;
    this.v = 0;
  }

  reset() {
    this.x = 0;
    this.v = 0;
  }

  /** Semi-implicit Euler in small steps. */
  step(dt, target, frequency, damping) {
    const w = 2 * Math.PI * Math.max(0.1, frequency);
    const z = clamp(damping, 0, 2);
    let left = Math.max(0, dt);
    while (left > 1e-9) {
      const h = Math.min(left, MAX_STEP);
      const a = w * w * (target - this.x) - 2 * z * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
      left -= h;
    }
    return this.x;
  }
}

export class IrisJelly {
  /**
   * @param {object} vrm  VRMController-like: getRawBoneNode(name), vrm.vrm.scene and expressionManager
   * @param {object} [config]
   */
  constructor(vrm, config = {}) {
    this.vrm = vrm;
    this.config = {
      ...IRIS_JELLY_DEFAULTS,
      ...config,
      bones: { ...IRIS_JELLY_DEFAULTS.bones, ...(config.bones || {}) },
    };
    this.springs = { left: new JellySpring(), right: new JellySpring() };
    this.controls = { jelly: 1, squash: 0, scale: 1, leftScale: 1, rightScale: 1 };
    this._meshTargets = null;
    this._meshRecords = [];
  }

  configure(config = {}) {
    this.config = { ...this.config, ...config, bones: { ...this.config.bones, ...(config.bones || {}) } };
    if (this.config.enabled === false) this.release();
  }

  setControls(values = {}) {
    for (const [key, min, max] of [
      ['jelly', 0, 2],
      ['squash', -1, 1],
      ['scale', 0.5, 1.5],
      ['leftScale', 0.5, 1.5],
      ['rightScale', 0.5, 1.5],
    ]) {
      if (Object.prototype.hasOwnProperty.call(values, key) && Number.isFinite(values[key])) {
        this.controls[key] = clamp(values[key], min, max);
      }
    }
  }

  resetControls() {
    this.controls.jelly = 1;
    this.controls.squash = 0;
    this.controls.scale = 1;
    this.controls.leftScale = 1;
    this.controls.rightScale = 1;
  }

  /** Eyelid closure 0..1 per eye, from the expression values (auto blinks, timeline lids, emotions). */
  _closure() {
    const em = this.vrm?.vrm?.expressionManager ?? this.vrm?.expressionManager ?? null;
    const get = (name) => {
      try {
        const v = em?.getValue?.(name);
        return Number.isFinite(v) ? clamp(v, 0, 1) : 0;
      } catch (_) {
        return 0;
      }
    };
    const both = get('blink');
    return { left: Math.max(both, get('blinkLeft')), right: Math.max(both, get('blinkRight')) };
  }

  _bone(name) {
    try {
      return this.vrm?.getRawBoneNode?.(name) ?? null;
    } catch (_) {
      return null;
    }
  }

  _ensureMeshTargets() {
    if (this._meshTargets) return this._meshTargets;
    this._meshTargets = { left: [], right: [] };

    const scene = this.vrm?.vrm?.scene;
    if (!scene?.traverse) return this._meshTargets;
    const eyeBones = { left: this._bone(this.config.bones.left), right: this._bone(this.config.bones.right) };

    scene.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const irisMaterialIndices = new Set();
      materials.forEach((material, index) => {
        if (/iris|pupil|highlight/i.test(material?.name || '')) irisMaterialIndices.add(index);
      });
      if (!irisMaterialIndices.size) return;

      const geometry = mesh.geometry;
      const position = geometry?.getAttribute?.('position');
      const skinIndex = geometry?.getAttribute?.('skinIndex');
      const skinWeight = geometry?.getAttribute?.('skinWeight');
      if (!position || !skinIndex || !skinWeight || !mesh.skeleton?.bones) return;
      if (materials.length > 1 && geometry.groups.length === 0) return;

      const boneIndices = {
        left: mesh.skeleton.bones.indexOf(eyeBones.left),
        right: mesh.skeleton.bones.indexOf(eyeBones.right),
      };
      if (boneIndices.left < 0 && boneIndices.right < 0) return;

      const vertices = new Set();
      const groups = geometry.groups.length
        ? geometry.groups.filter((group) => irisMaterialIndices.has(group.materialIndex))
        : [{ start: 0, count: geometry.index?.count ?? position.count }];
      for (const group of groups) {
        for (let i = group.start; i < group.start + group.count; i++) {
          vertices.add(geometry.index ? geometry.index.getX(i) : i);
        }
      }
      if (!vertices.size) return;

      const sideVertices = { left: [], right: [] };
      const sideWeights = (vertex, side) => {
        const boneIndex = boneIndices[side];
        if (boneIndex < 0) return 0;
        let total = 0;
        for (let i = 0; i < skinIndex.itemSize; i++) {
          if (skinIndex.getComponent(vertex, i) === boneIndex) {
            total += skinWeight.getComponent(vertex, i);
          }
        }
        return total;
      };

      for (const vertex of vertices) {
        const leftWeight = sideWeights(vertex, 'left');
        const rightWeight = sideWeights(vertex, 'right');
        if (leftWeight >= 0.2 && leftWeight > rightWeight) sideVertices.left.push(vertex);
        else if (rightWeight >= 0.2) sideVertices.right.push(vertex);
      }

      const basePositions = new Float32Array(position.count * 3);
      const normal = geometry.getAttribute('normal');
      const baseNormals = normal ? new Float32Array(normal.count * 3) : null;
      for (let i = 0; i < position.count; i++) {
        basePositions[i * 3] = position.getX(i);
        basePositions[i * 3 + 1] = position.getY(i);
        basePositions[i * 3 + 2] = position.getZ(i);
        if (normal) {
          baseNormals[i * 3] = normal.getX(i);
          baseNormals[i * 3 + 1] = normal.getY(i);
          baseNormals[i * 3 + 2] = normal.getZ(i);
        }
      }

      const geometryCopy = geometry.clone();
      const record = { mesh, originalGeometry: geometry, geometry: geometryCopy, basePositions, baseNormals };
      mesh.geometry = geometryCopy;
      this._meshRecords.push(record);

      for (const side of ['left', 'right']) {
        const indices = sideVertices[side];
        if (!indices.length) continue;
        const center = { x: 0, y: 0, z: 0 };
        for (const vertex of indices) {
          center.x += basePositions[vertex * 3];
          center.y += basePositions[vertex * 3 + 1];
          center.z += basePositions[vertex * 3 + 2];
        }
        center.x /= indices.length;
        center.y /= indices.length;
        center.z /= indices.length;
        this._meshTargets[side].push({ record, indices, center });
      }
    });

    return this._meshTargets;
  }

  hasIrisMeshes(side) {
    if (!['left', 'right'].includes(side)) throw new RangeError(`Unsupported iris side: ${side}`);
    return this._ensureMeshTargets()[side].length > 0;
  }

  /** Call once per frame AFTER the eyelid expressions were written for this frame. */
  update(dt) {
    const cfg = this.config;
    if (!cfg.enabled) return;
    const closure = this._closure();
    const c = this.controls;
    const targets = this._ensureMeshTargets();

    for (const side of ['left', 'right']) {
      const target = cfg.amount * c.jelly * closure[side] + c.squash * cfg.maxSquash;
      const x = clamp(
        this.springs[side].step(dt, target, cfg.frequency, cfg.damping),
        -cfg.maxSquash,
        cfg.maxSquash,
      );
      const size = c.scale * c[`${side}Scale`];
      const sx = (1 + cfg.bulge * x) * size;
      const sy = (1 - x) * size;

      for (const iris of targets[side]) {
        const { record, indices, center } = iris;
        const position = record.geometry.getAttribute('position');
        for (const vertex of indices) {
          const offset = vertex * 3;
          position.setXYZ(
            vertex,
            center.x + (record.basePositions[offset] - center.x) * sx,
            center.y + (record.basePositions[offset + 1] - center.y) * sy,
            center.z + (record.basePositions[offset + 2] - center.z) * size,
          );
          if (record.baseNormals) {
            const normal = record.geometry.getAttribute('normal');
            const nx = record.baseNormals[offset] / sx;
            const ny = record.baseNormals[offset + 1] / sy;
            const nz = record.baseNormals[offset + 2] / size;
            const length = Math.hypot(nx, ny, nz) || 1;
            normal.setXYZ(vertex, nx / length, ny / length, nz / length);
          }
        }
        position.needsUpdate = true;
        const normal = record.geometry.getAttribute('normal');
        if (normal) normal.needsUpdate = true;
        record.geometry.computeBoundingSphere();
      }
    }
  }

  /** Restores original mesh geometry (feature switched off / model unloaded). */
  release() {
    for (const record of this._meshRecords) {
      if (record.mesh.geometry === record.geometry) record.mesh.geometry = record.originalGeometry;
      record.geometry.dispose();
    }
    this._meshRecords = [];
    this._meshTargets = null;
    this.springs.left.reset();
    this.springs.right.reset();
  }
}
