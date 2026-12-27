// config/default.config.js

export const CONFIG = {
  // Versioning
  version: '2.0.0',

  endpoints: {
    vrmServerWs: 'ws://localhost:8000/ws',
    vrmServerHttp: 'http://localhost:8000',
    animationServerHttp: 'http://localhost:8002',
    chatServerHttp: 'http://localhost:9000',
  },

  paths: {
    vrm: './public/models/Nova.vrm',
    background: './public/backgrounds/background.png',
    idleAnimations: './src/animations/',
  },

  ws: {
    get main() {
      return CONFIG.endpoints.vrmServerWs;
    },
    reconnectBaseDelay: 1000,
    maxReconnectDelay: 30000,
  },

  animationServer: {
    get baseUrl() {
      return CONFIG.endpoints.animationServerHttp;
    },
    baseIdleClipPath: './src/animations/idle_generic.fbx',
    idleClipMinDelaySeconds: 20,
    idleClipMaxDelaySeconds: 45,
    idleClipPlaybackSeconds: 6,
  },

  audio: {
    get baseUrl() {
      return CONFIG.endpoints.vrmServerHttp;
    },
    lipSync: {
      enabled: true,
      // Level detection
      ampThreshold: 0.005, // RMS at which the mouth opens
      gateCloseRatio: 0.6, // gate closes below ampThreshold * ratio (hysteresis)
      autoGain: true, // normalise to the recent peak
      ampScale: 0.8, // fixed gain, only used when autoGain is false
      minReferenceRms: 0.06,
      peakDecaySec: 3.0,
      // Timing (seconds, frame-rate independent)
      attackSec: 0.045, // mouth opens
      releaseSec: 0.12, // mouth closes
      centroidSmoothSec: 0.06,
      cueBlend: 0.2, // timed cues (Rhubarb): share of the way to the target per 1/60 s
      // Mouth shape
      aaShare: 0.45, // share of the opening for "aa"; the rest goes to the vowel
      maxTotal: 1.0, // the visemes never add up to more than this
      visemeCaps: { aa: 0.7, ee: 0.5, ih: 0.5, oh: 0.7, ou: 0.6 },
      fallbackCap: 0.7,
      centroidThresholds: {
        wide: 0.75,
        ih: 0.5,
        oh: 0.25,
      },
      // Emotions are scaled by (1 - duck * mouthOpen) while speaking, because
      // happy/angry/surprised contain their own mouth shapes. 0 = off.
      emotionDuck: { happy: 0.5, angry: 0.5, sad: 0.4, relaxed: 0.3, surprised: 0.6 },
    },
  },

  expressions: {
    all: ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral'],
    lipSyncVisemes: ['aa', 'ee', 'ih', 'oh', 'ou'],
    transitionSeconds: 0.65,
    resetTransitionSeconds: 2.0,
    maxIntensity: {
      happy: 0.85,
      angry: 0.85,
      sad: 0.85,
      relaxed: 0.85,
      surprised: 0.85,
    },
  },

  idle: {
    defaultPlugin: 'idle_default.json',
    updateIntervalMs: 50,
    transitionDuration: 0.5,
    movementLockDuration: 0.5,
    headAcceleration: 0.004,
    headDamping: 0.88,
    microsaccadeChance: 0.42,
    microsaccadeAmount: 0.07,
    blinkMin: 0.6,
    blinkMax: 3.2,
    blinkSpeed: 8.0,

    // Blink variants (IdleAnimationManager._updateBlink)
    blink: {
      asymmetricChance: 0.12, // one-sided blink (blinkLeft / blinkRight)
      doubleChance: 0.15, // double blink
      doubleGapSec: [0.28, 0.4],
    },

    spontaneousSmile: {
      enabled: true,
      minIntervalSec: 8,
      maxIntervalSec: 18,
      fadeInSec: 0.5,
      holdSec: 1.6,
      fadeOutSec: 0.7,
      // Visemes (VRM expressions) - subtle, because the raw morphs below are added on top.
      targets: {
        ee: 0.35,
        oh: 0.05,
        ou: 0.25,
      },
      // Raw morphs of the model (not registered as expressions): eyes and
      // teeth smile along, not just the mouth.
      morphs: {
        Fcl_MTH_Joy: 0.5,
        Fcl_EYE_Joy: 0.3,
        Fcl_BRW_Joy: 0.3,
        Fcl_HA_Fung1: 0.35,
      },
    },

    // Liveliness layer (core/IdleLife.js). Everything here is optional;
    // missing values fall back to the defaults in IdleLife.js.
    // To turn it off entirely: life.enabled = false.
    life: {
      enabled: true,
      fadeInSec: 1.2,
      fadeOutSec: 0.35,
      face: {
        brows: { enabled: true, minIntervalSec: 3.5, maxIntervalSec: 9, amount: 0.2 },
        restMouth: { enabled: true, amount: 0.05 },
        breathMouth: { enabled: true, amount: 0.04, hz: 0.22 },
        pupil: { enabled: true, amount: 0.08, hz: 0.12 }, // Fcl_EYE_Spread
        gazeLids: { enabled: true, down: 0.2, upWide: 0.08 },
      },
      gaze: {
        enabled: true,
        minIntervalSec: 3.5,
        maxIntervalSec: 8,
        rangeX: 3.5,
        rangeY: 1.5,
        headFollow: 0.18,
        eyeLeadSec: 0.12,
        mouseFollow: true,
        mouseHoldSec: 2.5,
        mouseFollowChance: 1.2,
        typingLook: true,
      },
      body: {
        weightShift: {
          enabled: true,
          minIntervalSec: 9,
          maxIntervalSec: 18,
          roll: 0.03,
          translate: 0.008,
          speed: 0.9,
        },
        // Breathing: its own block, adjustable in the shader tab (core/ToonSettings.js, group breathing)
      },
      gestures: {
        enabled: true,
        minIntervalSec: 12,
        maxIntervalSec: 28,
        weights: { shrug: 1, sigh: 1, curiousTilt: 1.5, earFlick: 2, tailSwish: 1.5 },
      },
      creature: {
        ears: { enabled: true, drift: 0.5, flickAmount: 1.0 },
        tail: { enabled: true, sway: 0.1, swishAmount: 0.55 },
      },
      tired: {
        enabled: true,
        startSec: 90,
        rampSec: 240,
        lids: 0.28,
        blinkSlow: 0.4,
        blinkIntervalScale: 0.6,
        yawn: true,
        yawnMinIntervalSec: 35,
        yawnMaxIntervalSec: 80,
        yawnAtTired: 0.7,
      },
    },

    statePoses: {
      enabled: true,
      fadeSeconds: 0.4,
      clips: {
        listening: './src/animations/gesture_Acknowledging.vrma',
      },
    },
  },

  subtitle: {
    containerId: 'subtitle-container',
    fontFamily: '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif',
    fontSize: '54px',
    fontWeight: '700',
    color: '#ffffff',
    strokeColor: 'rgba(0,0,0,1)',
    strokeWidth: '4px',
    textShadow: '0 0 0 rgba(0,0,0,1), 0 3px 0 rgba(0,0,0,0.95), 0 8px 20px rgba(0,0,0,1)',
    letterSpacing: '0.06em',
    bottom: '8%',
    sideMargin: '10%',
    defaultMode: 'word',
  },

  // ============================================================
  // MTOON
  // ============================================================
  //
  // IMPORTANT:
  // The VRM already contains the MToon values exported by VRoid.
  // Therefore they are NO LONGER overridden globally.
  //
  // Previously shadingShift/shadingToony/rim etc. were changed after
  // loading, which distorted the VRoid look.
  //
  rendering: {
    mtoon: {
      enabled: false,

      shadeTint: '#ffffff',
      shadeStrength: 0,

      // These values now serve only as configuration values.
      // MToonTuner must not apply them to the imported VRM.
      shadingShift: 0,
      shadingToony: 0,

      rimColor: '#ffffff',
      rimMix: 0,
      rimFresnel: 100,
      rimLift: 0,
    },

    bokeh: {
      enabled: false,
      autoFocus: false,
      focus: 1.95,
      strength: 0.15,
      maxBlur: 0.0115,
    },
  },

  // ============================================================
  // WIND
  // ============================================================

  wind: {
    enabled: true,
    strength: 0.15,
    speed: 0.3,
    baseGravityPower: 0.08,
    // How strongly the timeline channels hair.windX / hair.windZ (-1..1) bend the hair.
    pushStrength: 0.6,
    categories: ['hair', 'tail', 'catEar'],
  },

  // ============================================================
  // IRIS JELLY (wobbly iris on blinks, see core/IrisJelly.js)
  // Works when the iris mesh is skinned to the eye bones (VRoid models).
  // ============================================================

  irisJelly: {
    enabled: true,
    amount: 0.18, // squash at a fully closed lid (0.18 = 18 % flatter)
    bulge: 0.75, // sideways growth relative to the squash
    frequency: 5.5, // wobble speed in Hz
    damping: 0.24, // 0 = wobbles forever, 1 = no wobble
    maxSquash: 0.45,
  },

  // ============================================================
  // SPRING BONES
  // ============================================================

  springBonePhysics: {
    enabled: true,

    categories: {
      hair: {
        stiffnessMul: 1.0,
        dragForceMul: 0.6,
        gravityPower: null,
        hitRadiusMul: 1.8,
        colliderGroups: [
          'J_Bip_C_Head',
          'J_Bip_C_Neck',
          'J_Bip_C_UpperChest',
          'J_Bip_C_Spine',
          'J_Bip_L_UpperArm',
          'J_Bip_L_LowerArm',
          'J_Bip_L_Hand',
          'J_Bip_R_UpperArm',
          'J_Bip_R_LowerArm',
          'J_Bip_R_Hand',
        ],
      },

      bust: {
        // Keep movement responsive while damping it at rest and limiting downward sag.
        stiffnessMul: 0.55,
        dragForceMul: 0.8,
        gravityPower: 0.06,
        hitRadiusMul: 1.0,
        colliderGroups: ['J_Bip_C_UpperChest'],
      },

      catEar: {
        stiffnessMul: 1.0,
        dragForceMul: 1.0,
        gravityPower: null,
        hitRadiusMul: 1.0,
        colliderGroups: ['J_Bip_C_Head'],
      },

      tail: {
        stiffnessMul: 1.0,
        dragForceMul: 1.0,
        gravityPower: null,
        hitRadiusMul: 1.0,
        colliderGroups: ['J_Bip_C_Spine'],
      },

      coatSkirt: {
        stiffnessMul: 1.0,
        dragForceMul: 1.0,
        gravityPower: null,
        hitRadiusMul: 1.0,

        colliderGroups: {
          left: ['J_Bip_L_UpperArm', 'J_Bip_L_LowerArm'],
          right: ['J_Bip_R_UpperArm', 'J_Bip_R_LowerArm'],
        },
      },

      other: {
        stiffnessMul: 1.0,
        dragForceMul: 1.0,
        gravityPower: null,
        hitRadiusMul: 1.0,
        colliderGroups: null,
      },
    },
  },

  // ============================================================
  // RENDERER
  // ============================================================

  renderer: {
    alpha: true,
    shadowMapEnabled: true,
    shadowMapType: 'PCFSoftShadowMap',

    pixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,

    // No additional tone mapping.
    // This prevents the VRM from being needlessly brightened/washed out.
    toneMapping: 'NoToneMapping',
    toneMappingExposure: 1,

    backgroundColor: 0x090a0c,
  },

  // ============================================================
  // CAMERA
  // ============================================================

  camera: {
    fov: 30,
    position: {
      x: 0,
      y: 1.35,
      z: 1.5,
    },
    target: {
      x: 0,
      y: 1.45,
      z: 0,
    },
    near: 0.1,
    far: 20,
  },

  // ============================================================
  // LIGHTING
  // ============================================================
  //
  // Key + Fill + Ambient, modelled on a simple studio setup (this is
  // closer to what VRoid Studio's own viewport does than a
  // single steep top light). The key light is now flatter/
  // more frontal instead of almost vertical from above - this way the MToon
  // shadow edge no longer runs across the neck/collarbone. The fill light
  // sits opposite the key and brightens the shadow side instead of letting it
  // sink in completely.
  //

  lights: {
    directional: {
      color: 0xffffff,
      intensity: 1.15,
      position: {
        x: 2,
        y: 3.2,
        z: 4,
      },
    },

    fill: {
      color: 0xffffff,
      intensity: 0.75,
      position: {
        x: -3,
        y: 1.6,
        z: 2,
      },
    },

    ambient: {
      color: 0xffffff,
      intensity: 0.75,
    },
  },

  // ============================================================
  // DEBUG
  // ============================================================

  debug: {
    enabled: true,
    logLevel: 'debug',
    showPanel: false,
    panelPosition: {
      top: 15,
      left: 15,
      width: 600,
    },
  },

  // ============================================================
  // MATERIAL REPAIR
  // ============================================================

  materialRepair: {
    neutralizeBlackBaseColor: true,
    neutralizeBlackEmissive: false,
    resetUnconfiguredMetalness: true,
    disableToneMappingOnUnlitEmissive: true,
    blackThreshold: 0.05,
  },

  // ============================================================
  // PERFORMANCE
  // ============================================================

  performance: {
    maxFPS: 120,
    throttleIdleWhenHidden: true,
    aggressiveSkeletonOptimization: false,
    // VRMUtils.combineMorphs DELETES all morph targets that are not bound
    // to a VRM expression (Fcl_BRW_*, Fcl_MTH_Up, Fcl_HA_* ...). Only set to
    // true if these shapes are not needed.
    combineMorphs: false,
  },
};
