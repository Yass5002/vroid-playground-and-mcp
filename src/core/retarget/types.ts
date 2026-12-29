export type SourceMotionFormat = 'fbx' | 'vrma' | 'json' | 'bvh' | (string & {});

export type RotationOrderCode = 'XYZ' | 'XZY' | 'YZX' | 'YXZ' | 'ZXY' | 'ZYX';

export const VRM_HUMAN_BONE_NAMES = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'jaw',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
] as const;

export type VrmHumanBoneName = (typeof VRM_HUMAN_BONE_NAMES)[number];

export const CORE_HUMANOID_BONES: readonly VrmHumanBoneName[] = [
  'hips',
  'spine',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'rightUpperArm',
  'rightLowerArm',
  'leftUpperLeg',
  'leftLowerLeg',
  'rightUpperLeg',
  'rightLowerLeg',
] as const;

export const OPTIONAL_HUMANOID_BONES: readonly VrmHumanBoneName[] = VRM_HUMAN_BONE_NAMES.filter(
  (bone) => !(CORE_HUMANOID_BONES as readonly string[]).includes(bone),
);

export const FINGER_BONE_NAMES: readonly VrmHumanBoneName[] = [
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
] as const;

export const POSE_KEYFRAME_MASKS = [
  'armsAndHands',
  'handsOnly',
  'upperBody',
  'leftArm',
  'rightArm',
  'head',
  'legs',
  'fullBody',
  'custom',
] as const;

export type PoseKeyframeMask = (typeof POSE_KEYFRAME_MASKS)[number];

const LEFT_FINGER_LIST = FINGER_BONE_NAMES.filter((b) => b.startsWith('left'));
const RIGHT_FINGER_LIST = FINGER_BONE_NAMES.filter((b) => b.startsWith('right'));

export function getBonesForPoseMask(mask: PoseKeyframeMask): readonly VrmHumanBoneName[] {
  switch (mask) {
    case 'handsOnly':
      return ['leftHand', 'rightHand', ...FINGER_BONE_NAMES];
    case 'armsAndHands':
      return [
        'leftShoulder',
        'leftUpperArm',
        'leftLowerArm',
        'leftHand',
        'rightShoulder',
        'rightUpperArm',
        'rightLowerArm',
        'rightHand',
        ...FINGER_BONE_NAMES,
      ];
    case 'leftArm':
      return ['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand', ...LEFT_FINGER_LIST];
    case 'rightArm':
      return ['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand', ...RIGHT_FINGER_LIST];
    case 'head':
      return ['neck', 'head', 'leftEye', 'rightEye', 'jaw'];
    case 'upperBody':
      return [
        'spine',
        'chest',
        'upperChest',
        'neck',
        'head',
        'leftShoulder',
        'leftUpperArm',
        'leftLowerArm',
        'leftHand',
        'rightShoulder',
        'rightUpperArm',
        'rightLowerArm',
        'rightHand',
        ...FINGER_BONE_NAMES,
      ];
    case 'legs':
      return [
        'leftUpperLeg',
        'leftLowerLeg',
        'leftFoot',
        'leftToes',
        'rightUpperLeg',
        'rightLowerLeg',
        'rightFoot',
        'rightToes',
      ];
    case 'fullBody':
      return VRM_HUMAN_BONE_NAMES;
    case 'custom':
    default:
      return [];
  }
}

export function getMirroredBoneName(bone: VrmHumanBoneName): VrmHumanBoneName {
  if (bone.startsWith('left')) {
    return `right${bone.slice(4)}` as VrmHumanBoneName;
  }
  if (bone.startsWith('right')) {
    return `left${bone.slice(5)}` as VrmHumanBoneName;
  }
  return bone;
}

/**
 * Mirrors canonical VRM 1.0 XYZ Euler angles (degrees) across the sagittal (YZ) plane.
 */
export function mirrorCanonicalEulerDeg(
  deg: readonly [number, number, number],
): [number, number, number] {
  const rx = Math.round(deg[0] * 10) / 10;
  const ry = Math.round(-deg[1] * 10) / 10;
  const rz = Math.round(-deg[2] * 10) / 10;
  return [Object.is(rx, -0) ? 0 : rx, Object.is(ry, -0) ? 0 : ry, Object.is(rz, -0) ? 0 : rz];
}

export const LIMB_ROLL_BONE_KEYS = [
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftFoot',
  'rightFoot',
] as const;

export type LimbRollBoneKey = (typeof LIMB_ROLL_BONE_KEYS)[number];

export const HAND_PRESET_IDS = [
  'original',
  'relaxed',
  'open',
  'fist',
  'point',
  'peace',
  'pinch',
  'heart',
] as const;

export type HandPresetId = (typeof HAND_PRESET_IDS)[number];
export type ActiveHandPresetId = Exclude<HandPresetId, 'original'>;

export const VRM_PRESET_EXPRESSION_NAMES = [
  'happy',
  'angry',
  'sad',
  'relaxed',
  'surprised',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
  'blink',
  'blinkLeft',
  'blinkRight',
  'lookUp',
  'lookDown',
  'lookLeft',
  'lookRight',
  'neutral',
] as const;

export type RetargetErrorCode =
  | 'ASCII_FBX_UNSUPPORTED'
  | 'NO_ANIMATION_CURVES'
  | 'MISSING_CORE_BONES'
  | 'INVALID_FBX'
  | 'RETARGET_UNSUPPORTED';

export class RetargetPipelineError extends Error {
  readonly code: RetargetErrorCode;
  readonly details?: Record<string, unknown>;
  readonly hint?: string;

  constructor(
    code: RetargetErrorCode,
    message: string,
    details?: Record<string, unknown>,
    hint?: string,
  ) {
    super(message);
    this.name = 'RetargetPipelineError';
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

export interface SourceScalarCurve {
  /** Relative times in seconds (starts near 0). */
  times: Float64Array;
  /** Scalar values in source units (degrees for rotation, raw units for translation). */
  values: Float64Array;
}

export interface SourceVec3Track {
  x?: SourceScalarCurve;
  y?: SourceScalarCurve;
  z?: SourceScalarCurve;
  defaultValues: [number, number, number];
}

export interface SourceNativeQuatTrack {
  times: Float32Array;
  values: Float32Array;
}

export interface SourceNativeVec3Track {
  times: Float32Array;
  values: Float32Array;
}

export interface SourceNativeScalarTrack {
  times: Float32Array;
  values: Float32Array;
}

export interface SourceBoneNode {
  id: string;
  name: string;
  parentId: string | null;
  childrenIds: string[];
  restLocalTranslation: [number, number, number];
  restLocalRotationDeg: [number, number, number];
  preRotationDeg: [number, number, number];
  postRotationDeg: [number, number, number];
  rotationOrder: RotationOrderCode;
  translationTrack?: SourceVec3Track;
  rotationTrack?: SourceVec3Track;
  /** Optional native VRM normalized quaternion track (used by .vrma / .json ingestion for zero-drift playback). */
  nativeQuatTrack?: SourceNativeQuatTrack;
  /** Optional native VRM hips translation track in meters (used by .vrma / .json ingestion). */
  nativePosTrack?: SourceNativeVec3Track;
}

/**
 * Format-agnostic intermediate representation of an imported skeletal motion.
 * Format parsers (.fbx, .vrma, .json, future .bvh) produce this structure so rig mapping,
 * non-destructive polishing/retargeting, diagnostics, and VRMA baking stay decoupled from file format.
 */
export interface SourceMotion {
  format: SourceMotionFormat;
  name: string;
  fileName: string;
  /** True when the source already contains canonical VRM normalized humanoid tracks (.vrma / .json). */
  isNativeVrm?: boolean;
  /** Rest hips height in meters for native VRM sources. */
  restHipsHeight?: number;
  /** Multiplier converting source translation units into meters (e.g. 0.01 for cm). */
  unitScale: number;
  /** Row-major 3x3 basis rotation matrix from source world space to glTF (+X left/right, +Y up, +Z forward). */
  coordBasisMatrix: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  /** Unified frame sample timestamps in seconds starting at 0. */
  times: Float64Array;
  duration: number;
  fpsEstimate: number;
  rootNodeIds: string[];
  nodes: Record<string, SourceBoneNode>;
  orderedNodeIds: string[];
  hasAnimationCurves: boolean;
  curveCount: number;
  /** Preserved expression tracks from native .vrma / .json sources. */
  sourceExpressions?: Record<string, SourceNativeScalarTrack>;
  metadata?: Record<string, string | number | boolean>;
}

export interface RigProfile {
  readonly id: string;
  readonly name: string;
  readonly priority: number;
  matchBone(rawName: string): VrmHumanBoneName | null;
}

export interface BoneMappingEntry {
  sourceNodeId: string;
  sourceName: string;
  vrmBone: VrmHumanBoneName;
  source: 'profile' | 'override';
}

export interface RigMappingReport {
  profileId: string;
  profileName: string;
  sourceBoneCount: number;
  matchedCount: number;
  unmappedCount: number;
  matched: BoneMappingEntry[];
  unmapped: Array<{ sourceNodeId: string; sourceName: string }>;
  missingCore: VrmHumanBoneName[];
  missingOptional: VrmHumanBoneName[];
  coreValid: boolean;
}

export type HipsScaleMode = 'auto' | 'manual';
export type SpineFoldMode = 'auto' | 'always' | 'never';
export type PoseTweakSpace = 'local' | 'parent';
export type PoseTweakEase = 'smoothstep' | 'linear' | 'easeInOut';
export type GroundingMode = 'off' | 'clamp' | 'ground';

export interface GroundingConfig {
  /** 'off' = raw Y, 'clamp' = lift-only floor contact clamp, 'ground' = full stance-envelope grounding. */
  mode: GroundingMode;
  /** Removes gradual linear vertical drift across the clip (common in monocular mocap like GVHMR). */
  removeDrift: boolean;
  /** Fine manual sole height adjustment in millimeters (-120..120). */
  footOffsetMm: number;
  /** Damps horizontal foot sliding during planted stance frames (0..1). */
  antiSkate: number;
}

export const DEFAULT_GROUNDING_CONFIG: GroundingConfig = {
  mode: 'off',
  removeDrift: false,
  footOffsetMm: 0,
  antiSkate: 0,
};

export interface DenoiseConfig {
  enabled: boolean;
  /** Isolated single-frame angular jump threshold in degrees/frame (5..60). */
  spikeThresholdDeg: number;
  /** Zero-phase velocity-adaptive quaternion smoothing strength (0..1). */
  smoothStrength: number;
  /** Zero-phase root hips translation smoothing strength (0..1). */
  hipsSmoothStrength: number;
}

export const DEFAULT_DENOISE_CONFIG: DenoiseConfig = {
  enabled: false,
  spikeThresholdDeg: 18,
  smoothStrength: 0.35,
  hipsSmoothStrength: 0.25,
};

export interface HandPoseWindow {
  id: string;
  hand: 'left' | 'right' | 'both';
  preset: ActiveHandPresetId;
  strength: number;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  ease: PoseTweakEase;
  enabled: boolean;
  label?: string;
}

export interface HandsConfig {
  leftPreset: HandPresetId;
  rightPreset: HandPresetId;
  /** Global strength multiplier for base hand presets (0..1). */
  strength: number;
  /** If false, only synthesizes finger bones missing from the source clip; if true, overrides existing finger tracks. */
  overrideExisting: boolean;
  /** Optional time-windowed hand pose switches (e.g., relaxed -> open -> peace). */
  windows: HandPoseWindow[];
}

export const DEFAULT_HANDS_CONFIG: HandsConfig = {
  leftPreset: 'original',
  rightPreset: 'original',
  strength: 1,
  overrideExisting: false,
  windows: [],
};

export interface ExpressionTrackWindow {
  id: string;
  expression: string;
  peakWeight: number;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  ease: PoseTweakEase;
  enabled: boolean;
  label?: string;
}

export interface FaceConfig {
  autoBlink: boolean;
  blinkIntervalSec: number;
  blinkDurationSec: number;
  expressions: ExpressionTrackWindow[];
}

export const DEFAULT_FACE_CONFIG: FaceConfig = {
  autoBlink: false,
  blinkIntervalSec: 3.4,
  blinkDurationSec: 0.14,
  expressions: [],
};

export interface PoseTweak {
  id: string;
  bone: VrmHumanBoneName;
  /** Start of the tweak influence window in seconds (clip timeline time after trim). */
  startSec: number;
  /** End of the tweak influence window in seconds (clip timeline time after trim). */
  endSec: number;
  /** Smooth ramp-in duration in seconds inside [startSec, endSec]. */
  fadeInSec: number;
  /** Smooth ramp-out duration in seconds inside [startSec, endSec]. */
  fadeOutSec: number;
  /** Euler XYZ delta in degrees applied at peak weight. */
  rotationDeg: [number, number, number];
  /** 'local' post-multiplies (bone local frame), 'parent' pre-multiplies (parent bone frame). */
  space: PoseTweakSpace;
  ease: PoseTweakEase;
  enabled: boolean;
  label?: string;
}

export interface PoseKeyframe {
  id: string;
  /** Start of the stamped pose window in seconds (clip timeline time after trim). */
  startSec: number;
  /** End of the stamped pose window in seconds (clip timeline time after trim). */
  endSec: number;
  /** Smooth ramp-in duration in seconds inside [startSec, endSec]. */
  fadeInSec: number;
  /** Smooth ramp-out duration in seconds inside [startSec, endSec]. */
  fadeOutSec: number;
  /** Body mask describing the stamped limb group. */
  mask: PoseKeyframeMask;
  /** Peak blend weight in [0, 1]. At 1.0, stamped bones match the sculpted pose 100% during the plateau. */
  strength: number;
  ease: PoseTweakEase;
  enabled: boolean;
  /** Absolute canonical VRM 1.0 normalized bone Euler XYZ angles in degrees `[rx, ry, rz]`. */
  bones: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
  /** Optional hips translation offset in meters `[dx, dy, dz]` relative to the clip's hips track at that frame. */
  hipsPositionDelta?: [number, number, number];
  label?: string;
}

export type PoseKeyframeBlendMode = 'overlay' | 'sequence';
export type PoseSequenceInterpolation = 'spline' | 'smoothstep' | 'linear';

export interface PoseSequenceOptions {
  /** 'spline' uses C1 monotone-clamped Catmull-Rom / SQUAD curves for continuous organic flow; 'smoothstep' eases to zero velocity at every key; 'linear' uses constant-speed SLERP. */
  interpolation: PoseSequenceInterpolation;
  /** Hierarchical kinematic follow-through delay in seconds (0..0.25). Proximal torso/shoulders lead while elbows, wrists, fingers, and head trail organically. */
  overlapSec: number;
  /** Subtle deterministic living breath & micro-sway amplitude in [0, 1] (0 = off). */
  breathing: number;
  /** Wrap follow-through and breathing cycle seamlessly across duration when looping. */
  loopWrap: boolean;
}

export const DEFAULT_POSE_SEQUENCE_OPTIONS: PoseSequenceOptions = {
  interpolation: 'spline',
  overlapSec: 0.06,
  breathing: 0.35,
  loopWrap: false,
};

export type FootPinMode = 'plant' | 'airborne';
export type FootPinTarget = 'left' | 'right' | 'both';

export interface FootPinConstraint {
  id: string;
  foot: FootPinTarget;
  /** 'plant' locks foot sole to floor using 2-bone leg IK; 'airborne' fits a smooth parabolic gravity arc to hips.y. */
  mode: FootPinMode;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  /** Lock horizontal XZ stance anchor during plant window to eliminate foot skating. */
  lockXZ: boolean;
  /** Floor plane height in millimeters (0 = world floor y=0). */
  floorYMm: number;
  /** Level the foot sole parallel to the floor plane while planted. */
  ankleLevel: boolean;
  /** Gravity acceleration m/s^2 for airborne arc mode (default 9.81). */
  gravityMps2?: number;
  ease: PoseTweakEase;
  enabled: boolean;
  label?: string;
}

export type HandTargetSpace = 'chest' | 'upperChest' | 'head' | 'mouth' | 'hips' | 'world';
export type HandPalmMode = 'auto' | 'inward' | 'forward' | 'towardBody' | 'up' | 'down';
export type HandGestureTemplateId =
  | 'heart'
  | 'prayer'
  | 'chinThink'
  | 'wave'
  | 'explainOpen'
  | 'hipRest';

export interface HandTargetConstraint {
  id: string;
  hand: 'left' | 'right' | 'both';
  /** Reference anchor frame for body-relative offsets. */
  space: HandTargetSpace;
  /** Offset in reference frame [right, up, forward] meters (for 'world', standard [x, y, z] meters). */
  offsetM: [number, number, number];
  /** Symmetric horizontal spread in meters between left and right wrists when hand === 'both'. */
  spreadM: number;
  /** Elbow pole swivel angle in degrees around shoulder->target axis (-120..120). */
  elbowSwivelDeg: number;
  /** Optional wrist orientation hint at target. */
  palmMode: HandPalmMode;
  /** Optional finger pose preset automatically blended during this hand target window. */
  handPreset?: ActiveHandPresetId;
  strength: number;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  ease: PoseTweakEase;
  enabled: boolean;
  label?: string;
}

export interface ClipCleanupConfig {
  /** Trim start in seconds on the source motion timeline (0 = beginning). */
  trimStartSec: number;
  /** Trim end in seconds on the source motion timeline (null = full clip end). */
  trimEndSec: number | null;
  /** Crossfade window in seconds at clip end that blends back into frame 0 for seamless looping. */
  loopBlendSec: number;
  /** Whether to decimate redundant keyframes (e.g. static fingers) while preserving motion fidelity. */
  decimateEnabled: boolean;
  /** Maximum angular error tolerance in degrees for quaternion keyframe decimation. */
  decimateRotationDeg: number;
  /** Maximum linear error tolerance in millimeters for hips translation decimation. */
  decimatePositionMm: number;
}

export const DEFAULT_CLIP_CLEANUP_CONFIG: ClipCleanupConfig = {
  trimStartSec: 0,
  trimEndSec: null,
  loopBlendSec: 0,
  decimateEnabled: false,
  decimateRotationDeg: 0.35,
  decimatePositionMm: 1.5,
};

export interface RetargetCompressionStats {
  rawKeyframes: number;
  optimizedKeyframes: number;
  reductionPercent: number;
  decimated: boolean;
}

export type AutoCleanupCaseId =
  | 'case8'
  | 'case1'
  | 'case2'
  | 'case5'
  | 'case3'
  | 'case6'
  | 'case9'
  | 'floorRecheck'
  | 'case4'
  | 'case7';

export type AutoCleanupCaseStatus = 'clean' | 'fixed' | 'unresolved' | 'skipped' | 'disabled';

export interface AutoCleanupCaseIssue {
  timeSec: number;
  endTimeSec?: number;
  bone?: VrmHumanBoneName;
  severity: 'info' | 'warn' | 'error';
  message: string;
}

export interface AutoCleanupCaseReport {
  id: AutoCleanupCaseId;
  order: number;
  title: string;
  status: AutoCleanupCaseStatus;
  algorithmSource: string;
  licenseNote: string;
  found: string;
  fixed: string;
  unresolved: string;
  metrics: Record<string, number | string | boolean>;
  issues: AutoCleanupCaseIssue[];
  /** Optional honest scope limitation caveat surfaced in the UI. */
  caveat?: string;
}

export interface AutoCleanupReport {
  enabled: boolean;
  bypassRaw: boolean;
  /** True whenever at least one cleanup stage modified bone rotations, hips translation, or expressions. */
  modified?: boolean;
  evaluatedAtMs: number;
  computeMs: number;
  frameCount: number;
  fpsEstimate: number;
  postureSummary: {
    standingFrames: number;
    airborneFrames: number;
    floorWorkFrames: number;
    cyclicDetected: boolean;
  };
  overallStatus: 'clean' | 'fixed' | 'unresolved' | 'disabled';
  fixedCount: number;
  unresolvedCount: number;
  cleanCount: number;
  skippedCount: number;
  cases: AutoCleanupCaseReport[];
}

export interface AutoCleanupCaseToggles {
  case8Proportions: boolean;
  case1FloorContact: boolean;
  case2AntiSkate: boolean;
  case5JointLimits: boolean;
  case3SelfCollision: boolean;
  case6Denoise: boolean;
  case9LoopSeam: boolean;
  floorRecheck: boolean;
  case4SpringBones: boolean;
  case7Balance: boolean;
}

export interface AutoCleanupConfig {
  /** Master non-destructive automatic cleanup switch (runs on import when true). */
  enabled: boolean;
  /** Per-case On/Off toggles in exact execution order. */
  cases: AutoCleanupCaseToggles;
  /** Explicit loop mode override: 'auto' detects cyclicity, 'force' blends seam, 'off' skips Case 9. */
  loopMode: 'auto' | 'force' | 'off';
}

export const DEFAULT_AUTO_CLEANUP_CONFIG: AutoCleanupConfig = {
  enabled: false,
  cases: {
    case8Proportions: true,
    case1FloorContact: true,
    case2AntiSkate: true,
    case5JointLimits: true,
    case3SelfCollision: true,
    case6Denoise: true,
    case9LoopSeam: true,
    floorRecheck: true,
    case4SpringBones: true,
    case7Balance: true,
  },
  loopMode: 'auto',
};

export interface AvatarBoneCapsule {
  bone: VrmHumanBoneName;
  childBone: VrmHumanBoneName | null;
  /** Segment start offset in bone local space (or normalized rest space). */
  radius: number;
  /** Rest world-space segment start & end for headless/proportion-scaled evaluation. */
  restStart: [number, number, number];
  restEnd: [number, number, number];
}

export interface SpringBoneColliderAudit {
  hasSpringBones: boolean;
  springChainCount: number;
  jointCount: number;
  existingColliderCount: number;
  hasFloorCollider: boolean;
  coveredBodyBones: VrmHumanBoneName[];
  missingBodyBones: VrmHumanBoneName[];
  /** Static skinned clothing/hair-like mesh names with zero SpringBone coverage (honest unresolved report). */
  staticClothingMeshNames: string[];
}

export interface AvatarFootHullPoint {
  bone: 'leftFoot' | 'leftToes' | 'rightFoot' | 'rightToes';
  /** Rest-pose vertex offset relative to the bone origin in canonical VRM 1.0 (+Z forward) space. */
  localPos: [number, number, number];
}

export interface AvatarGeometryProfile {
  restHipsY: number;
  avatarHeightM: number;
  capsules: Partial<Record<VrmHumanBoneName, AvatarBoneCapsule>>;
  /** Oriented local-space extreme sole vertices (heel, arch, ball, toe rim) for exact rotated floor contact. */
  footHull?: {
    left: AvatarFootHullPoint[];
    right: AvatarFootHullPoint[];
  };
  springAudit: SpringBoneColliderAudit;
}

export interface RetargetConfig {
  version: 1;
  /** Temporary A/B preview flag: when true, evaluates raw untouched source without discarding polish settings. */
  bypassRaw: boolean;
  /** Automatic non-destructive published-algorithm cleanup pipeline configuration. */
  autoCleanup: AutoCleanupConfig;
  /** Map of source bone name -> VRM humanoid bone name (or null to explicitly unmap). */
  boneMapOverrides: Record<string, VrmHumanBoneName | null>;
  hipsScaleMode: HipsScaleMode;
  hipsScale: number;
  /** Root yaw offset around world +Y in degrees (-180..180) rotating both hips orientation and X/Z translation. */
  rootYawDeg: number;
  /** Recenters initial root X/Z position to the world origin (0, 0). */
  centerOriginXZ: boolean;
  inPlace: boolean;
  /** Legacy floor-clamp flag kept in sync with grounding.mode !== 'off'. */
  floorClamp: boolean;
  /** Avatar-aware floor grounding, drift removal, sole offset, and anti-skate settings. */
  grounding: GroundingConfig;
  /** Two-stage quaternion spike clamping and zero-phase velocity-adaptive smoothing. */
  denoise: DenoiseConfig;
  /** Hand/finger pose preset synthesis and time-windowed hand switches. */
  hands: HandsConfig;
  /** Auto-blink and time-windowed facial expression acting tracks. */
  face: FaceConfig;
  autoTPoseAlign: boolean;
  spineFoldMode: SpineFoldMode;
  limbRollOffsetsDeg: Partial<Record<LimbRollBoneKey, number>>;
  /** Non-destructive time-windowed bone rotation tweaks applied in clip timeline space. */
  poseTweaks: PoseTweak[];
  /** Non-destructive stamped absolute poses with body-part masks and smooth blend envelopes. */
  poseKeyframes: PoseKeyframe[];
  /** 'overlay' blends keyframes inside their [startSec, endSec] windows over the base clip; 'sequence' interpolates pose-to-pose continuously across all keyframes with zero T-pose gaps. */
  poseKeyframeMode: PoseKeyframeBlendMode;
  /** Motion-flow controls for sequence-mode Sculpt Studio clips (C1 spline interpolation, kinematic follow-through, living breath). */
  poseSequence: PoseSequenceOptions;
  /** Analytical 2-bone leg IK foot contact pins and airborne parabolic gravity arcs. */
  footPins: FootPinConstraint[];
  /** Analytical 2-bone arm IK body-relative hand gesture targets. */
  handTargets: HandTargetConstraint[];
  /** Non-destructive clip trimming, loop-seam crossfading, and keyframe optimization. */
  cleanup: ClipCleanupConfig;
}

export const DEFAULT_RETARGET_CONFIG: RetargetConfig = {
  version: 1,
  bypassRaw: false,
  autoCleanup: {
    ...DEFAULT_AUTO_CLEANUP_CONFIG,
    cases: { ...DEFAULT_AUTO_CLEANUP_CONFIG.cases },
  },
  boneMapOverrides: {},
  hipsScaleMode: 'auto',
  hipsScale: 1,
  rootYawDeg: 0,
  centerOriginXZ: false,
  inPlace: false,
  floorClamp: false,
  grounding: { ...DEFAULT_GROUNDING_CONFIG },
  denoise: { ...DEFAULT_DENOISE_CONFIG },
  hands: { ...DEFAULT_HANDS_CONFIG, windows: [] },
  face: { ...DEFAULT_FACE_CONFIG, expressions: [] },
  autoTPoseAlign: true,
  spineFoldMode: 'auto',
  limbRollOffsetsDeg: {},
  poseTweaks: [],
  poseKeyframes: [],
  poseKeyframeMode: 'overlay',
  poseSequence: { ...DEFAULT_POSE_SEQUENCE_OPTIONS },
  footPins: [],
  handTargets: [],
  cleanup: { ...DEFAULT_CLIP_CLEANUP_CONFIG },
};

function clampFinite(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  decimals = 3,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  const scale = Math.pow(10, decimals);
  return Math.round(clamped * scale) / scale;
}

function normalizeHandPreset(value: unknown): HandPresetId {
  if (typeof value === 'string' && (HAND_PRESET_IDS as readonly string[]).includes(value)) {
    return value as HandPresetId;
  }
  return 'original';
}

export function normalizeRetargetConfig(
  input?: Partial<RetargetConfig> | null,
): RetargetConfig {
  const raw = input ?? {};
  const overrides: Record<string, VrmHumanBoneName | null> = {};
  const validBoneSet = new Set<string>(VRM_HUMAN_BONE_NAMES);

  if (raw.boneMapOverrides && typeof raw.boneMapOverrides === 'object') {
    for (const [srcName, target] of Object.entries(raw.boneMapOverrides)) {
      if (!srcName) continue;
      if (target === null) {
        overrides[srcName] = null;
      } else if (typeof target === 'string' && validBoneSet.has(target)) {
        overrides[srcName] = target as VrmHumanBoneName;
      }
    }
  }

  const rollOffsets: Partial<Record<LimbRollBoneKey, number>> = {};
  const validRollKeys = new Set<string>(LIMB_ROLL_BONE_KEYS);
  if (raw.limbRollOffsetsDeg && typeof raw.limbRollOffsetsDeg === 'object') {
    for (const [key, val] of Object.entries(raw.limbRollOffsetsDeg)) {
      if (validRollKeys.has(key) && typeof val === 'number' && Number.isFinite(val)) {
        const clamped = Math.max(-180, Math.min(180, val));
        if (Math.abs(clamped) > 1e-4) {
          rollOffsets[key as LimbRollBoneKey] = Math.round(clamped * 10) / 10;
        }
      }
    }
  }

  const poseTweaks: PoseTweak[] = [];
  if (Array.isArray(raw.poseTweaks)) {
    const seenIds = new Set<string>();
    for (let i = 0; i < raw.poseTweaks.length; i++) {
      const item = raw.poseTweaks[i];
      if (!item || typeof item !== 'object') continue;
      if (typeof item.bone !== 'string' || !validBoneSet.has(item.bone)) continue;

      let id =
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : `tweak-${i + 1}-${item.bone}`;
      while (seenIds.has(id)) {
        id = `${id}-${poseTweaks.length + 1}`;
      }
      seenIds.add(id);

      const rawStart = clampFinite(item.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(item.endSec, 0, 3600, rawStart + 1, 3);
      const startSec = Math.min(rawStart, rawEnd);
      const endSec = Math.max(rawStart, rawEnd);
      const fadeInSec = clampFinite(item.fadeInSec, 0, 60, 0.25, 3);
      const fadeOutSec = clampFinite(item.fadeOutSec, 0, 60, 0.25, 3);

      const rotArr = Array.isArray(item.rotationDeg) ? item.rotationDeg : [0, 0, 0];
      const rotationDeg: [number, number, number] = [
        clampFinite(rotArr[0], -180, 180, 0, 1),
        clampFinite(rotArr[1], -180, 180, 0, 1),
        clampFinite(rotArr[2], -180, 180, 0, 1),
      ];

      const space: PoseTweakSpace = item.space === 'parent' ? 'parent' : 'local';
      const ease: PoseTweakEase =
        item.ease === 'linear' || item.ease === 'easeInOut' ? item.ease : 'smoothstep';
      const enabled = item.enabled !== undefined ? Boolean(item.enabled) : true;
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim().slice(0, 60)
          : undefined;

      poseTweaks.push({
        id,
        bone: item.bone as VrmHumanBoneName,
        startSec,
        endSec,
        fadeInSec,
        fadeOutSec,
        rotationDeg,
        space,
        ease,
        enabled,
        ...(label ? { label } : {}),
      });
    }
  }

  const validMasks = new Set<string>(POSE_KEYFRAME_MASKS);
  const poseKeyframes: PoseKeyframe[] = [];
  if (Array.isArray(raw.poseKeyframes)) {
    const seenKfIds = new Set<string>();
    for (let i = 0; i < raw.poseKeyframes.length; i++) {
      const item = raw.poseKeyframes[i];
      if (!item || typeof item !== 'object') continue;
      if (!item.bones || typeof item.bones !== 'object') continue;

      const normalizedBones: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
      let boneCount = 0;
      for (const [bName, val] of Object.entries(item.bones)) {
        if (!validBoneSet.has(bName) || !Array.isArray(val) || val.length < 3) continue;
        normalizedBones[bName as VrmHumanBoneName] = [
          clampFinite(val[0], -180, 180, 0, 1),
          clampFinite(val[1], -180, 180, 0, 1),
          clampFinite(val[2], -180, 180, 0, 1),
        ];
        boneCount++;
      }
      if (boneCount === 0) continue;

      let id =
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : `pose-kf-${i + 1}`;
      while (seenKfIds.has(id)) id = `${id}-${poseKeyframes.length + 1}`;
      seenKfIds.add(id);

      const rawStart = clampFinite(item.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(item.endSec, 0, 3600, rawStart + 0.8, 3);
      const startSec = Math.min(rawStart, rawEnd);
      const endSec = Math.max(rawStart, rawEnd);
      const mask: PoseKeyframeMask =
        typeof item.mask === 'string' && validMasks.has(item.mask)
          ? (item.mask as PoseKeyframeMask)
          : 'custom';
      const ease: PoseTweakEase =
        item.ease === 'linear' || item.ease === 'easeInOut' ? item.ease : 'smoothstep';
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim().slice(0, 60)
          : undefined;

      const rawHipsDelta = Array.isArray(item.hipsPositionDelta) && item.hipsPositionDelta.length >= 3
        ? ([
            clampFinite(item.hipsPositionDelta[0], -3, 3, 0, 4),
            clampFinite(item.hipsPositionDelta[1], -3, 3, 0, 4),
            clampFinite(item.hipsPositionDelta[2], -3, 3, 0, 4),
          ] as [number, number, number])
        : undefined;
      const hasHipsDelta =
        rawHipsDelta !== undefined &&
        (Math.abs(rawHipsDelta[0]) > 1e-4 ||
          Math.abs(rawHipsDelta[1]) > 1e-4 ||
          Math.abs(rawHipsDelta[2]) > 1e-4);

      poseKeyframes.push({
        id,
        startSec,
        endSec,
        fadeInSec: clampFinite(item.fadeInSec, 0, 30, 0.2, 3),
        fadeOutSec: clampFinite(item.fadeOutSec, 0, 30, 0.2, 3),
        mask,
        strength: clampFinite(item.strength, 0, 1, 1, 2),
        ease,
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : true,
        bones: normalizedBones,
        ...(hasHipsDelta ? { hipsPositionDelta: rawHipsDelta } : {}),
        ...(label ? { label } : {}),
      });
    }
  }

  const footPins: FootPinConstraint[] = [];
  if (Array.isArray(raw.footPins)) {
    const seenFootIds = new Set<string>();
    for (let i = 0; i < raw.footPins.length; i++) {
      const item = raw.footPins[i];
      if (!item || typeof item !== 'object') continue;
      const foot: FootPinTarget =
        item.foot === 'left' || item.foot === 'right' ? item.foot : 'both';
      const mode: FootPinMode = item.mode === 'airborne' ? 'airborne' : 'plant';
      let id =
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : `foot-${i + 1}-${foot}`;
      while (seenFootIds.has(id)) id = `${id}-${footPins.length + 1}`;
      seenFootIds.add(id);

      const rawStart = clampFinite(item.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(item.endSec, 0, 3600, rawStart + 0.5, 3);
      const startSec = Math.min(rawStart, rawEnd);
      const endSec = Math.max(rawStart, rawEnd);
      const ease: PoseTweakEase =
        item.ease === 'linear' || item.ease === 'easeInOut' ? item.ease : 'smoothstep';
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim().slice(0, 60)
          : undefined;
      const gravityMps2 =
        item.gravityMps2 !== undefined
          ? clampFinite(item.gravityMps2, 1, 30, 9.81, 2)
          : undefined;

      footPins.push({
        id,
        foot,
        mode,
        startSec,
        endSec,
        fadeInSec: clampFinite(item.fadeInSec, 0, 30, 0.08, 3),
        fadeOutSec: clampFinite(item.fadeOutSec, 0, 30, 0.08, 3),
        lockXZ: item.lockXZ !== undefined ? Boolean(item.lockXZ) : true,
        floorYMm: clampFinite(item.floorYMm, -200, 500, 0, 1),
        ankleLevel: item.ankleLevel !== undefined ? Boolean(item.ankleLevel) : true,
        ...(gravityMps2 !== undefined ? { gravityMps2 } : {}),
        ease,
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : true,
        ...(label ? { label } : {}),
      });
    }
  }

  const validSpaces = new Set<string>(['chest', 'upperChest', 'head', 'mouth', 'hips', 'world']);
  const validPalmModes = new Set<string>(['auto', 'inward', 'forward', 'towardBody', 'up', 'down']);
  const handTargets: HandTargetConstraint[] = [];
  if (Array.isArray(raw.handTargets)) {
    const seenHandIds = new Set<string>();
    for (let i = 0; i < raw.handTargets.length; i++) {
      const item = raw.handTargets[i];
      if (!item || typeof item !== 'object') continue;
      const hand: 'left' | 'right' | 'both' =
        item.hand === 'left' || item.hand === 'right' ? item.hand : 'both';
      const space: HandTargetSpace =
        typeof item.space === 'string' && validSpaces.has(item.space)
          ? (item.space as HandTargetSpace)
          : 'chest';
      const palmMode: HandPalmMode =
        typeof item.palmMode === 'string' && validPalmModes.has(item.palmMode)
          ? (item.palmMode as HandPalmMode)
          : 'auto';

      let id =
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : `hand-ik-${i + 1}-${hand}`;
      while (seenHandIds.has(id)) id = `${id}-${handTargets.length + 1}`;
      seenHandIds.add(id);

      const rawStart = clampFinite(item.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(item.endSec, 0, 3600, rawStart + 0.8, 3);
      const startSec = Math.min(rawStart, rawEnd);
      const endSec = Math.max(rawStart, rawEnd);
      const offArr = Array.isArray(item.offsetM) ? item.offsetM : [0, 0, 0.25];
      const offsetM: [number, number, number] = [
        clampFinite(offArr[0], -1.5, 1.5, 0, 3),
        clampFinite(offArr[1], -1.5, 1.5, 0, 3),
        clampFinite(offArr[2], -1.5, 1.5, 0.25, 3),
      ];
      const ease: PoseTweakEase =
        item.ease === 'linear' || item.ease === 'easeInOut' ? item.ease : 'smoothstep';
      const parsedPreset = item.handPreset ? normalizeHandPreset(item.handPreset) : 'original';
      const handPreset: ActiveHandPresetId | undefined =
        parsedPreset !== 'original' ? parsedPreset : undefined;
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim().slice(0, 60)
          : undefined;

      handTargets.push({
        id,
        hand,
        space,
        offsetM,
        spreadM: clampFinite(item.spreadM, 0, 1.2, hand === 'both' ? 0.08 : 0, 3),
        elbowSwivelDeg: clampFinite(item.elbowSwivelDeg, -120, 120, 0, 1),
        palmMode,
        ...(handPreset ? { handPreset } : {}),
        strength: clampFinite(item.strength, 0, 1, 1, 2),
        startSec,
        endSec,
        fadeInSec: clampFinite(item.fadeInSec, 0, 30, 0.18, 3),
        fadeOutSec: clampFinite(item.fadeOutSec, 0, 30, 0.18, 3),
        ease,
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : true,
        ...(label ? { label } : {}),
      });
    }
  }

  // Grounding & legacy floorClamp synchronization
  const rawGrounding: Partial<GroundingConfig> =
    raw.grounding && typeof raw.grounding === 'object' ? raw.grounding : {};
  let groundingMode: GroundingMode;
  if (
    rawGrounding.mode === 'off' ||
    rawGrounding.mode === 'clamp' ||
    rawGrounding.mode === 'ground'
  ) {
    groundingMode = rawGrounding.mode;
  } else if (raw.floorClamp === true) {
    groundingMode = 'clamp';
  } else {
    groundingMode = 'off';
  }

  const grounding: GroundingConfig = {
    mode: groundingMode,
    removeDrift: Boolean(rawGrounding.removeDrift),
    footOffsetMm: clampFinite(rawGrounding.footOffsetMm, -150, 150, 0, 1),
    antiSkate: clampFinite(rawGrounding.antiSkate, 0, 1, 0, 2),
  };
  const floorClamp = grounding.mode !== 'off';

  // Denoise
  const rawDenoise: Partial<DenoiseConfig> =
    raw.denoise && typeof raw.denoise === 'object' ? raw.denoise : {};
  const denoise: DenoiseConfig = {
    enabled: Boolean(rawDenoise.enabled),
    spikeThresholdDeg: clampFinite(
      rawDenoise.spikeThresholdDeg,
      4,
      90,
      DEFAULT_DENOISE_CONFIG.spikeThresholdDeg,
      1,
    ),
    smoothStrength: clampFinite(
      rawDenoise.smoothStrength,
      0,
      1,
      DEFAULT_DENOISE_CONFIG.smoothStrength,
      2,
    ),
    hipsSmoothStrength: clampFinite(
      rawDenoise.hipsSmoothStrength,
      0,
      1,
      DEFAULT_DENOISE_CONFIG.hipsSmoothStrength,
      2,
    ),
  };

  // Hands
  const rawHands: Partial<HandsConfig> =
    raw.hands && typeof raw.hands === 'object' ? raw.hands : {};
  const handWindows: HandPoseWindow[] = [];
  if (Array.isArray(rawHands.windows)) {
    const seen = new Set<string>();
    for (let i = 0; i < rawHands.windows.length; i++) {
      const w = rawHands.windows[i];
      if (!w || typeof w !== 'object') continue;
      const preset = normalizeHandPreset(w.preset);
      if (preset === 'original') continue;
      let id =
        typeof w.id === 'string' && w.id.trim().length > 0
          ? w.id.trim()
          : `hand-${i + 1}-${preset}`;
      while (seen.has(id)) id = `${id}-${handWindows.length + 1}`;
      seen.add(id);
      const rawStart = clampFinite(w.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(w.endSec, 0, 3600, rawStart + 1, 3);
      const hand = w.hand === 'left' || w.hand === 'right' ? w.hand : 'both';
      const ease: PoseTweakEase =
        w.ease === 'linear' || w.ease === 'easeInOut' ? w.ease : 'smoothstep';
      const label =
        typeof w.label === 'string' && w.label.trim().length > 0
          ? w.label.trim().slice(0, 60)
          : undefined;
      handWindows.push({
        id,
        hand,
        preset,
        strength: clampFinite(w.strength, 0, 1, 1, 2),
        startSec: Math.min(rawStart, rawEnd),
        endSec: Math.max(rawStart, rawEnd),
        fadeInSec: clampFinite(w.fadeInSec, 0, 60, 0.2, 3),
        fadeOutSec: clampFinite(w.fadeOutSec, 0, 60, 0.2, 3),
        ease,
        enabled: w.enabled !== undefined ? Boolean(w.enabled) : true,
        ...(label ? { label } : {}),
      });
    }
  }
  const hands: HandsConfig = {
    leftPreset: normalizeHandPreset(rawHands.leftPreset),
    rightPreset: normalizeHandPreset(rawHands.rightPreset),
    strength: clampFinite(rawHands.strength, 0, 1, 1, 2),
    overrideExisting: Boolean(rawHands.overrideExisting),
    windows: handWindows,
  };

  // Face
  const rawFace: Partial<FaceConfig> =
    raw.face && typeof raw.face === 'object' ? raw.face : {};
  const exprWindows: ExpressionTrackWindow[] = [];
  if (Array.isArray(rawFace.expressions)) {
    const seen = new Set<string>();
    for (let i = 0; i < rawFace.expressions.length; i++) {
      const e = rawFace.expressions[i];
      if (!e || typeof e !== 'object') continue;
      if (typeof e.expression !== 'string' || e.expression.trim().length === 0) continue;
      const expression = e.expression.trim().slice(0, 64);
      let id =
        typeof e.id === 'string' && e.id.trim().length > 0
          ? e.id.trim()
          : `expr-${i + 1}-${expression}`;
      while (seen.has(id)) id = `${id}-${exprWindows.length + 1}`;
      seen.add(id);
      const rawStart = clampFinite(e.startSec, 0, 3600, 0, 3);
      const rawEnd = clampFinite(e.endSec, 0, 3600, rawStart + 1.5, 3);
      const ease: PoseTweakEase =
        e.ease === 'linear' || e.ease === 'easeInOut' ? e.ease : 'smoothstep';
      const label =
        typeof e.label === 'string' && e.label.trim().length > 0
          ? e.label.trim().slice(0, 60)
          : undefined;
      exprWindows.push({
        id,
        expression,
        peakWeight: clampFinite(e.peakWeight, 0, 1, 0.75, 2),
        startSec: Math.min(rawStart, rawEnd),
        endSec: Math.max(rawStart, rawEnd),
        fadeInSec: clampFinite(e.fadeInSec, 0, 60, 0.25, 3),
        fadeOutSec: clampFinite(e.fadeOutSec, 0, 60, 0.3, 3),
        ease,
        enabled: e.enabled !== undefined ? Boolean(e.enabled) : true,
        ...(label ? { label } : {}),
      });
    }
  }
  const face: FaceConfig = {
    autoBlink: Boolean(rawFace.autoBlink),
    blinkIntervalSec: clampFinite(
      rawFace.blinkIntervalSec,
      0.8,
      15,
      DEFAULT_FACE_CONFIG.blinkIntervalSec,
      2,
    ),
    blinkDurationSec: clampFinite(
      rawFace.blinkDurationSec,
      0.06,
      0.5,
      DEFAULT_FACE_CONFIG.blinkDurationSec,
      3,
    ),
    expressions: exprWindows,
  };

  // Cleanup
  const rawCleanup: Partial<ClipCleanupConfig> =
    raw.cleanup && typeof raw.cleanup === 'object' ? raw.cleanup : {};
  const trimStartSec = clampFinite(rawCleanup.trimStartSec, 0, 3600, 0, 3);
  const trimEndSec =
    rawCleanup.trimEndSec === null || rawCleanup.trimEndSec === undefined
      ? null
      : clampFinite(rawCleanup.trimEndSec, 0.05, 3600, 0.05, 3);
  const cleanup: ClipCleanupConfig = {
    trimStartSec,
    trimEndSec: trimEndSec !== null && trimEndSec <= trimStartSec + 0.02 ? null : trimEndSec,
    loopBlendSec: clampFinite(rawCleanup.loopBlendSec, 0, 10, 0, 3),
    decimateEnabled: Boolean(rawCleanup.decimateEnabled),
    decimateRotationDeg: clampFinite(
      rawCleanup.decimateRotationDeg,
      0.01,
      5,
      DEFAULT_CLIP_CLEANUP_CONFIG.decimateRotationDeg,
      3,
    ),
    decimatePositionMm: clampFinite(
      rawCleanup.decimatePositionMm,
      0.05,
      25,
      DEFAULT_CLIP_CLEANUP_CONFIG.decimatePositionMm,
      2,
    ),
  };

  const hipsScale =
    typeof raw.hipsScale === 'number' && Number.isFinite(raw.hipsScale)
      ? Math.max(0.2, Math.min(3, Math.round(raw.hipsScale * 1000) / 1000))
      : 1;

  const rootYawDeg = clampFinite(raw.rootYawDeg, -180, 180, 0, 1);

  const rawAuto =
    raw.autoCleanup && typeof raw.autoCleanup === 'object' ? raw.autoCleanup : undefined;
  const rawCases =
    rawAuto?.cases && typeof rawAuto.cases === 'object' ? rawAuto.cases : undefined;
  const autoCleanup: AutoCleanupConfig = {
    enabled:
      rawAuto?.enabled !== undefined
        ? Boolean(rawAuto.enabled)
        : DEFAULT_AUTO_CLEANUP_CONFIG.enabled,
    cases: {
      case8Proportions:
        rawCases?.case8Proportions !== undefined ? Boolean(rawCases.case8Proportions) : true,
      case1FloorContact:
        rawCases?.case1FloorContact !== undefined ? Boolean(rawCases.case1FloorContact) : true,
      case2AntiSkate:
        rawCases?.case2AntiSkate !== undefined ? Boolean(rawCases.case2AntiSkate) : true,
      case5JointLimits:
        rawCases?.case5JointLimits !== undefined ? Boolean(rawCases.case5JointLimits) : true,
      case3SelfCollision:
        rawCases?.case3SelfCollision !== undefined ? Boolean(rawCases.case3SelfCollision) : true,
      case6Denoise:
        rawCases?.case6Denoise !== undefined ? Boolean(rawCases.case6Denoise) : true,
      case9LoopSeam:
        rawCases?.case9LoopSeam !== undefined ? Boolean(rawCases.case9LoopSeam) : true,
      floorRecheck:
        rawCases?.floorRecheck !== undefined ? Boolean(rawCases.floorRecheck) : true,
      case4SpringBones:
        rawCases?.case4SpringBones !== undefined ? Boolean(rawCases.case4SpringBones) : true,
      case7Balance:
        rawCases?.case7Balance !== undefined ? Boolean(rawCases.case7Balance) : true,
    },
    loopMode:
      rawAuto?.loopMode === 'force' || rawAuto?.loopMode === 'off' ? rawAuto.loopMode : 'auto',
  };

  const rawSeq = raw.poseSequence;
  const poseSequence: PoseSequenceOptions = {
    interpolation:
      rawSeq?.interpolation === 'smoothstep' || rawSeq?.interpolation === 'linear'
        ? rawSeq.interpolation
        : 'spline',
    overlapSec: clampFinite(
      rawSeq?.overlapSec,
      0,
      0.25,
      DEFAULT_POSE_SEQUENCE_OPTIONS.overlapSec,
      3,
    ),
    breathing: clampFinite(
      rawSeq?.breathing,
      0,
      1,
      DEFAULT_POSE_SEQUENCE_OPTIONS.breathing,
      2,
    ),
    loopWrap: Boolean(rawSeq?.loopWrap),
  };

  return {
    version: 1,
    bypassRaw: Boolean(raw.bypassRaw),
    autoCleanup,
    boneMapOverrides: overrides,
    hipsScaleMode: raw.hipsScaleMode === 'manual' ? 'manual' : 'auto',
    hipsScale,
    rootYawDeg,
    centerOriginXZ: Boolean(raw.centerOriginXZ),
    inPlace: Boolean(raw.inPlace),
    floorClamp,
    grounding,
    denoise,
    hands,
    face,
    autoTPoseAlign: raw.autoTPoseAlign !== undefined ? Boolean(raw.autoTPoseAlign) : true,
    spineFoldMode:
      raw.spineFoldMode === 'always' || raw.spineFoldMode === 'never'
        ? raw.spineFoldMode
        : 'auto',
    limbRollOffsetsDeg: rollOffsets,
    poseTweaks,
    poseKeyframes,
    poseKeyframeMode: raw.poseKeyframeMode === 'sequence' ? 'sequence' : 'overlay',
    poseSequence,
    footPins,
    handTargets,
    cleanup,
  };
}

/**
 * Returns true if any non-default polish or retarget setting is active on the config.
 */
export function hasActivePolishEdits(config?: Partial<RetargetConfig> | null): boolean {
  if (!config) return false;
  const c = normalizeRetargetConfig(config);
  if (c.autoCleanup.enabled) return true;
  if (Math.abs(c.rootYawDeg) > 1e-3) return true;
  if (c.centerOriginXZ) return true;
  if (c.inPlace) return true;
  if (c.hipsScaleMode === 'manual' && Math.abs(c.hipsScale - 1) > 1e-3) return true;
  if (c.grounding.mode !== 'off' || Math.abs(c.grounding.footOffsetMm) > 1e-2) return true;
  if (c.denoise.enabled) return true;
  if (
    c.hands.leftPreset !== 'original' ||
    c.hands.rightPreset !== 'original' ||
    c.hands.windows.some((w) => w.enabled)
  ) {
    return true;
  }
  if (c.face.autoBlink || c.face.expressions.some((e) => e.enabled && e.peakWeight > 1e-3)) {
    return true;
  }
  if (c.poseTweaks.some((t) => t.enabled)) return true;
  if (c.poseKeyframes.some((k) => k.enabled && k.strength > 1e-3)) return true;
  if (c.footPins.some((p) => p.enabled)) return true;
  if (c.handTargets.some((t) => t.enabled && t.strength > 1e-3)) return true;
  if (
    c.cleanup.trimStartSec > 1e-3 ||
    c.cleanup.trimEndSec !== null ||
    c.cleanup.loopBlendSec > 1e-3 ||
    c.cleanup.decimateEnabled
  ) {
    return true;
  }
  if (Object.keys(c.limbRollOffsetsDeg).length > 0) return true;
  if (Object.keys(c.boneMapOverrides).length > 0) return true;
  if (!c.autoTPoseAlign || c.spineFoldMode !== 'auto') return true;
  return false;
}

export interface TargetVrmRetargetHints {
  hasUpperChest: boolean;
  restHipsY?: number | null;
  restSoleBaseline?: {
    leftFootOffset: number;
    rightFootOffset: number;
    leftToesOffset: number;
    rightToesOffset: number;
  } | null;
  /** Optional target VRM normalized bone local rest translations for avatar-aware FK grounding. */
  restBoneTranslations?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
  /** Optional fitted per-bone body capsules & SpringBone audit from Avatar Geometry Profiler. */
  geometryProfile?: AvatarGeometryProfile | null;
}

export interface RetargetedBoneNode {
  vrmBone: VrmHumanBoneName;
  parentVrmBone: VrmHumanBoneName | null;
  childrenVrmBones: VrmHumanBoneName[];
  restTranslation: [number, number, number];
  /** Optional per-bone sparse timestamps when keyframe decimation is enabled. */
  times?: Float32Array;
  /** Flat quaternion values [x, y, z, w, ...] for each keyframe (length = keyCount * 4). */
  rotations: Float32Array;
}

export interface RetargetedExpressionTrack {
  name: string;
  /** Optional sparse timestamps when keyframe decimation is enabled. */
  times?: Float32Array;
  /** Scalar expression weights in [0, 1]. */
  values: Float32Array;
}

export interface RetargetedMotion {
  name: string;
  /** Dense timeline timestamps after trimming (used as fallback when per-bone times are omitted). */
  times: Float32Array;
  /** Optional sparse timestamps for hips translation when decimated. */
  hipsTimes?: Float32Array;
  duration: number;
  sourceDuration: number;
  frameCount: number;
  sourceHipsHeight: number;
  restHipsHeight: number;
  appliedHipsScale: number;
  appliedRootYawDeg: number;
  centerOriginApplied: boolean;
  foldedUpperChest: boolean;
  aPoseAlignedBones: VrmHumanBoneName[];
  groundingMode: GroundingMode;
  floorClampOffsetY: number;
  groundingOffsetY: number;
  groundingDriftRemovedY: number;
  inPlaceApplied: boolean;
  denoiseApplied: boolean;
  spikesRemoved: number;
  synthesizedFingerBones: number;
  expressionCount: number;
  bypassRaw: boolean;
  trimmed: boolean;
  loopBlendSec: number;
  activePoseTweaks: number;
  activePoseKeyframes: number;
  activeFootPins: number;
  activeHandTargets: number;
  compression: RetargetCompressionStats;
  /** Flat world positions [x, y, z, ...] for hips (length = hipsKeyCount * 3). */
  hipsPositions: Float32Array;
  bones: RetargetedBoneNode[];
  expressions: RetargetedExpressionTrack[];
  mappingReport: RigMappingReport;
  config: RetargetConfig;
  warnings: string[];
  /** Structured report from the non-destructive Automatic Animation Cleanup Pipeline. */
  autoCleanupReport?: AutoCleanupReport | null;
}

export interface ClipDiagnosticIssue {
  id: string;
  severity: 'error' | 'warn' | 'info';
  label: string;
  detail: string;
}

export interface ClipDiagnosticsReport {
  clipId?: string;
  name: string;
  format: string;
  duration: number;
  frameCount: number;
  fpsEstimate: number;
  evaluatedAs: 'raw' | 'polished';
  /** Median hips forward azimuth relative to VRM front (+Z) in degrees [-180, 180]. */
  facingAngleDeg: number;
  isBackwards: boolean;
  minSoleClearanceM: number;
  medianSoleClearanceM: number;
  maxSoleClearanceM: number;
  floatingFrameRatio: number;
  sinkingFrameRatio: number;
  verticalDriftM: number;
  footSkateScore: number;
  peakAngularSpeedDegPerFrame: number;
  spikeCount: number;
  spikes: Array<{ bone: VrmHumanBoneName; timeSec: number; degPerFrame: number }>;
  loopSeam: {
    maxBoneAngleDeg: number;
    hipsGapM: number;
  };
  hasFingers: boolean;
  fingerBoneCount: number;
  hasExpressions: boolean;
  expressionCount: number;
  issues: ClipDiagnosticIssue[];
  recommendedPatch: Partial<RetargetConfig>;
  hasRecommendedFixes: boolean;
}

export interface AnimationRetargetSummary {
  clipId: string;
  name: string;
  format: string;
  isNativeVrm: boolean;
  sourceBones: string[];
  availableVrmBones: readonly VrmHumanBoneName[];
  mappingReport: RigMappingReport;
  config: RetargetConfig;
  applied: {
    appliedHipsScale: number;
    appliedRootYawDeg: number;
    centerOriginApplied: boolean;
    sourceHipsHeight: number;
    restHipsHeight: number;
    foldedUpperChest: boolean;
    aPoseAlignedBones: VrmHumanBoneName[];
    groundingMode: GroundingMode;
    floorClampOffsetY: number;
    groundingOffsetY: number;
    groundingDriftRemovedY: number;
    inPlaceApplied: boolean;
    denoiseApplied: boolean;
    spikesRemoved: number;
    synthesizedFingerBones: number;
    expressionCount: number;
    bypassRaw: boolean;
    frameCount: number;
    duration: number;
    sourceDuration: number;
    trimmed: boolean;
    loopBlendSec: number;
    activePoseTweaks: number;
    activePoseKeyframes: number;
    activeFootPins: number;
    activeHandTargets: number;
    compression: RetargetCompressionStats;
    warnings: string[];
  } | null;
  autoCleanupReport?: AutoCleanupReport | null;
}
