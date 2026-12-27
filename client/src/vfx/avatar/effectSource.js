import { parseAvatarEffectDefinition, parseAvatarEffectUse } from "./definition.js";
export function effectSourceEntry(effect, id = effect.contentId, override) {
    const context = {
        id,
        label: effect.name,
        description: effect.description || effect.name,
        assetPath: effect.imageUrl,
        ...effect.otherImageUrl ? {
            otherEyeAssetPath: effect.otherImageUrl
        } : {},
        ...effect.soundCueId ? {
            sound: {
                onApply: effect.soundCueId
            }
        } : {}
    };
    return override ? parseAvatarEffectUse(effect.definition, override, context, (alias)=>effect.soundCueIds && Object.hasOwn(effect.soundCueIds, alias) ? effect.soundCueIds[alias] : undefined) : parseAvatarEffectDefinition(effect.definition, context);
}


//# sourceURL=effectSource.ts