import * as THREE from "three";
const IMAGE_CORNER_VERTICES = [
    0,
    1,
    3,
    2
];
export function quadManipulationPlacement(args) {
    return {
        ...args,
        center: args.corners.reduce((sum, corner)=>sum.add(corner), new THREE.Vector3()).multiplyScalar(0.25)
    };
}
export function planeImageCorners(geometry, matrix) {
    const position = geometry.getAttribute("position");
    return IMAGE_CORNER_VERTICES.map((index)=>new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(matrix));
}


//# sourceURL=manipulationPlacement.ts