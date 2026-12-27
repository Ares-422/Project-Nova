import { z } from 'zod';
export const zAdoptStarterRepair = z.object({
    action: z.literal('adopt'),
    anima_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9:_-]*$/),
    starter_id: z.enum([
        'starter:annie',
        'starter:andrew'
    ])
});
export const zAnimaCreationCounts = z.object({
    available_gestures: z.int(),
    available_reaction_cells: z.int(),
    available_reactions: z.int(),
    recommended_gestures: z.int(),
    recommended_reaction_cells: z.int(),
    recommended_reactions: z.int()
});
export const zAnimaCreationDiagnostic = z.object({
    code: z.string(),
    current_revision_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    declaring_action_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    message: z.string(),
    path: z.string()
});
export const zAnimaCreationErrorDetail = z.object({
    code: z.string(),
    issues: z.array(zAnimaCreationDiagnostic).max(100),
    message: z.string(),
    retryable: z.boolean()
});
export const zAnimaCreationErrorResponse = z.object({
    detail: zAnimaCreationErrorDetail
});
export const zAnimaCreationLimits = z.object({
    avatar_max_bytes: z.int(),
    display_name_max_characters: z.int(),
    identity_max_bytes: z.int(),
    image_max_bytes: z.int(),
    image_max_dimension: z.int(),
    image_max_pixels: z.int(),
    runtime_config_max_bytes: z.int(),
    source_max_bytes: z.int(),
    source_max_items: z.int()
});
export const zAnimaCreationResult = z.object({
    aggregate_revision: z.literal(1),
    anima_id: z.string(),
    idempotent_replay: z.boolean(),
    identity_version: z.literal(1),
    loadout_revision: z.literal(1),
    schema_version: z.literal(1),
    warnings: z.array(zAnimaCreationDiagnostic)
});
export const zAnimaStarterResult = z.object({
    anima_id: z.union([
        z.string(),
        z.null()
    ]),
    diagnostics: z.array(zAnimaCreationDiagnostic),
    outcome: z.enum([
        'created',
        'existing',
        'adopted',
        'deleted',
        'repair_required'
    ]),
    spec_version: z.int(),
    starter_id: z.enum([
        'starter:annie',
        'starter:andrew'
    ])
});
export const zAvatarEffectAppearance = z.object({
    blend: z.optional(z.enum([
        'normal',
        'additive',
        'multiply'
    ])),
    opacity: z.optional(z.number().gte(0).lte(1)).default(1),
    tint: z.optional(z.union([
        z.string().regex(/^#[0-9a-fA-F]{6}$/),
        z.null()
    ]))
});
export const zAvatarEffectDrift = z.object({
    x: z.optional(z.union([
        z.number().gte(-10).lte(10),
        z.null()
    ])),
    y: z.optional(z.union([
        z.number().gte(-10).lte(10),
        z.null()
    ]))
});
export const zAvatarEffectFaceOptions = z.object({
    faceCleanup: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    forceBlink: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    hideEyeDetails: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    hideParts: z.optional(z.union([
        z.array(z.enum([
            'face_skin',
            'eye_iris',
            'eye_highlight',
            'eyeline',
            'eyelash'
        ])).max(5),
        z.null()
    ])),
    skinBackdrop: z.optional(z.union([
        z.boolean(),
        z.null()
    ]))
});
export const zAvatarEffectFlipbook = z.object({
    columns: z.int().gte(1).lte(16),
    fps: z.number().gt(0).lte(60),
    frames: z.int().gte(1).lte(256),
    loop: z.optional(z.enum([
        'loop',
        'once',
        'pingpong'
    ])),
    rows: z.int().gte(1).lte(16)
});
export const zAvatarEffectArt = z.object({
    flipbook: z.optional(z.union([
        zAvatarEffectFlipbook,
        z.null()
    ])),
    image: z.string().min(1).max(255),
    otherEyeImage: z.optional(z.union([
        z.string().min(1).max(255),
        z.null()
    ]))
});
export const zAvatarEffectLandmarkOffset = z.object({
    x: z.optional(z.number().gte(-5).lte(5)).default(0),
    y: z.optional(z.number().gte(-5).lte(5)).default(0),
    z: z.optional(z.number().gte(-5).lte(5)).default(0)
});
export const zAvatarEffectPulse = z.object({
    cyclesPerSecond: z.optional(z.union([
        z.number().gte(0).lte(30),
        z.null()
    ])),
    scaleMax: z.optional(z.union([
        z.number().gt(0).lte(20),
        z.null()
    ])),
    scaleMin: z.optional(z.union([
        z.number().gt(0).lte(20),
        z.null()
    ]))
});
export const zAvatarEffectRotation3 = z.object({
    x: z.optional(z.number().gte(-3600).lte(3600)).default(0),
    y: z.optional(z.number().gte(-3600).lte(3600)).default(0),
    z: z.optional(z.number().gte(-3600).lte(3600)).default(0)
});
export const zAvatarEffectScale2 = z.object({
    x: z.optional(z.number().gt(0).lte(20)).default(1),
    y: z.optional(z.number().gt(0).lte(20)).default(1)
});
export const zAvatarEffectSpin = z.object({
    amountTurns: z.optional(z.union([
        z.number().gte(0).lte(100),
        z.null()
    ])),
    degreesPerSecond: z.optional(z.union([
        z.number().gte(-36000).lte(36000),
        z.null()
    ])),
    direction: z.optional(z.union([
        z.enum([
            'clockwise',
            'counterclockwise'
        ]),
        z.null()
    ]))
});
export const zAvatarEffectUvOffset = z.object({
    x: z.optional(z.number().gte(-2).lte(2)).default(0),
    y: z.optional(z.number().gte(-2).lte(2)).default(0)
});
export const zAvatarEffectVector2 = z.object({
    x: z.optional(z.number().gte(-10).lte(10)).default(0),
    y: z.optional(z.number().gte(-10).lte(10)).default(0)
});
export const zAvatarEffectKeyframe = z.object({
    offset: z.optional(z.union([
        zAvatarEffectVector2,
        z.null()
    ])),
    opacity: z.optional(z.union([
        z.number().gte(0).lte(1),
        z.null()
    ])),
    rotationDeg: z.optional(z.union([
        z.number().gte(-3600).lte(3600),
        z.null()
    ])),
    scale: z.optional(z.union([
        z.number().gt(0).lte(20),
        z.null()
    ])),
    t: z.number().gte(0).lte(600)
});
export const zAvatarEffectKeyframes = z.object({
    frames: z.array(zAvatarEffectKeyframe).min(1).max(64),
    loop: z.optional(z.boolean()).default(false)
});
export const zAvatarEffectMotion = z.object({
    drift: z.optional(z.union([
        zAvatarEffectDrift,
        z.null()
    ])),
    keyframes: z.optional(z.union([
        zAvatarEffectKeyframes,
        z.null()
    ])),
    pulse: z.optional(z.union([
        zAvatarEffectPulse,
        z.null()
    ])),
    spin: z.optional(z.union([
        zAvatarEffectSpin,
        z.null()
    ]))
});
export const zAvatarFacePartBindings = z.object({
    eye_highlight: z.optional(z.union([
        z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).max(64),
        z.null()
    ])),
    eye_left: z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).min(1).max(64),
    eye_right: z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).min(1).max(64),
    eyelash: z.optional(z.union([
        z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).max(64),
        z.null()
    ])),
    eyeline: z.optional(z.union([
        z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).max(64),
        z.null()
    ])),
    face_skin: z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).min(1).max(64),
    hair: z.optional(z.union([
        z.array(z.string().regex(/^\d{1,6}:\d{1,6}:\d{1,6}$/)).max(64),
        z.null()
    ]))
});
export const zAvatarFacePartCorrection = z.object({
    parts: zAvatarFacePartBindings,
    schema: z.literal('animama/avatar-face-parts/1'),
    vrm_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zAvatarFacePartsState = z.object({
    face_parts: z.optional(z.union([
        zAvatarFacePartCorrection,
        z.null()
    ])),
    item_id: z.string(),
    revision: z.string(),
    source: z.enum([
        'local_metadata',
        'included_override',
        'none'
    ])
});
export const zAvatarFacePartsUpdate = z.object({
    expected_revision: z.string().regex(/^[0-9a-f]{64}$/),
    face_parts: z.union([
        zAvatarFacePartCorrection,
        z.null()
    ])
});
export const zAvatarMaterialMode = z.enum([
    'automatic',
    'liltoon',
    'simple'
]);
export const zAvatarSettingSource = z.enum([
    'stored',
    'default'
]);
export const zAvatarSpringMode = z.enum([
    'automatic',
    'on',
    'off',
    'springs_off'
]);
export const zAvatarSettingsState = z.object({
    item_id: z.string(),
    material_mode: zAvatarMaterialMode,
    material_mode_source: zAvatarSettingSource,
    spring_mode: zAvatarSpringMode,
    spring_mode_source: zAvatarSettingSource,
    wind_strength: z.int(),
    wind_strength_source: zAvatarSettingSource
});
export const zAvatarSettingsUpdate = z.object({
    material_mode: z.optional(z.union([
        zAvatarMaterialMode,
        z.null()
    ])),
    spring_mode: z.optional(z.union([
        zAvatarSpringMode,
        z.null()
    ])),
    wind_strength: z.optional(z.union([
        z.int().gte(0).lte(200),
        z.null()
    ]))
});
export const zBodyAttachment = z.object({
    bone: z.enum([
        'root',
        'hips',
        'spine',
        'chest',
        'neck',
        'head',
        'leftHand',
        'rightHand',
        'leftFoot',
        'rightFoot'
    ]),
    facing: z.optional(z.enum([
        'camera',
        'bone'
    ])),
    kind: z.literal('body'),
    offset: z.optional(zAvatarEffectLandmarkOffset),
    rotationDeg: z.optional(z.number().gte(-3600).lte(3600)).default(0),
    size: z.optional(z.number().gt(0).lte(5)).default(0.2)
});
export const zBodyAudioIsolationEndpointV1ElevenlabsAudioIsolationPost = z.object({
    audio: z.string(),
    file_format: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zBodyCloneVoiceEndpointV1ElevenlabsVoicesClonePost = z.object({
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files: z.array(z.string()),
    name: z.string(),
    remove_background_noise: z.optional(z.boolean()).default(false)
});
export const zBodySaveAppearanceContent = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveAvatarContent = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveAvatarEffect = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveAvatarPortrait = z.object({
    capture_preset_version: z.int().gte(1).lte(1000),
    expected_avatar_revision: z.string().regex(/^[0-9a-f]{64}$/),
    file: z.string(),
    operation_id: z.string().min(1).max(128),
    renderer_version: z.int().gte(1).lte(1000)
});
export const zBodySaveGesture = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveParticleEffect = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySavePose = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveReaction = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveSceneEffect = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveSoundEffect = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBodySaveVoiceContent = z.object({
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    companion_paths_json: z.optional(z.string()).default('[]'),
    creation_context: z.optional(z.boolean()).default(false),
    descriptor_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_revision: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    files: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    metadata_json: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation_id: z.string().min(1).max(128)
});
export const zBrowserTelemetryCapability = z.object({
    path: z.optional(z.string().max(128).regex(/^(\/[A-Za-z0-9_-]+)+$/)).default('/api/telemetry')
});
export const zCompanionSafetyCapability = z.object({
    ai_notice_enabled: z.boolean(),
    crisis_detection_enabled: z.boolean(),
    enabled: z.boolean(),
    operator_reminder_hours: z.number()
});
export const zContentKind = z.enum([
    'avatar',
    'gesture',
    'pose',
    'pose_clip',
    'reaction',
    'particle_effect',
    'avatar_effect',
    'scene_effect',
    'sound_effect',
    'music_track',
    'appearance',
    'voice',
    'anima'
]);
export const zCreateMissingStarterRepair = z.object({
    action: z.literal('create_missing'),
    starter_id: z.enum([
        'starter:annie',
        'starter:andrew'
    ])
});
export const zCreationPocketPreset = z.object({
    type: z.literal('preset'),
    voice_id: z.string().regex(/^[a-z][a-z0-9_-]{0,127}$/)
});
export const zCrisisContact = z.object({
    kind: z.enum([
        'phone',
        'sms',
        'chat'
    ]),
    label: z.string().min(1).max(80),
    value: z.string().min(1).max(300)
});
export const zCrisisService = z.object({
    contacts: z.array(zCrisisContact).min(1),
    description: z.optional(z.union([
        z.string().max(300),
        z.null()
    ])),
    name: z.string().min(1).max(120)
});
export const zCrisisResourceRegion = z.object({
    code: z.string().regex(/^([A-Z]{2}|fallback)$/),
    emergency_number: z.optional(z.union([
        z.string().regex(/^[0-9]{2,4}$/),
        z.null()
    ])),
    label: z.string().min(1).max(80),
    services: z.array(zCrisisService),
    source_url: z.union([
        z.url().min(1).max(2083),
        z.null()
    ]),
    verified_on: z.iso.date()
});
export const zEnsureAnimaStartersRequest = z.object({
    repairs: z.array(z.union([
        z.object({
            action: z.literal('adopt')
        }).and(zAdoptStarterRepair),
        z.object({
            action: z.literal('create_missing')
        }).and(zCreateMissingStarterRepair)
    ])).max(2),
    schema_version: z.literal(1)
});
export const zEnsureAnimaStartersResult = z.object({
    complete: z.boolean(),
    schema_version: z.literal(1),
    starters: z.array(zAnimaStarterResult)
});
export const zExportOmittedItem = z.object({
    kind: z.string(),
    name: z.string()
});
export const zExportSelectionItem = z.object({
    item_id: z.string(),
    kind: z.string(),
    name: z.string(),
    revision: z.string(),
    selected: z.boolean()
});
export const zFaceLandmarkAttachment = z.object({
    kind: z.literal('face_landmark'),
    landmark: z.enum([
        'eyes',
        'mouth',
        'forehead',
        'top',
        'top_edge'
    ]),
    mirror: z.optional(z.boolean()).default(false),
    offset: z.optional(zAvatarEffectLandmarkOffset),
    position: z.optional(z.union([
        z.enum([
            'left',
            'middle',
            'right',
            'left_corner',
            'right_corner'
        ]),
        z.null()
    ])),
    rotationDeg: z.optional(zAvatarEffectRotation3),
    scale: z.optional(zAvatarEffectScale2),
    side: z.optional(z.union([
        z.enum([
            'left',
            'right'
        ]),
        z.null()
    ]))
});
export const zFaceSurfaceAttachment = z.object({
    area: z.enum([
        'full',
        'eyes',
        'undereye',
        'blush',
        'mouth'
    ]),
    kind: z.literal('face_surface'),
    layout: z.optional(z.union([
        z.enum([
            'single',
            'span'
        ]),
        z.null()
    ])),
    mirror: z.optional(z.boolean()).default(false),
    mode: z.optional(z.enum([
        'overlay',
        'replace'
    ])),
    offset: z.optional(zAvatarEffectUvOffset),
    part: z.enum([
        'face_skin',
        'eye_iris',
        'eye_highlight',
        'eyeline',
        'eyelash'
    ]),
    pivot: z.optional(z.union([
        z.enum([
            'top-left',
            'top-center',
            'top-right',
            'center-left',
            'center',
            'center-right',
            'bottom-left',
            'bottom-center',
            'bottom-right'
        ]),
        z.null()
    ])),
    rotationDeg: z.optional(z.number().gte(-3600).lte(3600)).default(0),
    scale: z.optional(zAvatarEffectScale2),
    side: z.optional(z.union([
        z.enum([
            'left',
            'right'
        ]),
        z.null()
    ]))
});
export const zGeminiTtsCapability = z.object({
    default_model: z.enum([
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts'
    ]),
    default_voice: z.enum([
        'Zephyr',
        'Puck',
        'Charon',
        'Kore',
        'Fenrir',
        'Leda',
        'Orus',
        'Aoede',
        'Callirrhoe',
        'Autonoe',
        'Enceladus',
        'Iapetus',
        'Umbriel',
        'Algieba',
        'Despina',
        'Erinome',
        'Algenib',
        'Rasalgethi',
        'Laomedeia',
        'Achernar',
        'Alnilam',
        'Schedar',
        'Gacrux',
        'Pulcherrima',
        'Achird',
        'Zubenelgenubi',
        'Vindemiatrix',
        'Sadachbia',
        'Sadaltager',
        'Sulafat'
    ]),
    models: z.array(z.enum([
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts'
    ])),
    voices: z.array(z.enum([
        'Zephyr',
        'Puck',
        'Charon',
        'Kore',
        'Fenrir',
        'Leda',
        'Orus',
        'Aoede',
        'Callirrhoe',
        'Autonoe',
        'Enceladus',
        'Iapetus',
        'Umbriel',
        'Algieba',
        'Despina',
        'Erinome',
        'Algenib',
        'Rasalgethi',
        'Laomedeia',
        'Achernar',
        'Alnilam',
        'Schedar',
        'Gacrux',
        'Pulcherrima',
        'Achird',
        'Zubenelgenubi',
        'Vindemiatrix',
        'Sadachbia',
        'Sadaltager',
        'Sulafat'
    ]))
});
export const zImagePresentation = z.object({
    fit: z.enum([
        'cover',
        'contain'
    ]),
    focal_x: z.number().gte(0).lte(1),
    focal_y: z.number().gte(0).lte(1),
    zoom: z.number().gte(1).lte(4)
});
export const zImportItemNotice = z.enum([
    'avatar_setting_not_stored',
    'avatar_extension_unsupported'
]);
export const zImportedPackageItem = z.object({
    entry_id: z.string(),
    item_id: z.string(),
    kind: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    logical_key: z.union([
        z.string(),
        z.null()
    ]),
    name: z.string(),
    revision_sha256: z.string(),
    selected: z.boolean()
});
export const zItemRevisionRef = z.object({
    item_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9:_-]*$/),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zAppearanceChoice = z.object({
    presentation: zImagePresentation,
    source: zItemRevisionRef
});
export const zAnimaAppearanceInput = z.object({
    background: z.union([
        zAppearanceChoice,
        z.null()
    ]),
    profile: z.union([
        zAppearanceChoice,
        z.null()
    ])
});
export const zAnimaAppearanceOutput = z.object({
    background: z.union([
        zAppearanceChoice,
        z.null()
    ]),
    profile: z.union([
        zAppearanceChoice,
        z.null()
    ])
});
export const zCreationPocketClone = z.object({
    source: zItemRevisionRef,
    type: z.literal('clone')
});
export const zCreationVoiceInput = z.object({
    elevenlabs_voice_id: z.union([
        z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        z.null()
    ]),
    pocket: z.union([
        z.object({
            type: z.literal('preset')
        }).and(zCreationPocketPreset),
        z.object({
            type: z.literal('clone')
        }).and(zCreationPocketClone)
    ]),
    provider: z.enum([
        'pocket_tts',
        'elevenlabs'
    ])
});
export const zCreationVoiceOutput = z.object({
    elevenlabs_voice_id: z.union([
        z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        z.null()
    ]),
    pocket: z.union([
        z.object({
            type: z.literal('preset')
        }).and(zCreationPocketPreset),
        z.object({
            type: z.literal('clone')
        }).and(zCreationPocketClone)
    ]),
    provider: z.enum([
        'pocket_tts',
        'elevenlabs'
    ])
});
export const zGestureSelection = z.object({
    semantic_key: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/),
    source: zItemRevisionRef
});
export const zLegacyImportedPackageItem = z.object({
    entry_id: z.string(),
    item_id: z.string(),
    kind: z.string(),
    logical_key: z.union([
        z.string(),
        z.null()
    ]),
    name: z.string(),
    selected: z.boolean()
});
export const zLegacyPackageImportResult = z.object({
    items: z.array(zLegacyImportedPackageItem),
    operation_id: z.string(),
    schema_version: z.optional(z.literal(0)).default(0),
    skipped_existing_item_ids: z.array(z.string())
});
export const zLegacySourceRevision = z.object({
    kind: z.literal('pose_clip'),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPackageAvatarPortrait = z.object({
    appearance_entry_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    avatar_entry_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
});
export const zPackageDependency = z.object({
    content_type: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    ref: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
});
export const zPackageExportRequest = z.object({
    anima_id: z.optional(z.union([
        z.string().min(1).max(128),
        z.null()
    ])),
    expected_digest: z.string().regex(/^[0-9a-f]{64}$/),
    item_ids: z.optional(z.array(z.string().min(1).max(128)).max(2048))
});
export const zPackageFile = z.object({
    archive_path: z.string(),
    media_type: z.string().min(1).max(128),
    ordinal: z.int().gte(1).lte(2048),
    relative_path: z.string(),
    role: z.string().min(1).max(64),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.int().gt(0).lte(4294967296)
});
export const zPackageImportCommitRequest = z.object({
    operation_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    review_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPackageImportCreateRequest = z.object({
    expected_size_bytes: z.int().gt(0).lte(4294967296),
    filename: z.string().min(1).max(255),
    operation_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
});
export const zPackageImportResult = z.object({
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    items: z.array(zImportedPackageItem),
    operation_id: z.string(),
    package_sha256: z.string(),
    review_digest: z.string(),
    schema_version: z.optional(z.literal(1)).default(1)
});
export const zPackageLicense = z.object({
    author: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    creator: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    license: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    license_name: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    license_url: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    redistribution: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    redistribution_review: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ])),
    source_url: z.optional(z.union([
        z.string().min(1).max(2048),
        z.boolean(),
        z.array(z.string().max(512)).max(64),
        z.null()
    ]))
});
export const zPackageEntry = z.object({
    dependencies: z.array(zPackageDependency).max(2048),
    display_name: z.string().min(1).max(120),
    files: z.array(zPackageFile).min(1).max(2048),
    kind: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    license: z.optional(z.union([
        zPackageLicense,
        z.null()
    ])),
    logical_key: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    package_entry_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    portable_revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPackageNonPortableUse = z.object({
    anima_slot: z.enum([
        'gesture',
        'idle'
    ]),
    config: z.optional(z.record(z.string(), z.unknown())),
    pools: z.optional(z.array(z.string().min(1).max(64)).max(73)),
    semantic_key: z.optional(z.union([
        z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/),
        z.null()
    ]))
});
export const zPackageNonPortableReference = z.object({
    display_name: z.string().min(1).max(120),
    kind: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    logical_key: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    uses: z.array(zPackageNonPortableUse).min(1).max(2048)
});
export const zPackageOperationStatus = z.object({
    operation_id: z.string(),
    result: z.optional(z.union([
        zPackageImportResult,
        zLegacyPackageImportResult,
        z.null()
    ])),
    review_digest: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    stage_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    state: z.enum([
        'pending',
        'recovery_needed',
        'completed',
        'not_found'
    ])
});
export const zPackageSelectionRequest = z.object({
    anima_id: z.optional(z.union([
        z.string().min(1).max(128),
        z.null()
    ])),
    item_ids: z.optional(z.array(z.string().min(1).max(128)).max(2048))
});
export const zPartAck = z.object({
    complete: z.boolean(),
    index: z.int(),
    next_part_index: z.int(),
    received_bytes: z.int(),
    sha256: z.string(),
    size_bytes: z.int(),
    stage_id: z.string()
});
export const zPortableAppearanceSelection = z.object({
    entry_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    presentation: zImagePresentation
});
export const zPortableAnimaAppearance = z.object({
    background: z.union([
        zPortableAppearanceSelection,
        z.null()
    ]),
    profile: z.union([
        zPortableAppearanceSelection,
        z.null()
    ])
});
export const zPortableGestureSelection = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    entry_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    semantic_key: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
});
export const zPortableIdlePool = z.object({
    cells: z.record(z.string(), z.record(z.string(), z.array(z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).max(500))),
    default: z.array(z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).max(500)
});
export const zPortableAnima = z.object({
    appearance: zPortableAnimaAppearance,
    avatar: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    display_name: z.string().min(1).max(40),
    gestures: z.array(zPortableGestureSelection).max(500),
    identity_markdown: z.string(),
    idle: zPortableIdlePool,
    pocket_voice: z.optional(z.union([
        z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
        z.null()
    ])),
    reactions: z.record(z.string(), z.record(z.string(), z.array(z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).max(4)))
});
export const zExportSummary = z.object({
    anima: z.union([
        zPortableAnima,
        z.null()
    ]),
    digest: z.string(),
    estimated_size_bytes: z.int(),
    items: z.array(zExportSelectionItem),
    omitted: z.optional(z.array(zExportOmittedItem)).default([]),
    required_count: z.int(),
    selected_count: z.int()
});
export const zPackageManifest = z.object({
    anima: z.optional(z.union([
        zPortableAnima,
        z.null()
    ])),
    avatar_portraits: z.array(zPackageAvatarPortrait).max(2048),
    capabilities: z.array(z.string().min(1).max(128)).max(128),
    entries: z.array(zPackageEntry).min(1).max(2048),
    kind: z.enum([
        'content',
        'anima'
    ]),
    non_portable_references: z.optional(z.array(zPackageNonPortableReference).max(2048)),
    root_entry_ids: z.optional(z.array(z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).max(2048)),
    schema: z.literal('animama-content-package/3')
});
export const zExportReview = z.object({
    digest: z.string(),
    expires_at: z.iso.datetime(),
    export_id: z.string(),
    filename: z.string(),
    manifest: zPackageManifest,
    package_sha256: z.string(),
    required_count: z.int(),
    selected_count: z.int(),
    size_bytes: z.int()
});
export const zPyActionImplementation = z.object({
    content_dependency_ref: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    file_role: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    kind: z.enum([
        'anima_clip',
        'vrma'
    ])
});
export const zPyAnimaChatProfileResponse = z.object({
    anima_id: z.string(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    default_model_provider_id: z.string(),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    reasoning_effort: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyAnimaChatProfileUpdateRequest = z.object({
    default_model_provider_id: z.string().min(1),
    reasoning_effort: z.optional(z.union([
        z.string().max(16),
        z.null()
    ]))
});
export const zPyAnimaSettings = z.object({
    anima_id: z.string(),
    background: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    favorited: z.optional(z.boolean()).default(false),
    preferences: z.optional(z.record(z.string(), z.unknown())),
    theme: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    user_id: z.string()
});
export const zPyAnimaSettingsUpdate = z.object({
    background: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    favorited: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    preferences: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    theme: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ]))
});
export const zPyAnimaTtsRunOptions = z.object({
    enabled: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    finalized_chunking: z.optional(z.union([
        z.enum([
            'sentence',
            'paragraph'
        ]),
        z.null()
    ])),
    language_code: z.optional(z.union([
        z.string().min(2).max(8),
        z.null()
    ])),
    model_id: z.optional(z.union([
        z.literal('eleven_v4_turbo'),
        z.enum([
            'gemini-3.8-flash-lite-tts',
            'gemini-3.8-flash-tts'
        ]),
        z.null()
    ])),
    provider: z.optional(z.union([
        z.enum([
            'browser',
            'pocket_tts',
            'elevenlabs',
            'gemini'
        ]),
        z.null()
    ])),
    transport: z.optional(z.union([
        z.enum([
            'auto',
            'direct'
        ]),
        z.null()
    ]))
});
export const zPyAnimaDispatchOptions = z.object({
    disable_emotion_influence: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    disable_emotion_updates: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    disable_memory_influence: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    disable_memory_updates: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    incognito: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    main_structured_response: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    native_tools: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    reasoning_effort: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    tts: z.optional(z.union([
        zPyAnimaTtsRunOptions,
        z.null()
    ]))
});
export const zPyArchive = z.object({
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.string(),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    name: z.string(),
    organization_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyArchivePassageCreate = z.object({
    file_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    source_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    tags: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    text: z.string()
});
export const zPyArchivePassageResponse = z.object({
    archive_id: z.string(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    file_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.int(),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    source_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    tags: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    text: z.string(),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyArchivePassageSearchRequest = z.object({
    limit: z.optional(z.int().gte(1).lte(50)).default(5),
    query: z.string(),
    threshold: z.optional(z.number().gte(0).lte(1)).default(0.1)
});
export const zPyArchivePassageSearchResult = z.object({
    archive_id: z.string(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    file_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.int(),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    score: z.number(),
    source_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    tags: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    text: z.string(),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyArchivePassageUpdate = z.object({
    file_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    source_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    tags: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    text: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyAutomaticEpisodeProcessingStatus = z.object({
    batch_size: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    last_error: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    next_attempt_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    pending_count: z.int(),
    runs_today: z.int(),
    started_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    state: z.enum([
        'off',
        'memory_off',
        'needs_model',
        'running',
        'paused',
        'backing_off',
        'waiting',
        'ready'
    ]),
    threshold: z.int()
});
export const zPyAutomaticEpisodeProcessingUpdate = z.object({
    threshold: z.int().gte(0).lte(50)
});
export const zPyAvailableModels = z.object({
    models: z.array(z.string())
});
export const zPyAvatarBuiltinSource = z.object({
    avatar_id: z.string().min(1),
    type: z.optional(z.literal('builtin')).default('builtin'),
    version: z.optional(z.int().gte(1)).default(1)
});
export const zPyAvatarCatalogQuery = z.object({
    limit: z.optional(z.int()).default(50),
    origin: z.optional(z.enum([
        'all',
        'included',
        'local'
    ])),
    q: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    sort: z.optional(z.enum([
        'relevance',
        'updated',
        'name'
    ]))
});
export const zPyAvatarCatalogSource = z.object({
    avatar_id: z.string().min(1),
    catalog_item_id: z.string().min(1),
    type: z.optional(z.literal('catalog')).default('catalog')
});
export const zPyAvatarCatalogItem = z.object({
    avatar_id: z.string(),
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_type: z.string(),
    name: z.string(),
    origin: z.enum([
        'included',
        'local'
    ]),
    preview_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: z.union([
        zPyAvatarCatalogSource,
        zPyAvatarBuiltinSource
    ]),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyAvatarCatalogPage = z.object({
    items: z.array(zPyAvatarCatalogItem),
    next_cursor: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    query: zPyAvatarCatalogQuery
});
export const zPyAvatarPortrait = z.object({
    avatar_revision_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    capture_preset_version: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    renderer_version: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    url: z.string()
});
export const zPyAvatarRegisterRequest = z.object({
    catalog_item_id: z.string().min(1),
    identity: z.optional(z.string().max(20000)).default(''),
    name: z.string().min(1).max(120)
});
export const zPyAvatarResponse = z.object({
    animation_profile: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    file_path: z.string(),
    id: z.string(),
    identity: z.string(),
    model_type: z.string(),
    name: z.string(),
    presentation_revision: z.optional(z.int()).default(1),
    private: z.boolean(),
    source: z.union([
        zPyAvatarCatalogSource,
        zPyAvatarBuiltinSource
    ]),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    user_id: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyAvatarUpdate = z.object({
    animation_profile: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    identity: z.optional(z.union([
        z.string().max(20000),
        z.null()
    ])),
    name: z.optional(z.union([
        z.string().min(1).max(120),
        z.null()
    ]))
});
export const zPyAvatarUploadInitRequest = z.object({
    content_type: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    filename: z.string().min(1),
    size_bytes: z.int().gt(0)
});
export const zPyAvatarUploadInitResponse = z.object({
    expires_at: z.iso.datetime(),
    headers: z.optional(z.record(z.string(), z.string())),
    method: z.optional(z.literal('PUT')).default('PUT'),
    upload_id: z.string(),
    upload_url: z.string()
});
export const zPyBuiltinPreviewSource = z.object({
    content_id: z.string().min(1).max(192).regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/),
    type: z.literal('builtin'),
    version: z.int().gte(1)
});
export const zPyCatalogLoadoutSource = z.object({
    catalog_item_id: z.string(),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: z.enum([
        'included',
        'local'
    ]),
    type: z.optional(z.literal('catalog')).default('catalog')
});
export const zPyAnimaAppearance = z.object({
    binding_id: z.string(),
    height: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    item_id: z.string(),
    name: z.string(),
    presentation: z.optional(z.record(z.string(), z.unknown())),
    source: zPyCatalogLoadoutSource,
    use: z.enum([
        'profile',
        'background'
    ]),
    width: z.optional(z.union([
        z.int(),
        z.null()
    ]))
});
export const zPyAppearanceIntent = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    operation: z.enum([
        'set',
        'remove'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ])),
    use: z.enum([
        'profile',
        'background'
    ])
});
export const zPyAppearanceCommitRequest = z.object({
    expected_revision: z.int().gte(1),
    idempotency_key: z.string().min(1).max(128),
    intent: zPyAppearanceIntent,
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyAppearancePlanRequest = z.object({
    expected_revision: z.int().gte(1),
    intent: zPyAppearanceIntent
});
export const zPyCatalogPreviewSource = z.object({
    catalog_item_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9:_-]*$/),
    type: z.literal('catalog')
});
export const zPyChatClientContext = z.object({
    locale: z.optional(z.union([
        z.string().max(64),
        z.null()
    ])),
    time_zone: z.optional(z.union([
        z.string().max(64),
        z.null()
    ])),
    ui_locale: z.optional(z.union([
        z.string().max(35),
        z.null()
    ]))
});
export const zPyAnimaChatRequest = z.object({
    attached_file_ids: z.optional(z.union([
        z.array(z.string()).max(50),
        z.null()
    ])),
    chat_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    client_context: z.optional(z.union([
        zPyChatClientContext,
        z.null()
    ])),
    dispatch_options: z.optional(z.union([
        zPyAnimaDispatchOptions,
        z.null()
    ])),
    message: z.string(),
    model_provider_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    run_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    runtime_revision: z.string().max(128)
});
export const zPyChatCreate = z.object({
    anima_id: z.string(),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    title: z.optional(z.union([
        z.string().max(200),
        z.null()
    ]))
});
export const zPyChatSearchRequest = z.object({
    limit: z.optional(z.int().gte(1).lte(50)).default(20),
    offset: z.optional(z.int().gte(0)).default(0),
    query: z.string().min(2).max(200)
});
export const zPyChatSearchResult = z.object({
    anima_id: z.string(),
    anima_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    anima_profile_picture_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    chat_id: z.string(),
    chat_title: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    message_id: z.int(),
    score: z.number(),
    snippet: z.string(),
    turn: z.optional(z.union([
        z.int(),
        z.null()
    ]))
});
export const zPyChatSearchResponse = z.object({
    has_more: z.boolean(),
    limit: z.int(),
    offset: z.int(),
    query: z.string(),
    results: z.array(zPyChatSearchResult)
});
export const zPyChatUpdate = z.object({
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    title: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyContentDiagnostic = z.object({
    code: z.string(),
    message: z.string(),
    relative_path: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyContentEvidenceRootRequest = z.object({
    kind: z.enum([
        'voice',
        'avatar',
        'appearance',
        'gesture',
        'reaction',
        'pose',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    source: zItemRevisionRef
});
export const zPyContentEvidenceRequest = z.object({
    roots: z.array(zPyContentEvidenceRootRequest).min(1).max(1000),
    schema_version: z.literal(1)
});
export const zPyContentFile = z.object({
    file_ref: z.string(),
    filename: z.string(),
    media_type: z.string(),
    ordinal: z.int(),
    relative_path: z.string(),
    role: z.string(),
    sha256: z.string(),
    size_bytes: z.int(),
    url: z.string()
});
export const zPyContentPreviewRootRequest = z.object({
    kind: z.enum([
        'voice',
        'avatar',
        'appearance',
        'gesture',
        'reaction',
        'pose',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    source: z.union([
        z.object({
            type: z.literal('catalog')
        }).and(zPyCatalogPreviewSource),
        z.object({
            type: z.literal('builtin')
        }).and(zPyBuiltinPreviewSource)
    ])
});
export const zPyContentPreviewsPrepareRequest = z.object({
    roots: z.array(zPyContentPreviewRootRequest).min(1).max(1000),
    schema_version: z.literal(1)
});
export const zPyContentScanSummary = z.object({
    invalid: z.int(),
    missing: z.int(),
    scanned: z.int(),
    source: z.enum([
        'included',
        'local'
    ]),
    valid: z.int()
});
export const zPyContentSelection = z.object({
    catalog_item_id: z.string(),
    logical_key: z.union([
        z.string(),
        z.null()
    ]),
    type: z.optional(z.literal('catalog')).default('catalog')
});
export const zPyContentItem = z.object({
    dependencies: z.array(z.string()),
    description: z.union([
        z.string(),
        z.null()
    ]),
    diagnostics: z.array(zPyContentDiagnostic),
    display_name: z.string(),
    editable: z.boolean(),
    files: z.array(zPyContentFile),
    implementation_kind: z.union([
        z.string(),
        z.null()
    ]),
    item_id: z.string(),
    kind: z.string(),
    logical_key: z.union([
        z.string(),
        z.null()
    ]),
    metadata: z.record(z.string(), z.unknown()),
    name: z.string(),
    origin: z.enum([
        'included',
        'local'
    ]),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    provenance: z.record(z.string(), z.unknown()),
    relative_locator: z.string(),
    revision_sha256: z.union([
        z.string(),
        z.null()
    ]),
    scanned_at: z.union([
        z.iso.datetime(),
        z.null()
    ]),
    scope: z.enum([
        'included',
        'owner',
        'installation_shared'
    ]),
    selection: zPyContentSelection,
    semantic_key: z.union([
        z.string(),
        z.null()
    ]),
    source: z.enum([
        'included',
        'local'
    ]),
    status: z.enum([
        'valid',
        'invalid',
        'missing',
        'scan_required'
    ])
});
export const zPyContentCatalog = z.object({
    items: z.array(zPyContentItem),
    scan_required: z.boolean()
});
export const zPyContentRescan = z.object({
    catalog: zPyContentCatalog,
    summaries: z.array(zPyContentScanSummary)
});
export const zPyContentSaveResult = z.object({
    item: zPyContentItem,
    operation_id: z.string()
});
export const zPyCrisisResourceRegionOption = z.object({
    code: z.string(),
    label: z.string()
});
export const zPyCrisisResources = z.object({
    preferred_region: z.union([
        z.string(),
        z.null()
    ]),
    regions: z.array(zPyCrisisResourceRegionOption),
    resolved: zCrisisResourceRegion
});
export const zPyElevenLabsAudioResponse = z.object({
    audio_base64: z.string(),
    file_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    media_type: z.string(),
    output_format: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    voice_id: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyElevenLabsSoundEffectsRequest = z.object({
    duration_seconds: z.optional(z.union([
        z.number().gt(0).lte(22),
        z.null()
    ])),
    loop: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    model_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    output_format: z.optional(z.union([
        z.string(),
        z.null()
    ])).default('mp3_44100_128'),
    prompt_influence: z.optional(z.union([
        z.number().gte(0).lte(1),
        z.null()
    ])),
    text: z.string().min(1).max(1000)
});
export const zPyElevenLabsVoice = z.object({
    category: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    labels: z.optional(z.record(z.string(), z.string())),
    name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    preview_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    requires_verification: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    voice_id: z.string()
});
export const zPyElevenLabsVoiceSettings = z.object({
    similarity_boost: z.optional(z.union([
        z.number().gte(0).lte(1),
        z.null()
    ])),
    stability: z.optional(z.union([
        z.number().gte(0).lte(1),
        z.null()
    ]))
});
export const zPyElevenLabsTextToSpeechRequest = z.object({
    model_id: z.optional(z.literal('eleven_v4_turbo')).default('eleven_v4_turbo'),
    output_format: z.optional(z.union([
        z.string(),
        z.null()
    ])).default('mp3_44100_128'),
    text: z.string().min(1).max(2000),
    voice_id: z.string().min(1),
    voice_settings: z.optional(z.union([
        zPyElevenLabsVoiceSettings,
        z.null()
    ]))
});
export const zPyEmbeddingRefreshStatus = z.object({
    error_category: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    pending: z.optional(z.int()).default(0),
    state: z.enum([
        'off',
        'current',
        're_embedding',
        'retrying'
    ])
});
export const zPyEmotionalState = z.object({
    admiration: z.optional(z.int().gte(0).lte(30)).default(0),
    amusement: z.optional(z.int().gte(0).lte(30)).default(0),
    anger: z.optional(z.int().gte(0).lte(30)).default(0),
    annoyance: z.optional(z.int().gte(0).lte(30)).default(0),
    caring: z.optional(z.int().gte(0).lte(30)).default(0),
    confidence: z.optional(z.int().gte(0).lte(30)).default(0),
    confusion: z.optional(z.int().gte(0).lte(30)).default(0),
    curiosity: z.optional(z.int().gte(0).lte(30)).default(0),
    desire: z.optional(z.int().gte(0).lte(30)).default(0),
    disappointment: z.optional(z.int().gte(0).lte(30)).default(0),
    disapproval: z.optional(z.int().gte(0).lte(30)).default(0),
    disgust: z.optional(z.int().gte(0).lte(30)).default(0),
    embarrassment: z.optional(z.int().gte(0).lte(30)).default(0),
    excitement: z.optional(z.int().gte(0).lte(30)).default(0),
    fear: z.optional(z.int().gte(0).lte(30)).default(0),
    gratitude: z.optional(z.int().gte(0).lte(30)).default(0),
    grief: z.optional(z.int().gte(0).lte(30)).default(0),
    joy: z.optional(z.int().gte(0).lte(30)).default(0),
    love: z.optional(z.int().gte(0).lte(30)).default(0),
    nervousness: z.optional(z.int().gte(0).lte(30)).default(0),
    optimism: z.optional(z.int().gte(0).lte(30)).default(0),
    remorse: z.optional(z.int().gte(0).lte(30)).default(0),
    respect: z.optional(z.int().gte(0).lte(30)).default(0),
    sadness: z.optional(z.int().gte(0).lte(30)).default(0)
});
export const zPyAnimaResponse = z.object({
    aggregate_revision: z.int().gte(1),
    archive_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    avatar: z.optional(z.union([
        zPyAvatarResponse,
        z.null()
    ])),
    avatar_catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    avatar_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    chat_profile: z.optional(z.union([
        zPyAnimaChatProfileResponse,
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    display_name: z.string(),
    emotional_state: z.optional(z.union([
        zPyEmotionalState,
        z.null()
    ])),
    id: z.string(),
    identity_status: z.enum([
        'ready',
        'repair_required'
    ]),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    organization_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    pocket_voice_catalog_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    profile_picture_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyAnimaUpdate = z.object({
    avatar_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    created_by_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    display_name: z.optional(z.union([
        z.string().min(1).max(40),
        z.null()
    ])),
    emotional_state: z.optional(z.union([
        zPyEmotionalState,
        z.null()
    ])),
    last_updated_by_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    organization_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    profile_picture_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyAnimaUpdateRequest = z.object({
    anima: z.optional(z.union([
        zPyAnimaUpdate,
        z.null()
    ])),
    expected_aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ]))
});
export const zPyGestureBinding = z.object({
    binding_id: z.string(),
    config_overrides: z.optional(z.record(z.string(), z.unknown())),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    implementation_kind: z.enum([
        'anima_clip',
        'vrma'
    ]),
    logical_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    semantic_key: z.string(),
    source: zPyCatalogLoadoutSource
});
export const zPyGestureIntent = z.object({
    binding_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    config_overrides: z.optional(z.record(z.string(), z.unknown())),
    operation: z.enum([
        'add',
        'update',
        'reconfigure',
        'remove'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPyGestureCommitRequest = z.object({
    expected_revision: z.int().gte(1),
    idempotency_key: z.string().min(1).max(128),
    intent: zPyGestureIntent,
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyGesturePlanRequest = z.object({
    expected_revision: z.int().gte(1),
    intent: zPyGestureIntent
});
export const zPyIdleIntent = z.object({
    binding_id: z.optional(z.union([
        z.string().min(1).max(128),
        z.null()
    ])),
    emotion: z.optional(z.union([
        z.string().min(1).max(64),
        z.null()
    ])),
    intensity: z.optional(z.union([
        z.union([
            z.literal(1),
            z.literal(2),
            z.literal(3)
        ]),
        z.null()
    ])),
    operation: z.enum([
        'add',
        'remove'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPyIdleCommitRequest = z.object({
    expected_revision: z.int().gte(1),
    idempotency_key: z.string().min(1).max(128),
    intent: zPyIdleIntent,
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyIdleMember = z.object({
    available: z.boolean(),
    binding_id: z.string(),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    item_id: z.string(),
    name: z.string(),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPyIdleCell = z.object({
    emotion: z.string(),
    gestures: z.optional(z.array(zPyIdleMember)),
    intensity: z.union([
        z.literal(1),
        z.literal(2),
        z.literal(3)
    ])
});
export const zPyAnimaIdle = z.object({
    cells: z.optional(z.array(zPyIdleCell)),
    default_pool: z.optional(z.array(zPyIdleMember))
});
export const zPyIdlePlanRequest = z.object({
    expected_revision: z.int().gte(1),
    intent: zPyIdleIntent
});
export const zPyIdlePlayback = z.object({
    cycle_seconds: z.optional(z.union([
        z.number().gt(0),
        z.null()
    ])),
    duration_seconds: z.optional(z.union([
        z.number().gt(0),
        z.null()
    ])),
    eligible: z.boolean(),
    loop_type: z.optional(z.union([
        z.enum([
            'once',
            'repeat',
            'pingpong'
        ]),
        z.null()
    ])),
    reason: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    repetitions: z.optional(z.union([
        z.int().gt(0),
        z.null()
    ])),
    time_scale: z.optional(z.union([
        z.number().gt(0),
        z.null()
    ]))
});
export const zPyLoadoutCommitResult = z.object({
    action: z.string(),
    aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    anima_id: z.string(),
    idempotent_replay: z.optional(z.boolean()).default(false),
    revision: z.int().gte(1)
});
export const zPyLoadoutDiagnostic = z.object({
    code: z.string(),
    message: z.string(),
    params: z.optional(z.record(z.string(), z.string())),
    scope: z.optional(z.enum([
        'source',
        'target'
    ]))
});
export const zPyLoadoutPlan = z.object({
    action: z.enum([
        'add',
        'update',
        'replace',
        'remove',
        'revert',
        'unchanged'
    ]),
    aggregate_revision: z.int().gte(1),
    current_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    final_gesture_count: z.int().gte(0),
    included_resource_counts: z.optional(z.record(z.string(), z.int())),
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/),
    target_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    warnings: z.optional(z.array(zPyLoadoutDiagnostic))
});
export const zPyMemoryCueEpisode = z.object({
    text: z.string()
});
export const zPyMemoryCueMemories = z.object({
    entry_id: z.string(),
    excerpt: z.string(),
    version: z.int()
});
export const zPyMemoryCue = z.object({
    episode: z.union([
        zPyMemoryCueEpisode,
        z.null()
    ]),
    memories: z.union([
        zPyMemoryCueMemories,
        z.null()
    ])
});
export const zPyMemoryEntryCreateRequest = z.object({
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    create_parents: z.optional(z.boolean()).default(false),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    expected_version: z.optional(z.union([
        z.int().gte(0),
        z.null()
    ])).default(0),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    name: z.string(),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    type: z.enum([
        'file',
        'directory'
    ])
});
export const zPyMemoryEntryHeader = z.object({
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.string(),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    name: z.string(),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    path: z.string(),
    scope: z.enum([
        'user',
        'anima'
    ]),
    size_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    type: z.enum([
        'file',
        'directory'
    ]),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    version: z.int()
});
export const zPyAnimaIdentityItem = z.object({
    aggregate_revision: z.int().gte(1),
    anima_id: z.string(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    display_name: z.string(),
    entry: z.optional(z.union([
        zPyMemoryEntryHeader,
        z.null()
    ])),
    identity_status: z.enum([
        'ready',
        'repair_required'
    ]),
    memories_entry: z.optional(z.union([
        zPyMemoryEntryHeader,
        z.null()
    ]))
});
export const zPyAnimaIdentityListResponse = z.object({
    identities: z.optional(z.array(zPyAnimaIdentityItem))
});
export const zPyMemoryEntryListResponse = z.object({
    entries: z.optional(z.array(zPyMemoryEntryHeader)),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    recursive: z.optional(z.boolean()).default(false)
});
export const zPyMemoryEntryPatchRequest = z.object({
    content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expected_aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    expected_version: z.int().gte(0),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyMemoryEntryResponse = z.object({
    aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.string(),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    name: z.string(),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    path: z.string(),
    scope: z.enum([
        'user',
        'anima'
    ]),
    size_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    type: z.enum([
        'file',
        'directory'
    ]),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    version: z.int()
});
export const zPyMemoryEntryRevertRequest = z.object({
    expected_aggregate_revision: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    expected_version: z.int().gte(1),
    target_version: z.int().gte(1)
});
export const zPyMemoryEntryVersionFieldChange = z.object({
    new: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    old: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyMemoryEntryVersionDetail = z.object({
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    change_metadata: z.optional(z.record(z.string(), z.unknown())),
    content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    deleted_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    description_change: z.optional(z.union([
        zPyMemoryEntryVersionFieldChange,
        z.null()
    ])),
    entry_id: z.string(),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    name: z.string(),
    operation: z.enum([
        'create',
        'update',
        'move',
        'delete',
        'undo',
        'revert'
    ]),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    path: z.string(),
    path_change: z.optional(z.union([
        zPyMemoryEntryVersionFieldChange,
        z.null()
    ])),
    previous_version: z.int().gte(0),
    scope: z.enum([
        'user',
        'anima'
    ]),
    size_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    type: z.enum([
        'file',
        'directory'
    ]),
    unified_diff: z.string(),
    version: z.int()
});
export const zPyMemoryEntryVersionSummary = z.object({
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    change_metadata: z.optional(z.record(z.string(), z.unknown())),
    content_sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    deleted_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    entry_id: z.string(),
    kind: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    operation: z.enum([
        'create',
        'update',
        'move',
        'delete',
        'undo',
        'revert'
    ]),
    parent_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    path: z.string(),
    scope: z.enum([
        'user',
        'anima'
    ]),
    size_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    type: z.enum([
        'file',
        'directory'
    ]),
    version: z.int()
});
export const zPyMemoryEntryVersionListResponse = z.object({
    entry_id: z.string(),
    next_before_version: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    versions: z.optional(z.array(zPyMemoryEntryVersionSummary))
});
export const zPyMemoryEpisodeItem = z.object({
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    episode_path: z.string(),
    id: z.string(),
    kind: z.string(),
    local_date: z.iso.date(),
    local_timezone: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    occurred_at: z.iso.datetime(),
    processed_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    processed_by_run_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source_anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source_chat_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source_message_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source_run_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    status: z.enum([
        'pending',
        'processed'
    ]),
    text: z.string(),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyMemoryEpisodeListResponse = z.object({
    items: z.optional(z.array(zPyMemoryEpisodeItem))
});
export const zPyMemoryManagerApprovalDecisionRequest = z.object({
    decision: z.enum([
        'approve',
        'reject'
    ]),
    feedback: z.optional(z.union([
        z.string().max(2000),
        z.null()
    ]))
});
export const zPyMemoryManagerEpisodeProcessingRunCreateRequest = z.object({
    auto_approve_diffs: z.optional(z.boolean()).default(false)
});
export const zPyMemoryManagerMessage = z.object({
    content: z.string(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    id: z.string(),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    role: z.enum([
        'user',
        'assistant',
        'system'
    ]),
    run_id: z.string()
});
export const zPyMemoryManagerMessageCreateRequest = z.object({
    auto_approve_diffs: z.optional(z.boolean()).default(false),
    content: z.string().min(1).max(4000)
});
export const zPyMemoryManagerReflectionRunCreateRequest = z.object({
    anima_id: z.string().min(1),
    auto_approve_diffs: z.optional(z.boolean()).default(false)
});
export const zPyMemoryManagerReflectionSummary = z.object({
    anima_id: z.string(),
    anima_name: z.string(),
    remaining_turn_count: z.int().gte(0),
    started_at: z.iso.datetime(),
    turn_count: z.int().gte(1)
});
export const zPyMemoryManagerRunCreateRequest = z.object({
    auto_approve_diffs: z.optional(z.boolean()).default(false),
    message: z.optional(z.union([
        z.string().max(4000),
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown()))
});
export const zPyMemoryManagerTaskSummary = z.object({
    batch_size: z.int().gte(1).lte(50),
    has_more: z.boolean(),
    kind: z.literal('episode_processing'),
    processed_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    started_at: z.iso.datetime(),
    status: z.enum([
        'processing',
        'processed'
    ])
});
export const zPyMemoryManagerRun = z.object({
    completed_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    error: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.string(),
    kind: z.optional(z.enum([
        'general',
        'episode_processing',
        'reflection'
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    model_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_provider: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    reflection: z.optional(z.union([
        zPyMemoryManagerReflectionSummary,
        z.null()
    ])),
    status: z.enum([
        'active',
        'waiting_approval',
        'completed',
        'failed'
    ]),
    summary: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    task: z.optional(z.union([
        zPyMemoryManagerTaskSummary,
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    usage_metadata: z.optional(z.record(z.string(), z.unknown()))
});
export const zPyMemoryPatchPreview = z.object({
    expected_version: z.optional(z.union([
        z.int().gte(0),
        z.null()
    ])),
    new_content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    new_description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    old_content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    old_description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    operation: z.enum([
        'create',
        'update',
        'delete'
    ]),
    path: z.string(),
    summary: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    unified_diff: z.string()
});
export const zPyMemoryManagerApproval = z.object({
    applied_version: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    can_undo: z.optional(z.boolean()).default(false),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    decided_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    decision_feedback: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    id: z.string(),
    operation_metadata: z.optional(z.record(z.string(), z.unknown())),
    preview: zPyMemoryPatchPreview,
    run_id: z.string(),
    status: z.enum([
        'pending',
        'approved',
        'rejected'
    ]),
    target_entry_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    undo_version: z.optional(z.union([
        z.int().gte(1),
        z.null()
    ])),
    undone_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyMemoryManagerApprovalUndoResponse = z.object({
    approval: zPyMemoryManagerApproval,
    deleted: z.boolean(),
    target_entry_id: z.string(),
    undo_version: z.int().gte(1)
});
export const zPyMemoryManagerRunResponse = z.object({
    approvals: z.optional(z.array(zPyMemoryManagerApproval)),
    messages: z.optional(z.array(zPyMemoryManagerMessage)),
    run: zPyMemoryManagerRun
});
export const zPyModelAssetLease = z.object({
    asset_id: z.string(),
    expires_at: z.iso.datetime(),
    lease_id: z.string(),
    ttl_seconds: z.number()
});
export const zPyModelAssetLeaseRequest = z.object({
    lease_id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)
});
export const zPyModelAssetState = z.object({
    bytes_downloaded: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    content_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files_total: z.int(),
    files_verified: z.int(),
    id: z.string(),
    license_ref: z.string(),
    media_type: z.union([
        z.string(),
        z.null()
    ]),
    reason: z.optional(z.union([
        z.enum([
            'asset_download_failed',
            'asset_host_not_allowed',
            'asset_size_invalid',
            'asset_hash_invalid',
            'asset_store_failed',
            'asset_insufficient_space'
        ]),
        z.null()
    ])),
    required_free_bytes: z.int(),
    requires: z.optional(z.array(z.string())),
    size_bytes: z.int(),
    status: z.enum([
        'not_installed',
        'downloading',
        'installed',
        'failed'
    ]),
    total_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    version: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyModelAssetList = z.object({
    assets: z.array(zPyModelAssetState),
    downloads_offered: z.optional(z.boolean()).default(true),
    free_bytes: z.union([
        z.int(),
        z.null()
    ])
});
export const zPyModelCapabilitiesView = z.object({
    accepts: z.array(z.string()),
    native_tool_support: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    structured_output_transport: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    supported_reasoning_efforts: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    supports_reasoning: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    supports_streaming: z.boolean(),
    supports_tools: z.boolean(),
    tools_with_structured_output: z.boolean()
});
export const zPyConfiguredModel = z.object({
    allow_memory_writes: z.boolean(),
    capabilities: zPyModelCapabilitiesView,
    connection_id: z.string(),
    context_window_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    early_compaction: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    hidden: z.boolean(),
    id: z.string(),
    model: z.string(),
    model_kind: z.enum([
        'chat',
        'embedding'
    ]),
    model_label: z.string(),
    probe_result: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    provider_type: z.string(),
    source: z.enum([
        'builtin',
        'owner'
    ]),
    template_id: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyModelConnectionCompatibility = z.object({
    fold_developer_role: z.optional(z.boolean()).default(false),
    reasoning_mode: z.optional(z.enum([
        'openai_effort',
        'deepseek_thinking',
        'omit'
    ])),
    send_openai_extensions: z.optional(z.boolean()).default(true),
    send_stream_usage: z.optional(z.boolean()).default(true),
    strip_function_strict: z.optional(z.boolean()).default(false)
});
export const zPyModelConnection = z.object({
    base_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    compatibility: zPyModelConnectionCompatibility,
    credential_env: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    credential_state: z.enum([
        'configured',
        'missing',
        'not_required'
    ]),
    id: z.string(),
    logo_provider: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    models: z.optional(z.array(zPyConfiguredModel)),
    name: z.string(),
    preset: z.string(),
    source: z.enum([
        'builtin',
        'owner'
    ]),
    timeout_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ]))
});
export const zPyModelConnectionCredential = z.object({
    env: z.optional(z.union([
        z.string().max(96),
        z.null()
    ])),
    mode: z.optional(z.enum([
        'none',
        'env',
        'managed'
    ]))
});
export const zPyModelConnectionDetection = z.object({
    base_url: z.string(),
    category: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    models: z.array(z.string()),
    preset: z.string(),
    reachable: z.boolean()
});
export const zPyModelConnectionPreset = z.object({
    compatibility: zPyModelConnectionCompatibility,
    default_base_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    expects_key: z.boolean(),
    id: z.string(),
    label: z.string(),
    local: z.boolean(),
    logo_provider: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    suggested_credential_env: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    timeout_seconds: z.number()
});
export const zPyModelConnectionRequest = z.object({
    base_url: z.string().min(1).max(2048),
    compatibility: z.optional(z.union([
        zPyModelConnectionCompatibility,
        z.null()
    ])),
    credential: z.optional(zPyModelConnectionCredential),
    name: z.string().min(1).max(80),
    preset: z.string().min(1).max(40),
    timeout_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ]))
});
export const zPyModelConnectionUpdate = z.object({
    base_url: z.optional(z.union([
        z.string().min(1).max(2048),
        z.null()
    ])),
    compatibility: z.optional(z.union([
        zPyModelConnectionCompatibility,
        z.null()
    ])),
    credential: z.optional(z.union([
        zPyModelConnectionCredential,
        z.null()
    ])),
    name: z.optional(z.union([
        z.string().min(1).max(80),
        z.null()
    ])),
    preset: z.optional(z.union([
        z.string().min(1).max(40),
        z.null()
    ])),
    timeout_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ]))
});
export const zPyModelProbeRequest = z.object({
    kind: z.optional(z.enum([
        'chat',
        'embedding'
    ])),
    model: z.string().min(1).max(256),
    provider_type: z.optional(z.union([
        z.enum([
            'OpenAIHTTPAgent',
            'OpenAIResponsesHTTPAgent',
            'AnthropicMessagesHTTPAgent'
        ]),
        z.null()
    ]))
});
export const zPyModelProbeStep = z.object({
    category: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    detail: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    ok: z.boolean()
});
export const zPyModelProbeReport = z.object({
    context_window_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    embedding_dimensions: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    max_output_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    model: z.string(),
    native_tool_support: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    notes: z.optional(z.array(z.string())),
    steps: z.array(zPyModelProbeStep),
    structured_output_transport: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    supported_reasoning_efforts: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    supports_streaming: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    supports_tools: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    tools_with_structured_output: z.optional(z.union([
        z.boolean(),
        z.null()
    ]))
});
export const zPyModelProviderCatalogItem = z.object({
    accepts: z.optional(z.array(z.string())),
    api_standard: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    connection_id: z.optional(z.string()).default('openai'),
    connection_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    context_window_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    default_reasoning_effort: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    hidden: z.optional(z.boolean()).default(false),
    id: z.string(),
    logo_provider: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model: z.string(),
    model_client: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_kind: z.optional(z.string()).default('chat'),
    model_label: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_provider: z.string(),
    native_tool_support: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    produces: z.optional(z.array(z.string())),
    provider_label: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    requestable_native_tool_support: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    source: z.optional(z.string()).default('builtin'),
    supported_reasoning_efforts: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    supports_developer_role: z.optional(z.boolean()).default(true),
    supports_reasoning: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    supports_streaming: z.optional(z.boolean()).default(false),
    supports_tools: z.optional(z.boolean()).default(false)
});
export const zPyModelRoleAssignment = z.object({
    assignment_available: z.boolean(),
    connection_name: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_label: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_provider_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    requested_model_provider_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    role: z.enum([
        'chat',
        'utility',
        'memory_manager',
        'embeddings'
    ]),
    source: z.enum([
        'owner',
        'default',
        'inherited',
        'off'
    ])
});
export const zPyModelRoles = z.object({
    embeddings_refresh: zPyEmbeddingRefreshStatus,
    roles: z.array(zPyModelRoleAssignment)
});
export const zPyModelUsageAnima = z.object({
    anima_id: z.string(),
    display_name: z.string(),
    model_provider_id: z.string()
});
export const zPyModelUsage = z.object({
    animas: z.optional(z.array(zPyModelUsageAnima)),
    roles: z.optional(z.array(z.string()))
});
export const zPyModelRemovalResult = z.object({
    removed: z.boolean(),
    usage: zPyModelUsage
});
export const zPyOnboardingCompleteRequest = z.object({
    adult_confirmed: z.boolean(),
    chat_model_provider_id: z.optional(z.union([
        z.string().min(1).max(512),
        z.null()
    ])),
    display_name: z.string().min(1).max(30)
});
export const zPyOpenRouterModel = z.object({
    context_length: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    id: z.string(),
    name: z.string(),
    supports_structured_outputs: z.boolean(),
    supports_tools: z.boolean()
});
export const zPyOpenRouterModels = z.object({
    models: z.array(zPyOpenRouterModel)
});
export const zPyOwnerModelCapabilities = z.object({
    accepts_images: z.optional(z.boolean()).default(false),
    structured_output_transport: z.optional(z.union([
        z.enum([
            'json_schema',
            'json_object'
        ]),
        z.null()
    ])).default('json_schema'),
    supported_reasoning_efforts: z.optional(z.array(z.string()).max(7)),
    supports_streaming: z.optional(z.boolean()).default(true),
    supports_tools: z.optional(z.boolean()).default(false),
    tools_with_structured_output: z.optional(z.boolean()).default(true)
});
export const zPyOwnerModelPatch = z.object({
    allow_memory_writes: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    capabilities: z.optional(z.union([
        zPyOwnerModelCapabilities,
        z.null()
    ])),
    clear_context_window: z.optional(z.boolean()).default(false),
    context_window_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    early_compaction: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    hidden: z.optional(z.union([
        z.boolean(),
        z.null()
    ])),
    label: z.optional(z.union([
        z.string().max(120),
        z.null()
    ])),
    probe_result: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ]))
});
export const zPyOwnerModelRequest = z.object({
    allow_memory_writes: z.optional(z.boolean()).default(true),
    capabilities: z.optional(z.union([
        zPyOwnerModelCapabilities,
        z.null()
    ])),
    context_window_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    kind: z.optional(z.enum([
        'chat',
        'embedding'
    ])),
    label: z.optional(z.union([
        z.string().max(120),
        z.null()
    ])),
    model: z.string().min(1).max(256),
    probe_result: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    provider_type: z.optional(z.union([
        z.enum([
            'OpenAIHTTPAgent',
            'OpenAIResponsesHTTPAgent',
            'AnthropicMessagesHTTPAgent'
        ]),
        z.null()
    ])),
    template_id: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyPreparedPreviewRoot = z.object({
    closure_item_ids: z.array(z.string()),
    item_id: z.string(),
    kind: z.enum([
        'voice',
        'avatar',
        'appearance',
        'gesture',
        'reaction',
        'pose',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    root_key: z.string(),
    source: z.union([
        z.object({
            type: z.literal('catalog')
        }).and(zPyCatalogPreviewSource),
        z.object({
            type: z.literal('builtin')
        }).and(zPyBuiltinPreviewSource)
    ])
});
export const zPyReactionIntent = z.object({
    binding_id: z.optional(z.union([
        z.string().min(1).max(128),
        z.null()
    ])),
    emotion: z.optional(z.union([
        z.string().min(1).max(64),
        z.null()
    ])),
    intensity: z.optional(z.union([
        z.union([
            z.literal(1),
            z.literal(2),
            z.literal(3),
            z.literal(4)
        ]),
        z.null()
    ])),
    operation: z.enum([
        'add',
        'remove',
        'restore_starter'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPyReactionCommitRequest = z.object({
    expected_revision: z.int().gte(1),
    idempotency_key: z.string().min(1).max(128),
    intent: zPyReactionIntent,
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyReactionMember = z.object({
    available: z.boolean(),
    binding_id: z.string(),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    item_id: z.string(),
    name: z.string(),
    origin: z.enum([
        'starter',
        'custom'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPyReactionCell = z.object({
    emotion: z.string(),
    intensity: z.union([
        z.literal(1),
        z.literal(2),
        z.literal(3),
        z.literal(4)
    ]),
    members: z.optional(z.array(zPyReactionMember)),
    state: z.enum([
        'starter',
        'custom',
        'empty'
    ])
});
export const zPyAnimaLoadout = z.object({
    aggregate_revision: z.int().gte(1),
    anima_id: z.string(),
    appearances: z.optional(z.array(zPyAnimaAppearance)),
    avatar_source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ])),
    gestures: z.array(zPyGestureBinding),
    idle: zPyAnimaIdle,
    reactions: z.array(zPyReactionCell),
    revision: z.int().gte(1),
    starter_version: z.int().gte(1),
    voice_source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ])),
    warnings: z.optional(z.array(zPyLoadoutDiagnostic))
});
export const zPyReactionPlanRequest = z.object({
    expected_revision: z.int().gte(1),
    intent: zPyReactionIntent
});
export const zPyRuntimeActionImplementation = z.object({
    file_role: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    kind: z.enum([
        'anima_clip',
        'vrma'
    ])
});
export const zPyRuntimeBundle = z.object({
    file_refs: z.array(z.string()).min(2).max(256),
    format: z.enum([
        'json',
        'binary'
    ]),
    id: z.string().regex(/^[0-9a-f]{64}$/),
    total_bytes: z.int().gt(0).lte(4194304),
    url: z.string()
});
export const zPyRuntimeCatalogItemSource = z.object({
    item_id: z.string(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ]),
    type: z.optional(z.literal('catalog_item')).default('catalog_item')
});
export const zPyRuntimeContentDiagnostic = z.object({
    code: z.string(),
    item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    message: z.string(),
    root_id: z.string(),
    slot_key: z.string()
});
export const zPyRuntimeContentEntry = z.object({
    display_name: z.string(),
    item_id: z.string(),
    kind: z.string(),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    member_refs: z.optional(z.array(z.string())),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyRuntimeContentMember = z.object({
    file_ref: z.string(),
    filename: z.string(),
    item_id: z.string(),
    media_type: z.string(),
    role: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.int().gt(0),
    url: z.string()
});
export const zPyRuntimeContentRoot = z.object({
    entry_ids: z.optional(z.array(z.string())),
    item_id: z.string(),
    kind: z.string(),
    member_refs: z.optional(z.array(z.string())),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    root_id: z.string(),
    slot_key: z.string()
});
export const zPyRuntimeContentDescriptor = z.object({
    admitted_item_revisions: z.optional(z.record(z.string(), z.string())),
    diagnostics: z.optional(z.array(zPyRuntimeContentDiagnostic)),
    entries: z.optional(z.array(zPyRuntimeContentEntry)),
    members: z.optional(z.array(zPyRuntimeContentMember)),
    revision: z.string(),
    roots: z.optional(z.array(zPyRuntimeContentRoot)),
    schema_version: z.optional(z.int()).default(2),
    total_bytes: z.int().gte(0)
});
export const zPyRuntimeContext = z.object({
    bootstrap_status: z.enum([
        'ready',
        'repair_required'
    ]),
    display_name: z.union([
        z.string(),
        z.null()
    ]),
    failed_steps: z.array(z.enum([
        'local_profile',
        'user_settings',
        'profile_memory',
        'starter_animas'
    ])),
    first_run_complete: z.boolean(),
    principal_id: z.string(),
    schema_version: z.optional(z.literal(1)).default(1)
});
export const zPyRuntimeFile = z.object({
    file_ref: z.string(),
    filename: z.string(),
    media_type: z.string(),
    ordinal: z.int(),
    role: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.int(),
    url: z.string()
});
export const zPyRuntimeAction = z.object({
    binding_id: z.string(),
    config: z.optional(z.record(z.string(), z.unknown())),
    content_type: z.enum([
        'gesture',
        'reaction'
    ]),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    emotion: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    implementation: zPyRuntimeActionImplementation,
    intensity: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    missing_references: z.optional(z.record(z.string(), z.string())),
    name: z.string(),
    reference_map: z.optional(z.record(z.string(), z.string())),
    runtime_root_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    semantic_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: zPyRuntimeCatalogItemSource
});
export const zPyRuntimeAppearance = z.object({
    binding_id: z.string(),
    files: z.optional(z.array(zPyRuntimeFile)),
    height: z.int(),
    presentation: z.record(z.string(), z.unknown()),
    revision: z.string(),
    runtime_root_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: zPyRuntimeCatalogItemSource,
    use: z.enum([
        'profile',
        'background'
    ]),
    width: z.int()
});
export const zPyRuntimeAvatar = z.object({
    avatar_id: z.string(),
    face_parts: z.optional(z.union([
        zAvatarFacePartCorrection,
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    revision: z.string(),
    runtime_root_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: zPyRuntimeCatalogItemSource
});
export const zPyRuntimeIdleGesture = z.object({
    binding_id: z.string(),
    config: z.optional(z.record(z.string(), z.unknown())),
    content_type: z.optional(z.literal('gesture')).default('gesture'),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    emotion: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    idle_playback: zPyIdlePlayback,
    implementation: zPyRuntimeActionImplementation,
    intensity: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    missing_references: z.optional(z.record(z.string(), z.string())),
    name: z.string(),
    reference_map: z.optional(z.record(z.string(), z.string())),
    runtime_root_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    semantic_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    source: zPyRuntimeCatalogItemSource
});
export const zPyRuntimeIdle = z.object({
    cells: z.optional(z.record(z.string(), z.record(z.string(), z.array(z.string())))),
    default_pool: z.optional(z.array(z.string())),
    gestures: z.optional(z.array(zPyRuntimeIdleGesture))
});
export const zPyRuntimeImagePresentation = z.object({
    fit: z.optional(z.enum([
        'cover',
        'contain'
    ])),
    focal_x: z.optional(z.number().gte(0).lte(1)).default(0.5),
    focal_y: z.optional(z.number().gte(0).lte(1)).default(0.5),
    zoom: z.optional(z.number().gte(1).lte(4)).default(1)
});
export const zPyRuntimeImageReference = z.object({
    content_revision: z.string(),
    content_type: z.string(),
    height: z.int().gte(1).lte(512),
    presentation: zPyRuntimeImagePresentation,
    source_type: z.literal('catalog'),
    url: z.string(),
    width: z.int().gte(1).lte(512)
});
export const zPyAnimaPresentation = z.object({
    anima_id: z.string(),
    display_name: z.string(),
    presentation_revision: z.string(),
    profile_thumbnail: z.optional(z.union([
        zPyRuntimeImageReference,
        z.null()
    ]))
});
export const zPyAnimaListItem = z.object({
    aggregate_revision: z.int().gte(1),
    archive_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    avatar: z.optional(z.union([
        zPyAvatarResponse,
        z.null()
    ])),
    avatar_catalog_item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    avatar_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    chat_profile: z.optional(z.union([
        zPyAnimaChatProfileResponse,
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    display_name: z.string(),
    emotional_state: z.optional(z.union([
        zPyEmotionalState,
        z.null()
    ])),
    id: z.string(),
    identity_status: z.enum([
        'ready',
        'repair_required'
    ]),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    organization_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    pocket_voice_catalog_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    presentation: zPyAnimaPresentation,
    profile_picture_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyRuntimeLease = z.object({
    effective_revision: z.string(),
    expires_at: z.iso.datetime()
});
export const zPyRuntimeSupport = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    content_type: z.enum([
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    definition: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    logical_resource_files: z.optional(z.record(z.string(), z.record(z.string(), z.unknown()))),
    logical_resource_urls: z.optional(z.record(z.string(), z.string())),
    name: z.string(),
    provenance: z.optional(z.array(z.string())),
    reference_map: z.optional(z.record(z.string(), z.string())),
    runtime_id: z.string(),
    runtime_root_ids: z.optional(z.array(z.string())),
    source: zPyRuntimeCatalogItemSource
});
export const zPyRuntimeVoice = z.object({
    binding_id: z.string(),
    codec: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    name: z.string(),
    runtime_root_id: z.string(),
    source: zPyRuntimeCatalogItemSource,
    voices: z.optional(z.array(z.string()))
});
export const zPyRuntimeWarning = z.object({
    code: z.string(),
    message: z.string(),
    scope: z.string()
});
export const zPySearchMemoryFileDebugResult = z.object({
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    path: z.string(),
    snippet: z.string()
});
export const zPySearchMemoryFilesDebugRequest = z.object({
    query: z.string().min(1).max(2048)
});
export const zPySearchMemoryFilesDebugResponse = z.object({
    memory_results: z.optional(z.array(zPySearchMemoryFileDebugResult)),
    query: z.string()
});
export const zPySingleSelectionIntent = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    operation: z.enum([
        'set',
        'remove'
    ]),
    source: z.optional(z.union([
        zPyCatalogLoadoutSource,
        z.null()
    ]))
});
export const zPySingleSelectionCommitRequest = z.object({
    expected_revision: z.int().gte(1),
    idempotency_key: z.string().min(1).max(128),
    intent: zPySingleSelectionIntent,
    plan_digest: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPySingleSelectionPlanRequest = z.object({
    expected_revision: z.int().gte(1),
    intent: zPySingleSelectionIntent
});
export const zPyTypedBatchDiagnostic = z.object({
    code: z.string(),
    current_revision_sha256: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    expected_revision_sha256: z.optional(z.union([
        z.string().regex(/^[0-9a-f]{64}$/),
        z.null()
    ])),
    item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    message: z.string(),
    root_key: z.string()
});
export const zPyTypedContentFile = z.object({
    file_ref: z.string(),
    filename: z.string(),
    logical_path: z.string(),
    media_type: z.string(),
    ordinal: z.int().gte(1),
    role: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.int().gt(0),
    url: z.string()
});
export const zPyTypedDependency = z.object({
    alias: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    config: z.optional(z.record(z.string(), z.unknown())),
    item_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    kind: z.enum([
        'avatar',
        'gesture',
        'pose',
        'reaction',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect',
        'appearance',
        'voice'
    ]),
    ref: z.string()
});
export const zPyAppearance = z.object({
    avatar_model: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    height: z.optional(z.union([
        z.int().gt(0),
        z.null()
    ])),
    item_id: z.string(),
    kind: z.optional(z.literal('appearance')).default('appearance'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    presentation: z.optional(z.record(z.string(), z.unknown())),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ]),
    width: z.optional(z.union([
        z.int().gt(0),
        z.null()
    ]))
});
export const zPyAppearancePage = z.object({
    items: z.array(zPyAppearance)
});
export const zPyAvatarContent = z.object({
    compatibility: z.optional(z.record(z.string(), z.unknown())),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    face_parts: z.optional(z.union([
        zAvatarFacePartCorrection,
        z.null()
    ])),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('avatar')).default('avatar'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_role: z.optional(z.literal('model')).default('model'),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    portrait: z.optional(z.union([
        zPyAvatarPortrait,
        z.null()
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPyAvatarContentPage = z.object({
    items: z.array(zPyAvatarContent)
});
export const zPyGesture = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    implementation: zPyActionImplementation,
    item_id: z.string(),
    kind: z.optional(z.literal('gesture')).default('gesture'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    semantic_key: z.string(),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPyGesturePage = z.object({
    items: z.array(zPyGesture)
});
export const zPyParticleEffect = z.object({
    definition: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('particle_effect')).default('particle_effect'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    runtime_defaults: z.optional(z.record(z.string(), z.unknown())),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPyParticleEffectPage = z.object({
    items: z.array(zPyParticleEffect)
});
export const zPyPose = z.object({
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('pose')).default('pose'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    pose_id: z.string(),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPyPosePage = z.object({
    items: z.array(zPyPose)
});
export const zPyReaction = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    emotion: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    files: z.optional(z.array(zPyTypedContentFile)),
    implementation: zPyActionImplementation,
    intensity: z.optional(z.union([
        z.union([
            z.literal(1),
            z.literal(2),
            z.literal(3),
            z.literal(4)
        ]),
        z.null()
    ])),
    item_id: z.string(),
    kind: z.optional(z.literal('reaction')).default('reaction'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPyReactionPage = z.object({
    items: z.array(zPyReaction)
});
export const zPySceneEffect = z.object({
    definition: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('scene_effect')).default('scene_effect'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    runtime_defaults: z.optional(z.record(z.string(), z.unknown())),
    source: z.enum([
        'included',
        'local'
    ]),
    technical_source: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ]))
});
export const zPySceneEffectPage = z.object({
    items: z.array(zPySceneEffect)
});
export const zPySoundEffect = z.object({
    codec: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    defaults: z.optional(z.record(z.string(), z.unknown())),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    duration_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('sound_effect')).default('sound_effect'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.enum([
        'included',
        'local'
    ])
});
export const zPySoundEffectPage = z.object({
    items: z.array(zPySoundEffect)
});
export const zPyTypedPreviewFile = z.object({
    file_ref: z.string(),
    filename: z.string(),
    logical_path: z.string(),
    media_type: z.string(),
    ordinal: z.int().gte(1),
    role: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.int().gt(0),
    url: z.string()
});
export const zPyPreparedPreviewLease = z.object({
    expires_at: z.iso.datetime(),
    files: z.array(zPyTypedPreviewFile),
    preview_id: z.string(),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyUsageInputDetails = z.object({
    audio_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    cached_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0)
});
export const zPyUsageOutputDetails = z.object({
    accepted_prediction_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    audio_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    reasoning_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    rejected_prediction_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0)
});
export const zPyUsage = z.object({
    input_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    input_tokens_details: z.optional(z.union([
        zPyUsageInputDetails,
        z.null()
    ])),
    output_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    output_tokens_details: z.optional(z.union([
        zPyUsageOutputDetails,
        z.null()
    ])),
    requests: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0),
    total_tokens: z.optional(z.union([
        z.int(),
        z.null()
    ])).default(0)
});
export const zPyChatMessage = z.object({
    chat_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    content: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    data: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    id: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    internal: z.optional(z.boolean()).default(false),
    memory_cue: z.optional(z.union([
        zPyMemoryCue,
        z.null()
    ])),
    message_type: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    model_provider: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    role: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    run_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    turn: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    usage: z.optional(z.union([
        zPyUsage,
        z.null()
    ]))
});
export const zPyChatMessagesResponse = z.object({
    chat_id: z.string(),
    messages: z.array(zPyChatMessage)
});
export const zPyChatResponse = z.object({
    active_context_tokens: z.optional(z.int()).default(0),
    anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    api_standard: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    id: z.string(),
    last_message_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    last_model_client: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    last_model_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    last_model_provider_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    metadata: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    title: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    usage: z.optional(z.union([
        zPyUsage,
        z.null()
    ]))
});
export const zPyUserFileFinalizeRequest = z.record(z.string(), z.unknown());
export const zPyUserFileProcessRequest = z.object({
    force: z.optional(z.boolean()).default(false)
});
export const zPyUserFileProcessResponse = z.object({
    file_id: z.string(),
    file_status: z.string(),
    job_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    job_status: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    reused_existing_job: z.boolean()
});
export const zPyUserFileProcessingJobResponse = z.object({
    attempts: z.int(),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    finished_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    job_id: z.string(),
    last_error: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    max_attempts: z.int(),
    run_after: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    started_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    status: z.string(),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyUserFileResponse = z.object({
    chunk_count: z.optional(z.int()).default(0),
    created_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    declared_content_type: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    declared_size_bytes: z.int(),
    detected_content_type: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    file_id: z.string(),
    last_error: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    latest_processing_job: z.optional(z.union([
        zPyUserFileProcessingJobResponse,
        z.null()
    ])),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    normalized_extension: z.string(),
    original_filename: z.string(),
    processed_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    sha256: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    status: z.string(),
    stored_size_bytes: z.optional(z.union([
        z.int(),
        z.null()
    ])),
    updated_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ])),
    upload_expires_at: z.optional(z.union([
        z.iso.datetime(),
        z.null()
    ]))
});
export const zPyUserFileListResponse = z.object({
    files: z.array(zPyUserFileResponse)
});
export const zPyUserFileSearchRequest = z.object({
    file_ids: z.optional(z.union([
        z.array(z.string()),
        z.null()
    ])),
    limit: z.optional(z.int().gte(1).lte(50)).default(10),
    mode: z.optional(z.enum([
        'keyword',
        'semantic',
        'hybrid'
    ])),
    query: z.string().min(1).max(2048)
});
export const zPyUserFileSearchResult = z.object({
    chunk_id: z.string(),
    chunk_index: z.int(),
    file_id: z.string(),
    match_type: z.string(),
    metadata: z.optional(z.record(z.string(), z.unknown())),
    normalized_extension: z.string(),
    original_filename: z.string(),
    score: z.number(),
    text: z.string()
});
export const zPyUserFileSearchResponse = z.object({
    mode: z.enum([
        'keyword',
        'semantic',
        'hybrid'
    ]),
    query: z.string(),
    results: z.array(zPyUserFileSearchResult),
    warnings: z.optional(z.array(z.string()))
});
export const zPyUserFileUploadInitRequest = z.object({
    content_type: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    filename: z.string().min(1),
    size_bytes: z.int().gt(0)
});
export const zPyUserFileUploadInitResponse = z.object({
    expires_at: z.iso.datetime(),
    file_id: z.string(),
    headers: z.optional(z.record(z.string(), z.string())),
    method: z.optional(z.literal('PUT')).default('PUT'),
    upload_url: z.string()
});
export const zPyUserProfile = z.object({
    display_name: z.union([
        z.string(),
        z.null()
    ])
});
export const zPyUserProfileUpdate = z.object({
    display_name: z.string().min(1).max(30)
});
export const zPyUserSettings = z.object({
    last_active_anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    locale: z.optional(z.union([
        z.enum([
            'en',
            'ja',
            'ko',
            'zh-Hans',
            'zh-Hant'
        ]),
        z.null()
    ])),
    preferences: z.optional(z.record(z.string(), z.unknown())),
    theme: z.optional(z.string()).default('anima'),
    user_id: z.string()
});
export const zPyUserSettingsUpdate = z.object({
    last_active_anima_id: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    locale: z.optional(z.union([
        z.enum([
            'en',
            'ja',
            'ko',
            'zh-Hans',
            'zh-Hant'
        ]),
        z.null()
    ])),
    preferences: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ])),
    theme: z.optional(z.union([
        z.string(),
        z.null()
    ]))
});
export const zPyVoiceContent = z.object({
    codec: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('voice')).default('voice'),
    language: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    sample_rate_hz: z.optional(z.union([
        z.int().gt(0),
        z.null()
    ])),
    source: z.enum([
        'included',
        'local'
    ]),
    voices: z.optional(z.array(z.string()))
});
export const zPyVoiceContentPage = z.object({
    items: z.array(zPyVoiceContent)
});
export const zPyWebSearchSettings = z.object({
    backend: z.optional(z.union([
        z.enum([
            'searxng',
            'brave'
        ]),
        z.null()
    ])),
    base_url: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    configured: z.boolean(),
    credential_env: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    credential_state: z.optional(z.enum([
        'configured',
        'missing',
        'not_required'
    ])),
    managed_credential_env: z.string(),
    timeout_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ]))
});
export const zPyWebSearchSettingsRequest = z.object({
    backend: z.enum([
        'searxng',
        'brave'
    ]),
    base_url: z.optional(z.union([
        z.string().max(2048),
        z.null()
    ])),
    credential: z.optional(zPyModelConnectionCredential),
    timeout_seconds: z.optional(z.union([
        z.number(),
        z.null()
    ]))
});
export const zPyWebSearchTestResult = z.object({
    category: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    ok: z.boolean(),
    result_count: z.optional(z.int()).default(0)
});
export const zRecommendedAnimaActions = z.object({
    gestures: z.array(zGestureSelection),
    reactions: z.record(z.string(), z.record(z.string(), z.array(zItemRevisionRef).max(4)))
});
export const zReviewedImportItem = z.object({
    entry_id: z.string(),
    kind: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    name: z.string(),
    notices: z.optional(z.array(zImportItemNotice)).default([]),
    original_name: z.string(),
    selected: z.boolean()
});
export const zReviewedNonPortableItem = z.object({
    kind: z.enum([
        'appearance',
        'avatar',
        'avatar_effect',
        'gesture',
        'particle_effect',
        'pose',
        'reaction',
        'scene_effect',
        'sound_effect',
        'voice'
    ]),
    name: z.string(),
    outcome: z.enum([
        'rebound',
        'unavailable'
    ])
});
export const zReviewedPackageImport = z.object({
    anima: z.union([
        zPortableAnima,
        z.null()
    ]),
    expires_at: z.iso.datetime(),
    filename: z.string(),
    items: z.array(zReviewedImportItem),
    kind: z.enum([
        'content',
        'anima'
    ]),
    non_portable: z.optional(z.array(zReviewedNonPortableItem)).default([]),
    operation_id: z.string(),
    package_sha256: z.string(),
    required_count: z.int(),
    review_digest: z.string(),
    selected_count: z.int(),
    size_bytes: z.int(),
    stage_id: z.string()
});
export const zPackageStageStatus = z.object({
    active: z.boolean(),
    expected_size_bytes: z.int(),
    expires_at: z.iso.datetime(),
    filename: z.string(),
    next_part_index: z.int(),
    operation_id: z.string(),
    part_size_bytes: z.int(),
    received_bytes: z.int(),
    review: z.optional(z.union([
        zReviewedPackageImport,
        z.null()
    ])),
    stage_id: z.string(),
    state: z.string()
});
export const zSilhouetteAttachment = z.object({
    fill: z.optional(z.enum([
        'pattern',
        'tint'
    ])),
    kind: z.literal('silhouette'),
    patternScale: z.optional(z.number().gt(0).lte(20)).default(1),
    scroll: z.optional(zAvatarEffectVector2)
});
export const zSourceRevision = z.object({
    kind: z.enum([
        'voice',
        'avatar',
        'appearance',
        'gesture',
        'reaction',
        'pose',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export const zPyContentEvidenceRoot = z.object({
    expected_source_revisions: z.record(z.string(), zSourceRevision),
    kind: z.enum([
        'voice',
        'avatar',
        'appearance',
        'gesture',
        'reaction',
        'pose',
        'particle_effect',
        'avatar_effect',
        'scene_effect',
        'sound_effect'
    ]),
    root_key: z.string(),
    source: zItemRevisionRef
});
export const zPyContentEvidenceResponse = z.object({
    combined_expected_source_revisions: z.record(z.string(), zSourceRevision),
    complete: z.boolean(),
    diagnostics: z.array(zPyTypedBatchDiagnostic),
    roots: z.array(zPyContentEvidenceRoot),
    schema_version: z.optional(z.literal(1)).default(1)
});
export const zStarterPackIdentity = z.object({
    id: z.literal('builtin:starter-loadout'),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    version: z.literal(1)
});
export const zAnimaCreationOptions = z.object({
    counts: zAnimaCreationCounts,
    diagnostics: z.array(zAnimaCreationDiagnostic),
    expected_source_revisions: z.record(z.string(), zSourceRevision),
    limits: zAnimaCreationLimits,
    recommended: zRecommendedAnimaActions,
    schema_version: z.literal(1),
    starter_pack: zStarterPackIdentity
});
export const zAnimaSpecInput = z.object({
    appearance: zAnimaAppearanceInput,
    avatar: zItemRevisionRef,
    display_name: z.string().min(1).max(40),
    expected_source_revisions: z.record(z.string(), z.unknown()),
    gestures: z.array(zGestureSelection).max(500),
    identity_markdown: z.string(),
    reactions: z.record(z.string(), z.record(z.string(), z.array(zItemRevisionRef).max(4))),
    schema_version: z.literal(1),
    starter_pack: zStarterPackIdentity,
    voice: z.optional(z.union([
        zCreationVoiceInput,
        z.null()
    ]))
});
export const zAnimaSpecOutput = z.object({
    appearance: zAnimaAppearanceOutput,
    avatar: zItemRevisionRef,
    display_name: z.string().min(1).max(40),
    expected_source_revisions: z.record(z.string(), z.unknown()),
    gestures: z.array(zGestureSelection).max(500),
    identity_markdown: z.string(),
    reactions: z.record(z.string(), z.record(z.string(), z.array(zItemRevisionRef).max(4))),
    schema_version: z.literal(1),
    starter_pack: zStarterPackIdentity,
    voice: z.optional(z.union([
        zCreationVoiceOutput,
        z.null()
    ]))
});
export const zAnimaValidationResult = z.object({
    schema_version: z.literal(1),
    spec: zAnimaSpecOutput,
    warnings: z.array(zAnimaCreationDiagnostic)
});
export const zCreateAnimaRequest = z.object({
    appearance: zAnimaAppearanceInput,
    avatar: zItemRevisionRef,
    display_name: z.string().min(1).max(40),
    expected_source_revisions: z.record(z.string(), z.unknown()),
    gestures: z.array(zGestureSelection).max(500),
    idempotency_key: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    identity_markdown: z.string(),
    reactions: z.record(z.string(), z.record(z.string(), z.array(zItemRevisionRef).max(4))),
    schema_version: z.literal(1),
    starter_pack: zStarterPackIdentity,
    voice: z.optional(z.union([
        zCreationVoiceInput,
        z.null()
    ]))
});
export const zLegacyCreateAnimaRequest = z.object({
    appearance: zAnimaAppearanceInput,
    avatar: zItemRevisionRef,
    display_name: z.string().min(1).max(40),
    expected_source_revisions: z.record(z.string(), z.unknown()),
    gestures: z.array(zGestureSelection).max(500),
    idempotency_key: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    identity_markdown: z.string(),
    reactions: z.record(z.string(), z.record(z.string(), z.array(zItemRevisionRef).max(4))),
    schema_version: z.literal(1),
    starter_pack: zStarterPackIdentity,
    voice: z.optional(z.union([
        zCreationVoiceInput,
        z.null()
    ]))
});
export const zStickerAttachment = z.object({
    around: z.optional(z.enum([
        'head',
        'body'
    ])),
    kind: z.literal('sticker'),
    offset: z.optional(zAvatarEffectVector2),
    rotationDeg: z.optional(z.number().gte(-3600).lte(3600)).default(0),
    size: z.optional(z.number().gt(0).lte(2)).default(0.25)
});
export const zAvatarEffectDefinitionV2 = z.object({
    appearance: z.optional(zAvatarEffectAppearance),
    art: zAvatarEffectArt,
    attachment: z.union([
        z.object({
            kind: z.literal('face_surface')
        }).and(zFaceSurfaceAttachment),
        z.object({
            kind: z.literal('face_landmark')
        }).and(zFaceLandmarkAttachment),
        z.object({
            kind: z.literal('body')
        }).and(zBodyAttachment),
        z.object({
            kind: z.literal('sticker')
        }).and(zStickerAttachment),
        z.object({
            kind: z.literal('silhouette')
        }).and(zSilhouetteAttachment)
    ]),
    faceOptions: z.optional(z.union([
        zAvatarEffectFaceOptions,
        z.null()
    ])),
    motion: z.optional(zAvatarEffectMotion),
    region: z.enum([
        'eyes',
        'undereye',
        'blush',
        'mouth',
        'emote',
        'full_face',
        'body',
        'sticker',
        'silhouette'
    ]),
    schema: z.literal('animama/avatar-effect/2'),
    soundAlias: z.optional(z.union([
        z.string().min(1).max(255),
        z.null()
    ]))
});
export const zPyAvatarEffect = z.object({
    definition: z.optional(z.union([
        zAvatarEffectDefinitionV2,
        z.null()
    ])),
    definition_error: z.optional(z.union([
        z.enum([
            'avatar_effect_conversion_required',
            'avatar_effect_definition_invalid'
        ]),
        z.null()
    ])),
    dependencies: z.optional(z.array(zPyTypedDependency)),
    description: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    editable: z.boolean(),
    files: z.optional(z.array(zPyTypedContentFile)),
    item_id: z.string(),
    kind: z.optional(z.literal('avatar_effect')).default('avatar_effect'),
    logical_key: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    name: z.string(),
    portability: z.optional(z.enum([
        'portable',
        'non-portable'
    ])),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    runtime_defaults: z.optional(z.record(z.string(), z.unknown())),
    source: z.enum([
        'included',
        'local'
    ]),
    technical_source: z.optional(z.union([
        z.record(z.string(), z.unknown()),
        z.null()
    ]))
});
export const zPyAvatarEffectPage = z.object({
    items: z.array(zPyAvatarEffect)
});
export const zPyContentPreviewsPrepareResponse = z.object({
    complete: z.boolean(),
    diagnostics: z.array(zPyTypedBatchDiagnostic),
    items: z.array(z.union([
        z.object({
            kind: z.literal('gesture')
        }).and(zPyGesture),
        z.object({
            kind: z.literal('reaction')
        }).and(zPyReaction),
        z.object({
            kind: z.literal('pose')
        }).and(zPyPose),
        z.object({
            kind: z.literal('particle_effect')
        }).and(zPyParticleEffect),
        z.object({
            kind: z.literal('avatar_effect')
        }).and(zPyAvatarEffect),
        z.object({
            kind: z.literal('scene_effect')
        }).and(zPySceneEffect),
        z.object({
            kind: z.literal('sound_effect')
        }).and(zPySoundEffect),
        z.object({
            kind: z.literal('avatar')
        }).and(zPyAvatarContent),
        z.object({
            kind: z.literal('appearance')
        }).and(zPyAppearance),
        z.object({
            kind: z.literal('voice')
        }).and(zPyVoiceContent)
    ])),
    lease: z.union([
        zPyPreparedPreviewLease,
        z.null()
    ]),
    roots: z.array(zPyPreparedPreviewRoot),
    schema_version: z.optional(z.literal(1)).default(1)
});
export const zPyRuntimeAvatarEffect = z.object({
    config: z.optional(z.record(z.string(), z.unknown())),
    content_type: z.optional(z.literal('avatar_effect')).default('avatar_effect'),
    definition: z.optional(z.union([
        zAvatarEffectDefinitionV2,
        z.null()
    ])),
    definition_error: z.optional(z.union([
        z.enum([
            'avatar_effect_conversion_required',
            'avatar_effect_definition_invalid'
        ]),
        z.null()
    ])),
    files: z.optional(z.array(zPyRuntimeFile)),
    logical_resource_files: z.optional(z.record(z.string(), z.record(z.string(), z.unknown()))),
    logical_resource_urls: z.optional(z.record(z.string(), z.string())),
    name: z.string(),
    provenance: z.optional(z.array(z.string())),
    reference_map: z.optional(z.record(z.string(), z.string())),
    runtime_id: z.string(),
    runtime_root_ids: z.optional(z.array(z.string())),
    source: zPyRuntimeCatalogItemSource
});
export const zPyAnimaRuntime = z.object({
    appearances: z.optional(z.array(zPyRuntimeAppearance)),
    avatar: z.optional(z.union([
        zPyRuntimeAvatar,
        z.null()
    ])),
    avatar_effects: z.optional(z.array(zPyRuntimeAvatarEffect)),
    bundles: z.optional(z.array(zPyRuntimeBundle).max(32)),
    can_chat: z.optional(z.boolean()).default(true),
    catalog_version: z.optional(z.int()).default(4),
    content_descriptor: zPyRuntimeContentDescriptor,
    effective_revision: z.string(),
    gestures: z.optional(z.array(zPyRuntimeAction)),
    idle: z.optional(zPyRuntimeIdle),
    lease_expires_at: z.iso.datetime(),
    loadout_revision: z.int(),
    particle_effects: z.optional(z.array(zPyRuntimeSupport)),
    poses: z.optional(z.array(zPyRuntimeAction)),
    reaction_cells: z.optional(z.record(z.string(), z.record(z.string(), z.array(z.string())))),
    reactions: z.optional(z.array(zPyRuntimeAction)),
    scene_effects: z.optional(z.array(zPyRuntimeSupport)),
    sound_effects: z.optional(z.array(zPyRuntimeSupport)),
    voice: z.optional(z.union([
        zPyRuntimeVoice,
        z.null()
    ])),
    warnings: z.optional(z.array(zPyRuntimeWarning))
});
export const zPyTypedContentPreview = z.object({
    expected_source_revisions: z.optional(z.record(z.string(), zSourceRevision)),
    expires_at: z.iso.datetime(),
    files: z.array(zPyTypedPreviewFile),
    idle_playback: z.optional(z.record(z.string(), zPyIdlePlayback)),
    item: z.union([
        z.object({
            kind: z.literal('gesture')
        }).and(zPyGesture),
        z.object({
            kind: z.literal('reaction')
        }).and(zPyReaction),
        z.object({
            kind: z.literal('pose')
        }).and(zPyPose),
        z.object({
            kind: z.literal('particle_effect')
        }).and(zPyParticleEffect),
        z.object({
            kind: z.literal('avatar_effect')
        }).and(zPyAvatarEffect),
        z.object({
            kind: z.literal('scene_effect')
        }).and(zPySceneEffect),
        z.object({
            kind: z.literal('sound_effect')
        }).and(zPySoundEffect),
        z.object({
            kind: z.literal('avatar')
        }).and(zPyAvatarContent),
        z.object({
            kind: z.literal('appearance')
        }).and(zPyAppearance),
        z.object({
            kind: z.literal('voice')
        }).and(zPyVoiceContent)
    ]),
    optional_omitted: z.optional(z.record(z.string(), z.string())),
    preview_id: z.string(),
    revision_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    supports: z.optional(z.array(z.union([
        z.object({
            kind: z.literal('gesture')
        }).and(zPyGesture),
        z.object({
            kind: z.literal('reaction')
        }).and(zPyReaction),
        z.object({
            kind: z.literal('pose')
        }).and(zPyPose),
        z.object({
            kind: z.literal('particle_effect')
        }).and(zPyParticleEffect),
        z.object({
            kind: z.literal('avatar_effect')
        }).and(zPyAvatarEffect),
        z.object({
            kind: z.literal('scene_effect')
        }).and(zPySceneEffect),
        z.object({
            kind: z.literal('sound_effect')
        }).and(zPySoundEffect),
        z.object({
            kind: z.literal('avatar')
        }).and(zPyAvatarContent),
        z.object({
            kind: z.literal('appearance')
        }).and(zPyAppearance),
        z.object({
            kind: z.literal('voice')
        }).and(zPyVoiceContent)
    ])))
});
export const zUserFileProcessingCapability = z.object({
    enabled: z.boolean(),
    last_heartbeat_at: z.union([
        z.iso.datetime(),
        z.null()
    ]),
    pack_id: z.union([
        z.literal('document-processing'),
        z.null()
    ]),
    supported_extensions: z.array(z.string()),
    worker_state: z.enum([
        'disabled',
        'starting',
        'ready',
        'stale'
    ])
});
export const zValidationError = z.object({
    ctx: z.optional(z.record(z.string(), z.unknown())),
    input: z.optional(z.unknown()),
    loc: z.array(z.union([
        z.string(),
        z.int()
    ])),
    msg: z.string(),
    type: z.string()
});
export const zHttpValidationError = z.object({
    detail: z.optional(z.array(zValidationError))
});
export const zWebSearchCapability = z.object({
    backend: z.optional(z.union([
        z.enum([
            'searxng',
            'brave'
        ]),
        z.null()
    ])),
    configuration: z.optional(z.boolean()).default(false),
    configured: z.optional(z.boolean()).default(false),
    credential_state: z.optional(z.union([
        z.enum([
            'configured',
            'missing',
            'not_required'
        ]),
        z.null()
    ]))
});
export const zRuntimeCapabilities = z.object({
    anima_creation: z.boolean(),
    automatic_episode_processing: z.optional(z.boolean()).default(false),
    browser_telemetry: z.optional(z.union([
        zBrowserTelemetryCapability,
        z.null()
    ])),
    chat: z.boolean(),
    chat_file_uploads: z.boolean(),
    companion_safety: zCompanionSafetyCapability,
    gemini_tts: z.optional(z.union([
        zGeminiTtsCapability,
        z.null()
    ])),
    library_previews: z.optional(z.boolean()).default(true),
    local_filesystem_administration: z.boolean(),
    model_configuration: z.optional(z.boolean()).default(false),
    model_role_selection: z.boolean(),
    model_selection: z.boolean(),
    native_features: z.boolean(),
    offline_multilingual_speech_asset_version: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    offline_multilingual_speech_enabled: z.optional(z.boolean()).default(false),
    offline_multilingual_speech_gpu_asset_version: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    offline_speech_asset_version: z.union([
        z.string(),
        z.null()
    ]),
    offline_speech_enabled: z.boolean(),
    offline_speech_gpu_asset_version: z.optional(z.union([
        z.string(),
        z.null()
    ])),
    provider_credentials: z.boolean(),
    runtime_kind: z.enum([
        'desktop',
        'self_hosted_web',
        'hosted'
    ]),
    schema_version: z.optional(z.literal(2)).default(2),
    user_file_processing: zUserFileProcessingCapability,
    web_search: z.optional(zWebSearchCapability)
});
export const zHealthHealthGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zHealthHealthGetResponse = z.record(z.string(), z.string());
export const zListAnimasV1AnimasGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListAnimasV1AnimasGetResponse = z.array(zPyAnimaListItem);
export const zCreateAnimaV1AnimasPostData = z.object({
    body: zCreateAnimaRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateAnimaV1AnimasPostResponse = zAnimaCreationResult;
export const zGetAnimaCreationOptionsV1AnimasCreationOptionsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetAnimaCreationOptionsV1AnimasCreationOptionsGetResponse = zAnimaCreationOptions;
export const zEnsureAnimaStartersV1AnimasStartersEnsurePostData = z.object({
    body: zEnsureAnimaStartersRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zEnsureAnimaStartersV1AnimasStartersEnsurePostResponse = zEnsureAnimaStartersResult;
export const zInitAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsPostData = z.object({
    body: zPyAvatarUploadInitRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zInitAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsPostResponse = zPyAvatarUploadInitResponse;
export const zAbortAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsUploadIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        upload_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zAbortAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsUploadIdDeleteResponse = z.void();
export const zUploadAnimaVoiceCatalogContentV1AnimasVoiceCatalogsUploadsUploadIdContentPutData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        upload_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUploadAnimaVoiceCatalogContentV1AnimasVoiceCatalogsUploadsUploadIdContentPutResponse = z.void();
export const zFinalizeAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsUploadIdFinalizePostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        upload_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zFinalizeAnimaVoiceCatalogUploadV1AnimasVoiceCatalogsUploadsUploadIdFinalizePostResponse = zPyContentSaveResult;
export const zDeleteAnimaV1AnimasAnimaIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDeleteAnimaV1AnimasAnimaIdDeleteResponse = z.void();
export const zGetAnimaV1AnimasAnimaIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAnimaV1AnimasAnimaIdGetResponse = zPyAnimaResponse;
export const zPatchAnimaV1AnimasAnimaIdPatchData = z.object({
    body: zPyAnimaUpdateRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPatchAnimaV1AnimasAnimaIdPatchResponse = zPyAnimaResponse;
export const zCommitAppearanceV1AnimasAnimaIdAppearanceCommitPostData = z.object({
    body: zPyAppearanceCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitAppearanceV1AnimasAnimaIdAppearanceCommitPostResponse = zPyLoadoutCommitResult;
export const zPlanAppearanceV1AnimasAnimaIdAppearancePlanPostData = z.object({
    body: zPyAppearancePlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanAppearanceV1AnimasAnimaIdAppearancePlanPostResponse = zPyLoadoutPlan;
export const zGetAnimaArchiveV1AnimasAnimaIdArchiveGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAnimaArchiveV1AnimasAnimaIdArchiveGetResponse = zPyArchive;
export const zListAnimaArchivePassagesV1AnimasAnimaIdArchivePassagesGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.object({
        limit: z.optional(z.int()).default(100),
        offset: z.optional(z.int()).default(0)
    }))
});
export const zListAnimaArchivePassagesV1AnimasAnimaIdArchivePassagesGetResponse = z.array(zPyArchivePassageResponse);
export const zCreateAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPostData = z.object({
    body: zPyArchivePassageCreate,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCreateAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPostResponse = zPyArchivePassageResponse;
export const zDeleteAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPassageIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string(),
        passage_id: z.int()
    }),
    query: z.optional(z.never())
});
export const zDeleteAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPassageIdDeleteResponse = z.void();
export const zUpdateAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPassageIdPatchData = z.object({
    body: zPyArchivePassageUpdate,
    path: z.object({
        anima_id: z.string(),
        passage_id: z.int()
    }),
    query: z.optional(z.never())
});
export const zUpdateAnimaArchivePassageV1AnimasAnimaIdArchivePassagesPassageIdPatchResponse = zPyArchivePassageResponse;
export const zSearchAnimaArchivePassagesV1AnimasAnimaIdArchiveSearchPostData = z.object({
    body: zPyArchivePassageSearchRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zSearchAnimaArchivePassagesV1AnimasAnimaIdArchiveSearchPostResponse = z.array(zPyArchivePassageSearchResult);
export const zCommitAvatarData = z.object({
    body: zPySingleSelectionCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitAvatarResponse = zPyLoadoutCommitResult;
export const zPlanAvatarData = z.object({
    body: zPySingleSelectionPlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanAvatarResponse = zPyLoadoutPlan;
export const zUpdateAnimaChatProfileV1AnimasAnimaIdChatProfilePatchData = z.object({
    body: zPyAnimaChatProfileUpdateRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateAnimaChatProfileV1AnimasAnimaIdChatProfilePatchResponse = zPyAnimaResponse;
export const zChatAnimaDirectSseV1AnimasAnimaIdChatSsePostData = z.object({
    body: zPyAnimaChatRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateAnimaEmotionalStateV1AnimasAnimaIdEmotionalStatePutData = z.object({
    body: zPyEmotionalState,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateAnimaEmotionalStateV1AnimasAnimaIdEmotionalStatePutResponse = zPyAnimaResponse;
export const zCommitGestureV1AnimasAnimaIdGesturesCommitPostData = z.object({
    body: zPyGestureCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitGestureV1AnimasAnimaIdGesturesCommitPostResponse = zPyLoadoutCommitResult;
export const zPlanGestureV1AnimasAnimaIdGesturesPlanPostData = z.object({
    body: zPyGesturePlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanGestureV1AnimasAnimaIdGesturesPlanPostResponse = zPyLoadoutPlan;
export const zCommitIdleV1AnimasAnimaIdIdleCommitPostData = z.object({
    body: zPyIdleCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitIdleV1AnimasAnimaIdIdleCommitPostResponse = zPyLoadoutCommitResult;
export const zPlanIdleV1AnimasAnimaIdIdlePlanPostData = z.object({
    body: zPyIdlePlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanIdleV1AnimasAnimaIdIdlePlanPostResponse = zPyLoadoutPlan;
export const zGetAnimaLoadoutV1AnimasAnimaIdLoadoutGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAnimaLoadoutV1AnimasAnimaIdLoadoutGetResponse = zPyAnimaLoadout;
export const zCommitReactionV1AnimasAnimaIdReactionsCommitPostData = z.object({
    body: zPyReactionCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitReactionV1AnimasAnimaIdReactionsCommitPostResponse = zPyLoadoutCommitResult;
export const zPlanReactionV1AnimasAnimaIdReactionsPlanPostData = z.object({
    body: zPyReactionPlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanReactionV1AnimasAnimaIdReactionsPlanPostResponse = zPyLoadoutPlan;
export const zGetAnimaRuntimeV1AnimasAnimaIdRuntimeGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAnimaRuntimeV1AnimasAnimaIdRuntimeGetResponse = zPyAnimaRuntime;
export const zGetRuntimeBundleV1AnimasAnimaIdRuntimeRevisionsRevisionBundlesBundleIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string(),
        revision: z.string(),
        bundle_id: z.string()
    }),
    query: z.optional(z.never()),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zStreamAnimaRuntimeFileV1AnimasAnimaIdRuntimeRevisionsRevisionFilesFileRefGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string(),
        revision: z.string(),
        file_ref: z.string()
    }),
    query: z.optional(z.never()),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zRenewAnimaRuntimeV1AnimasAnimaIdRuntimeRevisionsRevisionRenewPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string(),
        revision: z.string()
    }),
    query: z.optional(z.never())
});
export const zRenewAnimaRuntimeV1AnimasAnimaIdRuntimeRevisionsRevisionRenewPostResponse = zPyRuntimeLease;
export const zDeleteAnimaSettingsV1AnimasAnimaIdSettingsDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDeleteAnimaSettingsV1AnimasAnimaIdSettingsDeleteResponse = z.void();
export const zGetAnimaSettingsV1AnimasAnimaIdSettingsGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAnimaSettingsV1AnimasAnimaIdSettingsGetResponse = zPyAnimaSettings;
export const zPatchAnimaSettingsV1AnimasAnimaIdSettingsPatchData = z.object({
    body: zPyAnimaSettingsUpdate,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPatchAnimaSettingsV1AnimasAnimaIdSettingsPatchResponse = zPyAnimaSettings;
export const zCommitVoiceData = z.object({
    body: zPySingleSelectionCommitRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitVoiceResponse = zPyLoadoutCommitResult;
export const zPlanVoiceData = z.object({
    body: zPySingleSelectionPlanRequest,
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPlanVoiceResponse = zPyLoadoutPlan;
export const zValidateAnimaV1AnimasValidatePostData = z.object({
    body: zAnimaSpecInput,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zValidateAnimaV1AnimasValidatePostResponse = zAnimaValidationResult;
export const zListAppearanceContentsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListAppearanceContentsResponse = zPyAppearancePage;
export const zSaveAppearanceContentData = z.object({
    body: zBodySaveAppearanceContent,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAppearanceContentResponse = zPyAppearance;
export const zGetAppearanceContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAppearanceContentResponse = zPyAppearance;
export const zPreviewAppearanceContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewAppearanceContentResponse = zPyTypedContentPreview;
export const zListAvatarCatalogV1AvatarCatalogGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        q: z.optional(z.union([
            z.string(),
            z.null()
        ])),
        origin: z.optional(z.string().regex(/^(all|included|local)$/)).default('all'),
        sort: z.optional(z.string().regex(/^(relevance|updated|name)$/)).default('name'),
        limit: z.optional(z.int().gte(1).lte(100)).default(50)
    }))
});
export const zListAvatarCatalogV1AvatarCatalogGetResponse = zPyAvatarCatalogPage;
export const zListAvatarContentsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListAvatarContentsResponse = zPyAvatarContentPage;
export const zSaveAvatarContentData = z.object({
    body: zBodySaveAvatarContent,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAvatarContentResponse = zPyAvatarContent;
export const zGetAvatarContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAvatarContentResponse = zPyAvatarContent;
export const zGetAvatarFacePartsData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAvatarFacePartsResponse = zAvatarFacePartsState;
export const zSaveAvatarFacePartsData = z.object({
    body: zAvatarFacePartsUpdate,
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAvatarFacePartsResponse = zAvatarFacePartsState;
export const zSaveAvatarPortraitData = z.object({
    body: zBodySaveAvatarPortrait,
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAvatarPortraitResponse = zPyAppearance;
export const zGetAvatarSettingsData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAvatarSettingsResponse = zAvatarSettingsState;
export const zSaveAvatarSettingsData = z.object({
    body: zAvatarSettingsUpdate,
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAvatarSettingsResponse = zAvatarSettingsState;
export const zPreviewAvatarContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewAvatarContentResponse = zPyTypedContentPreview;
export const zListAvatarEffectsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListAvatarEffectsResponse = zPyAvatarEffectPage;
export const zSaveAvatarEffectData = z.object({
    body: zBodySaveAvatarEffect,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveAvatarEffectResponse = zPyAvatarEffect;
export const zGetAvatarEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAvatarEffectResponse = zPyAvatarEffect;
export const zPreviewAvatarEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewAvatarEffectResponse = zPyTypedContentPreview;
export const zListAvatarsV1AvatarsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        include_private: z.optional(z.boolean()).default(false)
    }))
});
export const zListAvatarsV1AvatarsGetResponse = z.array(zPyAvatarResponse);
export const zRegisterAvatarV1AvatarsPostData = z.object({
    body: zPyAvatarRegisterRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zRegisterAvatarV1AvatarsPostResponse = zPyAvatarResponse;
export const zDeleteAvatarV1AvatarsAvatarIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        avatar_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDeleteAvatarV1AvatarsAvatarIdDeleteResponse = z.void();
export const zGetAvatarV1AvatarsAvatarIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        avatar_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetAvatarV1AvatarsAvatarIdGetResponse = zPyAvatarResponse;
export const zUpdateAvatarV1AvatarsAvatarIdPatchData = z.object({
    body: zPyAvatarUpdate,
    path: z.object({
        avatar_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateAvatarV1AvatarsAvatarIdPatchResponse = zPyAvatarResponse;
export const zListChatsV1ChatsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        include_last_message_at: z.optional(z.boolean()).default(false)
    }))
});
export const zListChatsV1ChatsGetResponse = z.array(zPyChatResponse);
export const zCreateChatV1ChatsPostData = z.object({
    body: zPyChatCreate,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateChatV1ChatsPostResponse = zPyChatResponse;
export const zSearchChatMessagesV1ChatsSearchPostData = z.object({
    body: zPyChatSearchRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zSearchChatMessagesV1ChatsSearchPostResponse = zPyChatSearchResponse;
export const zDeleteChatV1ChatsChatIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        chat_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDeleteChatV1ChatsChatIdDeleteResponse = z.void();
export const zGetChatV1ChatsChatIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        chat_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetChatV1ChatsChatIdGetResponse = zPyChatResponse;
export const zUpdateChatV1ChatsChatIdPatchData = z.object({
    body: zPyChatUpdate,
    path: z.object({
        chat_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateChatV1ChatsChatIdPatchResponse = zPyChatResponse;
export const zListChatMessagesV1ChatsChatIdMessagesGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        chat_id: z.string()
    }),
    query: z.optional(z.object({
        limit: z.optional(z.int().gte(1).lte(500)).default(200),
        offset: z.optional(z.int().gte(0)).default(0),
        order: z.optional(z.enum([
            'asc',
            'desc'
        ])),
        include_internal: z.optional(z.boolean()).default(false)
    }))
});
export const zListChatMessagesV1ChatsChatIdMessagesGetResponse = zPyChatMessagesResponse;
export const zListContentCatalogV1ContentCatalogGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never()),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zListContentCatalogV1ContentCatalogGetResponse = zPyContentCatalog;
export const zResolveContentEvidenceData = z.object({
    body: zPyContentEvidenceRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zResolveContentEvidenceResponse = zPyContentEvidenceResponse;
export const zStreamContentFileV1ContentFilesFileRefGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_ref: z.string()
    }),
    query: z.optional(z.object({
        variant: z.optional(z.union([
            z.literal('thumbnail'),
            z.null()
        ]))
    })),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zStreamIncludedContentFileV1ContentFilesFileRefSha256Sha256GetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_ref: z.string(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/)
    }),
    query: z.optional(z.object({
        variant: z.optional(z.union([
            z.literal('thumbnail'),
            z.null()
        ]))
    })),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zDeleteContentItemV1ContentItemsItemIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.object({
        expected_revision: z.string().regex(/^[0-9a-f]{64}$/)
    })
});
export const zDeleteContentItemV1ContentItemsItemIdDeleteResponse = z.void();
export const zGetContentItemV1ContentItemsItemIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetContentItemV1ContentItemsItemIdGetResponse = zPyContentItem;
export const zPreparePackageExportV1ContentPackageExportsPostData = z.object({
    body: zPackageExportRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zPreparePackageExportV1ContentPackageExportsPostResponse = zExportReview;
export const zDiscardPackageExportV1ContentPackageExportsExportIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        export_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDiscardPackageExportV1ContentPackageExportsExportIdDeleteResponse = z.void();
export const zDownloadPackageExportV1ContentPackageExportsExportIdFileGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        export_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zSummarizePackageExportV1ContentPackageExportsSummaryPostData = z.object({
    body: zPackageSelectionRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zSummarizePackageExportV1ContentPackageExportsSummaryPostResponse = zExportSummary;
export const zAllocatePackageImportV1ContentPackageImportsPostData = z.object({
    body: zPackageImportCreateRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zAllocatePackageImportV1ContentPackageImportsPostResponse = zPackageStageStatus;
export const zDiscardPackageImportV1ContentPackageImportsStageIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        stage_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDiscardPackageImportV1ContentPackageImportsStageIdDeleteResponse = z.void();
export const zGetPackageImportV1ContentPackageImportsStageIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        stage_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetPackageImportV1ContentPackageImportsStageIdGetResponse = zPackageStageStatus;
export const zCommitPackageImportV1ContentPackageImportsStageIdCommitPostData = z.object({
    body: zPackageImportCommitRequest,
    path: z.object({
        stage_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCommitPackageImportV1ContentPackageImportsStageIdCommitPostResponse = zPackageImportResult;
export const zUploadPackagePartV1ContentPackageImportsStageIdPartsIndexPutData = z.object({
    body: z.string(),
    path: z.object({
        stage_id: z.string(),
        index: z.int()
    }),
    query: z.optional(z.never())
});
export const zUploadPackagePartV1ContentPackageImportsStageIdPartsIndexPutResponse = zPartAck;
export const zReviewPackageImportV1ContentPackageImportsStageIdReviewPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        stage_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zReviewPackageImportV1ContentPackageImportsStageIdReviewPostResponse = zReviewedPackageImport;
export const zGetPackageOperationV1ContentPackageOperationsOperationIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        operation_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetPackageOperationV1ContentPackageOperationsOperationIdGetResponse = zPackageOperationStatus;
export const zStreamContentPreviewFileV1ContentPreviewsPreviewIdRevisionsRevisionSha256FilesFileRefGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        preview_id: z.string(),
        revision_sha256: z.string(),
        file_ref: z.string()
    }),
    query: z.optional(z.never()),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zPrepareContentPreviewsData = z.object({
    body: zPyContentPreviewsPrepareRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zPrepareContentPreviewsResponse = zPyContentPreviewsPrepareResponse;
export const zRescanContentCatalogV1ContentRescanPostData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zRescanContentCatalogV1ContentRescanPostResponse = zPyContentRescan;
export const zAudioIsolationEndpointV1ElevenlabsAudioIsolationPostData = z.object({
    body: zBodyAudioIsolationEndpointV1ElevenlabsAudioIsolationPost,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zAudioIsolationEndpointV1ElevenlabsAudioIsolationPostResponse = zPyElevenLabsAudioResponse;
export const zSoundEffectsEndpointV1ElevenlabsSoundEffectsPostData = z.object({
    body: zPyElevenLabsSoundEffectsRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zSoundEffectsEndpointV1ElevenlabsSoundEffectsPostResponse = zPyElevenLabsAudioResponse;
export const zTextToSpeechEndpointV1ElevenlabsTextToSpeechPostData = z.object({
    body: zPyElevenLabsTextToSpeechRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zTextToSpeechEndpointV1ElevenlabsTextToSpeechPostResponse = zPyElevenLabsAudioResponse;
export const zCloneVoiceEndpointV1ElevenlabsVoicesClonePostData = z.object({
    body: zBodyCloneVoiceEndpointV1ElevenlabsVoicesClonePost,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCloneVoiceEndpointV1ElevenlabsVoicesClonePostResponse = zPyElevenLabsVoice;
export const zGetOwnerEventsSseV1EventsSseGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListUserFilesV1FilesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListUserFilesV1FilesGetResponse = zPyUserFileListResponse;
export const zSearchUserFileChunksV1FilesDebugSearchPostData = z.object({
    body: zPyUserFileSearchRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zSearchUserFileChunksV1FilesDebugSearchPostResponse = zPyUserFileSearchResponse;
export const zInitUserFileUploadV1FilesUploadsPostData = z.object({
    body: zPyUserFileUploadInitRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zInitUserFileUploadV1FilesUploadsPostResponse = zPyUserFileUploadInitResponse;
export const zAbortUserFileUploadV1FilesUploadsFileIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zAbortUserFileUploadV1FilesUploadsFileIdDeleteResponse = z.void();
export const zDeleteUserFileV1FilesFileIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDeleteUserFileV1FilesFileIdDeleteResponse = z.void();
export const zGetUserFileV1FilesFileIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetUserFileV1FilesFileIdGetResponse = zPyUserFileResponse;
export const zUploadUserFileContentV1FilesFileIdContentPutData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUploadUserFileContentV1FilesFileIdContentPutResponse = z.void();
export const zFinalizeUserFileUploadV1FilesFileIdFinalizePostData = z.object({
    body: z.optional(z.union([
        zPyUserFileFinalizeRequest,
        z.null()
    ])),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zFinalizeUserFileUploadV1FilesFileIdFinalizePostResponse = zPyUserFileResponse;
export const zProcessUserFileV1FilesFileIdProcessPostData = z.object({
    body: z.optional(z.union([
        zPyUserFileProcessRequest,
        z.null()
    ])),
    path: z.object({
        file_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zProcessUserFileV1FilesFileIdProcessPostResponse = zPyUserFileProcessResponse;
export const zGetGeminiVoiceSampleV1GeminiVoicesVoiceSampleGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        voice: z.enum([
            'Zephyr',
            'Puck',
            'Charon',
            'Kore',
            'Fenrir',
            'Leda',
            'Orus',
            'Aoede',
            'Callirrhoe',
            'Autonoe',
            'Enceladus',
            'Iapetus',
            'Umbriel',
            'Algieba',
            'Despina',
            'Erinome',
            'Algenib',
            'Rasalgethi',
            'Laomedeia',
            'Achernar',
            'Alnilam',
            'Schedar',
            'Gacrux',
            'Pulcherrima',
            'Achird',
            'Zubenelgenubi',
            'Vindemiatrix',
            'Sadachbia',
            'Sadaltager',
            'Sulafat'
        ])
    }),
    query: z.optional(z.object({
        model_id: z.optional(z.enum([
            'gemini-3.8-flash-lite-tts',
            'gemini-3.8-flash-tts'
        ]))
    })),
    headers: z.optional(z.object({
        'If-None-Match': z.optional(z.union([
            z.string(),
            z.null()
        ]))
    }))
});
export const zGetGeminiVoiceSampleV1GeminiVoicesVoiceSampleGetResponse = z.string();
export const zListGesturesData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListGesturesResponse = zPyGesturePage;
export const zSaveGestureData = z.object({
    body: zBodySaveGesture,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveGestureResponse = zPyGesture;
export const zGetGestureData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetGestureResponse = zPyGesture;
export const zGetGestureIdlePlaybackData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetGestureIdlePlaybackResponse = zPyIdlePlayback;
export const zPreviewGestureData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewGestureResponse = zPyTypedContentPreview;
export const zListAnimaIdentitiesV1MemoryAnimaIdentitiesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListAnimaIdentitiesV1MemoryAnimaIdentitiesGetResponse = zPyAnimaIdentityListResponse;
export const zRepairAnimaMemoriesV1MemoryAnimaMemoriesAnimaIdRepairPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        anima_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zRepairAnimaMemoriesV1MemoryAnimaMemoriesAnimaIdRepairPostResponse = zPyMemoryEntryHeader;
export const zGetAutomaticEpisodeProcessingV1MemoryAutomaticProcessingGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetAutomaticEpisodeProcessingV1MemoryAutomaticProcessingGetResponse = zPyAutomaticEpisodeProcessingStatus;
export const zUpdateAutomaticEpisodeProcessingV1MemoryAutomaticProcessingPutData = z.object({
    body: zPyAutomaticEpisodeProcessingUpdate,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zUpdateAutomaticEpisodeProcessingV1MemoryAutomaticProcessingPutResponse = zPyAutomaticEpisodeProcessingStatus;
export const zDebugSearchMemoryFilesV1MemoryDebugSearchMemoryFilesPostData = z.object({
    body: zPySearchMemoryFilesDebugRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zDebugSearchMemoryFilesV1MemoryDebugSearchMemoryFilesPostResponse = zPySearchMemoryFilesDebugResponse;
export const zListMemoryEntriesV1MemoryEntriesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        anima_id: z.optional(z.union([
            z.string(),
            z.null()
        ])),
        parent_id: z.optional(z.union([
            z.string(),
            z.null()
        ])),
        recursive: z.optional(z.boolean()).default(false)
    }))
});
export const zListMemoryEntriesV1MemoryEntriesGetResponse = zPyMemoryEntryListResponse;
export const zCreateMemoryEntryV1MemoryEntriesPostData = z.object({
    body: zPyMemoryEntryCreateRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateMemoryEntryV1MemoryEntriesPostResponse = zPyMemoryEntryResponse;
export const zGetMemoryEntryByPathV1MemoryEntriesByPathGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.object({
        path: z.string(),
        anima_id: z.optional(z.union([
            z.string(),
            z.null()
        ])),
        type: z.optional(z.enum([
            'file',
            'directory'
        ]))
    })
});
export const zGetMemoryEntryByPathV1MemoryEntriesByPathGetResponse = zPyMemoryEntryResponse;
export const zDeleteMemoryEntryV1MemoryEntriesEntryIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        entry_id: z.string()
    }),
    query: z.object({
        expected_version: z.int().gte(0),
        recursive: z.optional(z.boolean()).default(false)
    })
});
export const zDeleteMemoryEntryV1MemoryEntriesEntryIdDeleteResponse = z.void();
export const zGetMemoryEntryV1MemoryEntriesEntryIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        entry_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetMemoryEntryV1MemoryEntriesEntryIdGetResponse = zPyMemoryEntryResponse;
export const zPatchMemoryEntryV1MemoryEntriesEntryIdPatchData = z.object({
    body: zPyMemoryEntryPatchRequest,
    path: z.object({
        entry_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPatchMemoryEntryV1MemoryEntriesEntryIdPatchResponse = zPyMemoryEntryResponse;
export const zListMemoryEntryVersionsV1MemoryEntriesEntryIdVersionsGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        entry_id: z.string()
    }),
    query: z.optional(z.object({
        before_version: z.optional(z.union([
            z.int().gte(1),
            z.null()
        ])),
        limit: z.optional(z.int().gte(1).lte(100)).default(50)
    }))
});
export const zListMemoryEntryVersionsV1MemoryEntriesEntryIdVersionsGetResponse = zPyMemoryEntryVersionListResponse;
export const zGetMemoryEntryVersionV1MemoryEntriesEntryIdVersionsVersionGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        entry_id: z.string(),
        version: z.int().gte(1)
    }),
    query: z.optional(z.never())
});
export const zGetMemoryEntryVersionV1MemoryEntriesEntryIdVersionsVersionGetResponse = zPyMemoryEntryVersionDetail;
export const zRevertMemoryEntryV1MemoryEntriesEntryIdRevertPostData = z.object({
    body: zPyMemoryEntryRevertRequest,
    path: z.object({
        entry_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zRevertMemoryEntryV1MemoryEntriesEntryIdRevertPostResponse = zPyMemoryEntryResponse;
export const zListMemoryEpisodesV1MemoryEpisodesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        status: z.optional(z.union([
            z.enum([
                'pending',
                'processed'
            ]),
            z.null()
        ])).default('pending'),
        limit: z.optional(z.int().gte(1).lte(1000)).default(100)
    }))
});
export const zListMemoryEpisodesV1MemoryEpisodesGetResponse = zPyMemoryEpisodeListResponse;
export const zDecideMemoryManagerApprovalV1MemoryManagerApprovalsApprovalIdDecidePostData = z.object({
    body: zPyMemoryManagerApprovalDecisionRequest,
    path: z.object({
        approval_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDecideMemoryManagerApprovalV1MemoryManagerApprovalsApprovalIdDecidePostResponse = zPyMemoryManagerApproval;
export const zUndoMemoryManagerApprovalV1MemoryManagerApprovalsApprovalIdUndoPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        approval_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUndoMemoryManagerApprovalV1MemoryManagerApprovalsApprovalIdUndoPostResponse = zPyMemoryManagerApprovalUndoResponse;
export const zCreateMemoryManagerRunV1MemoryManagerRunsPostData = z.object({
    body: zPyMemoryManagerRunCreateRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateMemoryManagerRunV1MemoryManagerRunsPostResponse = zPyMemoryManagerRunResponse;
export const zGetCurrentMemoryManagerRunV1MemoryManagerRunsCurrentGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetCurrentMemoryManagerRunV1MemoryManagerRunsCurrentGetResponse = z.union([
    zPyMemoryManagerRunResponse,
    z.null()
]);
export const zGetMemoryManagerRunV1MemoryManagerRunsRunIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        run_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetMemoryManagerRunV1MemoryManagerRunsRunIdGetResponse = zPyMemoryManagerRunResponse;
export const zAppendMemoryManagerMessageV1MemoryManagerRunsRunIdMessagesPostData = z.object({
    body: zPyMemoryManagerMessageCreateRequest,
    path: z.object({
        run_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zAppendMemoryManagerMessageV1MemoryManagerRunsRunIdMessagesPostResponse = zPyMemoryManagerRunResponse;
export const zCompleteMemoryManagerRunV1MemoryManagerRunsRunIdCompletePostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        run_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zCompleteMemoryManagerRunV1MemoryManagerRunsRunIdCompletePostResponse = zPyMemoryManagerRunResponse;
export const zCreateEpisodeProcessingMemoryManagerRunV1MemoryManagerRunsProcessEpisodesPostData = z.object({
    body: zPyMemoryManagerEpisodeProcessingRunCreateRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateEpisodeProcessingMemoryManagerRunV1MemoryManagerRunsProcessEpisodesPostResponse = zPyMemoryManagerRunResponse;
export const zCreateReflectionMemoryManagerRunV1MemoryManagerRunsReflectPostData = z.object({
    body: zPyMemoryManagerReflectionRunCreateRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateReflectionMemoryManagerRunV1MemoryManagerRunsReflectPostResponse = zPyMemoryManagerRunResponse;
export const zListModelAssetsV1ModelAssetsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListModelAssetsV1ModelAssetsGetResponse = zPyModelAssetList;
export const zRemoveModelAssetV1ModelAssetsAssetIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        asset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zRemoveModelAssetV1ModelAssetsAssetIdDeleteResponse = zPyModelAssetState;
export const zGetModelAssetV1ModelAssetsAssetIdGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        asset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetModelAssetV1ModelAssetsAssetIdGetResponse = zPyModelAssetState;
export const zGetModelAssetContentV1ModelAssetsAssetIdContentGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        asset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetModelAssetContentV1ModelAssetsAssetIdContentGetResponse = z.union([
    z.string(),
    z.unknown()
]);
export const zReleaseModelAssetLeaseV1ModelAssetsAssetIdLeasesLeaseIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        asset_id: z.string(),
        lease_id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)
    }),
    query: z.optional(z.never())
});
export const zReleaseModelAssetLeaseV1ModelAssetsAssetIdLeasesLeaseIdDeleteResponse = z.void();
export const zInstallModelAssetV1ModelAssetsAssetIdInstallPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        asset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zInstallModelAssetV1ModelAssetsAssetIdInstallPostResponse = zPyModelAssetState;
export const zLeaseModelAssetV1ModelAssetsAssetIdLeasePostData = z.object({
    body: zPyModelAssetLeaseRequest,
    path: z.object({
        asset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zLeaseModelAssetV1ModelAssetsAssetIdLeasePostResponse = zPyModelAssetLease;
export const zListModelConnectionPresetsV1ModelConnectionPresetsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListModelConnectionPresetsV1ModelConnectionPresetsGetResponse = z.array(zPyModelConnectionPreset);
export const zListOpenrouterModelsV1ModelConnectionPresetsOpenrouterModelsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListOpenrouterModelsV1ModelConnectionPresetsOpenrouterModelsGetResponse = zPyOpenRouterModels;
export const zDetectModelConnectionPresetV1ModelConnectionPresetsPresetIdDetectPostData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        preset_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zDetectModelConnectionPresetV1ModelConnectionPresetsPresetIdDetectPostResponse = zPyModelConnectionDetection;
export const zListModelConnectionsV1ModelConnectionsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListModelConnectionsV1ModelConnectionsGetResponse = z.array(zPyModelConnection);
export const zCreateModelConnectionV1ModelConnectionsPostData = z.object({
    body: zPyModelConnectionRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateModelConnectionV1ModelConnectionsPostResponse = zPyModelConnection;
export const zRemoveModelConnectionV1ModelConnectionsConnectionIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        connection_id: z.string()
    }),
    query: z.optional(z.object({
        confirm: z.optional(z.boolean()).default(false)
    }))
});
export const zRemoveModelConnectionV1ModelConnectionsConnectionIdDeleteResponse = zPyModelRemovalResult;
export const zUpdateModelConnectionV1ModelConnectionsConnectionIdPatchData = z.object({
    body: zPyModelConnectionUpdate,
    path: z.object({
        connection_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateModelConnectionV1ModelConnectionsConnectionIdPatchResponse = zPyModelConnection;
export const zListAvailableModelsV1ModelConnectionsConnectionIdAvailableModelsGetData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        connection_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zListAvailableModelsV1ModelConnectionsConnectionIdAvailableModelsGetResponse = zPyAvailableModels;
export const zAddOwnerModelV1ModelConnectionsConnectionIdModelsPostData = z.object({
    body: zPyOwnerModelRequest,
    path: z.object({
        connection_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zAddOwnerModelV1ModelConnectionsConnectionIdModelsPostResponse = zPyConfiguredModel;
export const zProbeModelV1ModelConnectionsConnectionIdProbePostData = z.object({
    body: zPyModelProbeRequest,
    path: z.object({
        connection_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zProbeModelV1ModelConnectionsConnectionIdProbePostResponse = zPyModelProbeReport;
export const zListModelProvidersV1ModelProvidersGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListModelProvidersV1ModelProvidersGetResponse = z.array(zPyModelProviderCatalogItem);
export const zRemoveModelV1ModelProvidersModelProviderIdDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        model_provider_id: z.string()
    }),
    query: z.optional(z.object({
        confirm: z.optional(z.boolean()).default(false)
    }))
});
export const zRemoveModelV1ModelProvidersModelProviderIdDeleteResponse = zPyModelRemovalResult;
export const zUpdateModelV1ModelProvidersModelProviderIdPatchData = z.object({
    body: zPyOwnerModelPatch,
    path: z.object({
        model_provider_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zUpdateModelV1ModelProvidersModelProviderIdPatchResponse = zPyConfiguredModel;
export const zGetModelRolesV1ModelRolesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetModelRolesV1ModelRolesGetResponse = zPyModelRoles;
export const zListParticleEffectsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListParticleEffectsResponse = zPyParticleEffectPage;
export const zSaveParticleEffectData = z.object({
    body: zBodySaveParticleEffect,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveParticleEffectResponse = zPyParticleEffect;
export const zGetParticleEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetParticleEffectResponse = zPyParticleEffect;
export const zPreviewParticleEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewParticleEffectResponse = zPyTypedContentPreview;
export const zListPosesData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListPosesResponse = zPyPosePage;
export const zSavePoseData = z.object({
    body: zBodySavePose,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSavePoseResponse = zPyPose;
export const zGetPoseData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetPoseResponse = zPyPose;
export const zPreviewPoseData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewPoseResponse = zPyTypedContentPreview;
export const zListReactionsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListReactionsResponse = zPyReactionPage;
export const zSaveReactionData = z.object({
    body: zBodySaveReaction,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveReactionResponse = zPyReaction;
export const zGetReactionData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetReactionResponse = zPyReaction;
export const zPreviewReactionData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewReactionResponse = zPyTypedContentPreview;
export const zGetRuntimeCapabilitiesV1RuntimeCapabilitiesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetRuntimeCapabilitiesV1RuntimeCapabilitiesGetResponse = zRuntimeCapabilities;
export const zGetRuntimeContextV1RuntimeContextGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetRuntimeContextV1RuntimeContextGetResponse = zPyRuntimeContext;
export const zEnsureRuntimeBootstrapV1RuntimeBootstrapEnsurePostData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zEnsureRuntimeBootstrapV1RuntimeBootstrapEnsurePostResponse = zPyRuntimeContext;
export const zCompleteRuntimeOnboardingV1RuntimeOnboardingCompletePostData = z.object({
    body: zPyOnboardingCompleteRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCompleteRuntimeOnboardingV1RuntimeOnboardingCompletePostResponse = zPyRuntimeContext;
export const zGetCrisisResourcesV1SafetyCrisisResourcesGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.object({
        locale: z.optional(z.union([
            z.string().max(64),
            z.null()
        ]))
    }))
});
export const zGetCrisisResourcesV1SafetyCrisisResourcesGetResponse = zPyCrisisResources;
export const zListSceneEffectsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListSceneEffectsResponse = zPySceneEffectPage;
export const zSaveSceneEffectData = z.object({
    body: zBodySaveSceneEffect,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveSceneEffectResponse = zPySceneEffect;
export const zGetSceneEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetSceneEffectResponse = zPySceneEffect;
export const zPreviewSceneEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewSceneEffectResponse = zPyTypedContentPreview;
export const zListSoundEffectsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListSoundEffectsResponse = zPySoundEffectPage;
export const zSaveSoundEffectData = z.object({
    body: zBodySaveSoundEffect,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveSoundEffectResponse = zPySoundEffect;
export const zGetSoundEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetSoundEffectResponse = zPySoundEffect;
export const zPreviewSoundEffectData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewSoundEffectResponse = zPyTypedContentPreview;
export const zGetUserProfileV1UsersMeProfileGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetUserProfileV1UsersMeProfileGetResponse = zPyUserProfile;
export const zUpdateUserProfileV1UsersMeProfilePatchData = z.object({
    body: zPyUserProfileUpdate,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zUpdateUserProfileV1UsersMeProfilePatchResponse = zPyUserProfile;
export const zDeleteUserSettingsV1UsersMeSettingsDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zDeleteUserSettingsV1UsersMeSettingsDeleteResponse = z.void();
export const zGetUserSettingsV1UsersMeSettingsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetUserSettingsV1UsersMeSettingsGetResponse = zPyUserSettings;
export const zPatchUserSettingsV1UsersMeSettingsPatchData = z.object({
    body: zPyUserSettingsUpdate,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zPatchUserSettingsV1UsersMeSettingsPatchResponse = zPyUserSettings;
export const zCreateUserSettingsV1UsersMeSettingsPostData = z.object({
    body: z.optional(z.union([
        zPyUserSettingsUpdate,
        z.null()
    ])),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zCreateUserSettingsV1UsersMeSettingsPostResponse = zPyUserSettings;
export const zListVoiceContentsData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zListVoiceContentsResponse = zPyVoiceContentPage;
export const zSaveVoiceContentData = z.object({
    body: zBodySaveVoiceContent,
    path: z.object({
        entry_name: z.string()
    }),
    query: z.optional(z.never())
});
export const zSaveVoiceContentResponse = zPyVoiceContent;
export const zGetVoiceContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zGetVoiceContentResponse = zPyVoiceContent;
export const zPreviewVoiceContentData = z.object({
    body: z.optional(z.never()),
    path: z.object({
        item_id: z.string()
    }),
    query: z.optional(z.never())
});
export const zPreviewVoiceContentResponse = zPyTypedContentPreview;
export const zClearWebSearchSettingsV1WebSearchSettingsDeleteData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zClearWebSearchSettingsV1WebSearchSettingsDeleteResponse = z.void();
export const zGetWebSearchSettingsV1WebSearchSettingsGetData = z.object({
    body: z.optional(z.never()),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zGetWebSearchSettingsV1WebSearchSettingsGetResponse = zPyWebSearchSettings;
export const zUpdateWebSearchSettingsV1WebSearchSettingsPutData = z.object({
    body: zPyWebSearchSettingsRequest,
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zUpdateWebSearchSettingsV1WebSearchSettingsPutResponse = zPyWebSearchSettings;
export const zTestWebSearchSettingsV1WebSearchSettingsTestPostData = z.object({
    body: z.optional(z.union([
        zPyWebSearchSettingsRequest,
        z.null()
    ])),
    path: z.optional(z.never()),
    query: z.optional(z.never())
});
export const zTestWebSearchSettingsV1WebSearchSettingsTestPostResponse = zPyWebSearchTestResult;


//# sourceURL=zod.gen.ts