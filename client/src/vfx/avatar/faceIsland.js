import * as THREE from "three";
import { UnionFind } from "./avatarPrimitiveUtils.js";
export function findFaceIslandTriangles(args) {
    const { corners, pointOf, position, uv, seed, eyes } = args;
    const vertices = Array.from(new Set(corners));
    const islands = new UnionFind();
    const vertexByKey = new Map();
    for (const vertexIndex of vertices){
        islands.add(vertexIndex);
        const key = [
            position.getX(vertexIndex),
            position.getY(vertexIndex),
            position.getZ(vertexIndex),
            uv.getX(vertexIndex),
            uv.getY(vertexIndex)
        ].join(",");
        const twin = vertexByKey.get(key);
        if (twin === undefined) vertexByKey.set(key, vertexIndex);
        else islands.union(twin, vertexIndex);
    }
    for(let offset = 0; offset + 2 < corners.length; offset += 3){
        islands.union(corners[offset], corners[offset + 1]);
        islands.union(corners[offset], corners[offset + 2]);
    }
    const extents = new Map();
    for (const vertexIndex of vertices){
        const point = pointOf(vertexIndex);
        if (!point) continue;
        const root = islands.find(vertexIndex);
        let extent = extents.get(root);
        if (!extent) {
            extent = new THREE.Box2().makeEmpty();
            extents.set(root, extent);
        }
        extent.expandByPoint(new THREE.Vector2(point.x, point.y));
    }
    const eyePoints = eyes.map((eye)=>new THREE.Vector2(eye.x, eye.y));
    const spanning = new Set(Array.from(extents).filter(([, extent])=>eyePoints.every((eye)=>extent.containsPoint(eye))).map(([root])=>root));
    const triangle = new THREE.Triangle();
    const closest = new THREE.Vector3();
    let faceIsland = null;
    let bestDistanceSq = Infinity;
    for(let offset = 0; offset + 2 < corners.length; offset += 3){
        const a = pointOf(corners[offset]);
        const b = pointOf(corners[offset + 1]);
        const c = pointOf(corners[offset + 2]);
        if (!a || !b || !c) continue;
        const root = islands.find(corners[offset]);
        if (!spanning.has(root)) continue;
        triangle.set(a, b, c).closestPointToPoint(seed, closest);
        const distanceSq = closest.distanceToSquared(seed);
        if (distanceSq < bestDistanceSq) {
            bestDistanceSq = distanceSq;
            faceIsland = root;
        }
    }
    const reach = eyes[0].distanceTo(eyes[1]) / 2;
    if (faceIsland === null || bestDistanceSq > reach * reach) return null;
    const outline = extents.get(faceIsland);
    const outside = (extent)=>!extent || extent.min.x <= outline.min.x || extent.min.y <= outline.min.y || extent.max.x >= outline.max.x || extent.max.y >= outline.max.y;
    const keep = (root)=>{
        if (root === faceIsland) return true;
        if (!args.withIslands) return false;
        return outside(extents.get(root)) === (args.withIslands === "outer");
    };
    const flags = [];
    for(let offset = 0; offset + 2 < corners.length; offset += 3){
        flags.push(keep(islands.find(corners[offset])));
    }
    return flags;
}


//# sourceURL=faceIsland.ts