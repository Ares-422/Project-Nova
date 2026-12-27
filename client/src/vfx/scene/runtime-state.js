// Portiert 1:1 aus animama (lib/scene-vfx/runtime-state.ts + parts of types.ts),
// ohne TypeScript-Typen. Normalisiert eine Katalog-Definition zu gerendertem
// Zustand (Defaults, Clamps) und stempelt einen Laufzeit-Eintrag.

import { hashStringToSeed } from "./_focus-lines.js";

export const DEFAULT_SCENE_FOCUS_LINES_FACE_PADDING_X_PX = 48;
export const DEFAULT_SCENE_FOCUS_LINES_FACE_PADDING_Y_PX = 96;

export function getSceneVFXRenderBand(entry) {
  if (entry.kind === "focus_lines") {
    return entry.renderPlacement === "front_of_avatar" ? "overlay" : "underlay";
  }
  return "underlay";
}

const DEFAULT_SCENE_VFX_DURATION_MS = 5000;
const DEFAULT_SCENE_VFX_COVER_UI_OVERLAYS = false;
const DEFAULT_SCENE_VFX_DISMISS_ON_INPUT = true;
const DEFAULT_FOCUS_LINES_DISMISS_ON_INPUT = false;
const DEFAULT_FOCUS_LINES_LINE_COUNT = 100;
const MIN_FOCUS_LINES_LINE_COUNT = 50;
const MAX_FOCUS_LINES_LINE_COUNT = 200;

function clampFinite(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampDurationMs(value) {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  return DEFAULT_SCENE_VFX_DURATION_MS;
}

function cloneSceneBackgroundLineItem(item) {
  return { id: item.id, kind: item.kind, label: item.label, src: item.src };
}

function resolveSceneBackgroundLayersEntry(entry) {
  const { scatters, ...rest } = entry;
  return {
    ...rest,
    durationMs: clampDurationMs(rest.durationMs),
    coverUiOverlays:
      rest.coverUiOverlays ?? DEFAULT_SCENE_VFX_COVER_UI_OVERLAYS,
    dismissOnInput: rest.dismissOnInput ?? DEFAULT_SCENE_VFX_DISMISS_ON_INPUT,
    solid: { ...rest.solid },
    pattern: { ...rest.pattern },
    marquee: {
      ...rest.marquee,
      itemRotationMode: rest.marquee.itemRotationMode ?? "upright",
      itemRotationOffsetDeg:
        typeof rest.marquee.itemRotationOffsetDeg === "number" &&
        Number.isFinite(rest.marquee.itemRotationOffsetDeg)
          ? rest.marquee.itemRotationOffsetDeg
          : 0,
      items: rest.marquee.items.map(cloneSceneBackgroundLineItem),
    },
    ...(scatters
      ? {
          scatters: scatters.map((layer) => ({
            ...layer,
            items: layer.items.map(cloneSceneBackgroundLineItem),
          })),
        }
      : {}),
  };
}

function resolveSceneFocusLinesEntry(entry) {
  const avatarFaceTarget =
    entry.target.kind === "avatar_face" ? entry.target : null;
  const legacyPaddingPx =
    typeof avatarFaceTarget?.paddingPx === "number"
      ? avatarFaceTarget.paddingPx
      : undefined;

  return {
    ...entry,
    durationMs: clampDurationMs(entry.durationMs),
    coverUiOverlays:
      entry.coverUiOverlays ?? DEFAULT_SCENE_VFX_COVER_UI_OVERLAYS,
    dismissOnInput:
      entry.dismissOnInput ?? DEFAULT_FOCUS_LINES_DISMISS_ON_INPUT,
    lineCount: Math.max(
      MIN_FOCUS_LINES_LINE_COUNT,
      Math.min(
        MAX_FOCUS_LINES_LINE_COUNT,
        Math.round(
          clampFinite(entry.lineCount, DEFAULT_FOCUS_LINES_LINE_COUNT),
        ),
      ),
    ),
    opacity: Math.max(0, Math.min(1, clampFinite(entry.opacity, 0.92))),
    baseThicknessPx: Math.max(
      1,
      Math.min(48, clampFinite(entry.baseThicknessPx, 10)),
    ),
    thicknessVariationPx: Math.max(
      0,
      Math.min(32, clampFinite(entry.thicknessVariationPx, 5)),
    ),
    lengthVariation: Math.max(
      0,
      Math.min(0.75, clampFinite(entry.lengthVariation, 0.18)),
    ),
    overscanPx: Math.max(0, Math.min(256, clampFinite(entry.overscanPx, 48))),
    target:
      entry.target.kind === "manual_box"
        ? { kind: "manual_box", rect: { ...entry.target.rect } }
        : {
            kind: "avatar_face",
            paddingXPx: Math.max(
              0,
              Math.min(
                240,
                clampFinite(
                  avatarFaceTarget?.paddingXPx,
                  legacyPaddingPx ??
                    DEFAULT_SCENE_FOCUS_LINES_FACE_PADDING_X_PX,
                ),
              ),
            ),
            paddingYPx: Math.max(
              0,
              Math.min(
                240,
                clampFinite(
                  avatarFaceTarget?.paddingYPx,
                  legacyPaddingPx != null
                    ? legacyPaddingPx * 2
                    : DEFAULT_SCENE_FOCUS_LINES_FACE_PADDING_Y_PX,
                ),
              ),
            ),
          },
    animation: {
      minVisibleMs: Math.max(40, clampFinite(entry.animation.minVisibleMs, 90)),
      maxVisibleMs: Math.max(
        Math.max(40, clampFinite(entry.animation.minVisibleMs, 90)),
        clampFinite(entry.animation.maxVisibleMs, 280),
      ),
      minHiddenMs: Math.max(0, clampFinite(entry.animation.minHiddenMs, 50)),
      maxHiddenMs: Math.max(
        Math.max(0, clampFinite(entry.animation.minHiddenMs, 50)),
        clampFinite(entry.animation.maxHiddenMs, 200),
      ),
      opacityJitter: Math.max(
        0,
        Math.min(1, clampFinite(entry.animation.opacityJitter, 0.18)),
      ),
    },
    seed:
      typeof entry.seed === "number" && Number.isFinite(entry.seed)
        ? Math.round(entry.seed) >>> 0
        : hashStringToSeed(entry.id),
  };
}

/** Normalize one trusted catalog definition into bounded render state. */
export function resolveSceneVFXEntry(entry) {
  return entry.kind === "focus_lines"
    ? resolveSceneFocusLinesEntry(entry)
    : resolveSceneBackgroundLayersEntry(entry);
}

/** Stamp one normalized scene effect into a runtime entry. */
export function buildSceneVFXRuntimeEntry(
  entry,
  nowMs = Date.now(),
  runtimeId = entry.id,
) {
  const resolvedEntry = resolveSceneVFXEntry(entry);
  return {
    kind: resolvedEntry.kind,
    runtimeId,
    entry: resolvedEntry,
    startedAtMs: nowMs,
    expiresAtMs:
      resolvedEntry.durationMs === null
        ? null
        : resolvedEntry.durationMs > 0
          ? nowMs + resolvedEntry.durationMs
          : nowMs,
  };
}
