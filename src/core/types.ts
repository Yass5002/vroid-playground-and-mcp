export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ViewportSize {
  width: number;
  height: number;
  dpr: number;
}

export type ThemeMode = 'light' | 'dark';

export type CanvasMode = 'inspect' | 'studio';

export type DisplayUnit = 'm' | 'cm' | 'mm';

export type CameraPreset = 'front' | 'side' | 'top' | 'perspective' | 'face';

export type CameraProjection = 'perspective' | 'orthographic';

export type ScreenshotPass = 'beauty' | 'wireframe' | 'normals' | 'skeleton' | 'clearance';

export interface InspectSettings {
  canvasMode: CanvasMode;
  studioColor: string;
  studioGloss: number;
  showGrid: boolean;
  gridSizeM: number;
  unit: DisplayUnit;
  showBoneMarkers: boolean;
  showHeightRuler: boolean;
  showMeasurements: boolean;
  showHud: boolean;
  wireframe: boolean;
}

export interface ModelWeightWarning {
  severity: 'amber' | 'red';
  headline: string;
  reasons: string[];
}

export type ModelIssueId =
  | 'floor-contact'
  | 'origin-offset'
  | 'unit-scale'
  | 'rig-bones'
  | 'metadata';

export type ModelIssueSeverity = 'error' | 'warning' | 'info';

export interface ModelHealthIssue {
  id: ModelIssueId;
  severity: ModelIssueSeverity;
  title: string;
  detail: string;
  fixable: boolean;
}

export interface VrmRepairPatch {
  /** World-space Y shift in meters (+ lifts up, - lowers down). */
  offsetY: number;
  /** World-space X shift in meters. */
  offsetX: number;
  /** World-space Z shift in meters. */
  offsetZ: number;
  /** Uniform scale multiplier (1 = unchanged). */
  scale: number;
}

export interface ModelHealthSummary {
  problemCount: number;
  fixableCount: number;
  soleMinYM: number;
}

export interface ModelHealthReport {
  modelId: string;
  vrmVersion: '0.x' | '1.0';
  soleMinYM: number;
  meshMinYM: number;
  originCenterXM: number;
  originCenterZM: number;
  heightM: number;
  /** Suggested repair values computed strictly from raw measured geometry. */
  suggestedPatch: VrmRepairPatch;
  issues: ModelHealthIssue[];
  /** Number of warning + error issues (excluding purely informational notes). */
  problemCount: number;
  /** Number of fixable geometry/origin/scale issues. */
  fixableCount: number;
}

export const IDENTITY_VRM_REPAIR_PATCH: VrmRepairPatch = {
  offsetX: 0,
  offsetY: 0,
  offsetZ: 0,
  scale: 1,
};

export type TransformMode = 'view' | 'translate' | 'rotate' | 'scale';

export type DprPreset = 'auto' | 1 | 1.5 | 2;

export type SheetTab = 'model' | 'scene' | 'look' | 'animation' | 'settings';

export type LookParameterSection =
  | 'wardrobe'
  | 'expressions'
  | 'springBones'
  | 'lookAt'
  | 'materials'
  | 'lighting';

export const WARDROBE_CATEGORIES = [
  'hair',
  'clothing',
  'accessories',
  'face',
  'body',
  'other',
] as const;

export type WardrobeCategory = (typeof WARDROBE_CATEGORIES)[number];

export type WardrobePickLevel = 'mesh' | 'material' | 'piece';

export interface WardrobeGltfRef {
  nodeIndex: number;
  meshIndex: number;
  primitiveIndex: number;
  materialIndex: number | null;
}

export interface WardrobeItem {
  id: string;
  /** Stable slug used for Look Parameter IDs (`wardrobe.<key>.visible`). */
  key: string;
  /** Parent mesh object group ID (`group_mesh_<meshIndex>`). */
  groupId: string;
  label: string;
  meshName: string;
  materialName: string;
  category: WardrobeCategory;
  visible: boolean;
  /** True when some (but not all) disconnected 3D islands inside this primitive are hidden. */
  partiallyHidden: boolean;
  hiddenPieceCount: number;
  triangleCount: number;
  rigged: boolean;
  gltfRef: WardrobeGltfRef;
  canSplit: boolean;
  shellCount: number;
  isSplit: boolean;
  parentId?: string;
  shellIndex?: number;
  isSmallDetailsGroup?: boolean;
}

export interface WardrobeMeshGroup {
  id: string;
  label: string;
  meshName: string;
  meshIndex: number;
  nodeIndex: number;
  itemIds: string[];
  materialCount: number;
  triangleCount: number;
  rigged: boolean;
  visibility: 'visible' | 'hidden' | 'partial';
  /** Auto-expand single giant VRoid-style merged container meshes; keep multi-material Booth objects collapsed. */
  autoExpand: boolean;
  /** True for base anatomy (Face/Body) so wearables sort first cleanly without fake categories. */
  isBaseAnatomy: boolean;
}

export interface WardrobeHiddenPiece {
  id: string;
  parentItemId: string;
  groupId: string;
  label: string;
  triangleCount: number;
  rigged: boolean;
}

export interface WardrobePickedTarget {
  id: string;
  label: string;
  level: WardrobePickLevel;
  materialCount: number;
  triangleCount: number;
  rigged: boolean;
}

export interface WardrobeState {
  groups: WardrobeMeshGroup[];
  items: WardrobeItem[];
  hiddenPieces: WardrobeHiddenPiece[];
  soloIds: string[] | null;
  soloItemId: string | null;
  hiddenCount: number;
  strippedTriangles: number;
  totalTriangles: number;
  canUndo: boolean;
  splitPrimitiveIds: string[];
}

export interface LookParameterDescriptor {
  id: string;
  section: LookParameterSection;
  group?: string;
  groupLabel?: string;
  label: string;
  type: 'number' | 'boolean';
  value: number | boolean;
  defaultValue: number | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  changed: boolean;
}

export interface SpringBoneMotionSample {
  jointCount: number;
  tipChecksum: number;
  avgDisplacement: number;
}

export interface LookState {
  sections: LookParameterSection[];
  parameters: LookParameterDescriptor[];
  changedCount: number;
  changedIds: string[];
  springBoneMotion?: SpringBoneMotionSample;
}

export interface ParameterPresetRecord {
  id: string;
  name: string;
  values: Record<string, number | boolean>;
  createdAt: number;
  updatedAt: number;
}

export interface PresetApplySummary {
  presetId?: string;
  presetName: string;
  applied: string[];
  skipped: string[];
}

export interface VrmFileMetadata {
  specVersion: '0.x' | '1.0';
  name?: string;
  version?: string;
  authors?: string[];
  copyright?: string;
  contact?: string;
  references?: string[];
  licenseName?: string;
  licenseUrl?: string;
  otherLicenseUrl?: string;
  otherPermissionUrl?: string;
  thirdPartyLicenses?: string;
  avatarPermission?: string;
  commercialUsage?: string;
  violentUsage?: string;
  sexualUsage?: string;
  politicalOrReligiousUsage?: string;
  antisocialOrHateUsage?: string;
  creditNotation?: string;
  redistribution?: string;
  modification?: string;
}

export interface AvatarTransform {
  position: Vec3;
  rotationDeg: Vec3;
  scale: number;
}

export interface LoadedModelInfo {
  id: string;
  fileName: string;
  title: string;
  vrmVersion: '0.x' | '1.0';
  source: 'file' | 'sample' | 'cache' | 'url';
  sizeBytes: number;
  triangleCount: number;
  meshCount: number;
  boneCount: number;
  springBoneCount: number;
  materialCount: number;
  drawCalls: number;
  textureMemoryBytes: number;
  height: number;
  meta?: VrmFileMetadata;
  thumbnailDataUrl?: string;
  health?: ModelHealthReport;
}

export interface ModelLibraryItem {
  id: string;
  name: string;
  fileName: string;
  sizeBytes: number;
  vrmVersion: '0.x' | '1.0';
  source: 'file' | 'sample' | 'cache' | 'url';
  triangleCount: number;
  meshCount: number;
  boneCount: number;
  springBoneCount?: number;
  materialCount?: number;
  drawCalls?: number;
  textureMemoryBytes?: number;
  height: number;
  addedAt: number;
  active: boolean;
  meta?: VrmFileMetadata;
  thumbnailDataUrl?: string;
  healthSummary?: ModelHealthSummary;
}

export interface LibraryStats {
  modelCount: number;
  modelBytes: number;
  animationCount: number;
  animationBytes: number;
  totalBytes: number;
}

export type AnimationFormat = 'vrma' | 'glb' | 'json' | 'fbx';

export interface LoadedAnimationClipInfo {
  id: string;
  name: string;
  fileName: string;
  format: AnimationFormat;
  sizeBytes: number;
  duration: number;
  trackCount: number;
  boneCount: number;
  expressionCount: number;
  warnings: string[];
  compatible?: boolean;
  retargetable?: boolean;
  polished?: boolean;
  rigProfile?: string;
  retargetConfig?: import('./retarget/types').RetargetConfig;
  mappingSummary?: {
    matchedCount: number;
    unmappedCount: number;
    missingCore: string[];
    missingOptionalCount: number;
  };
}

export interface ActiveAnimationLayer {
  clipId: string;
  name: string;
  weight: number;
  additive: boolean;
  timeSec: number;
}

export interface AnimationState {
  activeClipId: string | null;
  activeClipName: string | null;
  isRestPose: boolean;
  playing: boolean;
  timeSec: number;
  duration: number;
  speed: number;
  loop: boolean;
  clips: LoadedAnimationClipInfo[];
  layers: ActiveAnimationLayer[];
  compatibilityMessage: string | null;
}

export interface BackdropMetrics {
  /** Mean WCAG relative luminance (0..1) behind the sampled region. */
  meanLuma: number;
  /** Low-percentile relative luminance (darkest region behind sheet). */
  lowLuma: number;
  /** High-percentile relative luminance (brightest region behind sheet). */
  highLuma: number;
  /** Visual complexity / edge + variance score (0..1). */
  busyness: number;
}

export interface CameraState {
  position: Vec3;
  target: Vec3;
  fov: number;
  distance: number;
  aspect: number;
  near: number;
  far: number;
  projection: CameraProjection;
  preset: CameraPreset | 'custom';
  orthoHalfHeight?: number;
}

export interface TimeState {
  paused: boolean;
  fixedDt: number;
  frameCount: number;
  simTimeSec: number;
  springBoneCount: number;
}

export interface PerformanceStats {
  fps: number;
  frameMs: number;
  dpr: number;
  isSoftwareGl: boolean;
}

export interface LoadStatus {
  phase: 'idle' | 'downloading' | 'parsing' | 'error';
  label?: string;
  progress?: number | null;
  error?: string;
  canFallbackToPicker?: boolean;
  targetModelId?: string | null;
  sourceAction?: 'file' | 'sample' | 'model' | 'url';
}

export interface PoseBoneTelemetry {
  markerId?: number;
  position: Vec3;
  rotationDeg?: Vec3;
  /** Canonical VRM 1.0 normalized local bone Euler XYZ angles in degrees. */
  localRotationDeg?: Vec3;
}

export interface PoseMarkerSummary {
  id: number;
  bone: string;
  label: string;
  position: Vec3;
  floorClearanceM?: number;
  clipped?: boolean;
}

export interface FaceLandmarksTelemetry {
  headBone: Vec3;
  eyesCenter: Vec3;
  mouth: Vec3;
  chin: Vec3;
  faceForward: Vec3;
  faceUp: Vec3;
  faceRight: Vec3;
  source: 'eyes-derived' | 'jaw-derived' | 'head-estimated';
}

export interface HandToTargetMetric {
  palmDistanceM: number;
  fingertipsDistanceM: number;
  palmOffsetInFaceFrame: { right: number; up: number; forward: number };
  fingertipsOffsetInFaceFrame: { right: number; up: number; forward: number };
  palmFacingMouthDot: number;
  palmFacingMouthAngleDeg: number;
  palmFacingCameraDot: number;
  palmDotFaceForward: number;
}

export interface HandToBodyMetric {
  torsoClearanceM: number | null;
  hipClearanceM: number | null;
  nearestBone: string | null;
  nearestDistanceM: number | null;
}

export interface HandPoseTelemetry {
  wrist: Vec3;
  palmCenter: Vec3;
  fingertips: Vec3;
  palmNormal: Vec3;
  fingerDirection: Vec3;
  thumbDirection: Vec3;
  toMouth: HandToTargetMetric | null;
  toBody?: HandToBodyMetric | null;
}

export interface FootClearanceTelemetry {
  leftFootY: number | null;
  rightFootY: number | null;
  leftToesY: number | null;
  rightToesY: number | null;
  minJointY: number | null;
  minSoleClearanceM: number | null;
  leftSoleClearanceM: number | null;
  rightSoleClearanceM: number | null;
}

export interface PoseTelemetry {
  modelId: string;
  modelName: string;
  vrmVersion: '0.x' | '1.0';
  activeClipId: string | null;
  activeClipName: string | null;
  timeSec: number;
  duration: number;
  face: FaceLandmarksTelemetry | null;
  hands: {
    left: HandPoseTelemetry | null;
    right: HandPoseTelemetry | null;
  };
  feet: FootClearanceTelemetry;
  bones: Record<string, PoseBoneTelemetry>;
  markers?: PoseMarkerSummary[];
  activeExpressions: Record<string, number>;
}

export interface BatchPoseTelemetry {
  samples: PoseTelemetry[];
}

export const POSE_SCULPT_PRESET_IDS = [
  'stand',
  'sit',
  'crouch',
  'kneel',
  'heartHands',
  'prayerHands',
  'talkingOpen',
  'waveRight',
  'tPose',
] as const;

export type PoseSculptPresetId = (typeof POSE_SCULPT_PRESET_IDS)[number];

export type PoseSculptMode = 'ik' | 'fk';
export type PoseSculptGizmoMode = 'translate' | 'rotate';
export type PoseSculptGizmoSpace = 'world' | 'local';

export interface PoseSculptAids {
  floorLock: boolean;
  showCom: boolean;
  autoBalance: boolean;
  symmetry: boolean;
  showTrail: boolean;
  showGhost: boolean;
  /** 0 = Cascadeur full-body follow, 1 = stiff isolated limbs. */
  chainStiffness: number;
}

export const DEFAULT_POSE_SCULPT_AIDS: PoseSculptAids = {
  floorLock: true,
  showCom: true,
  autoBalance: false,
  symmetry: false,
  showTrail: true,
  showGhost: false,
  chainStiffness: 0.28,
};

export interface PoseSculptKeyframeSummary {
  id: string;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  mask: import('./retarget/types').PoseKeyframeMask;
  label?: string;
}

export interface PoseSculptState {
  active: boolean;
  clipId: string | null;
  clipName: string | null;
  isScratchClip: boolean;
  playing: boolean;
  timeSec: number;
  duration: number;
  mask: import('./retarget/types').PoseKeyframeMask;
  mode: PoseSculptMode;
  gizmoMode: PoseSculptGizmoMode;
  gizmoSpace: PoseSculptGizmoSpace;
  selectedHandle: import('./retarget/pbikSolver').PbikHandleId | null;
  selectedBone: import('./retarget/types').VrmHumanBoneName | null;
  pins: import('./retarget/pbikSolver').PbikPinMap;
  aids: PoseSculptAids;
  hipsPos: [number, number, number];
  hipsRestPos: [number, number, number];
  hipsDelta: [number, number, number];
  /** Live world-space positions (meters) of all 7 PBIK effectors (`+X` avatar left, `+Y` up, `+Z` forward). */
  effectorPositions: Partial<Record<import('./retarget/pbikSolver').PbikEffectorId, [number, number, number]>>;
  /** Live world-space positions (meters) of all 4 knee/elbow pole hints. */
  polePositions: Partial<Record<import('./retarget/pbikSolver').PbikPoleId, [number, number, number]>>;
  /** Ankle-to-sole vertical floor clearance offsets in meters. */
  soleOffsets: { left: number; right: number };
  /** Keyframe blending mode on the active clip ('sequence' = smooth pose-to-pose, 'overlay' = windowed blend). */
  poseKeyframeMode: import('./retarget/types').PoseKeyframeBlendMode;
  com: import('./retarget/pbikSolver').PbikComReport | null;
  canUndo: boolean;
  canRedo: boolean;
  keyframes: PoseSculptKeyframeSummary[];
  /** Avatar-proportional rig metrics for scale-independent `space: "rig"` authoring. */
  rigMetrics: RigMetrics | null;
  bones: Partial<Record<import('./retarget/types').VrmHumanBoneName, [number, number, number]>>;
  modifiedBones: import('./retarget/types').VrmHumanBoneName[];
  presentBones: import('./retarget/types').VrmHumanBoneName[];
}

export interface RigMetrics {
  /** Total standing height in meters (sole to crown). */
  heightM: number;
  /** Standing rest hips Y in meters. */
  hipsRestY: number;
  /** Standing rest chest Y in meters. */
  chestRestY: number;
  /** Standing rest head Y in meters. */
  headRestY: number;
  /** Half-wingspan (center-to-hand horizontal reach in T-pose) in meters. */
  armSpanHalfM: number;
  /** Ankle-to-sole vertical floor offsets in meters. */
  soleOffsetM: { left: number; right: number };
  /** Standing hips height as a fraction of total height (hipsRestY / heightM). */
  hipsHeightRatio: number;
  /** Canonical avatar coordinate axes (+X left, +Y up, +Z forward). */
  axes: { left: '+X'; up: '+Y'; forward: '+Z' };
}

export interface VrmaExportStats {
  duration: number;
  boneCount: number;
  expressionCount: number;
  mergedLayerCount: number;
  mergedLayerNames: string[];
  includedLookExpressions: number;
  rawKeyframes: number;
  optimizedKeyframes: number;
  reductionPercent: number;
  decimated: boolean;
  loopBlendedSec: number;
  trimmed: boolean;
}

export type ReferenceMediaKind = 'video' | 'image';
export type ReferenceMediaMode = 'pip' | 'split' | 'ghost';
export type ReferencePipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ReferenceMediaState {
  kind: ReferenceMediaKind;
  name: string;
  sourceUrl: string;
  isObjectUrl: boolean;
  durationSec: number | null;
  naturalWidth: number | null;
  naturalHeight: number | null;
  visible: boolean;
  mode: ReferenceMediaMode;
  opacity: number;
  pipCorner: ReferencePipCorner;
  pipScale: number;
  pipHeightRatio: number | null;
  pipX: number | null;
  pipY: number | null;
  pipOpacity: number;
  zoom: number;
  panX: number;
  panY: number;
  mirror: boolean;
  syncEnabled: boolean;
  offsetSec: number;
  muted: boolean;
  currentTimeSec: number;
}

export type ReferenceMediaPatch = Partial<
  Pick<
    ReferenceMediaState,
    | 'visible'
    | 'mode'
    | 'opacity'
    | 'pipCorner'
    | 'pipScale'
    | 'pipHeightRatio'
    | 'pipX'
    | 'pipY'
    | 'pipOpacity'
    | 'zoom'
    | 'panX'
    | 'panY'
    | 'mirror'
    | 'syncEnabled'
    | 'offsetSec'
    | 'muted'
    | 'durationSec'
    | 'naturalWidth'
    | 'naturalHeight'
    | 'currentTimeSec'
  >
>;

export interface ReferenceMediaSummary {
  kind: ReferenceMediaKind;
  name: string;
  durationSec: number | null;
  naturalWidth: number | null;
  naturalHeight: number | null;
  visible: boolean;
  mode: ReferenceMediaMode;
  opacity: number;
  pipCorner: ReferencePipCorner;
  pipScale: number;
  pipHeightRatio: number | null;
  pipX: number | null;
  pipY: number | null;
  pipOpacity: number;
  zoom: number;
  panX: number;
  panY: number;
  mirror: boolean;
  syncEnabled: boolean;
  offsetSec: number;
  muted: boolean;
  currentTimeSec: number;
}

export interface SceneState {
  contractVersion: string;
  activeModelId: string | null;
  model: LoadedModelInfo | null;
  models: ModelLibraryItem[];
  library: LibraryStats;
  avatar: AvatarTransform;
  camera: CameraState;
  time: TimeState;
  animation: AnimationState;
  look: LookState;
  wardrobe: WardrobeState;
  presets: ParameterPresetRecord[];
  reference: ReferenceMediaSummary | null;
  poseSculpt: PoseSculptState;
  sceneObjects: import('./sceneObjects/types').SceneObjectsState;
  viewport: ViewportSize;
  theme: ThemeMode;
  inspect: InspectSettings;
  loadStatus: LoadStatus;
}

export interface ScreenshotResult {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
  width: number;
  height: number;
  byteLength: number;
  pass?: ScreenshotPass;
}

export type BridgeConnectionStatus =
  | 'unavailable'
  | 'connecting'
  | 'pairing_required'
  | 'paired'
  | 'ai_connected';

export const DEFAULT_AVATAR_TRANSFORM: AvatarTransform = {
  position: { x: 0, y: 0, z: 0 },
  rotationDeg: { x: 0, y: 0, z: 0 },
  scale: 1,
};

export const EMPTY_LIBRARY_STATS: LibraryStats = {
  modelCount: 0,
  modelBytes: 0,
  animationCount: 0,
  animationBytes: 0,
  totalBytes: 0,
};

export const EMPTY_ANIMATION_STATE: AnimationState = {
  activeClipId: null,
  activeClipName: null,
  isRestPose: true,
  playing: false,
  timeSec: 0,
  duration: 0,
  speed: 1,
  loop: true,
  clips: [],
  layers: [],
  compatibilityMessage: null,
};

export const EMPTY_LOOK_STATE: LookState = {
  sections: [],
  parameters: [],
  changedCount: 0,
  changedIds: [],
};

export const EMPTY_WARDROBE_STATE: WardrobeState = {
  groups: [],
  items: [],
  hiddenPieces: [],
  soloIds: null,
  soloItemId: null,
  hiddenCount: 0,
  strippedTriangles: 0,
  totalTriangles: 0,
  canUndo: false,
  splitPrimitiveIds: [],
};

export const EMPTY_POSE_SCULPT_STATE: PoseSculptState = {
  active: false,
  clipId: null,
  clipName: null,
  isScratchClip: false,
  playing: false,
  timeSec: 0,
  duration: 0,
  mask: 'fullBody',
  mode: 'ik',
  gizmoMode: 'translate',
  gizmoSpace: 'world',
  selectedHandle: null,
  selectedBone: null,
  pins: {
    hips: false,
    chest: false,
    head: false,
    leftHand: false,
    rightHand: false,
    leftFoot: true,
    rightFoot: true,
  },
  aids: { ...DEFAULT_POSE_SCULPT_AIDS },
  hipsPos: [0, 0.9, 0],
  hipsRestPos: [0, 0.9, 0],
  hipsDelta: [0, 0, 0],
  effectorPositions: {},
  polePositions: {},
  soleOffsets: { left: 0.08, right: 0.08 },
  poseKeyframeMode: 'overlay',
  com: null,
  canUndo: false,
  canRedo: false,
  keyframes: [],
  rigMetrics: null,
  bones: {},
  modifiedBones: [],
  presentBones: [],
};

export const APP_META = {
  name: 'VRM Playground',
  shortName: 'VRM Bench',
} as const;
