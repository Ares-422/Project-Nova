import { isFaceAnchoredVFXEntry } from "./types.js";
export function resolveTexturePlacementTransform(placement, effect, size, animation) {
    const anchored = isFaceAnchoredVFXEntry(effect);
    const staticScale = (value)=>Number.isFinite(value) ? Math.max(0.0001, Math.abs(value)) : 1;
    const scale = Math.max(0.0001, animation.scale);
    const mirrorSign = placement.effectMirror ? -1 : 1;
    const staticOffsetX = anchored ? 0 : effect.transform.offset.x * mirrorSign;
    const flipSign = placement.flipX ? -1 : 1;
    return {
        x: placement.rect.x + placement.rect.width * 0.5 + flipSign * (staticOffsetX + animation.driftX + animation.offsetX * mirrorSign) * Math.max(1, size.width),
        y: placement.rect.y + placement.rect.height * 0.5 + ((anchored ? 0 : effect.transform.offset.y) + animation.driftY + animation.offsetY) * Math.max(1, size.height),
        rotation: flipSign * (effect.transform.rotation.z + animation.rotationRadians),
        scaleX: flipSign * (placement.mirrorX ? -1 : 1) * (anchored ? 1 : staticScale(effect.transform.scale.x)) * scale,
        scaleY: (anchored ? 1 : staticScale(effect.transform.scale.y)) * scale
    };
}
export function transformTexturePlacementPoint(point, transform, size) {
    const x = point.x * transform.scaleX;
    const y = point.y * transform.scaleY;
    const cos = Math.cos(transform.rotation);
    const sin = Math.sin(transform.rotation);
    return {
        x: (transform.x + x * cos - y * sin) / size.width,
        y: (transform.y + x * sin + y * cos) / size.height
    };
}
export function rectangleGuidePoints(rect) {
    return [
        {
            x: rect.x,
            y: rect.y
        },
        {
            x: rect.x + rect.width,
            y: rect.y
        },
        {
            x: rect.x + rect.width,
            y: rect.y + rect.height
        },
        {
            x: rect.x,
            y: rect.y + rect.height
        }
    ];
}


//# sourceURL=placement-transform.ts