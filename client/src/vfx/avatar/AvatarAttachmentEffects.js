import * as THREE from "three";
import { resolveHumanoidAnchorObject } from "./humanoidAnchors.js";
import { headSized, measureAvatarProportions } from "../particle/avatarProportions.js";
import { deriveAvatarVFXAnimationPreset, evaluateAvatarVFXAnimation, resolveAvatarVFXAnimationConfig } from "./animation.js";
import { applyFlipbookFrameToTexture, configureEffectBlend, createTextureFromImage, disposeObjectTree, isAnimatedEffect, resolveArtFrameSize, resolveFlipbookFrameUv } from "./effectArt.js";
import { createSilhouetteOverlay, isSilhouetteSource } from "./silhouetteOverlay.js";
import { buildRuntimePrimitiveBindings } from "./vrmEditorInspection.js";
import { planeImageCorners, quadManipulationPlacement } from "./manipulationPlacement.js";
export const MAX_ACTIVE_ATTACHMENT_EFFECTS = 4;
export const BODY_RENDER_ORDER = 950;
export const STICKER_RENDER_ORDER = 960;
const FALLBACK_AVATAR_HEIGHT = 1.6;
const scratchPosition = new THREE.Vector3();
const scratchScale = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchMatrix = new THREE.Matrix4();
const scratchRight = new THREE.Vector3();
const scratchUp = new THREE.Vector3();
const scratchHead = new THREE.Vector3();
export const ATTACHMENT_PLANE_NAME_PREFIX = "AvatarAttachmentVFX:";
export function measureAvatarHeight(scene) {
    if (!scene) return FALLBACK_AVATAR_HEIGHT;
    scene.updateMatrixWorld(true);
    const toScene = scene.matrixWorld.clone().invert();
    const bounds = new THREE.Box3();
    const box = new THREE.Box3();
    scene.traverse((object)=>{
        const mesh = object;
        if (!mesh.isMesh || !mesh.geometry) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const geometryBounds = mesh.geometry.boundingBox;
        if (!geometryBounds || geometryBounds.isEmpty()) return;
        box.copy(geometryBounds).applyMatrix4(scratchMatrix.multiplyMatrices(toScene, mesh.matrixWorld));
        bounds.union(box);
    });
    const height = bounds.isEmpty() ? 0 : bounds.max.y - bounds.min.y;
    return Number.isFinite(height) && height > 0.1 ? height : FALLBACK_AVATAR_HEIGHT;
}
export const HEAD_STICKER_REFERENCE_HEIGHT = 1.6;
function frontYaw(avatar) {
    return avatar.vrm?.meta?.metaVersion === "0" ? Math.PI : 0;
}
function billboard(plane, camera, position, scale, target, still = false) {
    camera.getWorldQuaternion(scratchQuaternion);
    scratchScale.setScalar(scale);
    plane.mesh.updateMatrix();
    target.compose(position, scratchQuaternion, scratchScale);
    if (!still) target.multiply(plane.animatedGroup.matrix);
    return target.multiply(plane.mesh.matrix);
}
const scratchCornerMatrix = new THREE.Matrix4();
function createPlane(args) {
    const { entry } = args;
    const frame = resolveArtFrameSize(args.art, entry.flipbook);
    if (!frame) return null;
    const height = args.height;
    const width = height * (frame.width / Math.max(1, frame.height));
    const texture = createTextureFromImage(args.art);
    applyFlipbookFrameToTexture(texture, entry.flipbook, 0);
    const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthTest: args.depthTest,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        opacity: entry.appearance.opacity
    });
    material.forceSinglePass = true;
    if (entry.appearance.tint) material.color.set(entry.appearance.tint);
    configureEffectBlend(material, entry.appearance.blend);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.name = `${ATTACHMENT_PLANE_NAME_PREFIX}${entry.id}`;
    mesh.rotation.z = entry.rotation;
    mesh.renderOrder = args.renderOrder;
    mesh.frustumCulled = false;
    const animatedGroup = new THREE.Group();
    animatedGroup.add(mesh);
    return {
        animatedGroup,
        mesh,
        material,
        texture,
        width,
        height
    };
}
function applyPlaneAnimation(plane, entry, state, intensity) {
    plane.animatedGroup.position.set(state.driftX * plane.width + state.offsetX, state.driftY * plane.height + state.offsetY, 0);
    plane.animatedGroup.rotation.z = state.rotationRadians;
    plane.animatedGroup.scale.setScalar(Math.max(0.0001, state.scale));
    plane.animatedGroup.updateMatrix();
    plane.material.opacity = clampUnit(entry.appearance.opacity * state.opacity * intensity);
    applyFlipbookFrameToTexture(plane.texture, entry.flipbook, state.frame);
}
function clampUnit(value) {
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}
function renderModeFor(entry) {
    if (entry.kind === "body") return "body_plane";
    if (entry.kind === "sticker") return "sticker_plane";
    return "silhouette_overlay";
}
export class AvatarAttachmentEffects {
    _avatar;
    _active = new Map();
    _avatarHeight;
    _materialOf;
    _nextOrder = 0;
    constructor(avatar, options = {}){
        this._avatar = avatar;
        this._avatarHeight = measureAvatarHeight(avatar.scene);
        this._materialOf = options.materialOf;
    }
    get avatarHeight() {
        return this._avatarHeight;
    }
    has(appliedEffectId) {
        return this._active.has(appliedEffectId);
    }
    get size() {
        return this._active.size;
    }
    apply(args) {
        const { entry } = args;
        const animationConfig = resolveAvatarVFXAnimationConfig(entry.animationConfig);
        const animationState = evaluateAvatarVFXAnimation({
            elapsedSec: 0,
            config: animationConfig,
            keyframes: entry.keyframes,
            flipbook: entry.flipbook
        });
        const built = this._build(entry, args.art);
        if ("warning" in built) return {
            ok: false,
            warning: built.warning
        };
        this.remove(args.appliedEffectId);
        const active = {
            appliedEffectId: args.appliedEffectId,
            effectId: args.effectId,
            entry,
            renderMode: renderModeFor(entry),
            target: built.target,
            appliedOrder: ++this._nextOrder,
            animationConfig,
            animationPreset: deriveAvatarVFXAnimationPreset(entry.animationConfig),
            animationState,
            hasOwnMotion: isAnimatedEffect(entry, animationConfig) || entry.kind === "silhouette" && (entry.scroll.x !== 0 || entry.scroll.y !== 0),
            elapsedSec: 0,
            intensity: args.intensity,
            plane: built.plane,
            silhouette: built.silhouette
        };
        this._active.set(args.appliedEffectId, active);
        this._applyState(active);
        const evicted = [];
        while(this._active.size > MAX_ACTIVE_ATTACHMENT_EFFECTS){
            const oldest = Array.from(this._active.values()).reduce((a, b)=>a.appliedOrder <= b.appliedOrder ? a : b);
            evicted.push(this._snapshotOf(oldest));
            this.remove(oldest.appliedEffectId);
        }
        return {
            ok: true,
            evicted
        };
    }
    remove(appliedEffectId) {
        const active = this._active.get(appliedEffectId);
        if (!active) return false;
        this._active.delete(appliedEffectId);
        if (active.plane) {
            active.plane.root.removeFromParent();
            disposeObjectTree(active.plane.root);
        }
        active.silhouette?.dispose();
        return true;
    }
    clear() {
        for (const appliedEffectId of Array.from(this._active.keys())){
            this.remove(appliedEffectId);
        }
    }
    setIntensity(appliedEffectId, intensity) {
        const active = this._active.get(appliedEffectId);
        if (!active) return false;
        if (active.intensity !== intensity) {
            active.intensity = intensity;
            this._applyState(active);
        }
        return true;
    }
    updateTransform(appliedEffectId, transform) {
        const active = this._active.get(appliedEffectId);
        const plane = active?.plane;
        if (!active || !plane) return false;
        const entry = active.entry;
        if (transform.kind === "body" && entry.kind === "body") {
            active.entry = {
                ...entry,
                offset: {
                    ...transform.offset
                },
                size: transform.size,
                rotation: transform.rotation
            };
            plane.anchor.position.set(transform.offset.x, transform.offset.y, transform.offset.z);
        } else if (transform.kind === "sticker" && entry.kind === "sticker") {
            active.entry = {
                ...entry,
                offset: {
                    ...transform.offset
                },
                size: transform.size,
                rotation: transform.rotation
            };
            plane.stickerOffset.x = transform.offset.x;
            plane.stickerOffset.y = transform.offset.y;
        } else {
            return false;
        }
        plane.mesh.rotation.z = transform.rotation;
        const height = Math.max(0.0001, transform.size);
        if (height !== plane.height) {
            const width = height * (plane.width / Math.max(0.0001, plane.height));
            plane.mesh.geometry.dispose();
            plane.mesh.geometry = new THREE.PlaneGeometry(width, height);
            plane.width = width;
            plane.height = height;
        }
        plane.mesh.updateMatrix();
        this._applyState(active);
        return true;
    }
    manipulationFrame(appliedEffectId, camera) {
        const active = this._active.get(appliedEffectId);
        const plane = active?.plane;
        if (!active || !plane || active.entry.kind === "silhouette") return null;
        const matrix = plane.worldMatrix(camera, scratchCornerMatrix, true);
        const placement = quadManipulationPlacement({
            label: active.entry.kind,
            mirrored: false,
            corners: planeImageCorners(plane.mesh.geometry, matrix),
            rotationSense: -1
        });
        if (active.entry.kind === "body") {
            plane.root.updateWorldMatrix(true, false);
            return {
                attachment: "body",
                placements: [
                    placement
                ],
                offsetSpace: plane.root.matrixWorld.clone(),
                surface: null,
                unitLength: null
            };
        }
        const scene = this._avatar.scene;
        scratchScale.setFromMatrixScale(scene?.matrixWorld ?? scratchCornerMatrix.identity());
        return {
            attachment: "sticker",
            placements: [
                placement
            ],
            offsetSpace: null,
            surface: null,
            unitLength: this._stickerUnit(active.entry.around) * scratchScale.y
        };
    }
    update(delta, advanceFrame) {
        for (const active of this._active.values()){
            if (!active.hasOwnMotion) continue;
            active.elapsedSec += delta;
            if (!advanceFrame) continue;
            active.animationState = evaluateAvatarVFXAnimation({
                elapsedSec: active.elapsedSec,
                config: active.animationConfig,
                keyframes: active.entry.keyframes,
                flipbook: active.entry.flipbook
            });
            this._applyState(active);
        }
    }
    snapshot() {
        return Array.from(this._active.values()).sort((left, right)=>left.appliedOrder - right.appliedOrder).map((active)=>this._snapshotOf(active));
    }
    _snapshotOf(active) {
        return {
            appliedEffectId: active.appliedEffectId,
            effectId: active.effectId,
            effectLabel: active.entry.label,
            attachmentKind: active.entry.kind,
            renderMode: active.renderMode,
            animationPreset: active.animationPreset,
            target: active.target
        };
    }
    _applyState(active) {
        const { entry, animationState: state } = active;
        if (active.plane && entry.kind !== "silhouette") {
            applyPlaneAnimation(active.plane, entry, state, active.intensity);
        }
        if (active.silhouette && entry.kind === "silhouette") {
            active.silhouette.setPatternState({
                offsetX: entry.scroll.x * active.elapsedSec + state.driftX + state.offsetX,
                offsetY: entry.scroll.y * active.elapsedSec + state.driftY + state.offsetY,
                rotation: state.rotationRadians,
                scale: state.scale,
                opacity: clampUnit(entry.appearance.opacity * state.opacity * active.intensity),
                frame: resolveFlipbookFrameUv(entry.flipbook, state.frame)
            });
        }
    }
    _bodyPlaneScale(bone) {
        const proportions = this._proportions;
        return bone === "head" ? headSized(proportions, proportions.bodyScale, proportions.headScale) : proportions.bodyScale;
    }
    _stickerUnit(around) {
        const proportions = this._proportions;
        return around === "head" ? headSized(proportions, this._avatarHeight, proportions.headScale * HEAD_STICKER_REFERENCE_HEIGHT) : this._avatarHeight;
    }
    get _proportions() {
        return measureAvatarProportions(this._avatar.vrm);
    }
    _build(entry, art) {
        const scene = this._avatar.scene;
        if (!scene) return {
            warning: "The avatar is not loaded."
        };
        if (entry.kind === "body") return this._buildBody(entry, art);
        if (entry.kind === "sticker") return this._buildSticker(entry, art);
        return this._buildSilhouette(entry, art);
    }
    _buildBody(entry, art) {
        const resolved = resolveHumanoidAnchorObject(this._avatar, entry.bone);
        if (!resolved) return {
            warning: "The avatar is not loaded."
        };
        const plane = createPlane({
            entry,
            art,
            height: entry.size,
            renderOrder: BODY_RENDER_ORDER,
            depthTest: true
        });
        if (!plane) return {
            warning: `Effect "${entry.label}" has no readable image size.`
        };
        const root = new THREE.Group();
        root.name = `AvatarBodyVFX:${entry.id}`;
        root.rotation.y = frontYaw(this._avatar);
        root.scale.setScalar(this._bodyPlaneScale(entry.bone));
        const anchor = new THREE.Group();
        anchor.position.set(entry.offset.x, entry.offset.y, entry.offset.z);
        root.add(anchor);
        anchor.add(plane.animatedGroup);
        const facesCamera = entry.facing === "camera";
        const state = {
            ...plane,
            root,
            anchor,
            stickerOffset: {
                x: 0,
                y: 0
            },
            worldMatrix: (camera, target, still = false)=>{
                anchor.updateWorldMatrix(true, false);
                if (!facesCamera) {
                    plane.mesh.updateMatrix();
                    target.copy(anchor.matrixWorld);
                    if (!still) target.multiply(plane.animatedGroup.matrix);
                    return target.multiply(plane.mesh.matrix);
                }
                scratchPosition.setFromMatrixPosition(anchor.matrixWorld);
                scratchScale.setFromMatrixScale(anchor.matrixWorld);
                return billboard(plane, camera, scratchPosition, scratchScale.y, target, still);
            }
        };
        if (facesCamera) {
            plane.mesh.onBeforeRender = (_renderer, _scene, camera)=>{
                scratchPosition.setFromMatrixPosition(anchor.matrixWorld);
                scratchScale.setFromMatrixScale(anchor.matrixWorld);
                billboard(plane, camera, scratchPosition, scratchScale.y, plane.mesh.matrixWorld);
            };
        }
        resolved.object.add(root);
        return {
            target: resolved.boneName ? resolved.fellBack ? `${entry.bone}→${resolved.boneName}` : resolved.boneName : "root",
            plane: state,
            silhouette: null
        };
    }
    _stickerRoot(around, target) {
        const head = resolveHumanoidAnchorObject(this._avatar, "head");
        if (head) {
            head.object.updateWorldMatrix(true, false);
            target.setFromMatrixPosition(head.object.matrixWorld);
        }
        if (around === "body") {
            const hips = resolveHumanoidAnchorObject(this._avatar, "hips");
            if (hips) {
                hips.object.updateWorldMatrix(true, false);
                scratchHead.setFromMatrixPosition(hips.object.matrixWorld);
                target.add(scratchHead).multiplyScalar(0.5);
            }
        }
        return target;
    }
    _buildSticker(entry, art) {
        const scene = this._avatar.scene;
        const plane = createPlane({
            entry,
            art,
            height: entry.size,
            renderOrder: STICKER_RENDER_ORDER,
            depthTest: false
        });
        if (!plane) return {
            warning: `Effect "${entry.label}" has no readable image size.`
        };
        const root = new THREE.Group();
        root.name = `AvatarStickerVFX:${entry.id}`;
        root.add(plane.animatedGroup);
        const stickerOffset = {
            ...entry.offset
        };
        const unit = this._stickerUnit(entry.around);
        const worldMatrix = (camera, target, still = false)=>{
            scratchScale.setFromMatrixScale(scene.matrixWorld);
            const height = unit * scratchScale.y;
            camera.getWorldQuaternion(scratchQuaternion);
            scratchRight.set(1, 0, 0).applyQuaternion(scratchQuaternion);
            scratchUp.set(0, 1, 0).applyQuaternion(scratchQuaternion);
            this._stickerRoot(entry.around, scratchPosition).addScaledVector(scratchRight, stickerOffset.x * height).addScaledVector(scratchUp, stickerOffset.y * height);
            return billboard(plane, camera, scratchPosition, height, target, still);
        };
        const state = {
            ...plane,
            root,
            anchor: root,
            stickerOffset,
            worldMatrix
        };
        plane.mesh.onBeforeRender = (_renderer, _scene, camera)=>{
            worldMatrix(camera, plane.mesh.matrixWorld);
        };
        scene.add(root);
        return {
            target: entry.around,
            plane: state,
            silhouette: null
        };
    }
    _buildSilhouette(entry, art) {
        const scene = this._avatar.scene;
        const sources = buildRuntimePrimitiveBindings(this._avatar).entries.map((binding)=>binding.object).filter((object)=>object instanceof THREE.Mesh && isSilhouetteSource(object, this._materialOf));
        if (!sources.length) return {
            warning: `Effect "${entry.label}" found no avatar surfaces to overlay.`
        };
        const hips = resolveHumanoidAnchorObject(this._avatar, "hips");
        const anchor = new THREE.Vector3();
        const silhouette = createSilhouetteOverlay({
            sources,
            materialOf: this._materialOf,
            art,
            entry,
            frame: ()=>{
                anchor.setFromMatrixPosition((hips?.object ?? scene).matrixWorld);
                scratchScale.setFromMatrixScale(scene.matrixWorld);
                return {
                    anchor,
                    height: this._avatarHeight * scratchScale.y
                };
            }
        });
        return {
            target: `${silhouette.meshes.length} primitives`,
            plane: null,
            silhouette
        };
    }
}


//# sourceURL=AvatarAttachmentEffects.ts