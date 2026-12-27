// src/utils/poses.js
//
// Shared pose definition for the debug menu, PoseClient and the animation server.
//
// A pose is one JSON file (server_animation/poses/<id>.json):
//   {
//     "name": "Hands on hips",            // display name
//     "version": "1.0",
//     "description": "",
//     "offsets":  { "chest": { "x": -2 } },  // degrees, added on top of the running animation
//     "absolute": { "leftUpperArm": { "x": 82.6, "y": -33.7, "z": -1.9 } }
//                                            // degrees, absolute local rotation (Euler XYZ)
//     "positions": { "hips": { "x": 0, "y": 0.1, "z": 0 } } // local position in meters
//   }
// Axes (normalized VRM bones, avatar faces +Z): see MotionBlockController.

export const POSE_BONES = [
  'neck',
  'head',
  'chest',
  'upperChest',
  'leftShoulder',
  'rightShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbIntermediate',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbIntermediate',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
  'hips',
  'spine',
  'leftUpperLeg',
  'leftLowerLeg',
  'rightUpperLeg',
  'rightLowerLeg',
  'leftFoot',
  'leftToes',
  'rightFoot',
  'rightToes',
];
export const POSE_AXES = ['x', 'y', 'z'];
export const POSE_ROTATION_LIMITS = [-180, 180];
export const POSE_POSITION_BONES = ['hips'];
export const POSE_POSITION_LIMITS = [-10, 10];

export function clampPoseBoneAxis(_boneName, axis, degrees) {
  const value = Number(degrees);
  if (!Number.isFinite(value) || !POSE_AXES.includes(axis)) return 0;
  const [min, max] = POSE_ROTATION_LIMITS;
  return Math.max(min, Math.min(max, value));
}
export const POSE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const POSE_NAME_MAX = 60;

/** "Hands on hips" -> "hands_on_hips" (file name without .json). Umlauts are transliterated. */
export function slugifyPoseName(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/g, '');
}

export function isValidPoseId(id) {
  return typeof id === 'string' && POSE_ID_PATTERN.test(id);
}

function normalizeBoneMap(raw, { full }) {
  const result = {};
  if (!raw || typeof raw !== 'object') return result;

  for (const bone of POSE_BONES) {
    const axes = raw[bone];
    if (!axes || typeof axes !== 'object') continue;

    const clean = {};
    for (const axis of POSE_AXES) {
      const value = Number(axes[axis]);
      if (Number.isFinite(value)) {
        clean[axis] = clampPoseBoneAxis(bone, axis, value);
      }
    }
    if (full) {
      // Absolute rotations are always stored with all three axes.
      result[bone] = { x: clean.x ?? 0, y: clean.y ?? 0, z: clean.z ?? 0 };
    } else {
      const nonZero = Object.fromEntries(Object.entries(clean).filter(([, v]) => v !== 0));
      if (Object.keys(nonZero).length) result[bone] = nonZero;
    }
  }
  return result;
}

function normalizePositionMap(raw) {
  const result = {};
  if (!raw || typeof raw !== 'object') return result;

  const [min, max] = POSE_POSITION_LIMITS;
  for (const bone of POSE_POSITION_BONES) {
    const axes = raw[bone];
    if (!axes || typeof axes !== 'object') continue;

    const clean = {};
    for (const axis of POSE_AXES) {
      const value = Number(axes[axis]);
      if (Number.isFinite(value)) {
        clean[axis] = Math.max(min, Math.min(max, value));
      }
    }
    if (Object.keys(clean).length) result[bone] = clean;
  }
  return result;
}

/**
 * Sanitizes a (possibly hand-written) pose: unknown bones/axes and invalid numbers are
 * dropped, rotations are clamped to ±180°, and hips position to ±10 m. A bone listed in
 * `absolute` is not additionally kept as an offset.
 */
export function normalizePose(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const absolute = normalizeBoneMap(source.absolute, { full: true });
  const offsets = normalizeBoneMap(source.offsets, { full: false });
  const positions = normalizePositionMap(source.positions);
  for (const bone of Object.keys(absolute)) delete offsets[bone];

  return {
    name: String(source.name ?? '')
      .trim()
      .slice(0, POSE_NAME_MAX),
    version: typeof source.version === 'string' && source.version ? source.version : '1.0',
    description: String(source.description ?? '')
      .trim()
      .slice(0, 300),
    offsets,
    absolute,
    positions,
  };
}
