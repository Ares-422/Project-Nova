import * as THREE from "three";
import { addAvatarIssue } from "./issues.js";
import { createBoneClassifier } from "./boneClasses.js";
import { buildRuntimePrimitiveBindings } from "./vrmEditorInspection.js";
import { readVertexPosition, resolvePrimitiveVertexRange, UnionFind } from "./avatarPrimitiveUtils.js";
import { matchAvatarTargetRole, resolveEyeIrisTargetBindings, resolveFaceTargetBinding } from "./avatarRuntimeTargeting.js";
import { findFaceIslandTriangles } from "./faceIsland.js";
import { resolveAvatarVFXModelProfile } from "./profiles.js";
import { isAttachmentVFXEntry, isEyeHoverVFXEntry, isTextureVFXEntry } from "./types.js";
export const AVATAR_FACE_PARTS_SCHEMA = "animama/avatar-face-parts/1";
export const AVATAR_FACE_PART_ROLES = [
    "face_skin",
    "eye_left",
    "eye_right",
    "eye_highlight",
    "eyeline",
    "eyelash",
    "hair"
];
export const AVATAR_FACE_PART_LABELS = {
    face_skin: "face skin",
    eye_left: "left eye",
    eye_right: "right eye",
    eye_highlight: "eye highlight",
    eyeline: "eye line",
    eyelash: "eyelash",
    hair: "hair"
};
const HEAD_SKINNED_MIN_SHARE = 0.9;
const MAJORITY_SHARE = 0.5;
const BODY_SKIN_SHARE = 0.35;
const WHOLE_BODY_FACE_CONFIDENCE = 0.6;
const SINGLE_EYE_SHARE = 0.8;
const HAIR_MIN_SPRING_SHARE = 0.1;
const HIGHLIGHT_MAX_AREA_RATIO = 0.5;
const BLINK_MOVED_MIN_SHARE = 0.8;
const BLINK_DISPLACEMENT_MIN_RATIO = 0.5;
const LID_EDGE_DETAIL_MIN_RATIO = 0.1;
const EYE_DETAIL_MAX_AREA_RATIO = 0.25;
const EYE_WINDOW_HALF_WIDTH = 3;
const EYE_WINDOW_HALF_HEIGHT = 2.5;
const MOVED_EPSILON = 1e-4;
const EYE_REGION_MARGIN = 0.25;
const EYE_LAYER_MAX_DEPTH = 0.15;
const BLINK_REGION_MIN_SHARE = 0.5;
const LASH_LINE_MIN_SHARE = 0.9;
const EYE_ESTIMATE_CONFIDENCE = {
    blink: 0.5,
    eye_bone: 0.4
};
const BLINK_IRIS_WIDTH_SHARE = 0.55;
const BLINK_IRIS_HEIGHT_SHARE = 0.67;
const BONE_IRIS_FACE_WIDTH_SHARE = 0.14;
const ESTIMATED_EYE_MIN_SPACING_SHARE = 0.3;
const EYE_BONE_MIN_SIDE_SHARE = 0.1;
const EYE_BONE_MIN_HEIGHT_SHARE = 0.25;
const FACE_FRONT_DEPTH_SHARE = 0.5;
const LOOK_AT_EXPRESSIONS = [
    "lookLeft",
    "lookRight",
    "lookUp",
    "lookDown"
];
const HAIR_NAME_PATTERN = /hair|bang|fringe/i;
function report(context, issue, message) {
    context.diagnostics.push(message);
    addAvatarIssue(context.issues, issue);
}
export function detectAvatarFaceParts(vrm, gltf, options = {}) {
    const useNames = options.names ?? true;
    const entries = buildRuntimePrimitiveBindings({
        scene: vrm.scene,
        sourceGltf: gltf
    }).entries;
    const anchor = vrm.humanoid?.getNormalizedBoneNode("head") ?? vrm.scene;
    const context = {
        vrm,
        gltf,
        entries,
        anchor,
        frontSign: vrm.meta?.metaVersion === "0" ? -1 : 1,
        diagnostics: [],
        issues: [],
        points: new Map()
    };
    const signals = detectFromSignals(context);
    const names = useNames ? detectFromNames(context, options) : null;
    const parts = {};
    for (const role of AVATAR_FACE_PART_ROLES){
        const fromSignals = signals.parts[role];
        if (fromSignals && (fromSignals.bindings.length > 0 || (fromSignals.regions?.length ?? 0) > 0)) {
            parts[role] = {
                role,
                source: "signals",
                ...fromSignals
            };
            continue;
        }
        const fromNames = names?.[role] ?? [];
        parts[role] = fromNames.length > 0 ? {
            role,
            bindings: fromNames,
            source: "names",
            confidence: 0.5
        } : {
            role,
            bindings: [],
            source: "missing",
            confidence: 0
        };
    }
    applyCorrections(context, parts, options);
    keepFaceSkinToHead(context, parts);
    const eyeEstimates = estimateMissingEyes(context, parts);
    return {
        parts,
        eyeWhite: signals.eyeWhite,
        diagnostics: context.diagnostics,
        issues: context.issues,
        ...Object.keys(eyeEstimates).length > 0 ? {
            eyeEstimates
        } : {}
    };
}
export function isFacePartEdited(part) {
    if (part.source !== "corrected") return false;
    const detected = new Set(part.detected?.bindings ?? []);
    return part.bindings.length !== detected.size || part.bindings.some((key)=>!detected.has(key));
}
const TARGET_ROLE_PARTS = [
    [
        "eye_highlight",
        [
            "eye_highlight"
        ]
    ],
    [
        "eyeline",
        [
            "eyeline"
        ]
    ],
    [
        "eyelash",
        [
            "eyelash"
        ]
    ],
    [
        "eye_iris",
        [
            "eye_left",
            "eye_right"
        ]
    ],
    [
        "face_skin",
        [
            "face_skin"
        ]
    ]
];
export function resolveFacePartTargetRoles(map, bindingKey) {
    if (!map) return [];
    const held = TARGET_ROLE_PARTS.filter(([, roles])=>roles.some((role)=>map.parts[role].bindings.includes(bindingKey)));
    const edited = held.filter(([, roles])=>roles.some((role)=>isFacePartEdited(map.parts[role])));
    return [
        ...edited,
        ...held.filter((entry)=>!edited.includes(entry))
    ].map(([target])=>target);
}
export function resolveFacePartTargetRole(map, bindingKey) {
    return resolveFacePartTargetRoles(map, bindingKey)[0] ?? null;
}
export function selectFacePartEntries(map, roles, entries) {
    if (!map) return [];
    const keys = new Set(roles.flatMap((role)=>map.parts[role].bindings));
    return entries.filter((entry)=>keys.has(entry.bindingKey));
}
export function findMissingFacePart(map, effect) {
    const missing = (role)=>map.parts[role].bindings.length === 0;
    if (isAttachmentVFXEntry(effect)) return null;
    if (isTextureVFXEntry(effect)) {
        if (effect.targetRole === "eye_iris") {
            return missing("eye_left") && missing("eye_right") ? "eye_left" : null;
        }
        return missing(effect.targetRole) ? effect.targetRole : null;
    }
    if (missing("face_skin")) return "face_skin";
    if (isEyeHoverVFXEntry(effect)) {
        const sides = effect.side && !effect.requiresMirror ? [
            effect.side === "left" ? "eye_left" : "eye_right"
        ] : [
            "eye_left",
            "eye_right"
        ];
        return sides.find((role)=>missing(role) && map.parts[role].source !== "estimated") ?? null;
    }
    return null;
}
export function hasEstimatedEyes(map) {
    return map !== null && [
        "eye_left",
        "eye_right"
    ].some((role)=>map.parts[role].source === "estimated");
}
export function resolveAvatarFacePartEntries(avatar, entries) {
    const map = avatar.facePartMap;
    if (map) {
        const faces = selectFacePartEntries(map, [
            "face_skin"
        ], entries);
        return {
            face: faces[0] ?? null,
            faces,
            leftEyes: selectFacePartEntries(map, [
                "eye_left"
            ], entries),
            rightEyes: selectFacePartEntries(map, [
                "eye_right"
            ], entries),
            hair: selectFacePartEntries(map, [
                "hair"
            ], entries)
        };
    }
    const source = {
        sourceKey: avatar.sourceKey,
        sourceUrl: avatar.sourceUrl
    };
    const irises = resolveEyeIrisTargetBindings({
        ...source,
        entries
    });
    const face = resolveFaceTargetBinding({
        ...source,
        entries
    });
    return {
        face,
        faces: face ? [
            face
        ] : [],
        leftEyes: irises,
        rightEyes: irises,
        hair: avatar.sourceGltf ? resolveNamedHairBindings(avatar.sourceGltf, entries) : []
    };
}
export function createFaceVertexFilter(vrm, mesh, region = null) {
    if (region) {
        const index = mesh.geometry.getIndex();
        const vertices = new Set();
        for (const triangle of region.triangles){
            for(let corner = 0; corner < 3; corner += 1){
                const at = triangle * 3 + corner;
                vertices.add(index ? index.getX(at) : at);
            }
        }
        return (vertex)=>vertices.has(vertex);
    }
    const classify = createBoneClassifier(vrm);
    if (measureSkinShares(mesh, classify).head >= HEAD_SKINNED_MIN_SHARE) {
        return null;
    }
    const head = measureVertexClassShares(mesh, classify, "head");
    return (vertex)=>(head[vertex] ?? 0) >= MAJORITY_SHARE;
}
export function findFaceSkinRegion(map, bindingKey) {
    return map?.parts.face_skin.regions?.find((region)=>region.bindingKey === bindingKey) ?? null;
}
export function hasEyeDetailGeometry(map) {
    return [
        "eyeline",
        "eyelash"
    ].some((role)=>map.parts[role].bindings.length > 0 || (map.parts[role].regions?.length ?? 0) > 0);
}
export function measureEyelidBounds(vrm, mesh, anchor) {
    const lids = measureLidBoxes({
        anchor,
        points: new Map(),
        frontSign: vrm.meta?.metaVersion === "0" ? -1 : 1
    }, mesh, collectMorphBinds(vrm, "blink"));
    return {
        left: lids.left.isEmpty() ? null : lids.left,
        right: lids.right.isEmpty() ? null : lids.right
    };
}
function measureLidBoxes(context, mesh, blink) {
    const lids = {
        left: new THREE.Box3(),
        right: new THREE.Box3()
    };
    const binds = (blink.get(mesh) ?? []).map((index)=>({
            index,
            weight: 1
        }));
    forEachMorphDelta(context, mesh, binds, (_vertex, point, delta)=>{
        const lid = lids[point.x * context.frontSign >= 0 ? "left" : "right"];
        lid.expandByPoint(point);
        lid.expandByPoint(delta.clone().add(point));
    });
    return lids;
}
function forEachMorphDelta(context, mesh, binds, visit) {
    const targets = mesh.geometry.morphAttributes.position ?? [];
    if (binds.length === 0) return;
    const points = anchorSpacePoints(context, mesh);
    context.anchor.updateWorldMatrix(true, false);
    const toAnchor = new THREE.Matrix3().setFromMatrix4(context.anchor.matrixWorld.clone().invert().multiply(composeWorldMatrix(mesh)));
    const delta = new THREE.Vector3();
    const step = new THREE.Vector3();
    points.forEach((point, vertex)=>{
        delta.set(0, 0, 0);
        for (const { index, weight } of binds){
            const target = targets[index];
            if (!target || vertex >= target.count) continue;
            delta.addScaledVector(step.set(target.getX(vertex), target.getY(vertex), target.getZ(vertex)), weight);
        }
        if (delta.length() <= MOVED_EPSILON) return;
        visit(vertex, point, delta.applyMatrix3(toAnchor));
    });
}
function collectPlayingMorphBinds(vrm, expressionName, primitive) {
    const expression = vrm.expressionManager?.getExpression(expressionName);
    const binds = [];
    for (const bind of expression?.binds ?? []){
        const morph = bind;
        const weight = typeof morph.weight === "number" ? morph.weight : 1;
        if (Array.isArray(morph.primitives) && morph.primitives.includes(primitive) && typeof morph.index === "number" && weight > 0) {
            binds.push({
                index: morph.index,
                weight
            });
        }
    }
    return binds;
}
function measureBlinkRegions(context, mesh, binds) {
    const moved = {
        left: [],
        right: []
    };
    forEachMorphDelta(context, mesh, binds, (vertex, point, delta)=>{
        moved[point.x * context.frontSign >= 0 ? "left" : "right"].push({
            vertex,
            point,
            delta: delta.clone()
        });
    });
    const regionOf = (side)=>{
        let farthest = 0;
        for (const { delta } of side)farthest = Math.max(farthest, delta.length());
        const core = side.filter(({ delta })=>delta.length() >= farthest * BLINK_REGION_MIN_SHARE);
        if (farthest <= MOVED_EPSILON || core.length === 0) return null;
        const kept = keepMainBlinkPiece(mesh, core);
        const bounds = new THREE.Box3();
        const center = new THREE.Vector3();
        let weight = 0;
        let lashLineTop = -Infinity;
        for (const { point, delta } of kept){
            bounds.expandByPoint(point);
            bounds.expandByPoint(point.clone().add(delta));
            const distance = delta.length();
            center.addScaledVector(point.clone().addScaledVector(delta, 0.5), distance);
            weight += distance;
            if (distance >= farthest * LASH_LINE_MIN_SHARE) {
                lashLineTop = Math.max(lashLineTop, point.y);
            }
        }
        return {
            vertices: kept.map(({ vertex })=>vertex),
            points: kept.map(({ point })=>point),
            bounds,
            center: center.multiplyScalar(1 / weight),
            lashLineTop
        };
    };
    return {
        left: regionOf(moved.left),
        right: regionOf(moved.right)
    };
}
function keepMainBlinkPiece(mesh, core) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex();
    const weld = createPositionWeld(position);
    const inCore = new Set(core.map(({ vertex })=>vertex));
    const pieces = new UnionFind();
    const count = index ? index.count : position.count;
    const corner = (at)=>index ? index.getX(at) : at;
    for(let at = 0; at + 2 < count; at += 3){
        const corners = [
            corner(at),
            corner(at + 1),
            corner(at + 2)
        ].filter((vertex)=>inCore.has(vertex)).map(weld);
        for(let other = 1; other < corners.length; other += 1){
            pieces.union(corners[0], corners[other]);
        }
    }
    const byPiece = new Map();
    for (const member of core){
        const root = pieces.find(weld(member.vertex));
        let piece = byPiece.get(root);
        if (!piece) {
            piece = {
                members: [],
                extent: new THREE.Box2()
            };
            byPiece.set(root, piece);
        }
        piece.members.push(member);
        const { point, delta } = member;
        piece.extent.expandByPoint(new THREE.Vector2(point.x, point.y));
        piece.extent.expandByPoint(new THREE.Vector2(point.x + delta.x, point.y + delta.y));
    }
    const all = [
        ...byPiece.values()
    ];
    const main = all.reduce((best, piece)=>piece.members.length > best.members.length ? piece : best);
    return all.filter((piece)=>piece === main || piece.extent.intersectsBox(main.extent)).flatMap((piece)=>piece.members);
}
function estimateMissingEyes(context, parts) {
    const estimates = {};
    const sides = [
        "left",
        "right"
    ].filter((side)=>parts[`eye_${side}`].source === "missing");
    const face = selectFacePartEntries({
        parts
    }, [
        "face_skin"
    ], context.entries)[0];
    if (sides.length === 0 || !face) return estimates;
    const regions = measureBlinkRegions(context, face.object, collectPlayingMorphBinds(context.vrm, "blink", face.object));
    let surface;
    for (const side of sides){
        const region = regions[side];
        let estimate = "blink";
        let geometry = null;
        if (region) {
            const size = region.bounds.getSize(new THREE.Vector3());
            geometry = {
                bindingKey: face.bindingKey,
                center: region.center,
                width: size.x * BLINK_IRIS_WIDTH_SHARE,
                height: size.y * BLINK_IRIS_HEIGHT_SHARE,
                region: {
                    vertices: region.vertices,
                    points: region.points
                },
                surfaceFront: context.frontSign > 0 ? region.bounds.max.z : region.bounds.min.z
            };
        } else {
            estimate = "eye_bone";
            surface ??= measureFaceSurface(context, face, findFaceSkinRegion({
                parts
            }, face.bindingKey));
            geometry = surface && estimateEyeFromBone(context, side, face, surface);
        }
        if (!geometry) continue;
        const role = `eye_${side}`;
        parts[role] = {
            role,
            bindings: [],
            source: "estimated",
            estimate,
            confidence: EYE_ESTIMATE_CONFIDENCE[estimate]
        };
        estimates[side] = geometry;
    }
    const left = estimates.left;
    const right = estimates.right;
    if (left && right) {
        const least = Math.abs(left.center.x - right.center.x) * ESTIMATED_EYE_MIN_SPACING_SHARE;
        for (const eye of [
            left,
            right
        ]){
            eye.width = Math.max(eye.width, least);
            eye.height = Math.max(eye.height, least);
        }
    }
    const placed = [
        left,
        right
    ].filter((eye)=>eye !== undefined);
    if (placed.length > 0) {
        surface ??= measureFaceSurface(context, face, findFaceSkinRegion({
            parts
        }, face.bindingKey));
        if (surface) {
            for (const eye of placed){
                eye.surfaceFront = measureSurfaceFront(context, surface, eye);
            }
        }
    }
    return estimates;
}
function measureSurfaceFront(context, surface, eye) {
    let front = eye.surfaceFront === undefined ? -Infinity : eye.surfaceFront * context.frontSign;
    for (const dx of [
        -1,
        0,
        1
    ]){
        for (const dy of [
            -1,
            0,
            1
        ]){
            const point = new THREE.Vector3(eye.center.x + dx * eye.width, eye.center.y + dy * eye.height, eye.center.z);
            const z = projectOntoFaceFront(context, surface, point).z;
            front = Math.max(front, z * context.frontSign);
        }
    }
    return front * context.frontSign;
}
function measureFaceSurface(context, face, region) {
    const mesh = face.object;
    const points = anchorSpacePoints(context, mesh);
    const all = readPrimitiveTriangles(context, face);
    const inRegion = region ? new Set(region.triangles) : null;
    const corners = [];
    all.triangles.forEach((triangle, at)=>{
        if (inRegion && !inRegion.has(triangle)) return;
        corners.push(...all.corners.slice(at * 3, at * 3 + 3));
    });
    const keep = createFaceVertexFilter(context.vrm, mesh, region) ?? (()=>true);
    const bounds = new THREE.Box3();
    for (const vertex of corners){
        if (keep(vertex) && points[vertex]) bounds.expandByPoint(points[vertex]);
    }
    if (bounds.isEmpty()) {
        for (const vertex of corners){
            if (points[vertex]) bounds.expandByPoint(points[vertex]);
        }
    }
    if (bounds.isEmpty()) return null;
    return {
        mesh,
        points,
        corners,
        bounds,
        front: context.frontSign > 0 ? bounds.max.z : bounds.min.z
    };
}
function estimateEyeFromBone(context, side, face, surface) {
    const node = context.vrm.humanoid?.getNormalizedBoneNode(side === "left" ? "leftEye" : "rightEye");
    if (!node) return null;
    context.anchor.updateWorldMatrix(true, false);
    const bone = context.anchor.worldToLocal(node.getWorldPosition(new THREE.Vector3()));
    const { bounds } = surface;
    const width = bounds.max.x - bounds.min.x;
    const height = bounds.max.y - bounds.min.y;
    const outward = bone.x * context.frontSign * (side === "left" ? 1 : -1);
    if (outward < width * EYE_BONE_MIN_SIDE_SHARE || bone.x < bounds.min.x || bone.x > bounds.max.x || bone.y < bounds.min.y + height * EYE_BONE_MIN_HEIGHT_SHARE || bone.y > bounds.max.y) {
        return null;
    }
    const iris = width * BONE_IRIS_FACE_WIDTH_SHARE;
    return {
        bindingKey: face.bindingKey,
        center: projectOntoFaceFront(context, surface, bone),
        width: iris,
        height: iris
    };
}
function projectOntoFaceFront(context, surface, point) {
    const { points, corners, bounds } = surface;
    const sign = context.frontSign;
    const depth = bounds.max.z - bounds.min.z;
    const winding = composeWorldMatrix(surface.mesh).determinant() < 0 ? -1 : 1;
    const target = new THREE.Vector3(point.x, point.y, 0);
    const flat = new THREE.Triangle();
    const closest = new THREE.Vector3();
    const barycoord = new THREE.Vector3();
    const edge = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const search = (facing)=>{
        let front = null;
        let nearest = {
            distanceSq: Infinity,
            z: null
        };
        for(let at = 0; at + 2 < corners.length; at += 3){
            const a = points[corners[at]];
            const b = points[corners[at + 1]];
            const c = points[corners[at + 2]];
            if (!a || !b || !c) continue;
            const centreZ = (a.z + b.z + c.z) / 3;
            if ((surface.front - centreZ) * sign > depth * FACE_FRONT_DEPTH_SHARE) {
                continue;
            }
            if (facing) {
                normal.subVectors(b, a).cross(edge.subVectors(c, a));
                if (normal.z * sign * winding <= 0) continue;
            }
            flat.a.set(a.x, a.y, 0);
            flat.b.set(b.x, b.y, 0);
            flat.c.set(c.x, c.y, 0);
            flat.closestPointToPoint(target, closest);
            const distanceSq = closest.distanceToSquared(target);
            const covers = distanceSq <= 1e-12;
            if (!covers && distanceSq >= nearest.distanceSq) continue;
            if (!flat.getBarycoord(closest, barycoord)) continue;
            const z = a.z * barycoord.x + b.z * barycoord.y + c.z * barycoord.z;
            if (!covers) nearest = {
                distanceSq,
                z
            };
            else if (front === null || z * sign > front * sign) front = z;
        }
        return front ?? nearest.z;
    };
    const z = search(true) ?? search(false) ?? surface.front;
    return new THREE.Vector3(point.x, point.y, z);
}
function detectFromSignals(context) {
    const { vrm, entries } = context;
    const classify = createBoneClassifier(vrm);
    const candidates = entries.map((entry)=>({
            entry,
            shares: measureSkinShares(entry.object, classify)
        }));
    const parts = {};
    const geometry = new Map();
    const measure = (entry, window)=>{
        if (!window) {
            const cached = geometry.get(entry);
            if (cached) return cached;
        }
        const result = measurePrimitive(context, entry.object, window ?? null);
        if (!window) geometry.set(entry, result);
        return result;
    };
    const lookAtIrises = findLookAtTextureEntries(context);
    const eyeBone = candidates.filter((candidate)=>candidate.shares.eye_left + candidate.shares.eye_right >= MAJORITY_SHARE);
    const shareOf = (entry)=>candidates.find((candidate)=>candidate.entry === entry)?.shares ?? null;
    const sideOf = (entry)=>{
        const shares = shareOf(entry);
        const eyeTotal = shares ? shares.eye_left + shares.eye_right : 0;
        if (!shares || eyeTotal === 0) return "both";
        const leftShare = shares.eye_left / eyeTotal;
        if (leftShare >= SINGLE_EYE_SHARE) return "left";
        if (leftShare <= 1 - SINGLE_EYE_SHARE) return "right";
        return "both";
    };
    const eyeEntries = unique([
        ...lookAtIrises,
        ...eyeBone.map((candidate)=>candidate.entry)
    ]);
    const perSide = eyeEntries.some((entry)=>sideOf(entry) === "left") && eyeEntries.some((entry)=>sideOf(entry) === "right");
    const groups = perSide ? [
        "left",
        "right",
        "both"
    ].map((side)=>eyeEntries.filter((entry)=>sideOf(entry) === side)) : [
        eyeEntries
    ];
    const classified = groups.filter((group)=>group.length > 0).map((group)=>classifyEyePrimitives(group, lookAtIrises.filter((entry)=>group.includes(entry)), measure));
    let eyeParts = mergeEyeGroups(classified);
    const assignEyes = (found, sideOfIris, confidence)=>{
        const left = [];
        const right = [];
        for (const iris of found.iris){
            const side = sideOfIris(iris);
            if (side !== "right") left.push(iris.bindingKey);
            if (side !== "left") right.push(iris.bindingKey);
        }
        if (left.length) parts.eye_left = {
            bindings: unique(left),
            confidence
        };
        if (right.length) parts.eye_right = {
            bindings: unique(right),
            confidence
        };
        if (found.highlight.length) {
            parts.eye_highlight = {
                bindings: found.highlight.map((entry)=>entry.bindingKey),
                confidence: 0.8
            };
        }
    };
    assignEyes(eyeParts, sideOf, lookAtIrises.length > 0 ? 0.95 : eyeParts.confidence);
    const eyeKeys = new Set([
        ...eyeBone.map((candidate)=>candidate.entry),
        ...lookAtIrises
    ].map((entry)=>entry.bindingKey));
    const blink = collectMorphBinds(vrm, "blink");
    const aa = collectMorphBinds(vrm, "aa");
    const reportExpressionsMissing = ()=>report(context, {
            code: "face_parts_expressions_missing"
        }, "The VRM's blink or aa expression moves no mesh (it is missing or only switches materials), and no MMD, ARKit or VRChat shapes stand in for it; face skin and eye details cannot be found from expressions.");
    const blinkOnly = blink.size > 0 && aa.size === 0;
    if (blink.size === 0) reportExpressionsMissing();
    const faceMeshCandidates = candidates.filter((candidate)=>blink.has(candidate.entry.object) && (blinkOnly || aa.has(candidate.entry.object)) && !eyeKeys.has(candidate.entry.bindingKey));
    const window = resolveEyeWindow(context, eyeParts.iris, measure);
    const headSkinned = faceMeshCandidates.filter((candidate)=>candidate.shares.head >= HEAD_SKINNED_MIN_SHARE).map((candidate)=>{
        const metrics = measure(candidate.entry, window ?? undefined);
        return {
            entry: candidate.entry,
            score: window ? metrics.eyeWindowArea : metrics.area
        };
    }).filter((candidate)=>candidate.score > 0).sort((a, b)=>b.score - a.score);
    const partlyHead = faceMeshCandidates.filter((candidate)=>!holdsBody(candidate.shares) && candidate.shares.head < HEAD_SKINNED_MIN_SHARE && candidate.shares.spring_head < HAIR_MIN_SPRING_SHARE && measureMorphDisplacement(candidate.entry.object, blink).max > 0).map((candidate)=>{
        const metrics = measurePrimitive(context, candidate.entry.object, window, measureVertexClassShares(candidate.entry.object, classify, "head"));
        return {
            entry: candidate.entry,
            score: window ? metrics.weightedEyeWindowArea : metrics.weightedArea
        };
    }).filter((candidate)=>candidate.score > 0).sort((a, b)=>b.score - a.score);
    const faceCandidates = partlyHead[0] && partlyHead[0].score > (headSkinned[0]?.score ?? 0) ? [
        ...partlyHead,
        ...headSkinned
    ].sort((a, b)=>b.score - a.score) : headSkinned;
    let faceSkin = faceCandidates[0]?.entry ?? null;
    let headRegion = null;
    if (faceSkin) {
        const runnerUp = faceCandidates[1]?.score ?? 0;
        const clear = faceCandidates[0].score >= runnerUp * 2;
        parts.face_skin = {
            bindings: [
                faceSkin.bindingKey
            ],
            confidence: (window ? 0.9 : 0.7) * (clear ? 1 : 0.7)
        };
    } else {
        const wholeBody = detectWholeBodyFace(context, {
            candidates: faceMeshCandidates,
            classify,
            window,
            blink,
            aa
        });
        if (wholeBody) {
            faceSkin = wholeBody.entry;
            headRegion = wholeBody.region;
            parts.face_skin = {
                bindings: [
                    faceSkin.bindingKey
                ],
                regions: [
                    {
                        bindingKey: faceSkin.bindingKey,
                        triangles: headRegion.triangles
                    }
                ],
                confidence: WHOLE_BODY_FACE_CONFIDENCE * (wholeBody.clear ? 1 : 0.7)
            };
        }
    }
    if (blinkOnly && !faceSkin) reportExpressionsMissing();
    let detailWindow = window;
    if (eyeEntries.length === 0 && faceSkin) {
        const found = detectEyesFromBlink(context, {
            faceSkin,
            candidates,
            blink,
            measure
        });
        if (found) {
            eyeParts = found.eyeParts;
            assignEyes(found.eyeParts, found.sideOf, 0.6);
            for (const entry of [
                ...found.eyeParts.iris,
                ...found.eyeParts.white,
                ...found.eyeParts.highlight
            ]){
                eyeKeys.add(entry.bindingKey);
            }
            detailWindow = resolveEyeWindow(context, found.eyeParts.iris, measure);
        }
    }
    if (faceSkin) {
        const reference = measureMorphDisplacement(faceSkin.object, blink);
        const faceArea = headRegion?.area ?? measure(faceSkin).area;
        const details = faceMeshCandidates.filter((candidate)=>candidate.entry !== faceSkin).filter((candidate)=>{
            const displacement = measureMorphDisplacement(candidate.entry.object, blink);
            const metrics = measure(candidate.entry);
            return reference.max > 0 && displacement.movedShare >= BLINK_MOVED_MIN_SHARE && displacement.max >= reference.max * BLINK_DISPLACEMENT_MIN_RATIO && metrics.area <= faceArea * EYE_DETAIL_MAX_AREA_RATIO && (!detailWindow || isInsideWindow(metrics.center, detailWindow));
        }).map((candidate)=>({
                entry: candidate.entry,
                area: measure(candidate.entry).area
            })).sort((a, b)=>b.area - a.area);
        if (details[0]) {
            parts.eyeline = {
                bindings: [
                    details[0].entry.bindingKey
                ],
                confidence: details.length > 1 ? 0.6 : 0.7
            };
        }
        if (details.length > 1) {
            parts.eyelash = {
                bindings: details.slice(1).map((detail)=>detail.entry.bindingKey),
                confidence: 0.6
            };
        }
        const regions = findEyeDetailRegions(context, {
            entries: unique([
                faceSkin,
                ...eyeParts.iris,
                ...eyeParts.white
            ]),
            blink,
            referenceMax: reference.max,
            faceArea,
            window: detailWindow,
            lidSweeps: measureLidSweeps(context, faceSkin.object)
        });
        if (regions.length > 0) {
            const lines = parts.eyeline ? [] : [
                "left",
                "right"
            ].flatMap((side)=>{
                const largest = regions.filter((region)=>region.side === side && !region.lidEdge).sort((a, b)=>b.area - a.area)[0];
                return largest ? [
                    largest
                ] : [];
            });
            const lashes = regions.filter((region)=>!lines.includes(region));
            if (lines.length > 0) {
                parts.eyeline = {
                    bindings: [],
                    regions: groupRegionsByBinding(lines),
                    confidence: 0.5
                };
            }
            if (lashes.length > 0) {
                parts.eyelash = {
                    bindings: parts.eyelash?.bindings ?? [],
                    regions: groupRegionsByBinding(lashes),
                    confidence: parts.eyelash?.confidence ?? 0.5
                };
            }
        }
    }
    const faceMeshObjects = new Set(faceMeshCandidates.map((candidate)=>candidate.entry.object));
    const hair = candidates.filter((candidate)=>!faceMeshObjects.has(candidate.entry.object) && !eyeKeys.has(candidate.entry.bindingKey) && candidate.shares.head + candidate.shares.spring_head >= HEAD_SKINNED_MIN_SHARE && candidate.shares.spring_head >= HAIR_MIN_SPRING_SHARE);
    if (hair.length) {
        parts.hair = {
            bindings: hair.map((candidate)=>candidate.entry.bindingKey),
            confidence: 0.8
        };
    }
    return {
        parts,
        eyeWhite: eyeParts.white.map((entry)=>entry.bindingKey)
    };
}
function mergeEyeGroups(groups) {
    return {
        iris: groups.flatMap((group)=>group.iris),
        white: groups.flatMap((group)=>group.white),
        highlight: groups.flatMap((group)=>group.highlight),
        confidence: Math.min(1, ...groups.map((group)=>group.confidence))
    };
}
function detectEyesFromBlink(context, args) {
    const lids = measureLidBoxes(context, args.faceSkin.object, args.blink);
    if (lids.left.isEmpty() || lids.right.isEmpty()) return null;
    const region = lids.left.clone().union(lids.right);
    const regionSize = region.getSize(new THREE.Vector3());
    const maxDepth = regionSize.x * EYE_LAYER_MAX_DEPTH;
    const sign = context.frontSign;
    const behind = (points, corners, lid)=>{
        const front = Math.max(lid.min.z * sign, lid.max.z * sign) - maxDepth;
        for(let at = 0; at + 2 < corners.length; at += 3){
            const triangle = [
                0,
                1,
                2
            ].map((corner)=>points[corners[at + corner]]);
            if (triangle.some((point)=>!point)) continue;
            const xs = triangle.map((point)=>point.x);
            const ys = triangle.map((point)=>point.y);
            if (Math.max(...xs) >= lid.min.x && Math.min(...xs) <= lid.max.x && Math.max(...ys) >= lid.min.y && Math.min(...ys) <= lid.max.y && Math.max(...triangle.map((point)=>point.z * sign)) >= front) {
                return true;
            }
        }
        return false;
    };
    region.expandByVector(regionSize.multiplyScalar(EYE_REGION_MARGIN));
    const within = (box)=>box.min.x >= region.min.x && box.max.x <= region.max.x && box.min.y >= region.min.y && box.max.y <= region.max.y;
    const sides = new Map();
    for (const { entry, shares } of args.candidates){
        if (entry === args.faceSkin) continue;
        if (shares.head + shares.eye_left + shares.eye_right < HEAD_SKINNED_MIN_SHARE) {
            continue;
        }
        if (shares.spring_head >= HAIR_MIN_SPRING_SHARE) continue;
        if (measureMorphDisplacement(entry.object, args.blink).movedShare >= BLINK_MOVED_MIN_SHARE) {
            continue;
        }
        const points = anchorSpacePoints(context, entry.object);
        const box = new THREE.Box3().setFromPoints(points);
        if (box.isEmpty() || !within(box)) continue;
        const { corners } = readPrimitiveTriangles(context, entry);
        const left = behind(points, corners, lids.left);
        const right = behind(points, corners, lids.right);
        if (left || right) {
            sides.set(entry, left && right ? "both" : left ? "left" : "right");
        }
    }
    if (sides.size === 0) return null;
    const groups = [
        "left",
        "right",
        "both"
    ].map((side)=>[
            ...sides
        ].filter(([, of])=>of === side).map(([e])=>e)).filter((group)=>group.length > 0).map((group)=>classifyEyePrimitives(group, [], args.measure));
    const eyeParts = mergeEyeGroups(groups);
    if (eyeParts.iris.length === 0) return null;
    return {
        eyeParts,
        sideOf: (entry)=>sides.get(entry) ?? "both"
    };
}
function measureLidSweeps(context, face) {
    const regions = measureBlinkRegions(context, face, collectPlayingMorphBinds(context.vrm, "blink", face));
    const grown = (region)=>{
        if (!region || !Number.isFinite(region.lashLineTop)) return null;
        const size = region.bounds.getSize(new THREE.Vector3());
        const box = region.bounds.clone().expandByVector(size.multiplyScalar(EYE_REGION_MARGIN));
        box.max.y = Math.min(box.max.y, region.lashLineTop);
        return box;
    };
    return {
        left: grown(regions.left),
        right: grown(regions.right)
    };
}
function findEyeDetailRegions(context, args) {
    if (args.referenceMax <= 0) return [];
    const lowestRatio = args.lidSweeps.left || args.lidSweeps.right ? LID_EDGE_DETAIL_MIN_RATIO : BLINK_DISPLACEMENT_MIN_RATIO;
    const regions = [];
    for (const entry of args.entries){
        const mesh = entry.object;
        if (!args.blink.has(mesh)) continue;
        const displacement = morphDisplacements(mesh, args.blink);
        const threshold = args.referenceMax * lowestRatio;
        if (!displacement.some((value)=>value >= threshold)) continue;
        const points = anchorSpacePoints(context, mesh);
        const islands = splitTriangleIslands(context, entry);
        for (const island of islands){
            let moved = 0;
            let max = 0;
            for (const vertex of island.vertices){
                const value = displacement[vertex] ?? 0;
                if (value > MOVED_EPSILON) moved += 1;
                max = Math.max(max, value);
            }
            const shape = measureTriangles(points, island.corners);
            const side = shape.center.x * context.frontSign >= 0 ? "left" : "right";
            const lidEdge = max < args.referenceMax * BLINK_DISPLACEMENT_MIN_RATIO && max >= args.referenceMax * LID_EDGE_DETAIL_MIN_RATIO && Boolean(args.lidSweeps[side]?.containsPoint(shape.center));
            if (moved / island.vertices.length >= BLINK_MOVED_MIN_SHARE && (max >= args.referenceMax * BLINK_DISPLACEMENT_MIN_RATIO || lidEdge) && shape.area > 0 && shape.area <= args.faceArea * EYE_DETAIL_MAX_AREA_RATIO && (!args.window || isInsideWindow(shape.center, args.window))) {
                regions.push({
                    entry,
                    triangles: island.triangles,
                    area: shape.area,
                    side,
                    lidEdge
                });
            }
        }
    }
    return regions;
}
function groupRegionsByBinding(regions) {
    const byKey = new Map();
    for (const region of regions){
        const triangles = byKey.get(region.entry.bindingKey) ?? [];
        triangles.push(...region.triangles);
        byKey.set(region.entry.bindingKey, triangles);
    }
    return Array.from(byKey, ([bindingKey, triangles])=>({
            bindingKey,
            triangles: triangles.sort((a, b)=>a - b)
        }));
}
function splitTriangleIslands(context, entry) {
    const position = entry.object.geometry.getAttribute("position");
    if (!position) return [];
    const all = readPrimitiveTriangles(context, entry);
    const weld = createPositionWeld(position);
    const sets = new UnionFind();
    for(let at = 0; at + 2 < all.corners.length; at += 3){
        const a = weld(all.corners[at]);
        sets.union(a, weld(all.corners[at + 1]));
        sets.union(a, weld(all.corners[at + 2]));
    }
    const islands = new Map();
    all.triangles.forEach((triangle, at)=>{
        const root = sets.find(weld(all.corners[at * 3]));
        let island = islands.get(root);
        if (!island) {
            island = {
                triangles: [],
                vertices: [],
                corners: [],
                seen: new Set()
            };
            islands.set(root, island);
        }
        island.triangles.push(triangle);
        for(let offset = 0; offset < 3; offset += 1){
            const vertex = all.corners[at * 3 + offset];
            island.corners.push(vertex);
            if (!island.seen.has(vertex)) {
                island.seen.add(vertex);
                island.vertices.push(vertex);
            }
        }
    });
    return Array.from(islands.values(), ({ triangles, vertices, corners })=>({
            triangles,
            vertices,
            corners
        }));
}
function readPrimitiveTriangles(context, entry) {
    const geometry = entry.object.geometry;
    const index = geometry.getIndex();
    const count = index ? index.count : geometry.getAttribute("position")?.count ?? 0;
    const range = resolvePrimitiveVertexRange({
        sourceGltf: context.gltf
    }, entry);
    const start = Math.max(0, range?.start ?? 0);
    const end = Math.min(count, range?.count === null || range?.count === undefined ? count : start + range.count);
    const triangles = [];
    const corners = [];
    for(let at = start; at + 2 < end; at += 3){
        triangles.push(at / 3);
        for(let offset = 0; offset < 3; offset += 1){
            corners.push(index ? index.getX(at + offset) : at + offset);
        }
    }
    return {
        triangles,
        corners
    };
}
function measureHeadRegion(context, entry, classify, window) {
    const mesh = entry.object;
    const head = measureVertexClassShares(mesh, classify, "head");
    const isHead = (vertex)=>(head[vertex] ?? 0) >= MAJORITY_SHARE;
    const points = anchorSpacePoints(context, mesh);
    const all = readPrimitiveTriangles(context, entry);
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const vertex of all.corners){
        const point = points[vertex];
        if (!point || !isHead(vertex)) continue;
        minZ = Math.min(minZ, point.z);
        maxZ = Math.max(maxZ, point.z);
    }
    if (minZ > maxZ) return null;
    const sign = context.frontSign;
    const front = sign > 0 ? maxZ : minZ;
    const depth = maxZ - minZ;
    const winding = composeWorldMatrix(mesh).determinant() < 0 ? -1 : 1;
    const normal = new THREE.Vector3();
    const edge = new THREE.Vector3();
    const triangles = [];
    const corners = [];
    all.triangles.forEach((triangle, at)=>{
        const ends = all.corners.slice(at * 3, at * 3 + 3);
        if (!ends.every(isHead)) return;
        const [a, b, c] = ends.map((vertex)=>points[vertex]);
        if (!a || !b || !c) return;
        const centreZ = (a.z + b.z + c.z) / 3;
        if ((front - centreZ) * sign > depth * FACE_FRONT_DEPTH_SHARE) return;
        normal.subVectors(b, a).cross(edge.subVectors(c, a));
        if (normal.z * sign * winding <= 0) return;
        triangles.push(triangle);
        corners.push(...ends);
    });
    return triangles.length > 0 ? summarizeHeadRegion(points, triangles, corners, window) : null;
}
function summarizeHeadRegion(points, triangles, corners, window) {
    const region = {
        triangles,
        corners,
        vertices: new Set(corners),
        area: 0,
        eyeWindowArea: 0
    };
    const centroid = new THREE.Vector3();
    for(let at = 0; at + 2 < corners.length; at += 3){
        const a = points[corners[at]];
        const b = points[corners[at + 1]];
        const c = points[corners[at + 2]];
        if (!a || !b || !c) continue;
        const projected = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        region.area += projected;
        centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
        if (window && isInsideWindow(centroid, window)) {
            region.eyeWindowArea += projected;
        }
    }
    return region;
}
function keepFaceIsland(context, entry, region, window) {
    const mesh = entry.object;
    const position = mesh.geometry.getAttribute("position");
    const uv = mesh.geometry.getAttribute("uv");
    const eyes = locateWholeBodyEyes(context, mesh);
    if (!eyes || !(position instanceof THREE.BufferAttribute) || !(uv instanceof THREE.BufferAttribute)) {
        return region;
    }
    const points = anchorSpacePoints(context, mesh);
    const keep = findFaceIslandTriangles({
        corners: region.corners,
        pointOf: (vertex)=>points[vertex],
        position,
        uv,
        seed: eyes[0].clone().add(eyes[1]).multiplyScalar(0.5),
        eyes,
        withIslands: "inner"
    });
    if (!keep) return region;
    const triangles = [];
    const corners = [];
    keep.forEach((kept, at)=>{
        if (!kept) return;
        triangles.push(region.triangles[at]);
        corners.push(...region.corners.slice(at * 3, at * 3 + 3));
    });
    return summarizeHeadRegion(points, triangles, corners, window);
}
function locateWholeBodyEyes(context, mesh) {
    const blink = measureBlinkRegions(context, mesh, collectPlayingMorphBinds(context.vrm, "blink", mesh));
    if (blink.left && blink.right) return [
        blink.left.center,
        blink.right.center
    ];
    const humanoid = context.vrm.humanoid;
    const left = humanoid?.getNormalizedBoneNode("leftEye") ?? null;
    const right = humanoid?.getNormalizedBoneNode("rightEye") ?? null;
    if (!left || !right) return null;
    context.anchor.updateWorldMatrix(true, false);
    return [
        context.anchor.worldToLocal(left.getWorldPosition(new THREE.Vector3())),
        context.anchor.worldToLocal(right.getWorldPosition(new THREE.Vector3()))
    ];
}
function holdsBody(shares) {
    return shares.head < MAJORITY_SHARE || shares.other > BODY_SKIN_SHARE;
}
function detectWholeBodyFace(context, args) {
    const wholeBody = args.candidates.filter((candidate)=>holdsBody(candidate.shares));
    if (wholeBody.length === 0) return null;
    const found = wholeBody.flatMap(({ entry })=>{
        const region = measureHeadRegion(context, entry, args.classify, args.window);
        if (!region || !faceExpressionsMove(entry, region, args)) return [];
        const score = args.window ? region.eyeWindowArea : region.area;
        return score > 0 ? [
            {
                entry,
                region,
                score
            }
        ] : [];
    }).sort((a, b)=>b.score - a.score);
    if (!found[0]) {
        report(context, {
            code: "face_parts_whole_body_head_missing"
        }, "A mesh part holding the whole body carries the blink or aa shapes, but none of its forward-facing triangles skinned to the head bone moves with them; its face cannot be found.");
        return null;
    }
    return {
        entry: found[0].entry,
        region: keepFaceIsland(context, found[0].entry, found[0].region, args.window),
        clear: found[0].score >= (found[1]?.score ?? 0) * 2
    };
}
function faceExpressionsMove(entry, region, binds) {
    return morphMovesAny(entry.object, binds.blink, region.vertices) || morphMovesAny(entry.object, binds.aa, region.vertices);
}
function morphMovesAny(mesh, binds, vertices) {
    const displacement = morphDisplacements(mesh, binds);
    for (const vertex of vertices){
        if ((displacement[vertex] ?? 0) > MOVED_EPSILON) return true;
    }
    return false;
}
function createPositionWeld(position) {
    const welded = new Map();
    const weldIds = new Int32Array(position.count).fill(-1);
    return (vertex)=>{
        let id = weldIds[vertex];
        if (id < 0) {
            const key = `${position.getX(vertex).toFixed(5)},${position.getY(vertex).toFixed(5)},${position.getZ(vertex).toFixed(5)}`;
            id = welded.get(key) ?? vertex;
            welded.set(key, id);
            weldIds[vertex] = id;
        }
        return id;
    };
}
function measureTriangles(points, corners) {
    let area = 0;
    const center = new THREE.Vector3();
    let counted = 0;
    for(let at = 0; at + 2 < corners.length; at += 3){
        const a = points[corners[at]];
        const b = points[corners[at + 1]];
        const c = points[corners[at + 2]];
        if (!a || !b || !c) continue;
        area += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        center.add(a).add(b).add(c);
        counted += 3;
    }
    if (counted > 0) center.multiplyScalar(1 / counted);
    return {
        area,
        center
    };
}
function classifyEyePrimitives(eyeBoneEntries, lookAtIrises, measure) {
    const all = unique([
        ...lookAtIrises,
        ...eyeBoneEntries
    ]).filter((entry)=>measure(entry).area > 0);
    if (all.length === 0) {
        return {
            iris: [],
            white: [],
            highlight: [],
            confidence: 0
        };
    }
    const isHighlightOf = (entry, iris)=>{
        const metrics = measure(entry);
        return metrics.area < iris.area * HIGHLIGHT_MAX_AREA_RATIO && metrics.front > iris.front;
    };
    const isWhiteOf = (entry, iris)=>{
        const metrics = measure(entry);
        return metrics.area > iris.area && metrics.front < iris.front;
    };
    let irisEntries;
    let confidence;
    if (lookAtIrises.length > 0) {
        irisEntries = lookAtIrises;
        confidence = 0.95;
    } else {
        const scored = all.map((entry)=>{
            const iris = measure(entry);
            const others = all.filter((other)=>other !== entry);
            const highlights = others.filter((other)=>isHighlightOf(other, iris));
            const whites = others.filter((other)=>isWhiteOf(other, iris));
            return {
                entry,
                consistent: highlights.length + whites.length,
                middle: highlights.length > 0 && whites.length > 0,
                area: iris.area
            };
        }).sort((a, b)=>b.consistent - a.consistent || Number(b.middle) - Number(a.middle) || b.area - a.area);
        irisEntries = [
            scored[0].entry
        ];
        const unexplained = all.length - 1 - scored[0].consistent;
        confidence = unexplained === 0 ? 0.9 : 0.6;
    }
    const irisMetrics = measure(irisEntries[0]);
    const rest = all.filter((entry)=>!irisEntries.includes(entry));
    return {
        iris: irisEntries,
        white: rest.filter((entry)=>isWhiteOf(entry, irisMetrics)),
        highlight: rest.filter((entry)=>isHighlightOf(entry, irisMetrics)),
        confidence
    };
}
function findLookAtTextureEntries(context) {
    const materials = new Set();
    const materialIndices = new Set();
    for (const name of LOOK_AT_EXPRESSIONS){
        const expression = context.vrm.expressionManager?.getExpression(name);
        for (const bind of expression?.binds ?? []){
            if (!isTextureTransformBind(bind)) continue;
            materials.add(bind.material);
            const index = context.gltf.parser.associations.get(bind.material)?.materials;
            if (typeof index === "number") materialIndices.add(index);
        }
    }
    if (materials.size === 0) return [];
    return context.entries.filter((entry)=>{
        const material = Array.isArray(entry.object.material) ? entry.object.material[0] : entry.object.material;
        return material !== undefined && materials.has(material) || entry.materialIndex !== null && materialIndices.has(entry.materialIndex);
    });
}
function isTextureTransformBind(bind) {
    return typeof bind === "object" && bind !== null && "material" in bind && "offset" in bind && "scale" in bind && bind.material instanceof THREE.Material;
}
function collectMorphBinds(vrm, expressionName) {
    const result = new Map();
    const expression = vrm.expressionManager?.getExpression(expressionName);
    for (const bind of expression?.binds ?? []){
        const morph = bind;
        if (!Array.isArray(morph.primitives) || typeof morph.index !== "number") {
            continue;
        }
        for (const primitive of morph.primitives){
            const indices = result.get(primitive) ?? [];
            indices.push(morph.index);
            result.set(primitive, indices);
        }
    }
    return result;
}
function morphDisplacements(mesh, binds) {
    const geometry = mesh.geometry;
    const targets = geometry.morphAttributes.position ?? [];
    const position = geometry.getAttribute("position");
    const displacement = new Float32Array(position?.count ?? 0);
    for (const index of binds.get(mesh) ?? []){
        const target = targets[index];
        if (!target) continue;
        for(let vertex = 0; vertex < target.count; vertex += 1){
            const length = Math.hypot(target.getX(vertex), target.getY(vertex), target.getZ(vertex));
            displacement[vertex] = Math.max(displacement[vertex], length);
        }
    }
    return displacement;
}
function measureMorphDisplacement(mesh, binds) {
    const displacement = morphDisplacements(mesh, binds);
    if (displacement.length === 0) return {
        movedShare: 0,
        max: 0
    };
    let moved = 0;
    let max = 0;
    for (const value of displacement){
        if (value > MOVED_EPSILON) moved += 1;
        max = Math.max(max, value);
    }
    return {
        movedShare: moved / displacement.length,
        max
    };
}
function measureSkinShares(mesh, classify) {
    const shares = {
        eye_left: 0,
        eye_right: 0,
        head: 0,
        spring_head: 0,
        neck: 0,
        other: 0
    };
    const geometry = mesh.geometry;
    const skinIndex = geometry.getAttribute("skinIndex");
    const skinWeight = geometry.getAttribute("skinWeight");
    if (!(mesh instanceof THREE.SkinnedMesh) || !skinIndex || !skinWeight) {
        shares[classify(mesh.parent)] = 1;
        return shares;
    }
    const bones = mesh.skeleton.bones;
    let total = 0;
    for(let vertex = 0; vertex < skinIndex.count; vertex += 1){
        for(let slot = 0; slot < skinIndex.itemSize; slot += 1){
            const weight = skinWeight.getComponent(vertex, slot);
            if (weight <= 0) continue;
            shares[classify(bones[skinIndex.getComponent(vertex, slot)] ?? null)] += weight;
            total += weight;
        }
    }
    if (total > 0) {
        for (const key of Object.keys(shares))shares[key] /= total;
    }
    return shares;
}
function measureVertexClassShares(mesh, classify, boneClass) {
    const geometry = mesh.geometry;
    const count = geometry.getAttribute("position")?.count ?? 0;
    const shares = new Float32Array(count);
    const skinIndex = geometry.getAttribute("skinIndex");
    const skinWeight = geometry.getAttribute("skinWeight");
    if (!(mesh instanceof THREE.SkinnedMesh) || !skinIndex || !skinWeight) {
        shares.fill(classify(mesh.parent) === boneClass ? 1 : 0);
        return shares;
    }
    const bones = mesh.skeleton.bones;
    for(let vertex = 0; vertex < skinIndex.count; vertex += 1){
        let total = 0;
        let matching = 0;
        for(let slot = 0; slot < skinIndex.itemSize; slot += 1){
            const weight = skinWeight.getComponent(vertex, slot);
            if (weight <= 0) continue;
            total += weight;
            const bone = bones[skinIndex.getComponent(vertex, slot)] ?? null;
            if (classify(bone) === boneClass) matching += weight;
        }
        shares[vertex] = total > 0 ? matching / total : 0;
    }
    return shares;
}
function measurePrimitive(context, mesh, window, vertexWeights = null) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    if (!(position instanceof THREE.BufferAttribute) || position.count === 0) {
        return {
            area: 0,
            eyeWindowArea: 0,
            weightedArea: 0,
            weightedEyeWindowArea: 0,
            front: 0,
            center: new THREE.Vector3(),
            minX: 0,
            maxX: 0
        };
    }
    const points = anchorSpacePoints(context, mesh);
    const center = new THREE.Vector3();
    let front = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const point of points){
        center.add(point);
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        front += point.z * context.frontSign;
    }
    center.multiplyScalar(1 / points.length);
    const index = geometry.getIndex();
    const triangleCount = index ? index.count / 3 : position.count / 3;
    let area = 0;
    let eyeWindowArea = 0;
    let weightedArea = 0;
    let weightedEyeWindowArea = 0;
    const centroid = new THREE.Vector3();
    for(let triangle = 0; triangle < triangleCount; triangle += 1){
        const ia = index ? index.getX(triangle * 3) : triangle * 3;
        const ib = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
        const ic = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
        const a = points[ia];
        const b = points[ib];
        const c = points[ic];
        if (!a || !b || !c) continue;
        const projected = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        const weight = vertexWeights ? ((vertexWeights[ia] ?? 0) + (vertexWeights[ib] ?? 0) + (vertexWeights[ic] ?? 0)) / 3 : 1;
        area += projected;
        weightedArea += projected * weight;
        if (window) {
            centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
            if (isInsideWindow(centroid, window)) {
                eyeWindowArea += projected;
                weightedEyeWindowArea += projected * weight;
            }
        }
    }
    return {
        area,
        eyeWindowArea,
        weightedArea,
        weightedEyeWindowArea,
        front: front / points.length,
        center,
        minX,
        maxX
    };
}
function anchorSpacePoints(context, mesh) {
    const cached = context.points.get(mesh);
    if (cached) return cached;
    const position = mesh.geometry.getAttribute("position");
    const points = [];
    if (position instanceof THREE.BufferAttribute) {
        const meshWorld = composeWorldMatrix(mesh);
        context.anchor.updateWorldMatrix(true, false);
        const inverseAnchor = context.anchor.matrixWorld.clone().invert();
        for(let vertex = 0; vertex < position.count; vertex += 1){
            points.push(readVertexPosition(mesh, position, vertex, new THREE.Vector3()).applyMatrix4(meshWorld).applyMatrix4(inverseAnchor));
        }
    }
    context.points.set(mesh, points);
    return points;
}
function composeWorldMatrix(object) {
    const world = new THREE.Matrix4();
    const local = new THREE.Matrix4();
    for(let node = object; node; node = node.parent){
        if (node.matrixAutoUpdate) {
            local.compose(node.position, node.quaternion, node.scale);
        } else {
            local.copy(node.matrix);
        }
        world.premultiply(local);
    }
    return world;
}
function resolveEyeWindow(context, irises, measure) {
    const humanoid = context.vrm.humanoid;
    const leftEye = humanoid?.getNormalizedBoneNode("leftEye") ?? null;
    const rightEye = humanoid?.getNormalizedBoneNode("rightEye") ?? null;
    let left = null;
    let right = null;
    if (leftEye && rightEye) {
        context.anchor.updateWorldMatrix(true, false);
        left = context.anchor.worldToLocal(leftEye.getWorldPosition(new THREE.Vector3()));
        right = context.anchor.worldToLocal(rightEye.getWorldPosition(new THREE.Vector3()));
    } else if (irises.length > 0) {
        const iris = measure(irises[0]);
        const quarter = (iris.maxX - iris.minX) / 4;
        left = iris.center.clone().setX(iris.center.x - quarter);
        right = iris.center.clone().setX(iris.center.x + quarter);
    }
    if (!left || !right) return null;
    const distance = Math.max(left.distanceTo(right), 1e-3);
    return {
        minX: Math.min(left.x, right.x) - distance * EYE_WINDOW_HALF_WIDTH,
        maxX: Math.max(left.x, right.x) + distance * EYE_WINDOW_HALF_WIDTH,
        minY: (left.y + right.y) / 2 - distance * EYE_WINDOW_HALF_HEIGHT,
        maxY: (left.y + right.y) / 2 + distance * EYE_WINDOW_HALF_HEIGHT
    };
}
function isInsideWindow(point, window) {
    return point.x >= window.minX && point.x <= window.maxX && point.y >= window.minY && point.y <= window.maxY;
}
export function detectAvatarFacePartsByName(vrm, gltf, source = {}) {
    const entries = buildRuntimePrimitiveBindings({
        scene: vrm.scene,
        sourceGltf: gltf
    }).entries;
    return detectFromNames({
        vrm,
        gltf,
        entries,
        anchor: vrm.scene,
        frontSign: 1,
        diagnostics: [],
        issues: [],
        points: new Map()
    }, source);
}
function detectFromNames(context, source) {
    const profile = resolveAvatarVFXModelProfile(source);
    const byRole = (role)=>context.entries.filter((entry)=>matchAvatarTargetRole(entry.materialName, profile) === role).map((entry)=>entry.bindingKey);
    const face = resolveFaceTargetBinding({
        ...source,
        entries: context.entries
    });
    const irises = resolveEyeIrisTargetBindings({
        ...source,
        entries: context.entries
    }).map((entry)=>entry.bindingKey);
    return {
        face_skin: face ? [
            face.bindingKey
        ] : [],
        eye_left: irises,
        eye_right: irises,
        eye_highlight: byRole("eye_highlight"),
        eyeline: byRole("eyeline"),
        eyelash: byRole("eyelash"),
        hair: resolveNamedHairBindings(context.gltf, context.entries).map((entry)=>entry.bindingKey)
    };
}
export function resolveNamedHairBindings(gltf, entries) {
    const rawNodes = Array.isArray(gltf.parser.json.nodes) ? gltf.parser.json.nodes : [];
    const parents = new Map();
    rawNodes.forEach((node, index)=>{
        for (const child of readChildren(node))parents.set(child, index);
    });
    const nodeIndices = new Set();
    const meshIndices = new Set();
    const stack = rawNodes.map((node, index)=>({
            node,
            index
        })).filter(({ node, index })=>!parents.has(index) && HAIR_NAME_PATTERN.test(readName(node))).map(({ index })=>index);
    while(stack.length > 0){
        const index = stack.pop() ?? -1;
        if (index < 0 || nodeIndices.has(index)) continue;
        nodeIndices.add(index);
        const node = rawNodes[index];
        const mesh = node?.mesh;
        if (typeof mesh === "number") meshIndices.add(mesh);
        stack.push(...readChildren(node).filter((child)=>child < rawNodes.length));
    }
    const rooted = entries.filter((entry)=>entry.nodeIndex !== null && nodeIndices.has(entry.nodeIndex) || meshIndices.has(entry.meshIndex));
    if (rooted.length > 0) return rooted;
    return entries.filter((entry)=>{
        if (HAIR_NAME_PATTERN.test(entry.materialName ?? "") || HAIR_NAME_PATTERN.test(entry.objectName ?? "")) {
            return true;
        }
        for(let node = entry.object.parent; node; node = node.parent){
            if (HAIR_NAME_PATTERN.test(node.name)) return true;
        }
        return false;
    });
}
function readChildren(node) {
    const children = node?.children;
    return Array.isArray(children) ? children.filter((child)=>typeof child === "number") : [];
}
function readName(node) {
    const name = node?.name;
    return typeof name === "string" ? name.trim() : "";
}
function applyCorrections(context, parts, options) {
    const corrections = options.corrections;
    if (!corrections) return;
    if (corrections.schema !== AVATAR_FACE_PARTS_SCHEMA) {
        report(context, {
            code: "face_parts_correction_schema_unsupported"
        }, `Ignored face part corrections with unsupported schema ${String(corrections.schema)}.`);
        return;
    }
    const digest = options.vrmSha256?.trim().toLowerCase() ?? "";
    if (!digest || corrections.vrm_sha256.trim().toLowerCase() !== digest) {
        if (digest) {
            report(context, {
                code: "face_parts_correction_other_file"
            }, "Ignored face part corrections made for different VRM bytes.");
        } else {
            report(context, {
                code: "face_parts_correction_digest_unknown"
            }, "Ignored face part corrections because the VRM digest is unknown.");
        }
        return;
    }
    const known = new Set(context.entries.map((entry)=>entry.bindingKey));
    for (const role of AVATAR_FACE_PART_ROLES){
        const requested = corrections.parts[role];
        if (requested === undefined || requested === null) continue;
        const bindings = unique(requested).filter((key)=>known.has(key));
        const unknown = requested.filter((key)=>!known.has(key));
        if (unknown.length > 0) {
            report(context, {
                code: "face_parts_correction_unknown_bindings",
                params: {
                    part: role,
                    count: unknown.length
                }
            }, `Ignored unknown ${role} correction bindings: ${unknown.join(", ")}.`);
        }
        if (requested.length > 0 && bindings.length === 0) continue;
        parts[role] = {
            role,
            bindings,
            source: "corrected",
            confidence: 1,
            detected: parts[role]
        };
    }
}
function keepFaceSkinToHead(context, parts) {
    const face = parts.face_skin;
    if (face.source !== "corrected" && face.source !== "names") return;
    const classify = createBoneClassifier(context.vrm);
    const binds = {
        blink: collectMorphBinds(context.vrm, "blink"),
        aa: collectMorphBinds(context.vrm, "aa")
    };
    const regions = [];
    const dropped = new Set();
    for (const entry of selectFacePartEntries({
        parts
    }, [
        "face_skin"
    ], context.entries)){
        if (!holdsBody(measureSkinShares(entry.object, classify))) continue;
        const measured = measureHeadRegion(context, entry, classify, null);
        const region = face.source === "names" && measured && !faceExpressionsMove(entry, measured, binds) ? null : measured;
        if (region) {
            regions.push({
                bindingKey: entry.bindingKey,
                triangles: keepFaceIsland(context, entry, region, null).triangles
            });
        } else if (face.source === "names") {
            dropped.add(entry.bindingKey);
        }
    }
    const bindings = face.bindings.filter((key)=>!dropped.has(key));
    parts.face_skin = bindings.length === 0 ? {
        role: "face_skin",
        bindings: [],
        source: "missing",
        confidence: 0
    } : {
        ...face,
        bindings,
        ...regions.length > 0 ? {
            regions
        } : {}
    };
}
function unique(values) {
    return Array.from(new Set(values));
}


//# sourceURL=faceParts.ts