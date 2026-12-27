import * as THREE from "three";
import { addAvatarIssue } from "./issues.js";
import { createFaceVertexFilter, findFaceSkinRegion, resolveAvatarFacePartEntries } from "./faceParts.js";
import { collectPrimitiveData, readVertexPosition, resolvePrimitiveVertexRange, UnionFind } from "./avatarPrimitiveUtils.js";
import { baseTextureOf, TextureUvMapping } from "./textureUvMapping.js";
import { buildRuntimePrimitiveBindings } from "./vrmEditorInspection.js";
import { createLogger } from "./log.js";
const logger = createLogger("AvatarFaceLandmarks");
const EPSILON = 1e-6;
const HAIR_SEARCH_X_PADDING_RATIO = 0.15;
const HAIR_SEARCH_Y_PADDING_RATIO = 0.35;
const HAIR_CLEARANCE_MARGIN_MIN = 0.003;
const HAIR_CLEARANCE_MARGIN_DEPTH_RATIO = 0.04;
const HAIR_COARSE_SAMPLE_LIMIT = 256;
const MAX_RETAINED_HAIR_BINDINGS = 12;
const TEXTURE_DIRECTION_MIN_CORRELATION = 0.3;
function toVectorSnapshot(value) {
    return {
        x: value.x,
        y: value.y,
        z: value.z
    };
}
function toBoundsSnapshot(box) {
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    return {
        min: toVectorSnapshot(box.min),
        max: toVectorSnapshot(box.max),
        size: toVectorSnapshot(size),
        center: toVectorSnapshot(center)
    };
}
function clampBoxCoordinate(value) {
    if (!Number.isFinite(value)) return 0.5;
    return Math.min(1, Math.max(0, value));
}
function normalizePointWithinBounds(point, bounds) {
    const size = new THREE.Vector3();
    bounds.getSize(size);
    return {
        u: Math.abs(size.x) <= EPSILON ? 0.5 : clampBoxCoordinate((point.x - bounds.min.x) / size.x),
        v: Math.abs(size.y) <= EPSILON ? 0.5 : clampBoxCoordinate((point.y - bounds.min.y) / size.y),
        w: Math.abs(size.z) <= EPSILON ? 0.5 : clampBoxCoordinate((point.z - bounds.min.z) / size.z)
    };
}
function computeCentroid(points) {
    const centroid = new THREE.Vector3();
    if (points.length === 0) return centroid;
    points.forEach((point)=>{
        centroid.add(point);
    });
    return centroid.multiplyScalar(1 / points.length);
}
function createBoxFromPoints(points) {
    if (points.length === 0) return null;
    const box = new THREE.Box3();
    let hasPoint = false;
    points.forEach((point)=>{
        if (!hasPoint) {
            box.min.copy(point);
            box.max.copy(point);
            hasPoint = true;
        } else {
            box.expandByPoint(point);
        }
    });
    return hasPoint ? box : null;
}
function cloneWorldPoint(anchorObject, localPoint) {
    if (!anchorObject) return null;
    anchorObject.updateWorldMatrix(true, false);
    const point = localPoint.clone();
    anchorObject.localToWorld(point);
    return toVectorSnapshot(point);
}
function createEmptySnapshot(warnings = [], issues = []) {
    return {
        status: "unavailable",
        warnings,
        issues,
        anchorName: null,
        anchorType: null,
        faceBindingKey: null,
        faceMaterialName: null,
        faceBoundsLocal: null,
        frontZLocal: null,
        boxHoverClearanceLocal: null,
        boxHoverFrontZLocal: null,
        eyes: {
            left: null,
            right: null
        }
    };
}
export class AvatarFaceLandmarks {
    _avatar;
    _anchorObject = null;
    _faceBounds = null;
    _faceBindingKey = null;
    _faceMaterialName = null;
    _frontZLocal = null;
    _boxHoverClearanceLocal = null;
    _boxHoverFrontZLocal = null;
    _eyes = {
        left: null,
        right: null
    };
    _warnings = [];
    _issues = [];
    _snapshot = createEmptySnapshot();
    _isDisposed = false;
    constructor(avatar){
        this._avatar = avatar;
        this._build();
    }
    getAnchorObject() {
        return this._anchorObject;
    }
    getFaceBoundsBox() {
        return this._faceBounds?.clone() ?? null;
    }
    getSnapshot() {
        if (!this._faceBounds) {
            return this._snapshot;
        }
        return {
            status: "ready",
            warnings: [
                ...this._warnings
            ],
            issues: [
                ...this._issues
            ],
            anchorName: this._anchorObject?.name?.trim() || null,
            anchorType: this._anchorObject?.type ?? null,
            faceBindingKey: this._faceBindingKey,
            faceMaterialName: this._faceMaterialName,
            faceBoundsLocal: toBoundsSnapshot(this._faceBounds),
            frontZLocal: this._frontZLocal,
            boxHoverClearanceLocal: this._boxHoverClearanceLocal ?? 0,
            boxHoverFrontZLocal: this._boxHoverFrontZLocal ?? this._frontZLocal,
            eyes: {
                left: this._serializeEyeLandmark(this._eyes.left),
                right: this._serializeEyeLandmark(this._eyes.right)
            }
        };
    }
    dispose() {
        if (this._isDisposed) return;
        this._isDisposed = true;
        this._anchorObject = null;
        this._faceBounds = null;
        this._faceBindingKey = null;
        this._faceMaterialName = null;
        this._frontZLocal = null;
        this._boxHoverClearanceLocal = null;
        this._boxHoverFrontZLocal = null;
        this._eyes = {
            left: null,
            right: null
        };
        this._warnings = [];
        this._issues = [];
        this._snapshot = createEmptySnapshot();
    }
    _warn(issue, message) {
        this._warnings.push(message);
        addAvatarIssue(this._issues, issue);
    }
    _serializeEyeLandmark(eye) {
        if (!eye) return null;
        return {
            bindingKey: eye.bindingKey,
            materialName: eye.materialName,
            vertexCount: eye.vertexCount,
            boundsLocal: toBoundsSnapshot(eye.bounds),
            centerLocal: toVectorSnapshot(eye.center),
            centerWorld: cloneWorldPoint(this._anchorObject, eye.center),
            projectedFrontLocal: toVectorSnapshot(eye.projectedFront),
            projectedFrontWorld: cloneWorldPoint(this._anchorObject, eye.projectedFront),
            normalizedBoxCoord: eye.normalizedBoxCoord,
            projectedBoxCoord: eye.projectedBoxCoord,
            textureRect: eye.textureRect,
            ...eye.textureMirrored ? {
                textureMirrored: true
            } : {},
            ...eye.estimate ? {
                estimate: eye.estimate
            } : {},
            ...eye.surfaceFrontZ !== undefined ? {
                surfaceFrontZLocal: eye.surfaceFrontZ
            } : {}
        };
    }
    _build() {
        const runtimeResult = buildRuntimePrimitiveBindings(this._avatar);
        this._warnings = [
            ...runtimeResult.warnings
        ];
        const parts = resolveAvatarFacePartEntries(this._avatar, runtimeResult.entries);
        const faceBinding = parts.face;
        const eyeBindings = Array.from(new Set([
            ...parts.leftEyes,
            ...parts.rightEyes
        ]));
        const anchorObject = this._resolveAnchorObject(faceBinding?.object ?? eyeBindings[0]?.object ?? null);
        this._anchorObject = anchorObject;
        if (!faceBinding || !anchorObject) {
            if (!faceBinding) {
                this._warn({
                    code: "landmarks_face_skin_missing"
                }, "No face skin part was detected on this avatar.");
            }
            if (!anchorObject) {
                this._warn({
                    code: "landmarks_anchor_missing"
                }, "No anchor object was available for face landmarks.");
            }
            this._snapshot = createEmptySnapshot([
                ...this._warnings
            ], [
                ...this._issues
            ]);
            return;
        }
        const faceBounds = parts.faces.reduce((union, face)=>{
            const bounds = computePrimitiveBoundsInAnchorSpace({
                avatar: this._avatar,
                binding: face,
                anchorObject
            });
            if (!bounds) return union;
            return union ? union.union(bounds) : bounds;
        }, null);
        if (!faceBounds) {
            this._warn({
                code: "landmarks_face_bounds_failed",
                params: {
                    binding: faceBinding.bindingKey
                }
            }, `Unable to compute face bounds for ${faceBinding.bindingKey}.`);
            this._snapshot = createEmptySnapshot([
                ...this._warnings
            ], [
                ...this._issues
            ]);
            return;
        }
        this._faceBounds = faceBounds;
        this._faceBindingKey = faceBinding.bindingKey;
        this._faceMaterialName = faceBinding.materialName;
        const frontZLocal = resolveFaceFrontZ({
            avatar: this._avatar,
            faceBounds
        });
        this._frontZLocal = frontZLocal;
        this._boxHoverClearanceLocal = 0;
        this._boxHoverFrontZLocal = this._frontZLocal;
        const leftSign = resolveVRMSpecVersion(this._avatar) === "0" ? -1 : 1;
        const islandsByBinding = new Map(eyeBindings.map((binding)=>[
                binding.bindingKey,
                extractPrimitiveIslandsInAnchorSpace({
                    avatar: this._avatar,
                    binding,
                    anchorObject,
                    leftSign
                })
            ]));
        const eyeIslands = Array.from(islandsByBinding.values()).flat();
        const leftKeys = new Set(parts.leftEyes.map((entry)=>entry.bindingKey));
        const rightKeys = new Set(parts.rightEyes.map((entry)=>entry.bindingKey));
        if (eyeIslands.length > 0) {
            this._eyes = this._assignEyes({
                anchorObject,
                faceBounds,
                frontZLocal: this._frontZLocal,
                islands: eyeIslands,
                isLeft: (island)=>leftKeys.has(island.bindingKey),
                isRight: (island)=>rightKeys.has(island.bindingKey)
            });
        }
        const estimate = (side)=>this._eyes[side] ?? this._estimateEye({
                side,
                entries: runtimeResult.entries,
                faceBounds,
                frontZLocal,
                leftSign
            });
        this._eyes = {
            left: estimate("left"),
            right: estimate("right")
        };
        if (eyeIslands.length === 0 && !this._eyes.left && !this._eyes.right) {
            this._warn({
                code: "landmarks_eyes_missing"
            }, "No eye iris landmark islands were derived from the current bindings.");
        }
        const boxHoverFront = resolveBoxHoverFrontClearance({
            avatar: this._avatar,
            anchorObject,
            hairBindings: parts.hair,
            faceBounds,
            frontZLocal: this._frontZLocal,
            eyes: this._eyes
        });
        this._boxHoverClearanceLocal = boxHoverFront.offsetLocal;
        this._boxHoverFrontZLocal = boxHoverFront.frontZLocal;
        this._snapshot = this.getSnapshot();
        logger.info("Init", "Resolved face landmarks", {
            faceBindingKey: this._faceBindingKey,
            faceMaterialName: this._faceMaterialName,
            eyeIslandCount: eyeIslands.length,
            hasLeftEye: Boolean(this._eyes.left),
            hasRightEye: Boolean(this._eyes.right),
            boxHoverClearanceLocal: this._boxHoverClearanceLocal,
            boxHoverFrontZLocal: this._boxHoverFrontZLocal
        });
    }
    _assignEyes(args) {
        const leftEyeNode = this._avatar.vrm?.humanoid?.getNormalizedBoneNode("leftEye") ?? null;
        const rightEyeNode = this._avatar.vrm?.humanoid?.getNormalizedBoneNode("rightEye") ?? null;
        const leftEyePoint = leftEyeNode ? getObjectPositionInAnchorSpace(leftEyeNode, args.anchorObject) : null;
        const rightEyePoint = rightEyeNode ? getObjectPositionInAnchorSpace(rightEyeNode, args.anchorObject) : null;
        const eyeSpacing = leftEyePoint && rightEyePoint ? Math.abs(leftEyePoint.x - rightEyePoint.x) : Infinity;
        const narrow = args.islands.filter((island)=>island.bounds.max.x - island.bounds.min.x < eyeSpacing);
        const plausible = narrow.length > 0 ? narrow : args.islands;
        const candidates = [
            ...plausible
        ].sort((a, b)=>b.vertexCount - a.vertexCount).slice(0, Math.max(2, Math.min(6, plausible.length)));
        const leftCandidates = candidates.filter(args.isLeft);
        const rightCandidates = candidates.filter(args.isRight);
        let leftIsland = null;
        let rightIsland = null;
        if (candidates.length === 1) {
            const loneIsland = candidates[0];
            const canBeLeft = args.isLeft(loneIsland);
            const canBeRight = args.isRight(loneIsland);
            if (canBeLeft !== canBeRight) {
                leftIsland = canBeLeft ? loneIsland : null;
                rightIsland = canBeRight ? loneIsland : null;
            } else if (leftEyePoint && rightEyePoint) {
                const leftDistance = loneIsland.center.distanceToSquared(leftEyePoint);
                const rightDistance = loneIsland.center.distanceToSquared(rightEyePoint);
                if (leftDistance <= rightDistance) {
                    leftIsland = loneIsland;
                } else {
                    rightIsland = loneIsland;
                }
            } else {
                leftIsland = loneIsland;
            }
        } else if (leftEyePoint && rightEyePoint) {
            let bestPair = null;
            for (const leftCandidate of leftCandidates){
                for (const rightCandidate of rightCandidates){
                    if (leftCandidate === rightCandidate) continue;
                    const score = leftCandidate.center.distanceToSquared(leftEyePoint) + rightCandidate.center.distanceToSquared(rightEyePoint);
                    if (!bestPair || score < bestPair.score) {
                        bestPair = {
                            left: leftCandidate,
                            right: rightCandidate,
                            score
                        };
                    }
                }
            }
            leftIsland = bestPair?.left ?? null;
            rightIsland = bestPair?.right ?? null;
        } else {
            const byX = (a, b)=>a.center.x - b.center.x;
            leftIsland = [
                ...leftCandidates
            ].sort(byX)[0] ?? null;
            rightIsland = [
                ...rightCandidates
            ].sort(byX).reverse().find((island)=>island !== leftIsland) ?? null;
        }
        const landmarkOf = (island)=>{
            if (!island) return null;
            const art = irisArtIsland(island, plausible);
            return createEyeLandmarkFromIsland({
                ...island,
                textureRect: art.textureRect,
                textureMirrored: art.textureMirrored
            }, args.faceBounds, args.frontZLocal);
        };
        return {
            left: landmarkOf(leftIsland),
            right: landmarkOf(rightIsland)
        };
    }
    _estimateEye(args) {
        const map = this._avatar.facePartMap;
        const part = map?.parts[`eye_${args.side}`];
        const estimate = map?.eyeEstimates?.[args.side];
        if (part?.source !== "estimated" || !part.estimate || !estimate) {
            return null;
        }
        const face = args.entries.find((entry)=>entry.bindingKey === estimate.bindingKey);
        if (!face) return null;
        const island = {
            bindingKey: face.bindingKey,
            materialName: face.materialName,
            vertexCount: estimate.region?.vertices.length ?? 0,
            bounds: new THREE.Box3().setFromCenterAndSize(estimate.center, new THREE.Vector3(estimate.width, estimate.height, 0)),
            center: estimate.center.clone(),
            ...estimatedTextureLayout(face, estimate, args.leftSign)
        };
        return {
            ...createEyeLandmarkFromIsland(island, args.faceBounds, args.frontZLocal),
            estimate: part.estimate,
            ...estimate.surfaceFront !== undefined ? {
                surfaceFrontZ: estimate.surfaceFront
            } : {}
        };
    }
    _resolveAnchorObject(preferredObject) {
        return this._avatar.vrm?.humanoid?.getNormalizedBoneNode("head") ?? preferredObject ?? this._avatar.scene;
    }
}
function createEyeLandmarkFromIsland(island, faceBounds, frontZLocal) {
    const projectedFront = island.center.clone();
    projectedFront.z = frontZLocal;
    return {
        bindingKey: island.bindingKey,
        materialName: island.materialName,
        vertexCount: island.vertexCount,
        bounds: island.bounds.clone(),
        center: island.center.clone(),
        projectedFront,
        normalizedBoxCoord: normalizePointWithinBounds(island.center, faceBounds),
        projectedBoxCoord: normalizePointWithinBounds(projectedFront, faceBounds),
        textureRect: island.textureRect,
        textureMirrored: island.textureMirrored
    };
}
function estimatedTextureLayout(face, estimate, leftSign) {
    const uv = face.object.geometry.getAttribute("uv");
    const region = estimate.region;
    if (!region || !(uv instanceof THREE.BufferAttribute)) {
        return {
            textureRect: null,
            textureMirrored: false
        };
    }
    return measureTextureLayout({
        uv,
        mapping: TextureUvMapping.of(baseTextureOf(face.object)),
        vertexIndices: region.vertices,
        pointsByIndex: new Map(region.vertices.map((vertex, at)=>[
                vertex,
                region.points[at]
            ])),
        leftSign
    });
}
function resolveFaceFrontZ(args) {
    const specVersion = resolveVRMSpecVersion(args.avatar);
    if (specVersion === "0") {
        return args.faceBounds.min.z;
    }
    return args.faceBounds.max.z;
}
function resolveVRMSpecVersion(avatar) {
    const runtimeMetaVersion = avatar.vrm?.meta?.metaVersion;
    if (runtimeMetaVersion === "0" || runtimeMetaVersion === "1") {
        return runtimeMetaVersion;
    }
    const extensions = avatar.sourceGltf?.parser.json.extensions;
    if (extensions && typeof extensions === "object") {
        const extensionRecord = extensions;
        if (extensionRecord.VRMC_vrm) return "1";
        if (extensionRecord.VRM) return "0";
    }
    return "unknown";
}
function getObjectPositionInAnchorSpace(object, anchorObject) {
    object.updateWorldMatrix(true, false);
    anchorObject.updateWorldMatrix(true, false);
    const point = new THREE.Vector3();
    object.getWorldPosition(point);
    anchorObject.worldToLocal(point);
    return point;
}
export function resolveFrontAxisSign(args) {
    const { faceBounds, frontZLocal } = args;
    const distanceToMin = Math.abs(frontZLocal - faceBounds.min.z);
    const distanceToMax = Math.abs(frontZLocal - faceBounds.max.z);
    return distanceToMin <= distanceToMax ? -1 : 1;
}
function resolveHairSearchWindow(args) {
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    args.faceBounds.getSize(size);
    args.faceBounds.getCenter(center);
    const eyeYValues = [
        args.eyes.left?.projectedFront.y,
        args.eyes.right?.projectedFront.y
    ].filter((value)=>typeof value === "number" && Number.isFinite(value));
    const eyeLineY = eyeYValues.length > 0 ? eyeYValues.reduce((sum, value)=>sum + value, 0) / eyeYValues.length : center.y;
    return {
        minX: args.faceBounds.min.x - size.x * HAIR_SEARCH_X_PADDING_RATIO,
        maxX: args.faceBounds.max.x + size.x * HAIR_SEARCH_X_PADDING_RATIO,
        minY: eyeLineY,
        maxY: args.faceBounds.max.y + size.y * HAIR_SEARCH_Y_PADDING_RATIO
    };
}
function isPointWithinHairSearchWindow(point, searchWindow) {
    return point.x >= searchWindow.minX && point.x <= searchWindow.maxX && point.y >= searchWindow.minY && point.y <= searchWindow.maxY;
}
function preparePrimitiveVertexScan(args) {
    const geometry = args.binding.object.geometry;
    if (!(geometry instanceof THREE.BufferGeometry)) {
        return null;
    }
    const position = geometry.getAttribute("position");
    if (!(position instanceof THREE.BufferAttribute) || position.itemSize < 3) {
        return null;
    }
    const index = geometry.getIndex();
    const range = resolvePrimitiveVertexRange(args.avatar, args.binding);
    const start = Math.max(0, range?.start ?? 0);
    const totalCount = index ? index.count : position.count;
    const maxCount = totalCount - start;
    const count = range?.count === null || range?.count === undefined ? maxCount : Math.max(0, Math.min(range.count, maxCount));
    if (count <= 0) {
        return null;
    }
    const meshObject = args.binding.object;
    meshObject.updateWorldMatrix(true, false);
    args.anchorObject.updateWorldMatrix(true, false);
    return {
        anchorObject: args.anchorObject,
        meshObject,
        position,
        index,
        start,
        count
    };
}
function readVertexPositionInAnchorSpace(args) {
    readVertexPosition(args.meshObject, args.position, args.vertexIndex, args.target);
    args.meshObject.localToWorld(args.target);
    args.anchorObject.worldToLocal(args.target);
    return args.target;
}
function samplePrimitiveFrontInWindow(args) {
    const prepared = preparePrimitiveVertexScan(args);
    if (!prepared) {
        return null;
    }
    const sampleCount = Math.min(args.sampleLimit, prepared.count);
    if (sampleCount <= 0) {
        return null;
    }
    const point = new THREE.Vector3();
    let pointCount = 0;
    let maxSignedFront = -Infinity;
    for(let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1){
        const offset = Math.min(prepared.count - 1, Math.floor(sampleIndex * prepared.count / sampleCount));
        const sourceIndex = prepared.start + offset;
        const vertexIndex = prepared.index ? prepared.index.getX(sourceIndex) : sourceIndex;
        readVertexPositionInAnchorSpace({
            anchorObject: prepared.anchorObject,
            meshObject: prepared.meshObject,
            position: prepared.position,
            vertexIndex,
            target: point
        });
        if (!isPointWithinHairSearchWindow(point, args.searchWindow)) {
            continue;
        }
        pointCount += 1;
        maxSignedFront = Math.max(maxSignedFront, point.z * args.frontSign);
    }
    return pointCount > 0 ? {
        maxSignedFront,
        pointCount
    } : null;
}
function computePrimitiveMaxFrontInWindow(args) {
    const prepared = preparePrimitiveVertexScan(args);
    if (!prepared) {
        return null;
    }
    const seenVertexIndices = prepared.index ? new Set() : null;
    const point = new THREE.Vector3();
    let hasPoint = false;
    let maxSignedFront = -Infinity;
    for(let offset = 0; offset < prepared.count; offset += 1){
        const sourceIndex = prepared.start + offset;
        const vertexIndex = prepared.index ? prepared.index.getX(sourceIndex) : sourceIndex;
        if (seenVertexIndices) {
            if (seenVertexIndices.has(vertexIndex)) {
                continue;
            }
            seenVertexIndices.add(vertexIndex);
        }
        readVertexPositionInAnchorSpace({
            anchorObject: prepared.anchorObject,
            meshObject: prepared.meshObject,
            position: prepared.position,
            vertexIndex,
            target: point
        });
        if (!isPointWithinHairSearchWindow(point, args.searchWindow)) {
            continue;
        }
        hasPoint = true;
        maxSignedFront = Math.max(maxSignedFront, point.z * args.frontSign);
    }
    return hasPoint ? maxSignedFront : null;
}
function resolveBoxHoverFrontClearance(args) {
    const frontSign = resolveFrontAxisSign({
        faceBounds: args.faceBounds,
        frontZLocal: args.frontZLocal
    });
    const faceFrontSigned = args.frontZLocal * frontSign;
    const searchWindow = resolveHairSearchWindow({
        faceBounds: args.faceBounds,
        eyes: args.eyes
    });
    const hairBindings = args.hairBindings;
    if (hairBindings.length === 0) {
        return {
            offsetLocal: 0,
            frontZLocal: args.frontZLocal
        };
    }
    const retainedBindings = hairBindings.map((binding)=>{
        const sample = samplePrimitiveFrontInWindow({
            avatar: args.avatar,
            binding,
            anchorObject: args.anchorObject,
            searchWindow,
            frontSign,
            sampleLimit: HAIR_COARSE_SAMPLE_LIMIT
        });
        if (!sample) {
            return null;
        }
        return {
            binding,
            maxSignedFront: sample.maxSignedFront
        };
    }).filter((value)=>value !== null).sort((a, b)=>b.maxSignedFront - a.maxSignedFront).slice(0, MAX_RETAINED_HAIR_BINDINGS);
    if (retainedBindings.length === 0) {
        return {
            offsetLocal: 0,
            frontZLocal: args.frontZLocal
        };
    }
    let hairFrontSigned = faceFrontSigned;
    let foundHairFront = false;
    retainedBindings.forEach(({ binding })=>{
        const maxSignedFront = computePrimitiveMaxFrontInWindow({
            avatar: args.avatar,
            binding,
            anchorObject: args.anchorObject,
            searchWindow,
            frontSign
        });
        if (maxSignedFront === null) {
            return;
        }
        hairFrontSigned = Math.max(hairFrontSigned, maxSignedFront);
        foundHairFront = true;
    });
    if (!foundHairFront) {
        return {
            offsetLocal: 0,
            frontZLocal: args.frontZLocal
        };
    }
    const clearance = Math.max(0, hairFrontSigned - faceFrontSigned);
    if (clearance <= EPSILON) {
        return {
            offsetLocal: 0,
            frontZLocal: args.frontZLocal
        };
    }
    const faceDepth = Math.max(EPSILON, args.faceBounds.max.z - args.faceBounds.min.z);
    const margin = Math.max(HAIR_CLEARANCE_MARGIN_MIN, faceDepth * HAIR_CLEARANCE_MARGIN_DEPTH_RATIO);
    const offsetLocal = clearance + margin;
    return {
        offsetLocal,
        frontZLocal: args.frontZLocal + frontSign * offsetLocal
    };
}
function extractPrimitiveIslandsInAnchorSpace(args) {
    const primitiveData = collectPrimitiveData({
        avatar: args.avatar,
        binding: args.binding,
        anchorObject: args.anchorObject
    });
    if (!primitiveData) return [];
    const uv = args.binding.object.geometry.getAttribute("uv");
    const mapping = TextureUvMapping.of(baseTextureOf(args.binding.object));
    const textureLayoutOf = (vertexIndices)=>uv instanceof THREE.BufferAttribute ? measureTextureLayout({
            uv,
            mapping,
            vertexIndices,
            pointsByIndex: primitiveData.pointsByIndex,
            leftSign: args.leftSign
        }) : {
            textureRect: null,
            textureMirrored: false
        };
    if (!primitiveData.indexed) {
        const points = primitiveData.orderedPoints;
        const bounds = createBoxFromPoints(points);
        if (!bounds) return [];
        return [
            {
                bindingKey: args.binding.bindingKey,
                materialName: args.binding.materialName,
                vertexCount: points.length,
                bounds,
                center: computeCentroid(points),
                ...textureLayoutOf(primitiveData.uniqueVertexIndices)
            }
        ];
    }
    const unionFind = new UnionFind();
    primitiveData.uniqueVertexIndices.forEach((vertexIndex)=>{
        unionFind.add(vertexIndex);
    });
    for(let offset = 0; offset + 2 < primitiveData.orderedVertexIndices.length;){
        const a = primitiveData.orderedVertexIndices[offset];
        const b = primitiveData.orderedVertexIndices[offset + 1];
        const c = primitiveData.orderedVertexIndices[offset + 2];
        unionFind.union(a, b);
        unionFind.union(b, c);
        unionFind.union(a, c);
        offset += 3;
    }
    const components = new Map();
    primitiveData.uniqueVertexIndices.forEach((vertexIndex)=>{
        const root = unionFind.find(vertexIndex);
        const members = components.get(root) ?? [];
        members.push(vertexIndex);
        components.set(root, members);
    });
    const islands = Array.from(components.values()).map((componentVertexIndices)=>{
        const points = componentVertexIndices.map((vertexIndex)=>primitiveData.pointsByIndex.get(vertexIndex) ?? null).filter((value)=>value !== null);
        const bounds = createBoxFromPoints(points);
        if (!bounds) return null;
        return {
            bindingKey: args.binding.bindingKey,
            materialName: args.binding.materialName,
            vertexCount: points.length,
            bounds,
            center: computeCentroid(points),
            ...textureLayoutOf(componentVertexIndices)
        };
    }).filter((value)=>value !== null);
    return islands.sort((a, b)=>b.vertexCount - a.vertexCount);
}
function irisArtIsland(eye, islands) {
    let best = eye;
    for (const island of islands){
        const rect = island.textureRect;
        const size = island.bounds.getSize(new THREE.Vector3());
        const eyeSize = eye.bounds.getSize(new THREE.Vector3());
        if (!rect || island.bindingKey !== eye.bindingKey || island.center.x < eye.bounds.min.x || island.center.x > eye.bounds.max.x || island.center.y < eye.bounds.min.y || island.center.y > eye.bounds.max.y || size.x < eyeSize.x * 0.5 || size.y < eyeSize.y * 0.5) {
            continue;
        }
        const bestRect = best.textureRect;
        if (!bestRect || rect.width * rect.height > bestRect.width * bestRect.height) {
            best = island;
        }
    }
    return best;
}
function measureTextureLayout(args) {
    const { uv, mapping, vertexIndices } = args;
    if (vertexIndices.length === 0) {
        return {
            textureRect: null,
            textureMirrored: false
        };
    }
    const raw = new THREE.Box2();
    for (const vertexIndex of vertexIndices){
        raw.expandByPoint(new THREE.Vector2(uv.getX(vertexIndex), uv.getY(vertexIndex)));
    }
    const reference = raw.getCenter(new THREE.Vector2());
    let minU = Infinity;
    let minV = Infinity;
    let maxU = -Infinity;
    let maxV = -Infinity;
    let count = 0;
    let sumX = 0;
    let sumL = 0;
    let sumXX = 0;
    let sumLL = 0;
    let sumXL = 0;
    for (const vertexIndex of vertexIndices){
        const { x: u, y: v } = mapping.toImage({
            x: uv.getX(vertexIndex),
            y: uv.getY(vertexIndex)
        }, reference);
        minU = Math.min(minU, u);
        minV = Math.min(minV, v);
        maxU = Math.max(maxU, u);
        maxV = Math.max(maxV, v);
        const point = args.pointsByIndex.get(vertexIndex);
        if (!point) continue;
        const left = point.x * args.leftSign;
        count += 1;
        sumX += u;
        sumL += left;
        sumXX += u * u;
        sumLL += left * left;
        sumXL += u * left;
    }
    const covariance = sumXL / count - sumX / count * (sumL / count);
    const spread = Math.sqrt(Math.max(0, sumXX / count - (sumX / count) ** 2) * Math.max(0, sumLL / count - (sumL / count) ** 2));
    return {
        textureRect: {
            x: minU,
            y: minV,
            width: maxU - minU,
            height: maxV - minV
        },
        textureMirrored: count > 2 && spread > 0 && covariance / spread < -TEXTURE_DIRECTION_MIN_CORRELATION
    };
}
function computePrimitiveBoundsInAnchorSpace(args) {
    const primitiveData = collectPrimitiveData(args);
    if (!primitiveData) return null;
    const keep = args.avatar.vrm ? createFaceVertexFilter(args.avatar.vrm, args.binding.object, findFaceSkinRegion(args.avatar.facePartMap, args.binding.bindingKey)) : null;
    if (!keep) return createBoxFromPoints(primitiveData.orderedPoints);
    const points = primitiveData.uniqueVertexIndices.filter(keep).map((vertex)=>primitiveData.pointsByIndex.get(vertex)).filter((point)=>point !== undefined);
    return createBoxFromPoints(points.length > 0 ? points : primitiveData.orderedPoints);
}


//# sourceURL=AvatarFaceLandmarks.ts