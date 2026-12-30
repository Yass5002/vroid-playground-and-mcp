import { z } from 'zod';
import { JsonTimelineSchema } from './jsonTimeline';
import {
  HAND_PRESET_IDS,
  LIMB_ROLL_BONE_KEYS,
  POSE_KEYFRAME_MASKS,
  VRM_HUMAN_BONE_NAMES,
  type VrmHumanBoneName,
} from './retarget/types';
import { PBIK_EFFECTOR_IDS, PBIK_POLE_IDS } from './retarget/pbikSolver';
import {
  SCENE_OBJECT_ANCHOR_KINDS,
  SCENE_OBJECT_MATERIAL_MODES,
  SCENE_OBJECT_ROLES,
} from './sceneObjects/types';
import { POSE_SCULPT_PRESET_IDS } from './types';

export const COMMAND_CONTRACT_VERSION = '1.0.0' as const;

export const FiniteNumberSchema = z.number().finite();

export const Vec3Schema = z.object({
  x: z.number().finite().min(-1000).max(1000),
  y: z.number().finite().min(-1000).max(1000),
  z: z.number().finite().min(-1000).max(1000),
});

export const Vec3InputSchema = z.union([
  Vec3Schema,
  z
    .tuple([
      z.number().finite().min(-1000).max(1000),
      z.number().finite().min(-1000).max(1000),
      z.number().finite().min(-1000).max(1000),
    ])
    .transform(([x, y, z]) => ({ x, y, z })),
]);

export const PartialVec3Schema = z.object({
  x: z.number().finite().min(-1000).max(1000).optional(),
  y: z.number().finite().min(-1000).max(1000).optional(),
  z: z.number().finite().min(-1000).max(1000).optional(),
});

export const CameraPresetSchema = z.enum(['front', 'side', 'top', 'perspective', 'face']);

export const CameraProjectionSchema = z.enum(['perspective', 'orthographic']);

export const ScreenshotPassSchema = z.enum([
  'beauty',
  'wireframe',
  'normals',
  'skeleton',
  'clearance',
]);

export const CanvasModeSchema = z.enum(['inspect', 'studio']);

export const DisplayUnitSchema = z.enum(['m', 'cm', 'mm']);

export const SceneGetStateInputSchema = z.object({}).optional().default({});

export const SceneGetInspectSettingsInputSchema = z.object({}).optional().default({});

export const SceneSetInspectSettingsInputSchema = z
  .object({
    canvasMode: CanvasModeSchema.optional(),
    studioColor: z
      .string()
      .regex(/^#?[0-9a-fA-F]{6}$/, 'Provide a 6-digit hex color like #6d8094.')
      .optional(),
    studioGloss: z.number().finite().min(0).max(1).optional(),
    showGrid: z.boolean().optional(),
    gridSizeM: z.number().finite().min(2).max(24).optional(),
    unit: DisplayUnitSchema.optional(),
    showBoneMarkers: z.boolean().optional(),
    showHeightRuler: z.boolean().optional(),
    showMeasurements: z.boolean().optional(),
    showHud: z.boolean().optional(),
    wireframe: z.boolean().optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Provide at least one inspect setting field to update.',
  });

export const SceneGetPoseInputSchema = z
  .object({
    timeSec: z.number().finite().min(0).max(3600).optional(),
    timesSec: z.array(z.number().finite().min(0).max(3600)).min(1).max(32).optional(),
    includeAllBones: z.boolean().optional().default(false),
    includeRotations: z.boolean().optional().default(false),
  })
  .optional()
  .default({ includeAllBones: false, includeRotations: false });

export const SceneResetInputSchema = z
  .object({
    instant: z.boolean().optional().default(true),
  })
  .optional()
  .default({ instant: true });

export const ModelLoadInputSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('sample'),
    url: z.string().url().optional(),
  }),
  z.object({
    source: z.literal('url'),
    url: z
      .string()
      .url()
      .refine((v) => v.startsWith('http://') || v.startsWith('https://'), {
        message: 'URL must start with http:// or https://',
      }),
    fileName: z.string().min(1).max(255).optional(),
  }),
  z.object({
    source: z.literal('buffer'),
    fileName: z.string().min(1).max(255),
    base64: z.string().min(16),
  }),
]);

export const ModelUnloadInputSchema = z
  .object({
    resetView: z.boolean().optional().default(true),
  })
  .optional()
  .default({ resetView: true });

export const ModelListInputSchema = z.object({}).optional().default({});

export const ModelSelectInputSchema = z.object({
  modelId: z.string().min(1),
  instant: z.boolean().optional().default(true),
});

export const ModelRemoveInputSchema = z
  .object({
    modelId: z.string().min(1).optional(),
    all: z.boolean().optional().default(false),
  })
  .optional()
  .default({ all: false });

export const ModelRenameInputSchema = z.object({
  modelId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
});

export const ModelGetInfoInputSchema = z
  .object({
    modelId: z.string().min(1).optional(),
  })
  .optional()
  .default({});

export const ModelDiagnoseInputSchema = z.object({}).optional().default({});

export const ModelRepairInputSchema = z.object({
  action: z.enum(['preview', 'clearPreview', 'export', 'saveCopy']),
  offsetX: z.number().finite().min(-10).max(10).optional().default(0),
  offsetY: z.number().finite().min(-10).max(10).optional().default(0),
  offsetZ: z.number().finite().min(-10).max(10).optional().default(0),
  scale: z.number().finite().min(0.005).max(200).optional().default(1),
  name: z.string().trim().min(1).max(160).optional(),
});

export const LibraryClearInputSchema = z
  .object({
    target: z.enum(['models', 'animations', 'presets', 'all']).optional().default('all'),
  })
  .optional()
  .default({ target: 'all' });

export const CameraSetInputSchema = z
  .object({
    position: Vec3InputSchema.optional(),
    target: Vec3InputSchema.optional(),
    fov: z.number().finite().min(10).max(120).optional(),
    projection: CameraProjectionSchema.optional(),
    instant: z.boolean().optional().default(true),
  })
  .refine(
    (data) =>
      data.position !== undefined ||
      data.target !== undefined ||
      data.fov !== undefined ||
      data.projection !== undefined,
    {
      message: 'Provide at least one of position, target, fov, or projection.',
    },
  );

export const CameraOrbitInputSchema = z.object({
  deltaAzimuthDeg: z.number().finite().min(-360).max(360).optional().default(0),
  deltaPolarDeg: z.number().finite().min(-179).max(179).optional().default(0),
});

export const CameraZoomInputSchema = z
  .object({
    factor: z.number().finite().min(0.1).max(10).optional(),
    deltaDistance: z.number().finite().min(-50).max(50).optional(),
  })
  .refine((data) => data.factor !== undefined || data.deltaDistance !== undefined, {
    message: 'Provide either factor (e.g. 0.8 to zoom in, 1.25 to zoom out) or deltaDistance.',
  });

export const CameraPanInputSchema = z.object({
  deltaX: z.number().finite().min(-50).max(50).optional().default(0),
  deltaY: z.number().finite().min(-50).max(50).optional().default(0),
});

export const CameraPresetInputSchema = z.object({
  preset: CameraPresetSchema,
  projection: CameraProjectionSchema.optional(),
  instant: z.boolean().optional().default(true),
});

export const CameraFrameInputSchema = z
  .object({
    instant: z.boolean().optional().default(true),
    keepAngle: z.boolean().optional().default(true),
  })
  .optional()
  .default({ instant: true, keepAngle: true });

export const AvatarTransformInputSchema = z.object({
  position: PartialVec3Schema.optional(),
  rotationDeg: PartialVec3Schema.optional(),
  scale: z.number().finite().min(0.1).max(5).optional(),
  relative: z.boolean().optional().default(false),
  reset: z.boolean().optional().default(false),
});

export const AvatarResetInputSchema = z.object({}).optional().default({});

export const TimePauseInputSchema = z.object({}).optional().default({});

export const TimeResumeInputSchema = z.object({}).optional().default({});

export const TimeStepInputSchema = z.object({
  frames: z.number().int().min(1).max(600).default(1),
  dt: z.number().finite().min(0.001).max(0.1).optional(),
});

// Phase 3: Animation commands
export const AnimationLoadInputSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('json'),
    timeline: JsonTimelineSchema,
    autoPlay: z.boolean().optional().default(true),
  }),
  z.object({
    source: z.literal('url'),
    url: z
      .string()
      .url()
      .refine((v) => v.startsWith('http://') || v.startsWith('https://'), {
        message: 'URL must start with http:// or https://',
      }),
    fileName: z.string().min(1).max(255).optional(),
    autoPlay: z.boolean().optional().default(true),
  }),
  z.object({
    source: z.literal('buffer'),
    fileName: z.string().min(1).max(255),
    base64: z.string().min(4),
    autoPlay: z.boolean().optional().default(true),
  }),
]);

export const AnimationListInputSchema = z.object({}).optional().default({});

export const AnimationRenameInputSchema = z.object({
  clipId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
});

export const AnimationUnloadInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    all: z.boolean().optional().default(false),
  })
  .optional()
  .default({ all: false });

export const AnimationPlayInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    restart: z.boolean().optional().default(false),
  })
  .optional()
  .default({ restart: false });

export const AnimationPauseInputSchema = z.object({}).optional().default({});

export const AnimationStopInputSchema = z
  .object({
    clearLayers: z.boolean().optional().default(true),
  })
  .optional()
  .default({ clearLayers: true });

export const AnimationScrubInputSchema = z.object({
  timeSec: z.number().finite().min(0).max(3600),
  clipId: z.string().min(1).optional(),
});

export const AnimationStepInputSchema = z.object({
  frames: z.number().int().min(-600).max(600).refine((n) => n !== 0, {
    message: 'frames must be a non-zero integer.',
  }),
  dt: z.number().finite().min(0.001).max(0.1).optional(),
});

export const AnimationConfigureInputSchema = z
  .object({
    speed: z.number().finite().min(0.1).max(4).optional(),
    loop: z.boolean().optional(),
  })
  .refine((d) => d.speed !== undefined || d.loop !== undefined, {
    message: 'Provide speed and/or loop.',
  });

export const AnimationCrossfadeInputSchema = z.object({
  clipId: z.string().min(1),
  durationSec: z.number().finite().min(0.05).max(5).optional().default(0.35),
});

export const AnimationLayerInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    enabled: z.boolean(),
    weight: z.number().finite().min(0).max(1).optional().default(1),
    additive: z.boolean().optional().default(false),
  })
  .refine((d) => d.enabled === false || Boolean(d.clipId), {
    message: 'clipId is required when enabling a layer.',
  });

// Foreign animation retargeting & VRMA export
export const VrmHumanBoneNameSchema = z.enum(VRM_HUMAN_BONE_NAMES);

export const LimbRollOffsetsSchema = z.object(
  Object.fromEntries(
    LIMB_ROLL_BONE_KEYS.map((key) => [
      key,
      z.number().finite().min(-180).max(180).optional(),
    ]),
  ) as Record<(typeof LIMB_ROLL_BONE_KEYS)[number], z.ZodOptional<z.ZodNumber>>,
);

export const PoseTweakSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  bone: VrmHumanBoneNameSchema,
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(60).optional().default(0.25),
  fadeOutSec: z.number().finite().min(0).max(60).optional().default(0.25),
  rotationDeg: z.tuple([
    z.number().finite().min(-180).max(180),
    z.number().finite().min(-180).max(180),
    z.number().finite().min(-180).max(180),
  ]),
  space: z.enum(['local', 'parent']).optional().default('local'),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

export const PoseKeyframeMaskSchema = z.enum(POSE_KEYFRAME_MASKS);
export const PoseSculptPresetSchema = z.enum(POSE_SCULPT_PRESET_IDS);

export const BoneEulerTupleSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-180).max(180),
]);

const VRM_HUMAN_BONE_NAME_SET = new Set<string>(VRM_HUMAN_BONE_NAMES);

export const BoneEulerRecordSchema = z
  .record(z.string().min(1), BoneEulerTupleSchema)
  .refine((obj) => Object.keys(obj).every((k) => VRM_HUMAN_BONE_NAME_SET.has(k)), {
    message: 'All bone keys must be valid VRM humanoid bone names.',
  }) as z.ZodType<Partial<Record<VrmHumanBoneName, [number, number, number]>>>;

export const PoseKeyframeSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(30).optional().default(0.18),
  fadeOutSec: z.number().finite().min(0).max(30).optional().default(0.18),
  mask: PoseKeyframeMaskSchema.optional().default('custom'),
  strength: z.number().finite().min(0).max(1).optional().default(1),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  bones: BoneEulerRecordSchema,
  hipsPositionDelta: z
    .tuple([
      z.number().finite().min(-3).max(3),
      z.number().finite().min(-3).max(3),
      z.number().finite().min(-3).max(3),
    ])
    .optional(),
  label: z.string().trim().max(60).optional(),
});

export const ClipCleanupPatchSchema = z.object({
  trimStartSec: z.number().finite().min(0).max(3600).optional(),
  trimEndSec: z.union([z.number().finite().min(0.05).max(3600), z.null()]).optional(),
  loopBlendSec: z.number().finite().min(0).max(10).optional(),
  decimateEnabled: z.boolean().optional(),
  decimateRotationDeg: z.number().finite().min(0.01).max(5).optional(),
  decimatePositionMm: z.number().finite().min(0.05).max(25).optional(),
});

export const GroundingPatchSchema = z.object({
  mode: z.enum(['off', 'clamp', 'ground']).optional(),
  removeDrift: z.boolean().optional(),
  footOffsetMm: z.number().finite().min(-150).max(150).optional(),
  antiSkate: z.number().finite().min(0).max(1).optional(),
});

export const DenoisePatchSchema = z.object({
  enabled: z.boolean().optional(),
  spikeThresholdDeg: z.number().finite().min(4).max(90).optional(),
  smoothStrength: z.number().finite().min(0).max(1).optional(),
  hipsSmoothStrength: z.number().finite().min(0).max(1).optional(),
});

export const HandPresetSchema = z.enum(HAND_PRESET_IDS);
export const ActiveHandPresetSchema = z.enum([
  'relaxed',
  'open',
  'fist',
  'point',
  'peace',
  'pinch',
  'heart',
]);

export const HandPoseWindowSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  hand: z.enum(['left', 'right', 'both']).optional().default('both'),
  preset: ActiveHandPresetSchema,
  strength: z.number().finite().min(0).max(1).optional().default(1),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(60).optional().default(0.2),
  fadeOutSec: z.number().finite().min(0).max(60).optional().default(0.2),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

export const HandsPatchSchema = z.object({
  leftPreset: HandPresetSchema.optional(),
  rightPreset: HandPresetSchema.optional(),
  strength: z.number().finite().min(0).max(1).optional(),
  overrideExisting: z.boolean().optional(),
  windows: z.array(HandPoseWindowSchema).max(32).optional(),
});

export const ExpressionTrackWindowSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  expression: z.string().trim().min(1).max(64),
  peakWeight: z.number().finite().min(0).max(1).optional().default(0.75),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(60).optional().default(0.25),
  fadeOutSec: z.number().finite().min(0).max(60).optional().default(0.3),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

export const FacePatchSchema = z.object({
  autoBlink: z.boolean().optional(),
  blinkIntervalSec: z.number().finite().min(0.8).max(15).optional(),
  blinkDurationSec: z.number().finite().min(0.06).max(0.5).optional(),
  expressions: z.array(ExpressionTrackWindowSchema).max(32).optional(),
});

export const FootPinConstraintSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  foot: z.enum(['left', 'right', 'both']).optional().default('both'),
  mode: z.enum(['plant', 'airborne']).optional().default('plant'),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(30).optional().default(0.08),
  fadeOutSec: z.number().finite().min(0).max(30).optional().default(0.08),
  lockXZ: z.boolean().optional().default(true),
  floorYMm: z.number().finite().min(-200).max(500).optional().default(0),
  ankleLevel: z.boolean().optional().default(true),
  gravityMps2: z.number().finite().min(1).max(30).optional(),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

export const HandTargetSpaceSchema = z.enum([
  'chest',
  'upperChest',
  'head',
  'mouth',
  'hips',
  'world',
]);

export const HandPalmModeSchema = z.enum([
  'auto',
  'inward',
  'forward',
  'towardBody',
  'up',
  'down',
]);

export const HandTargetConstraintSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  hand: z.enum(['left', 'right', 'both']).optional().default('both'),
  space: HandTargetSpaceSchema.optional().default('chest'),
  offsetM: z
    .tuple([
      z.number().finite().min(-1.5).max(1.5),
      z.number().finite().min(-1.5).max(1.5),
      z.number().finite().min(-1.5).max(1.5),
    ])
    .optional()
    .default([0, 0.04, 0.24]),
  spreadM: z.number().finite().min(0).max(1.2).optional().default(0.08),
  elbowSwivelDeg: z.number().finite().min(-120).max(120).optional().default(0),
  palmMode: HandPalmModeSchema.optional().default('auto'),
  handPreset: ActiveHandPresetSchema.optional(),
  strength: z.number().finite().min(0).max(1).optional().default(1),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(30).optional().default(0.18),
  fadeOutSec: z.number().finite().min(0).max(30).optional().default(0.18),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

export const AutoCleanupCasesPatchSchema = z.object({
  case8Proportions: z.boolean().optional(),
  case1FloorContact: z.boolean().optional(),
  case2AntiSkate: z.boolean().optional(),
  case5JointLimits: z.boolean().optional(),
  case3SelfCollision: z.boolean().optional(),
  case6Denoise: z.boolean().optional(),
  case9LoopSeam: z.boolean().optional(),
  floorRecheck: z.boolean().optional(),
  case4SpringBones: z.boolean().optional(),
  case7Balance: z.boolean().optional(),
});

export const AutoCleanupPatchSchema = z.object({
  enabled: z.boolean().optional(),
  cases: AutoCleanupCasesPatchSchema.optional(),
  loopMode: z.enum(['auto', 'force', 'off']).optional(),
});

export const PoseSequencePatchSchema = z.object({
  interpolation: z.enum(['spline', 'smoothstep', 'linear']).optional(),
  overlapSec: z.number().finite().min(0).max(0.25).optional(),
  breathing: z.number().finite().min(0).max(1).optional(),
  loopWrap: z.boolean().optional(),
});

export const RetargetConfigPatchSchema = z.object({
  bypassRaw: z.boolean().optional(),
  autoCleanup: AutoCleanupPatchSchema.optional(),
  boneMapOverrides: z
    .record(z.string().min(1), z.union([VrmHumanBoneNameSchema, z.null()]))
    .optional(),
  hipsScaleMode: z.enum(['auto', 'manual']).optional(),
  hipsScale: z.number().finite().min(0.2).max(3).optional(),
  rootYawDeg: z.number().finite().min(-180).max(180).optional(),
  centerOriginXZ: z.boolean().optional(),
  inPlace: z.boolean().optional(),
  floorClamp: z.boolean().optional(),
  grounding: GroundingPatchSchema.optional(),
  denoise: DenoisePatchSchema.optional(),
  hands: HandsPatchSchema.optional(),
  face: FacePatchSchema.optional(),
  autoTPoseAlign: z.boolean().optional(),
  spineFoldMode: z.enum(['auto', 'always', 'never']).optional(),
  limbRollOffsetsDeg: LimbRollOffsetsSchema.optional(),
  poseTweaks: z.array(PoseTweakSchema).max(64).optional(),
  poseKeyframes: z.array(PoseKeyframeSchema).max(64).optional(),
  poseKeyframeMode: z.enum(['overlay', 'sequence']).optional(),
  poseSequence: PoseSequencePatchSchema.optional(),
  footPins: z.array(FootPinConstraintSchema).max(64).optional(),
  handTargets: z.array(HandTargetConstraintSchema).max(64).optional(),
  cleanup: ClipCleanupPatchSchema.optional(),
});

export const AnimationAnalyzeInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    evaluateRaw: z.boolean().optional().default(false),
  })
  .optional()
  .default({ evaluateRaw: false });

export const AnimationRetargetGetInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
  })
  .optional()
  .default({});

export const AnimationRetargetSetInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    config: RetargetConfigPatchSchema.optional(),
    reset: z.boolean().optional().default(false),
    autoPolish: z.boolean().optional().default(false),
  })
  .refine(
    (d) =>
      d.reset === true ||
      d.autoPolish === true ||
      (d.config !== undefined && Object.keys(d.config).length > 0),
    {
      message: 'Provide config overrides, set autoPolish=true, or set reset=true.',
    },
  );

export const AnimationExportVrmaInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    includeLayers: z.boolean().optional().default(true),
    includeLookExpressions: z.boolean().optional().default(false),
    optimize: z.boolean().optional(),
    loopBlendSec: z.number().finite().min(0).max(10).optional(),
    decimateRotationDeg: z.number().finite().min(0.01).max(5).optional(),
    decimatePositionMm: z.number().finite().min(0.05).max(25).optional(),
    decimateExpression: z.number().finite().min(0.0005).max(0.1).optional(),
  })
  .optional()
  .default({ includeLayers: true, includeLookExpressions: false });

// Phase 4: Live Look parameters & offline presets
export const LookParameterSectionSchema = z.enum([
  'wardrobe',
  'expressions',
  'springBones',
  'lookAt',
  'materials',
  'lighting',
]);

export const WardrobeCategorySchema = z.enum([
  'hair',
  'clothing',
  'accessories',
  'face',
  'body',
  'other',
]);

export const WardrobeListInputSchema = z
  .object({
    category: WardrobeCategorySchema.optional(),
  })
  .optional()
  .default({});

export const WardrobeSetInputSchema = z
  .object({
    itemId: z.string().min(1).optional(),
    itemIds: z.array(z.string().min(1)).min(1).max(256).optional(),
    visible: z.boolean().optional(),
    category: WardrobeCategorySchema.optional(),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          visible: z.boolean(),
        }),
      )
      .min(1)
      .max(256)
      .optional(),
  })
  .refine(
    (d) =>
      (Boolean(d.items) && d.items!.length > 0) ||
      (d.visible !== undefined &&
        (Boolean(d.itemId) || (Boolean(d.itemIds) && d.itemIds!.length > 0) || Boolean(d.category))),
    {
      message: 'Provide items[] or visible with itemId/itemIds/category.',
    },
  );

export const WardrobeSoloInputSchema = z.object({
  itemId: z.string().min(1).nullable().optional(),
  itemIds: z.array(z.string().min(1)).nullable().optional(),
});

export const WardrobeSplitInputSchema = z.object({
  itemId: z.string().min(1),
  split: z.boolean().optional().default(true),
});

export const WardrobeFocusInputSchema = z
  .object({
    itemId: z.string().min(1).optional(),
    itemIds: z.array(z.string().min(1)).min(1).max(256).optional(),
    instant: z.boolean().optional().default(false),
  })
  .refine((d) => Boolean(d.itemId) || (Boolean(d.itemIds) && d.itemIds!.length > 0), {
    message: 'Provide itemId or itemIds to focus.',
  });

export const WardrobeUndoInputSchema = z.object({}).optional().default({});

export const WardrobeResetInputSchema = z.object({}).optional().default({});

export const WardrobeStripVrmInputSchema = z
  .object({
    mode: z.enum(['export', 'saveCopy']).optional().default('export'),
    name: z.string().trim().min(1).max(160).optional(),
    pruneOrphanSpringBones: z.boolean().optional().default(true),
  })
  .optional()
  .default({ mode: 'export', pruneOrphanSpringBones: true });

export const WardrobeExtractGlbInputSchema = z
  .object({
    scope: z.enum(['item', 'selection', 'visible']).optional().default('visible'),
    itemId: z.string().min(1).optional(),
    itemIds: z.array(z.string().min(1)).min(1).max(256).optional(),
    name: z.string().trim().min(1).max(160).optional(),
  })
  .refine(
    (d) =>
      d.scope === 'visible' ||
      Boolean(d.itemId) ||
      (Boolean(d.itemIds) && d.itemIds!.length > 0),
    {
      message: 'itemId or itemIds is required when scope is "item" or "selection".',
    },
  );

export const LookParameterValueSchema = z.union([z.number().finite(), z.boolean()]);

export const ExternalPresetSchema = z.object({
  format: z.literal('vrm-playground-preset').optional(),
  version: z.string().max(32).optional(),
  name: z.string().trim().min(1).max(160),
  values: z.record(z.string().min(1), LookParameterValueSchema),
});

export const ParametersListInputSchema = z
  .object({
    section: LookParameterSectionSchema.optional(),
  })
  .optional()
  .default({});

export const ParametersSetInputSchema = z.object({
  values: z
    .record(z.string().min(1), LookParameterValueSchema)
    .refine((v) => Object.keys(v).length > 0, {
      message: 'Provide at least one parameter to set.',
    }),
});

export const ParametersResetInputSchema = z
  .object({
    section: LookParameterSectionSchema.optional(),
    ids: z.array(z.string().min(1)).optional(),
  })
  .optional()
  .default({});

export const PresetListInputSchema = z.object({}).optional().default({});

export const PresetSaveInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  presetId: z.string().min(1).optional(),
  onlyChanged: z.boolean().optional().default(true),
});

export const PresetApplyInputSchema = z
  .object({
    presetId: z.string().min(1).optional(),
    preset: ExternalPresetSchema.optional(),
  })
  .refine((d) => Boolean(d.presetId) || Boolean(d.preset), {
    message: 'Provide either presetId or an inline preset JSON object.',
  });

export const PresetRenameInputSchema = z.object({
  presetId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
});

export const PresetDeleteInputSchema = z.object({
  presetId: z.string().min(1),
});

export const PresetImportInputSchema = z.object({
  preset: ExternalPresetSchema,
});

// Phase 6: Timeline-synced Reference Media overlay (Video / Pose Image)
export const ReferenceMediaKindSchema = z.enum(['video', 'image']);
export const ReferenceMediaModeSchema = z.enum(['pip', 'split', 'ghost']);
export const ReferencePipCornerSchema = z.enum([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);

function isSafeReferenceMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/bridge/reference-media/')) return true;
  if (trimmed.startsWith('blob:')) return true;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      new URL(trimmed);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export const ReferenceLoadInputSchema = z.object({
  url: z
    .string()
    .min(1)
    .max(4096)
    .refine(isSafeReferenceMediaUrl, {
      message: 'Reference media URL must be http(s), blob:, or /api/bridge/reference-media/.',
    }),
  kind: ReferenceMediaKindSchema,
  name: z.string().trim().min(1).max(255),
  isObjectUrl: z.boolean().optional().default(false),
  mode: ReferenceMediaModeSchema.optional().default('split'),
  visible: z.boolean().optional().default(true),
  opacity: z.number().finite().min(0.1).max(1).optional().default(0.45),
  pipCorner: ReferencePipCornerSchema.optional().default('top-left'),
  pipScale: z.number().finite().min(0.16).max(0.85).optional().default(0.32),
  pipHeightRatio: z.number().finite().min(0.16).max(0.85).nullable().optional().default(null),
  pipX: z.number().finite().min(0).max(1).nullable().optional().default(null),
  pipY: z.number().finite().min(0).max(1).nullable().optional().default(null),
  pipOpacity: z.number().finite().min(0.2).max(1).optional().default(1),
  zoom: z.number().finite().min(1).max(4).optional().default(1),
  panX: z.number().finite().min(-1).max(1).optional().default(0),
  panY: z.number().finite().min(-1).max(1).optional().default(0),
  mirror: z.boolean().optional().default(false),
  syncEnabled: z.boolean().optional().default(true),
  offsetSec: z.number().finite().min(-3600).max(3600).optional().default(0),
  muted: z.boolean().optional().default(true),
});

export const ReferenceConfigureInputSchema = z
  .object({
    visible: z.boolean().optional(),
    mode: ReferenceMediaModeSchema.optional(),
    opacity: z.number().finite().min(0.1).max(1).optional(),
    pipCorner: ReferencePipCornerSchema.optional(),
    pipScale: z.number().finite().min(0.16).max(0.85).optional(),
    pipHeightRatio: z.number().finite().min(0.16).max(0.85).nullable().optional(),
    pipX: z.number().finite().min(0).max(1).nullable().optional(),
    pipY: z.number().finite().min(0).max(1).nullable().optional(),
    pipOpacity: z.number().finite().min(0.2).max(1).optional(),
    zoom: z.number().finite().min(1).max(4).optional(),
    panX: z.number().finite().min(-1).max(1).optional(),
    panY: z.number().finite().min(-1).max(1).optional(),
    mirror: z.boolean().optional(),
    syncEnabled: z.boolean().optional(),
    offsetSec: z.number().finite().min(-3600).max(3600).optional(),
    muted: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: 'Provide at least one reference overlay setting to update.',
  });

export const ReferenceClearInputSchema = z.object({}).optional().default({});
export const ReferenceGetStateInputSchema = z.object({}).optional().default({});

// Phase 7: Full-Body PBIK Sculpt Studio -> Direct Drag -> Stamp Keyframe
export const PbikEffectorIdSchema = z.enum(PBIK_EFFECTOR_IDS);
export const PbikPoleIdSchema = z.enum(PBIK_POLE_IDS);
export const PbikHandleIdSchema = z.union([PbikEffectorIdSchema, PbikPoleIdSchema]);

export const PbikPinPatchSchema = z
  .object({
    hips: z.boolean().optional(),
    chest: z.boolean().optional(),
    head: z.boolean().optional(),
    leftHand: z.boolean().optional(),
    rightHand: z.boolean().optional(),
    leftFoot: z.boolean().optional(),
    rightFoot: z.boolean().optional(),
  })
  .strict();

export const PoseSculptAidsPatchSchema = z
  .object({
    floorLock: z.boolean().optional(),
    showCom: z.boolean().optional(),
    autoBalance: z.boolean().optional(),
    symmetry: z.boolean().optional(),
    showTrail: z.boolean().optional(),
    showGhost: z.boolean().optional(),
    chainStiffness: z.number().finite().min(0).max(1).optional(),
  })
  .strict();

export const PbikEffectorTargetSchema = z.object({
  position: z
    .tuple([
      z.number().finite().min(-10).max(10),
      z.number().finite().min(-5).max(10),
      z.number().finite().min(-10).max(10),
    ])
    .optional(),
  offset: z
    .tuple([
      z.number().finite().min(-5).max(5),
      z.number().finite().min(-5).max(5),
      z.number().finite().min(-5).max(5),
    ])
    .optional(),
  offsetFrom: z.enum(['current', 'rest']).optional(),
  rotation: z
    .tuple([
      z.number().finite().min(-1.05).max(1.05),
      z.number().finite().min(-1.05).max(1.05),
      z.number().finite().min(-1.05).max(1.05),
      z.number().finite().min(-1.05).max(1.05),
    ])
    .optional(),
  rotationEulerDeg: z
    .tuple([
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-180).max(180),
    ])
    .optional(),
  anchor: z.string().trim().min(3).max(160).optional(),
  matchRotation: z.boolean().optional(),
  weight: z.number().finite().min(0).max(1).optional(),
});

export const PbikEffectorsMapSchema = z
  .object({
    hips: PbikEffectorTargetSchema,
    chest: PbikEffectorTargetSchema,
    head: PbikEffectorTargetSchema,
    leftHand: PbikEffectorTargetSchema,
    rightHand: PbikEffectorTargetSchema,
    leftFoot: PbikEffectorTargetSchema,
    rightFoot: PbikEffectorTargetSchema,
  })
  .partial();

export const PbikPoleVec3Schema = z.tuple([
  z.number().finite().min(-10).max(10),
  z.number().finite().min(-5).max(10),
  z.number().finite().min(-10).max(10),
]);

export const PbikPoleTargetsMapSchema = z
  .object({
    leftKneePole: PbikPoleVec3Schema,
    rightKneePole: PbikPoleVec3Schema,
    leftElbowPole: PbikPoleVec3Schema,
    rightElbowPole: PbikPoleVec3Schema,
  })
  .partial();

export const HandPresetInputSchema = z.union([
  ActiveHandPresetSchema,
  z.object({
    hand: z.enum(['left', 'right', 'both']).optional().default('both'),
    preset: ActiveHandPresetSchema,
    strength: z.number().finite().min(0).max(1).optional().default(1),
  }),
]);

export type HandPresetInput = z.infer<typeof HandPresetInputSchema>;

export function normalizeHandPresetInput(
  input: HandPresetInput | undefined,
):
  | {
      hand: 'left' | 'right' | 'both';
      preset: z.infer<typeof ActiveHandPresetSchema>;
      strength: number;
    }
  | undefined {
  if (!input) return undefined;
  if (typeof input === 'string') {
    return { hand: 'both', preset: input, strength: 1 };
  }
  return {
    hand: input.hand ?? 'both',
    preset: input.preset,
    strength: input.strength ?? 1,
  };
}

export const PoseSculptStartInputSchema = z
  .object({
    timeSec: z.number().finite().min(0).max(3600).optional(),
    clipId: z.string().min(1).optional(),
    mask: PoseKeyframeMaskSchema.optional(),
    createIfMissing: z.boolean().optional().default(true),
  })
  .optional()
  .default({ createIfMissing: true });

export const PoseSculptGetInputSchema = z.object({}).optional().default({});

export const PoseSculptSetInputSchema = z
  .object({
    bones: BoneEulerRecordSchema.optional(),
    relative: z.boolean().optional().default(false),
    handPreset: HandPresetInputSchema.optional(),
    sculptPreset: PoseSculptPresetSchema.optional(),
    mirror: z.enum(['leftToRight', 'rightToLeft']).optional(),
    mask: PoseKeyframeMaskSchema.optional(),
  })
  .refine(
    (d) =>
      (d.bones !== undefined && Object.keys(d.bones).length > 0) ||
      d.handPreset !== undefined ||
      d.sculptPreset !== undefined ||
      d.mirror !== undefined ||
      d.mask !== undefined,
    {
      message: 'Provide bones, handPreset, sculptPreset, mirror, or mask.',
    },
  );

export const PoseSculptIkSolveInputSchema = z.object({
  space: z.enum(['world', 'rig']).optional().default('world'),
  effectors: PbikEffectorsMapSchema.optional(),
  activeEffector: PbikEffectorIdSchema.nullable().optional(),
  poleTargets: PbikPoleTargetsMapSchema.optional(),
  pins: PbikPinPatchSchema.optional(),
  aids: PoseSculptAidsPatchSchema.optional(),
  pushUndo: z.boolean().optional().default(true),
});

export const PoseSculptConfigInputSchema = z.object({
  mode: z.enum(['ik', 'fk']).optional(),
  gizmoMode: z.enum(['translate', 'rotate']).optional(),
  gizmoSpace: z.enum(['world', 'local']).optional(),
  selectedHandle: PbikHandleIdSchema.nullable().optional(),
  selectedBone: VrmHumanBoneNameSchema.nullable().optional(),
  mask: PoseKeyframeMaskSchema.optional(),
  pins: PbikPinPatchSchema.optional(),
  aids: PoseSculptAidsPatchSchema.optional(),
  timeSec: z.number().finite().min(0).max(3600).optional(),
});

export const PoseSculptUndoInputSchema = z.object({}).optional().default({});
export const PoseSculptRedoInputSchema = z.object({}).optional().default({});

export const PoseSculptCreateClipInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional().default('Studio Clip'),
    durationSec: z.number().finite().min(0.4).max(60).optional().default(2.0),
    fps: z.number().finite().min(12).max(60).optional().default(30),
  })
  .optional()
  .default({ name: 'Studio Clip', durationSec: 2.0, fps: 30 });

export const PoseSculptDeleteKeyframeInputSchema = z.object({
  clipId: z.string().min(1).optional(),
  keyframeId: z.string().trim().min(1).max(80),
});

export const PoseSculptMirrorInputSchema = z.object({
  direction: z.enum(['leftToRight', 'rightToLeft']).optional().default('leftToRight'),
  bones: z.array(VrmHumanBoneNameSchema).max(64).optional(),
});

export const PoseSculptResetInputSchema = z
  .object({
    bones: z.array(VrmHumanBoneNameSchema).max(64).optional(),
  })
  .optional()
  .default({});

export const PoseSculptStampInputSchema = z
  .object({
    clipId: z.string().min(1).optional(),
    id: z.string().trim().min(1).max(80).optional(),
    timeSec: z.number().finite().min(0).max(3600).optional(),
    startSec: z.number().finite().min(0).max(3600).optional(),
    endSec: z.number().finite().min(0).max(3600).optional(),
    fadeInSec: z.number().finite().min(0).max(30).optional(),
    fadeOutSec: z.number().finite().min(0).max(30).optional(),
    mask: PoseKeyframeMaskSchema.optional(),
    bones: z.array(VrmHumanBoneNameSchema).max(64).optional(),
    hipsPositionDelta: z
      .tuple([
        z.number().finite().min(-3).max(3),
        z.number().finite().min(-3).max(3),
        z.number().finite().min(-3).max(3),
      ])
      .optional(),
    strength: z.number().finite().min(0).max(1).optional(),
    ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional(),
    label: z.string().trim().max(60).optional(),
    exitAfterStamp: z.boolean().optional().default(true),
  })
  .optional()
  .default({ exitAfterStamp: true });

export const PoseSculptSequenceKeyframeSchema = z.object({
  timeSec: z.number().finite().min(0).max(60),
  holdSec: z.number().finite().min(0).max(10).optional(),
  label: z.string().trim().max(60).optional(),
  fromPrevious: z.boolean().optional(),
  sculptPreset: PoseSculptPresetSchema.optional(),
  effectors: PbikEffectorsMapSchema.optional(),
  activeEffector: PbikEffectorIdSchema.nullable().optional(),
  poleTargets: PbikPoleTargetsMapSchema.optional(),
  pins: PbikPinPatchSchema.optional(),
  aids: PoseSculptAidsPatchSchema.optional(),
  handPreset: HandPresetInputSchema.optional(),
  bones: BoneEulerRecordSchema.optional(),
  relativeBones: z.boolean().optional(),
  mirror: z.enum(['leftToRight', 'rightToLeft']).optional(),
  expressions: z.record(z.string().min(1).max(40), z.number().finite().min(0).max(1)).optional(),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional(),
  mask: PoseKeyframeMaskSchema.optional(),
});

export const PoseSculptSequenceInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional().default('Studio Sequence'),
  durationSec: z.number().finite().min(0.4).max(60).optional(),
  fps: z.number().finite().min(12).max(60).optional().default(30),
  space: z.enum(['world', 'rig']).optional().default('world'),
  interpolation: z.enum(['spline', 'smoothstep', 'linear']).optional().default('spline'),
  overlapSec: z.number().finite().min(0).max(0.25).optional().default(0.06),
  breathing: z.number().finite().min(0).max(1).optional().default(0.35),
  autoFootPins: z.boolean().optional().default(true),
  loop: z.boolean().optional().default(true),
  loopBlendSec: z.number().finite().min(0).max(10).optional(),
  autoBlink: z.boolean().optional().default(true),
  floorLock: z.boolean().optional().default(true),
  autoBalance: z.boolean().optional().default(false),
  chainStiffness: z.number().finite().min(0).max(1).optional(),
  play: z.boolean().optional().default(true),
  exitAfter: z.boolean().optional().default(false),
  analyze: z.boolean().optional().default(true),
  keyframes: z.array(PoseSculptSequenceKeyframeSchema).min(1).max(48),
});

export const PoseSculptExitInputSchema = z
  .object({
    restoreFrame: z.boolean().optional().default(true),
  })
  .optional()
  .default({ restoreFrame: true });

export const ScreenshotInputSchema = z
  .object({
    maxWidth: z.number().int().min(128).max(2048).optional().default(1024),
    format: z.enum(['jpeg', 'png', 'webp']).optional().default('jpeg'),
    quality: z.number().finite().min(0.1).max(1).optional().default(0.85),
    includeReference: z.boolean().optional().default(true),
    pass: ScreenshotPassSchema.optional().default('beauty'),
    includeHud: z.boolean().optional().default(true),
    includeMarkers: z.boolean().optional(),
    includeMeasurements: z.boolean().optional(),
    includeHeightRuler: z.boolean().optional(),
  })
  .optional()
  .default({
    maxWidth: 1024,
    format: 'jpeg',
    quality: 0.85,
    includeReference: true,
    pass: 'beauty',
    includeHud: true,
  });

// Phase 8: Scene Objects & Interactive Props
export const SceneObjectRoleSchema = z.enum(SCENE_OBJECT_ROLES);
export const SceneObjectMaterialModeSchema = z.enum(SCENE_OBJECT_MATERIAL_MODES);
export const SceneObjectAnchorKindSchema = z.enum(SCENE_OBJECT_ANCHOR_KINDS);

export const SceneObjectVec3TupleSchema = z.tuple([
  z.number().finite().min(-1000).max(1000),
  z.number().finite().min(-1000).max(1000),
  z.number().finite().min(-1000).max(1000),
]);

export const SceneObjectParentBindingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('world') }),
  z.object({ type: z.literal('bone'), bone: VrmHumanBoneNameSchema }),
  z.object({
    type: z.literal('object'),
    objectId: z.string().trim().min(1).max(120),
    surfaceId: z.string().trim().min(1).max(80).optional(),
  }),
]);

export const SceneObjectAnchorInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  kind: SceneObjectAnchorKindSchema.optional().default('target'),
  position: SceneObjectVec3TupleSchema,
  rotationDeg: SceneObjectVec3TupleSchema.optional().default([0, 0, 0]),
  suggestedHandPreset: ActiveHandPresetSchema.optional(),
});

export const SceneObjectTransformKeyframeSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  timeSec: z.number().finite().min(0).max(3600),
  position: SceneObjectVec3TupleSchema,
  rotationDeg: SceneObjectVec3TupleSchema.optional().default([0, 0, 0]),
  scale: SceneObjectVec3TupleSchema.optional().default([1, 1, 1]),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().default('smoothstep'),
  label: z.string().trim().max(60).optional(),
});

export const SceneObjectOwnershipKeyframeSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  timeSec: z.number().finite().min(0).max(3600),
  parent: SceneObjectParentBindingSchema,
  localPosition: SceneObjectVec3TupleSchema.optional().default([0, 0, 0]),
  localRotationDeg: SceneObjectVec3TupleSchema.optional().default([0, 0, 0]),
  localScale: SceneObjectVec3TupleSchema.optional().default([1, 1, 1]),
  inertiaLagSec: z.number().finite().min(0).max(0.4).optional(),
  label: z.string().trim().max(60).optional(),
});

export const SceneObjectReverseIkBindingSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  startSec: z.number().finite().min(0).max(3600),
  endSec: z.number().finite().min(0).max(3600),
  fadeInSec: z.number().finite().min(0).max(30).optional().default(0.15),
  fadeOutSec: z.number().finite().min(0).max(30).optional().default(0.15),
  effector: PbikEffectorIdSchema,
  anchorId: z.string().trim().min(1).max(64),
  weight: z.number().finite().min(0).max(1).optional().default(1),
  matchRotation: z.boolean().optional().default(true),
  offset: SceneObjectVec3TupleSchema.optional(),
  enabled: z.boolean().optional().default(true),
  label: z.string().trim().max(60).optional(),
});

const SceneObjectCommonAddFields = {
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(160).optional(),
  role: SceneObjectRoleSchema.optional(),
  position: SceneObjectVec3TupleSchema.optional(),
  rotationDeg: SceneObjectVec3TupleSchema.optional(),
  scale: z.union([z.number().finite().min(0.0005).max(1000), SceneObjectVec3TupleSchema]).optional(),
  parent: SceneObjectParentBindingSchema.optional(),
  locked: z.boolean().optional(),
  visible: z.boolean().optional(),
  materialMode: SceneObjectMaterialModeSchema.optional(),
  hideStudioFloor: z.boolean().optional(),
  colorTint: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  select: z.boolean().optional().default(true),
};

export const SceneObjectAddInputSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('buffer'),
    fileName: z.string().min(1).max(255),
    base64: z.string().min(8),
    mtlText: z.string().optional(),
    mimeType: z.string().max(120).optional(),
    ...SceneObjectCommonAddFields,
  }),
  z.object({
    source: z.literal('url'),
    url: z
      .string()
      .url()
      .refine((v) => v.startsWith('http://') || v.startsWith('https://'), {
        message: 'URL must start with http:// or https://',
      }),
    fileName: z.string().min(1).max(255).optional(),
    ...SceneObjectCommonAddFields,
  }),
  z.object({
    source: z.literal('media'),
    mediaKind: z.enum(['image', 'video']),
    url: z.string().min(1).max(4096),
    ...SceneObjectCommonAddFields,
  }),
]);

export const SceneObjectListInputSchema = z.object({}).optional().default({});

export const SceneObjectGetInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
});

export const SceneObjectSelectInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120).nullable(),
  transformMode: z.enum(['translate', 'rotate', 'scale']).optional(),
});

export const SceneObjectUpdateInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(160).optional(),
  role: SceneObjectRoleSchema.optional(),
  visible: z.boolean().optional(),
  locked: z.boolean().optional(),
  materialMode: SceneObjectMaterialModeSchema.optional(),
  castShadow: z.boolean().optional(),
  receiveShadow: z.boolean().optional(),
  hideStudioFloor: z.boolean().optional(),
  position: SceneObjectVec3TupleSchema.optional(),
  rotationDeg: SceneObjectVec3TupleSchema.optional(),
  scale: z.union([z.number().finite().min(0.0005).max(1000), SceneObjectVec3TupleSchema]).optional(),
  activeEmbeddedClip: z.string().nullable().optional(),
  embeddedClipSpeed: z.number().finite().min(0.1).max(4).optional(),
  embeddedClipLoop: z.boolean().optional(),
});

export const SceneObjectGroundInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  targetY: z.number().finite().min(-50).max(50).optional().default(0),
});

export const SceneObjectPlaceOnInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  targetObjectId: z.string().trim().min(1).max(120),
  surfaceId: z.string().trim().min(1).max(80).optional(),
  offset: SceneObjectVec3TupleSchema.optional(),
  parentToTarget: z.boolean().optional().default(false),
});

export const SceneObjectAttachInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  parent: SceneObjectParentBindingSchema,
  preserveWorldPose: z.boolean().optional().default(true),
  snapGripToBone: z.boolean().optional().default(false),
  localPosition: SceneObjectVec3TupleSchema.optional(),
  localRotationDeg: SceneObjectVec3TupleSchema.optional(),
  localScale: SceneObjectVec3TupleSchema.optional(),
  recordAtTimeSec: z.number().finite().min(0).max(3600).optional(),
  inertiaLagSec: z.number().finite().min(0).max(0.4).optional(),
  label: z.string().trim().max(60).optional(),
});

export const SceneObjectSetAnchorInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  anchor: SceneObjectAnchorInputSchema,
});

export const SceneObjectAnimateInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  transformKeyframes: z.array(SceneObjectTransformKeyframeSchema).max(64).optional(),
  ownershipKeyframes: z.array(SceneObjectOwnershipKeyframeSchema).max(64).optional(),
  reverseIkBindings: z.array(SceneObjectReverseIkBindingSchema).max(32).optional(),
  stampTransformAtTimeSec: z.number().finite().min(0).max(3600).optional(),
  clearTrack: z.boolean().optional().default(false),
});

export const SceneObjectReplaceMeshInputSchema = z.object({
  objectId: z.string().trim().min(1).max(120),
  fileName: z.string().min(1).max(255),
  base64: z.string().min(8),
  mtlText: z.string().optional(),
  mimeType: z.string().max(120).optional(),
});

export const SceneObjectRemoveInputSchema = z
  .object({
    objectId: z.string().trim().min(1).max(120).optional(),
    all: z.boolean().optional().default(false),
  })
  .optional()
  .default({ all: false });

export const SceneObjectExportProjectInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional().default('VRM Playground Scene'),
  })
  .optional()
  .default({ name: 'VRM Playground Scene' });

export const SceneObjectImportProjectInputSchema = z.object({
  project: z.record(z.string(), z.unknown()),
  clearExisting: z.boolean().optional().default(true),
});

export const COMMAND_SCHEMAS = {
  'scene.getState': SceneGetStateInputSchema,
  'scene.getPose': SceneGetPoseInputSchema,
  'scene.reset': SceneResetInputSchema,
  'scene.getInspectSettings': SceneGetInspectSettingsInputSchema,
  'scene.setInspectSettings': SceneSetInspectSettingsInputSchema,
  'model.load': ModelLoadInputSchema,
  'model.unload': ModelUnloadInputSchema,
  'model.list': ModelListInputSchema,
  'model.select': ModelSelectInputSchema,
  'model.remove': ModelRemoveInputSchema,
  'model.rename': ModelRenameInputSchema,
  'model.getInfo': ModelGetInfoInputSchema,
  'model.diagnose': ModelDiagnoseInputSchema,
  'model.repair': ModelRepairInputSchema,
  'library.clear': LibraryClearInputSchema,
  'camera.set': CameraSetInputSchema,
  'camera.orbit': CameraOrbitInputSchema,
  'camera.zoom': CameraZoomInputSchema,
  'camera.pan': CameraPanInputSchema,
  'camera.preset': CameraPresetInputSchema,
  'camera.frame': CameraFrameInputSchema,
  'avatar.transform': AvatarTransformInputSchema,
  'avatar.reset': AvatarResetInputSchema,
  'time.pause': TimePauseInputSchema,
  'time.resume': TimeResumeInputSchema,
  'time.step': TimeStepInputSchema,
  'animation.load': AnimationLoadInputSchema,
  'animation.list': AnimationListInputSchema,
  'animation.rename': AnimationRenameInputSchema,
  'animation.unload': AnimationUnloadInputSchema,
  'animation.play': AnimationPlayInputSchema,
  'animation.pause': AnimationPauseInputSchema,
  'animation.stop': AnimationStopInputSchema,
  'animation.scrub': AnimationScrubInputSchema,
  'animation.step': AnimationStepInputSchema,
  'animation.configure': AnimationConfigureInputSchema,
  'animation.crossfade': AnimationCrossfadeInputSchema,
  'animation.layer': AnimationLayerInputSchema,
  'animation.analyze': AnimationAnalyzeInputSchema,
  'animation.retargetGet': AnimationRetargetGetInputSchema,
  'animation.retargetSet': AnimationRetargetSetInputSchema,
  'animation.exportVrma': AnimationExportVrmaInputSchema,
  'parameters.list': ParametersListInputSchema,
  'parameters.set': ParametersSetInputSchema,
  'parameters.reset': ParametersResetInputSchema,
  'wardrobe.list': WardrobeListInputSchema,
  'wardrobe.set': WardrobeSetInputSchema,
  'wardrobe.solo': WardrobeSoloInputSchema,
  'wardrobe.split': WardrobeSplitInputSchema,
  'wardrobe.focus': WardrobeFocusInputSchema,
  'wardrobe.undo': WardrobeUndoInputSchema,
  'wardrobe.reset': WardrobeResetInputSchema,
  'wardrobe.stripVrm': WardrobeStripVrmInputSchema,
  'wardrobe.extractGlb': WardrobeExtractGlbInputSchema,
  'preset.list': PresetListInputSchema,
  'preset.save': PresetSaveInputSchema,
  'preset.apply': PresetApplyInputSchema,
  'preset.rename': PresetRenameInputSchema,
  'preset.delete': PresetDeleteInputSchema,
  'preset.import': PresetImportInputSchema,
  'reference.load': ReferenceLoadInputSchema,
  'reference.configure': ReferenceConfigureInputSchema,
  'reference.clear': ReferenceClearInputSchema,
  'reference.getState': ReferenceGetStateInputSchema,
  'pose.sculptStart': PoseSculptStartInputSchema,
  'pose.sculptGet': PoseSculptGetInputSchema,
  'pose.sculptSet': PoseSculptSetInputSchema,
  'pose.sculptIkSolve': PoseSculptIkSolveInputSchema,
  'pose.sculptConfig': PoseSculptConfigInputSchema,
  'pose.sculptUndo': PoseSculptUndoInputSchema,
  'pose.sculptRedo': PoseSculptRedoInputSchema,
  'pose.sculptCreateClip': PoseSculptCreateClipInputSchema,
  'pose.sculptDeleteKeyframe': PoseSculptDeleteKeyframeInputSchema,
  'pose.sculptMirror': PoseSculptMirrorInputSchema,
  'pose.sculptReset': PoseSculptResetInputSchema,
  'pose.sculptStamp': PoseSculptStampInputSchema,
  'pose.sculptSequence': PoseSculptSequenceInputSchema,
  'pose.sculptExit': PoseSculptExitInputSchema,
  'sceneObject.add': SceneObjectAddInputSchema,
  'sceneObject.list': SceneObjectListInputSchema,
  'sceneObject.get': SceneObjectGetInputSchema,
  'sceneObject.select': SceneObjectSelectInputSchema,
  'sceneObject.update': SceneObjectUpdateInputSchema,
  'sceneObject.ground': SceneObjectGroundInputSchema,
  'sceneObject.placeOn': SceneObjectPlaceOnInputSchema,
  'sceneObject.attach': SceneObjectAttachInputSchema,
  'sceneObject.setAnchor': SceneObjectSetAnchorInputSchema,
  'sceneObject.animate': SceneObjectAnimateInputSchema,
  'sceneObject.replaceMesh': SceneObjectReplaceMeshInputSchema,
  'sceneObject.remove': SceneObjectRemoveInputSchema,
  'sceneObject.exportProject': SceneObjectExportProjectInputSchema,
  'sceneObject.importProject': SceneObjectImportProjectInputSchema,
  'viewport.screenshot': ScreenshotInputSchema,
} as const;

export type CommandName = keyof typeof COMMAND_SCHEMAS;

export type CommandInputMap = {
  [K in CommandName]: z.infer<(typeof COMMAND_SCHEMAS)[K]>;
};

export type CommandErrorCode =
  | 'VALIDATION_ERROR'
  | 'ENGINE_UNAVAILABLE'
  | 'NO_MODEL_LOADED'
  | 'NO_ANIMATION_LOADED'
  | 'UNKNOWN_PARAMETER'
  | 'OUT_OF_RANGE'
  | 'PRESET_NOT_FOUND'
  | 'ASCII_FBX_UNSUPPORTED'
  | 'NO_ANIMATION_CURVES'
  | 'MISSING_CORE_BONES'
  | 'INVALID_FBX'
  | 'RETARGET_UNSUPPORTED'
  | 'LOAD_FAILED'
  | 'FILE_ERROR'
  | 'NO_CONNECTED_CLIENT'
  | 'CLIENT_TIMEOUT'
  | 'BRIDGE_UNAVAILABLE'
  | 'UNAUTHORIZED'
  | 'UNKNOWN_COMMAND'
  | 'INTERNAL_ERROR';

export interface CommandError {
  code: CommandErrorCode;
  message: string;
  cause?: string;
  hint?: string;
}

export type CommandResult<T = unknown> =
  | {
      ok: true;
      contractVersion: typeof COMMAND_CONTRACT_VERSION;
      command: CommandName;
      data: T;
    }
  | {
      ok: false;
      contractVersion: typeof COMMAND_CONTRACT_VERSION;
      command: string;
      error: CommandError;
    };

export function okResult<T>(command: CommandName, data: T): CommandResult<T> {
  return {
    ok: true,
    contractVersion: COMMAND_CONTRACT_VERSION,
    command,
    data,
  };
}

export function errorResult(
  command: string,
  code: CommandErrorCode,
  message: string,
  options?: { cause?: string; hint?: string },
): CommandResult<never> {
  return {
    ok: false,
    contractVersion: COMMAND_CONTRACT_VERSION,
    command,
    error: {
      code,
      message,
      ...(options?.cause ? { cause: options.cause } : {}),
      ...(options?.hint ? { hint: options.hint } : {}),
    },
  };
}

export function isCommandName(value: string): value is CommandName {
  return Object.prototype.hasOwnProperty.call(COMMAND_SCHEMAS, value);
}

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

export function parseCommandInput<K extends CommandName>(
  command: K,
  rawInput: unknown,
): { ok: true; data: CommandInputMap[K] } | { ok: false; error: CommandError } {
  const schema = COMMAND_SCHEMAS[command];
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: `Invalid arguments for "${command}": ${formatZodError(parsed.error)}`,
        hint: 'Check argument names, types, and numeric bounds against the tool schema.',
      },
    };
  }
  return { ok: true, data: parsed.data as CommandInputMap[K] };
}
