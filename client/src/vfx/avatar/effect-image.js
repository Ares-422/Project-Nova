import { assertAvatarEffectImageDimensions } from "./effect-image-limits.js";
const pendingEffectImages = new Map();
export async function loadEffectImage(assetPath) {
    const pending = pendingEffectImages.get(assetPath);
    if (pending) {
        return pending;
    }
    const image = new Image();
    const task = new Promise((resolve, reject)=>{
        image.decoding = "async";
        image.onload = ()=>{
            if (typeof image.naturalWidth === "number") {
                try {
                    assertAvatarEffectImageDimensions({
                        width: image.naturalWidth,
                        height: image.naturalHeight
                    });
                } catch  {
                    reject(new Error(`VFX asset "${assetPath}" exceeds the image size limit.`));
                    return;
                }
            }
            resolve(image);
        };
        image.onerror = ()=>reject(new Error(`Failed to load VFX asset "${assetPath}".`));
        image.src = assetPath;
    }).finally(()=>{
        pendingEffectImages.delete(assetPath);
        image.onload = null;
        image.onerror = null;
    });
    pendingEffectImages.set(assetPath, task);
    return task;
}


//# sourceURL=effect-image.ts