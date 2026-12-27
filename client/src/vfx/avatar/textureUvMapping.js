import * as THREE from "three";
const IDENTITY_MATRIX = new THREE.Matrix3();
function wrapCoordinate(value, reference, wrap) {
    if (wrap === null) return value;
    if (wrap === THREE.ClampToEdgeWrapping) {
        return Math.min(1, Math.max(0, value));
    }
    if (reference >= 0 && reference <= 1) return value;
    const tile = Math.floor(reference);
    if (wrap === THREE.MirroredRepeatWrapping && Math.abs(tile) % 2 === 1) {
        return tile + 1 - value;
    }
    return value - tile;
}
export class TextureUvMapping {
    static identity = new TextureUvMapping(null, null, null);
    static of(texture) {
        if (!texture) return TextureUvMapping.identity;
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        return new TextureUvMapping(texture.matrix.equals(IDENTITY_MATRIX) ? null : texture.matrix.clone(), texture.wrapS, texture.wrapT);
    }
    _matrix;
    _wrapS;
    _wrapT;
    constructor(matrix, wrapS, wrapT){
        this._matrix = matrix;
        this._wrapS = wrapS;
        this._wrapT = wrapT;
    }
    transform(uv) {
        const elements = this._matrix?.elements;
        if (!elements) return {
            x: uv.x,
            y: uv.y
        };
        return {
            x: elements[0] * uv.x + elements[3] * uv.y + elements[6],
            y: elements[1] * uv.x + elements[4] * uv.y + elements[7]
        };
    }
    toImage(uv, reference = uv) {
        const point = this.transform(uv);
        const tile = reference === uv ? point : this.transform(reference);
        return {
            x: wrapCoordinate(point.x, tile.x, this._wrapS),
            y: wrapCoordinate(point.y, tile.y, this._wrapT)
        };
    }
}
export function baseTextureOf(mesh) {
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const map = material?.map;
    return map instanceof THREE.Texture ? map : null;
}
export function mapTrianglesToImage(uv, vertices, mapping) {
    const triangleCount = Math.floor(vertices.length / 3);
    const corners = new Float32Array(triangleCount * 6);
    const uvs = [
        {
            x: 0,
            y: 0
        },
        {
            x: 0,
            y: 0
        },
        {
            x: 0,
            y: 0
        }
    ];
    const centroid = {
        x: 0,
        y: 0
    };
    for(let triangle = 0; triangle < triangleCount; triangle += 1){
        centroid.x = 0;
        centroid.y = 0;
        for(let corner = 0; corner < 3; corner += 1){
            const vertex = vertices[triangle * 3 + corner];
            uvs[corner].x = uv.getX(vertex);
            uvs[corner].y = uv.getY(vertex);
            centroid.x += uvs[corner].x / 3;
            centroid.y += uvs[corner].y / 3;
        }
        for(let corner = 0; corner < 3; corner += 1){
            const point = mapping.toImage(uvs[corner], centroid);
            corners[triangle * 6 + corner * 2] = point.x;
            corners[triangle * 6 + corner * 2 + 1] = point.y;
        }
    }
    return corners;
}


//# sourceURL=textureUvMapping.ts