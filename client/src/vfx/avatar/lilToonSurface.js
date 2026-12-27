import * as THREE from "three";
export function isLilToonSurface(material) {
    const facts = material;
    return facts.isLilToonMaterial === true && facts.pass === "forward";
}
function vector4(value, fallback) {
    const numbers = value instanceof THREE.Vector4 ? value.toArray() : Array.isArray(value) ? value : null;
    return fallback.map((entry, index)=>{
        const number = numbers?.[index];
        return typeof number === "number" && Number.isFinite(number) ? number : entry;
    });
}
function scalar(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function tilingOffset([x, y, z, w]) {
    return new THREE.Matrix3().set(x, 0, z, 0, y, w, 0, 0, 1);
}
export function lilToonAlphaSource(material) {
    if (!isLilToonSurface(material)) return null;
    const properties = material.lilToonProperties ?? {};
    const angle = vector4(properties._MainTex_ScrollRotate, [
        0,
        0,
        0,
        0
    ])[2];
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const turn = new THREE.Matrix3().set(cos, -sin, 0.5 - 0.5 * cos + 0.5 * sin, sin, cos, 0.5 - 0.5 * sin - 0.5 * cos, 0, 0, 1);
    const mainTransform = turn.multiply(tilingOffset(vector4(properties._MainTex_ST, [
        1,
        1,
        0,
        0
    ])));
    const mode = Math.round(scalar(properties._AlphaMaskMode, 0));
    const texture = material.lilToonTextures?._AlphaMask ?? null;
    return {
        mainTransform,
        alphaMask: texture && mode >= 1 && mode <= 4 ? {
            texture,
            mode: mode,
            scale: scalar(properties._AlphaMaskScale, 1),
            value: scalar(properties._AlphaMaskValue, 0),
            transform: tilingOffset(vector4(properties._AlphaMask_ST, [
                1,
                1,
                0,
                0
            ]))
        } : null
    };
}


//# sourceURL=lilToonSurface.ts