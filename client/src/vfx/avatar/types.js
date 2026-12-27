import { zAvatarEffectDefinitionV2, zFaceSurfaceAttachment } from "./contracts/validators.js";
export const AVATAR_VFX_TARGET_ROLES = zFaceSurfaceAttachment.shape.part.options;
export const AVATAR_VFX_RENDER_MODES = [
    "texture",
    "hover_plane"
];
export const AVATAR_VFX_REGIONS = zAvatarEffectDefinitionV2.shape.region.options.filter((region)=>region !== "body" && region !== "sticker" && region !== "silhouette");
export const AVATAR_VFX_STACKABLE_REGIONS = [
    "emote",
    "full_face"
];
export const AVATAR_VFX_ANIMATION_PRESETS = [
    "none",
    "pulse",
    "spin",
    "drift",
    "pulse_spin"
];
export function avatarVFXEffectTransformOf(effect) {
    if (effect.kind === "silhouette") return null;
    if (effect.kind === "body") return {
        kind: "body",
        offset: {
            ...effect.offset
        },
        size: effect.size,
        rotation: effect.rotation
    };
    if (effect.kind === "sticker") return {
        kind: "sticker",
        offset: {
            ...effect.offset
        },
        size: effect.size,
        rotation: effect.rotation
    };
    return {
        kind: "face",
        transform: {
            offset: {
                ...effect.transform.offset
            },
            scale: {
                ...effect.transform.scale
            },
            rotation: {
                ...effect.transform.rotation
            }
        }
    };
}
export function isAttachmentVFXEntry(effect) {
    return effect.kind === "body" || effect.kind === "sticker" || effect.kind === "silhouette";
}
const AVATAR_VFX_REGION_SET = new Set(AVATAR_VFX_REGIONS);
const AVATAR_VFX_STACKABLE_REGION_SET = new Set(AVATAR_VFX_STACKABLE_REGIONS);
export function isAvatarVFXRegion(value) {
    return typeof value === "string" && AVATAR_VFX_REGION_SET.has(value);
}
export function isAvatarVFXRegionStackable(region) {
    return AVATAR_VFX_STACKABLE_REGION_SET.has(region);
}
export function isHoverVFXEntry(effect) {
    return effect.kind === "hover";
}
export function isEyeHoverVFXEntry(effect) {
    return effect.kind === "hover" && effect.hoverKind === "eye_hover";
}
export function isBoxHoverVFXEntry(effect) {
    return effect.kind === "hover" && effect.hoverKind === "box_hover";
}
export function isMouthHoverVFXEntry(effect) {
    return effect.kind === "hover" && effect.hoverKind === "mouth_hover";
}
export function isFaceAnchoredVFXEntry(effect) {
    return effect.kind === "face_anchored";
}
export function isTextureVFXEntry(effect) {
    return effect.kind === "texture";
}
export function getAvatarVFXRenderMode(effect) {
    return effect.kind === "hover" ? "hover_plane" : "texture";
}
export function getAvatarVFXRegion(effect) {
    return effect.region;
}
export function getAvatarVFXTargetRole(effect) {
    if (effect.kind === "texture") {
        return effect.targetRole;
    }
    if (effect.kind === "face_anchored") {
        return "face_skin";
    }
    return effect.hoverKind === "eye_hover" ? "eye_iris" : "face_skin";
}
export function getAvatarVFXApplyMode(effect) {
    if (effect.kind === "texture") {
        return effect.applyMode;
    }
    if (effect.kind === "face_anchored") {
        return "overlay";
    }
    return null;
}


//# sourceURL=types.ts