import * as THREE from "three";
import { configureEffectBlend, createTextureFromImage, resolveArtFrameSize } from "./effectArt.js";
import { lilToonAlphaSource } from "./lilToonSurface.js";
export const SILHOUETTE_RENDER_ORDER = 940;
export const SILHOUETTE_TILE_HEIGHT_FRACTION = 0.25;
const VERTEX_SHADER = `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform mat3 sourceMapTransform;
varying vec2 vSourceUv;
void main() {
  vSourceUv = (sourceMapTransform * vec3(uv, 1.0)).xy;
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}
`;
const FRAGMENT_SHADER = `
uniform sampler2D sourceMap;
uniform float useSourceMap;
uniform float sourceOpacity;
uniform float sourceAlphaTest;
uniform sampler2D alphaMask;
uniform float alphaMaskMode;
uniform float alphaMaskScale;
uniform float alphaMaskValue;
uniform mat3 alphaMaskTransform;
uniform sampler2D artMap;
uniform vec4 artFrame;
uniform vec2 patternOrigin;
uniform vec2 tileSize;
uniform vec2 patternOffset;
uniform float patternRotation;
uniform float flatFill;
uniform vec3 flatColor;
uniform vec3 tint;
uniform float opacity;
varying vec2 vSourceUv;
void main() {
  // Respect the primitive's own cutout so hair cards and lashes keep their shape.
  float sourceAlpha = sourceOpacity;
  if (useSourceMap > 0.5) sourceAlpha *= texture2D(sourceMap, vSourceUv).a;
  // A lilToon alpha mask: 1 replaces, 2 multiplies, 3 adds, 4 subtracts.
  if (alphaMaskMode > 0.5) {
    vec2 maskUv = (alphaMaskTransform * vec3(vSourceUv, 1.0)).xy;
    float mask = clamp(
      texture2D(alphaMask, maskUv).r * alphaMaskScale + alphaMaskValue,
      0.0,
      1.0
    );
    if (alphaMaskMode < 1.5) sourceAlpha = mask;
    else if (alphaMaskMode < 2.5) sourceAlpha *= mask;
    else if (alphaMaskMode < 3.5) sourceAlpha = clamp(sourceAlpha + mask, 0.0, 1.0);
    else sourceAlpha = clamp(sourceAlpha - mask, 0.0, 1.0);
  }
  if (sourceAlpha < max(sourceAlphaTest, 0.001)) discard;
  vec4 art;
  if (flatFill > 0.5) {
    art = vec4(flatColor, 1.0);
  } else {
    vec2 p = gl_FragCoord.xy - patternOrigin;
    float c = cos(patternRotation);
    float s = sin(patternRotation);
    p = vec2(c * p.x + s * p.y, c * p.y - s * p.x);
    vec2 cell = fract(p / tileSize + patternOffset);
    art = texture2D(artMap, artFrame.xy + cell * artFrame.zw);
  }
  gl_FragColor = vec4(art.rgb * tint, art.a * opacity);
  #include <colorspace_fragment>
  #include <premultiplied_alpha_fragment>
}
`;
const liveMaterial = (mesh)=>mesh.material;
function surfaceMaterial(mesh, materialOf = liveMaterial) {
    const material = materialOf(mesh);
    const materials = Array.isArray(material) ? material : [
        material
    ];
    return materials.find((material)=>material && !material.isOutline) ?? null;
}
export function isSilhouetteSource(mesh, materialOf = liveMaterial) {
    const material = surfaceMaterial(mesh, materialOf);
    if (!material) return false;
    return !(material.transparent && !material.depthWrite);
}
export function averageArtColor(image) {
    const white = new THREE.Color(1, 1, 1);
    if (typeof document === "undefined") return white;
    try {
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const context = canvas.getContext("2d", {
            willReadFrequently: true
        });
        if (!context) return white;
        context.drawImage(image, 0, 0, 16, 16);
        const { data } = context.getImageData(0, 0, 16, 16);
        let r = 0;
        let g = 0;
        let b = 0;
        let weight = 0;
        for(let index = 0; index < data.length; index += 4){
            const alpha = data[index + 3] / 255;
            r += data[index] * alpha;
            g += data[index + 1] * alpha;
            b += data[index + 2] * alpha;
            weight += alpha;
        }
        if (weight <= 0) return white;
        return new THREE.Color().setRGB(r / weight / 255, g / weight / 255, b / weight / 255, THREE.SRGBColorSpace);
    } catch  {
        return white;
    }
}
function polygonOffsetUnits(source) {
    return source.isLilToonMaterial ? -8 : -1;
}
function createOverlayMaterial(source, shared, blend) {
    const cutout = source.alphaTest > 0 || source.transparent;
    const lilToon = cutout ? lilToonAlphaSource(source) : null;
    const map = cutout ? source.map ?? null : null;
    if (!lilToon && map?.matrixAutoUpdate) map.updateMatrix();
    const mask = lilToon?.alphaMask ?? null;
    const material = new THREE.ShaderMaterial({
        name: `AvatarSilhouetteVFX:${source.name}`,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        uniforms: {
            ...shared,
            sourceMap: {
                value: map
            },
            useSourceMap: {
                value: map ? 1 : 0
            },
            sourceMapTransform: {
                value: lilToon ? lilToon.mainTransform : map ? map.matrix : new THREE.Matrix3()
            },
            sourceOpacity: {
                value: cutout ? source.opacity : 1
            },
            sourceAlphaTest: {
                value: cutout ? source.alphaTest : 0
            },
            alphaMask: {
                value: mask?.texture ?? null
            },
            alphaMaskMode: {
                value: mask?.mode ?? 0
            },
            alphaMaskScale: {
                value: mask?.scale ?? 1
            },
            alphaMaskValue: {
                value: mask?.value ?? 0
            },
            alphaMaskTransform: {
                value: mask?.transform ?? new THREE.Matrix3()
            }
        },
        transparent: true,
        depthTest: true,
        depthWrite: false,
        depthFunc: THREE.LessEqualDepth,
        polygonOffset: true,
        polygonOffsetFactor: 0,
        polygonOffsetUnits: polygonOffsetUnits(source),
        side: source.side,
        toneMapped: false
    });
    material.forceSinglePass = true;
    configureEffectBlend(material, blend);
    return material;
}
const scratchAnchor = new THREE.Vector3();
const scratchTop = new THREE.Vector3();
const scratchUp = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchViewport = new THREE.Vector4();
const scratchTopPixels = new THREE.Vector2();
export function createSilhouetteOverlay(args) {
    const { entry } = args;
    const texture = createTextureFromImage(args.art);
    const uniforms = {
        artMap: {
            value: texture
        },
        artFrame: {
            value: new THREE.Vector4(0, 0, 1, 1)
        },
        patternOrigin: {
            value: new THREE.Vector2()
        },
        tileSize: {
            value: new THREE.Vector2(64, 64)
        },
        patternOffset: {
            value: new THREE.Vector2()
        },
        patternRotation: {
            value: 0
        },
        flatFill: {
            value: entry.fill === "tint" ? 1 : 0
        },
        flatColor: {
            value: entry.fill === "tint" ? averageArtColor(args.art) : new THREE.Color()
        },
        tint: {
            value: new THREE.Color(entry.appearance.tint ?? "#ffffff")
        },
        opacity: {
            value: entry.appearance.opacity
        }
    };
    const frameSize = resolveArtFrameSize(args.art, entry.flipbook);
    const imageAspect = frameSize ? frameSize.width / frameSize.height : 1;
    let patternScale = 1;
    const updateScreenUniforms = (renderer, camera)=>{
        const { anchor, height } = args.frame();
        renderer.getCurrentViewport(scratchViewport);
        camera.getWorldQuaternion(scratchQuaternion);
        scratchUp.set(0, 1, 0).applyQuaternion(scratchQuaternion);
        scratchAnchor.copy(anchor).project(camera);
        scratchTop.copy(anchor).addScaledVector(scratchUp, height).project(camera);
        const toPixels = (ndc, target)=>target.set(scratchViewport.x + (ndc.x + 1) / 2 * scratchViewport.z, scratchViewport.y + (ndc.y + 1) / 2 * scratchViewport.w);
        const origin = toPixels(scratchAnchor, uniforms.patternOrigin.value);
        const top = toPixels(scratchTop, scratchTopPixels);
        const avatarHeightPx = Math.max(1, top.distanceTo(origin));
        const tileHeight = Math.max(2, avatarHeightPx * SILHOUETTE_TILE_HEIGHT_FRACTION * entry.patternScale * patternScale);
        uniforms.tileSize.value.set(tileHeight * imageAspect, tileHeight);
    };
    const materials = [];
    const meshes = [];
    for (const source of args.sources){
        const sourceMaterial = surfaceMaterial(source, args.materialOf);
        if (!sourceMaterial) continue;
        const material = createOverlayMaterial(sourceMaterial, uniforms, entry.appearance.blend);
        const overlay = source instanceof THREE.SkinnedMesh ? new THREE.SkinnedMesh(source.geometry, material) : new THREE.Mesh(source.geometry, material);
        if (overlay instanceof THREE.SkinnedMesh) {
            const skinned = source;
            overlay.bindMode = skinned.bindMode;
            overlay.bind(skinned.skeleton, skinned.bindMatrix);
        }
        overlay.morphTargetInfluences = source.morphTargetInfluences;
        overlay.morphTargetDictionary = source.morphTargetDictionary;
        overlay.name = `AvatarSilhouetteVFX:${entry.id}:${source.name}`;
        overlay.renderOrder = SILHOUETTE_RENDER_ORDER;
        overlay.frustumCulled = false;
        overlay.onBeforeRender = (renderer, _scene, camera)=>updateScreenUniforms(renderer, camera);
        source.add(overlay);
        materials.push(material);
        meshes.push(overlay);
    }
    return {
        meshes,
        uniforms,
        setPatternState (state) {
            uniforms.patternOffset.value.set(state.offsetX, state.offsetY);
            uniforms.patternRotation.value = state.rotation;
            patternScale = Math.max(0.0001, state.scale);
            uniforms.opacity.value = state.opacity;
            uniforms.artFrame.value.set(state.frame.offsetX, state.frame.offsetY, state.frame.repeatX, state.frame.repeatY);
        },
        dispose () {
            for (const mesh of meshes)mesh.removeFromParent();
            for (const material of materials)material.dispose();
            texture.dispose();
            meshes.length = 0;
            materials.length = 0;
        }
    };
}


//# sourceURL=silhouetteOverlay.ts