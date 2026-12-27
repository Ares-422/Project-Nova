import { getI18n } from "./i18nShim.js";
import { apiErrorLine, uncodedErrorText } from "./apiError.js";
function rawGuideLabel(label) {
    const name = label.replaceAll("-", " ");
    return name.charAt(0).toUpperCase() + name.slice(1);
}
export function eyeGuideLabel(label) {
    const t = getI18n().getFixedT(null, "effects");
    switch(label){
        case "left":
            return t("guides.labels.eyeLeft");
        case "right":
            return t("guides.labels.eyeRight");
        case "center":
            return t("guides.labels.eyeCenter");
        default:
            return rawGuideLabel(label);
    }
}
export function mouthGuideLabel() {
    const t = getI18n().getFixedT(null, "effects");
    return t("guides.labels.mouth");
}
export function anchoredGuideLabel(anchor, label) {
    const t = getI18n().getFixedT(null, "effects");
    if (anchor === "undereye") switch(label){
        case "left":
            return t("guides.labels.undereyeLeft");
        case "right":
            return t("guides.labels.undereyeRight");
        case "span":
            return t("guides.labels.undereyeSpan");
    }
    else switch(label){
        case "left":
            return t("guides.labels.blushLeft");
        case "right":
            return t("guides.labels.blushRight");
        case "span":
            return t("guides.labels.blushSpan");
    }
    return rawGuideLabel(label);
}
export function textureGuideLabel(iris, label) {
    const t = getI18n().getFixedT(null, "effects");
    if (!iris) return t("guides.labels.face");
    switch(label){
        case "left":
            return t("guides.labels.irisLeft");
        case "right":
            return t("guides.labels.irisRight");
        case "both":
            return t("guides.labels.irisBoth");
        default:
            return rawGuideLabel(label);
    }
}
export function boxGuideLabel(placement) {
    const t = getI18n().getFixedT(null, "effects");
    switch(placement){
        case "forehead-left":
            return t("guides.labels.foreheadLeft");
        case "forehead-middle":
            return t("guides.labels.foreheadMiddle");
        case "forehead-right":
            return t("guides.labels.foreheadRight");
        case "top-left":
            return t("guides.labels.topLeft");
        case "top-middle":
            return t("guides.labels.topMiddle");
        case "top-right":
            return t("guides.labels.topRight");
        case "top-edge-left-corner":
            return t("guides.labels.topEdgeLeftCorner");
        case "top-edge-left":
            return t("guides.labels.topEdgeLeft");
        case "top-edge-middle":
            return t("guides.labels.topEdgeMiddle");
        case "top-edge-right":
            return t("guides.labels.topEdgeRight");
        case "top-edge-right-corner":
            return t("guides.labels.topEdgeRightCorner");
        default:
            return rawGuideLabel(placement);
    }
}
export function flattenGuideLabel(region, side) {
    const t = getI18n().getFixedT(null, "effects");
    switch(region){
        case "sample":
            return t("guides.labels.skinSample");
        case "mouth":
            return t("guides.labels.flattenMouth");
        case "eye":
            return side === "left" ? t("guides.labels.flattenEyeLeft") : side === "right" ? t("guides.labels.flattenEyeRight") : t("guides.labels.flattenEye");
    }
}
export function unnamedMaterialName() {
    const t = getI18n().getFixedT(null, "effects");
    return t("guides.selectedMaterial");
}
export function placementGuideMessage(message) {
    const t = getI18n().getFixedT(null, "effects");
    switch(message){
        case "noMaterialTarget":
            return t("guides.messages.noMaterialTarget");
        case "landmarksUnavailable":
            return t("guides.messages.landmarksUnavailable");
        case "hoverAnchorUnavailable":
            return t("guides.messages.hoverAnchorUnavailable");
        case "textureAnchorsUnavailable":
            return t("guides.messages.textureAnchorsUnavailable");
        case "estimatedAnchor":
            return t("guides.messages.estimatedAnchor");
        case "liveAnchorUnavailable":
            return t("guides.messages.liveAnchorUnavailable");
        case "estimatedFlatten":
            return t("guides.messages.estimatedFlatten");
        case "noTextureSurface":
            return t("guides.messages.noTextureSurface");
    }
}
export function materialTargetMessage(materials) {
    const t = getI18n().getFixedT(null, "effects");
    return t("guides.messages.target", {
        materials
    });
}
export function placementWarningMessage(warning) {
    const t = getI18n().getFixedT(null, "effects");
    return apiErrorLine(uncodedErrorText(warning, t("guides.messages.anchorWarning")));
}


//# sourceURL=placementGuideText.ts