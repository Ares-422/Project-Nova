import * as THREE from "three";
export function getImageSize(image) {
    const imageRecord = image;
    const width = (typeof imageRecord.width === "number" && imageRecord.width > 0 ? imageRecord.width : null) ?? (typeof imageRecord.videoWidth === "number" && imageRecord.videoWidth > 0 ? imageRecord.videoWidth : null) ?? (typeof imageRecord.displayWidth === "number" && imageRecord.displayWidth > 0 ? imageRecord.displayWidth : null);
    const height = (typeof imageRecord.height === "number" && imageRecord.height > 0 ? imageRecord.height : null) ?? (typeof imageRecord.videoHeight === "number" && imageRecord.videoHeight > 0 ? imageRecord.videoHeight : null) ?? (typeof imageRecord.displayHeight === "number" && imageRecord.displayHeight > 0 ? imageRecord.displayHeight : null);
    if (!width || !height) return null;
    return {
        width,
        height
    };
}
export function createTextureFromImage(image) {
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return texture;
}
export function resolveArtFrameSize(image, flipbook) {
    const size = getImageSize(image);
    if (!size || !flipbook) return size;
    return {
        width: size.width / Math.max(1, flipbook.columns),
        height: size.height / Math.max(1, flipbook.rows)
    };
}
export function resolveFlipbookFrameUv(flipbook, frame) {
    if (!flipbook) return {
        offsetX: 0,
        offsetY: 0,
        repeatX: 1,
        repeatY: 1
    };
    const columns = Math.max(1, flipbook.columns);
    const rows = Math.max(1, flipbook.rows);
    return {
        offsetX: frame % columns / columns,
        offsetY: 1 - (Math.floor(frame / columns) + 1) / rows,
        repeatX: 1 / columns,
        repeatY: 1 / rows
    };
}
export function applyFlipbookFrameToTexture(texture, flipbook, frame) {
    if (!flipbook) return;
    const uv = resolveFlipbookFrameUv(flipbook, frame);
    texture.repeat.set(uv.repeatX, uv.repeatY);
    texture.offset.set(uv.offsetX, uv.offsetY);
}
export function configureEffectBlend(material, blend) {
    if (blend === "additive") {
        material.blending = THREE.AdditiveBlending;
        return;
    }
    if (blend === "multiply") {
        material.premultipliedAlpha = true;
        material.blending = THREE.CustomBlending;
        material.blendEquation = THREE.AddEquation;
        material.blendSrc = THREE.DstColorFactor;
        material.blendDst = THREE.OneMinusSrcAlphaFactor;
        material.blendSrcAlpha = THREE.ZeroFactor;
        material.blendDstAlpha = THREE.OneFactor;
        return;
    }
    material.blending = THREE.NormalBlending;
}
export function hasAnimatedVFXConfig(config) {
    return config.pulseEnabled || config.spinEnabled || config.driftEnabled;
}
export function isAnimatedEffect(effect, config) {
    return hasAnimatedVFXConfig(config) || Boolean(effect.keyframes) || (effect.flipbook?.frames ?? 1) > 1;
}
export function disposeMaterial(material) {
    if (Array.isArray(material)) {
        material.forEach((entry)=>disposeMaterial(entry));
        return;
    }
    const materialRecord = material;
    Array.from(new Set([
        materialRecord.map,
        materialRecord.alphaMap,
        materialRecord.shadeMultiplyTexture
    ].filter((value)=>value instanceof THREE.Texture))).forEach((texture)=>texture.dispose());
    material.dispose();
}
export function disposeObjectTree(root) {
    root.traverse((object)=>{
        const meshObject = object;
        if (meshObject.geometry instanceof THREE.BufferGeometry) {
            meshObject.geometry.dispose();
        }
        if (meshObject.material instanceof THREE.Material || Array.isArray(meshObject.material)) {
            disposeMaterial(meshObject.material);
        }
    });
}


//# sourceURL=effectArt.ts