import { zAvatarEffectDefinitionV2 } from "./contracts/validators.js";
import { DEFAULT_AVATAR_VFX_ANIMATION_CONFIG } from "./animation.js";
import { assertAvatarEffectDefinitionSize } from "./effect-image-limits.js";
export const AVATAR_EFFECT_SCHEMA = "animama/avatar-effect/2";
export const LEGACY_AVATAR_EFFECT_SCHEMA = "animama/avatar-effect/1";
export const AVATAR_EFFECT_CONVERSION_HINT = "Convert it with `uv run python -m animama.server.content_cli` (Local library) or `uv run python scripts/content/convert_avatar_effects.py --write <folder>`.";
export class AvatarEffectDefinitionError extends Error {
    code;
    field;
    constructor(code, message, field = null){
        super(message);
        this.name = "AvatarEffectDefinitionError";
        this.code = code;
        this.field = field;
    }
}
const DEGREES_TO_RADIANS = Math.PI / 180;
const BOX_PLACEMENTS = {
    "forehead:left": "forehead-left",
    "forehead:middle": "forehead-middle",
    "forehead:right": "forehead-right",
    "top:left": "top-left",
    "top:middle": "top-middle",
    "top:right": "top-right",
    "top_edge:left_corner": "top-edge-left-corner",
    "top_edge:left": "top-edge-left",
    "top_edge:middle": "top-edge-middle",
    "top_edge:right": "top-edge-right",
    "top_edge:right_corner": "top-edge-right-corner"
};
function invalid(message, field = null) {
    throw new AvatarEffectDefinitionError("avatar_effect_definition_invalid", `Avatar Effect definition is invalid: ${message}`, field);
}
export function validateAvatarEffectDefinition(definition) {
    const schema = definition && typeof definition === "object" && !Array.isArray(definition) ? definition.schema : undefined;
    if (schema === LEGACY_AVATAR_EFFECT_SCHEMA) {
        throw new AvatarEffectDefinitionError("avatar_effect_conversion_required", `This Avatar Effect uses ${LEGACY_AVATAR_EFFECT_SCHEMA}. ${AVATAR_EFFECT_CONVERSION_HINT}`, "definition.schema");
    }
    try {
        assertAvatarEffectDefinitionSize(definition);
    } catch  {
        invalid("the definition exceeds the size limit", "definition");
    }
    if (schema !== AVATAR_EFFECT_SCHEMA) {
        invalid(`unsupported schema ${JSON.stringify(schema ?? null)}`, "definition.schema");
    }
    const parsed = zAvatarEffectDefinitionV2.safeParse(definition);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const path = [
            "definition",
            ...issue?.path ?? []
        ].map((part, index)=>typeof part === "number" ? `[${part}]` : index ? `.${String(part)}` : String(part)).join("");
        invalid(issue?.message ?? "the definition does not match the contract", path);
    }
    return parsed.data;
}
export function avatarEffectFaceOptionNames(attachment) {
    if (attachment.kind === "face_landmark") {
        if (attachment.landmark === "eyes") return new Set([
            "forceBlink",
            "hideEyeDetails",
            "faceCleanup",
            "skinBackdrop",
            "hideParts"
        ]);
        if (attachment.landmark === "mouth") return new Set([
            "faceCleanup",
            "skinBackdrop"
        ]);
    }
    if (attachment.kind === "face_surface") {
        if (attachment.area === "mouth") return new Set([
            "faceCleanup"
        ]);
        if (attachment.area === "full" || attachment.area === "eyes") return new Set([
            "hideParts"
        ]);
    }
    return new Set();
}
export function avatarEffectAcceptsOtherEyeImage(attachment) {
    if (attachment.kind === "face_landmark") return attachment.landmark === "eyes" && attachment.mirror === true;
    if (attachment.kind === "face_surface") return [
        "eyes",
        "undereye",
        "blush"
    ].includes(attachment.area) && attachment.mirror === true;
    return false;
}
export function applyAvatarEffectOverride(definition, override) {
    const effect = validateAvatarEffectDefinition(definition);
    if (override.attachment && override.attachment.kind !== effect.attachment.kind) {
        invalid("an override must keep the effect's attachment kind", "override.attachment.kind");
    }
    const merged = {
        ...effect,
        ...override
    };
    if (merged.art.otherEyeImage && !avatarEffectAcceptsOtherEyeImage(merged.attachment)) {
        invalid("the other-eye art needs a mirrored eye or paired face placement", "override.attachment");
    }
    const allowed = avatarEffectFaceOptionNames(merged.attachment);
    for (const [name, value] of Object.entries(merged.faceOptions ?? {})){
        if (value != null && !allowed.has(name)) {
            invalid(`the face option ${name} does not apply to this attachment`, "override.attachment");
        }
    }
    return merged;
}
export function parseAvatarEffectUse(definition, override, context, soundCue = ()=>undefined) {
    const merged = applyAvatarEffectOverride(definition, override);
    const effectSound = validateAvatarEffectDefinition(definition).soundAlias;
    if (override.soundAlias === undefined || override.soundAlias === effectSound) return parseAvatarEffectDefinition(merged, context);
    const cue = soundCue(override.soundAlias);
    return parseAvatarEffectDefinition(merged, {
        ...context,
        sound: cue ? {
            onApply: cue
        } : undefined
    });
}
function appearance(definition) {
    return {
        opacity: definition.appearance?.opacity ?? 1,
        tint: definition.appearance?.tint ?? null,
        blend: definition.appearance?.blend ?? "normal"
    };
}
function flipbook(definition) {
    const value = definition.art.flipbook;
    if (!value) return undefined;
    if (value.frames > value.columns * value.rows) {
        invalid("flipbook frames cannot exceed columns × rows", "definition.art.flipbook.frames");
    }
    return {
        columns: value.columns,
        rows: value.rows,
        frames: value.frames,
        fps: value.fps,
        loop: value.loop ?? "loop"
    };
}
function keyframes(definition) {
    const value = definition.motion?.keyframes;
    if (!value) return undefined;
    let previous = -Infinity;
    const frames = value.frames.map((frame, index)=>{
        if (!(frame.t > previous)) {
            invalid("keyframe times must increase", `definition.motion.keyframes.frames[${index}].t`);
        }
        previous = frame.t;
        return {
            t: frame.t,
            ...frame.opacity != null ? {
                opacity: frame.opacity
            } : {},
            ...frame.scale != null ? {
                scale: frame.scale
            } : {},
            ...frame.rotationDeg != null ? {
                rotation: frame.rotationDeg * DEGREES_TO_RADIANS
            } : {},
            ...frame.offset ? {
                offset: {
                    x: frame.offset.x ?? 0,
                    y: frame.offset.y ?? 0
                }
            } : {}
        };
    });
    return {
        loop: value.loop ?? false,
        frames
    };
}
function animationConfig(definition) {
    const motion = definition.motion;
    if (!motion) return undefined;
    const config = {};
    if (motion.pulse) {
        if (motion.pulse.scaleMin != null) config.pulseScaleMin = motion.pulse.scaleMin;
        if (motion.pulse.scaleMax != null) config.pulseScaleMax = motion.pulse.scaleMax;
        if (motion.pulse.cyclesPerSecond != null) config.pulseCyclesPerSecond = motion.pulse.cyclesPerSecond;
        if (config.pulseScaleMin === undefined && config.pulseScaleMax === undefined && config.pulseCyclesPerSecond === undefined) config.pulseCyclesPerSecond = DEFAULT_AVATAR_VFX_ANIMATION_CONFIG.pulseCyclesPerSecond;
    }
    if (motion.spin) {
        if (motion.spin.degreesPerSecond != null) {
            config.rotationRadiansPerSecond = motion.spin.degreesPerSecond * DEGREES_TO_RADIANS;
        }
        if (motion.spin.amountTurns != null) {
            config.rotationAmountTurns = motion.spin.amountTurns;
        }
        config.rotationDirection = motion.spin.direction ?? (config.rotationRadiansPerSecond === undefined && config.rotationAmountTurns === undefined ? DEFAULT_AVATAR_VFX_ANIMATION_CONFIG.rotationDirection : undefined);
        if (config.rotationDirection === undefined) delete config.rotationDirection;
    }
    if (motion.drift) {
        config.driftPerSecond = {
            x: motion.drift.x ?? 0,
            y: motion.drift.y ?? 0
        };
    }
    return Object.keys(config).length ? config : undefined;
}
function hideParts(definition) {
    const parts = definition.faceOptions?.hideParts;
    return parts ? [
        ...parts
    ] : undefined;
}
function optionalFlag(key, value) {
    return value == null ? {} : {
        [key]: value
    };
}
function faceRegion(definition) {
    const region = definition.region;
    if (region === "body" || region === "sticker" || region === "silhouette") {
        invalid("a face attachment uses a face region", "definition.region");
    }
    return region;
}
function attachmentEntry(definition, context) {
    const attachment = definition.attachment;
    if (attachment.kind !== "body" && attachment.kind !== "sticker" && attachment.kind !== "silhouette") {
        return null;
    }
    if (definition.region !== attachment.kind) {
        invalid(`a ${attachment.kind} attachment uses the ${attachment.kind} region`, "definition.region");
    }
    const animation = animationConfig(definition);
    const frames = flipbook(definition);
    const timeline = keyframes(definition);
    const base = {
        id: context.id,
        label: context.label,
        description: context.description,
        assetPath: context.assetPath,
        appearance: appearance(definition),
        ...animation ? {
            animationConfig: animation
        } : {},
        ...context.sound ? {
            sound: context.sound
        } : {},
        ...frames ? {
            flipbook: frames
        } : {},
        ...timeline ? {
            keyframes: timeline
        } : {}
    };
    if (attachment.kind === "body") {
        return {
            ...base,
            kind: "body",
            region: "body",
            bone: attachment.bone,
            offset: {
                x: attachment.offset?.x ?? 0,
                y: attachment.offset?.y ?? 0,
                z: attachment.offset?.z ?? 0
            },
            size: attachment.size ?? 0.2,
            facing: attachment.facing ?? "camera",
            rotation: (attachment.rotationDeg ?? 0) * DEGREES_TO_RADIANS
        };
    }
    if (attachment.kind === "sticker") {
        return {
            ...base,
            kind: "sticker",
            region: "sticker",
            around: attachment.around ?? "head",
            offset: {
                x: attachment.offset?.x ?? 0,
                y: attachment.offset?.y ?? 0
            },
            size: attachment.size ?? 0.25,
            rotation: (attachment.rotationDeg ?? 0) * DEGREES_TO_RADIANS
        };
    }
    return {
        ...base,
        kind: "silhouette",
        region: "silhouette",
        fill: attachment.fill ?? "pattern",
        patternScale: attachment.patternScale ?? 1,
        scroll: {
            x: attachment.scroll?.x ?? 0,
            y: attachment.scroll?.y ?? 0
        }
    };
}
export function parseAvatarEffectDefinition(value, context) {
    const definition = validateAvatarEffectDefinition(value);
    const attachment = definition.attachment;
    const attached = attachmentEntry(definition, context);
    if (attached) return attached;
    if (attachment.kind !== "face_surface" && attachment.kind !== "face_landmark") invalid("unsupported attachment", "definition.attachment.kind");
    if (definition.art.otherEyeImage && !context.otherEyeAssetPath) {
        invalid("the other-eye image is unavailable", "definition.art.otherEyeImage");
    }
    const animation = animationConfig(definition);
    const frames = flipbook(definition);
    const timeline = keyframes(definition);
    const base = {
        id: context.id,
        label: context.label,
        description: context.description,
        assetPath: context.assetPath,
        region: faceRegion(definition),
        appearance: appearance(definition),
        ...animation ? {
            animationConfig: animation
        } : {},
        ...context.sound ? {
            sound: context.sound
        } : {},
        ...definition.art.otherEyeImage && context.otherEyeAssetPath ? {
            otherEyeAssetPath: context.otherEyeAssetPath
        } : {},
        ...frames ? {
            flipbook: frames
        } : {},
        ...timeline ? {
            keyframes: timeline
        } : {}
    };
    const options = definition.faceOptions ?? {};
    if (attachment.kind === "face_landmark") {
        const transform = {
            offset: {
                x: attachment.offset?.x ?? 0,
                y: attachment.offset?.y ?? 0,
                z: attachment.offset?.z ?? 0
            },
            scale: {
                x: attachment.scale?.x ?? 1,
                y: attachment.scale?.y ?? 1,
                z: 1
            },
            rotation: {
                x: (attachment.rotationDeg?.x ?? 0) * DEGREES_TO_RADIANS,
                y: (attachment.rotationDeg?.y ?? 0) * DEGREES_TO_RADIANS,
                z: (attachment.rotationDeg?.z ?? 0) * DEGREES_TO_RADIANS
            }
        };
        if (attachment.landmark === "eyes") {
            const parts = hideParts(definition);
            return {
                ...base,
                transform,
                kind: "hover",
                hoverKind: "eye_hover",
                ...optionalFlag("forceBlink", options.forceBlink),
                ...optionalFlag("autoDisableEyeMaterials", options.hideEyeDetails),
                ...optionalFlag("faceCleanup", options.faceCleanup),
                ...optionalFlag("skinBackdrop", options.skinBackdrop),
                ...parts ? {
                    disableTargetRoles: parts
                } : {},
                ...attachment.side ? {
                    side: attachment.side
                } : {},
                ...attachment.mirror ? {
                    requiresMirror: true
                } : {}
            };
        }
        if (attachment.landmark === "mouth") {
            return {
                ...base,
                transform,
                kind: "hover",
                hoverKind: "mouth_hover",
                ...optionalFlag("faceCleanup", options.faceCleanup),
                ...optionalFlag("skinBackdrop", options.skinBackdrop)
            };
        }
        const placement = BOX_PLACEMENTS[`${attachment.landmark}:${attachment.position ?? ""}`];
        if (!placement) {
            invalid("this landmark needs a position (corners only on top_edge)", "definition.attachment.position");
        }
        return {
            ...base,
            transform,
            kind: "hover",
            hoverKind: "box_hover",
            placement
        };
    }
    const transform = {
        offset: {
            x: attachment.offset?.x ?? 0,
            y: attachment.offset?.y ?? 0,
            z: 0
        },
        scale: {
            x: attachment.scale?.x ?? 1,
            y: attachment.scale?.y ?? 1,
            z: 1
        },
        rotation: {
            x: 0,
            y: 0,
            z: (attachment.rotationDeg ?? 0) * DEGREES_TO_RADIANS
        }
    };
    const area = attachment.area;
    if (area === "undereye" || area === "blush" || area === "mouth") {
        const pivot = attachment.pivot ? {
            pivot: attachment.pivot
        } : {};
        if (area === "mouth") {
            return {
                ...base,
                transform,
                kind: "face_anchored",
                anchor: "mouth",
                ...pivot,
                ...optionalFlag("faceCleanup", options.faceCleanup)
            };
        }
        if (attachment.layout === "span") {
            return {
                ...base,
                transform,
                kind: "face_anchored",
                anchor: area,
                layout: "span",
                ...pivot
            };
        }
        if (attachment.layout !== "single" || !attachment.side) {
            invalid("a single face decal requires a side", "definition.attachment.side");
        }
        return {
            ...base,
            transform,
            kind: "face_anchored",
            anchor: area,
            layout: "single",
            side: attachment.side,
            ...attachment.mirror ? {
                requiresMirror: true
            } : {},
            ...pivot
        };
    }
    const parts = hideParts(definition);
    const texture = {
        ...base,
        transform,
        kind: "texture",
        targetRole: attachment.part,
        assetShape: area === "full" ? "full_face" : attachment.layout === "span" ? "double_eye" : "single_eye",
        applyMode: attachment.mode ?? "overlay",
        ...parts ? {
            disableTargetRoles: parts
        } : {},
        ...attachment.layout === "single" && attachment.side ? {
            side: attachment.side
        } : {},
        ...attachment.layout === "single" && attachment.mirror ? {
            requiresMirror: true
        } : {}
    };
    return texture;
}


//# sourceURL=definition.ts