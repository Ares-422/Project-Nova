import * as THREE from "three";
const FACE_COVER_MAX_DEPTH = 0.1;
const FACE_COVER_MIN_DEPTH = 1e-5;
export class FaceCover {
    _corners;
    _extents;
    _frontSign;
    _front;
    _maxDepth;
    eyeSpacing;
    _ray = new THREE.Ray();
    _hit = new THREE.Vector3();
    _a = new THREE.Vector3();
    _b = new THREE.Vector3();
    _c = new THREE.Vector3();
    constructor(args){
        const corners = [];
        const extents = [];
        for (const triangle of args.triangles){
            const [a, b, c] = triangle;
            const minX = Math.min(a.x, b.x, c.x);
            const maxX = Math.max(a.x, b.x, c.x);
            const minY = Math.min(a.y, b.y, c.y);
            const maxY = Math.max(a.y, b.y, c.y);
            if (maxX < args.near.minX || minX > args.near.maxX || maxY < args.near.minY || minY > args.near.maxY) {
                continue;
            }
            corners.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
            extents.push(minX, maxX, minY, maxY);
        }
        this._corners = Float32Array.from(corners);
        this._extents = Float32Array.from(extents);
        this._frontSign = args.frontSign;
        this._front = new THREE.Vector3(0, 0, args.frontSign);
        this.eyeSpacing = args.eyeSpacing;
        this._maxDepth = args.eyeSpacing * FACE_COVER_MAX_DEPTH;
    }
    get triangleCount() {
        return this._extents.length / 4;
    }
    within(extent) {
        const corners = this._corners;
        const triangles = [];
        for(let at = 0; at < this.triangleCount; at += 1){
            const point = (corner)=>new THREE.Vector3().fromArray(corners, at * 9 + corner * 3);
            triangles.push([
                point(0),
                point(1),
                point(2)
            ]);
        }
        return new FaceCover({
            triangles,
            frontSign: this._frontSign,
            eyeSpacing: this.eyeSpacing,
            near: extent
        });
    }
    covers(point) {
        this._ray.set(point, this._front);
        const corners = this._corners;
        const extents = this._extents;
        for(let at = 0; at < extents.length / 4; at += 1){
            if (point.x < extents[at * 4] || point.x > extents[at * 4 + 1] || point.y < extents[at * 4 + 2] || point.y > extents[at * 4 + 3]) {
                continue;
            }
            this._a.fromArray(corners, at * 9);
            this._b.fromArray(corners, at * 9 + 3);
            this._c.fromArray(corners, at * 9 + 6);
            if (!this._ray.intersectTriangle(this._a, this._b, this._c, false, this._hit)) {
                continue;
            }
            const depth = this._hit.sub(point).dot(this._front);
            if (depth > FACE_COVER_MIN_DEPTH && depth <= this._maxDepth) return true;
        }
        return false;
    }
}


//# sourceURL=faceCover.ts