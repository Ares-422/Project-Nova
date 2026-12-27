import * as THREE from "three";
import { selectFaceIsland } from "./AvatarFaceTextureAnchors.js";
import { collectPrimitiveData, onlyTriangles, withoutTriangles } from "./avatarPrimitiveUtils.js";
import { mapTrianglesToImage, TextureUvMapping } from "./textureUvMapping.js";
const CLIP_DILATION_PX = 1.5;
const CLIP_MAX_CORNER_SHIFT = 3;
export function collectFaceSkinClipTriangles(args) {
    const parts = [];
    let complete = true;
    const unclipped = {
        triangles: new Float32Array(),
        complete: true
    };
    for (const source of args.sources){
        const geometry = source.entry.object.geometry;
        const uv = geometry.getAttribute("uv");
        const position = geometry.getAttribute("position");
        if (!(uv instanceof THREE.BufferAttribute) || !(position instanceof THREE.BufferAttribute)) {
            return unclipped;
        }
        const all = collectPrimitiveData({
            avatar: args.avatar,
            binding: source.entry,
            anchorObject: args.anchorObject ?? source.entry.object
        });
        if (!all) return unclipped;
        const headRegion = source.headRegion ?? null;
        const primitiveData = headRegion ? onlyTriangles(all, new Set([
            ...headRegion
        ].filter((triangle)=>!source.regions.has(triangle)))) : withoutTriangles(all, source.regions);
        const island = args.landmarks ? selectFaceIsland({
            primitiveData,
            position,
            uv,
            landmarks: args.landmarks,
            withOuterIslands: !headRegion
        }) : primitiveData.orderedVertexIndices;
        let kept = island;
        const keep = source.keepVertex;
        if (keep) {
            kept = [];
            for(let offset = 0; offset + 2 < island.length; offset += 3){
                const corners = island.slice(offset, offset + 3);
                if (corners.every(keep)) kept.push(...corners);
            }
            if (kept.length === 0) kept = island;
        }
        complete += kept.length === all.orderedVertexIndices.length;
        const corners = mapTrianglesToImage(uv, kept, TextureUvMapping.of(source.texture));
        windPositive(corners);
        parts.push(corners);
    }
    const triangles = new Float32Array(parts.reduce((sum, part)=>sum + part.length, 0));
    let offset = 0;
    for (const part of parts){
        triangles.set(part, offset);
        offset += part.length;
    }
    return {
        triangles,
        complete
    };
}
function windPositive(corners) {
    for(let base = 0; base + 5 < corners.length; base += 6){
        const area = (corners[base + 2] - corners[base]) * (corners[base + 5] - corners[base + 1]) - (corners[base + 4] - corners[base]) * (corners[base + 3] - corners[base + 1]);
        if (area >= 0) continue;
        const x = corners[base + 2];
        const y = corners[base + 3];
        corners[base + 2] = corners[base + 4];
        corners[base + 3] = corners[base + 5];
        corners[base + 4] = x;
        corners[base + 5] = y;
    }
}
export function dilateClipTriangles(triangles, size) {
    const out = new Float32Array(triangles.length);
    let written = 0;
    const xs = [
        0,
        0,
        0
    ];
    const ys = [
        0,
        0,
        0
    ];
    for(let base = 0; base + 5 < triangles.length; base += 6){
        for(let corner = 0; corner < 3; corner += 1){
            xs[corner] = triangles[base + corner * 2] * size.width;
            ys[corner] = triangles[base + corner * 2 + 1] * size.height;
        }
        const cx = (xs[0] + xs[1] + xs[2]) / 3;
        const cy = (ys[0] + ys[1] + ys[2]) / 3;
        const doubleArea = Math.abs((xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0]));
        const perimeter = Math.hypot(xs[1] - xs[0], ys[1] - ys[0]) + Math.hypot(xs[2] - xs[1], ys[2] - ys[1]) + Math.hypot(xs[0] - xs[2], ys[0] - ys[2]);
        const reach = Math.max(...[
            0,
            1,
            2
        ].map((corner)=>Math.hypot(xs[corner] - cx, ys[corner] - cy)));
        if (doubleArea <= 0 || reach <= 0) continue;
        const inradius = doubleArea / perimeter;
        const scale = Math.min(1 + CLIP_DILATION_PX / inradius, 1 + CLIP_MAX_CORNER_SHIFT * CLIP_DILATION_PX / reach);
        for(let corner = 0; corner < 3; corner += 1){
            out[written++] = cx + (xs[corner] - cx) * scale;
            out[written++] = cy + (ys[corner] - cy) * scale;
        }
    }
    return out.slice(0, written);
}
export function traceClipTriangles(path, triangles) {
    for(let base = 0; base + 5 < triangles.length; base += 6){
        path.moveTo(triangles[base], triangles[base + 1]);
        path.lineTo(triangles[base + 2], triangles[base + 3]);
        path.lineTo(triangles[base + 4], triangles[base + 5]);
        path.closePath();
    }
}
export function createClipPath(triangles) {
    const path = new Path2D();
    traceClipTriangles(path, triangles);
    return path;
}


//# sourceURL=faceSkinClip.ts