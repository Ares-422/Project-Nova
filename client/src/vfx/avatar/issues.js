// src/vfx/avatar/issues.js
//
// 1:1 port from animama (`avatar/diagnostics/issues.ts`). Stable,
// machine-readable avatar findings that are recorded together with the warnings.

export const AVATAR_ISSUE_CODES = [
  // The file and its loading (off-screen load of diagnostics).
  'file_unavailable',
  'file_unreadable',
  // A glTF extension that the file needs but the runtime cannot load;
  // read from the file, before every load.
  'avatar_extension_unsupported',
  // Meshes whose primitives name their morph targets differently, so they load
  // unnamed; read from the file, before every load.
  'morph_target_names_mismatched',
  // Humanoid bones that name bones which move nothing: moved onto the bones
  // the mesh follows on load, or left without a counterpart; read from the
  // file, before every load.
  'humanoid_bones_remapped',
  'humanoid_bones_unweighted',
  'avatar_load_failed',
  // The live scene's primitives could not be listed.
  'scene_bindings_unavailable',
  // Face parts (`vfx/faceParts.ts`, `Avatar`, `runtimeAvatarFaceParts.ts`).
  'face_parts_detection_failed',
  'face_parts_expressions_missing',
  'face_parts_whole_body_head_missing',
  'face_parts_correction_invalid',
  'face_parts_correction_schema_unsupported',
  'face_parts_correction_other_file',
  'face_parts_correction_digest_unknown',
  'face_parts_correction_unknown_bindings',
  // Expressions (`diagnostics/avatarDiagnostics.ts`).
  'face_expressions_none',
  // Face landmarks (`vfx/AvatarFaceLandmarks.ts`).
  'landmarks_face_skin_missing',
  'landmarks_anchor_missing',
  'landmarks_face_bounds_failed',
  'landmarks_eyes_missing',
  // Face texture anchors (`vfx/AvatarFaceTextureAnchors.ts`).
  'anchors_landmarks_unavailable',
  'anchors_face_skin_missing',
  'anchors_projection_failed',
  'anchors_mouth_missing',
  // Springs (`spring-bone/`).
  'springs_source_unavailable',
  'springs_metadata_missing',
  'springs_unmapped_joints',
  'springs_helper_failed',
  // Effects (`vfx/AvatarVFXController.ts`).
  'effect_unknown',
  'effect_wrong_kind',
  'effect_target_unknown',
  'effect_load_failed',
  'effect_placement_failed',
  'effect_attachment_limit',
  'effect_face_part_missing',
  // Iris art on a face eye that has no iris mesh part.
  'effect_iris_mesh_missing',
  // Painted face art that would not appear: its anchor lies under eyes or a
  // nose modeled over the skin, the face shows no paintable texture, or
  // lightening art lies on a too-dark face.
  'effect_anchor_covered',
  'effect_face_texture_hidden',
  'effect_surface_too_dark',
  'effect_target_unresolved',
  'effect_target_incompatible',
  'effect_overlay_required',
  'effect_face_skin_required',
  'effect_skin_color_unavailable',
  'eye_detail_not_hidden',
  // `Fcl_EYE_Iris_Hide` on a model without this shape.
  'iris_hide_unavailable',
];

function issueKey(issue) {
  const params = Object.entries(issue.params ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return JSON.stringify([issue.code, params]);
}

/** Append an issue, unless an equal one (code and params) is already listed. */
export function addAvatarIssue(issues, issue) {
  const key = issueKey(issue);
  if (issues.some((listed) => issueKey(listed) === key)) return;
  issues.push(issue);
}

/** The issues of several sources, each once, in order of first sight. */
export function mergeAvatarIssues(...sources) {
  const merged = [];
  for (const source of sources) {
    for (const issue of source ?? []) addAvatarIssue(merged, issue);
  }
  return merged;
}
