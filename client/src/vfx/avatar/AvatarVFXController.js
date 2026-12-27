import * as THREE from "three";
import { AvatarAttachmentEffects, MAX_ACTIVE_ATTACHMENT_EFFECTS } from "./AvatarAttachmentEffects.js";
import { addAvatarIssue } from "./issues.js";
import { PrimitiveRegionHider } from "./primitiveRegionHiding.js";
import { loadEffectImage } from "./effect-image.js";
import { applyFlipbookFrameToTexture, configureEffectBlend, createTextureFromImage, disposeObjectTree, getImageSize, isAnimatedEffect, resolveArtFrameSize } from "./effectArt.js";
import { rectangleGuidePoints, resolveTexturePlacementTransform, transformTexturePlacementPoint } from "./placement-transform.js";
import { planeImageCorners, quadManipulationPlacement } from "./manipulationPlacement.js";
import { MeshUvLocator } from "./meshUvLocator.js";
import { collectFaceSkinClipTriangles, createClipPath, dilateClipTriangles } from "./faceSkinClip.js";
import { TextureUvMapping } from "./textureUvMapping.js";
import { anchoredGuideLabel, boxGuideLabel, eyeGuideLabel, flattenGuideLabel, materialTargetMessage, mouthGuideLabel, placementGuideMessage, placementWarningMessage, textureGuideLabel, unnamedMaterialName } from "./placementGuideText.js";
import { headSized, measureAvatarProportions } from "../particle/avatarProportions.js";
import { EMPTY_RUNTIME_MEDIA_PROVIDER } from "./mediaProvider.js";
import { deriveAvatarVFXAnimationPreset, evaluateAvatarVFXAnimation, resolveAvatarVFXAnimationConfig } from "./animation.js";
import { matchAvatarTargetRole } from "./avatarRuntimeTargeting.js";
import { AVATAR_FACE_PART_LABELS, createFaceVertexFilter, findFaceSkinRegion, findMissingFacePart, hasEstimatedEyes, resolveFacePartTargetRoles } from "./faceParts.js";
import { createLogger } from "./log.js";
import { resolveAvatarVFXModelProfile, resolveIrisEyeLayout } from "./profiles.js";
import { buildRuntimePrimitiveBindings } from "./vrmEditorInspection.js";
import { getAvatarVFXApplyMode, getAvatarVFXRegion, getAvatarVFXRenderMode, getAvatarVFXTargetRole, isAvatarVFXRegionStackable, isBoxHoverVFXEntry, isEyeHoverVFXEntry, isFaceAnchoredVFXEntry, isHoverVFXEntry, isMouthHoverVFXEntry, isTextureVFXEntry } from "./types.js";
const logger = createLogger("AvatarVFXController");
const SUPPORTED_TEXTURE_SLOTS = [
    "map",
    "shadeMultiplyTexture"
];
const EYE_HOVER_PLANE_HEIGHT = 0.06;
const BOX_HOVER_PLANE_HEIGHT = 0.08;
const EYE_HOVER_REFERENCE_EYE_HEIGHT = 0.04;
const EYE_HOVER_SURFACE_LERP = 0.35;
const EYE_HOVER_SURFACE_CLEARANCE = 0.05;
const MOUTH_HOVER_SURFACE_LERP = 0.1;
const HOVER_SKIN_BACKDROP_TEXTURE_SIZE = 256;
const HOVER_SKIN_BACKDROP_WIDTH_SCALE = 1.0;
const HOVER_SKIN_BACKDROP_HEIGHT_SCALE = 0.4;
const HOVER_SKIN_BACKDROP_Z_OFFSET = -0.0001;
const HOVER_RENDER_ORDER = 950;
const EYE_HOVER_FORCE_BLINK_EXPRESSION = "blink";
const FACE_CHANGE_MIN_INTENSITY = 0.5;
const VFX_ANIMATION_FRAME_INTERVAL_SEC = 1 / 30;
const TRANSFORM_REDRAW_INTERVAL_MS = 1000 / 30;
const FACE_FLATTEN_EDGE_FEATHER_RATIO = 0.4;
const EYE_HOVER_AUTO_DISABLED_ROLES = [
    "eye_highlight",
    "eyeline",
    "eyelash"
];
const DETAIL_REGION_ROLES = [
    "eyeline",
    "eyelash"
];
const HIDDEN_REGION_ROLES = [
    ...DETAIL_REGION_ROLES,
    "face_skin"
];
const HOVER_BACKDROP_STRIPPED_TEXTURE_PROPS = [
    "alphaMap",
    "normalMap",
    "normalTexture",
    "bumpMap",
    "aoMap",
    "emissiveMap",
    "emissiveTexture",
    "matcap",
    "matcapTexture",
    "metalnessMap",
    "roughnessMap",
    "occlusionTexture",
    "outlineWidthMultiplyTexture",
    "rimMultiplyTexture",
    "shadingShiftTexture",
    "uvAnimationMaskTexture"
];
function isMaterialWithTextures(value) {
    return value instanceof THREE.Material;
}
function hasMaterialUpdate(value) {
    if (!(value instanceof THREE.Material)) return false;
    const candidate = value;
    return typeof candidate.update === "function";
}
function isCanvasImageSource(value) {
    if (!value) return false;
    if (typeof HTMLImageElement !== "undefined" && value instanceof HTMLImageElement) {
        return true;
    }
    if (typeof HTMLCanvasElement !== "undefined" && value instanceof HTMLCanvasElement) {
        return true;
    }
    if (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) {
        return true;
    }
    if (typeof OffscreenCanvas !== "undefined" && value instanceof OffscreenCanvas) {
        return true;
    }
    if (typeof HTMLVideoElement !== "undefined" && value instanceof HTMLVideoElement) {
        return true;
    }
    return false;
}
function cloneTransformAxisTriple(value) {
    return {
        x: value.x,
        y: value.y,
        z: value.z
    };
}
function cloneEffectTransform(value) {
    return {
        offset: cloneTransformAxisTriple(value.offset),
        scale: cloneTransformAxisTriple(value.scale),
        rotation: cloneTransformAxisTriple(value.rotation)
    };
}
function resolveStaticScaleComponent(value) {
    if (!Number.isFinite(value)) return 1;
    return Math.max(0.0001, Math.abs(value));
}
function formatSizeLabel(width, height) {
    return `${width}x${height}`;
}
function resolveEffectRenderMode(effect) {
    return getAvatarVFXRenderMode(effect);
}
function resolveTextureLayout(effect) {
    if (effect.anchor === "mouth") {
        return "single";
    }
    return effect.layout;
}
function resolveTexturePivot(effect) {
    return effect.pivot ?? "center";
}
function isAnchoredFaceTextureEffect(effect) {
    return isFaceAnchoredVFXEntry(effect);
}
function cloneCatalogEffectEntry(effect) {
    return {
        ...effect,
        transform: cloneEffectTransform(effect.transform),
        animationConfig: effect.animationConfig ? {
            ...effect.animationConfig,
            driftPerSecond: effect.animationConfig.driftPerSecond ? {
                ...effect.animationConfig.driftPerSecond
            } : undefined
        } : undefined
    };
}
function shouldForceBlink(effect) {
    return isEyeHoverVFXEntry(effect) && (effect.forceBlink ?? true);
}
const IRIS_HIDE_SOURCE = "expression:Fcl_EYE_Iris_Hide";
function bindingIsHiddenByRoles(roles, hidden) {
    if (!roles.some((role)=>hidden.includes(role))) return false;
    return roles.every((role)=>hidden.includes(role) || role !== "face_skin" && role !== "eye_iris");
}
function getAutoDisabledRoles(effect) {
    const roles = new Set("disableTargetRoles" in effect ? effect.disableTargetRoles ?? [] : []);
    if (isEyeHoverVFXEntry(effect) && (effect.autoDisableEyeMaterials ?? true)) {
        EYE_HOVER_AUTO_DISABLED_ROLES.forEach((role)=>roles.add(role));
    }
    return Array.from(roles);
}
function lerpNumber(start, end, alpha) {
    return start + (end - start) * alpha;
}
function toVector3(value) {
    return new THREE.Vector3(value.x, value.y, value.z);
}
function lerpVector3(start, end, alpha) {
    return start.clone().lerp(end, alpha);
}
function midpointVector3(a, b) {
    return a.clone().lerp(b, 0.5);
}
function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
function getTextureSlot(material, slot) {
    if (!isMaterialWithTextures(material)) return null;
    const value = material[slot];
    return value instanceof THREE.Texture ? value : null;
}
function setTextureSlot(material, slot, texture) {
    if (!isMaterialWithTextures(material)) return;
    material[slot] = texture;
    material.needsUpdate = true;
}
function updateMaterialRuntime(material, delta) {
    if (!hasMaterialUpdate(material)) return;
    material.update(delta);
}
function getRenderableMainMaterial(object) {
    const material = Array.isArray(object.material) ? object.material[0] ?? null : object.material;
    return material instanceof THREE.Material ? material : null;
}
function showsPaintedFaceArt(binding, applyMode) {
    const map = binding.textureSlots.find((slot)=>slot.slot === "map");
    return map !== undefined && map.texture.channel === 0 && (applyMode !== "overlay" || map.canOverlay);
}
const MULTIPLY_MIN_VISIBLE_CHANGE = 8 / 255;
const COLOR_SAMPLE_SIZE = 64;
function meanImageColor(image, rect) {
    const size = getImageSize(image);
    if (!size) return null;
    const x = clampNumber(Math.floor(rect.x), 0, size.width - 1);
    const y = clampNumber(Math.floor(rect.y), 0, size.height - 1);
    const width = clampNumber(Math.ceil(rect.width), 1, size.width - x);
    const height = clampNumber(Math.ceil(rect.height), 1, size.height - y);
    const scale = Math.min(1, COLOR_SAMPLE_SIZE / Math.max(width, height));
    const sampleWidth = Math.max(1, Math.round(width * scale));
    const sampleHeight = Math.max(1, Math.round(height * scale));
    try {
        const { context } = createCanvas(sampleWidth, sampleHeight);
        context.drawImage(image, x, y, width, height, 0, 0, sampleWidth, sampleHeight);
        const pixels = context.getImageData(0, 0, sampleWidth, sampleHeight).data;
        let weight = 0;
        const totals = [
            0,
            0,
            0
        ];
        for(let at = 0; at < pixels.length; at += 4){
            const alpha = pixels[at + 3] / 255;
            if (alpha <= 0) continue;
            weight += alpha;
            for(let channel = 0; channel < 3; channel += 1){
                totals[channel] += alpha * pixels[at + channel];
            }
        }
        if (weight <= 0) return null;
        return [
            totals[0] / weight / 255,
            totals[1] / weight / 255,
            totals[2] / weight / 255
        ];
    } catch  {
        return null;
    }
}
function tintColor(tint) {
    const value = Number.parseInt(tint.slice(1, 7), 16);
    if (!Number.isFinite(value)) return [
        1,
        1,
        1
    ];
    return [
        (value >> 16 & 255) / 255,
        (value >> 8 & 255) / 255,
        (value & 255) / 255
    ];
}
function multiplyDecalChange(args) {
    const size = getImageSize(args.art);
    const art = size ? meanImageColor(args.art, {
        x: 0,
        y: 0,
        ...size
    }) : null;
    const surfaces = args.placements.map((placement)=>meanImageColor(args.surface, placement.rect)).filter((value)=>value !== null);
    if (!art || surfaces.length === 0) return null;
    const appearance = resolveAppearance(args.effect);
    const tint = appearance.tint ? tintColor(appearance.tint) : [
        1,
        1,
        1
    ];
    const changes = surfaces.flatMap((surface)=>surface.map((value, channel)=>value * (1 - art[channel] * tint[channel])));
    return appearance.opacity * Math.max(...changes);
}
function getTextureImageSource(texture) {
    const image = texture.image ?? texture.source?.data;
    return isCanvasImageSource(image) ? image : null;
}
function getTextureSize(texture) {
    const image = getTextureImageSource(texture);
    if (!image) return null;
    const imageRecord = image;
    const width = (typeof imageRecord.width === "number" && imageRecord.width > 0 ? imageRecord.width : null) ?? (typeof imageRecord.videoWidth === "number" && imageRecord.videoWidth > 0 ? imageRecord.videoWidth : null) ?? (typeof imageRecord.displayWidth === "number" && imageRecord.displayWidth > 0 ? imageRecord.displayWidth : null);
    const height = (typeof imageRecord.height === "number" && imageRecord.height > 0 ? imageRecord.height : null) ?? (typeof imageRecord.videoHeight === "number" && imageRecord.videoHeight > 0 ? imageRecord.videoHeight : null) ?? (typeof imageRecord.displayHeight === "number" && imageRecord.displayHeight > 0 ? imageRecord.displayHeight : null);
    if (!width || !height) return null;
    return {
        width,
        height
    };
}
function copyTextureSettings(source, target) {
    target.name = source.name;
    target.colorSpace = source.colorSpace;
    target.flipY = source.flipY;
    target.wrapS = source.wrapS;
    target.wrapT = source.wrapT;
    target.magFilter = source.magFilter;
    target.minFilter = source.minFilter;
    target.anisotropy = source.anisotropy;
    target.generateMipmaps = source.generateMipmaps;
    target.premultiplyAlpha = source.premultiplyAlpha;
    target.unpackAlignment = source.unpackAlignment;
    target.offset.copy(source.offset);
    target.repeat.copy(source.repeat);
    target.center.copy(source.center);
    target.rotation = source.rotation;
    target.matrixAutoUpdate = true;
    target.needsUpdate = true;
    target.updateMatrix();
}
function createCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
        throw new Error("2D canvas context is unavailable.");
    }
    return {
        canvas,
        context
    };
}
function createStaticCompositeSegments(args) {
    return Array.from({
        length: args.count
    }, ()=>{
        const { canvas, context } = createCanvas(args.width, args.height);
        return {
            canvas,
            context
        };
    });
}
function toCssColor(args) {
    return `rgba(${args.r}, ${args.g}, ${args.b}, ${args.a.toFixed(4)})`;
}
function sampleAverageTextureColor(args) {
    const regionWidth = Math.max(1, Math.round(args.width * args.region.referenceSizeUv.width));
    const regionHeight = Math.max(1, Math.round(args.height * args.region.referenceSizeUv.height));
    const sourceX = clampNumber(Math.round(args.region.uv.u * args.width - regionWidth * 0.5), 0, Math.max(0, args.width - regionWidth));
    const sourceY = clampNumber(Math.round(args.region.uv.v * args.height - regionHeight * 0.5), 0, Math.max(0, args.height - regionHeight));
    try {
        const { context } = createCanvas(regionWidth, regionHeight);
        context.drawImage(args.image, sourceX, sourceY, regionWidth, regionHeight, 0, 0, regionWidth, regionHeight);
        const imageData = context.getImageData(0, 0, regionWidth, regionHeight);
        const pixels = imageData.data;
        let totalAlpha = 0;
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        for(let index = 0; index < pixels.length; index += 4){
            const alpha = pixels[index + 3] / 255;
            if (alpha <= 0) continue;
            totalAlpha += alpha;
            totalR += pixels[index] * alpha;
            totalG += pixels[index + 1] * alpha;
            totalB += pixels[index + 2] * alpha;
        }
        if (totalAlpha <= 0) {
            return null;
        }
        const r = Math.round(totalR / totalAlpha);
        const g = Math.round(totalG / totalAlpha);
        const b = Math.round(totalB / totalAlpha);
        const a = 1;
        return {
            r,
            g,
            b,
            a,
            cssColor: toCssColor({
                r,
                g,
                b,
                a
            })
        };
    } catch  {
        return null;
    }
}
function drawFeatheredFlattenEllipse(args) {
    const centerX = args.region.uv.u * args.width;
    const centerY = args.region.uv.v * args.height;
    const radiusX = Math.max(1, args.region.referenceSizeUv.width * args.width * 0.5);
    const radiusY = Math.max(1, args.region.referenceSizeUv.height * args.height * 0.5);
    const innerStop = clampNumber(1 - FACE_FLATTEN_EDGE_FEATHER_RATIO, 0, 0.98);
    const opaqueColor = args.fillColor.cssColor;
    const transparentColor = toCssColor({
        r: args.fillColor.r,
        g: args.fillColor.g,
        b: args.fillColor.b,
        a: 0
    });
    args.context.save();
    args.context.translate(centerX, centerY);
    args.context.scale(radiusX, radiusY);
    const gradient = args.context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, opaqueColor);
    gradient.addColorStop(innerStop, opaqueColor);
    gradient.addColorStop(1, transparentColor);
    args.context.fillStyle = gradient;
    args.context.beginPath();
    args.context.arc(0, 0, 1, 0, Math.PI * 2);
    args.context.fill();
    args.context.restore();
}
function drawHoverSkinBackdropEllipse(args) {
    const centerX = args.width * 0.5;
    const centerY = args.height * 0.5;
    const radiusX = args.width * 0.5;
    const radiusY = args.height * 0.5;
    const innerStop = clampNumber(1 - FACE_FLATTEN_EDGE_FEATHER_RATIO, 0, 0.98);
    const opaqueColor = args.fillColor.cssColor;
    const transparentColor = toCssColor({
        r: args.fillColor.r,
        g: args.fillColor.g,
        b: args.fillColor.b,
        a: 0
    });
    args.context.save();
    args.context.translate(centerX, centerY);
    args.context.scale(radiusX, radiusY);
    const gradient = args.context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, opaqueColor);
    gradient.addColorStop(innerStop, opaqueColor);
    gradient.addColorStop(1, transparentColor);
    args.context.fillStyle = gradient;
    args.context.beginPath();
    args.context.arc(0, 0, 1, 0, Math.PI * 2);
    args.context.fill();
    args.context.restore();
}
function createHoverSkinBackdropTexture(args) {
    const { canvas, context } = createCanvas(args.width, args.height);
    drawHoverSkinBackdropEllipse({
        context,
        width: args.width,
        height: args.height,
        fillColor: args.fillColor
    });
    const texture = new THREE.CanvasTexture(canvas);
    copyTextureSettings(args.templateTexture, texture);
    return texture;
}
function createHoverSkinBackdropMaterial(args) {
    const sourceMaterial = args.sourceBinding.originalMainMaterial;
    if (!sourceMaterial) {
        return null;
    }
    const sourceSlots = args.sourceBinding.textureSlots.filter((slot)=>slot.slot === "map" || slot.slot === "shadeMultiplyTexture");
    const templateSlot = sourceSlots.find((slot)=>slot.slot === "map") ?? sourceSlots[0] ?? null;
    if (!templateSlot) {
        return null;
    }
    const width = templateSlot.width || HOVER_SKIN_BACKDROP_TEXTURE_SIZE;
    const height = templateSlot.height || HOVER_SKIN_BACKDROP_TEXTURE_SIZE;
    const generatedTexture = createHoverSkinBackdropTexture({
        fillColor: args.fillColor,
        width,
        height,
        templateTexture: templateSlot.texture
    });
    const cloneable = !(sourceMaterial instanceof THREE.ShaderMaterial) || sourceMaterial.isMToonMaterial === true;
    if (!cloneable) {
        return new THREE.MeshBasicMaterial({
            map: generatedTexture,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide
        });
    }
    const materialClone = sourceMaterial.clone();
    const materialRecord = materialClone;
    materialClone.transparent = true;
    materialClone.depthWrite = false;
    materialClone.side = THREE.DoubleSide;
    HOVER_BACKDROP_STRIPPED_TEXTURE_PROPS.forEach((slot)=>{
        if (!(slot in materialRecord)) return;
        materialRecord[slot] = null;
    });
    if (materialRecord.emissive instanceof THREE.Color) {
        materialRecord.emissive.setRGB(0, 0, 0);
    }
    if (typeof materialRecord.emissiveIntensity === "number") {
        materialRecord.emissiveIntensity = 0;
    }
    if (materialRecord.normalScale instanceof THREE.Vector2) {
        materialRecord.normalScale.set(0, 0);
    }
    if (typeof materialRecord.bumpScale === "number") {
        materialRecord.bumpScale = 0;
    }
    if (typeof materialRecord.aoMapIntensity === "number") {
        materialRecord.aoMapIntensity = 0;
    }
    sourceSlots.forEach((slot)=>{
        setTextureSlot(materialClone, slot.slot, generatedTexture);
    });
    materialClone.needsUpdate = true;
    return materialClone;
}
function toPixelRect(size, rect) {
    return {
        x: Math.round(size.width * rect.x),
        y: Math.round(size.height * rect.y),
        width: Math.round(size.width * rect.width),
        height: Math.round(size.height * rect.height)
    };
}
function getCombinedRect(left, right) {
    const x = Math.min(left.x, right.x);
    const y = Math.min(left.y, right.y);
    const maxX = Math.max(left.x + left.width, right.x + right.width);
    const maxY = Math.max(left.y + left.height, right.y + right.height);
    return {
        x,
        y,
        width: maxX - x,
        height: maxY - y
    };
}
function toPixelFloatRect(size, rect) {
    return {
        x: size.width * rect.x,
        y: size.height * rect.y,
        width: size.width * rect.width,
        height: size.height * rect.height
    };
}
function resolveOppositeSide(side) {
    return side === "left" ? "right" : "left";
}
function resolvePivotFactors(pivot) {
    switch(pivot ?? "center"){
        case "top-left":
            return {
                x: 0,
                y: 0
            };
        case "top-center":
            return {
                x: 0.5,
                y: 0
            };
        case "top-right":
            return {
                x: 1,
                y: 0
            };
        case "center-left":
            return {
                x: 0,
                y: 0.5
            };
        case "center-right":
            return {
                x: 1,
                y: 0.5
            };
        case "bottom-left":
            return {
                x: 0,
                y: 1
            };
        case "bottom-center":
            return {
                x: 0.5,
                y: 1
            };
        case "bottom-right":
            return {
                x: 1,
                y: 1
            };
        case "center":
        default:
            return {
                x: 0.5,
                y: 0.5
            };
    }
}
function getBilateralTextureAnchor(faceTextureAnchors, textureAnchor, side) {
    if (textureAnchor === "undereye") {
        return faceTextureAnchors.anchors.undereye[side];
    }
    if (textureAnchor === "blush") {
        return faceTextureAnchors.anchors.blush[side];
    }
    return null;
}
function resolveAnchoredTexturePlacementSize(args) {
    const scaleX = resolveStaticScaleComponent(args.effect.transform.scale.x);
    const scaleY = resolveStaticScaleComponent(args.effect.transform.scale.y);
    return resolvePlacementSizeFromReferenceSize({
        referenceSize: {
            width: Math.max(0.0001, args.referenceSizeUv.width * scaleX),
            height: Math.max(0.0001, args.referenceSizeUv.height * scaleY)
        },
        imageSize: args.imageSize
    });
}
function resolvePlacementSizeFromReferenceSize(args) {
    const baseWidth = Math.max(0.0001, args.referenceSize.width);
    const baseHeight = Math.max(0.0001, args.referenceSize.height);
    const imageSize = args.imageSize;
    if (!imageSize || imageSize.width <= 0 || imageSize.height <= 0) {
        return {
            width: baseWidth,
            height: baseHeight
        };
    }
    const imageAspect = imageSize.width / imageSize.height;
    if (!Number.isFinite(imageAspect) || imageAspect <= 0) {
        return {
            width: baseWidth,
            height: baseHeight
        };
    }
    const referenceAspect = baseWidth / baseHeight;
    if (!Number.isFinite(referenceAspect) || referenceAspect <= 0) {
        return {
            width: baseWidth,
            height: baseHeight
        };
    }
    if (imageAspect >= referenceAspect) {
        return {
            width: Math.max(baseWidth, baseHeight * imageAspect),
            height: baseHeight
        };
    }
    return {
        width: baseWidth,
        height: Math.max(baseHeight, baseWidth / imageAspect)
    };
}
function createAnchoredTexturePlacementRect(args) {
    const { width, height } = resolveAnchoredTexturePlacementSize(args);
    const pivot = resolvePivotFactors(resolveTexturePivot(args.effect));
    const pivotX = args.mirrorPlacementX ? 1 - pivot.x : pivot.x;
    const offsetX = args.effect.transform.offset.x * (args.mirrorPlacementX ? -1 : 1);
    return {
        x: args.anchorUv.u + offsetX - width * pivotX,
        y: args.anchorUv.v + args.effect.transform.offset.y - height * pivot.y,
        width,
        height
    };
}
function lowerFirst(text) {
    return text.charAt(0).toLowerCase() + text.slice(1);
}
function coveredAnchorPlacement(anchor) {
    return {
        instances: [],
        warning: `The ${anchor} texture anchor lies under other parts of this avatar (eyes or a nose modelled over the skin), so art painted there would not show.`,
        skip: "effect_anchor_covered"
    };
}
function resolveAnchoredTexturePlacementInstances(args) {
    const { effect, faceTextureAnchors } = args;
    if (faceTextureAnchors.status !== "ready") {
        return {
            instances: [],
            warning: faceTextureAnchors.warnings[0] ?? "Face texture anchors are unavailable for anchored decals."
        };
    }
    const textureAnchor = effect.anchor;
    if (textureAnchor === "mouth") {
        const mouthAnchor = faceTextureAnchors.anchors.mouth.center;
        if (!mouthAnchor) {
            return {
                instances: [],
                warning: "No mouth texture anchor was resolved for the active avatar."
            };
        }
        if (mouthAnchor.covered) return coveredAnchorPlacement(textureAnchor);
        return {
            instances: [
                {
                    label: "mouth",
                    mirrorX: false,
                    rect: createAnchoredTexturePlacementRect({
                        anchorUv: mouthAnchor.uv,
                        referenceSizeUv: mouthAnchor.referenceSizeUv,
                        effect,
                        imageSize: args.imageSize
                    })
                }
            ]
        };
    }
    const leftAnchor = getBilateralTextureAnchor(faceTextureAnchors, textureAnchor, "left");
    const rightAnchor = getBilateralTextureAnchor(faceTextureAnchors, textureAnchor, "right");
    if (!leftAnchor || !rightAnchor) {
        return {
            instances: [],
            warning: `Both ${textureAnchor} anchors are required for the active avatar.`
        };
    }
    if (resolveTextureLayout(effect) === "span") {
        if (leftAnchor.covered || rightAnchor.covered) {
            return coveredAnchorPlacement(textureAnchor);
        }
        const centerUv = {
            u: (leftAnchor.uv.u + rightAnchor.uv.u) * 0.5,
            v: (leftAnchor.uv.v + rightAnchor.uv.v) * 0.5
        };
        return {
            instances: [
                {
                    label: textureAnchor,
                    mirrorX: false,
                    rect: createAnchoredTexturePlacementRect({
                        anchorUv: centerUv,
                        referenceSizeUv: {
                            width: Math.abs(leftAnchor.uv.u - rightAnchor.uv.u) + (leftAnchor.referenceSizeUv.width + rightAnchor.referenceSizeUv.width) * 0.5,
                            height: Math.max(leftAnchor.referenceSizeUv.height, rightAnchor.referenceSizeUv.height)
                        },
                        effect,
                        imageSize: args.imageSize
                    })
                }
            ]
        };
    }
    if (resolveTextureLayout(effect) !== "single") {
        return {
            instances: []
        };
    }
    if (!("side" in effect) || !effect.side) {
        return {
            instances: [],
            warning: `Single ${textureAnchor} decals require a side.`
        };
    }
    const primarySide = effect.side;
    const oppositeSide = resolveOppositeSide(primarySide);
    const primaryAnchor = primarySide === "left" ? leftAnchor : rightAnchor;
    const oppositeAnchor = oppositeSide === "left" ? leftAnchor : rightAnchor;
    if (primaryAnchor.covered || effect.requiresMirror && oppositeAnchor.covered) {
        return coveredAnchorPlacement(textureAnchor);
    }
    const instances = [
        {
            label: primarySide,
            mirrorX: false,
            rect: createAnchoredTexturePlacementRect({
                anchorUv: primaryAnchor.uv,
                referenceSizeUv: primaryAnchor.referenceSizeUv,
                effect,
                imageSize: args.imageSize
            })
        }
    ];
    if (effect.requiresMirror) {
        instances.push({
            label: oppositeSide,
            mirrorX: true,
            effectMirror: true,
            rect: createAnchoredTexturePlacementRect({
                anchorUv: oppositeAnchor.uv,
                referenceSizeUv: oppositeAnchor.referenceSizeUv,
                effect,
                imageSize: args.imageSize,
                mirrorPlacementX: true
            })
        });
    }
    return {
        instances
    };
}
function resolveTextureEffectPlacements(args) {
    const { image, effect, size, profile, faceTextureAnchors } = args;
    if (isTextureVFXEntry(effect) && effect.targetRole === "eye_iris") {
        const eyeLayout = profile.eyeLayout;
        if (!eyeLayout) return {
            placements: []
        };
        const eye = (side)=>({
                rect: toPixelRect(size, eyeLayout[side]),
                ...eyeLayout.clip ? {
                    clip: toPixelRect(size, eyeLayout.clip[side])
                } : {},
                ...eyeLayout.flipped?.[side] ? {
                    flipX: true
                } : {}
            });
        if (effect.assetShape === "single_eye") {
            if (effect.side) {
                const opposite = effect.side === "left" ? "right" : "left";
                const placements = [
                    {
                        label: effect.side,
                        mirrorX: false,
                        ...eye(effect.side)
                    }
                ];
                if (effect.requiresMirror) {
                    placements.push({
                        label: opposite,
                        mirrorX: true,
                        effectMirror: true,
                        ...eye(opposite)
                    });
                }
                return {
                    placements
                };
            }
            return {
                placements: [
                    {
                        label: "left",
                        mirrorX: false,
                        ...eye("left")
                    },
                    {
                        label: "right",
                        mirrorX: eyeLayout.mirrorRight,
                        ...eye("right")
                    }
                ]
            };
        }
        const combinedRect = toPixelRect(size, getCombinedRect(eyeLayout.left, eyeLayout.right));
        return {
            placements: [
                {
                    label: "both",
                    mirrorX: false,
                    rect: combinedRect,
                    ...eyeLayout.clip ? {
                        clip: toPixelRect(size, getCombinedRect(eyeLayout.clip.left, eyeLayout.clip.right))
                    } : {}
                }
            ]
        };
    }
    if (isAnchoredFaceTextureEffect(effect)) {
        if (!faceTextureAnchors) {
            return {
                placements: [],
                warning: "Face texture anchors are unavailable for anchored decals."
            };
        }
        const imageSize = resolveArtFrameSize(image, effect.flipbook);
        const resolved = resolveAnchoredTexturePlacementInstances({
            effect,
            faceTextureAnchors,
            imageSize
        });
        if (resolved.instances.length === 0) {
            return {
                placements: [],
                warning: resolved.warning,
                ...resolved.skip ? {
                    skip: resolved.skip
                } : {}
            };
        }
        const clipPath = args.decalClip?.() ?? null;
        return {
            placements: resolved.instances.map((instance)=>({
                    label: instance.label,
                    mirrorX: instance.mirrorX,
                    ...instance.effectMirror ? {
                        effectMirror: true
                    } : {},
                    rect: toPixelFloatRect(size, instance.rect),
                    ...clipPath ? {
                        clipPath
                    } : {}
                }))
        };
    }
    if (!isTextureVFXEntry(effect)) {
        return {
            placements: []
        };
    }
    const faceRect = profile.faceLayout?.rect;
    if (!faceRect) return {
        placements: []
    };
    const clipPath = args.faceClip?.() ?? null;
    if (!clipPath && args.faceClipRequired) {
        return {
            placements: [],
            warning: "Whole-face art is not drawn: the face is the head of a mesh part that holds the whole body, and its outline on the texture could not be read."
        };
    }
    return {
        placements: [
            {
                label: "face",
                mirrorX: false,
                rect: toPixelRect(size, faceRect),
                ...clipPath ? {
                    clipPath
                } : {}
            }
        ]
    };
}
const DEFAULT_APPEARANCE = {
    opacity: 1,
    tint: null,
    blend: "normal"
};
function resolveAppearance(effect) {
    return effect.appearance ?? DEFAULT_APPEARANCE;
}
function resolveEffectiveOpacity(args) {
    const value = resolveAppearance(args.effect).opacity * args.animationState.opacity * args.intensity;
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}
function compositeOperationForBlend(blend) {
    if (blend === "additive") return "lighter";
    if (blend === "multiply") return "multiply";
    return "source-over";
}
function createTintedImage(image, tint) {
    const size = getImageSize(image);
    if (!size) return null;
    let created;
    try {
        created = createCanvas(size.width, size.height);
    } catch  {
        return null;
    }
    const { canvas, context } = created;
    context.drawImage(image, 0, 0, size.width, size.height);
    context.globalCompositeOperation = "multiply";
    context.fillStyle = tint;
    context.fillRect(0, 0, size.width, size.height);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
}
function resolveFlipbookSourceRect(image, flipbook, frame) {
    const size = getImageSize(image);
    if (!size) return null;
    if (!flipbook) return {
        x: 0,
        y: 0,
        ...size
    };
    const columns = Math.max(1, flipbook.columns);
    const width = size.width / columns;
    const height = size.height / Math.max(1, flipbook.rows);
    return {
        x: frame % columns * width,
        y: Math.floor(frame / columns) * height,
        width,
        height
    };
}
function applyHoverInstanceOpacity(instance, opacity, baseOpacity) {
    instance.material.opacity = baseOpacity * opacity;
    if (instance.backdropMaterial) {
        instance.backdropMaterial.opacity = instance.backdropBaseOpacity * baseOpacity * opacity;
    }
}
function applyAnimationToHoverInstances(args) {
    const { instances, animationState } = args;
    const scale = Math.max(0.0001, animationState.scale);
    const opacity = animationState.opacity * args.intensity;
    const baseOpacity = resolveAppearance(args.effect).opacity;
    instances.forEach((instance)=>{
        const mirrorSign = instance.mirrored ? -1 : 1;
        instance.animatedGroup.position.set(animationState.driftX * instance.planeWidth + animationState.offsetX * mirrorSign, animationState.driftY * instance.planeHeight + animationState.offsetY, 0);
        instance.animatedGroup.rotation.z = animationState.rotationRadians;
        instance.animatedGroup.scale.setScalar(scale);
        applyHoverInstanceOpacity(instance, opacity, baseOpacity);
        applyFlipbookFrameToTexture(instance.texture, args.effect.flipbook, animationState.frame);
    });
}
function getTextureEffectKindOrder(effect) {
    return isAnchoredFaceTextureEffect(effect) ? 1 : 0;
}
function drawCompositedLayerCanvas(args) {
    const { context, layerState, effect, size, animationState } = args;
    if (args.opacity <= 0) return;
    const appearance = resolveAppearance(effect);
    context.save();
    context.globalAlpha = args.opacity;
    context.globalCompositeOperation = compositeOperationForBlend(appearance.blend);
    layerState.placements.forEach((placement)=>{
        const useOtherImage = placement.effectMirror === true && layerState.otherImage !== null;
        const image = args.tinted(useOtherImage ? layerState.otherImage : layerState.image);
        const source = effect.flipbook ? resolveFlipbookSourceRect(useOtherImage ? layerState.otherImage : layerState.image, effect.flipbook, animationState.frame) : null;
        if (effect.flipbook && !source) return;
        const transform = resolveTexturePlacementTransform(useOtherImage ? {
            ...placement,
            mirrorX: false
        } : placement, effect, size, animationState);
        context.save();
        if (placement.clip) {
            context.beginPath();
            context.rect(placement.clip.x, placement.clip.y, placement.clip.width, placement.clip.height);
            context.clip();
        }
        if (placement.clipPath) context.clip(placement.clipPath);
        context.translate(transform.x, transform.y);
        context.rotate(transform.rotation);
        context.scale(transform.scaleX, transform.scaleY);
        if (source) {
            context.drawImage(image, source.x, source.y, source.width, source.height, -placement.rect.width * 0.5, -placement.rect.height * 0.5, placement.rect.width, placement.rect.height);
        } else {
            context.drawImage(image, -placement.rect.width * 0.5, -placement.rect.height * 0.5, placement.rect.width, placement.rect.height);
        }
        context.restore();
    });
    context.restore();
}
function getTextureSlotSnapshots(slots) {
    return slots.map((slot)=>({
            slot: slot.slot,
            width: slot.width,
            height: slot.height,
            sizeLabel: formatSizeLabel(slot.width, slot.height),
            canOverlay: slot.canOverlay
        }));
}
function resolveEyeHoverPosition(eye, surface) {
    const position = lerpVector3(toVector3(eye.centerLocal), toVector3(eye.projectedFrontLocal), EYE_HOVER_SURFACE_LERP);
    if (eye.surfaceFrontZLocal === undefined) return position;
    const clear = eye.surfaceFrontZLocal + surface.frontSign * surface.spacing * EYE_HOVER_SURFACE_CLEARANCE;
    if ((clear - position.z) * surface.frontSign > 0) position.z = clear;
    return position;
}
function resolveEyeHoverPlaneHeight(faceLandmarks) {
    const heights = [
        faceLandmarks.eyes.left,
        faceLandmarks.eyes.right
    ].filter((eye)=>eye !== null).map((eye)=>eye.boundsLocal.size.y);
    if (heights.length === 0) return EYE_HOVER_PLANE_HEIGHT;
    const mean = heights.reduce((sum, height)=>sum + height, 0) / heights.length;
    return EYE_HOVER_PLANE_HEIGHT * Math.max(1, mean / EYE_HOVER_REFERENCE_EYE_HEIGHT);
}
function resolveMouthHoverPosition(args) {
    const frontZ = args.faceLandmarks.frontZLocal;
    if (frontZ === null) {
        return null;
    }
    const localPoint = toVector3(args.mouthAnchor.localPoint);
    return lerpVector3(localPoint, new THREE.Vector3(localPoint.x, localPoint.y, frontZ), MOUTH_HOVER_SURFACE_LERP);
}
function resolveAvatarLeftRightEdges(faceLandmarks) {
    const faceBounds = faceLandmarks.faceBoundsLocal;
    const leftEye = faceLandmarks.eyes.left;
    if (!faceBounds || !leftEye) return null;
    const distanceToMin = Math.abs(leftEye.projectedFrontLocal.x - faceBounds.min.x);
    const distanceToMax = Math.abs(leftEye.projectedFrontLocal.x - faceBounds.max.x);
    if (distanceToMin <= distanceToMax) {
        return {
            leftX: faceBounds.min.x,
            rightX: faceBounds.max.x
        };
    }
    return {
        leftX: faceBounds.max.x,
        rightX: faceBounds.min.x
    };
}
function resolveBoxHoverPosition(args) {
    const { faceLandmarks, placement, proportions } = args;
    const faceBounds = faceLandmarks.faceBoundsLocal;
    const leftEye = faceLandmarks.eyes.left;
    const rightEye = faceLandmarks.eyes.right;
    const frontZ = faceLandmarks.boxHoverFrontZLocal ?? faceLandmarks.frontZLocal;
    if (!faceBounds || !leftEye || !rightEye || frontZ === null) {
        return null;
    }
    const leftEyeSurface = toVector3(leftEye.projectedFrontLocal);
    const rightEyeSurface = toVector3(rightEye.projectedFrontLocal);
    const eyeMid = midpointVector3(leftEyeSurface, rightEyeSurface);
    const eyeLineY = eyeMid.y;
    const topY = faceBounds.max.y;
    const foreheadY = lerpNumber(eyeLineY, topY, 0.4);
    const topRowY = lerpNumber(eyeLineY, topY, 0.75);
    const headTopY = proportions.headBox?.max.y ?? topY;
    const topEdgeY = headSized(proportions, topY, Math.max(topY, headTopY));
    const edgeColumns = resolveAvatarLeftRightEdges(faceLandmarks);
    if (!edgeColumns) return null;
    const edgeX = (alpha)=>lerpNumber(edgeColumns.leftX, edgeColumns.rightX, alpha);
    switch(placement){
        case "forehead-left":
            return new THREE.Vector3(leftEyeSurface.x, foreheadY, frontZ);
        case "forehead-middle":
            return new THREE.Vector3(eyeMid.x, foreheadY, frontZ);
        case "forehead-right":
            return new THREE.Vector3(rightEyeSurface.x, foreheadY, frontZ);
        case "top-left":
            return new THREE.Vector3(leftEyeSurface.x, topRowY, frontZ);
        case "top-middle":
            return new THREE.Vector3(eyeMid.x, topRowY, frontZ);
        case "top-right":
            return new THREE.Vector3(rightEyeSurface.x, topRowY, frontZ);
        case "top-edge-left-corner":
            return new THREE.Vector3(edgeColumns.leftX, topEdgeY, frontZ);
        case "top-edge-left":
            return new THREE.Vector3(edgeX(0.25), topEdgeY, frontZ);
        case "top-edge-middle":
            return new THREE.Vector3(edgeX(0.5), topEdgeY, frontZ);
        case "top-edge-right":
            return new THREE.Vector3(edgeX(0.75), topEdgeY, frontZ);
        case "top-edge-right-corner":
            return new THREE.Vector3(edgeColumns.rightX, topEdgeY, frontZ);
        default:
            return null;
    }
}
function applyHoverPlacementOffset(position, offset, frontSign, faceLandmarks) {
    const faceDepth = faceLandmarks.faceBoundsLocal?.size.z ?? 0;
    const surfaceClearance = Math.max(0.002, faceDepth * 0.05);
    return position.clone().add(new THREE.Vector3(frontSign * offset.x, offset.y, frontSign * (offset.z + surfaceClearance)));
}
function resolveHoverPlacementInstances(args) {
    const { effect, faceLandmarks, faceTextureAnchors } = args;
    const frontSign = resolveHoverFrontSign(faceLandmarks);
    if (isEyeHoverVFXEntry(effect)) {
        const leftEye = faceLandmarks.eyes.left;
        const rightEye = faceLandmarks.eyes.right;
        if (!leftEye || !rightEye) return null;
        const surface = {
            frontSign,
            spacing: Math.abs(leftEye.centerLocal.x - rightEye.centerLocal.x)
        };
        const leftHover = resolveEyeHoverPosition(leftEye, surface);
        const rightHover = resolveEyeHoverPosition(rightEye, surface);
        const side = effect.side ?? "right";
        if (effect.requiresMirror) {
            const primaryPosition = side === "left" ? leftHover : rightHover;
            const oppositePosition = side === "left" ? rightHover : leftHover;
            const primaryLabel = side;
            const oppositeLabel = resolveOppositeSide(side);
            return [
                {
                    label: primaryLabel,
                    mirrored: false,
                    position: applyHoverPlacementOffset(primaryPosition, effect.transform.offset, frontSign, faceLandmarks),
                    referenceSizeLocal: null
                },
                {
                    label: oppositeLabel,
                    mirrored: true,
                    position: applyHoverPlacementOffset(oppositePosition, {
                        ...effect.transform.offset,
                        x: -effect.transform.offset.x
                    }, frontSign, faceLandmarks),
                    referenceSizeLocal: null
                }
            ];
        }
        if (effect.side) {
            const singlePosition = side === "left" ? leftHover : rightHover;
            return [
                {
                    label: side,
                    mirrored: false,
                    position: applyHoverPlacementOffset(singlePosition, effect.transform.offset, frontSign, faceLandmarks),
                    referenceSizeLocal: null
                }
            ];
        }
        return [
            {
                label: "center",
                mirrored: false,
                position: applyHoverPlacementOffset(midpointVector3(leftHover, rightHover), effect.transform.offset, frontSign, faceLandmarks),
                referenceSizeLocal: null
            }
        ];
    }
    if (isMouthHoverVFXEntry(effect)) {
        if (!faceTextureAnchors || faceTextureAnchors.status !== "ready") {
            return null;
        }
        const mouthAnchor = faceTextureAnchors.anchors.mouth.center;
        if (!mouthAnchor) {
            return null;
        }
        const position = resolveMouthHoverPosition({
            faceLandmarks,
            mouthAnchor
        });
        if (!position) {
            return null;
        }
        return [
            {
                label: "mouth",
                mirrored: false,
                position: applyHoverPlacementOffset(position, effect.transform.offset, frontSign, faceLandmarks),
                referenceSizeLocal: mouthAnchor.referenceSizeLocal
            }
        ];
    }
    if (isBoxHoverVFXEntry(effect)) {
        const position = resolveBoxHoverPosition({
            faceLandmarks,
            placement: effect.placement,
            proportions: args.proportions
        });
        if (!position) return null;
        return [
            {
                label: effect.placement,
                mirrored: false,
                position: applyHoverPlacementOffset(position, effect.transform.offset, frontSign, faceLandmarks),
                referenceSizeLocal: null
            }
        ];
    }
    return null;
}
function resolveHoverFrontSign(faceLandmarks) {
    const faceBounds = faceLandmarks.faceBoundsLocal;
    const frontZ = faceLandmarks.frontZLocal;
    if (!faceBounds || frontZ === null) return 1;
    const distanceToMin = Math.abs(frontZ - faceBounds.min.z);
    const distanceToMax = Math.abs(frontZ - faceBounds.max.z);
    return distanceToMin <= distanceToMax ? -1 : 1;
}
function resolveHoverFacingRotationY(faceLandmarks) {
    return resolveHoverFrontSign(faceLandmarks) < 0 ? Math.PI : 0;
}
function hasHoverSkinBackdrop(effect) {
    return (isEyeHoverVFXEntry(effect) || isMouthHoverVFXEntry(effect)) && Boolean(effect.skinBackdrop);
}
function placementGuideLabel(effect, label) {
    if (isEyeHoverVFXEntry(effect)) return eyeGuideLabel(label);
    if (isMouthHoverVFXEntry(effect) || isFaceAnchoredVFXEntry(effect) && effect.anchor === "mouth") return mouthGuideLabel();
    if (isFaceAnchoredVFXEntry(effect)) return anchoredGuideLabel(effect.anchor === "undereye" ? "undereye" : "blush", effect.layout === "span" ? "span" : label);
    if (isTextureVFXEntry(effect)) return textureGuideLabel(effect.targetRole === "eye_iris", label);
    return boxGuideLabel(label);
}
const STILL_ANIMATION_STATE = {
    scale: 1,
    rotationRadians: 0,
    driftX: 0,
    driftY: 0,
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
    frame: 0
};
function hoverManipulationPlacement(instance) {
    instance.placementRoot.updateWorldMatrix(true, false);
    instance.staticGroup.updateMatrix();
    instance.mesh.updateMatrix();
    const matrix = instance.placementRoot.matrixWorld.clone().multiply(instance.staticGroup.matrix).multiply(instance.mesh.matrix);
    return quadManipulationPlacement({
        label: instance.label,
        mirrored: instance.mirrored,
        corners: planeImageCorners(instance.mesh.geometry, matrix),
        rotationSense: instance.mesh.scale.x < 0 ? 1 : -1
    });
}
export class AvatarVFXController {
    _avatar;
    _sourceUrl;
    _sourceKey;
    _profile;
    _catalogProvider;
    _catalog;
    _bindings = new Map();
    _listeners = new Set();
    _warnings = [];
    _issues = [];
    _regionHider = new PrimitiveRegionHider();
    _irisHideKeys = null;
    _snapshot;
    _observationSnapshot;
    _isDisposed = false;
    _applyTokens = new Map();
    _nextAppliedOrder = 0;
    _animationFrameAccumulatorSec = 0;
    _flattenPreviewEyes = false;
    _flattenPreviewMouth = false;
    _cachedFaceFlattenState = null;
    _pendingIntensities = new Map();
    _reportedUnavailableParts = new Set();
    _attachments;
    _pendingTransformRedraws = new Set();
    _lastTransformRedrawMs = -Infinity;
    _uvLocators = new WeakMap();
    _textureImageUsers = new Map();
    _faceSkinClips = new WeakMap();
    constructor(avatar, catalogProvider = EMPTY_RUNTIME_MEDIA_PROVIDER){
        this._avatar = avatar;
        this._catalogProvider = catalogProvider;
        this._catalog = catalogProvider.listAvatarVFX();
        this._sourceUrl = avatar.sourceUrl;
        this._sourceKey = avatar.sourceKey;
        this._profile = resolveAvatarVFXModelProfile({
            sourceKey: this._sourceKey,
            sourceUrl: this._sourceUrl
        });
        this._attachments = new AvatarAttachmentEffects(avatar, {
            materialOf: (mesh)=>Array.from(this._bindings.values()).find((binding)=>binding.object === mesh)?.originalMaterial ?? mesh.material
        });
        this._rebuildBindings();
        this._snapshot = this._createSnapshot();
        this._observationSnapshot = this._createObservationSnapshot();
    }
    getSnapshot() {
        return this._snapshot;
    }
    getObservationSnapshot() {
        return this._observationSnapshot;
    }
    getPlacementGuides(effect, appliedId) {
        const result = {
            anchor: null,
            faceBounds: null,
            spatial: [],
            surfaces: [],
            messages: [],
            active: false
        };
        if (this._isDisposed) return result;
        const landmarks = this._avatar.getFaceLandmarksSnapshot();
        const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
        result.anchor = this._avatar.faceLandmarks?.getAnchorObject() ?? null;
        const activeBindings = Array.from(this._bindings.values()).filter((binding)=>binding.activeEffects.has(appliedId));
        result.active = activeBindings.length > 0;
        const selected = activeBindings.length ? activeBindings : [
            this._resolveAutoBindingForEffect(effect)
        ].filter((binding)=>binding !== null);
        if (!selected.length) result.messages.push(placementGuideMessage("noMaterialTarget"));
        else if (isTextureVFXEntry(effect)) {
            const targets = Array.from(new Set(selected.map((binding)=>binding.materialName ?? unnamedMaterialName())));
            result.messages.push(materialTargetMessage(targets));
        }
        const referenceUv = [];
        if (isHoverVFXEntry(effect)) {
            if (!result.anchor || landmarks?.status !== "ready") {
                result.messages.push(placementGuideMessage("landmarksUnavailable"));
            } else {
                const references = resolveHoverPlacementInstances({
                    effect: {
                        ...effect,
                        transform: {
                            ...effect.transform,
                            offset: {
                                x: 0,
                                y: 0,
                                z: 0
                            }
                        }
                    },
                    faceLandmarks: landmarks,
                    faceTextureAnchors: anchors,
                    proportions: measureAvatarProportions(this._avatar.vrm)
                });
                if (!references?.length) result.messages.push(placementGuideMessage("hoverAnchorUnavailable"));
                if (isBoxHoverVFXEntry(effect)) result.faceBounds = landmarks.faceBoundsLocal;
                result.anchor.updateWorldMatrix(true, false);
                const inverseAnchor = result.anchor.matrixWorld.clone().invert();
                for (const reference of references ?? []){
                    const instance = activeBindings.flatMap((binding)=>binding.activeEffects.get(appliedId)?.hoverInstances ?? []).find((candidate)=>candidate.label === reference.label);
                    const artwork = [];
                    if (instance) {
                        instance.mesh.updateWorldMatrix(true, false);
                        const matrix = inverseAnchor.clone().multiply(instance.mesh.matrixWorld);
                        const positions = instance.mesh.geometry.getAttribute("position");
                        for (const index of [
                            0,
                            1,
                            3,
                            2
                        ]){
                            const point = new THREE.Vector3().fromBufferAttribute(positions, index).applyMatrix4(matrix);
                            artwork.push({
                                x: point.x,
                                y: point.y,
                                z: point.z
                            });
                        }
                    }
                    const referencePoint = isMouthHoverVFXEntry(effect) ? anchors?.anchors.mouth.center?.localPoint ?? reference.position : reference.position;
                    result.spatial.push({
                        label: placementGuideLabel(effect, reference.label),
                        reference: {
                            x: referencePoint.x,
                            y: referencePoint.y,
                            z: referencePoint.z
                        },
                        source: isMouthHoverVFXEntry(effect) ? anchors?.anchors.mouth.center?.source ?? "fallback" : "geometric",
                        artwork
                    });
                }
            }
        } else if (isFaceAnchoredVFXEntry(effect)) {
            if (anchors?.status !== "ready") {
                result.messages.push(placementGuideMessage("textureAnchorsUnavailable"));
            } else {
                const resolved = resolveAnchoredTexturePlacementInstances({
                    effect,
                    faceTextureAnchors: anchors,
                    imageSize: null
                });
                if (resolved.warning) result.messages.push(placementWarningMessage(resolved.warning));
                for (const placement of resolved.instances){
                    let reference;
                    if (effect.anchor === "mouth") {
                        reference = anchors.anchors.mouth.center;
                    } else if (effect.layout === "span") {
                        const left = getBilateralTextureAnchor(anchors, effect.anchor, "left");
                        const right = getBilateralTextureAnchor(anchors, effect.anchor, "right");
                        reference = left && right ? {
                            ...left,
                            side: null,
                            source: left.source === "fallback" || right.source === "fallback" ? "fallback" : left.source,
                            localPoint: {
                                x: (left.localPoint.x + right.localPoint.x) / 2,
                                y: (left.localPoint.y + right.localPoint.y) / 2,
                                z: (left.localPoint.z + right.localPoint.z) / 2
                            },
                            uv: {
                                u: (left.uv.u + right.uv.u) / 2,
                                v: (left.uv.v + right.uv.v) / 2
                            },
                            referenceSizeUv: {
                                width: Math.abs(left.uv.u - right.uv.u) + (left.referenceSizeUv.width + right.referenceSizeUv.width) / 2,
                                height: Math.max(left.referenceSizeUv.height, right.referenceSizeUv.height)
                            }
                        } : null;
                    } else {
                        reference = getBilateralTextureAnchor(anchors, effect.anchor, placement.label);
                    }
                    if (!reference) continue;
                    result.spatial.push({
                        label: placementGuideLabel(effect, placement.label),
                        reference: reference.localPoint,
                        source: reference.source,
                        artwork: []
                    });
                    referenceUv.push({
                        label: placementGuideLabel(effect, placement.label),
                        kind: "reference",
                        shape: "polygon",
                        source: reference.source,
                        pivot: {
                            x: reference.uv.u,
                            y: reference.uv.v
                        },
                        points: rectangleGuidePoints({
                            x: reference.uv.u - reference.referenceSizeUv.width / 2,
                            y: reference.uv.v - reference.referenceSizeUv.height / 2,
                            ...reference.referenceSizeUv
                        })
                    });
                }
            }
        }
        if (result.spatial.some((reference)=>reference.source === "fallback")) {
            result.messages.push(placementGuideMessage("estimatedAnchor"));
        }
        if (result.spatial.length && !result.anchor) {
            result.messages.push(placementGuideMessage("liveAnchorUnavailable"));
        }
        if (isBoxHoverVFXEntry(effect)) return result;
        const uvBindings = isHoverVFXEntry(effect) ? [
            this._resolveFaceFlattenBinding()
        ].filter((binding)=>binding !== null) : selected;
        for (const binding of uvBindings){
            const active = binding.activeEffects.get(appliedId);
            for (const slot of binding.textureSlots){
                const composite = binding.textureComposite?.slotStates.get(slot.slot);
                const surface = composite?.canvas ?? getTextureImageSource(slot.texture);
                if (!surface) continue;
                const guides = [
                    ...referenceUv
                ];
                if (active) {
                    const layer = active.layerCanvases.get(slot.slot);
                    for (const placement of layer?.placements ?? []){
                        const transform = resolveTexturePlacementTransform(placement, active.effectEntry, slot, active.animationState);
                        const width = placement.rect.width;
                        const height = placement.rect.height;
                        const pivot = isFaceAnchoredVFXEntry(active.effectEntry) ? resolvePivotFactors(active.effectEntry.pivot) : {
                            x: 0.5,
                            y: 0.5
                        };
                        guides.push({
                            label: placementGuideLabel(active.effectEntry, placement.label),
                            kind: "artwork",
                            shape: "polygon",
                            points: rectangleGuidePoints({
                                x: -width / 2,
                                y: -height / 2,
                                width,
                                height
                            }).map((point)=>transformTexturePlacementPoint(point, transform, slot)),
                            pivot: transformTexturePlacementPoint({
                                x: (pivot.x - 0.5) * width,
                                y: (pivot.y - 0.5) * height
                            }, transform, slot)
                        });
                    }
                }
                if (isTextureVFXEntry(effect)) {
                    const references = resolveTextureEffectPlacements({
                        image: surface,
                        effect,
                        size: slot,
                        profile: this._placementProfile(),
                        faceTextureAnchors: anchors
                    });
                    for (const placement of references.placements){
                        guides.push({
                            label: placementGuideLabel(effect, placement.label),
                            kind: "reference",
                            shape: "polygon",
                            points: rectangleGuidePoints(placement.rect).map((point)=>({
                                    x: point.x / slot.width,
                                    y: point.y / slot.height
                                }))
                        });
                    }
                }
                const flatten = this._cachedFaceFlattenState;
                const hasFlatten = flatten?.faceBindingKey === binding.bindingKey && Boolean(flatten.sampledColorsBySlot[slot.slot]) && result.active;
                const regions = [];
                if (hasFlatten && isEyeHoverVFXEntry(effect) && flatten.shouldRenderEyes) {
                    regions.push(...flatten.eyeRegions);
                }
                if (hasFlatten && (isMouthHoverVFXEntry(effect) || isFaceAnchoredVFXEntry(effect) && effect.anchor === "mouth") && flatten.shouldRenderMouth && flatten.mouthRegion) {
                    regions.push(flatten.mouthRegion);
                }
                if (regions.length && anchors?.flatten.sample.center) regions.push(anchors.flatten.sample.center);
                for (const region of regions){
                    guides.push({
                        label: flattenGuideLabel(region.region, region.side),
                        kind: region.region === "sample" ? "sample" : "flatten",
                        shape: region.region === "sample" ? "polygon" : "ellipse",
                        source: region.source,
                        points: rectangleGuidePoints({
                            x: region.uv.u - region.referenceSizeUv.width / 2,
                            y: region.uv.v - region.referenceSizeUv.height / 2,
                            ...region.referenceSizeUv
                        })
                    });
                }
                if (isHoverVFXEntry(effect) && !guides.length) continue;
                result.surfaces.push({
                    key: `${binding.bindingKey}:${slot.slot}`,
                    materialName: binding.materialName ?? unnamedMaterialName(),
                    slot: slot.slot,
                    image: surface,
                    width: slot.width,
                    height: slot.height,
                    guides
                });
            }
        }
        result.surfaces.sort((a, b)=>Number(b.slot === "map") - Number(a.slot === "map"));
        if (result.surfaces.some((surface)=>surface.guides.some((guide)=>(guide.kind === "flatten" || guide.kind === "sample") && guide.source === "fallback"))) {
            result.messages.push(placementGuideMessage("estimatedFlatten"));
        }
        if (!isHoverVFXEntry(effect) && !result.surfaces.length) result.messages.push(placementGuideMessage("noTextureSurface"));
        return result;
    }
    setFaceFlattenPreview(args) {
        if (this._isDisposed) return;
        let didChange = false;
        if (typeof args.previewEyes === "boolean" && args.previewEyes !== this._flattenPreviewEyes) {
            this._flattenPreviewEyes = args.previewEyes;
            didChange = true;
        }
        if (typeof args.previewMouth === "boolean" && args.previewMouth !== this._flattenPreviewMouth) {
            this._flattenPreviewMouth = args.previewMouth;
            didChange = true;
        }
        if (!didChange) {
            return;
        }
        this._cachedFaceFlattenState = null;
        this._refreshFaceFlattenComposite();
        this._emit();
    }
    subscribe(listener) {
        this._listeners.add(listener);
        return ()=>{
            this._listeners.delete(listener);
        };
    }
    async _applyTracked(appliedEffectId, run) {
        const before = this._applyTokens.get(appliedEffectId) ?? 0;
        try {
            await run();
        } finally{
            const after = this._applyTokens.get(appliedEffectId) ?? 0;
            if (after <= before + 1 && !this._isApplied(appliedEffectId)) {
                this._pendingIntensities.delete(appliedEffectId);
            }
        }
    }
    async applyHoverVFX(args) {
        await this._applyTracked(args.effectId, ()=>this._applyHoverVFXNow(args));
    }
    async _applyHoverVFXNow(args) {
        const effect = this._resolveEffectSource(args.effectId, args.effectEntry);
        if (!effect) {
            this._pushWarning({
                code: "effect_unknown",
                params: {
                    effectId: args.effectId
                }
            }, `Unknown VFX effect "${args.effectId}".`);
            return;
        }
        if (!isHoverVFXEntry(effect)) {
            this._pushWarning({
                code: "effect_wrong_kind",
                params: {
                    effectId: effect.id
                }
            }, `Effect "${effect.label}" is not a hover VFX.`);
            return;
        }
        await this._applyHoverEffect(effect, undefined, args.logicalEffectId);
    }
    async applyFaceAnchoredVFX(args) {
        await this._applyTracked(args.effectId, ()=>this._applyFaceAnchoredVFXNow(args));
    }
    async _applyFaceAnchoredVFXNow(args) {
        const effect = this._resolveEffectSource(args.effectId, args.effectEntry);
        if (!effect) {
            this._pushWarning({
                code: "effect_unknown",
                params: {
                    effectId: args.effectId
                }
            }, `Unknown VFX effect "${args.effectId}".`);
            return;
        }
        if (!isFaceAnchoredVFXEntry(effect)) {
            this._pushWarning({
                code: "effect_wrong_kind",
                params: {
                    effectId: effect.id
                }
            }, `Effect "${effect.label}" is not a face-anchored VFX.`);
            return;
        }
        await this._applyFaceAnchoredEffect(effect, undefined, args.logicalEffectId);
    }
    async applyTextureVFX(args) {
        await this._applyTracked(args.effectId, ()=>this._applyTextureVFXNow(args));
    }
    async _applyTextureVFXNow(args) {
        const effect = this._resolveEffectSource(args.effectId, args.effectEntry);
        if (!effect) {
            this._pushWarning({
                code: "effect_unknown",
                params: {
                    effectId: args.effectId
                }
            }, `Unknown VFX effect "${args.effectId}".`);
            return;
        }
        if (!isTextureVFXEntry(effect)) {
            this._pushWarning({
                code: "effect_wrong_kind",
                params: {
                    effectId: effect.id
                }
            }, `Effect "${effect.label}" is not a texture VFX.`);
            return;
        }
        await this._applyTextureEffect(effect, args.applyMode, undefined, args.logicalEffectId);
    }
    async applyEffect(args) {
        await this._applyTracked(args.effectId, ()=>this._applyEffectNow(args));
    }
    async _applyEffectNow(args) {
        const effectSource = this._resolveEffectSource(args.effectId, args.effectEntry);
        if (!effectSource) {
            this._pushWarning({
                code: "effect_unknown",
                params: {
                    effectId: args.effectId
                }
            }, `Unknown VFX effect "${args.effectId}".`);
            return;
        }
        const binding = this._bindings.get(args.bindingKey);
        if (!binding) {
            this._pushWarning({
                code: "effect_target_unknown",
                params: {
                    effectId: args.effectId
                }
            }, `Unknown VFX target "${args.bindingKey}".`);
            return;
        }
        const effect = cloneCatalogEffectEntry({
            ...effectSource,
            id: args.effectId
        });
        if (isHoverVFXEntry(effect)) {
            await this._applyHoverEffect(effect, binding, args.logicalEffectId);
            return;
        }
        if (isFaceAnchoredVFXEntry(effect)) {
            await this._applyFaceAnchoredEffect(effect, binding, args.logicalEffectId);
            return;
        }
        await this._applyTextureEffect(effect, args.applyMode, binding, args.logicalEffectId);
    }
    async applyAttachmentVFX(args) {
        await this._applyTracked(args.effectId, ()=>this._applyAttachmentNow(args));
    }
    async _applyAttachmentNow(args) {
        if (this._isDisposed) return;
        const appliedEffectId = args.effectId;
        const entry = args.effectEntry;
        const token = (this._applyTokens.get(appliedEffectId) ?? 0) + 1;
        this._applyTokens.set(appliedEffectId, token);
        let art;
        try {
            art = await loadEffectImage(entry.assetPath);
        } catch (error) {
            if (this._applyTokens.get(appliedEffectId) !== token) return;
            this._pushWarning({
                code: "effect_load_failed",
                params: {
                    effectId: args.logicalEffectId ?? entry.id
                }
            }, error instanceof Error ? error.message : String(error));
            return;
        }
        if (this._isDisposed || this._applyTokens.get(appliedEffectId) !== token) {
            return;
        }
        const result = this._attachments.apply({
            appliedEffectId,
            effectId: args.logicalEffectId ?? entry.id,
            entry,
            art,
            intensity: this._takePendingIntensity(appliedEffectId)
        });
        if (!result.ok) {
            this._pushWarning({
                code: "effect_placement_failed",
                params: {
                    effectId: args.logicalEffectId ?? entry.id
                }
            }, result.warning);
            return;
        }
        this._removeAppliedEffect(appliedEffectId, {
            emit: false
        });
        for (const evicted of result.evicted){
            this._pendingIntensities.delete(evicted.appliedEffectId);
            logger.warn("Attachments", "Removed the oldest body, sticker or silhouette effect", {
                code: "avatar_effect_attachment_limit",
                limit: MAX_ACTIVE_ATTACHMENT_EFFECTS,
                removedEffectId: evicted.effectId,
                appliedEffectId: evicted.appliedEffectId,
                addedEffectId: args.logicalEffectId ?? entry.id
            });
            this._pushWarning({
                code: "effect_attachment_limit",
                params: {
                    effectId: evicted.effectId,
                    limit: MAX_ACTIVE_ATTACHMENT_EFFECTS
                }
            }, `Removed "${evicted.effectLabel}": at most ${MAX_ACTIVE_ATTACHMENT_EFFECTS} body, sticker or silhouette effects can be active.`);
        }
        this._emit();
    }
    findUnavailableFacePart(effect) {
        const map = this._avatar.facePartMap ?? null;
        return map ? findMissingFacePart(map, effect) : null;
    }
    reportUnavailableFacePart(effect, part, logicalEffectId = effect.id) {
        if (this._isDisposed) return;
        const key = `${logicalEffectId}:${part}`;
        if (this._reportedUnavailableParts.has(key)) return;
        this._reportedUnavailableParts.add(key);
        logger.warn("FaceParts", "Skipped an Avatar Effect without its face part", {
            code: "avatar_effect_face_part_unavailable",
            effectId: logicalEffectId,
            label: effect.label,
            part,
            avatar: this._sourceKey
        });
        const estimated = this._avatar.facePartMap?.parts[part].source === "estimated";
        this._pushWarning({
            code: estimated ? "effect_iris_mesh_missing" : "effect_face_part_missing",
            params: {
                effectId: logicalEffectId,
                part
            }
        }, estimated ? `Skipped "${effect.label}": this avatar's ${AVATAR_FACE_PART_LABELS[part]} has no iris mesh.` : `Skipped "${effect.label}": this avatar has no detected ${AVATAR_FACE_PART_LABELS[part]}.`);
    }
    _placementProfile() {
        const eyeLayout = this._profile.eyeLayout;
        const eyes = this._avatar.getFaceLandmarksSnapshot()?.eyes;
        if (!eyeLayout || !eyes) return this._profile;
        const resolved = resolveIrisEyeLayout(eyeLayout, eyes);
        return resolved === eyeLayout ? this._profile : {
            ...this._profile,
            eyeLayout: resolved
        };
    }
    _faceSkinClip(binding, slot) {
        let bySlot = this._faceSkinClips.get(binding);
        if (!bySlot) {
            bySlot = new Map();
            this._faceSkinClips.set(binding, bySlot);
        }
        const cached = bySlot.get(slot.slot);
        if (cached !== undefined) return cached;
        const clip = this._resolveFaceSkinClip(binding, slot);
        bySlot.set(slot.slot, clip);
        return clip;
    }
    _faceRegionClip(binding, slot) {
        return this._faceIsHeadRegion(binding) ? this._faceSkinClip(binding, slot) : null;
    }
    _faceIsHeadRegion(binding) {
        return findFaceSkinRegion(this._avatar.facePartMap, binding.bindingKey) !== null;
    }
    _resolveFaceSkinClip(binding, slot) {
        const vrm = this._avatar.vrm;
        const image = slot.texture.source;
        if (!vrm || !binding.targetRoles.includes("face_skin")) return null;
        const faces = Array.from(this._bindings.values()).filter((face)=>face.targetRoles.includes("face_skin"));
        const regions = new Map();
        const map = this._avatar.facePartMap;
        for (const role of DETAIL_REGION_ROLES){
            for (const region of map?.parts[role].regions ?? []){
                const triangles = regions.get(region.bindingKey) ?? new Set();
                region.triangles.forEach((triangle)=>triangles.add(triangle));
                regions.set(region.bindingKey, triangles);
            }
        }
        const sources = faces.flatMap((face)=>{
            const texture = face.textureSlots.find((candidate)=>candidate.texture.source === image)?.texture;
            const headRegion = findFaceSkinRegion(map, face.bindingKey);
            return texture ? [
                {
                    entry: face.entry,
                    texture,
                    keepVertex: headRegion ? null : createFaceVertexFilter(vrm, face.object),
                    regions: regions.get(face.bindingKey) ?? new Set(),
                    headRegion: headRegion ? new Set(headRegion.triangles) : null
                }
            ] : [];
        });
        const faceKeys = new Set(faces.map((face)=>face.bindingKey));
        const shared = Array.from(this._textureImageUsers.get(image) ?? []).some((key)=>!faceKeys.has(key));
        const { triangles, complete } = this._regionHider.withRegionsShown(()=>collectFaceSkinClipTriangles({
                avatar: this._avatar,
                anchorObject: this._avatar.faceLandmarks?.getAnchorObject() ?? null,
                landmarks: this._avatar.getFaceLandmarksSnapshot(),
                sources
            }));
        if (!shared && complete) return null;
        const dilated = dilateClipTriangles(triangles, slot);
        return dilated.length > 0 ? createClipPath(dilated) : null;
    }
    async refreshFaceParts() {
        if (this._isDisposed) return;
        const active = new Map();
        for (const binding of this._bindings.values()){
            for (const effect of binding.activeEffects.values()){
                if (!active.has(effect.appliedEffectId)) {
                    active.set(effect.appliedEffectId, effect);
                }
            }
        }
        const ordered = Array.from(active.values()).sort((left, right)=>left.appliedOrder - right.appliedOrder);
        const tokens = new Map(ordered.map((effect)=>[
                effect.appliedEffectId,
                this._applyTokens.get(effect.appliedEffectId) ?? 0
            ]));
        const irisHidden = this._irisHideKeys !== null;
        this.setIrisHidden(false);
        this._clearFaceEffects();
        this._bindings.forEach((binding)=>{
            this._disposeTextureCompositeState(binding);
        });
        this._reportedUnavailableParts.clear();
        this._pendingTransformRedraws.clear();
        this._warnings = [];
        this._issues = [];
        this._rebuildBindings();
        if (irisHidden) this.setIrisHidden(true);
        this._emit();
        for (const effect of ordered){
            if (this._isDisposed) return;
            if ((this._applyTokens.get(effect.appliedEffectId) ?? 0) !== tokens.get(effect.appliedEffectId)) {
                continue;
            }
            const entry = effect.effectEntry;
            const part = this.findUnavailableFacePart(entry);
            if (part) {
                this.reportUnavailableFacePart(entry, part, effect.effectId);
                continue;
            }
            if (effect.intensity !== 1) {
                this._pendingIntensities.set(effect.appliedEffectId, effect.intensity);
            }
            await this._applyTracked(effect.appliedEffectId, ()=>this._applyAutoResolvedEffect(entry, effect.applyMode, effect.effectId));
        }
    }
    setEffectIntensity(appliedEffectId, value) {
        if (this._isDisposed) return;
        const intensity = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
        if (this._attachments.setIntensity(appliedEffectId, intensity)) return;
        for (const binding of this._bindings.values()){
            const active = binding.activeEffects.get(appliedEffectId);
            if (!active) continue;
            if (active.intensity === intensity) return;
            const previousIntensity = active.intensity;
            active.intensity = intensity;
            this._syncEffectFaceChanges(binding, active, previousIntensity);
            if (active.renderMode === "hover_plane") {
                applyAnimationToHoverInstances({
                    instances: active.hoverInstances,
                    animationState: active.animationState,
                    effect: active.effectEntry,
                    intensity
                });
                return;
            }
            const animated = active.hasOwnMotion || intensity !== 1;
            if (active.isAnimated !== animated) {
                active.isAnimated = animated;
                this._markTextureCompositeStaticDirty(binding);
                this._redrawBindingTextureComposite(binding);
            }
            return;
        }
        this._pendingIntensities.set(appliedEffectId, intensity);
    }
    updateEffectTransform(appliedEffectId, transform) {
        if (this._isDisposed) return false;
        if (transform.kind !== "face") {
            return this._attachments.updateTransform(appliedEffectId, transform);
        }
        let updated = false;
        for (const binding of this._bindings.values()){
            const active = binding.activeEffects.get(appliedEffectId);
            if (!active) continue;
            const effect = {
                ...active.effectEntry,
                transform: cloneEffectTransform(transform.transform)
            };
            if (active.renderMode === "hover_plane") {
                if (!isHoverVFXEntry(effect) || !this._updateHoverTransform(active, effect)) continue;
                active.effectEntry = effect;
                applyAnimationToHoverInstances({
                    instances: active.hoverInstances,
                    animationState: active.animationState,
                    effect,
                    intensity: active.intensity
                });
                updated = true;
                continue;
            }
            const anchors = isAnchoredFaceTextureEffect(effect) ? this._avatar.getFaceTextureAnchorsSnapshot() : null;
            for (const layer of active.layerCanvases.values()){
                const slot = binding.textureSlots.find((candidate)=>candidate.slot === layer.slot);
                const resolved = resolveTextureEffectPlacements({
                    image: layer.image,
                    effect,
                    size: layer,
                    profile: this._placementProfile(),
                    faceTextureAnchors: anchors,
                    faceClip: ()=>slot ? this._faceSkinClip(binding, slot) : null,
                    faceClipRequired: this._faceIsHeadRegion(binding),
                    decalClip: ()=>slot ? this._faceRegionClip(binding, slot) : null
                });
                if (resolved.placements.length) layer.placements = resolved.placements;
            }
            active.effectEntry = effect;
            this._markTextureCompositeStaticDirty(binding);
            this._redrawTransformedComposite(binding);
            updated = true;
        }
        return updated;
    }
    getManipulationFrame(appliedEffectId, camera) {
        if (this._isDisposed) return null;
        const attachment = this._attachments.manipulationFrame(appliedEffectId, camera);
        if (attachment) return attachment;
        for (const binding of this._bindings.values()){
            const active = binding.activeEffects.get(appliedEffectId);
            if (!active) continue;
            if (active.renderMode === "hover_plane") {
                const anchor = this._avatar.faceLandmarks?.getAnchorObject() ?? null;
                const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
                if (!anchor || faceLandmarks?.status !== "ready") return null;
                anchor.updateWorldMatrix(true, false);
                return {
                    attachment: "face_landmark",
                    placements: active.hoverInstances.map((instance)=>hoverManipulationPlacement(instance)),
                    offsetSpace: anchor.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationY(resolveHoverFacingRotationY(faceLandmarks))),
                    surface: null,
                    unitLength: null
                };
            }
            return {
                attachment: "face_surface",
                placements: this._surfaceManipulationPlacements(binding, active),
                offsetSpace: null,
                surface: binding.object,
                unitLength: null
            };
        }
        return null;
    }
    removeEffect(appliedEffectId) {
        if (this._isDisposed) return;
        this._pendingIntensities.delete(appliedEffectId);
        this._applyTokens.set(appliedEffectId, (this._applyTokens.get(appliedEffectId) ?? 0) + 1);
        if (this._attachments.remove(appliedEffectId)) {
            this._emit();
            return;
        }
        this._removeAppliedEffect(appliedEffectId);
    }
    clearAllEffects() {
        if (this._isDisposed) return;
        this._attachments.clear();
        this._clearFaceEffects();
    }
    _clearFaceEffects() {
        this._bindings.forEach((binding)=>{
            this._restoreBinding(binding);
        });
        this._syncForcedBlinkExpression();
        this._emit();
    }
    _isApplied(appliedEffectId) {
        return this._attachments.has(appliedEffectId) || Array.from(this._bindings.values()).some((binding)=>binding.activeEffects.has(appliedEffectId));
    }
    update(delta) {
        if (this._isDisposed || !Number.isFinite(delta) || delta <= 0) return;
        this._animationFrameAccumulatorSec += delta;
        const shouldAdvanceAnimationFrame = this._animationFrameAccumulatorSec >= VFX_ANIMATION_FRAME_INTERVAL_SEC;
        if (shouldAdvanceAnimationFrame) {
            this._animationFrameAccumulatorSec = this._animationFrameAccumulatorSec % VFX_ANIMATION_FRAME_INTERVAL_SEC;
        }
        this._attachments.update(delta, shouldAdvanceAnimationFrame);
        this._bindings.forEach((binding)=>{
            let shouldRedrawTextureComposite = shouldAdvanceAnimationFrame && this._pendingTransformRedraws.delete(binding);
            if (shouldRedrawTextureComposite) this._lastTransformRedrawMs = performance.now();
            binding.activeEffects.forEach((activeEffect)=>{
                if (activeEffect.isAnimated) {
                    activeEffect.elapsedSec += delta;
                }
                activeEffect.hoverRuntimeMaterials.forEach((material)=>{
                    updateMaterialRuntime(material, delta);
                });
                if (!shouldAdvanceAnimationFrame || !activeEffect.isAnimated) {
                    return;
                }
                activeEffect.animationState = evaluateAvatarVFXAnimation({
                    elapsedSec: activeEffect.elapsedSec,
                    config: activeEffect.animationConfig,
                    keyframes: activeEffect.effectEntry.keyframes,
                    flipbook: activeEffect.effectEntry.flipbook
                });
                if (activeEffect.renderMode === "texture") {
                    shouldRedrawTextureComposite = true;
                    return;
                }
                applyAnimationToHoverInstances({
                    instances: activeEffect.hoverInstances,
                    animationState: activeEffect.animationState,
                    effect: activeEffect.effectEntry,
                    intensity: activeEffect.intensity
                });
            });
            if (shouldRedrawTextureComposite) {
                this._redrawBindingTextureComposite(binding);
            }
            if (binding.textureComposite) {
                updateMaterialRuntime(binding.textureComposite.materialClone, delta);
            }
        });
    }
    dispose() {
        if (this._isDisposed) return;
        this.setIrisHidden(false);
        this._pendingTransformRedraws.clear();
        this.clearAllEffects();
        this._regionHider.restoreAll();
        this._listeners.clear();
        this._bindings.clear();
        this._applyTokens.clear();
        this._pendingIntensities.clear();
        this._nextAppliedOrder = 0;
        this._warnings = [];
        this._issues = [];
        this._snapshot = this._createSnapshot();
        this._observationSnapshot = this._createObservationSnapshot();
        this._isDisposed = true;
    }
    _applyAutoResolvedEffect(effect, applyMode, logicalEffectId) {
        if (isHoverVFXEntry(effect)) {
            return this._applyHoverEffect(effect, undefined, logicalEffectId);
        }
        if (isFaceAnchoredVFXEntry(effect)) {
            return this._applyFaceAnchoredEffect(effect, undefined, logicalEffectId);
        }
        return this._applyTextureEffect(effect, applyMode ?? undefined, undefined, logicalEffectId);
    }
    _updateHoverTransform(active, effect) {
        const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
        if (faceLandmarks?.status !== "ready") return false;
        const placements = resolveHoverPlacementInstances({
            effect,
            faceLandmarks,
            faceTextureAnchors: this._avatar.getFaceTextureAnchorsSnapshot(),
            proportions: measureAvatarProportions(this._avatar.vrm)
        });
        if (!placements) return false;
        const scaleX = resolveStaticScaleComponent(effect.transform.scale.x);
        const scaleY = resolveStaticScaleComponent(effect.transform.scale.y);
        const scaleZ = resolveStaticScaleComponent(effect.transform.scale.z);
        for (const instance of active.hoverInstances){
            const placement = placements.find((candidate)=>candidate.label === instance.label);
            if (!placement) continue;
            instance.placementRoot.position.copy(placement.position);
            instance.staticGroup.rotation.set(effect.transform.rotation.x, effect.transform.rotation.y, effect.transform.rotation.z);
            const mirrorScale = instance.mesh.scale.x < 0 ? -1 : 1;
            instance.mesh.scale.set(mirrorScale * scaleX, scaleY, scaleZ);
            instance.backdropMesh?.scale.set((instance.mirrored ? -1 : 1) * scaleX, scaleY, scaleZ);
            instance.planeWidth = instance.baseWidth * scaleX;
            instance.planeHeight = instance.baseHeight * scaleY;
        }
        return true;
    }
    _redrawTransformedComposite(binding) {
        const now = performance.now();
        if (now - this._lastTransformRedrawMs >= TRANSFORM_REDRAW_INTERVAL_MS) {
            this._lastTransformRedrawMs = now;
            this._pendingTransformRedraws.delete(binding);
            this._redrawBindingTextureComposite(binding);
            return;
        }
        this._pendingTransformRedraws.add(binding);
    }
    _surfaceManipulationPlacements(binding, active) {
        const layer = active.layerCanvases.get("map") ?? active.layerCanvases.values().next().value;
        if (!layer) return [];
        const texture = binding.textureSlots.find((slot)=>slot.slot === layer.slot)?.texture ?? null;
        let cached = this._uvLocators.get(binding.object);
        if (!cached || cached.texture !== texture) {
            cached = {
                texture,
                locator: MeshUvLocator.create(binding.object, TextureUvMapping.of(texture))
            };
            this._uvLocators.set(binding.object, cached);
        }
        const locator = cached.locator;
        if (!locator) return [];
        const size = {
            width: layer.width,
            height: layer.height
        };
        const placements = [];
        for (const placement of layer.placements){
            const mirrorX = placement.effectMirror === true && layer.otherImage !== null ? false : placement.mirrorX;
            const transform = resolveTexturePlacementTransform({
                ...placement,
                mirrorX
            }, active.effectEntry, size, STILL_ANIMATION_STATE);
            const halfWidth = placement.rect.width / 2;
            const halfHeight = placement.rect.height / 2;
            const corners = [
                {
                    x: -halfWidth,
                    y: -halfHeight
                },
                {
                    x: halfWidth,
                    y: -halfHeight
                },
                {
                    x: halfWidth,
                    y: halfHeight
                },
                {
                    x: -halfWidth,
                    y: halfHeight
                }
            ].map((point)=>locator.toWorld(transformTexturePlacementPoint(point, transform, size)));
            if (corners.some((corner)=>corner === null)) continue;
            const flipped = placement.flipX === true;
            const flippedArt = transform.scaleX < 0;
            placements.push(quadManipulationPlacement({
                label: placement.label,
                mirrored: placement.effectMirror === true !== flipped,
                corners: corners,
                rotationSense: flippedArt !== flipped ? -1 : 1
            }));
        }
        return placements;
    }
    _resolveEffectSource(effectId, effectEntry) {
        const catalogEffect = this._catalogProvider.resolveAvatarVFX(effectId);
        return effectEntry ?? catalogEffect ?? null;
    }
    async _applyHoverEffect(effect, bindingOverride, logicalEffectId = effect.id) {
        const binding = bindingOverride ?? this._resolveAutoBindingForEffect(effect) ?? null;
        if (!binding) {
            this._pushWarning({
                code: "effect_target_unresolved",
                params: {
                    effectId: effect.id
                }
            }, `No compatible target was resolved for "${effect.label}".`);
            return;
        }
        await this._applyResolvedEffectToBinding({
            binding,
            effect,
            applyMode: null,
            logicalEffectId
        });
    }
    async _applyFaceAnchoredEffect(effect, bindingOverride, logicalEffectId = effect.id) {
        const binding = bindingOverride ?? this._resolveAutoBindingForEffect(effect) ?? null;
        if (!binding) {
            this._pushWarning({
                code: "effect_target_unresolved",
                params: {
                    effectId: effect.id
                }
            }, `No compatible target was resolved for "${effect.label}".`);
            return;
        }
        await this._applyResolvedEffectToBinding({
            binding,
            effect,
            applyMode: "overlay",
            logicalEffectId
        });
    }
    async _applyTextureEffect(effect, applyModeOverride, bindingOverride, logicalEffectId = effect.id) {
        const binding = bindingOverride ?? this._resolveAutoBindingForEffect(effect, applyModeOverride) ?? null;
        if (!binding) {
            this._pushWarning({
                code: "effect_target_unresolved",
                params: {
                    effectId: effect.id
                }
            }, `No compatible target was resolved for "${effect.label}".`);
            return;
        }
        await this._applyResolvedEffectToBinding({
            binding,
            effect,
            applyMode: applyModeOverride ?? effect.applyMode,
            logicalEffectId
        });
    }
    async _applyResolvedEffectToBinding(args) {
        if (this._isDisposed) return;
        const { binding, effect, applyMode, logicalEffectId } = args;
        if (isAnchoredFaceTextureEffect(effect) && applyMode !== "overlay") {
            binding.warning = `Anchored face decals require overlay mode.`;
            this._pushWarning({
                code: "effect_overlay_required",
                params: {
                    effectId: effect.id
                }
            }, `Anchored face decals require overlay mode for "${effect.label}".`);
            return;
        }
        if (!this._bindingServes(binding, effect)) {
            binding.warning = `Effect "${effect.label}" does not target ${binding.targetRole}.`;
            this._pushWarning({
                code: "effect_target_incompatible",
                params: {
                    effectId: effect.id,
                    targetRole: binding.targetRole
                }
            }, `Effect "${effect.label}" is not compatible with ${binding.targetRole}.`);
            return;
        }
        const renderMode = resolveEffectRenderMode(effect);
        const isAnchoredTextureEffect = isAnchoredFaceTextureEffect(effect);
        const requiresFaceTextureAnchors = isAnchoredTextureEffect || isMouthHoverVFXEntry(effect);
        const faceTextureAnchors = requiresFaceTextureAnchors ? this._avatar.getFaceTextureAnchorsSnapshot() : null;
        if (requiresFaceTextureAnchors && faceTextureAnchors?.status === "ready" && faceTextureAnchors.faceBindingKey && faceTextureAnchors.faceBindingKey !== binding.bindingKey) {
            binding.warning = isAnchoredTextureEffect ? `Anchored face decals require the resolved face skin binding.` : `Mouth hover effects require the resolved face skin binding.`;
            this._pushWarning({
                code: "effect_face_skin_required",
                params: {
                    effectId: effect.id
                }
            }, isAnchoredTextureEffect ? `Anchored face decals require the resolved face skin binding for "${effect.label}".` : `Mouth hover effects require the resolved face skin binding for "${effect.label}".`);
            return;
        }
        const animationPreset = deriveAvatarVFXAnimationPreset(effect.animationConfig);
        const animationConfig = resolveAvatarVFXAnimationConfig(effect.animationConfig);
        const isAnimated = isAnimatedEffect(effect, animationConfig);
        const initialAnimationState = evaluateAvatarVFXAnimation({
            elapsedSec: 0,
            config: animationConfig,
            keyframes: effect.keyframes,
            flipbook: effect.flipbook
        });
        const appliedEffectId = effect.id;
        const effectRegion = getAvatarVFXRegion(effect);
        const token = (this._applyTokens.get(appliedEffectId) ?? 0) + 1;
        this._applyTokens.set(appliedEffectId, token);
        let effectImage;
        let otherImage = null;
        try {
            [effectImage, otherImage] = await Promise.all([
                loadEffectImage(effect.assetPath),
                effect.otherEyeAssetPath ? loadEffectImage(effect.otherEyeAssetPath) : Promise.resolve(null)
            ]);
        } catch (error) {
            if (this._applyTokens.get(appliedEffectId) !== token) return;
            binding.warning = error instanceof Error ? error.message : String(error);
            this._pushWarning({
                code: "effect_load_failed",
                params: {
                    effectId: effect.id
                }
            }, binding.warning);
            return;
        }
        if (this._isDisposed || this._applyTokens.get(appliedEffectId) !== token) {
            return;
        }
        if (this._bindings.get(binding.bindingKey) !== binding) {
            const part = this.findUnavailableFacePart(effect);
            if (part) {
                this._pendingIntensities.delete(appliedEffectId);
                this.reportUnavailableFacePart(effect, part, logicalEffectId);
                return;
            }
            await this._applyAutoResolvedEffect(effect, applyMode, logicalEffectId);
            return;
        }
        if (this._attachments.remove(appliedEffectId)) this._emit();
        if (renderMode === "hover_plane") {
            if (!isHoverVFXEntry(effect)) {
                binding.warning = `Effect "${effect.label}" is not a hover VFX.`;
                this._pushWarning({
                    code: "effect_wrong_kind",
                    params: {
                        effectId: effect.id
                    }
                }, binding.warning);
                return;
            }
            const hoverEffectState = this._createHoverEffectGroup({
                binding,
                effect,
                effectImage,
                otherImage
            });
            if (!hoverEffectState) {
                binding.warning = binding.warning ?? `Unable to resolve hover placement for "${effect.label}".`;
                this._pushWarning({
                    code: "effect_placement_failed",
                    params: {
                        effectId: effect.id
                    }
                }, binding.warning);
                return;
            }
            if (isAvatarVFXRegionStackable(effectRegion)) {
                this._removeAppliedEffect(appliedEffectId, {
                    emit: false
                });
            } else {
                this._removeAppliedEffectsInRegion(effectRegion, {
                    emit: false
                });
            }
            const intensity = this._takePendingIntensity(appliedEffectId);
            const autoDisabledRoles = getAutoDisabledRoles(effect);
            const disabledBindingKeys = this._applyAutoDisabledBindings(appliedEffectId, binding, intensity >= FACE_CHANGE_MIN_INTENSITY ? autoDisabledRoles : []);
            const forcesBlink = shouldForceBlink(effect);
            binding.activeEffects.set(appliedEffectId, {
                appliedEffectId,
                effectId: logicalEffectId,
                effectEntry: effect,
                applyMode,
                animationPreset,
                animationConfig,
                renderMode,
                forcesBlink,
                layerCanvases: new Map(),
                hoverGroup: hoverEffectState.group,
                hoverInstances: hoverEffectState.instances,
                hoverRuntimeMaterials: hoverEffectState.runtimeMaterials,
                autoDisabledRoles,
                disabledBindingKeys,
                elapsedSec: 0,
                isAnimated,
                hasOwnMotion: isAnimated,
                animationState: initialAnimationState,
                appliedOrder: ++this._nextAppliedOrder,
                intensity,
                tintedImages: new Map()
            });
            this._cachedFaceFlattenState = null;
            applyAnimationToHoverInstances({
                instances: hoverEffectState.instances,
                animationState: initialAnimationState,
                effect,
                intensity
            });
            binding.warning = null;
            if (isEyeHoverVFXEntry(effect) || isMouthHoverVFXEntry(effect)) {
                this._refreshFaceFlattenComposite();
            }
            this._syncForcedBlinkExpression();
            this._emit();
            return;
        }
        if (!applyMode) {
            binding.warning = `Effect "${effect.label}" does not define a texture apply mode.`;
            this._pushWarning({
                code: "effect_wrong_kind",
                params: {
                    effectId: effect.id
                }
            }, binding.warning);
            return;
        }
        const builtLayerCanvases = this._buildTextureLayerCanvases({
            binding,
            effect,
            applyMode,
            effectImage,
            otherImage,
            faceTextureAnchors
        });
        if (builtLayerCanvases.layerCanvases.size === 0) {
            binding.warning = builtLayerCanvases.skip ? `Skipped "${effect.label}": ${lowerFirst(builtLayerCanvases.warning ?? "")}` : builtLayerCanvases.warning ?? `No compatible ${applyMode} texture slots were available.`;
            this._pushWarning({
                code: builtLayerCanvases.skip ?? "effect_placement_failed",
                params: {
                    effectId: effect.id
                }
            }, binding.warning);
            return;
        }
        if (isAvatarVFXRegionStackable(effectRegion)) {
            this._removeAppliedEffect(appliedEffectId, {
                emit: false
            });
        } else {
            this._removeAppliedEffectsInRegion(effectRegion, {
                emit: false
            });
        }
        this._markTextureCompositeStaticDirty(binding);
        const intensity = this._takePendingIntensity(appliedEffectId);
        const autoDisabledRoles = getAutoDisabledRoles(effect);
        const disabledBindingKeys = this._applyAutoDisabledBindings(appliedEffectId, binding, intensity >= FACE_CHANGE_MIN_INTENSITY ? autoDisabledRoles : []);
        const forcesBlink = shouldForceBlink(effect);
        binding.activeEffects.set(appliedEffectId, {
            appliedEffectId,
            effectId: logicalEffectId,
            effectEntry: effect,
            applyMode,
            animationPreset,
            animationConfig,
            renderMode,
            forcesBlink,
            layerCanvases: builtLayerCanvases.layerCanvases,
            hoverGroup: null,
            hoverInstances: [],
            hoverRuntimeMaterials: [],
            autoDisabledRoles,
            disabledBindingKeys,
            elapsedSec: 0,
            isAnimated,
            hasOwnMotion: isAnimated,
            animationState: initialAnimationState,
            appliedOrder: ++this._nextAppliedOrder,
            intensity,
            tintedImages: new Map()
        });
        this._cachedFaceFlattenState = null;
        const appliedEffect = binding.activeEffects.get(appliedEffectId);
        if (appliedEffect && appliedEffect.intensity !== 1) {
            appliedEffect.isAnimated = true;
        }
        const redrawSucceeded = this._redrawBindingTextureComposite(binding);
        if (!redrawSucceeded) {
            this._removeAppliedEffect(appliedEffectId, {
                emit: false
            });
            binding.warning = binding.warning ?? `Unable to composite texture VFX for "${binding.materialName ?? binding.bindingKey}".`;
            this._pushWarning({
                code: "effect_placement_failed",
                params: {
                    effectId: effect.id
                }
            }, binding.warning);
            return;
        }
        binding.warning = null;
        this._syncForcedBlinkExpression();
        this._emit();
    }
    _buildTextureLayerCanvases(args) {
        const layerCanvases = new Map();
        if (getAvatarVFXTargetRole(args.effect) === "face_skin" && !showsPaintedFaceArt(args.binding, args.applyMode)) {
            return {
                layerCanvases,
                warning: "The face skin's material shows no base color texture through its first UV set, so art painted on it would not show.",
                skip: "effect_face_texture_hidden"
            };
        }
        let textureDrawWarning = null;
        let skip;
        args.binding.textureSlots.forEach((slotState)=>{
            if (args.applyMode === "overlay" && !slotState.canOverlay) {
                return;
            }
            const drawResult = resolveTextureEffectPlacements({
                image: args.effectImage,
                effect: args.effect,
                size: {
                    width: slotState.width,
                    height: slotState.height
                },
                profile: this._placementProfile(),
                faceTextureAnchors: args.faceTextureAnchors,
                faceClip: ()=>this._faceSkinClip(args.binding, slotState),
                faceClipRequired: this._faceIsHeadRegion(args.binding),
                decalClip: ()=>this._faceRegionClip(args.binding, slotState)
            });
            if (drawResult.placements.length === 0) {
                textureDrawWarning = textureDrawWarning ?? drawResult.warning ?? null;
                skip = skip ?? drawResult.skip;
                return;
            }
            layerCanvases.set(slotState.slot, {
                slot: slotState.slot,
                image: args.effectImage,
                otherImage: args.otherImage,
                placements: drawResult.placements,
                width: slotState.width,
                height: slotState.height
            });
        });
        const mapLayer = layerCanvases.get("map");
        const mapTexture = args.binding.textureSlots.find((slot)=>slot.slot === "map")?.texture;
        const surface = mapTexture ? getTextureImageSource(mapTexture) : null;
        if (mapLayer && surface && isAnchoredFaceTextureEffect(args.effect) && resolveAppearance(args.effect).blend === "multiply") {
            const change = multiplyDecalChange({
                effect: args.effect,
                art: args.effectImage,
                surface,
                placements: mapLayer.placements
            });
            if (change !== null && change < MULTIPLY_MIN_VISIBLE_CHANGE) {
                return {
                    layerCanvases: new Map(),
                    warning: "It darkens the face where it is painted, and the face there is too dark for the change to show.",
                    skip: "effect_surface_too_dark"
                };
            }
        }
        return {
            layerCanvases,
            warning: textureDrawWarning,
            ...layerCanvases.size === 0 && skip ? {
                skip
            } : {}
        };
    }
    _resolveAutoBindingForEffect(effect, applyModeOverride) {
        const applyMode = applyModeOverride ?? getAvatarVFXApplyMode(effect);
        if (isFaceAnchoredVFXEntry(effect)) {
            const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
            if (anchors?.status === "ready" && anchors.faceBindingKey) {
                return this._bindings.get(anchors.faceBindingKey) ?? null;
            }
        }
        if (isMouthHoverVFXEntry(effect)) {
            const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
            if (anchors?.status === "ready" && anchors.faceBindingKey) {
                return this._bindings.get(anchors.faceBindingKey) ?? null;
            }
            return null;
        }
        if (isBoxHoverVFXEntry(effect)) {
            const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
            if (faceLandmarks?.status === "ready" && faceLandmarks.faceBindingKey) {
                return this._bindings.get(faceLandmarks.faceBindingKey) ?? null;
            }
        }
        if (getAvatarVFXTargetRole(effect) === "face_skin") {
            const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
            if (anchors?.status === "ready" && anchors.faceBindingKey) {
                return this._bindings.get(anchors.faceBindingKey) ?? null;
            }
            const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
            if (faceLandmarks?.status === "ready" && faceLandmarks.faceBindingKey) {
                return this._bindings.get(faceLandmarks.faceBindingKey) ?? null;
            }
        }
        if (isEyeHoverVFXEntry(effect) && this._eyePlanesOnFace()) {
            return this._resolveFaceFlattenBinding();
        }
        return Array.from(this._bindings.values()).find((binding)=>{
            if (!binding.targetRoles.includes(getAvatarVFXTargetRole(effect))) {
                return false;
            }
            if (applyMode === "overlay") {
                return binding.textureSlots.some((slot)=>slot.canOverlay);
            }
            if (applyMode === "replace") {
                return binding.textureSlots.length > 0;
            }
            return true;
        }) ?? null;
    }
    _bindingServes(binding, effect) {
        if (binding.targetRoles.includes(getAvatarVFXTargetRole(effect))) {
            return true;
        }
        return isEyeHoverVFXEntry(effect) && binding.targetRoles.includes("face_skin") && this._eyePlanesOnFace();
    }
    _eyePlanesOnFace() {
        return hasEstimatedEyes(this._avatar.facePartMap ?? null) && !Array.from(this._bindings.values()).some((binding)=>binding.targetRoles.includes("eye_iris"));
    }
    _resolveFaceFlattenBinding() {
        const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
        if (anchors?.status === "ready" && anchors.faceBindingKey) {
            return this._bindings.get(anchors.faceBindingKey) ?? null;
        }
        const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
        if (faceLandmarks?.status === "ready" && faceLandmarks.faceBindingKey) {
            return this._bindings.get(faceLandmarks.faceBindingKey) ?? null;
        }
        return Array.from(this._bindings.values()).find((binding)=>binding.targetRoles.includes("face_skin")) ?? null;
    }
    _hasAutoFaceFlattenEyes() {
        return Array.from(this._bindings.values()).some((binding)=>Array.from(binding.activeEffects.values()).some(({ effectEntry, intensity })=>intensity >= FACE_CHANGE_MIN_INTENSITY && isEyeHoverVFXEntry(effectEntry) && (effectEntry.faceCleanup ?? true)));
    }
    _hasAutoFaceFlattenMouth() {
        return Array.from(this._bindings.values()).some((binding)=>Array.from(binding.activeEffects.values()).some(({ effectEntry, intensity })=>intensity >= FACE_CHANGE_MIN_INTENSITY && (isFaceAnchoredVFXEntry(effectEntry) && effectEntry.anchor === "mouth" || isMouthHoverVFXEntry(effectEntry)) && (effectEntry.faceCleanup ?? true)));
    }
    _resolveFaceFlattenState(binding) {
        const previewEyes = this._flattenPreviewEyes;
        const previewMouth = this._flattenPreviewMouth;
        const autoEyes = this._hasAutoFaceFlattenEyes();
        const autoMouth = this._hasAutoFaceFlattenMouth();
        const activeEyes = previewEyes || autoEyes;
        const activeMouth = previewMouth || autoMouth;
        if (!binding || !binding.targetRoles.includes("face_skin")) {
            return {
                status: "unavailable",
                faceBindingKey: binding?.bindingKey ?? null,
                previewEyes,
                previewMouth,
                autoEyes,
                autoMouth,
                activeEyes,
                activeMouth,
                sampledColor: null,
                sampledColorsBySlot: {},
                warning: "No face skin binding is available for flatten preview.",
                shouldRenderEyes: false,
                shouldRenderMouth: false,
                eyeRegions: [],
                mouthRegion: null
            };
        }
        const anchors = this._avatar.getFaceTextureAnchorsSnapshot();
        if (!anchors || anchors.status !== "ready") {
            return {
                status: "unavailable",
                faceBindingKey: binding.bindingKey,
                previewEyes,
                previewMouth,
                autoEyes,
                autoMouth,
                activeEyes,
                activeMouth,
                sampledColor: null,
                sampledColorsBySlot: {},
                warning: anchors?.warnings[0] ?? "Face texture anchors are unavailable for flatten preview.",
                shouldRenderEyes: false,
                shouldRenderMouth: false,
                eyeRegions: [],
                mouthRegion: null
            };
        }
        if (anchors.faceBindingKey && anchors.faceBindingKey !== binding.bindingKey) {
            return {
                status: "unavailable",
                faceBindingKey: anchors.faceBindingKey,
                previewEyes,
                previewMouth,
                autoEyes,
                autoMouth,
                activeEyes,
                activeMouth,
                sampledColor: null,
                sampledColorsBySlot: {},
                warning: "Flatten preview requires the resolved face texture anchor binding.",
                shouldRenderEyes: false,
                shouldRenderMouth: false,
                eyeRegions: [],
                mouthRegion: null
            };
        }
        const flattenTargetSlots = binding.textureSlots.filter((slot)=>slot.slot === "map" || slot.slot === "shadeMultiplyTexture");
        if (flattenTargetSlots.length === 0) {
            return {
                status: "unavailable",
                faceBindingKey: binding.bindingKey,
                previewEyes,
                previewMouth,
                autoEyes,
                autoMouth,
                activeEyes,
                activeMouth,
                sampledColor: null,
                sampledColorsBySlot: {},
                warning: "The resolved face skin binding does not expose a supported flatten texture slot.",
                shouldRenderEyes: false,
                shouldRenderMouth: false,
                eyeRegions: [],
                mouthRegion: null
            };
        }
        const sampleRegion = anchors.flatten.sample.center;
        const eyeRegions = [
            anchors.flatten.eyes.left,
            anchors.flatten.eyes.right
        ].filter((region)=>region !== null);
        const mouthRegion = anchors.flatten.mouth.center;
        const sampledColorsBySlot = {};
        if (sampleRegion) {
            flattenTargetSlots.forEach((slot)=>{
                const source = getTextureImageSource(slot.texture);
                if (!source) {
                    return;
                }
                const sampledColor = sampleAverageTextureColor({
                    image: source,
                    width: slot.width,
                    height: slot.height,
                    region: sampleRegion
                });
                if (!sampledColor) {
                    return;
                }
                sampledColorsBySlot[slot.slot] = sampledColor;
            });
        }
        const sampledColor = sampledColorsBySlot.map ?? sampledColorsBySlot.shadeMultiplyTexture ?? null;
        let warning = null;
        if (!sampleRegion) {
            warning = "No flatten sample region was resolved on the face texture.";
        } else if (!sampledColor) {
            warning = "Unable to sample a face flatten color from the available face texture slots.";
        }
        return {
            status: "ready",
            faceBindingKey: binding.bindingKey,
            previewEyes,
            previewMouth,
            autoEyes,
            autoMouth,
            activeEyes,
            activeMouth,
            sampledColor,
            sampledColorsBySlot,
            warning,
            shouldRenderEyes: activeEyes && eyeRegions.length > 0,
            shouldRenderMouth: activeMouth && Boolean(mouthRegion),
            eyeRegions,
            mouthRegion
        };
    }
    _getCachedFaceFlattenState(binding) {
        if (this._cachedFaceFlattenState && this._cachedFaceFlattenState.faceBindingKey === (binding?.bindingKey ?? null)) {
            return this._cachedFaceFlattenState;
        }
        const nextState = this._resolveFaceFlattenState(binding);
        this._cachedFaceFlattenState = nextState;
        return nextState;
    }
    _refreshFaceFlattenComposite() {
        this._cachedFaceFlattenState = null;
        const faceBinding = this._resolveFaceFlattenBinding();
        if (!faceBinding) {
            return;
        }
        this._markTextureCompositeStaticDirty(faceBinding);
        this._redrawBindingTextureComposite(faceBinding);
    }
    _rebuildBindings() {
        this._regionHider.restoreAll();
        const runtimeResult = buildRuntimePrimitiveBindings(this._avatar);
        this._warnings = [
            ...runtimeResult.warnings
        ];
        this._issues = runtimeResult.warnings.length ? [
            {
                code: "scene_bindings_unavailable"
            }
        ] : [];
        this._cachedFaceFlattenState = null;
        this._bindings.clear();
        const partMap = this._avatar.facePartMap ?? null;
        this._textureImageUsers.clear();
        runtimeResult.entries.forEach((entry)=>{
            const mainMaterial = getRenderableMainMaterial(entry.object);
            SUPPORTED_TEXTURE_SLOTS.forEach((slot)=>{
                const image = mainMaterial && getTextureSlot(mainMaterial, slot)?.source;
                if (!image) return;
                const users = this._textureImageUsers.get(image) ?? new Set();
                users.add(entry.bindingKey);
                this._textureImageUsers.set(image, users);
            });
            const targetRoles = partMap ? resolveFacePartTargetRoles(partMap, entry.bindingKey) : [
                matchAvatarTargetRole(entry.materialName, this._profile)
            ].filter((role)=>role !== null);
            const targetRole = targetRoles[0];
            if (!mainMaterial || !targetRole) return;
            const textureSlots = [];
            SUPPORTED_TEXTURE_SLOTS.forEach((slot)=>{
                const texture = getTextureSlot(mainMaterial, slot);
                if (!texture) return;
                const size = getTextureSize(texture);
                if (!size) return;
                textureSlots.push({
                    slot,
                    texture,
                    width: size.width,
                    height: size.height,
                    canOverlay: Boolean(getTextureImageSource(texture))
                });
            });
            const availableEffectIds = this._catalog.filter((effect)=>targetRoles.includes(getAvatarVFXTargetRole(effect))).map((effect)=>effect.id);
            this._bindings.set(entry.bindingKey, {
                entry,
                bindingKey: entry.bindingKey,
                targetRole,
                targetRoles,
                materialIndex: entry.materialIndex,
                materialName: entry.materialName,
                objectName: entry.objectName,
                objectType: entry.objectType,
                object: entry.object,
                originalVisible: entry.originalVisible,
                originalMaterial: entry.object.material,
                originalMainMaterial: mainMaterial,
                textureSlots,
                availableEffectIds,
                autoDisableSources: new Set(),
                visibleBeforeAutoDisable: null,
                warning: null,
                activeEffects: new Map(),
                textureComposite: null
            });
        });
    }
    _getSortedActiveEffects(binding) {
        return Array.from(binding.activeEffects.values()).sort((left, right)=>left.appliedOrder - right.appliedOrder);
    }
    _getSortedTextureEffects(binding) {
        return this._getSortedActiveEffects(binding).filter((effect)=>effect.renderMode === "texture").sort((left, right)=>{
            const kindOrderDiff = getTextureEffectKindOrder(left.effectEntry) - getTextureEffectKindOrder(right.effectEntry);
            if (kindOrderDiff !== 0) {
                return kindOrderDiff;
            }
            return left.appliedOrder - right.appliedOrder;
        });
    }
    _ensureTextureCompositeState(binding, materialClone) {
        if (binding.textureComposite?.materialClone === materialClone) {
            return binding.textureComposite;
        }
        if (binding.textureComposite) {
            this._disposeTextureCompositeState(binding);
        }
        const nextState = {
            materialClone,
            slotStates: new Map(),
            staticCacheDirty: true
        };
        binding.textureComposite = nextState;
        return nextState;
    }
    _markTextureCompositeStaticDirty(binding) {
        if (!binding.textureComposite) {
            return;
        }
        binding.textureComposite.staticCacheDirty = true;
    }
    _ensureCompositeSlotState(args) {
        const compositeState = this._ensureTextureCompositeState(args.binding, args.materialClone);
        const existing = compositeState.slotStates.get(args.slotState.slot) ?? null;
        if (existing && existing.width === args.slotState.width && existing.height === args.slotState.height) {
            return existing;
        }
        if (existing) {
            existing.texture.dispose();
            compositeState.slotStates.delete(args.slotState.slot);
        }
        const { canvas, context } = createCanvas(args.slotState.width, args.slotState.height);
        const texture = new THREE.CanvasTexture(canvas);
        copyTextureSettings(args.slotState.texture, texture);
        const nextState = {
            slot: args.slotState.slot,
            canvas,
            context,
            texture,
            staticSegments: [],
            width: args.slotState.width,
            height: args.slotState.height,
            baseDrawn: false,
            baseClips: []
        };
        compositeState.slotStates.set(args.slotState.slot, nextState);
        return nextState;
    }
    _ensureStaticCompositeSegments(args) {
        const { compositeSlotState, width, height, count } = args;
        const segments = compositeSlotState.staticSegments;
        const canReuse = segments.length === count && compositeSlotState.width === width && compositeSlotState.height === height;
        if (canReuse) {
            return segments;
        }
        const nextSegments = createStaticCompositeSegments({
            width,
            height,
            count
        });
        compositeSlotState.staticSegments = nextSegments;
        return nextSegments;
    }
    _disposeTextureCompositeState(binding) {
        const compositeState = binding.textureComposite;
        if (!compositeState) {
            return;
        }
        compositeState.slotStates.forEach((slotState)=>{
            slotState.texture.dispose();
        });
        binding.textureSlots.forEach((slotState)=>{
            setTextureSlot(compositeState.materialClone, slotState.slot, slotState.texture);
        });
        binding.object.material = binding.originalMaterial;
        compositeState.materialClone.dispose();
        binding.textureComposite = null;
    }
    _redrawBindingTextureComposite(binding) {
        const textureEffects = this._getSortedTextureEffects(binding);
        const flattenState = this._getCachedFaceFlattenState(binding);
        const shouldRenderFlatten = flattenState.shouldRenderEyes || flattenState.shouldRenderMouth;
        if (textureEffects.length === 0 && !shouldRenderFlatten) {
            this._disposeTextureCompositeState(binding);
            return true;
        }
        const materialClone = this._ensureOverrideMaterial(binding);
        if (!materialClone) {
            binding.warning = `Unable to clone material for "${binding.materialName ?? binding.bindingKey}".`;
            return false;
        }
        const compositeState = this._ensureTextureCompositeState(binding, materialClone);
        const activeSlots = new Set();
        binding.textureSlots.forEach((slotState)=>{
            const slotEffects = textureEffects.filter((effect)=>effect.layerCanvases.has(slotState.slot));
            const clipPathsOf = (effect)=>(effect.layerCanvases.get(slotState.slot)?.placements ?? []).flatMap((placement)=>placement.clipPath ? [
                        placement.clipPath
                    ] : []);
            const shouldDrawBaseTexture = slotEffects.length === 0 || slotEffects.every((effect)=>effect.applyMode === "overlay" || this._resolveActiveEffectOpacity(effect) < 1 || clipPathsOf(effect).length > 0);
            const baseClips = slotEffects.filter((effect)=>effect.applyMode === "replace" && this._resolveActiveEffectOpacity(effect) >= 1).flatMap(clipPathsOf);
            const flattenColorForSlot = flattenState.sampledColorsBySlot[slotState.slot] ?? null;
            const shouldApplyFlattenToSlot = shouldRenderFlatten && flattenColorForSlot !== null && (slotState.slot === "map" || slotState.slot === "shadeMultiplyTexture") && shouldDrawBaseTexture;
            if (slotEffects.length === 0 && !shouldApplyFlattenToSlot) {
                const existingSlot = compositeState.slotStates.get(slotState.slot) ?? null;
                if (existingSlot) {
                    existingSlot.texture.dispose();
                    compositeState.slotStates.delete(slotState.slot);
                }
                setTextureSlot(materialClone, slotState.slot, slotState.texture);
                return;
            }
            const compositeSlotState = this._ensureCompositeSlotState({
                binding,
                slotState,
                materialClone
            });
            activeSlots.add(slotState.slot);
            const animatedEffects = slotEffects.filter((effect)=>effect.isAnimated);
            const shouldRebuildStaticCache = compositeState.staticCacheDirty || compositeSlotState.baseDrawn !== shouldDrawBaseTexture || compositeSlotState.baseClips.length !== baseClips.length || baseClips.some((path, at)=>compositeSlotState.baseClips[at] !== path);
            compositeSlotState.baseDrawn = shouldDrawBaseTexture;
            compositeSlotState.baseClips = baseClips;
            if (shouldRebuildStaticCache) {
                const staticSegments = this._ensureStaticCompositeSegments({
                    compositeSlotState,
                    width: slotState.width,
                    height: slotState.height,
                    count: animatedEffects.length + 1
                });
                staticSegments.forEach((segment)=>{
                    segment.context.clearRect(0, 0, slotState.width, slotState.height);
                });
                if (shouldDrawBaseTexture) {
                    const originalSource = getTextureImageSource(slotState.texture);
                    if (originalSource) {
                        staticSegments[0]?.context.drawImage(originalSource, 0, 0, slotState.width, slotState.height);
                    }
                }
                if (shouldApplyFlattenToSlot && staticSegments[0]) {
                    const context = staticSegments[0].context;
                    const regionClip = this._faceRegionClip(binding, slotState);
                    context.save();
                    if (regionClip) context.clip(regionClip);
                    if (flattenState.shouldRenderEyes) {
                        flattenState.eyeRegions.forEach((region)=>{
                            if (!flattenColorForSlot) return;
                            drawFeatheredFlattenEllipse({
                                context,
                                region,
                                fillColor: flattenColorForSlot,
                                width: slotState.width,
                                height: slotState.height
                            });
                        });
                    }
                    if (flattenState.shouldRenderMouth && flattenState.mouthRegion && flattenColorForSlot) {
                        drawFeatheredFlattenEllipse({
                            context,
                            region: flattenState.mouthRegion,
                            fillColor: flattenColorForSlot,
                            width: slotState.width,
                            height: slotState.height
                        });
                    }
                    context.restore();
                }
                const base = staticSegments[0]?.context;
                if (shouldDrawBaseTexture && base) {
                    for (const path of baseClips){
                        base.save();
                        base.clip(path);
                        base.clearRect(0, 0, slotState.width, slotState.height);
                        base.restore();
                    }
                }
                let staticSegmentIndex = 0;
                slotEffects.forEach((effect)=>{
                    if (effect.isAnimated) {
                        staticSegmentIndex += 1;
                        return;
                    }
                    const layerState = effect.layerCanvases.get(slotState.slot);
                    if (!layerState) {
                        return;
                    }
                    const segment = staticSegments[staticSegmentIndex];
                    if (!segment) {
                        return;
                    }
                    drawCompositedLayerCanvas({
                        context: segment.context,
                        layerState,
                        effect: effect.effectEntry,
                        size: {
                            width: slotState.width,
                            height: slotState.height
                        },
                        animationState: effect.animationState,
                        opacity: this._resolveActiveEffectOpacity(effect),
                        tinted: (image)=>this._tintedEffectImage(effect, image)
                    });
                });
            }
            if (!shouldRebuildStaticCache && animatedEffects.length === 0) {
                return;
            }
            compositeSlotState.context.clearRect(0, 0, slotState.width, slotState.height);
            const staticSegments = this._ensureStaticCompositeSegments({
                compositeSlotState,
                width: slotState.width,
                height: slotState.height,
                count: animatedEffects.length + 1
            });
            staticSegments.forEach((segment, index)=>{
                compositeSlotState.context.drawImage(segment.canvas, 0, 0, slotState.width, slotState.height);
                const animatedEffect = animatedEffects[index];
                if (!animatedEffect) {
                    return;
                }
                const layerState = animatedEffect.layerCanvases.get(slotState.slot);
                if (!layerState) {
                    return;
                }
                drawCompositedLayerCanvas({
                    context: compositeSlotState.context,
                    layerState,
                    effect: animatedEffect.effectEntry,
                    size: {
                        width: slotState.width,
                        height: slotState.height
                    },
                    animationState: animatedEffect.animationState,
                    opacity: this._resolveActiveEffectOpacity(animatedEffect),
                    tinted: (image)=>this._tintedEffectImage(animatedEffect, image)
                });
            });
            compositeSlotState.texture.needsUpdate = true;
            setTextureSlot(materialClone, slotState.slot, compositeSlotState.texture);
        });
        Array.from(compositeState.slotStates.keys()).forEach((slot)=>{
            if (activeSlots.has(slot)) {
                return;
            }
            const existingSlot = compositeState.slotStates.get(slot);
            if (!existingSlot) {
                return;
            }
            existingSlot.texture.dispose();
            compositeState.slotStates.delete(slot);
        });
        materialClone.needsUpdate = true;
        compositeState.staticCacheDirty = false;
        return activeSlots.size > 0;
    }
    _resolveActiveEffectOpacity(effect) {
        return resolveEffectiveOpacity({
            effect: effect.effectEntry,
            animationState: effect.animationState,
            intensity: effect.intensity
        });
    }
    _tintedEffectImage(effect, image) {
        const tint = resolveAppearance(effect.effectEntry).tint;
        if (!tint) return image;
        const cached = effect.tintedImages.get(image);
        if (cached) return cached;
        const tinted = createTintedImage(image, tint);
        if (!tinted) return image;
        effect.tintedImages.set(image, tinted);
        return tinted;
    }
    _takePendingIntensity(appliedEffectId) {
        const pending = this._pendingIntensities.get(appliedEffectId);
        this._pendingIntensities.delete(appliedEffectId);
        return pending ?? 1;
    }
    _ensureOverrideMaterial(binding) {
        if (binding.textureComposite?.materialClone) {
            return binding.textureComposite.materialClone;
        }
        const originalMainMaterial = binding.originalMainMaterial;
        if (!originalMainMaterial) return null;
        const materialClone = originalMainMaterial.clone();
        if (Array.isArray(binding.originalMaterial)) {
            const nextMaterial = [
                ...binding.originalMaterial
            ];
            nextMaterial[0] = materialClone;
            binding.object.material = nextMaterial;
        } else {
            binding.object.material = materialClone;
        }
        materialClone.needsUpdate = true;
        return materialClone;
    }
    _restoreBinding(binding) {
        const activeEffectIds = Array.from(binding.activeEffects.keys());
        activeEffectIds.forEach((appliedEffectId)=>{
            this._removeAppliedEffect(appliedEffectId, {
                emit: false
            });
        });
        binding.warning = null;
    }
    _removeAppliedEffect(appliedEffectId, options) {
        if (!appliedEffectId) {
            return false;
        }
        for (const binding of this._bindings.values()){
            const activeEffect = binding.activeEffects.get(appliedEffectId) ?? null;
            if (!activeEffect) {
                continue;
            }
            this._releaseActiveEffectResources(binding, activeEffect);
            binding.activeEffects.delete(appliedEffectId);
            this._cachedFaceFlattenState = null;
            if (activeEffect.renderMode === "texture" || binding.textureComposite !== null) {
                this._markTextureCompositeStaticDirty(binding);
                this._redrawBindingTextureComposite(binding);
            }
            if (isEyeHoverVFXEntry(activeEffect.effectEntry) || isMouthHoverVFXEntry(activeEffect.effectEntry)) {
                this._refreshFaceFlattenComposite();
            }
            this._syncForcedBlinkExpression();
            if (options?.emit !== false) {
                this._emit();
            }
            return true;
        }
        return false;
    }
    _removeAppliedEffectsInRegion(region, options) {
        const appliedEffectIds = new Set();
        for (const binding of this._bindings.values()){
            for (const activeEffect of binding.activeEffects.values()){
                if (getAvatarVFXRegion(activeEffect.effectEntry) !== region) {
                    continue;
                }
                appliedEffectIds.add(activeEffect.appliedEffectId);
            }
        }
        let removedCount = 0;
        for (const appliedEffectId of appliedEffectIds){
            if (this._removeAppliedEffect(appliedEffectId, {
                emit: false
            })) {
                removedCount += 1;
            }
        }
        if (removedCount > 0 && options?.emit !== false) {
            this._emit();
        }
        return removedCount;
    }
    _releaseActiveEffectResources(binding, activeEffect) {
        this._releaseAutoDisabledBindings(activeEffect);
        if (activeEffect.hoverGroup) {
            activeEffect.hoverGroup.removeFromParent();
            disposeObjectTree(activeEffect.hoverGroup);
        }
        if (binding.activeEffects.size === 1 && activeEffect.renderMode === "texture") {
            this._disposeTextureCompositeState(binding);
        }
    }
    _syncForcedBlinkExpression() {
        let weight = 0;
        for (const binding of this._bindings.values()){
            for (const effect of binding.activeEffects.values()){
                if (effect.forcesBlink) weight = Math.max(weight, effect.intensity);
            }
        }
        if (weight > 0) {
            this._avatar.setExpression(EYE_HOVER_FORCE_BLINK_EXPRESSION, weight);
            return;
        }
        this._avatar.clearExpressionOverride(EYE_HOVER_FORCE_BLINK_EXPRESSION);
    }
    _syncEffectFaceChanges(binding, active, previousIntensity) {
        if (active.forcesBlink) this._syncForcedBlinkExpression();
        const wasOn = previousIntensity >= FACE_CHANGE_MIN_INTENSITY;
        const isOn = active.intensity >= FACE_CHANGE_MIN_INTENSITY;
        if (wasOn === isOn) return;
        if (isOn) {
            active.disabledBindingKeys = this._applyAutoDisabledBindings(active.appliedEffectId, binding, active.autoDisabledRoles);
        } else {
            this._releaseAutoDisabledBindings(active);
            active.disabledBindingKeys = [];
        }
        const entry = active.effectEntry;
        if (isEyeHoverVFXEntry(entry) || isMouthHoverVFXEntry(entry) || isFaceAnchoredVFXEntry(entry) && entry.anchor === "mouth") {
            this._refreshFaceFlattenComposite();
        }
        this._emit();
    }
    _applyAutoDisabledBindings(sourceEffectId, sourceBinding, disableTargetRoles) {
        if (disableTargetRoles.length === 0) return [];
        this._hideRegions(sourceEffectId, sourceBinding, disableTargetRoles);
        const map = this._avatar.facePartMap;
        const disabledBindingKeys = [];
        this._bindings.forEach((binding)=>{
            if (binding.bindingKey === sourceBinding?.bindingKey) return;
            const roles = findFaceSkinRegion(map, binding.bindingKey) ? binding.targetRoles.filter((role)=>role !== "face_skin") : binding.targetRoles;
            if (!bindingIsHiddenByRoles(roles, disableTargetRoles)) {
                return;
            }
            if (binding.autoDisableSources.size === 0) {
                binding.visibleBeforeAutoDisable = binding.object.visible;
            }
            binding.autoDisableSources.add(sourceEffectId);
            binding.object.visible = false;
            disabledBindingKeys.push(binding.bindingKey);
        });
        return disabledBindingKeys;
    }
    setIrisHidden(hidden) {
        if (this._isDisposed || hidden === (this._irisHideKeys !== null)) return;
        if (hidden) {
            this._irisHideKeys = this._applyAutoDisabledBindings(IRIS_HIDE_SOURCE, null, [
                "eye_iris"
            ]);
            if (this._irisHideKeys.length === 0) {
                this._pushWarning({
                    code: "iris_hide_unavailable"
                }, "Fcl_EYE_Iris_Hide plays, but no iris mesh part can be hidden on this Avatar.");
            }
        } else {
            this._releaseAutoDisabledBindings({
                appliedEffectId: IRIS_HIDE_SOURCE,
                disabledBindingKeys: this._irisHideKeys ?? []
            });
            this._irisHideKeys = null;
        }
    }
    restoreHiddenRegions() {
        this._regionHider.restoreAll();
    }
    _hideRegions(sourceEffectId, sourceBinding, roles) {
        const map = this._avatar.facePartMap;
        if (!map) return;
        for (const role of HIDDEN_REGION_ROLES){
            if (!roles.includes(role)) continue;
            for (const region of map.parts[role].regions ?? []){
                if (role === "face_skin" && region.bindingKey === sourceBinding?.bindingKey) {
                    continue;
                }
                const binding = this._bindings.get(region.bindingKey);
                if (!binding) continue;
                const hidden = this._regionHider.hide(sourceEffectId, binding.object.geometry, region.triangles);
                if (!hidden) {
                    this._pushWarning({
                        code: "eye_detail_not_hidden",
                        params: {
                            effectId: sourceEffectId,
                            part: role
                        }
                    }, `Could not hide the ${AVATAR_FACE_PART_LABELS[role]} inside ${region.bindingKey}: the primitive is not indexed.`);
                }
            }
        }
    }
    _releaseAutoDisabledBindings(activeEffect) {
        this._regionHider.release(activeEffect.appliedEffectId);
        const disabledBindingKeys = activeEffect.disabledBindingKeys;
        disabledBindingKeys.forEach((bindingKey)=>{
            const binding = this._bindings.get(bindingKey);
            if (!binding) return;
            binding.autoDisableSources.delete(activeEffect.appliedEffectId);
            if (binding.autoDisableSources.size > 0) return;
            binding.object.visible = binding.visibleBeforeAutoDisable ?? binding.originalVisible;
            binding.visibleBeforeAutoDisable = null;
        });
    }
    _createHoverEffectGroup(args) {
        const { binding, effect, effectImage, otherImage } = args;
        const faceLandmarks = this._avatar.getFaceLandmarksSnapshot();
        const faceTextureAnchors = this._avatar.getFaceTextureAnchorsSnapshot();
        const anchorObject = this._avatar.faceLandmarks?.getAnchorObject() ?? null;
        if (!faceLandmarks || faceLandmarks.status !== "ready" || !anchorObject) {
            binding.warning = "Face landmarks are unavailable for hover-plane VFX placement.";
            return null;
        }
        if (isEyeHoverVFXEntry(effect) && !this._bindingServes(binding, effect)) {
            binding.warning = `Effect "${effect.label}" requires an eye iris target.`;
            return null;
        }
        if (isBoxHoverVFXEntry(effect) && !binding.targetRoles.includes("face_skin")) {
            binding.warning = `Effect "${effect.label}" requires a face skin target.`;
            return null;
        }
        if (isMouthHoverVFXEntry(effect) && !binding.targetRoles.includes("face_skin")) {
            binding.warning = `Effect "${effect.label}" requires a face skin target.`;
            return null;
        }
        if (isMouthHoverVFXEntry(effect)) {
            if (!faceTextureAnchors || faceTextureAnchors.status !== "ready") {
                binding.warning = faceTextureAnchors?.warnings[0] ?? "Face texture anchors are unavailable for mouth hover placement.";
                return null;
            }
            if (faceTextureAnchors.faceBindingKey && faceTextureAnchors.faceBindingKey !== binding.bindingKey) {
                binding.warning = `Effect "${effect.label}" requires the resolved face skin binding.`;
                return null;
            }
            if (!faceTextureAnchors.anchors.mouth.center) {
                binding.warning = `Effect "${effect.label}" requires a resolved mouth anchor.`;
                return null;
            }
        }
        const proportions = measureAvatarProportions(this._avatar.vrm);
        const placements = resolveHoverPlacementInstances({
            effect,
            faceLandmarks,
            faceTextureAnchors,
            proportions
        });
        if (!placements || placements.length === 0) {
            binding.warning = `Effect "${effect.label}" did not resolve any hover placements.`;
            return null;
        }
        const imageSize = resolveArtFrameSize(effectImage, effect.flipbook);
        if (!imageSize) {
            binding.warning = `Effect "${effect.label}" has no readable image size.`;
            return null;
        }
        const staticScaleX = resolveStaticScaleComponent(effect.transform.scale.x);
        const staticScaleY = resolveStaticScaleComponent(effect.transform.scale.y);
        const staticScaleZ = resolveStaticScaleComponent(effect.transform.scale.z);
        const hoverBackdropSourceBinding = hasHoverSkinBackdrop(effect) ? this._resolveFaceFlattenBinding() : null;
        const hoverSkinBackdropColor = hoverBackdropSourceBinding ? this._getCachedFaceFlattenState(hoverBackdropSourceBinding).sampledColor : null;
        if (hasHoverSkinBackdrop(effect) && !hoverSkinBackdropColor) {
            this._pushWarning({
                code: "effect_skin_color_unavailable",
                params: {
                    effectId: effect.id
                }
            }, `Unable to sample a face skin color for hover backdrop on "${effect.label}".`);
        }
        const resolvedPlacements = placements.map((placement)=>{
            if (isEyeHoverVFXEntry(effect)) {
                const planeHeight = resolveEyeHoverPlaneHeight(faceLandmarks);
                return {
                    placement,
                    planeSize: {
                        width: planeHeight * (imageSize.width / Math.max(1, imageSize.height)),
                        height: planeHeight
                    }
                };
            }
            if (isBoxHoverVFXEntry(effect)) {
                const planeHeight = BOX_HOVER_PLANE_HEIGHT * headSized(proportions, 1, proportions.headScale);
                return {
                    placement,
                    planeSize: {
                        width: planeHeight * (imageSize.width / Math.max(1, imageSize.height)),
                        height: planeHeight
                    }
                };
            }
            if (!placement.referenceSizeLocal) {
                return null;
            }
            return {
                placement,
                planeSize: resolvePlacementSizeFromReferenceSize({
                    referenceSize: placement.referenceSizeLocal,
                    imageSize
                })
            };
        }).filter((value)=>value !== null);
        if (resolvedPlacements.length !== placements.length) {
            binding.warning = `Effect "${effect.label}" did not resolve any hover plane size.`;
            return null;
        }
        const appearance = resolveAppearance(effect);
        const texture = createTextureFromImage(effectImage);
        const otherTexture = otherImage ? createTextureFromImage(otherImage) : null;
        for (const value of [
            texture,
            otherTexture
        ]){
            if (value) applyFlipbookFrameToTexture(value, effect.flipbook, 0);
        }
        const facingRotationY = resolveHoverFacingRotationY(faceLandmarks);
        const group = new THREE.Group();
        group.name = `AvatarHoverVFX:${effect.id}`;
        group.renderOrder = HOVER_RENDER_ORDER;
        group.frustumCulled = false;
        const instances = [];
        const runtimeMaterials = [];
        resolvedPlacements.forEach(({ placement, planeSize })=>{
            const geometry = new THREE.PlaneGeometry(planeSize.width, planeSize.height);
            const usesOtherArt = placement.mirrored && otherTexture !== null;
            const placementTexture = usesOtherArt ? otherTexture : texture;
            const mirrorScale = placement.mirrored && !usesOtherArt ? -1 : 1;
            const material = new THREE.MeshBasicMaterial({
                map: placementTexture,
                transparent: true,
                depthTest: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                toneMapped: false,
                opacity: appearance.opacity
            });
            if (appearance.tint) material.color.set(appearance.tint);
            configureEffectBlend(material, appearance.blend);
            const placementRoot = new THREE.Group();
            placementRoot.name = `${effect.id}:${placement.label}:anchor`;
            placementRoot.position.copy(placement.position);
            placementRoot.rotation.y = facingRotationY;
            placementRoot.renderOrder = HOVER_RENDER_ORDER;
            placementRoot.frustumCulled = false;
            const animatedGroup = new THREE.Group();
            animatedGroup.name = `${effect.id}:${placement.label}:animated`;
            animatedGroup.renderOrder = HOVER_RENDER_ORDER;
            animatedGroup.frustumCulled = false;
            const staticGroup = new THREE.Group();
            staticGroup.rotation.set(effect.transform.rotation.x, effect.transform.rotation.y, effect.transform.rotation.z);
            animatedGroup.add(staticGroup);
            let backdropMaterialForFade = null;
            let backdropMeshForUpdate = null;
            if (hoverSkinBackdropColor && hoverBackdropSourceBinding) {
                const backdropGeometry = new THREE.PlaneGeometry(planeSize.width * HOVER_SKIN_BACKDROP_WIDTH_SCALE, planeSize.height * HOVER_SKIN_BACKDROP_HEIGHT_SCALE);
                const backdropMaterial = createHoverSkinBackdropMaterial({
                    sourceBinding: hoverBackdropSourceBinding,
                    fillColor: hoverSkinBackdropColor
                });
                if (backdropMaterial) {
                    const backdropMesh = new THREE.Mesh(backdropGeometry, backdropMaterial);
                    backdropMesh.name = `${effect.id}:${placement.label}:backdrop`;
                    backdropMesh.position.z = HOVER_SKIN_BACKDROP_Z_OFFSET;
                    backdropMesh.scale.set((placement.mirrored ? -1 : 1) * staticScaleX, staticScaleY, staticScaleZ);
                    backdropMesh.renderOrder = HOVER_RENDER_ORDER - 1;
                    backdropMesh.frustumCulled = false;
                    staticGroup.add(backdropMesh);
                    runtimeMaterials.push(backdropMaterial);
                    backdropMaterialForFade = backdropMaterial;
                    backdropMeshForUpdate = backdropMesh;
                }
            }
            const mesh = new THREE.Mesh(geometry, material);
            mesh.name = `${effect.id}:${placement.label}`;
            mesh.scale.set(mirrorScale * staticScaleX, staticScaleY, staticScaleZ);
            mesh.renderOrder = HOVER_RENDER_ORDER;
            mesh.frustumCulled = false;
            staticGroup.add(mesh);
            placementRoot.add(animatedGroup);
            group.add(placementRoot);
            instances.push({
                label: placement.label,
                mesh,
                placementRoot,
                animatedGroup,
                staticGroup,
                backdropMesh: backdropMeshForUpdate,
                baseWidth: planeSize.width,
                baseHeight: planeSize.height,
                planeWidth: planeSize.width * staticScaleX,
                planeHeight: planeSize.height * staticScaleY,
                mirrored: placement.mirrored,
                material,
                texture: placementTexture,
                backdropMaterial: backdropMaterialForFade,
                backdropBaseOpacity: backdropMaterialForFade?.opacity ?? 1
            });
            if (backdropMaterialForFade) {
                backdropMaterialForFade.opacity *= appearance.opacity;
            }
        });
        if (otherTexture && !instances.some((value)=>value.texture === otherTexture)) {
            otherTexture.dispose();
        }
        anchorObject.add(group);
        binding.warning = null;
        return {
            group,
            instances,
            runtimeMaterials
        };
    }
    _createSnapshot() {
        const flatten = this._createFlattenSnapshot();
        const targetBindings = Array.from(this._bindings.values()).map((binding)=>{
            const activeEffects = this._getSortedActiveEffects(binding);
            const topEffect = activeEffects.length > 0 ? activeEffects[activeEffects.length - 1] ?? null : null;
            return {
                bindingKey: binding.bindingKey,
                targetRole: binding.targetRole,
                targetRoles: [
                    ...binding.targetRoles
                ],
                materialIndex: binding.materialIndex,
                materialName: binding.materialName,
                objectName: binding.objectName,
                objectType: binding.objectType,
                textureSlots: getTextureSlotSnapshots(binding.textureSlots),
                availableEffectIds: binding.availableEffectIds,
                activeEffectId: topEffect?.effectId ?? null,
                activeEffectIds: activeEffects.map((effect)=>effect.effectId),
                activeEffectCount: activeEffects.length,
                activeAnimationPreset: topEffect?.animationPreset ?? null,
                activeApplyMode: topEffect?.applyMode ?? null,
                warning: binding.warning
            };
        }).sort((a, b)=>{
            if (a.targetRole !== b.targetRole) {
                return a.targetRole.localeCompare(b.targetRole);
            }
            return (a.materialName ?? "").localeCompare(b.materialName ?? "");
        });
        const activeEffects = Array.from(this._bindings.values()).flatMap((binding)=>this._getSortedActiveEffects(binding).map((activeEffect)=>{
                const resolvedEffect = cloneCatalogEffectEntry(activeEffect.effectEntry);
                return {
                    appliedEffectId: activeEffect.appliedEffectId,
                    bindingKey: binding.bindingKey,
                    targetRole: binding.targetRole,
                    materialName: binding.materialName,
                    effectId: activeEffect.effectId,
                    effectLabel: resolvedEffect.label,
                    renderMode: activeEffect.renderMode,
                    animationPreset: activeEffect.animationPreset,
                    applyMode: activeEffect.applyMode ?? getAvatarVFXApplyMode(resolvedEffect),
                    effect: resolvedEffect,
                    transform: cloneEffectTransform(resolvedEffect.transform),
                    animationConfig: activeEffect.animationConfig
                };
            }));
        return {
            catalog: [
                ...this._catalog
            ],
            targetBindings,
            activeEffects,
            attachmentEffects: this._attachments.snapshot(),
            flatten,
            warnings: [
                ...this._warnings
            ],
            issues: [
                ...this._issues
            ]
        };
    }
    _createObservationSnapshot() {
        return {
            activeEffects: [
                ...Array.from(this._bindings.values()).flatMap((binding)=>this._getSortedActiveEffects(binding).map((effect)=>({
                            effectId: effect.effectId,
                            targetRole: binding.targetRole,
                            animationPreset: effect.animationPreset,
                            renderMode: effect.renderMode
                        }))),
                ...this._attachments.snapshot().map((effect)=>({
                        effectId: effect.effectId,
                        targetRole: effect.attachmentKind,
                        animationPreset: effect.animationPreset,
                        renderMode: effect.renderMode
                    }))
            ],
            warningCount: this._warnings.length
        };
    }
    _createFlattenSnapshot() {
        const state = this._getCachedFaceFlattenState(this._resolveFaceFlattenBinding());
        return {
            status: state.status,
            faceBindingKey: state.faceBindingKey,
            previewEyes: state.previewEyes,
            previewMouth: state.previewMouth,
            autoEyes: state.autoEyes,
            autoMouth: state.autoMouth,
            activeEyes: state.activeEyes,
            activeMouth: state.activeMouth,
            sampledColor: state.sampledColor,
            warning: state.warning
        };
    }
    _pushWarning(issue, message) {
        addAvatarIssue(this._issues, issue);
        this._warnings = Array.from(new Set([
            ...this._warnings,
            message
        ].map((value)=>value.trim()).filter((value)=>value.length > 0)));
        this._emit();
    }
    _emit() {
        this._snapshot = this._createSnapshot();
        this._observationSnapshot = this._createObservationSnapshot();
        if (this._isDisposed) return;
        this._listeners.forEach((listener)=>{
            listener();
        });
    }
}


//# sourceURL=AvatarVFXController.ts