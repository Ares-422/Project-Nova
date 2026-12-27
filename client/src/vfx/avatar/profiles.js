const DEFAULT_LEFT_EYE_RECT = {
    x: 0,
    y: 0,
    width: 0.5,
    height: 1
};
const DEFAULT_RIGHT_EYE_RECT = {
    x: 0.5,
    y: 0,
    width: 0.5,
    height: 1
};
const DEFAULT_FACE_RECT = {
    x: 0,
    y: 0,
    width: 1,
    height: 1
};
export const DEFAULT_AVATAR_VFX_MODEL_PROFILE = {
    eyeHighlightMaterialPatterns: [
        /eye.?highlight/i,
        /highlight.*eye/i,
        /eye.*highlight/i
    ],
    eyelineMaterialPatterns: [
        /eyeline/i,
        /eye.?line/i,
        /line.*eye/i
    ],
    eyelashMaterialPatterns: [
        /eyelash/i,
        /eye.?lash/i,
        /lash.*eye/i
    ],
    eyeMaterialPatterns: [
        /iris/i
    ],
    faceMaterialPatterns: [
        /face.*skin/i,
        /skin.*face/i,
        /\bface\b/i
    ],
    eyeLayout: {
        left: DEFAULT_LEFT_EYE_RECT,
        right: DEFAULT_RIGHT_EYE_RECT,
        mirrorRight: true
    },
    faceLayout: {
        rect: DEFAULT_FACE_RECT
    }
};
export const AVATAR_VFX_MODEL_PROFILES = [];
function includesValue(patterns, value) {
    if (!value || !patterns || patterns.length === 0) return false;
    return patterns.includes(value);
}
export function resolveAvatarVFXModelProfile(args) {
    const sourceKey = args.sourceKey?.trim() || null;
    const sourceUrl = args.sourceUrl?.trim() || null;
    const match = AVATAR_VFX_MODEL_PROFILES.find((profile)=>{
        if (includesValue(profile.sourceKeys, sourceKey)) return true;
        if (includesValue(profile.sourceUrls, sourceUrl)) return true;
        return false;
    }) ?? null;
    return {
        ...DEFAULT_AVATAR_VFX_MODEL_PROFILE,
        ...match,
        eyeHighlightMaterialPatterns: match?.eyeHighlightMaterialPatterns ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.eyeHighlightMaterialPatterns,
        eyelineMaterialPatterns: match?.eyelineMaterialPatterns ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.eyelineMaterialPatterns,
        eyelashMaterialPatterns: match?.eyelashMaterialPatterns ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.eyelashMaterialPatterns,
        eyeMaterialPatterns: match?.eyeMaterialPatterns ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.eyeMaterialPatterns,
        faceMaterialPatterns: match?.faceMaterialPatterns ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.faceMaterialPatterns,
        eyeLayout: match?.eyeLayout ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.eyeLayout,
        faceLayout: match?.faceLayout ?? DEFAULT_AVATAR_VFX_MODEL_PROFILE.faceLayout
    };
}
const VROID_IRIS_CELL_SCALE = 1.9;
function centre(rect) {
    return {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2
    };
}
function fitsVroidHalf(half, iris) {
    const irisCentre = centre(iris);
    return iris.x >= half.x && iris.y >= half.y && iris.x + iris.width <= half.x + half.width && iris.y + iris.height <= half.y + half.height && Math.abs(irisCentre.x - centre(half).x) <= half.width / 4 && Math.abs(irisCentre.y - centre(half).y) <= half.height / 4 && iris.width >= half.width * 0.4 && iris.height >= half.height * 0.4;
}
function grownRect(rect, scale) {
    const { x, y } = centre(rect);
    const width = rect.width * scale;
    const height = rect.height * scale;
    return {
        x: x - width / 2,
        y: y - height / 2,
        width,
        height
    };
}
function mostlyOverlap(a, b) {
    const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (width <= 0 || height <= 0) return false;
    const smaller = Math.min(a.width * a.height, b.width * b.height);
    return width * height >= smaller * 0.5;
}
export function resolveIrisEyeLayout(layout, eyes) {
    const irisRect = (eye)=>eye && !eye.estimate ? eye.textureRect : null;
    const viewerLeft = irisRect(eyes.right);
    const viewerRight = irisRect(eyes.left);
    if (!viewerLeft || !viewerRight) return layout;
    const flippedLeft = eyes.right?.textureMirrored === true;
    const flippedRight = eyes.left?.textureMirrored === true;
    const flipped = (left, right)=>left || right ? {
            flipped: {
                left,
                right
            }
        } : {};
    if (fitsVroidHalf(layout.left, viewerLeft) && fitsVroidHalf(layout.right, viewerRight)) {
        return flippedLeft || flippedRight ? {
            ...layout,
            ...flipped(flippedLeft, flippedRight)
        } : layout;
    }
    const shared = mostlyOverlap(viewerLeft, viewerRight);
    return {
        left: grownRect(viewerLeft, VROID_IRIS_CELL_SCALE),
        right: grownRect(viewerRight, VROID_IRIS_CELL_SCALE),
        mirrorRight: shared ? false : layout.mirrorRight,
        clip: {
            left: viewerLeft,
            right: viewerRight
        },
        ...shared ? flipped(flippedLeft, flippedLeft) : flipped(flippedLeft, flippedRight)
    };
}


//# sourceURL=profiles.ts