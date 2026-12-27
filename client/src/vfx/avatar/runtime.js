import { isAttachmentVFXEntry, isFaceAnchoredVFXEntry, isHoverVFXEntry, isTextureVFXEntry } from "./types.js";
export async function applyAvatarVFXEffectById(args) {
    const effect = args.effectEntry;
    const controller = args.avatar?.vfxController ?? null;
    if (!effect || !controller) {
        return false;
    }
    const runtimeEffectId = args.appliedEffectId ?? effect.id;
    const missingPart = controller.findUnavailableFacePart(effect);
    if (missingPart) {
        controller.reportUnavailableFacePart(effect, missingPart);
        return false;
    }
    if (isAttachmentVFXEntry(effect)) {
        await controller.applyAttachmentVFX({
            effectId: runtimeEffectId,
            effectEntry: {
                ...effect,
                id: runtimeEffectId
            },
            logicalEffectId: effect.id
        });
        return true;
    }
    if (isHoverVFXEntry(effect)) {
        await controller.applyHoverVFX({
            effectId: runtimeEffectId,
            effectEntry: withRuntimeAvatarVFXId(effect, runtimeEffectId),
            logicalEffectId: effect.id
        });
        return true;
    }
    if (isFaceAnchoredVFXEntry(effect)) {
        await controller.applyFaceAnchoredVFX({
            effectId: runtimeEffectId,
            effectEntry: withRuntimeAvatarVFXId(effect, runtimeEffectId),
            logicalEffectId: effect.id
        });
        return true;
    }
    if (isTextureVFXEntry(effect)) {
        await controller.applyTextureVFX({
            effectId: runtimeEffectId,
            effectEntry: withRuntimeAvatarVFXId(effect, runtimeEffectId),
            logicalEffectId: effect.id
        });
        return true;
    }
    return false;
}
function withRuntimeAvatarVFXId(effect, appliedEffectId) {
    return {
        ...effect,
        id: appliedEffectId
    };
}


//# sourceURL=runtime.ts