// src/core/ToonShader.js
//
// "Endfield" look for VRM/MToon, without replacing the shader.
//
// The model is rendered by three-vrm with MToon (ShaderMaterial). Instead of
// building a custom material (and thereby losing everything MToon already
// provides: outline, matcap, UV animation, textures ...), the MToon fragment
// shader is selectively EXTENDED at compile time (onBeforeCompile + string
// patch at stable anchor points). Every patch is guarded: if an anchor is
// missing (e.g. a different three-vrm version), the material stays unchanged
// and a warning is logged instead of producing a broken shader.
//
// What the patch adds (everything switchable via uniforms, "enabled=false" = original):
//   - shadow colour from the TEXTURE (instead of a flat colour) -> painted details
//     are preserved in shadow, with cool tint, saturation and brightness
//   - second, darker "core" shadow step (also for cast shadows)
//   - warm fringe at the light/dark boundary ("blush")
//   - form depth: undersides darker (hemisphere), ground contact (height), creases
//   - stepped specular highlight (hair/cloth/skin adjustable separately)
//   - rim light with its own direction (relative to the camera), stepped, texture-tinted
//   - outline with texture colour
// Plus (CPU side): outline width/colour, normal map strength, scene lights, exposure.
//
// The pure patch function (patchMToonFragment) has no THREE dependency
// and is therefore testable in Node.

import * as THREE from 'three';

export const TOON_PATCH_ID = 'nova-endfield-1';

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

const GLSL_DECL = `
// ===== Nova Endfield toon extension =====
uniform float uEFOn;
uniform float uKeyLum;       // luminance of the strongest directional light (= key)
uniform vec4  uCat;          // x effects(0/1), y specular mul, z rim mul, w shadow mul
uniform vec3  uShadeTint;
uniform vec3  uShade;        // x value, y saturation, z albedoMix
uniform vec3  uCoreColor;
uniform vec4  uCore;         // x strength, y threshold, z softness, w value
uniform float uCastCore;
uniform vec3  uTermColor;
uniform vec2  uTerm;         // x strength, y width
uniform vec3  uGroundColor;
uniform vec4  uDepth;        // x hemi, y height strength, z y bottom, w y top
uniform vec2  uCrease;       // x strength, y scale
uniform float uSat;
uniform vec3  uRimColor;
uniform vec4  uRim;          // x strength, y power, z threshold, w softness
uniform vec3  uRim2;         // x lift, y lightSide, z albedo
uniform vec3  uRimDirV;      // view-space direction TOWARDS the rim light
uniform vec3  uSpecColor;
uniform vec4  uSpec;         // x strength, y size, z softness, w albedo
uniform vec2  uOutline;      // x albedo mix, y boost

float gEFDotNL = 1.0;
float gEFShadow = 1.0;
float gEFShift = 0.0;
bool  gEFIsKey = true;
vec3  gKeyDir = vec3( 0.0, 1.0, 0.0 );
float gKeyLum = -1.0;
float gKeyShadow = 1.0;

vec3 efSat( const in vec3 c, const in float s ) {
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  return max( mix( vec3( l ), c, s ), vec3( 0.0 ) );
}

`;

const GLSL_TOON_COLOR = `
vec3 efToonColor( const in MToonMaterial material, const in float shading ) {
  vec3 base = mix( material.shadeColor, material.diffuseColor, shading );
  // Only the key light gets the Endfield shading; fill lights keep
  // the model ramp (otherwise their dark shadow adds up and everything turns grey).
  if ( uEFOn < 0.5 || uCat.x < 0.5 || !gEFIsKey ) return base;

  vec3 albedo = material.diffuseColor;

  // Shadow colour from the texture: painted details stay visible in shadow.
  vec3 shade1 = efSat( albedo, uShade.y ) * uShadeTint * uShade.x;
  shade1 = mix( material.shadeColor, shade1, clamp( uShade.z * uCat.w, 0.0, 1.0 ) );

  // Second, darker step (core shadow) + cast shadows.
  float coreMask = 1.0 - smoothstep( uCore.y - uCore.z, uCore.y + uCore.z, gEFDotNL );
  coreMask = max( coreMask, ( 1.0 - gEFShadow ) * uCastCore );
  coreMask *= uCore.x * uCat.w;
  vec3 shade2 = shade1 * uCoreColor * uCore.w;
  vec3 shadeCol = mix( shade1, shade2, clamp( coreMask, 0.0, 1.0 ) );

  vec3 col = mix( shadeCol, albedo, shading );

  // Warm fringe at the terminator line.
  float tb = exp( - pow( ( gEFDotNL + gEFShift ) / max( uTerm.y, 0.001 ), 2.0 ) );
  col = mix( col, col * uTermColor * 1.4, clamp( tb * uTerm.x * uCat.w, 0.0, 1.0 ) );
  return col;
}

`;

const GLSL_KEY_TRACK = `float efLum = dot( directLight.color, vec3( 0.3333 ) );
    gEFIsKey = efLum >= uKeyLum - 0.001;
    gEFDotNL = dotNL; gEFShadow = shadow; gEFShift = material.shadingShift;
    if ( gEFIsKey ) { gKeyLum = efLum; gKeyDir = directLight.direction; gKeyShadow = shadow; }
    float shading = getShading( dotNL, shadow, material.shadingShift );`;

const GLSL_FORM = `vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;

  if ( uEFOn > 0.5 && uCat.x > 0.5 ) {
    // Undersides darker (hemisphere light, cheap and effective for volume)
    vec3 nW = inverseTransformDirection( normal, viewMatrix );
    float efHemi = nW.y * 0.5 + 0.5;
    col *= mix( vec3( 1.0 ), mix( uGroundColor, vec3( 1.0 ), efHemi ), uDepth.x );
    // Ground contact: world height of the pixel
    vec3 efWorld = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
    float efLow = smoothstep( uDepth.w, uDepth.z, efWorld.y );
    col *= mix( vec3( 1.0 ), uGroundColor, efLow * uDepth.y );
    // Creases/edges via the change in the GEOMETRY normals (without normal map:
    // otherwise skin pores/fabric structure turn into grey noise)
    float efCrease = smoothstep( 0.05, 0.6, length( fwidth( nonPerturbedNormal ) ) * uCrease.y );
    col *= 1.0 - efCrease * uCrease.x;
  }`;

const GLSL_SPEC_RIM = `col += rimMix * rim;

  if ( uEFOn > 0.5 && uCat.x > 0.5 ) {
    float efNdv = saturate( dot( viewDir, normal ) );

    // stepped specular (key light)
    if ( uSpec.x > 0.0 && uCat.y > 0.0 && gKeyLum >= 0.0 ) {
      vec3 efH = normalize( gKeyDir + viewDir );
      float efNH = saturate( dot( normal, efH ) );
      float efSp = smoothstep( 1.0 - uSpec.y - uSpec.z, 1.0 - uSpec.y + uSpec.z, efNH );
      efSp *= smoothstep( 0.0, 0.25, dot( normal, gKeyDir ) ) * mix( 0.35, 1.0, gKeyShadow );
      vec3 efSc = mix( uSpecColor, uSpecColor * diffuseColor.rgb * 2.0, uSpec.w );
      col += efSc * efSp * uSpec.x * uCat.y;
    }

    // stepped rim, direction relative to the camera
    if ( uRim.x > 0.0 && uCat.z > 0.0 ) {
      float efFres = pow( saturate( 1.0 - efNdv + uRim2.x ), uRim.y );
      float efEdge = smoothstep( uRim.z - uRim.w, uRim.z + uRim.w, efFres );
      float efFace = saturate( dot( normal, uRimDirV ) );
      float efSide = mix( 1.0, smoothstep( 0.15, 0.75, efFace ), uRim2.y );
      vec3 efRc = mix( uRimColor, uRimColor * diffuseColor.rgb * 1.8, uRim2.z );
      col += efRc * efEdge * efSide * uRim.x * uCat.z;
    }
  }`;

const GLSL_OUTLINE = `vec3 efOc = outlineColorFactor.rgb;
    if ( uEFOn > 0.5 ) {
      efOc = mix( efOc, diffuseColor.rgb * outlineColorFactor.rgb * uOutline.y, uOutline.x );
    }
    col = efOc * mix( vec3( 1.0 ), col, outlineLightingMixFactor );`;

/**
 * Each replacement: anchor -> new text. `critical` = without this anchor
 * nothing is patched at all (the look would otherwise be half broken).
 */
const PATCHES = [
  {
    id: 'declarations',
    critical: true,
    from: 'struct MToonMaterial {',
    to: `${GLSL_DECL}struct MToonMaterial {`,
  },
  { id: 'toonColorFn', critical: true, from: 'vec3 getDiffuse(', to: `${GLSL_TOON_COLOR}vec3 getDiffuse(` },
  {
    id: 'diffuseRamp',
    critical: true,
    from: 'vec3 col = lightColor * BRDF_Lambert( mix( material.shadeColor, material.diffuseColor, shading ) );',
    to: 'vec3 col = lightColor * BRDF_Lambert( efToonColor( material, shading ) );',
  },
  {
    id: 'keyLight',
    critical: true,
    all: true,
    from: 'float shading = getShading( dotNL, shadow, material.shadingShift );',
    to: GLSL_KEY_TRACK,
  },
  {
    id: 'albedoGrade',
    critical: false,
    from: '#include <alphatest_fragment>',
    to: '#include <alphatest_fragment>\n  if ( uEFOn > 0.5 && uCat.x > 0.5 ) { diffuseColor.rgb = efSat( diffuseColor.rgb, uSat ); }',
  },
  {
    id: 'formShading',
    critical: false,
    from: 'vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;',
    to: GLSL_FORM,
  },
  { id: 'specularRim', critical: false, from: 'col += rimMix * rim;', to: GLSL_SPEC_RIM },
  {
    id: 'outline',
    critical: false,
    from: 'col = outlineColorFactor.rgb * mix( vec3( 1.0 ), col, outlineLightingMixFactor );',
    to: GLSL_OUTLINE,
  },
];

/**
 * Patches the MToon fragment shader.
 * @returns {{source:string|null, applied:string[], missing:string[]}}  source=null if a critical anchor is missing
 */
export function patchMToonFragment(src) {
  let out = src;
  const applied = [];
  const missing = [];
  for (const p of PATCHES) {
    if (!out.includes(p.from)) {
      missing.push(p.id);
      if (p.critical) return { source: null, applied, missing };
      continue;
    }
    out = p.all ? out.split(p.from).join(p.to) : out.replace(p.from, () => p.to);
    applied.push(p.id);
  }
  return { source: out, applied, missing };
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

const MTOON_KEYS = [
  'shadeColorFactor',
  'shadingShiftFactor',
  'shadingToonyFactor',
  'outlineWidthFactor',
  'outlineColorFactor',
  'outlineLightingMixFactor',
];

const deg = (d) => (d * Math.PI) / 180;

/** Direction the light comes from: azimuth 0 = from the front (+z), positive = towards +x. */
function dirFromAngles(azimuthDeg, elevationDeg) {
  const az = deg(azimuthDeg),
    el = deg(elevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}

export class ToonShaderController {
  /**
   * @param {object} vrm           loaded three-vrm VRM
   * @param {object} [opts]
   * @param {object} [opts.sceneManager]  provides .renderer and .lights ({key, fill, ambient})
   * @param {object} [opts.logger]
   */
  constructor(vrm, { sceneManager = null, logger = console } = {}) {
    this.vrm = vrm;
    this.sceneManager = sceneManager;
    this.logger = logger;
    this.materials = [];
    this.originals = new Map();
    this.catUniforms = new Map();
    this.patched = 0;
    this.skipped = 0;
    this.lastSettings = null;

    // Shared uniforms: one object, shared by all materials.
    const c = () => ({ value: new THREE.Color() });
    this.uniforms = {
      uEFOn: { value: 0 },
      uKeyLum: { value: 0 },
      uShadeTint: c(),
      uShade: { value: new THREE.Vector3(0.66, 1.15, 0.8) },
      uCoreColor: c(),
      uCore: { value: new THREE.Vector4(0.6, -0.25, 0.16, 0.75) },
      uCastCore: { value: 0.7 },
      uTermColor: c(),
      uTerm: { value: new THREE.Vector2(0.28, 0.14) },
      uGroundColor: c(),
      uDepth: { value: new THREE.Vector4(0.35, 0.25, 0.2, 1.1) },
      uCrease: { value: new THREE.Vector2(0.4, 12) },
      uSat: { value: 1 },
      uRimColor: c(),
      uRim: { value: new THREE.Vector4(0.7, 3.2, 0.45, 0.12) },
      uRim2: { value: new THREE.Vector3(0, 0.75, 0.35) },
      uRimDirV: { value: new THREE.Vector3(0, 0, -1) },
      uSpecColor: c(),
      uSpec: { value: new THREE.Vector4(0.45, 0.06, 0.03, 0.3) },
      uOutline: { value: new THREE.Vector2(0.55, 2.2) },
    };

    this._collect();
    this._captureLights();
  }

  // ---- Setup -----------------------------------------------------------

  _collect() {
    this.vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m?.isMToonMaterial || this.originals.has(m)) continue;
        const snap = {};
        for (const k of MTOON_KEYS) {
          const v = m[k];
          snap[k] = v?.isColor ? v.clone() : v;
        }
        snap.normalScale = m.normalScale?.clone?.() ?? null;
        this.originals.set(m, snap);
        this.materials.push(m);
        this._patchMaterial(m);
      }
    });
    this.logger.log?.(
      `[toon] ${this.materials.length} MToon materials, ${this.patched} patched` +
        (this.skipped ? `, ${this.skipped} skipped (shader anchor not found)` : ''),
    );
  }

  _patchMaterial(m) {
    const prevCompile = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey;
    const cat = { value: new THREE.Vector4(1, 1, 1, 1) };
    this.catUniforms.set(m, cat);

    // Attach uniforms immediately (material.uniforms is the object the renderer uses).
    Object.assign(m.uniforms, this.uniforms, { uCat: cat });

    m.onBeforeCompile = (shader, renderer) => {
      prevCompile?.call(m, shader, renderer);
      const result = patchMToonFragment(shader.fragmentShader);
      if (!result.source) {
        this.logger.warn?.(`[toon] "${m.name}": patch skipped, missing anchor: ${result.missing.join(', ')}`);
        return;
      }
      if (result.missing.length) {
        this.logger.warn?.(`[toon] "${m.name}": optional anchors missing: ${result.missing.join(', ')}`);
      }
      shader.fragmentShader = result.source;
    };
    m.customProgramCacheKey = () => `${prevKey ? prevKey.call(m) : ''}|${TOON_PATCH_ID}`;
    m.needsUpdate = true;

    // Pre-check for the statistics in the log (the real patch runs at compile time).
    if (patchMToonFragment(m.fragmentShader).source) this.patched++;
    else this.skipped++;
  }

  _captureLights() {
    const lights = this.sceneManager?.lights;
    const renderer = this.sceneManager?.renderer;
    this.lightBase = null;
    if (!lights) return;
    this.lightBase = {
      exposure: renderer?.toneMappingExposure ?? 1,
      key: lights.key
        ? {
            color: lights.key.color.clone(),
            intensity: lights.key.intensity,
            pos: lights.key.position.clone(),
          }
        : null,
      fill: lights.fill
        ? {
            color: lights.fill.color.clone(),
            intensity: lights.fill.intensity,
            pos: lights.fill.position.clone(),
          }
        : null,
      ambient: lights.ambient
        ? { color: lights.ambient.color.clone(), intensity: lights.ambient.intensity }
        : null,
    };
  }

  // ---- Apply ---------------------------------------------------------

  _classify(name, rules) {
    const test = (src) => {
      try {
        return new RegExp(src, 'i').test(name);
      } catch {
        return false;
      }
    };
    if (rules.exclude && test(rules.exclude)) return 'excluded';
    if (rules.hair && test(rules.hair)) return 'hair';
    if (rules.skin && test(rules.skin)) return 'skin';
    return 'cloth';
  }

  apply(s) {
    if (!s) return;
    this.lastSettings = s;
    const u = this.uniforms;
    const on = !!s.enabled;
    u.uEFOn.value = on ? 1 : 0;

    if (on) {
      u.uShadeTint.value.set(s.shadow.color);
      u.uShade.value.set(s.shadow.value, s.shadow.saturation, s.shadow.albedoMix);
      u.uCoreColor.value.set(s.shadow.coreColor);
      u.uCore.value.set(
        s.shadow.coreStrength,
        s.shadow.coreThreshold,
        s.shadow.coreSoftness,
        s.shadow.coreValue,
      );
      u.uCastCore.value = s.shadow.castCore;
      u.uTermColor.value.set(s.shadow.termColor);
      u.uTerm.value.set(s.shadow.termStrength, s.shadow.termWidth);
      u.uGroundColor.value.set(s.depth.groundColor);
      u.uDepth.value.set(
        s.depth.hemiStrength,
        s.depth.heightStrength,
        s.depth.heightBottom,
        Math.max(s.depth.heightTop, s.depth.heightBottom + 0.01),
      );
      u.uCrease.value.set(s.depth.crease, s.depth.creaseScale);
      u.uSat.value = s.grade.saturation;
      u.uRimColor.value.set(s.rim.color);
      u.uRim.value.set(s.rim.strength, s.rim.power, s.rim.threshold, s.rim.softness);
      u.uRim2.value.set(s.rim.lift, s.rim.lightSide, s.rim.albedo);
      u.uRimDirV.value.copy(dirFromAngles(s.rim.azimuth, s.rim.elevation));
      u.uSpecColor.value.set(s.specular.color);
      u.uSpec.value.set(s.specular.strength, s.specular.size, s.specular.softness, s.specular.albedo);
      u.uOutline.value.set(s.outline.albedo, 2.2);
    }

    const outlineColor = new THREE.Color(on ? s.outline.color : '#000000');
    for (const m of this.materials) {
      const o = this.originals.get(m);
      const kind = this._classify(m.name || '', s.rules);
      const cat = this.catUniforms.get(m).value;
      if (kind === 'excluded') cat.set(0, 0, 0, 0);
      else cat.set(1, s.specular[kind] ?? 1, 1, 1);

      if (on && kind !== 'excluded') {
        m.shadingShiftFactor = THREE.MathUtils.clamp(o.shadingShiftFactor + s.base.shadingShift, -1, 1);
        m.shadingToonyFactor = THREE.MathUtils.clamp(o.shadingToonyFactor + s.base.shadingToony, 0, 1);
      } else {
        m.shadingShiftFactor = o.shadingShiftFactor;
        m.shadingToonyFactor = o.shadingToonyFactor;
      }

      if (m.isOutline || o.outlineWidthFactor > 0) {
        if (on && kind !== 'excluded') {
          m.outlineWidthFactor = o.outlineWidthFactor * s.outline.widthScale;
          m.outlineColorFactor.copy(o.outlineColorFactor).lerp(outlineColor, s.outline.colorMix);
          m.outlineLightingMixFactor = s.outline.lightingMix;
        } else {
          m.outlineWidthFactor = o.outlineWidthFactor;
          m.outlineColorFactor.copy(o.outlineColorFactor);
          m.outlineLightingMixFactor = o.outlineLightingMixFactor;
        }
      }

      if (o.normalScale && m.normalMap && m.normalScale) {
        const k = on && kind !== 'excluded' ? s.detail.normalBoost : 1;
        m.normalScale.copy(o.normalScale).multiplyScalar(k);
      }
      m.uniformsNeedUpdate = true;
    }

    this._applyLights(on ? s.lighting : null);
  }

  _updateKeyLuminance() {
    const lights = this.sceneManager?.lights;
    let max = 0;
    for (const l of [lights?.key, lights?.fill]) {
      if (!l) continue;
      max = Math.max(max, ((l.color.r + l.color.g + l.color.b) / 3) * l.intensity);
    }
    this.uniforms.uKeyLum.value = max;
  }

  _applyLights(l) {
    const lights = this.sceneManager?.lights;
    const renderer = this.sceneManager?.renderer;
    const base = this.lightBase;
    if (!lights || !base) return;
    this._applyLightsRaw(l, lights, renderer, base);
    this._updateKeyLuminance();
  }

  _applyLightsRaw(l, lights, renderer, base) {
    if (!l || !l.enabled) {
      if (renderer) renderer.toneMappingExposure = base.exposure;
      if (lights.key && base.key) {
        lights.key.color.copy(base.key.color);
        lights.key.intensity = base.key.intensity;
        lights.key.position.copy(base.key.pos);
      }
      if (lights.fill && base.fill) {
        lights.fill.color.copy(base.fill.color);
        lights.fill.intensity = base.fill.intensity;
        lights.fill.position.copy(base.fill.pos);
      }
      if (lights.ambient && base.ambient) {
        lights.ambient.color.copy(base.ambient.color);
        lights.ambient.intensity = base.ambient.intensity;
      }
      return;
    }

    if (renderer) renderer.toneMappingExposure = l.exposure;
    if (lights.key && base.key) {
      lights.key.color.set(l.keyColor);
      lights.key.intensity = l.keyIntensity;
      lights.key.position
        .copy(dirFromAngles(l.keyAzimuth, l.keyElevation))
        .multiplyScalar(base.key.pos.length());
    }
    if (lights.fill && base.fill) {
      lights.fill.color.set(l.fillColor);
      lights.fill.intensity = l.fillIntensity;
    }
    if (lights.ambient) lights.ambient.intensity = l.ambientIntensity;
  }

  /** Restores the original MToon and original lights (shader off). */
  reset() {
    this.uniforms.uEFOn.value = 0;
    for (const m of this.materials) {
      const o = this.originals.get(m);
      for (const k of MTOON_KEYS) {
        if (m[k]?.isColor) m[k].copy(o[k]);
        else m[k] = o[k];
      }
      if (o.normalScale && m.normalScale) m.normalScale.copy(o.normalScale);
      m.uniformsNeedUpdate = true;
    }
    this._applyLights(null);
  }

  dispose() {
    this.reset();
    for (const m of this.materials) m.needsUpdate = true;
  }
}
