// src/core/VRMController.js

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation';
import { CONFIG } from '../../config/default.config.js';
import { createLogger, resolvePath } from '../utils/helpers.js';

const logger = createLogger('VRMController', CONFIG.debug.logLevel);

export class VRMController {
  constructor(sceneManager) {
    this.sceneManager = sceneManager;
    this.vrm = null;
    this.gltf = null;
    this.sourceKey = null;
    this.sourceUrl = null;
    this.loader = null;
    this.humanoid = null;
    this.expressionManager = null;
    this.lookAt = null;
    this.isLoaded = false;
  }

  async load(path) {
    const resolvedPath = resolvePath(path);
    logger.info(`Loading VRM from ${resolvedPath} (raw path: ${path})`);
    const t0 = performance.now();

    this.loader = new GLTFLoader();
    this.loader.crossOrigin = 'anonymous';

    // Some export pipelines (e.g. Blender add-ons with texture compression)
    // use KHR_texture_basisu (KTX2) instead of plain PNG/JPEG. Without a
    // registered decoder, loading these textures fails silently -
    // no error, texture.image simply stays empty. The transcoder path points
    // to the local node_modules; resolved via import.meta.url so that it works
    // both in index.html (/) and in the overlay (/overlay/).
    const basisTranscoderPath = new URL('../../node_modules/three/examples/jsm/libs/basis/', import.meta.url)
      .href;
    const ktx2Loader = new KTX2Loader()
      .setTranscoderPath(basisTranscoderPath)
      .detectSupport(this.sceneManager.renderer);
    this.loader.setKTX2Loader(ktx2Loader);
    // Analogous safety net for compressed geometry (EXT_meshopt_compression).
    this.loader.setMeshoptDecoder(MeshoptDecoder);

    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

    try {
      // We load the bytes ourselves (instead of loader.loadAsync(url)) so that we can
      // look inside BEFORE the actual parsing and, if needed, repair broken VRM0
      // shader names (see _patchVRM0Shaders).
      const rawBuffer = await this._fetchArrayBufferWithProgress(resolvedPath);
      const patchedBuffer = this._patchVRM0Shaders(rawBuffer);
      const baseURL = THREE.LoaderUtils.extractUrlBase(resolvedPath);
      const gltf = await this.loader.parseAsync(patchedBuffer, baseURL);

      const loadMs = (performance.now() - t0).toFixed(0);
      logger.debug(`GLTF/VRM fetch+parse done in ${loadMs}ms`);
      logger.debug('gltf.userData:', gltf.userData);
      logger.debug(
        `VRM spec: ${gltf.userData?.vrmCore ? 'VRM 1.0 (vrmCore)' : gltf.userData?.vrm ? 'VRM (see meta)' : 'unknown'}`,
      );

      this.vrm = gltf.userData.vrm;
      this.gltf = gltf;
      this.sourceKey = resolvedPath;
      this.sourceUrl = resolvedPath;

      if (!this.vrm) {
        logger.error(
          'gltf.userData contains no "vrm" object - VRMLoaderPlugin recognized nothing. Full userData:',
          gltf.userData,
        );
        throw new Error('No VRM data found in loaded file');
      }

      logger.info(
        `VRM Meta: name="${this.vrm.meta?.name}" version="${this.vrm.meta?.metaVersion || this.vrm.meta?.specVersion}" author="${this.vrm.meta?.authors?.join(', ') || this.vrm.meta?.author}"`,
      );

      // Mesh/material/texture inventory BEFORE the performance optimizations,
      // so that in case of an error you can see what was loaded at all.
      this._logSceneInventory(gltf.scene);

      // Performance optimizations
      const preVerts = this._countVertices(gltf.scene);
      if (CONFIG.performance.aggressiveSkeletonOptimization) {
        // With complex extra skeletons (e.g. wing bones) this can break/distort
        // bind poses - see the comment in default.config.js.
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.combineSkeletons(gltf.scene);
      } else {
        logger.debug(
          'aggressiveSkeletonOptimization is off - removeUnnecessaryVertices/combineSkeletons are skipped (safer for complex skeletons).',
        );
      }
      // combineMorphs removes all morph targets not bound to expressions
      // (e.g. Fcl_BRW_*, Fcl_HA_*) - hence only optional.
      if (CONFIG.performance.combineMorphs) {
        VRMUtils.combineMorphs(this.vrm);
      }
      const postVerts = this._countVertices(gltf.scene);
      logger.debug(`Vertex optimization: ${preVerts} -> ${postVerts}`);

      // Setup shadows and culling
      let meshCount = 0;
      let repairedCount = 0;
      let metalnessRepairedCount = 0;
      let toneMappingDisabledCount = 0;
      const {
        neutralizeBlackBaseColor = true,
        neutralizeBlackEmissive = true,
        resetUnconfiguredMetalness = true,
        disableToneMappingOnUnlitEmissive = true,
        blackThreshold = 0.05,
      } = CONFIG.materialRepair ?? {};
      this.vrm.scene.traverse((obj) => {
        obj.frustumCulled = false;
        obj.castShadow = true;
        obj.receiveShadow = false;

        if (obj.isMesh && obj.material) {
          meshCount++;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            // MToon material optimization
            if (mat.userData?.mtoon) {
              mat.userData.mtoon.receiveShadow = false;
            }

            // Repair 1: some MMD->Blender->VRM export pipelines export
            // materials without the MToon extension (see extensionsUsed log) as
            // bare PBR materials, but write a (nearly)
            // black baseColorFactor, EVEN THOUGH a real, correctly painted
            // texture is assigned. Result: texture color x black = black
            // - the texture is technically there, but invisible. Detectable by:
            // real texture (map) present + color nearly black. In that case, reset the
            // factor to neutral white so that the texture
            // shows up in its own colors again.
            if (neutralizeBlackBaseColor && mat.map && mat.color) {
              const { r, g, b } = mat.color;
              if (r <= blackThreshold && g <= blackThreshold && b <= blackThreshold) {
                logger.warn(
                  `Material "${mat.name}": baseColor was nearly black (#${mat.color.getHexString()}) DESPITE a present map texture "${mat.map.name || mat.map.uuid}" - probably an export error. Resetting factor to white.`,
                );
                mat.color.setRGB(1, 1, 1);
                repairedCount++;
              }
            }

            // Repair 2: same logic, in case the actual texture is not in
            // "map" (baseColorTexture) but in "emissiveMap"
            // (emissiveTexture) - some MMD converters do this to emulate an
            // "unlit" look, but forget to set emissiveFactor
            // to white (the glTF default is [0,0,0] = off).
            if (neutralizeBlackEmissive && mat.emissiveMap && mat.emissive) {
              const { r, g, b } = mat.emissive;
              if (r <= blackThreshold && g <= blackThreshold && b <= blackThreshold) {
                logger.warn(
                  `Material "${mat.name}": emissive was nearly black (#${mat.emissive.getHexString()}) DESPITE a present emissiveMap texture "${mat.emissiveMap.name || mat.emissiveMap.uuid}" - probably an export error. Resetting emissive to white.`,
                );
                mat.emissive.setRGB(1, 1, 1);
                repairedCount++;
              }
            }

            // Repair 3: metalness=1 AND roughness=1 at the same time is exactly
            // the glTF spec default when metallicFactor/roughnessFactor were not
            // set in the file at all - no character material
            // (skin/hair/cloth) is realistically 100% metal. Without an environment
            // map in the scene, a metalness=1 material reflects almost nothing
            // (metals have no diffuse reflection) and therefore looks almost
            // black, regardless of baseColor/texture. Resetting metalness
            // makes the diffuse color/texture information visible again.
            if (resetUnconfiguredMetalness && mat.metalness === 1 && mat.roughness === 1) {
              logger.warn(
                `Material "${mat.name}": metalness=1 + roughness=1 (unconfigured glTF default) without an environment map in the scene - material would be practically black. Resetting metalness to 0.`,
              );
              mat.metalness = 0;
              metalnessRepairedCount++;
            }

            // Repair 4: materials without a real baseColorTexture (map),
            // but WITH an emissiveMap, are effectively "unlit" - their color comes
            // 1:1 from the texture, independent of scene light. The global
            // ACESFilmicToneMapping + increased exposure (see SceneManager,
            // intended for normal PBR-lit materials) would push
            // an already bright unlit texture (esp. skin) additionally
            // towards white and eat fine color gradients (e.g. the
            // lavender gradient at wing tips). toneMapped=false exempts
            // ONLY this material from the exposure curve and shows its
            // texture colors as authored - without touching the curve for real
            // PBR materials (e.g. other, cleanly exported models).
            if (disableToneMappingOnUnlitEmissive && !mat.map && mat.emissiveMap) {
              mat.toneMapped = false;
              mat.needsUpdate = true;
              toneMappingDisabledCount++;
            }
          }
        }
      });
      logger.debug(`Shadow/culling set on ${meshCount} meshes`);
      if (repairedCount > 0) {
        logger.info(
          `${repairedCount} material(s) with black baseColor/emissive despite a present texture were repaired automatically.`,
        );
      }
      if (toneMappingDisabledCount > 0) {
        logger.info(
          `${toneMappingDisabledCount} material(s) (unlit emissiveMap) exempted from ACES tone mapping (toneMapped=false) so that texture color gradients are not blown out.`,
        );
      }
      if (metalnessRepairedCount > 0) {
        logger.info(
          `${metalnessRepairedCount} material(s) with unconfigured metalness=1/roughness=1 reset to metalness=0.`,
        );
      }

      this.sceneManager.addToScene(this.vrm.scene);

      this.humanoid = this.vrm.humanoid;
      this.expressionManager = this.vrm.expressionManager;
      this.lookAt = this.vrm.lookAt;
      this.isLoaded = true;

      this._logHumanoidBones();
      this._logExpressions();
      this._logSpringBones();

      logger.info(
        `VRM loaded and configured successfully (total time incl. setup: ${(performance.now() - t0).toFixed(0)}ms)`,
      );
      return this.vrm;
    } catch (err) {
      logger.error(`Failed to load VRM from ${resolvedPath}`, err);
      throw err;
    }
  }

  /**
   * Loads a file as an ArrayBuffer and logs the progress while doing so.
   * Replaces loader.loadAsync()'s built-in download so that we get access
   * to the raw bytes (for _patchVRM0Shaders).
   */
  async _fetchArrayBufferWithProgress(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} while loading ${url}`);
    }

    const contentLength = response.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : 0;

    if (!response.body || !total) {
      const buf = await response.arrayBuffer();
      logger.debug(
        `Download finished: ${buf.byteLength} bytes (server sent no Content-Length, no progress possible)`,
      );
      return buf;
    }

    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      const pct = ((received / total) * 100).toFixed(1);
      logger.debug(`GLTF download progress: ${pct}% (${received}/${total} bytes)`);
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged.buffer;
  }

  /**
   * VRM0 files store MToon material properties in
   * extensions.VRM.materialProperties[] with a "shader" name such as
   * "VRM/MToon". The three-vrm loader (VRMMaterialsV0CompatPlugin) only builds
   * a real MToon material from it if this string matches a known name EXACTLY
   * (case-sensitive, without whitespace).
   * Some export pipelines (e.g. Blender add-ons, re-exported/
   * edited files) write slightly deviating strings here -
   * the loader then silently falls back to a textureless, black default PBR
   * material for that material. This manifests
   * exactly as a "pale/wrongly colored model" without an
   * error being thrown anywhere.
   *
   * This function checks all materialProperties entries, normalizes
   * known names (trim + case-insensitive comparison) and rebuilds the GLB
   * if anything was corrected. For VRM1 files (no
   * extensions.VRM.materialProperties) or clean VRM0 files this is
   * a no-op and the original buffer is returned unchanged.
   */
  _patchVRM0Shaders(buffer) {
    const KNOWN_SHADERS = [
      'VRM/MToon',
      'VRM/UnlitTexture',
      'VRM/UnlitTransparent',
      'VRM/UnlitCutout',
      'VRM/UnlitTransparentZWrite',
      'VRM_USE_GLTFSHADER',
    ];

    if (buffer.byteLength < 20) return buffer;

    const headerView = new Uint8Array(buffer, 0, 4);
    const magic = String.fromCharCode(...headerView);
    if (magic !== 'glTF') {
      logger.debug('File is not a binary glTF (.glb) - skipping VRM0 shader check.');
      return buffer;
    }

    const dv = new DataView(buffer);
    const jsonChunkLength = dv.getUint32(12, true);
    const jsonChunkType = String.fromCharCode(...new Uint8Array(buffer, 16, 4));
    if (jsonChunkType !== 'JSON') {
      logger.warn(
        `First GLB chunk has type "${jsonChunkType}" instead of "JSON" - skipping VRM0 shader check.`,
      );
      return buffer;
    }

    let json;
    try {
      const jsonText = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonChunkLength));
      json = JSON.parse(jsonText);
    } catch (e) {
      logger.warn('GLB JSON chunk could not be parsed - skipping VRM0 shader check.', e);
      return buffer;
    }

    this._logImageAndExtensionInfo(json);

    const materialProperties = json.extensions?.VRM?.materialProperties;
    if (!materialProperties) {
      logger.debug(
        'No extensions.VRM.materialProperties found (probably VRM1 or not a VRM) - shader check not applicable.',
      );
      return buffer;
    }

    let patchedCount = 0;
    materialProperties.forEach((mp, i) => {
      const original = mp.shader;
      const trimmed = String(original ?? '').trim();
      const match = KNOWN_SHADERS.find((s) => s.toLowerCase() === trimmed.toLowerCase());
      if (match && match !== original) {
        logger.warn(
          `Material[${i}] "${mp.name}": shader "${original}" -> normalized to "${match}" (whitespace/case mismatch, probably caused by re-export/Blender)`,
        );
        mp.shader = match;
        patchedCount++;
      } else if (!match) {
        logger.warn(
          `Material[${i}] "${mp.name}": unknown shader "${original}" - will NOT be recognized as MToon, three-vrm uses the default PBR fallback (usually black/textureless). The file would need to be fixed in the export tool.`,
        );
      }
    });

    if (patchedCount === 0) {
      logger.debug(
        `VRM0 materialProperties checked (${materialProperties.length} entries): all shader names already valid, no patch needed.`,
      );
      return buffer;
    }

    logger.info(
      `${patchedCount} material shader name(s) corrected automatically - rebuilding GLB with patched JSON...`,
    );

    // Rebuild the GLB: header + new (4-byte-aligned) JSON chunk +
    // all remaining chunks (usually the BIN chunk with textures/meshes)
    // copied 1:1 unchanged.
    let newJsonBytes = new TextEncoder().encode(JSON.stringify(json));
    const pad = (4 - (newJsonBytes.length % 4)) % 4;
    if (pad > 0) {
      const padded = new Uint8Array(newJsonBytes.length + pad);
      padded.set(newJsonBytes);
      padded.fill(0x20, newJsonBytes.length); // glTF spec: JSON chunk is padded with spaces
      newJsonBytes = padded;
    }

    const restStart = 20 + jsonChunkLength;
    const restBytes = new Uint8Array(buffer, restStart);
    const newTotalLength = 12 + 8 + newJsonBytes.length + restBytes.length;

    const out = new ArrayBuffer(newTotalLength);
    const outU8 = new Uint8Array(out);
    const outDv = new DataView(out);

    outU8.set(new Uint8Array(buffer, 0, 4), 0); // magic "glTF"
    outU8.set(new Uint8Array(buffer, 4, 4), 4); // version
    outDv.setUint32(8, newTotalLength, true); // total length (recalculated)
    outDv.setUint32(12, newJsonBytes.length, true); // JSON chunk length (new)
    outU8.set(new Uint8Array(buffer, 16, 4), 16); // chunk type "JSON"
    outU8.set(newJsonBytes, 20);
    outU8.set(restBytes, 20 + newJsonBytes.length);

    return out;
  }

  /**
   * Logs glTF-wide extension/image info, independent of VRM0/VRM1.
   * Important to explain silent texture loading failures: KHR_texture_basisu
   * (KTX2/Basis) and EXT_texture_webp need an extra registered
   * decoder (loader.setKTX2Loader(...) etc.) - if it is missing, texture.image
   * simply stays empty, without an error showing up anywhere.
   */
  _logImageAndExtensionInfo(json) {
    const used = json.extensionsUsed || [];
    const required = json.extensionsRequired || [];
    logger.debug(`glTF extensionsUsed: ${used.length ? used.join(', ') : '(none)'}`);
    if (required.length) {
      logger.debug(`glTF extensionsRequired: ${required.join(', ')}`);
    }

    const NEEDS_DECODER = {
      KHR_texture_basisu: 'KTX2Loader (loader.setKTX2Loader)',
      EXT_texture_webp: 'usually no extra decoder needed, but check browser support',
      EXT_meshopt_compression: 'MeshoptDecoder (loader.setMeshoptDecoder) - affects geometry, not textures',
    };
    const relevant = used.filter((e) => NEEDS_DECODER[e]);
    if (relevant.length) {
      for (const ext of relevant) {
        logger.warn(
          `File uses "${ext}" - requires ${NEEDS_DECODER[ext]}. If this loader did not register it: textures/meshes fail to load SILENTLY (no error, just empty).`,
        );
      }
    }

    const images = json.images || [];
    logger.debug(`glTF images[]: ${images.length} entries`);
    images.forEach((img, i) => {
      const info = img.uri
        ? `uri="${img.uri.slice(0, 60)}${img.uri.length > 60 ? '...' : ''}"`
        : `bufferView=${img.bufferView}, mimeType="${img.mimeType}"`;
      logger.debug(`  images[${i}]: ${info}`);
    });
  }

  _countVertices(root) {
    let count = 0;
    root.traverse((obj) => {
      if (obj.isMesh && obj.geometry?.attributes?.position) {
        count += obj.geometry.attributes.position.count;
      }
    });
    return count;
  }

  _logSceneInventory(root) {
    const meshes = [];
    const materials = new Set();
    const textures = new Set();

    root.traverse((obj) => {
      if (obj.isMesh) {
        meshes.push({
          name: obj.name,
          vertices: obj.geometry?.attributes?.position?.count ?? 0,
          material: Array.isArray(obj.material)
            ? obj.material.map((m) => m.name).join('+')
            : obj.material?.name,
        });
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          materials.add(mat);
          for (const key of [
            'map',
            'normalMap',
            'emissiveMap',
            'shadeMultiplyTexture',
            'matcapTexture',
            'rimMultiplyTexture',
          ]) {
            if (mat[key]) textures.add(mat[key]);
          }
        }
      }
    });

    logger.debug(
      `Scene inventory: ${meshes.length} meshes, ${materials.size} materials, ${textures.size} textures`,
    );
    for (const m of meshes) {
      logger.debug(`  Mesh "${m.name}": ${m.vertices} Vertices, Material="${m.material}"`);
    }
    for (const mat of materials) {
      const alphaInfo = `transparent=${mat.transparent} opacity=${mat.opacity} alphaTest=${mat.alphaTest} color=#${mat.color?.getHexString?.() ?? '?'} emissive=#${mat.emissive?.getHexString?.() ?? '?'} metalness=${mat.metalness ?? '-'} roughness=${mat.roughness ?? '-'}`;
      const texSlots = [
        'map',
        'normalMap',
        'emissiveMap',
        'aoMap',
        'metalnessMap',
        'roughnessMap',
        'alphaMap',
        'bumpMap',
        'lightMap',
        'specularMap',
      ];
      const setSlots = texSlots.filter((k) => mat[k]);
      logger.debug(
        `  Material "${mat.name}" (${mat.type}): ${alphaInfo} | texture slots: ${setSlots.length ? setSlots.join(', ') : '(none)'}`,
      );
    }
    let missingTextures = 0;
    for (const tex of textures) {
      if (!tex.image) {
        missingTextures++;
        logger.warn(
          `  Texture "${tex.name || tex.uuid}" got no image object loaded (possibly 404/CORS error)`,
        );
      }
    }
    if (missingTextures === 0) {
      logger.debug(`  All ${textures.size} referenced textures have an image object loaded`);
    }
  }

  _logHumanoidBones() {
    if (!this.humanoid) {
      logger.warn('No humanoid rig found - posing/animations will not work');
      return;
    }
    const boneNames = Object.keys(this.humanoid.humanBones || {});
    const missing = boneNames.filter((name) => !this.humanoid.getRawBoneNode(name));
    logger.debug(
      `Humanoid bones: ${boneNames.length} mapped${missing.length ? `, ${missing.length} missing: ${missing.join(', ')}` : ''}`,
    );
  }

  _logExpressions() {
    if (!this.expressionManager) {
      logger.warn('No expressionManager found - facial expressions/LipSync will not work');
      return;
    }
    const available = this.getAvailableExpressions();
    logger.info(`Raw morph targets without VRM expression: ${this.getUnboundMorphNames().length}`);
    logger.debug(
      `Expressions available (${available.length}/${CONFIG.expressions.all.length + CONFIG.expressions.lipSyncVisemes.length} expected): ${available.join(', ')}`,
    );
  }

  _logSpringBones() {
    const springManager = this.vrm?.springBoneManager;
    if (!springManager) {
      logger.debug('No SpringBoneManager on this VRM (no physics jiggle, e.g. hair/skirts rigid)');
      return;
    }
    const jointCount = springManager.joints?.size ?? 0;
    const colliderCount = springManager.colliderGroups?.length ?? 0;
    logger.debug(`SpringBones: ${jointCount} joints, ${colliderCount} collider groups`);
  }

  getBoneNode(boneName) {
    if (!this.humanoid) return null;
    return this.humanoid.getNormalizedBoneNode(boneName) || this.humanoid.getRawBoneNode(boneName);
  }

  getRawBoneNode(boneName) {
    if (!this.humanoid) return null;
    return this.humanoid.getRawBoneNode(boneName);
  }

  // Some VRMs (notably custom exports) contain useful facial morph targets
  // that are not registered as VRM expressions. Keep those channels usable
  // without changing the model file itself.
  setCustomMorphValue(name, value) {
    if (!this.vrm?.scene || !name) return false;
    const target = Math.max(0, Math.min(1, Number(value) || 0));
    let found = false;
    this.vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary || !obj.morphTargetInfluences) return;
      const index = obj.morphTargetDictionary[name];
      if (index == null) return;
      obj.morphTargetInfluences[index] = target;
      found = true;
    });
    return found;
  }

  hasCustomMorph(name) {
    if (!this.vrm?.scene || !name) return false;
    let found = false;
    this.vrm.scene.traverse((obj) => {
      if (obj.isMesh && obj.morphTargetDictionary && obj.morphTargetDictionary[name] != null) found = true;
    });
    return found;
  }

  setExpression(name, value) {
    if (!this.expressionManager) return false;

    if (this.expressionManager.getExpression(name)) {
      let clampedValue = Math.max(0, Math.min(1, value));
      const maxForThis = CONFIG.expressions.maxIntensity?.[name];
      if (maxForThis != null) {
        clampedValue = Math.min(clampedValue, maxForThis);
      }
      this.expressionManager.setValue(name, clampedValue);
      return true;
    }

    // Not a registered VRM expression: fall back to the raw morph target
    // (e.g. Fcl_BRW_*, Fcl_MTH_Up, Fcl_HA_*). Those are unbound in the VRM.
    if (this.hasCustomMorph(name)) {
      return this.setCustomMorphValue(name, value);
    }

    logger.warn(`Expression "${name}" not found`);
    return false;
  }

  getExpressionValue(name) {
    if (!this.expressionManager) return 0;
    if (this.expressionManager.getExpression(name)) {
      return this.expressionManager.getValue(name) || 0;
    }
    return this.getCustomMorphValue(name);
  }

  getCustomMorphValue(name) {
    if (!this.vrm?.scene || !name) return 0;
    let value = 0;
    this.vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary || !obj.morphTargetInfluences) return;
      const index = obj.morphTargetDictionary[name];
      if (index != null) value = Math.max(value, obj.morphTargetInfluences[index] || 0);
    });
    return value;
  }

  // All morph target names of the model that are NOT bound to a VRM expression
  // (only these are safe to drive directly; bound ones are rewritten by
  // vrm.update() every frame).
  getUnboundMorphNames() {
    if (!this.vrm?.scene) return [];
    const boundNames = new Set();
    const exprs = this.expressionManager?.expressions;
    for (const expr of Array.isArray(exprs) ? exprs : []) {
      for (const bind of expr.binds ?? expr._binds ?? []) {
        for (const prim of bind.primitives ?? []) {
          const dict = prim?.morphTargetDictionary;
          if (!dict) continue;
          for (const [n, i] of Object.entries(dict)) if (i === bind.index) boundNames.add(n);
        }
      }
    }
    const names = new Set();
    this.vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary) return;
      for (const n of Object.keys(obj.morphTargetDictionary)) if (!boundNames.has(n)) names.add(n);
    });
    return [...names];
  }

  resetExpressions() {
    if (!this.expressionManager) return;

    for (const expr of CONFIG.expressions.all) {
      if (this.expressionManager.getExpression(expr)) {
        this.expressionManager.setValue(expr, 0);
      }
    }
    for (const viseme of CONFIG.expressions.lipSyncVisemes) {
      if (this.expressionManager.getExpression(viseme)) {
        this.expressionManager.setValue(viseme, 0);
      }
    }

    // Set neutral to 1
    if (this.expressionManager.getExpression('neutral')) {
      this.expressionManager.setValue('neutral', 1);
    }

    // Also clear model-specific morph targets which are not registered as
    // VRM expressions (for example Fcl_BRW_*). The normal expression reset
    // cannot touch those channels.
    // (`this.scene` did not exist, so this block never ran before.)
    if (this.vrm?.scene) {
      const unbound = new Set(this.getUnboundMorphNames());
      this.vrm.scene.traverse((obj) => {
        if (!obj.isMesh || !obj.morphTargetDictionary || !obj.morphTargetInfluences) return;
        for (const [name, index] of Object.entries(obj.morphTargetDictionary)) {
          if (index != null && (unbound.has(name) || /^(brow|brows)/i.test(name))) {
            obj.morphTargetInfluences[index] = 0;
          }
        }
      });
    }
  }

  getAvailableExpressions() {
    if (!this.expressionManager) return [];

    const names = new Set();
    const configuredExpressions = [...CONFIG.expressions.all, ...CONFIG.expressions.lipSyncVisemes, 'blink'];
    for (const name of configuredExpressions) {
      if (this.expressionManager.getExpression(name)) names.add(name);
    }

    // Keep model-specific facial channels available as well (for example
    // browRaise or eyeSquint). They are not part of the VRM standard list.
    const managerExpressions = this.expressionManager.expressions;
    if (Array.isArray(managerExpressions)) {
      for (const expression of managerExpressions) {
        const name = expression?.expressionName || expression?.name;
        if (name) names.add(name);
      }
    } else if (managerExpressions instanceof Map) {
      for (const name of managerExpressions.keys()) names.add(name);
    }

    for (const name of this.getUnboundMorphNames()) names.add(name);

    return [...names];
  }

  update(deltaTime) {
    if (this.vrm) {
      this.vrm.update(deltaTime);
    }
  }

  dispose() {
    if (this.vrm) {
      this.sceneManager.removeFromScene(this.vrm.scene);
      this.vrm = null;
    }
    this.gltf = null;
    this.sourceKey = null;
    this.sourceUrl = null;
    this.isLoaded = false;
    logger.info('VRM disposed');
  }
}
