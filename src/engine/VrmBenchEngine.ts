import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { VRMLookAtQuaternionProxy } from '@pixiv/three-vrm-animation';
import {
  analyzeMotionClip,
  buildCase4Report,
  buildPbikSkeletonSpecFromVrm,
  computePbikComReport,
  DEFAULT_AVATAR_TRANSFORM,
  DEFAULT_INSPECT_SETTINGS,
  DEFAULT_PBIK_PINS,
  DEFAULT_POSE_SCULPT_AIDS,
  DEFAULT_RETARGET_CONFIG,
  detachSpringBoneGuard,
  EMPTY_ANIMATION_STATE,
  EMPTY_POSE_SCULPT_STATE,
  getBonesForPoseMask,
  getHandPresetCanonicalEulers,
  getMirroredBoneName,
  hasActivePolishEdits,
  isVrmRepairPatchNoop,
  jsonTimelineToSourceMotion,
  mirrorCanonicalEulerDeg,
  normalizeRetargetConfig,
  parseJsonTimeline,
  PBIK_EFFECTOR_IDS,
  PBIK_POLE_IDS,
  profileVrmAvatar,
  RetargetPipelineError,
  retargetSourceMotion,
  solvePbikFullBody,
  syncSpringBoneGuard,
  VRM_HUMAN_BONE_NAMES,
  type ActiveAnimationLayer,
  type ActiveHandPresetId,
  type AnimationRetargetSummary,
  type AnimationState,
  type AvatarGeometryProfile,
  type AvatarTransform,
  type BackdropMetrics,
  type BatchPoseTelemetry,
  type CameraPreset,
  type CameraProjection,
  type CameraState,
  type ClipDiagnosticsReport,
  type DprPreset,
  type ExpressionTrackWindow,
  type FootPinConstraint,
  type InspectSettings,
  type LoadedAnimationClipInfo,
  type LoadedModelInfo,
  type LookParameterSection,
  type LookState,
  type ModelHealthReport,
  type PbikComReport,
  type PbikEffectorId,
  type PbikEffectorTarget,
  type PbikHandleId,
  type PbikPinMap,
  type PbikPoleId,
  type PbikSkeletonSpec,
  type PerformanceStats,
  type PoseKeyframe,
  type PoseKeyframeBlendMode,
  type PoseKeyframeMask,
  type PoseSculptAids,
  type PoseSculptGizmoMode,
  type PoseSculptGizmoSpace,
  type PoseSculptKeyframeSummary,
  type PoseSculptMode,
  type PoseSculptPresetId,
  type PoseSculptState,
  type PoseSequenceInterpolation,
  type PoseTelemetry,
  type PoseTweakEase,
  type ReferenceMediaState,
  type RetargetConfig,
  type RigMetrics,
  type ScreenshotPass,
  type ScreenshotResult,
  type ThemeMode,
  type TimeState,
  type TransformMode,
  type Vec3,
  type ViewportSize,
  type VrmaExportStats,
  type VrmHumanBoneName,
  type VrmRepairPatch,
  type WardrobeCategory,
  type WardrobePickedTarget,
  type WardrobePickLevel,
  type WardrobeState,
  type PrimitiveKeepSpec,
} from '../core';
import {
  bindAnimationSourceToVrm,
  exportAnimationSourceToVrmaBinary,
  extractTargetVrmRetargetHints,
  parseAnimationSource,
  type ParsedAnimationSource,
} from './animationLoader';
import { drawInspectOverlay2D } from './inspectOverlay';
import {
  createCompactOriginGizmo,
  createPrecisionRulerGrid,
  createVerticalHeightRuler,
  type CompactOriginGizmo,
  type PrecisionRulerGrid,
  type VerticalHeightRuler,
} from './inspectSceneHelpers';
import {
  computeKeyLightAngles,
  extractVrmMetadata,
  LookParameterController,
  measureModelDebugMetrics,
  type ParameterApplyError,
} from './lookParameters';
import {
  buildPoseSculptPresetBones,
  getPoseSculptFullBodyStarter,
} from './poseSculptPresets';
import { SculptRigOverlay, type GhostSkeletonFrame } from './sculptRigOverlay';
import {
  computePoseTelemetry,
  measureRestSoleBaseline,
  type RestSoleBaseline,
} from './poseTelemetry';
import { LiveWireframeController, renderSceneForPass } from './renderPasses';
import {
  clampPointAboveBlockingSurfaces,
  eulerDegToQuaternion,
  resolveSupportingSurfaceY,
  type SceneObjectAnchor,
  type SceneObjectAnimationTrack,
  type SceneObjectMaterialMode,
  type SceneObjectParentBinding,
  type SceneObjectRole,
  type SceneObjectsState,
  type SceneObjectSummary,
  type SceneProjectDocument,
  type Vec3Tuple,
} from '../core/sceneObjects';
import {
  SceneObjectManager,
  type AddSceneObjectOptions,
  type SceneObjectAvatarBridge,
} from './sceneObjects';
import { STUDIO_MARBLE_CONFIG, StudioRoom } from './studioRoom';
import {
  createSkinnedSoleGrounder,
  type SkinnedSoleGrounder,
} from './soleGrounder';
import { buildStudioPalette, clampStudioGloss, normalizeStudioColor } from './studioPalette';
import { analyzeVrmHealth } from './vrmHealthAnalyzer';
import { WardrobeController, type GltfParserAssociation } from './wardrobeController';

export type AxisViewDirection = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export interface EngineLifecycle {
  dispose(): void;
}

export interface ReferenceCompositeSource {
  element: HTMLVideoElement | HTMLImageElement;
  state: ReferenceMediaState;
}

export interface ViewportInset {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface EngineCallbacks {
  onTransformChange?: (transform: AvatarTransform) => void;
  onAnimationChange?: (state: AnimationState) => void;
  onLookChange?: (state: LookState) => void;
  onWardrobeChange?: (state: WardrobeState) => void;
  onWardrobePick?: (hit: { target: WardrobePickedTarget; shiftKey: boolean }) => void;
  onWardrobeHoverTarget?: (target: WardrobePickedTarget | null) => void;
  onPoseSculptChange?: (state: PoseSculptState) => void;
  onSceneObjectsChange?: (state: SceneObjectsState) => void;
  onCameraMetaChange?: (preset: CameraPreset | 'custom', projection: CameraProjection) => void;
  onPerfUpdate?: (stats: PerformanceStats) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

interface ClipRecord {
  id: string;
  info: LoadedAnimationClipInfo;
  source: ParsedAnimationSource;
  clip: THREE.AnimationClip | null;
  additiveClip?: THREE.AnimationClip | null;
}

interface LayerConfig {
  clipId: string;
  weight: number;
  additive: boolean;
}

interface LayerEntry extends LayerConfig {
  action: THREE.AnimationAction;
}

export interface BackdropProbeConfig {
  getRect: () => DOMRect | null;
  onSample: (metrics: BackdropMetrics) => void;
}

interface ThemeVisuals {
  background: number;
  fog: number;
  gridMajor: number;
  gridMinor: number;
  rulerLine: number;
  rulerAccent: number;
  shadowOpacity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyIntensity: number;
  envIntensity: number;
}

// Quiet dark blue-gray Inspect mode visuals — completely decoupled from UI Light/Dark toggle
// so white garments, dark hair, and silhouettes separate cleanly with zero cast shadows.
const INSPECT_VISUALS = {
  background: 0x2b3038,
  gridMajor: 0x525b6a,
  gridMinor: 0x444c59,
  gridCenter: 0x677284,
  rulerLine: 0x4fd1c5,
  rulerAccent: 0xffb547,
  hemiSky: 0xffffff,
  hemiGround: 0xdce0e6,
  hemiIntensity: 1.95,
  keyIntensity: 0.92,
  backFillIntensity: 0.62,
  envIntensity: 0.14,
} as const;

// Faithful studio calibration for both VRM MToon and glTF PBR (zero teal in 3D scene)
const THEME_VISUALS: Record<ThemeMode, ThemeVisuals> = {
  light: {
    background: 0xfcfcfc,
    fog: 0xfcfcfc,
    gridMajor: 0xd0d0d0,
    gridMinor: 0xe6e6e6,
    rulerLine: 0x5e5e5e,
    rulerAccent: 0x1c1c1c,
    shadowOpacity: 0.14,
    hemiSky: 0xffffff,
    hemiGround: 0xc2c6cc,
    hemiIntensity: 0.42,
    keyIntensity: 2.55,
    envIntensity: 0.18,
  },
  dark: {
    background: 0x191919,
    fog: 0x191919,
    gridMajor: 0x363636,
    gridMinor: 0x262626,
    rulerLine: 0x8c8c8c,
    rulerAccent: 0xd4d4d4,
    shadowOpacity: 0.3,
    hemiSky: 0xf7f9fc,
    hemiGround: 0x7a8086,
    hemiIntensity: 0.36,
    keyIntensity: 2.55,
    envIntensity: 0.16,
  },
};

// Precomputed sRGB byte (0..255) -> linear luminance lookup table for zero-cost backdrop sampling
const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const BACKDROP_SAMPLE_W = 16;
const BACKDROP_SAMPLE_H = 10;
const BACKDROP_SAMPLE_N = BACKDROP_SAMPLE_W * BACKDROP_SAMPLE_H;
const BACKDROP_SAMPLE_INTERVAL_MS = 220;

// Module-scoped scratch objects to avoid per-frame allocations in the render loop
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();
const _headPos = new THREE.Vector3();
const _goalPos = new THREE.Vector3();
const _goalTarget = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _spherical = new THREE.Spherical();
const _panRight = new THREE.Vector3();
const _panUp = new THREE.Vector3();

function detectSoftwareRendererFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
): boolean {
  try {
    const basicRenderer = String(gl.getParameter(gl.RENDERER) ?? '');
    if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(basicRenderer)) {
      return true;
    }
    // Only inspect WEBGL_debug_renderer_info when RENDERER is masked/generic (avoids Firefox deprecation warning where unnecessary)
    if (basicRenderer === 'WebKit WebGL' || basicRenderer === 'ANGLE' || basicRenderer.length === 0) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      }
    }
    return false;
  } catch {
    return false;
  }
}

function isCoarsePointerDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    Math.min(window.innerWidth, window.innerHeight) < 768
  );
}

function validateVrmBuffer(buffer: ArrayBuffer): void {
  if (buffer.byteLength < 12) {
    throw new Error('File is too small to be a valid VRM model.');
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  // 0x46546C67 === "glTF" (little-endian GLB header)
  const firstByte = view.getUint8(0);
  const isGlb = magic === 0x46546c67;
  const isJsonGltf = firstByte === 0x7b; // '{'
  if (!isGlb && !isJsonGltf) {
    throw new Error('Unrecognized file format. Please choose a valid .vrm file.');
  }
}

export class VrmBenchEngine implements EngineLifecycle {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D | null;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private cameraProjection: CameraProjection = 'perspective';
  private cameraPreset: CameraPreset | 'custom' = 'perspective';
  private orthoHalfHeight = 1.15;
  private goalOrthoHalfHeight = 1.15;
  private viewportInset: ViewportInset = { left: 0, right: 0, top: 0, bottom: 0 };

  private readonly controls: OrbitControls;
  private readonly transformControls: TransformControls;
  private readonly transformHelper: THREE.Object3D;

  private readonly envTexture: THREE.Texture;
  private readonly studioRoom: StudioRoom;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly backFillLight: THREE.DirectionalLight;
  private readonly shadowPlane: THREE.Mesh;
  private readonly shadowMat: THREE.ShadowMaterial;
  private readonly grid: PrecisionRulerGrid;
  private readonly originGizmo: CompactOriginGizmo;
  private readonly heightRuler: VerticalHeightRuler;
  private readonly liveWireframe = new LiveWireframeController();
  private readonly avatarRoot: THREE.Group;
  private readonly lookAtTargetObj: THREE.Object3D;
  private readonly lookController: LookParameterController;
  private readonly wardrobeController = new WardrobeController();
  private readonly sceneObjects = new SceneObjectManager();
  private wardrobePickMode = false;
  private wardrobePickLevel: WardrobePickLevel = 'mesh';
  private lastWardrobeHoverMs = 0;
  private lastWardrobeHoverId: string | null = null;
  private wardrobePickFlashTimer: number | null = null;
  private readonly gltfLoader: GLTFLoader;

  private currentVrm: VRM | null = null;
  private currentModelInfo: LoadedModelInfo | null = null;
  private restSoleBaseline: RestSoleBaseline | null = null;
  private soleGrounder: SkinnedSoleGrounder | null = null;
  private geometryProfile: AvatarGeometryProfile | null = null;
  private lastSpringGuardAdded: {
    addedBodyColliders: VrmHumanBoneName[];
    addedFloorCollider: boolean;
  } | null = null;
  private rawRestSoleBaseline: RestSoleBaseline | null = null;
  private rawModelHealth: ModelHealthReport | null = null;
  private repairPreviewPatch: VrmRepairPatch | null = null;
  private avatarWorldBounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  } | null = null;
  private currentTheme: ThemeMode;
  private inspectSettings: InspectSettings = { ...DEFAULT_INSPECT_SETTINGS };
  private dprPreset: DprPreset = 'auto';
  private transformMode: TransformMode = 'view';
  private isGizmoDragging = false;
  private referenceSourceProvider: (() => ReferenceCompositeSource | null) | null = null;

  // Smooth camera transition state
  private transitionActive = false;

  // Deterministic simulation time state (drives mixer + vrm.update including spring bones)
  private simPaused = false;
  private fixedDt = 1 / 60;
  private frameCount = 0;
  private simTimeSec = 0;

  // Model-independent animation library & playback/blending state
  private mixer: THREE.AnimationMixer | null = null;
  private readonly clips = new Map<string, ClipRecord>();
  private readonly layerConfigs = new Map<string, LayerConfig>();
  private readonly layers = new Map<string, LayerEntry>();
  private activeClipId: string | null = null;
  private activeAction: THREE.AnimationAction | null = null;
  private animPlaying = false;
  private resumeAnimOnModelLoad = false;
  private savedAnimTimeSec = 0;
  private animLoop = true;
  private animSpeed = 1;
  private compatibilityMessage: string | null = null;
  private clipSeq = 0;
  private lastAnimEmitMs = 0;

  // Full-Body PBIK Sculpt Studio session state (canonical VRM 1.0 XYZ Euler degrees + world hips)
  private readonly sculptOverlay: SculptRigOverlay;
  private sculptActive = false;
  private sculptClipId: string | null = null;
  private sculptIsScratchClip = false;
  private sculptTimeSec = 0;
  private sculptMask: PoseKeyframeMask = 'fullBody';
  private sculptMode: PoseSculptMode = 'ik';
  private sculptGizmoMode: PoseSculptGizmoMode = 'translate';
  private sculptGizmoSpace: PoseSculptGizmoSpace = 'world';
  private sculptSelectedHandle: PbikHandleId | null = 'hips';
  private sculptSelectedBone: VrmHumanBoneName | null = null;
  private sculptPins: PbikPinMap = { ...DEFAULT_PBIK_PINS };
  private sculptAids: PoseSculptAids = { ...DEFAULT_POSE_SCULPT_AIDS };
  private sculptSkeletonSpec: PbikSkeletonSpec | null = null;
  private sculptHipsRestPos: [number, number, number] = [0, 0.9, 0];
  private sculptHipsBasePos: [number, number, number] = [0, 0.9, 0];
  private sculptHipsCurrentPos: [number, number, number] = [0, 0.9, 0];
  private sculptPinnedAnchors: Partial<Record<PbikEffectorId, [number, number, number]>> = {};
  private sculptPoleTargets: Partial<Record<PbikPoleId, [number, number, number]>> = {};
  private sculptCom: PbikComReport | null = null;
  private sculptSnapshot: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  private sculptCurrent: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  private sculptPresentBones: VrmHumanBoneName[] = [];
  private sculptUndoStack: Array<{
    bones: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    hipsPos: [number, number, number];
    pins: PbikPinMap;
  }> = [];
  private sculptRedoStack: Array<{
    bones: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    hipsPos: [number, number, number];
    pins: PbikPinMap;
  }> = [];
  private sculptPrevTransformMode: TransformMode = 'view';
  private lastSculptDragEmitMs = 0;

  // Frame loop & software-WebGL pacing state
  private disposed = false;
  private frameId = 0;
  private lastTickMs = 0;
  private fpsWindowStart = 0;
  private fpsFrames = 0;
  private emaFrameMs = 16.6;
  private currentDpr = 1;

  // Lightweight throttled backdrop luminance sampler (mobile translucent sheet only)
  private backdropProbe: BackdropProbeConfig | null = null;
  private backdropCanvas: HTMLCanvasElement | null = null;
  private backdropCtx: CanvasRenderingContext2D | null = null;
  private readonly backdropLumaBuf = new Float32Array(BACKDROP_SAMPLE_N);
  private lastBackdropSampleMs = 0;
  private backdropForceSample = false;

  // Double-tap / double-click detection state
  private lastTapTime = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerDownTime = 0;
  private activePointerCount = 0;

  private readonly resizeObserver: ResizeObserver;
  private readonly boundResize: () => void;
  private readonly boundContextLost: (e: Event) => void;
  private readonly boundContextRestored: () => void;
  private readonly boundPointerDown: (e: PointerEvent) => void;
  private readonly boundPointerMove: (e: PointerEvent) => void;
  private readonly boundPointerLeave: () => void;
  private readonly boundPointerUp: (e: PointerEvent) => void;
  private readonly boundPointerCancel: () => void;

  constructor(
    container: HTMLElement,
    initialTheme: ThemeMode,
    callbacks: EngineCallbacks = {},
    initialInspectSettings?: Partial<InspectSettings>,
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.currentTheme = initialTheme;
    this.inspectSettings = {
      ...DEFAULT_INSPECT_SETTINGS,
      ...(initialInspectSettings ?? {}),
    };

    const visuals = THEME_VISUALS[initialTheme];
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      throw new Error('WEBGL_UNAVAILABLE');
    }

    this.isSoftwareGl = detectSoftwareRendererFromContext(this.renderer.getContext());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(width, height, false);

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('aria-label', 'VRM 3D Viewport');
    container.appendChild(canvas);

    // Dedicated crisp 2D canvas layered above WebGL for bone markers, rulers & measurements
    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.style.position = 'absolute';
    this.overlayCanvas.style.inset = '0';
    this.overlayCanvas.style.width = '100%';
    this.overlayCanvas.style.height = '100%';
    this.overlayCanvas.style.pointerEvents = 'none';
    this.overlayCanvas.style.display = 'block';
    this.overlayCanvas.setAttribute('aria-hidden', 'true');
    container.appendChild(this.overlayCanvas);
    this.overlayCtx = this.overlayCanvas.getContext('2d');

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(INSPECT_VISUALS.background);
    this.scene.fog = null;

    // Calibrated procedural studio environment for PBR metallic/eye reflections without blowing out skin/clothes
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = INSPECT_VISUALS.envIntensity;
    pmremGenerator.dispose();

    // Dual camera rig: Perspective (35 deg FOV) + synchronized Orthographic
    this.camera = new THREE.PerspectiveCamera(35, aspect, 0.05, 80);
    this.camera.position.set(0.85, 1.55, 3.25);

    this.orthoCamera = new THREE.OrthographicCamera(
      -this.orthoHalfHeight * aspect,
      this.orthoHalfHeight * aspect,
      this.orthoHalfHeight,
      -this.orthoHalfHeight,
      0.05,
      80,
    );
    this.orthoCamera.position.copy(this.camera.position);
    this.activeCamera = this.camera;

    // Neutral lighting rig (calibrated dynamically for Inspect flat light vs Studio white marble gallery light)
    const studioCfg = STUDIO_MARBLE_CONFIG;
    this.hemiLight = new THREE.HemisphereLight(
      INSPECT_VISUALS.hemiSky,
      INSPECT_VISUALS.hemiGround,
      INSPECT_VISUALS.hemiIntensity,
    );
    this.hemiLight.position.set(0, 8, 0);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(studioCfg.keyColor, studioCfg.keyIntensity);
    // Soft neutral front-3/4 overhead gallery skylight (white stays white, no burned-out detail)
    this.keyLight.position.set(1.15, 2.95, 2.85);
    this.keyLight.castShadow = false;
    const shadowSize = isCoarsePointerDevice() ? 1024 : 2048;
    this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 14;
    this.keyLight.shadow.camera.left = -2.1;
    this.keyLight.shadow.camera.right = 2.1;
    this.keyLight.shadow.camera.top = 2.6;
    this.keyLight.shadow.camera.bottom = -0.4;
    this.keyLight.shadow.radius = 6.5;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    this.backFillLight = new THREE.DirectionalLight(0xf4f7fc, INSPECT_VISUALS.backFillIntensity);
    this.backFillLight.position.set(-1.8, 2.0, -2.6);
    this.backFillLight.castShadow = false;
    this.scene.add(this.backFillLight);

    // Pure white Thassos marble gallery room (active exclusively in Studio mode)
    this.studioRoom = new StudioRoom(
      this.renderer,
      this.isSoftwareGl,
      isCoarsePointerDevice(),
      () => {
        if (this.inspectSettings.canvasMode === 'studio') {
          this.renderLiveFrame();
        }
      },
    );
    this.scene.add(this.studioRoom.group);
    this.scene.add(this.sceneObjects.root);

    // Precision 10cm/1m floor ruler grid, compact RGB origin gizmo, vertical height ruler & studio shadow catcher
    this.grid = createPrecisionRulerGrid(this.inspectSettings.gridSizeM);
    this.scene.add(this.grid.group);

    this.originGizmo = createCompactOriginGizmo(this.inspectSettings.gridSizeM * 0.5);
    this.scene.add(this.originGizmo.group);

    this.heightRuler = createVerticalHeightRuler();
    this.scene.add(this.heightRuler.group);

    this.shadowMat = new THREE.ShadowMaterial({
      opacity: visuals.shadowOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowGeo = new THREE.PlaneGeometry(14, 14);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowPlane = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.shadowPlane.position.y = -0.002;
    this.shadowPlane.receiveShadow = !this.isSoftwareGl;
    this.shadowPlane.visible = false;
    this.scene.add(this.shadowPlane);

    // Avatar root group — whole-avatar transforms operate strictly on this node
    this.avatarRoot = new THREE.Group();
    this.avatarRoot.name = 'AvatarRoot';
    this.scene.add(this.avatarRoot);

    // Look-at target node + dynamic Look parameter controller
    this.lookAtTargetObj = new THREE.Object3D();
    this.lookAtTargetObj.name = 'LookAtTarget';
    this.lookAtTargetObj.position.set(0, 1.4, 2.0);
    this.scene.add(this.lookAtTargetObj);

    const keyAngles = computeKeyLightAngles(this.keyLight.position);
    this.lookController = new LookParameterController(
      {
        renderer: this.renderer,
        scene: this.scene,
        keyLight: this.keyLight,
        hemiLight: this.hemiLight,
        keyRadius: keyAngles.radius,
      },
      {
        exposure: 1.0,
        keyIntensity: studioCfg.keyIntensity,
        keyAzimuth: keyAngles.azimuth,
        keyElevation: keyAngles.elevation,
        fillIntensity: studioCfg.hemiIntensity,
        envIntensity: studioCfg.envIntensity,
      },
      this.lookAtTargetObj,
    );

    // Touch + mouse OrbitControls with zoom-toward-cursor / zoom-toward-pinch
    this.controls = new OrbitControls(this.activeCamera, canvas);
    this.controls.target.set(0, 0.9, 0);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.enableRotate = true;
    this.controls.enableZoom = true;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 16;
    this.controls.minPolarAngle = 0.015;
    this.controls.maxPolarAngle = Math.PI - 0.015;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.0;
    this.controls.panSpeed = 0.85;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.addEventListener('start', () => {
      this.transitionActive = false;
      if (this.cameraPreset !== 'custom') {
        this.cameraPreset = 'custom';
        this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
      }
    });
    this.controls.update();

    // Whole-avatar TransformControls gizmo
    this.transformControls = new TransformControls(this.activeCamera, canvas);
    this.transformControls.setSpace('world');
    this.transformControls.setSize(isCoarsePointerDevice() ? 1.25 : 0.9);
    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.isGizmoDragging = Boolean(event.value);
      this.controls.enabled = !this.isGizmoDragging;
      if (this.isGizmoDragging) {
        this.transitionActive = false;
      }
    });

    this.transformControls.addEventListener('objectChange', () => {
      const selectedObjId = this.sceneObjects.getSelectedObjectId();
      if (selectedObjId && this.transformControls.object === this.sceneObjects.getSelectedContainer()) {
        this.sceneObjects.syncFromContainerTransform(selectedObjId, this.getSceneObjectAvatarBridge());
        this.emitSceneObjectsState();
        this.renderLiveFrame();
        return;
      }
      if (this.transformMode === 'scale') {
        // Keep avatar scale uniform so proportions stay intact
        const s = Math.max(
          0.1,
          Math.min(5, (this.avatarRoot.scale.x + this.avatarRoot.scale.y + this.avatarRoot.scale.z) / 3),
        );
        this.avatarRoot.scale.setScalar(s);
      }
      this.emitAvatarTransform();
    });

    // Full-Body PBIK Sculpt Studio 3D rig, gizmo, CoM, motion trail & onion-skin overlay
    this.sculptOverlay = new SculptRigOverlay(
      this.scene,
      this.activeCamera,
      canvas,
      isCoarsePointerDevice(),
      {
        onSelectHandle: (handle) => {
          this.sculptSelectedHandle = handle;
          this.refreshSculptMotionTrail();
          this.emitPoseSculptState();
        },
        onSelectFkBone: (bone) => {
          this.sculptSelectedBone = bone;
          this.emitPoseSculptState();
        },
        onDragStart: () => {
          this.pushSculptUndoSnapshot();
          this.captureSculptPinnedAnchors();
        },
        onDragMove: (handle, worldPos, worldQuat) => {
          const isPole = (PBIK_POLE_IDS as readonly string[]).includes(handle);
          if (isPole) {
            const poleId = handle as PbikPoleId;
            this.sculptPoleTargets[poleId] = worldPos;
            const pairedEffector: PbikEffectorId =
              poleId === 'leftKneePole'
                ? 'leftFoot'
                : poleId === 'rightKneePole'
                  ? 'rightFoot'
                  : poleId === 'leftElbowPole'
                    ? 'leftHand'
                    : 'rightHand';
            this.solvePoseSculptIkInternal({
              activeEffector: pairedEffector,
              poleTargets: { [poleId]: worldPos },
              pushUndo: false,
              throttleEmit: true,
            });
          } else {
            const effId = handle as PbikEffectorId;
            let snappedPos = worldPos;
            const snap = this.sceneObjects.findNearestSnapAnchor(worldPos, 0.14);
            if (snap) {
              snappedPos = snap.anchor.worldPosition;
              if (
                snap.anchor.suggestedHandPreset &&
                (effId === 'leftHand' || effId === 'rightHand')
              ) {
                this.setPoseSculptBones({
                  handPreset: {
                    hand: effId === 'leftHand' ? 'left' : 'right',
                    preset: snap.anchor.suggestedHandPreset,
                    strength: 1,
                  },
                });
              }
            }
            const target: PbikEffectorTarget = {
              position: snappedPos,
              ...(worldQuat ? { rotation: worldQuat } : {}),
            };
            this.solvePoseSculptIkInternal({
              effectors: { [effId]: target },
              activeEffector: effId,
              pushUndo: false,
              throttleEmit: true,
            });
          }
        },
        onDragEnd: () => {
          this.captureSculptPinnedAnchors();
          this.emitPoseSculptState();
        },
        onFkBoneRotateStart: () => {
          this.pushSculptUndoSnapshot();
        },
        onFkBoneRotateChange: (bone) => {
          const deg = this.readCanonicalBoneEulerDeg(bone);
          if (deg) {
            this.sculptCurrent[bone] = [deg[0], deg[1], deg[2]];
            if (this.sculptAids.symmetry && (bone.startsWith('left') || bone.startsWith('right'))) {
              const mirroredBone = getMirroredBoneName(bone);
              const mirroredDeg = mirrorCanonicalEulerDeg(deg);
              if (this.writeCanonicalBoneEulerDeg(mirroredBone, mirroredDeg)) {
                this.sculptCurrent[mirroredBone] = mirroredDeg;
              }
            }
          }
          this.currentVrm?.update(0);
          this.avatarRoot.updateMatrixWorld(true);
          this.refreshSculptComAndOverlay();
          this.renderLiveFrame();
          const now = performance.now();
          if (now - this.lastSculptDragEmitMs >= 32) {
            this.lastSculptDragEmitMs = now;
            this.emitPoseSculptState();
          }
        },
        onFkBoneRotateEnd: () => {
          this.emitPoseSculptState();
        },
        onOrbitLockChange: (locked) => {
          this.isGizmoDragging = locked;
          this.controls.enabled = !locked;
          if (locked) this.transitionActive = false;
        },
        onRequestRender: () => {
          if (!this.disposed) this.renderLiveFrame();
        },
      },
    );

    // GLTFLoader with VRM plugin
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.register((parser) => new VRMLoaderPlugin(parser));

    // Apply initial Inspect vs Studio canvas lighting & grid settings
    this.applyCanvasAppearance();

    // Apply initial DPR cap & size overlay canvas
    this.applyPixelRatio();
    this.syncOverlayCanvasSize();

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
    }

    // Resize, orientation & WebGL context listeners
    this.boundResize = () => this.handleResize();
    this.resizeObserver = new ResizeObserver(this.boundResize);
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.boundResize);
    window.addEventListener('orientationchange', this.boundResize);
    window.visualViewport?.addEventListener('resize', this.boundResize);

    this.boundContextLost = (event: Event) => {
      event.preventDefault();
      this.stopLoop();
      this.callbacks.onContextLost?.();
    };
    this.boundContextRestored = () => {
      this.callbacks.onContextRestored?.();
      this.startLoop();
    };
    canvas.addEventListener('webglcontextlost', this.boundContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.boundContextRestored, false);

    // Unified double-tap (touch) & double-click (mouse) to frame avatar
    this.boundPointerDown = (e: PointerEvent) => {
      this.activePointerCount += 1;
      if (this.activePointerCount === 1) {
        this.pointerDownX = e.clientX;
        this.pointerDownY = e.clientY;
        this.pointerDownTime = performance.now();
        if (this.sculptActive && this.sculptOverlay.handlePointerDown(e)) {
          return;
        }
      }
    };

    this.boundPointerUp = (e: PointerEvent) => {
      const wasSingle = this.activePointerCount === 1;
      this.activePointerCount = Math.max(0, this.activePointerCount - 1);
      if (this.sculptActive && this.sculptOverlay.handlePointerUp(e)) {
        return;
      }
      if (!wasSingle || this.isGizmoDragging) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const now = performance.now();
      const moveDist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
      const tapDuration = now - this.pointerDownTime;

      if (this.wardrobePickMode && moveDist < 10 && tapDuration < 320) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          const hit = this.wardrobeController.pickAtNdc(
            ndcX,
            ndcY,
            this.activeCamera,
            this.wardrobePickLevel,
          );
          if (hit) {
            this.callbacks.onWardrobePick?.({
              target: hit,
              shiftKey: e.shiftKey || e.ctrlKey || e.metaKey,
            });
          }
        }
        return;
      }

      if (moveDist < 12 && tapDuration < 260) {
        const sinceLast = now - this.lastTapTime;
        const distFromLast = Math.hypot(e.clientX - this.lastTapX, e.clientY - this.lastTapY);
        if (this.lastTapTime > 0 && sinceLast < 350 && distFromLast < 28) {
          this.lastTapTime = 0;
          this.frameAvatar();
        } else {
          this.lastTapTime = now;
          this.lastTapX = e.clientX;
          this.lastTapY = e.clientY;
          // Single click/tap picks unlocked Scene Objects when not sculpting or picking wardrobe
          if (!this.sculptActive && !this.wardrobePickMode && this.sceneObjects.getObjectIds().length > 0) {
            const rect = canvas.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              const ndc = new THREE.Vector2(
                ((e.clientX - rect.left) / rect.width) * 2 - 1,
                -((e.clientY - rect.top) / rect.height) * 2 + 1,
              );
              const hitId = this.sceneObjects.pickObject(ndc, this.activeCamera);
              if (hitId !== this.sceneObjects.getSelectedObjectId()) {
                this.selectSceneObject(hitId);
              }
            }
          }
        }
      }
    };

    this.boundPointerMove = (e: PointerEvent) => {
      if (this.sculptActive) {
        if (this.sculptOverlay.handlePointerMove(e)) {
          return;
        }
      }
      if (!this.wardrobePickMode || !this.currentVrm) return;
      if (e.pointerType === 'touch' || e.buttons !== 0 || this.isGizmoDragging) return;
      const now = performance.now();
      if (now - this.lastWardrobeHoverMs < 32) return;
      this.lastWardrobeHoverMs = now;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const hit = this.wardrobeController.pickAtNdc(
        ndcX,
        ndcY,
        this.activeCamera,
        this.wardrobePickLevel,
      );
      const nextId = hit?.id ?? null;
      if (nextId !== this.lastWardrobeHoverId) {
        this.lastWardrobeHoverId = nextId;
        this.wardrobeController.setHoveredTargets(nextId ? [nextId] : []);
        this.callbacks.onWardrobeHoverTarget?.(hit);
        this.renderLiveFrame();
      }
    };

    this.boundPointerLeave = () => {
      if (!this.wardrobePickMode) return;
      if (this.lastWardrobeHoverId !== null) {
        this.lastWardrobeHoverId = null;
        this.wardrobeController.clearHighlight();
        this.callbacks.onWardrobeHoverTarget?.(null);
        if (!this.disposed) this.renderLiveFrame();
      }
    };

    this.boundPointerCancel = () => {
      this.activePointerCount = 0;
      this.sculptOverlay.handlePointerCancel();
    };

    canvas.addEventListener('pointerdown', this.boundPointerDown);
    canvas.addEventListener('pointermove', this.boundPointerMove);
    canvas.addEventListener('pointerleave', this.boundPointerLeave);
    canvas.addEventListener('pointerup', this.boundPointerUp);
    canvas.addEventListener('pointercancel', this.boundPointerCancel);

    this.startLoop();
  }

  private computeTargetDpr(): number {
    if (this.isSoftwareGl) return 1;
    const nativeDpr = window.devicePixelRatio || 1;
    if (this.dprPreset === 'auto') {
      const cap = isCoarsePointerDevice() ? 1.5 : 2;
      return Math.min(nativeDpr, cap);
    }
    return Math.min(nativeDpr, this.dprPreset);
  }

  private applyPixelRatio(): void {
    this.currentDpr = Number(this.computeTargetDpr().toFixed(2));
    this.renderer.setPixelRatio(this.currentDpr);
    const coarse = isCoarsePointerDevice();
    this.transformControls.setSize(coarse ? 1.25 : 0.9);
    this.sculptOverlay?.setCoarsePointer(coarse);
    this.callbacks.onPerfUpdate?.({
      fps: Math.round(1000 / Math.max(this.emaFrameMs, 1)),
      frameMs: Number(this.emaFrameMs.toFixed(1)),
      dpr: this.currentDpr,
      isSoftwareGl: this.isSoftwareGl,
    });
  }

  public setDprPreset(preset: DprPreset): void {
    this.dprPreset = preset;
    this.applyPixelRatio();
  }

  public setTheme(theme: ThemeMode): void {
    this.currentTheme = theme;
    this.sceneObjects.setTheme(theme);
    // In Inspect mode, the 3D canvas is completely decoupled from UI Light/Dark toggle
    if (this.inspectSettings.canvasMode === 'studio') {
      this.applyCanvasAppearance();
      this.emitLookState();
    }
    this.backdropForceSample = true;
  }

  public getInspectSettings(): InspectSettings {
    return { ...this.inspectSettings };
  }

  public setInspectSettings(patch: Partial<InspectSettings>): InspectSettings {
    this.inspectSettings = {
      ...this.inspectSettings,
      ...patch,
      studioColor:
        patch.studioColor !== undefined
          ? normalizeStudioColor(patch.studioColor)
          : this.inspectSettings.studioColor,
      studioGloss:
        patch.studioGloss !== undefined
          ? clampStudioGloss(patch.studioGloss)
          : this.inspectSettings.studioGloss,
      gridSizeM:
        patch.gridSizeM !== undefined
          ? Math.max(2, Math.min(24, Math.round(patch.gridSizeM)))
          : this.inspectSettings.gridSizeM,
    };
    this.applyCanvasAppearance();
    this.renderLiveFrame();
    this.backdropForceSample = true;
    return this.getInspectSettings();
  }

  private applyCanvasAppearance(): void {
    const isInspect = this.inspectSettings.canvasMode === 'inspect';
    if (isInspect) {
      this.studioRoom.setVisible(false);
      (this.scene.background as THREE.Color).setHex(INSPECT_VISUALS.background);
      this.scene.fog = null;
      this.scene.environment = this.envTexture;
      this.hemiLight.color.setHex(INSPECT_VISUALS.hemiSky);
      this.hemiLight.groundColor.setHex(INSPECT_VISUALS.hemiGround);
      this.hemiLight.intensity = INSPECT_VISUALS.hemiIntensity;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.position.set(1.6, 2.6, 2.4);
      this.keyLight.intensity = INSPECT_VISUALS.keyIntensity;
      this.keyLight.castShadow = false;
      this.backFillLight.color.setHex(0xf4f7fc);
      this.backFillLight.position.set(-1.8, 2.0, -2.6);
      this.backFillLight.intensity = INSPECT_VISUALS.backFillIntensity;
      this.scene.environmentIntensity = INSPECT_VISUALS.envIntensity;
      this.shadowPlane.visible = false;
      this.controls.maxPolarAngle = Math.PI - 0.015;
      this.controls.maxDistance = 16;
      this.grid.setAppearance({
        majorColor: INSPECT_VISUALS.gridMajor,
        minorColor: INSPECT_VISUALS.gridMinor,
        centerColor: INSPECT_VISUALS.gridCenter,
        showAxisColors: true,
        axisXColor: 0xc25454,
        axisZColor: 0x4b82cf,
        opacity: 0.95,
        gridSizeM: this.inspectSettings.gridSizeM,
      });
    } else {
      // Smooth high-gloss acrylic Studio stage derived harmonically from studioColor & studioGloss
      const studio = buildStudioPalette(
        this.inspectSettings.studioColor,
        this.inspectSettings.studioGloss,
      );
      this.studioRoom.applyPalette(studio);
      const hideByEnv = this.sceneObjects.isStudioFloorHiddenByEnvironment();
      this.studioRoom.setVisible(!hideByEnv);
      (this.scene.background as THREE.Color).setHex(studio.background);
      this.scene.fog = null;
      this.scene.environment = this.studioRoom.envTexture;
      this.hemiLight.color.setHex(studio.hemiSky);
      this.hemiLight.groundColor.setHex(studio.hemiGround);
      this.keyLight.color.setHex(studio.keyColor);
      // Zero outward directional shadow puddle — razor sole contact crease + crisp reflection handles grounding
      this.keyLight.castShadow = false;
      this.backFillLight.color.setHex(studio.rimColor);
      this.backFillLight.position.set(-1.55, 2.7, -2.85);
      this.backFillLight.intensity = studio.rimIntensity;
      this.shadowPlane.visible = false;
      // Keep camera cleanly above the smooth glossy studio floor with natural orbit distance
      this.controls.maxPolarAngle = Math.PI * 0.494;
      this.controls.maxDistance = 12.0;
      this.lookController.setThemeLightingBaseline(
        studio.hemiIntensity,
        studio.envIntensity,
        studio.keyIntensity,
      );
      this.studioRoom.setKeyLightDirection(this.keyLight.position);
      this.controls.update();
    }

    this.originGizmo.setExtent(this.inspectSettings.gridSizeM * 0.5);
    // Photo Studio mode has no grid — grid is exclusively for Inspect mode
    this.grid.setVisible(isInspect && this.inspectSettings.showGrid && !this.sceneObjects.isStudioFloorHiddenByEnvironment());
    // Floor/vertical 3D axis lines are replaced by Blender-style top-right gizmo + Inspect-only floor X/Z grid center lines
    this.originGizmo.setVisible(false);
    this.heightRuler.setVisible(
      isInspect && this.inspectSettings.showHeightRuler && Boolean(this.currentVrm),
    );
    this.liveWireframe.sync(
      this.scene,
      this.avatarRoot,
      this.currentVrm,
      isInspect && Boolean(this.inspectSettings.wireframe),
    );
  }

  public setViewportInset(inset: Partial<ViewportInset>): void {
    const next: ViewportInset = {
      left: Math.max(0, Math.round(inset.left ?? 0)),
      right: Math.max(0, Math.round(inset.right ?? 0)),
      top: Math.max(0, Math.round(inset.top ?? 0)),
      bottom: Math.max(0, Math.round(inset.bottom ?? 0)),
    };
    if (
      next.left === this.viewportInset.left &&
      next.right === this.viewportInset.right &&
      next.top === this.viewportInset.top &&
      next.bottom === this.viewportInset.bottom
    ) {
      return;
    }
    this.viewportInset = next;
    this.updateCameraProjectionMatrices();
    this.renderLiveFrame();
  }

  private syncOverlayCanvasSize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const dpr = this.currentDpr;
    const pxW = Math.max(1, Math.round(width * dpr));
    const pxH = Math.max(1, Math.round(height * dpr));
    if (this.overlayCanvas.width !== pxW || this.overlayCanvas.height !== pxH) {
      this.overlayCanvas.width = pxW;
      this.overlayCanvas.height = pxH;
    }
  }

  private updateCameraProjectionMatrices(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    this.camera.aspect = aspect;
    this.orthoCamera.left = -this.orthoHalfHeight * aspect;
    this.orthoCamera.right = this.orthoHalfHeight * aspect;
    this.orthoCamera.top = this.orthoHalfHeight;
    this.orthoCamera.bottom = -this.orthoHalfHeight;

    const { left, right, top, bottom } = this.viewportInset;
    const hasInset = left > 0 || right > 0 || top > 0 || bottom > 0;
    if (hasInset && width - left - right >= 64 && height - top - bottom >= 64) {
      // Shift projection center into the unobscured visible region of the canvas
      const offsetX = (right - left) * 0.5;
      const offsetY = (bottom - top) * 0.5;
      this.camera.setViewOffset(width, height, offsetX, offsetY, width, height);
      this.orthoCamera.setViewOffset(width, height, offsetX, offsetY, width, height);
    } else {
      this.camera.clearViewOffset();
      this.orthoCamera.clearViewOffset();
    }

    this.camera.updateProjectionMatrix();
    this.orthoCamera.updateProjectionMatrix();
  }

  private updateHeightRulerFromPose(pose: PoseTelemetry | null): void {
    if (!this.currentVrm || !this.currentModelInfo) {
      this.heightRuler.setVisible(false);
      this.originGizmo.setYLabelHeight(0.5);
      this.avatarWorldBounds = null;
      return;
    }
    const isInspect = this.inspectSettings.canvasMode === 'inspect';
    const visible = isInspect && this.inspectSettings.showHeightRuler;
    this.heightRuler.setVisible(visible);

    this.avatarRoot.updateMatrixWorld(true);
    _box.setFromObject(this.avatarRoot);
    if (!_box.isEmpty() && Number.isFinite(_box.min.x) && Number.isFinite(_box.max.x)) {
      this.avatarWorldBounds = {
        minX: _box.min.x,
        maxX: _box.max.x,
        minY: _box.min.y,
        maxY: _box.max.y,
        minZ: _box.min.z,
        maxZ: _box.max.z,
      };
    } else {
      this.avatarWorldBounds = null;
    }
    const topY =
      Number.isFinite(_box.max.y) && _box.max.y > 0.1
        ? _box.max.y
        : this.currentModelInfo.height;
    this.originGizmo.setYLabelHeight(topY + 0.12);
    if (!visible) return;

    const anchorX = Number.isFinite(_box.max.x)
      ? Math.max(_box.max.x + 0.24, this.avatarRoot.position.x + 0.54)
      : 0.62;
    const anchorZ = this.avatarRoot.position.z;

    const visuals = isInspect ? INSPECT_VISUALS : THEME_VISUALS[this.currentTheme];
    this.heightRuler.update({
      anchorX,
      anchorZ,
      modelHeightM: topY,
      eyeHeightM: pose?.face ? pose.face.eyesCenter.y : null,
      mouthHeightM: pose?.face ? pose.face.mouth.y : null,
      lineColor: visuals.rulerLine,
      accentColor: visuals.rulerAccent,
    });
  }

  private sampleLivePoseFast(): PoseTelemetry | null {
    if (!this.currentVrm || !this.currentModelInfo) return null;
    const activeRecord = this.activeClipId ? this.clips.get(this.activeClipId) ?? null : null;
    return computePoseTelemetry({
      vrm: this.currentVrm,
      modelId: this.currentModelInfo.id,
      modelName: this.currentModelInfo.title,
      vrmVersion: this.currentModelInfo.vrmVersion,
      avatarHeight: this.currentModelInfo.height,
      cameraPosition: this.activeCamera.position,
      restSoleBaseline: this.restSoleBaseline,
      activeClipId: activeRecord?.id ?? null,
      activeClipName: activeRecord?.info.name ?? null,
      timeSec: this.activeClipId ? this.getCurrentClipTime() : 0,
      duration: activeRecord?.info.duration ?? 0,
      includeAllBones: false,
      includeRotations: false,
    });
  }

  private renderLiveOverlay(pose: PoseTelemetry | null): void {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    this.syncOverlayCanvasSize();
    const pxW = this.overlayCanvas.width;
    const pxH = this.overlayCanvas.height;
    ctx.clearRect(0, 0, pxW, pxH);

    const isInspect = this.inspectSettings.canvasMode === 'inspect';
    const showRuler = isInspect && this.inspectSettings.showHeightRuler && Boolean(this.currentVrm);
    const showMarkers = isInspect && this.inspectSettings.showBoneMarkers && Boolean(pose);
    const showMeas = isInspect && this.inspectSettings.showMeasurements && Boolean(pose);
    if (!showRuler && !showMarkers && !showMeas) return;

    const dpr = this.currentDpr;
    ctx.save();
    ctx.scale(dpr, dpr);
    const cssW = pxW / dpr;
    const cssH = pxH / dpr;
    const activeRec = this.activeClipId ? this.clips.get(this.activeClipId) ?? null : null;

    drawInspectOverlay2D({
      ctx,
      rect: { x: 0, y: 0, width: cssW, height: cssH },
      safeInset: this.viewportInset,
      fontScale: 1,
      camera: this.activeCamera,
      target: this.controls.target,
      pose,
      avatarBounds: this.avatarWorldBounds,
      heightRuler: showRuler ? this.heightRuler.getState() : null,
      originTips: null,
      unit: this.inspectSettings.unit,
      showOriginLabels: false,
      showHeightRulerLabels: showRuler,
      showBoneMarkers: showMarkers,
      showMeasurements: showMeas,
      // Keep HUD baked into screenshots (off live canvas so top-left stays clean for human viewing)
      showHud: false,
      hudMeta: {
        preset: this.cameraPreset,
        projection: this.cameraProjection,
        pass: this.inspectSettings.wireframe ? 'wireframe' : 'beauty',
        modelName: this.currentModelInfo?.title ?? null,
        frame: this.frameCount,
        timeSec: this.activeClipId ? this.getCurrentClipTime() : this.simTimeSec,
        clipName: activeRec?.info.name ?? null,
      },
    });
    ctx.restore();
  }

  private renderLiveFrame(): void {
    const isInspect = this.inspectSettings.canvasMode === 'inspect';
    const needPose =
      Boolean(this.currentVrm) &&
      isInspect &&
      (this.inspectSettings.showBoneMarkers ||
        this.inspectSettings.showHeightRuler ||
        this.inspectSettings.showMeasurements);
    const pose = needPose ? this.sampleLivePoseFast() : null;
    this.updateHeightRulerFromPose(pose);
    this.liveWireframe.sync(
      this.scene,
      this.avatarRoot,
      this.currentVrm,
      isInspect && Boolean(this.inspectSettings.wireframe),
    );
    this.wardrobeController.syncHighlightTransform();
    if (this.sculptActive && this.animPlaying) {
      this.sculptTimeSec = this.getCurrentClipTime();
      this.sculptOverlay.syncFromVrm(this.sculptCom);
    }
    if (!isInspect) {
      this.studioRoom.updateBeforeRender({
        renderer: this.renderer,
        scene: this.scene,
        camera: this.activeCamera,
        avatarRoot: this.avatarRoot,
        hasAvatar: Boolean(this.currentVrm),
        footAnchorXZ: this.getStudioFootAnchorXZ(),
        keyLightPos: this.keyLight.position,
        hideObjects: [
          this.grid.group,
          this.originGizmo.group,
          this.heightRuler.group,
          this.transformHelper,
          this.sculptOverlay.root,
          this.shadowPlane,
        ],
      });
    }
    this.renderer.render(this.scene, this.activeCamera);
    this.renderLiveOverlay(pose);
  }

  private readonly studioFootAnchorScratch = { x: 0, z: 0, span: 0.6 };

  private getStudioFootAnchorXZ(): { x: number; z: number; span: number } | null {
    const vrm = this.currentVrm;
    if (!vrm) return null;
    this.avatarRoot.updateMatrixWorld(true);
    const humanoid = vrm.humanoid;
    const lf = humanoid?.getRawBoneNode('leftFoot') ?? humanoid?.getNormalizedBoneNode('leftFoot');
    const rf = humanoid?.getRawBoneNode('rightFoot') ?? humanoid?.getNormalizedBoneNode('rightFoot');
    const hips = humanoid?.getRawBoneNode('hips') ?? humanoid?.getNormalizedBoneNode('hips');
    if (lf && rf) {
      lf.getWorldPosition(_center);
      rf.getWorldPosition(_headPos);
      this.studioFootAnchorScratch.x = (_center.x + _headPos.x) * 0.5;
      this.studioFootAnchorScratch.z = (_center.z + _headPos.z) * 0.5;
      this.studioFootAnchorScratch.span = Math.max(0.45, Math.hypot(_center.x - _headPos.x, _center.z - _headPos.z));
      return this.studioFootAnchorScratch;
    }
    if (hips) {
      hips.getWorldPosition(_center);
      this.studioFootAnchorScratch.x = _center.x;
      this.studioFootAnchorScratch.z = _center.z;
      this.studioFootAnchorScratch.span = 0.65;
      return this.studioFootAnchorScratch;
    }
    this.studioFootAnchorScratch.x = this.avatarRoot.position.x;
    this.studioFootAnchorScratch.z = this.avatarRoot.position.z;
    this.studioFootAnchorScratch.span = 0.65;
    return this.studioFootAnchorScratch;
  }

  public setBackdropProbe(probe: BackdropProbeConfig | null): void {
    this.backdropProbe = probe;
    this.backdropForceSample = Boolean(probe);
  }

  public requestBackdropSample(): void {
    if (this.backdropProbe) {
      this.backdropForceSample = true;
    }
  }

  private sampleBackdropBehindSheet(nowMs: number): void {
    const probe = this.backdropProbe;
    if (!probe) return;
    if (!this.backdropForceSample && nowMs - this.lastBackdropSampleMs < BACKDROP_SAMPLE_INTERVAL_MS) {
      return;
    }

    const rect = probe.getRect();
    if (!rect || rect.width < 8 || rect.height < 8) return;

    const canvas = this.renderer.domElement;
    const canvasRect = canvas.getBoundingClientRect();
    if (canvasRect.width < 1 || canvasRect.height < 1 || canvas.width < 1 || canvas.height < 1) {
      return;
    }

    // Intersect the sheet rect with the WebGL canvas rect in CSS coordinates
    const left = Math.max(rect.left, canvasRect.left);
    const top = Math.max(rect.top, canvasRect.top);
    const right = Math.min(rect.right, canvasRect.right);
    const bottom = Math.min(rect.bottom, canvasRect.bottom);
    if (right - left < 4 || bottom - top < 4) return;

    const scaleX = canvas.width / canvasRect.width;
    const scaleY = canvas.height / canvasRect.height;
    const sx = Math.max(0, Math.floor((left - canvasRect.left) * scaleX));
    const sy = Math.max(0, Math.floor((top - canvasRect.top) * scaleY));
    const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil((right - left) * scaleX)));
    const sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil((bottom - top) * scaleY)));

    if (!this.backdropCanvas) {
      this.backdropCanvas = document.createElement('canvas');
      this.backdropCanvas.width = BACKDROP_SAMPLE_W;
      this.backdropCanvas.height = BACKDROP_SAMPLE_H;
      this.backdropCtx = this.backdropCanvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = this.backdropCtx;
    if (!ctx) return;

    this.lastBackdropSampleMs = nowMs;
    this.backdropForceSample = false;

    try {
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, BACKDROP_SAMPLE_W, BACKDROP_SAMPLE_H);
      const data = ctx.getImageData(0, 0, BACKDROP_SAMPLE_W, BACKDROP_SAMPLE_H).data;

      const lumaBuf = this.backdropLumaBuf;
      let sumL = 0;
      let edgeSum = 0;
      let edgeCount = 0;

      for (let y = 0; y < BACKDROP_SAMPLE_H; y++) {
        for (let x = 0; x < BACKDROP_SAMPLE_W; x++) {
          const idx = y * BACKDROP_SAMPLE_W + x;
          const p = idx * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const luma =
            0.2126 * SRGB_TO_LINEAR_LUT[r] +
            0.7152 * SRGB_TO_LINEAR_LUT[g] +
            0.0722 * SRGB_TO_LINEAR_LUT[b];
          lumaBuf[idx] = luma;
          sumL += luma;

          // Measure horizontal & vertical chromatic + luminance edge energy
          if (x > 0) {
            const lp = p - 4;
            edgeSum +=
              (Math.abs(r - data[lp]) + Math.abs(g - data[lp + 1]) + Math.abs(b - data[lp + 2])) /
              765;
            edgeCount += 1;
          }
          if (y > 0) {
            const tp = p - BACKDROP_SAMPLE_W * 4;
            edgeSum +=
              (Math.abs(r - data[tp]) + Math.abs(g - data[tp + 1]) + Math.abs(b - data[tp + 2])) /
              765;
            edgeCount += 1;
          }
        }
      }

      const meanLuma = sumL / BACKDROP_SAMPLE_N;
      let varSum = 0;
      for (let i = 0; i < BACKDROP_SAMPLE_N; i++) {
        const diff = lumaBuf[i] - meanLuma;
        varSum += diff * diff;
      }
      const stdDevL = Math.sqrt(varSum / BACKDROP_SAMPLE_N);
      const meanEdge = edgeCount > 0 ? edgeSum / edgeCount : 0;

      // Sort in-place (160 floats -> < 0.01ms) for 3rd & 97th percentile luminance
      // so a centered white or dark avatar occupying ~10% of the sheet still drives contrast accurately
      lumaBuf.sort();
      const lowLuma = lumaBuf[Math.floor(BACKDROP_SAMPLE_N * 0.03)];
      const highLuma = lumaBuf[Math.min(BACKDROP_SAMPLE_N - 1, Math.floor(BACKDROP_SAMPLE_N * 0.97))];
      const busyness = Math.min(1, meanEdge * 3.8 + stdDevL * 2.4);

      probe.onSample({ meanLuma, lowLuma, highLuma, busyness });
    } catch {
      // Ignore transient readback issues during context loss
    }
  }

  public handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.applyPixelRatio();
    this.renderer.setSize(width, height, false);
    this.updateCameraProjectionMatrices();
    this.syncOverlayCanvasSize();
    this.renderLiveFrame();
  }

  public async loadVrmFromBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    source: 'file' | 'sample' | 'cache' | 'url',
    instantFrame = false,
    options?: { id?: string; displayName?: string },
  ): Promise<LoadedModelInfo> {
    validateVrmBuffer(buffer);

    let gltf;
    try {
      gltf = await this.gltfLoader.parseAsync(buffer.slice(0), '');
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Unable to parse file.';
      throw new Error(`Invalid VRM file: ${detail}`);
    }

    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) {
      VRMUtils.deepDispose(gltf.scene);
      throw new Error('This file is a glTF/GLB asset, not a VRM avatar.');
    }

    // Capture GLTF parser associations before optimization so Wardrobe maps 1:1 to raw binary primitives
    const gltfAssociations = new Map<unknown, GltfParserAssociation>(
      gltf.parser?.associations
        ? (gltf.parser.associations as Map<unknown, GltfParserAssociation>).entries()
        : [],
    );

    // Optimize geometry & skeleton and unify VRM 0.x / 1.0 forward facing (+Z)
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);

    let triangleCount = 0;
    let meshCount = 0;
    vrm.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        meshCount += 1;
        mesh.castShadow = !this.isSoftwareGl;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false;

        const geo = mesh.geometry;
        if (geo.index) {
          triangleCount += Math.round(geo.index.count / 3);
        } else if (geo.attributes.position) {
          triangleCount += Math.round(geo.attributes.position.count / 3);
        }
      }
    });

    // Snapshot animation selection BEFORE disposing the previous VRM so it carries over cleanly
    const prevActiveClipId = this.activeClipId;
    const prevPlaying = this.currentVrm ? this.animPlaying : this.resumeAnimOnModelLoad;
    const prevTimeSec = this.currentVrm ? this.getCurrentClipTime() : this.savedAnimTimeSec;
    const prevLayers = Array.from(this.layerConfigs.values()).map((l) => ({ ...l }));

    // Dispose ONLY the previous VRM's GPU resources — keep the animation library intact
    this.disposeActiveVrmOnly();

    // Attach VRMLookAtQuaternionProxy so VRMA lookAt tracks bind cleanly without warnings
    if (vrm.lookAt) {
      const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      lookAtProxy.name = 'VRMLookAtQuaternionProxy';
      vrm.scene.add(lookAtProxy);
    }

    this.currentVrm = vrm;
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.avatarRoot.position.set(0, 0, 0);
    this.avatarRoot.rotation.set(0, 0, 0);
    this.avatarRoot.scale.set(1, 1, 1);
    this.avatarRoot.add(vrm.scene);
    this.avatarRoot.updateMatrixWorld(true);
    vrm.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.restSoleBaseline = measureRestSoleBaseline(vrm, this.avatarRoot);
    this.soleGrounder = createSkinnedSoleGrounder(vrm, this.avatarRoot);
    // Refine restSoleBaseline using true foot-weighted skinned mesh vertices (ignores baggy pants hems)
    if (this.soleGrounder.samples.length > 0 && Number.isFinite(this.soleGrounder.restMinY)) {
      const getBoneY = (name: VrmHumanBoneName): number | null => {
        const node =
          vrm.humanoid?.getRawBoneNode(name) ?? vrm.humanoid?.getNormalizedBoneNode(name) ?? null;
        if (!node) return null;
        node.getWorldPosition(_center);
        return Math.max(0, Math.min(0.25, _center.y - this.soleGrounder!.restMinY));
      };
      this.restSoleBaseline = {
        leftFootOffsetY: getBoneY('leftFoot') ?? this.restSoleBaseline.leftFootOffsetY,
        rightFootOffsetY: getBoneY('rightFoot') ?? this.restSoleBaseline.rightFootOffsetY,
        leftToesOffsetY: getBoneY('leftToes') ?? this.restSoleBaseline.leftToesOffsetY,
        rightToesOffsetY: getBoneY('rightToes') ?? this.restSoleBaseline.rightToesOffsetY,
      };
    }
    this.rawRestSoleBaseline = this.restSoleBaseline;
    vrm.scene.position.y = 0;
    this.geometryProfile = profileVrmAvatar(vrm);
    this.lastSpringGuardAdded = null;
    this.repairPreviewPatch = null;
    vrm.springBoneManager?.reset();
    this.frameCount = 0;
    this.simTimeSec = 0;

    // Measure height and collect metadata
    _box.setFromObject(this.avatarRoot);
    _box.getSize(_size);
    const height = Number.isFinite(_size.y) && _size.y > 0 ? Number(_size.y.toFixed(2)) : 1.6;

    const metaVersion = vrm.meta?.metaVersion === '0' ? '0.x' : '1.0';
    const rawTitle =
      vrm.meta?.metaVersion === '0'
        ? (vrm.meta as { title?: string }).title
        : (vrm.meta as { name?: string }).name;
    const fallbackTitle =
      rawTitle && rawTitle.trim().length > 0 ? rawTitle.trim() : fileName.replace(/\.vrm$/i, '');
    const title = options?.displayName?.trim() || fallbackTitle;

    let boneCount = 0;
    if (vrm.humanoid) {
      const bones = Object.values(vrm.humanoid.humanBones ?? {});
      boneCount = bones.filter(Boolean).length;
    }

    const debugMetrics = measureModelDebugMetrics(vrm);
    const vrmMeta = extractVrmMetadata(vrm);

    const info: LoadedModelInfo = {
      id: options?.id || `model-${Date.now()}`,
      fileName,
      title,
      vrmVersion: metaVersion,
      source,
      sizeBytes: buffer.byteLength,
      triangleCount,
      meshCount,
      boneCount,
      springBoneCount: debugMetrics.springBoneCount,
      materialCount: debugMetrics.materialCount,
      drawCalls: debugMetrics.drawCalls,
      textureMemoryBytes: debugMetrics.textureMemoryBytes,
      height,
      meta: vrmMeta,
    };

    // Run ground-truth rest-pose health scan on the raw unmodified VRM file
    const health = analyzeVrmHealth(vrm, this.avatarRoot, info);
    this.rawModelHealth = health;
    info.health = health;

    this.currentModelInfo = info;

    // Discover dynamic parameters (expressions, spring bones, look-at, materials) and Wardrobe primitives
    this.lookController.attachVrm(vrm, this.avatarRoot);
    this.wardrobeController.attachVrm(vrm, gltfAssociations);
    this.setWardrobePickMode(false);
    this.syncWardrobeLookParams();
    this.emitWardrobeState();
    this.emitLookState();

    // Auto-render a clean rest-pose portrait thumbnail directly from the engine (ignoring embedded VRM thumbnail)
    const thumbnailDataUrl = this.capturePortraitThumbnail(160);
    if (thumbnailDataUrl) {
      info.thumbnailDataUrl = thumbnailDataUrl;
    }

    // Re-attach gizmo if currently in a transform mode
    this.syncGizmoAttachment();
    this.emitAvatarTransform();

    // Carry over animation selection & layers onto the newly active model
    this.rebindAnimationsForCurrentVrm(prevActiveClipId, prevPlaying, prevTimeSec, prevLayers, info.title);

    // Frame the newly loaded avatar cleanly in perspective view
    this.setCameraPreset('perspective', instantFrame);
    this.renderLiveFrame();

    return info;
  }

  public getModelHealthReport(): ModelHealthReport | null {
    return this.rawModelHealth;
  }

  public getRepairPreviewPatch(): VrmRepairPatch | null {
    return this.repairPreviewPatch ? { ...this.repairPreviewPatch } : null;
  }

  /**
   * Explicitly stage or clear an unsaved VRM repair preview in the viewport.
   * Never invoked automatically on load; closing the repair panel or switching
   * to "Original" clears the preview back to the raw authored file geometry.
   */
  public setRepairPreview(patch: VrmRepairPatch | null): boolean {
    if (!this.currentVrm) {
      this.repairPreviewPatch = null;
      return false;
    }

    if (!patch || isVrmRepairPatchNoop(patch)) {
      this.currentVrm.scene.position.set(0, 0, 0);
      this.currentVrm.scene.scale.set(1, 1, 1);
      this.repairPreviewPatch = null;
      this.restSoleBaseline = this.rawRestSoleBaseline;
      this.avatarRoot.updateMatrixWorld(true);
      this.currentVrm.update(0);
      this.renderLiveFrame();
      return false;
    }

    const offsetX = Number.isFinite(patch.offsetX) ? THREE.MathUtils.clamp(patch.offsetX, -10, 10) : 0;
    const offsetY = Number.isFinite(patch.offsetY) ? THREE.MathUtils.clamp(patch.offsetY, -10, 10) : 0;
    const offsetZ = Number.isFinite(patch.offsetZ) ? THREE.MathUtils.clamp(patch.offsetZ, -10, 10) : 0;
    const scale =
      Number.isFinite(patch.scale) && patch.scale > 0
        ? THREE.MathUtils.clamp(patch.scale, 0.005, 200)
        : 1;

    this.repairPreviewPatch = { offsetX, offsetY, offsetZ, scale };
    this.currentVrm.scene.position.set(offsetX, offsetY, offsetZ);
    this.currentVrm.scene.scale.setScalar(scale);

    if (this.rawRestSoleBaseline) {
      this.restSoleBaseline = {
        leftFootOffsetY:
          this.rawRestSoleBaseline.leftFootOffsetY !== null
            ? this.rawRestSoleBaseline.leftFootOffsetY * scale
            : null,
        rightFootOffsetY:
          this.rawRestSoleBaseline.rightFootOffsetY !== null
            ? this.rawRestSoleBaseline.rightFootOffsetY * scale
            : null,
        leftToesOffsetY:
          this.rawRestSoleBaseline.leftToesOffsetY !== null
            ? this.rawRestSoleBaseline.leftToesOffsetY * scale
            : null,
        rightToesOffsetY:
          this.rawRestSoleBaseline.rightToesOffsetY !== null
            ? this.rawRestSoleBaseline.rightToesOffsetY * scale
            : null,
      };
    }

    this.avatarRoot.updateMatrixWorld(true);
    this.currentVrm.update(0);
    this.renderLiveFrame();
    return true;
  }

  /**
   * Focus the orthographic camera tightly on the avatar's shoes and Y = 0 floor line
   * so millimeter-level floor contact and origin alignment can be inspected cleanly.
   */
  public focusFeetOrtho(view: 'side' | 'front' = 'side', instant = false): CameraState {
    if (this.cameraProjection !== 'orthographic') {
      this.setCameraProjection('orthographic', false);
    }
    this.cameraPreset = 'custom';

    let cx = this.avatarRoot.position.x;
    let cz = this.avatarRoot.position.z;
    let halfHeight = 0.28;
    let targetY = 0.12;

    if (this.currentVrm) {
      this.avatarRoot.updateMatrixWorld(true);
      const hipsNode = this.currentVrm.humanoid?.getNormalizedBoneNode('hips');
      if (hipsNode) {
        hipsNode.getWorldPosition(_headPos);
        cx = _headPos.x;
        cz = _headPos.z;
      }
      _box.setFromObject(this.avatarRoot);
      if (!_box.isEmpty() && Number.isFinite(_box.min.y)) {
        const lowestY = Math.min(0, _box.min.y);
        const span = Math.max(0.45, Math.abs(lowestY) * 2.4 + 0.32);
        halfHeight = THREE.MathUtils.clamp(span * 0.55, 0.24, 1.4);
        targetY = lowestY + halfHeight * 0.62;
      }
    }

    const dist = Math.max(2.6, halfHeight * 6);
    _goalTarget.set(cx, targetY, cz);
    if (view === 'side') {
      _goalPos.set(cx + dist, targetY, cz);
    } else {
      _goalPos.set(cx, targetY, cz + dist);
    }
    this.goalOrthoHalfHeight = halfHeight;
    this.orthoCamera.zoom = 1;
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.startCameraTransition(instant);
    return this.getCameraState();
  }

  /**
   * Captures a clean, rest-pose square portrait thumbnail directly from the live 3D avatar
   * (always ignoring embedded VRM thumbnails). Restores all renderer & scene state synchronously.
   */
  private capturePortraitThumbnail(outputSize = 160): string | undefined {
    if (!this.currentVrm || this.disposed) return undefined;
    const renderSize = Math.max(128, Math.min(256, outputSize));

    const prevGridVis = this.grid.group.visible;
    const prevOriginVis = this.originGizmo.group.visible;
    const prevRulerVis = this.heightRuler.group.visible;
    const prevShadowVis = this.shadowPlane.visible;
    const prevStudioVis = this.studioRoom.group.visible;
    const prevTransformVis = this.transformHelper.visible;
    const prevBg = this.scene.background;
    const prevFog = this.scene.fog;
    const wasLiveWireframe = this.liveWireframe.isActive();
    const prevDpr = this.renderer.getPixelRatio();
    const prevWidth = Math.max(this.container.clientWidth, 1);
    const prevHeight = Math.max(this.container.clientHeight, 1);

    try {
      this.grid.setVisible(false);
      this.originGizmo.setVisible(false);
      this.heightRuler.setVisible(false);
      this.shadowPlane.visible = false;
      this.studioRoom.setVisible(false);
      this.transformHelper.visible = false;
      if (wasLiveWireframe) {
        this.liveWireframe.detach(this.scene);
      }

      this.scene.background = new THREE.Color(0x323842);
      this.scene.fog = null;

      this.avatarRoot.updateMatrixWorld(true);
      _box.setFromObject(this.avatarRoot);
      _box.getCenter(_center);
      _box.getSize(_size);
      const bodyHeight = Number.isFinite(_size.y) && _size.y > 0.05 ? _size.y : 1.6;

      // Aim cleanly at the head / eyes so the portrait shows the face, eyes, and hair crown
      const target = new THREE.Vector3(_center.x, _box.max.y - bodyHeight * 0.13, _center.z);
      const headNode =
        this.currentVrm.humanoid?.getNormalizedBoneNode('head') ??
        this.currentVrm.humanoid?.getRawBoneNode('head');
      if (headNode) {
        headNode.getWorldPosition(target);
        const leftEye =
          this.currentVrm.humanoid?.getNormalizedBoneNode('leftEye') ??
          this.currentVrm.humanoid?.getRawBoneNode('leftEye');
        const rightEye =
          this.currentVrm.humanoid?.getNormalizedBoneNode('rightEye') ??
          this.currentVrm.humanoid?.getRawBoneNode('rightEye');
        if (leftEye && rightEye) {
          const pL = new THREE.Vector3();
          const pR = new THREE.Vector3();
          leftEye.getWorldPosition(pL);
          rightEye.getWorldPosition(pR);
          const eyeMid = pL.add(pR).multiplyScalar(0.5);
          // Blend slightly below eye midpoint so chin + upper shoulders + hair crown balance nicely
          target.set(eyeMid.x, eyeMid.y - bodyHeight * 0.012, eyeMid.z);
        } else {
          target.y += bodyHeight * 0.045;
        }
      }

      const fovDeg = 28;
      const halfSpan = Math.max(bodyHeight * 0.145, 0.06);
      const dist = halfSpan / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
      const thumbCamera = new THREE.PerspectiveCamera(
        fovDeg,
        1,
        Math.max(0.005, dist * 0.05),
        Math.max(20, dist * 16),
      );
      thumbCamera.position.set(target.x, target.y + bodyHeight * 0.01, target.z + dist);
      thumbCamera.lookAt(target);
      thumbCamera.updateProjectionMatrix();
      thumbCamera.updateMatrixWorld(true);

      this.renderer.setPixelRatio(1);
      this.renderer.setSize(renderSize, renderSize, false);
      this.renderer.render(this.scene, thumbCamera);

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outputSize;
      outCanvas.height = outputSize;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(this.renderer.domElement, 0, 0, outputSize, outputSize);

      const webp = outCanvas.toDataURL('image/webp', 0.86);
      if (webp && webp.startsWith('data:image/')) {
        return webp;
      }
      const png = outCanvas.toDataURL('image/png');
      return png && png.startsWith('data:image/') ? png : undefined;
    } catch {
      return undefined;
    } finally {
      this.scene.background = prevBg;
      this.scene.fog = prevFog;
      this.grid.setVisible(prevGridVis);
      this.originGizmo.setVisible(prevOriginVis);
      this.heightRuler.setVisible(prevRulerVis);
      this.shadowPlane.visible = prevShadowVis;
      this.studioRoom.setVisible(prevStudioVis);
      this.transformHelper.visible = prevTransformVis;
      this.renderer.setPixelRatio(prevDpr);
      this.renderer.setSize(prevWidth, prevHeight, false);
      if (wasLiveWireframe) {
        this.liveWireframe.sync(this.scene, this.avatarRoot, this.currentVrm, true);
      }
    }
  }

  public renameActiveModel(id: string, name: string): void {
    if (this.currentModelInfo && this.currentModelInfo.id === id) {
      this.currentModelInfo = { ...this.currentModelInfo, title: name };
    }
  }

  /**
   * Dispose ONLY the currently active VRM GPU resources and mixer bindings.
   * Never removes loaded animations from the library.
   */
  private disposeActiveVrmOnly(): void {
    this.liveWireframe.detach(this.scene);
    this.transformControls.detach();
    this.transformHelper.visible = false;

    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.currentVrm) {
        this.mixer.uncacheRoot(this.currentVrm.scene);
      }
    }
    this.activeAction = null;
    this.layers.clear();
    for (const rec of this.clips.values()) {
      rec.clip = null;
      rec.additiveClip = null;
      rec.info = {
        ...rec.info,
        compatible: undefined,
      };
    }

    this.clearWardrobeFlashTimer();
    this.wardrobeController.attachVrm(null, null);
    this.setWardrobePickMode(false);
    if (this.currentVrm) {
      detachSpringBoneGuard(this.currentVrm);
      this.avatarRoot.remove(this.currentVrm.scene);
      VRMUtils.deepDispose(this.currentVrm.scene);
      this.currentVrm = null;
    }
    this.geometryProfile = null;
    this.lastSpringGuardAdded = null;
    this.lookController.attachVrm(null, null);
    this.emitWardrobeState();
    this.restSoleBaseline = null;
    this.rawRestSoleBaseline = null;
    this.soleGrounder = null;
    this.rawModelHealth = null;
    this.repairPreviewPatch = null;
    this.mixer = null;
    this.currentModelInfo = null;
    this.frameCount = 0;
    this.simTimeSec = 0;

    this.avatarRoot.position.set(0, 0, 0);
    this.avatarRoot.rotation.set(0, 0, 0);
    this.avatarRoot.scale.set(1, 1, 1);
    this.avatarRoot.updateMatrixWorld(true);
  }

  private rebindAnimationsForCurrentVrm(
    desiredActiveClipId: string | null,
    desiredPlaying: boolean,
    desiredTimeSec: number,
    desiredLayers: LayerConfig[],
    modelTitle: string,
  ): void {
    this.compatibilityMessage = null;
    this.activeAction = null;
    this.layers.clear();

    if (!this.currentVrm || !this.mixer) {
      this.emitAnimationState();
      return;
    }

    // Bind every stored animation in the library against the new VRM
    for (const rec of this.clips.values()) {
      try {
        const bound = bindAnimationSourceToVrm(
          rec.source,
          this.currentVrm,
          rec.info.name,
          this.restSoleBaseline,
          this.geometryProfile,
        );
        rec.clip = bound.clip;
        rec.additiveClip = null;
        rec.info = {
          ...rec.info,
          duration: Number(bound.duration.toFixed(4)),
          trackCount: bound.clip.tracks.length,
          boneCount: bound.boneCount,
          expressionCount: bound.expressionCount,
          warnings: bound.warnings,
          compatible: true,
          ...this.extractRetargetClipMeta(rec.source),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Animation "${rec.info.name}" does not fit "${modelTitle}".`;
        rec.clip = null;
        rec.additiveClip = null;
        rec.info = {
          ...rec.info,
          trackCount: 0,
          warnings: [msg],
          compatible: false,
          ...this.extractRetargetClipMeta(rec.source),
        };
      }
    }

    const compatNotes: string[] = [];

    // Restore base clip selection
    if (desiredActiveClipId && this.clips.has(desiredActiveClipId)) {
      const rec = this.clips.get(desiredActiveClipId)!;
      if (rec.clip) {
        const action = this.mixer.clipAction(rec.clip);
        action.stop();
        this.configureActionLoop(action);
        action.stopFading().stopWarping().reset();
        action.enabled = true;
        action.paused = false;
        action.setEffectiveTimeScale(1);
        action.setEffectiveWeight(1);
        action.play();
        const dur = Math.max(rec.info.duration, 0.001);
        action.time = this.animLoop
          ? ((desiredTimeSec % dur) + dur) % dur
          : THREE.MathUtils.clamp(desiredTimeSec, 0, dur);

        this.activeClipId = rec.id;
        this.activeAction = action;
        this.animPlaying = desiredPlaying;
        this.resumeAnimOnModelLoad = desiredPlaying;
        this.syncActiveSpringBoneGuard();
      } else {
        compatNotes.push(
          `Animation "${rec.info.name}" does not fit "${modelTitle}". Returned to rest pose.`,
        );
        this.activeClipId = null;
        this.activeAction = null;
        this.animPlaying = false;
        this.resumeAnimOnModelLoad = false;
      }
    } else {
      this.activeClipId = null;
      this.activeAction = null;
      this.animPlaying = false;
    }

    // Restore active layers that fit the new model
    this.layerConfigs.clear();
    for (const cfg of desiredLayers) {
      if (cfg.clipId === this.activeClipId) continue;
      const rec = this.clips.get(cfg.clipId);
      if (!rec) continue;
      if (!rec.clip) {
        compatNotes.push(`Layered animation "${rec.info.name}" does not fit "${modelTitle}" and was turned off.`);
        continue;
      }

      let sourceClip = rec.clip;
      if (cfg.additive) {
        const cloned = rec.clip.clone();
        cloned.name = `${rec.clip.name}__additive`;
        THREE.AnimationUtils.makeClipAdditive(cloned);
        rec.additiveClip = cloned;
        sourceClip = cloned;
      }

      const action = this.mixer.clipAction(sourceClip);
      action.blendMode = cfg.additive
        ? THREE.AdditiveAnimationBlendMode
        : THREE.NormalAnimationBlendMode;
      this.configureActionLoop(action);
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(cfg.weight);
      action.play();
      const lDur = Math.max(rec.info.duration, 0.001);
      action.time = this.animLoop ? desiredTimeSec % lDur : Math.min(desiredTimeSec, lDur);

      this.layerConfigs.set(cfg.clipId, { ...cfg });
      this.layers.set(cfg.clipId, { ...cfg, action });
    }

    if (compatNotes.length > 0) {
      this.compatibilityMessage = compatNotes.join(' ');
    }

    this.resetVrmPoseAndExpressions();
    if (this.activeAction || this.layers.size > 0) {
      this.mixer.update(0);
      this.currentVrm.update(0);
    }
    this.emitAnimationState();
  }

  public unloadModel(resetView = true, instantFrame = false): void {
    // Clearing the viewport returns animation selection to None while keeping all imported clips in the library.
    // (Direct model switching uses loadVrm -> disposeActiveVrmOnly so active animations still carry over between models.)
    this.clearPoseSculptSession(false);
    this.activeClipId = null;
    this.activeAction = null;
    this.animPlaying = false;
    this.resumeAnimOnModelLoad = false;
    this.savedAnimTimeSec = 0;
    this.layers.clear();
    this.layerConfigs.clear();
    this.compatibilityMessage = null;

    this.disposeActiveVrmOnly();
    this.emitAvatarTransform();
    this.emitAnimationState();
    this.emitLookState();

    if (resetView) {
      this.setCameraPreset('perspective', instantFrame);
    }
    this.renderLiveFrame();
  }

  private resetVrmPoseAndExpressions(): void {
    if (!this.currentVrm) return;
    this.currentVrm.humanoid?.resetNormalizedPose();
    const exprMgr = this.currentVrm.expressionManager;
    if (exprMgr) {
      for (const expr of exprMgr.expressions) {
        exprMgr.setValue(expr.expressionName, 0);
      }
    }
    this.lookController.applyManualExpressionsToVrm();
    this.lookController.syncLookAtTargetPosition();
    this.currentVrm.update(0);
  }

  /**
   * Re-evaluate active clip & layers from a clean rest pose while invalidating Three.js
   * PropertyMixer ping-pong comparison buffers so unchanged/single-frame tracks still apply.
   */
  private reevaluateActiveAnimations(): void {
    this.resetVrmPoseAndExpressions();
    if (!this.mixer || !this.currentVrm) return;
    if (!this.activeAction && this.layers.size === 0) return;

    const actions: THREE.AnimationAction[] = [];
    if (this.activeAction) actions.push(this.activeAction);
    for (const layer of this.layers.values()) actions.push(layer.action);

    for (const a of actions) a.enabled = false;
    this.mixer.update(0);
    for (const a of actions) a.enabled = true;
    this.mixer.update(0);
    this.currentVrm.update(0);
  }

  private clearAllAnimations(resetPose = true): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.currentVrm) {
        this.mixer.uncacheRoot(this.currentVrm.scene);
      }
    }
    this.clips.clear();
    this.layerConfigs.clear();
    this.layers.clear();
    this.activeClipId = null;
    this.activeAction = null;
    this.animPlaying = false;
    this.resumeAnimOnModelLoad = false;
    this.savedAnimTimeSec = 0;
    this.compatibilityMessage = null;
    if (resetPose) {
      this.resetVrmPoseAndExpressions();
    }
  }

  private stopNonLayerActions(keepAction?: THREE.AnimationAction | null): void {
    if (!this.mixer) return;
    const layerActions = new Set(Array.from(this.layers.values()).map((l) => l.action));
    for (const rec of this.clips.values()) {
      if (!rec.clip) continue;
      const act = this.mixer.existingAction(rec.clip);
      if (act && act !== keepAction && !layerActions.has(act)) {
        act.stop();
      }
    }
  }

  private configureActionLoop(action: THREE.AnimationAction): void {
    if (this.animLoop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
  }

  private getCurrentClipTime(): number {
    if (!this.activeClipId) return 0;
    const record = this.clips.get(this.activeClipId);
    if (!record) return 0;
    if (!this.activeAction) {
      return Number(THREE.MathUtils.clamp(this.savedAnimTimeSec, 0, Math.max(record.info.duration, 0.001)).toFixed(4));
    }
    const duration = Math.max(record.info.duration, 0.001);
    const raw = this.activeAction.time;
    if (this.animLoop) {
      const wrapped = ((raw % duration) + duration) % duration;
      return Number(wrapped.toFixed(4));
    }
    return Number(THREE.MathUtils.clamp(raw, 0, duration).toFixed(4));
  }

  public getLivePlaybackClock(): {
    playing: boolean;
    timeSec: number;
    duration: number;
    speed: number;
    loop: boolean;
    activeClipId: string | null;
  } {
    const activeRecord = this.activeClipId ? this.clips.get(this.activeClipId) : undefined;
    const duration = activeRecord ? Math.max(activeRecord.info.duration, 0) : 0;
    let timeSec = 0;
    if (activeRecord) {
      if (!this.activeAction) {
        timeSec = THREE.MathUtils.clamp(this.savedAnimTimeSec, 0, Math.max(duration, 0.001));
      } else {
        const raw = this.activeAction.time;
        const safeDur = Math.max(duration, 0.001);
        timeSec = this.animLoop
          ? ((raw % safeDur) + safeDur) % safeDur
          : THREE.MathUtils.clamp(raw, 0, safeDur);
      }
    }
    return {
      playing: Boolean(this.currentVrm && this.animPlaying && activeRecord),
      timeSec,
      duration,
      speed: this.animSpeed,
      loop: this.animLoop,
      activeClipId: this.activeClipId,
    };
  }

  public getAnimationState(): AnimationState {
    if (this.clips.size === 0) {
      return {
        ...EMPTY_ANIMATION_STATE,
        loop: this.animLoop,
        speed: Number(this.animSpeed.toFixed(3)),
        compatibilityMessage: this.compatibilityMessage,
      };
    }

    const activeRecord = this.activeClipId ? this.clips.get(this.activeClipId) : undefined;
    const duration = activeRecord ? Number(activeRecord.info.duration.toFixed(4)) : 0;

    const layers: ActiveAnimationLayer[] = Array.from(this.layerConfigs.values()).map((cfg) => {
      const rec = this.clips.get(cfg.clipId);
      const boundEntry = this.layers.get(cfg.clipId);
      const lDur = rec ? Math.max(rec.info.duration, 0.001) : 1;
      const rawT = boundEntry ? boundEntry.action.time : this.savedAnimTimeSec;
      const tSec = this.animLoop
        ? ((rawT % lDur) + lDur) % lDur
        : THREE.MathUtils.clamp(rawT, 0, lDur);
      return {
        clipId: cfg.clipId,
        name: rec?.info.name ?? cfg.clipId,
        weight: Number(cfg.weight.toFixed(3)),
        additive: cfg.additive,
        timeSec: Number(tSec.toFixed(4)),
      };
    });

    return {
      clips: Array.from(this.clips.values()).map((r) => ({ ...r.info, warnings: [...r.info.warnings] })),
      activeClipId: this.activeClipId,
      activeClipName: activeRecord?.info.name ?? null,
      isRestPose: this.activeClipId === null && layers.length === 0,
      playing: Boolean(this.currentVrm && this.animPlaying),
      timeSec: this.getCurrentClipTime(),
      duration,
      speed: Number(this.animSpeed.toFixed(3)),
      loop: this.animLoop,
      layers,
      compatibilityMessage: this.compatibilityMessage,
    };
  }

  private emitAnimationState(): void {
    this.lastAnimEmitMs = performance.now();
    this.callbacks.onAnimationChange?.(this.getAnimationState());
  }

  public hasAnimationClip(clipId: string): boolean {
    return this.clips.has(clipId);
  }

  public renameAnimation(clipId: string, name: string): AnimationState {
    const rec = this.clips.get(clipId);
    if (!rec) {
      throw new Error('NO_ANIMATION_LOADED');
    }
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error('Animation name cannot be empty.');
    }
    rec.info = { ...rec.info, name: trimmed };
    rec.source = { ...rec.source, name: trimmed };
    if (rec.clip) rec.clip.name = trimmed;
    this.emitAnimationState();
    return this.getAnimationState();
  }

  private extractRetargetClipMeta(
    source: ParsedAnimationSource,
  ): Pick<
    LoadedAnimationClipInfo,
    'retargetable' | 'polished' | 'rigProfile' | 'retargetConfig' | 'mappingSummary'
  > {
    if (!source.sourceMotion) {
      return { retargetable: false, polished: false };
    }
    const normalized = source.retargetConfig
      ? normalizeRetargetConfig(source.retargetConfig)
      : { ...DEFAULT_RETARGET_CONFIG };
    const report = source.mappingReport;
    return {
      retargetable: true,
      polished: hasActivePolishEdits(normalized) && !normalized.bypassRaw,
      rigProfile: report?.profileName,
      retargetConfig: normalized,
      ...(report
        ? {
            mappingSummary: {
              matchedCount: report.matchedCount,
              unmappedCount: report.unmappedCount,
              missingCore: [...report.missingCore],
              missingOptionalCount: report.missingOptional.length,
            },
          }
        : {}),
    };
  }

  public async loadAnimation(options: {
    id?: string;
    fileName: string;
    displayName?: string;
    buffer?: ArrayBuffer;
    json?: unknown;
    retargetConfig?: RetargetConfig;
    autoPlay?: boolean;
    skipActivate?: boolean;
  }): Promise<{ clip: LoadedAnimationClipInfo; state: AnimationState; parsed: ParsedAnimationSource }> {
    const parsed = await parseAnimationSource({
      fileName: options.fileName,
      buffer: options.buffer,
      json: options.json,
      displayName: options.displayName,
      retargetConfig: options.retargetConfig,
    });

    const id = options.id || `clip-${++this.clipSeq}`;

    // If an identical clipId is already registered, activate only when a model is open
    const existing = this.clips.get(id);
    if (existing) {
      if (!options.skipActivate && options.autoPlay !== false && this.currentVrm && this.mixer) {
        this.playAnimation(id, false);
      }
      return { clip: existing.info, state: this.getAnimationState(), parsed: existing.source };
    }

    let boundClip: THREE.AnimationClip | null = null;
    let duration = parsed.duration;
    let trackCount = 0;
    let boneCount = parsed.boneCount;
    let expressionCount = parsed.expressionCount;
    let warnings: string[] = [];
    let compatible: boolean | undefined = undefined;

    if (this.currentVrm && this.mixer) {
      try {
        const bound = bindAnimationSourceToVrm(
          parsed,
          this.currentVrm,
          parsed.name,
          this.restSoleBaseline,
          this.geometryProfile,
        );
        boundClip = bound.clip;
        duration = bound.duration;
        trackCount = bound.clip.tracks.length;
        boneCount = bound.boneCount;
        expressionCount = bound.expressionCount;
        warnings = bound.warnings;
        compatible = true;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : `Animation "${parsed.name}" does not fit the open avatar.`;
        compatible = false;
        warnings = [msg];
      }
    }

    const info: LoadedAnimationClipInfo = {
      id,
      name: parsed.name,
      fileName: parsed.fileName,
      format: parsed.format,
      sizeBytes: parsed.sizeBytes,
      duration: Number(duration.toFixed(4)),
      trackCount,
      boneCount,
      expressionCount,
      warnings,
      compatible,
      ...this.extractRetargetClipMeta(parsed),
    };

    const record: ClipRecord = {
      id,
      info,
      source: parsed,
      clip: boundClip,
      additiveClip: null,
    };
    this.clips.set(id, record);

    if (parsed.defaultLoop !== undefined && !options.skipActivate) {
      this.animLoop = parsed.defaultLoop;
    }

    const shouldActivate =
      !options.skipActivate && (options.autoPlay !== false || !this.activeClipId);

    if (shouldActivate) {
      if (this.currentVrm && this.mixer) {
        if (record.clip) {
          this.compatibilityMessage = null;
          this.stopNonLayerActions();
          this.resetVrmPoseAndExpressions();

          const action = this.mixer.clipAction(record.clip);
          action.stop();
          this.configureActionLoop(action);
          action.stopFading().stopWarping().reset();
          action.enabled = true;
          action.paused = false;
          action.setEffectiveTimeScale(1);
          action.setEffectiveWeight(1);
          action.play();

          this.activeClipId = id;
          this.activeAction = action;
          this.animPlaying = options.autoPlay !== false;
          this.resumeAnimOnModelLoad = this.animPlaying;
          this.savedAnimTimeSec = 0;
          this.syncActiveSpringBoneGuard();

          // Evaluate t=0 pose immediately so frame 0 is rendered deterministically
          this.mixer.update(0);
          this.currentVrm.update(0);
          this.renderLiveFrame();
        } else {
          // Valid animation file, but does not fit the currently active model -> rest pose + clear message
          this.compatibilityMessage =
            warnings[0] ||
            `Animation "${record.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}". Returned to rest pose.`;
          this.stopNonLayerActions();
          this.activeClipId = null;
          this.activeAction = null;
          this.animPlaying = false;
          this.resumeAnimOnModelLoad = false;
          this.resetVrmPoseAndExpressions();
          this.renderLiveFrame();
        }
      } else {
        // No model open — keep imported clip in the library with None selected until a model is open
        this.compatibilityMessage = null;
        this.activeClipId = null;
        this.activeAction = null;
        this.animPlaying = false;
        this.resumeAnimOnModelLoad = false;
        this.savedAnimTimeSec = 0;
      }
    }

    this.emitAnimationState();
    return { clip: info, state: this.getAnimationState(), parsed };
  }

  public unloadAnimation(clipId?: string, all = false): AnimationState {
    if (this.clips.size === 0) {
      return this.getAnimationState();
    }

    if (all || (!clipId && this.clips.size <= 1)) {
      this.clearAllAnimations(true);
      this.renderLiveFrame();
      this.emitAnimationState();
      return this.getAnimationState();
    }

    const targetId = clipId ?? this.activeClipId;
    if (!targetId || !this.clips.has(targetId)) {
      throw new Error('NO_ANIMATION_LOADED');
    }

    const record = this.clips.get(targetId)!;
    const layerEntry = this.layers.get(targetId);
    if (layerEntry) {
      layerEntry.action.stop();
      this.layers.delete(targetId);
    }
    this.layerConfigs.delete(targetId);

    if (this.activeClipId === targetId) {
      this.activeAction?.stop();
      this.activeAction = null;
      this.activeClipId = null;
      this.savedAnimTimeSec = 0;
      if (this.layerConfigs.size === 0) {
        this.animPlaying = false;
        this.resumeAnimOnModelLoad = false;
      }
    }

    if (this.mixer) {
      if (record.clip) {
        this.mixer.uncacheClip(record.clip);
      }
      if (record.additiveClip) {
        this.mixer.uncacheClip(record.additiveClip);
      }
    }
    this.clips.delete(targetId);

    // Re-evaluate remaining active tracks from a clean rest pose so no stale bone transforms remain
    this.reevaluateActiveAnimations();

    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  private resolveClipRecord(clipId?: string): ClipRecord {
    const id = clipId ?? this.activeClipId ?? this.clips.keys().next().value;
    if (!id) throw new Error('NO_ANIMATION_LOADED');
    const record = this.clips.get(id);
    if (!record) throw new Error('NO_ANIMATION_LOADED');
    return record;
  }

  public getAnimationRetargetInfo(clipId?: string): AnimationRetargetSummary {
    const record = this.resolveClipRecord(clipId);
    if (!record.source.sourceMotion) {
      throw new RetargetPipelineError(
        'RETARGET_UNSUPPORTED',
        `Animation "${record.info.name}" (${record.info.format}) does not support Polish Studio / retargeting.`,
        { clipId: record.id, format: record.info.format },
      );
    }

    const motion = record.source.sourceMotion;
    const config = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    const hints = this.currentVrm
      ? extractTargetVrmRetargetHints(this.currentVrm, this.restSoleBaseline, this.geometryProfile)
      : null;
    const retargeted =
      record.source.lastRetargeted ?? retargetSourceMotion(motion, config, hints);
    record.source.mappingReport = retargeted.mappingReport;
    record.source.lastRetargeted = retargeted;

    // Sync Case 4 runtime SpringBone audit report with actual attached guard colliders
    let autoCleanupReport = retargeted.autoCleanupReport ?? null;
    if (autoCleanupReport && autoCleanupReport.cases.length > 0 && this.geometryProfile) {
      const case4Enabled = config.autoCleanup.enabled && config.autoCleanup.cases.case4SpringBones && !config.bypassRaw;
      const updatedCase4 = buildCase4Report(
        this.geometryProfile.springAudit,
        case4Enabled,
        case4Enabled ? this.lastSpringGuardAdded : null,
      );
      const updatedCases = autoCleanupReport.cases.map((c) =>
        c.id === 'case4' ? updatedCase4 : c,
      );
      let fixedCount = 0;
      let unresolvedCount = 0;
      let cleanCount = 0;
      let skippedCount = 0;
      for (const r of updatedCases) {
        if (r.status === 'fixed') fixedCount++;
        else if (r.status === 'unresolved') unresolvedCount++;
        else if (r.status === 'clean') cleanCount++;
        else if (r.status === 'skipped') skippedCount++;
      }
      autoCleanupReport = {
        ...autoCleanupReport,
        cases: updatedCases,
        fixedCount,
        unresolvedCount,
        cleanCount,
        skippedCount,
        overallStatus:
          unresolvedCount > 0 ? 'unresolved' : fixedCount > 0 ? 'fixed' : 'clean',
      };
    }

    const sourceBones = motion.orderedNodeIds
      .map((id) => motion.nodes[id]?.name)
      .filter((n): n is string => Boolean(n));

    return {
      clipId: record.id,
      name: record.info.name,
      format: record.info.format,
      isNativeVrm: Boolean(motion.isNativeVrm),
      sourceBones,
      availableVrmBones: VRM_HUMAN_BONE_NAMES,
      mappingReport: retargeted.mappingReport,
      config,
      applied: {
        appliedHipsScale: retargeted.appliedHipsScale,
        appliedRootYawDeg: retargeted.appliedRootYawDeg,
        centerOriginApplied: retargeted.centerOriginApplied,
        sourceHipsHeight: Number(retargeted.sourceHipsHeight.toFixed(4)),
        restHipsHeight: Number(retargeted.restHipsHeight.toFixed(4)),
        foldedUpperChest: retargeted.foldedUpperChest,
        aPoseAlignedBones: [...retargeted.aPoseAlignedBones],
        groundingMode: retargeted.groundingMode,
        floorClampOffsetY: retargeted.floorClampOffsetY,
        groundingOffsetY: retargeted.groundingOffsetY,
        groundingDriftRemovedY: retargeted.groundingDriftRemovedY,
        inPlaceApplied: retargeted.inPlaceApplied,
        denoiseApplied: retargeted.denoiseApplied,
        spikesRemoved: retargeted.spikesRemoved,
        synthesizedFingerBones: retargeted.synthesizedFingerBones,
        expressionCount: retargeted.expressionCount,
        bypassRaw: retargeted.bypassRaw,
        frameCount: retargeted.frameCount,
        duration: Number(retargeted.duration.toFixed(4)),
        sourceDuration: Number(retargeted.sourceDuration.toFixed(4)),
        trimmed: retargeted.trimmed,
        loopBlendSec: retargeted.loopBlendSec,
        activePoseTweaks: retargeted.activePoseTweaks,
        activePoseKeyframes: retargeted.activePoseKeyframes,
        activeFootPins: retargeted.activeFootPins,
        activeHandTargets: retargeted.activeHandTargets,
        compression: { ...retargeted.compression },
        warnings: [...retargeted.warnings],
      },
      autoCleanupReport,
    };
  }

  public analyzeAnimation(clipId?: string, evaluateRaw = false): ClipDiagnosticsReport {
    const record = this.resolveClipRecord(clipId);
    if (!record.source.sourceMotion) {
      throw new RetargetPipelineError(
        'RETARGET_UNSUPPORTED',
        `Animation "${record.info.name}" (${record.info.format}) does not support clip diagnostics.`,
        { clipId: record.id, format: record.info.format },
      );
    }

    const motion = record.source.sourceMotion;
    const hints = this.currentVrm
      ? extractTargetVrmRetargetHints(this.currentVrm, this.restSoleBaseline, this.geometryProfile)
      : null;
    const baseCfg = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    const evalCfg = evaluateRaw ? { ...baseCfg, bypassRaw: true } : baseCfg;
    const retargeted =
      !evaluateRaw && record.source.lastRetargeted
        ? record.source.lastRetargeted
        : retargetSourceMotion(motion, evalCfg, hints);

    return analyzeMotionClip(retargeted, {
      clipId: record.id,
      format: record.info.format,
      evaluatedAs: evaluateRaw || baseCfg.bypassRaw ? 'raw' : 'polished',
      targetVrmHints: hints,
    });
  }

  private syncActiveSpringBoneGuard(): void {
    if (!this.currentVrm) {
      this.lastSpringGuardAdded = null;
      return;
    }
    const rec = this.activeClipId ? this.clips.get(this.activeClipId) : null;
    const cfg = rec?.source.retargetConfig
      ? normalizeRetargetConfig(rec.source.retargetConfig)
      : null;
    const case4Active = Boolean(
      cfg &&
        cfg.autoCleanup.enabled &&
        cfg.autoCleanup.cases.case4SpringBones &&
        !cfg.bypassRaw,
    );
    this.lastSpringGuardAdded = syncSpringBoneGuard(
      this.currentVrm,
      this.geometryProfile,
      case4Active,
    );
  }

  public autoPolishAnimation(clipId?: string): {
    summary: AnimationRetargetSummary;
    diagnostics: ClipDiagnosticsReport;
    state: AnimationState;
  } {
    const record = this.resolveClipRecord(clipId);
    const rawReport = this.analyzeAnimation(record.id, true);
    const prevCfg = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    // Unify Auto-Polish with the full Automatic Animation Cleanup Pipeline so one click
    // runs the verified scientific pipeline (plus optional natural hands/blink when missing)
    const patch: Partial<RetargetConfig> = {
      ...(rawReport.recommendedPatch.hands ? { hands: rawReport.recommendedPatch.hands } : {}),
      ...(rawReport.recommendedPatch.face ? { face: rawReport.recommendedPatch.face } : {}),
      ...(rawReport.recommendedPatch.cleanup ? { cleanup: rawReport.recommendedPatch.cleanup } : {}),
      autoCleanup: {
        ...prevCfg.autoCleanup,
        enabled: true,
      },
      bypassRaw: false,
    };
    const { summary, state } = this.updateAnimationRetargetConfig(record.id, patch, false);
    const postReport = this.analyzeAnimation(record.id, false);
    return { summary, diagnostics: postReport, state };
  }

  public updateAnimationRetargetConfig(
    clipId: string | undefined,
    patch: Partial<RetargetConfig> | null,
    reset = false,
  ): { summary: AnimationRetargetSummary; state: AnimationState } {
    const record = this.resolveClipRecord(clipId);
    if (!record.source.sourceMotion) {
      throw new RetargetPipelineError(
        'RETARGET_UNSUPPORTED',
        `Animation "${record.info.name}" (${record.info.format}) does not support Polish Studio / retargeting settings.`,
        { clipId: record.id, format: record.info.format },
      );
    }

    const prevConfig = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    let mergedGrounding = prevConfig.grounding;
    if (!reset) {
      if (patch?.grounding !== undefined) {
        mergedGrounding = { ...prevConfig.grounding, ...patch.grounding };
      } else if (patch?.floorClamp !== undefined) {
        mergedGrounding = {
          ...prevConfig.grounding,
          mode: patch.floorClamp
            ? prevConfig.grounding.mode === 'off'
              ? 'clamp'
              : prevConfig.grounding.mode
            : 'off',
        };
      }
    }

    const merged: Partial<RetargetConfig> = reset
      ? { ...DEFAULT_RETARGET_CONFIG }
      : {
          ...prevConfig,
          ...patch,
          boneMapOverrides:
            patch?.boneMapOverrides !== undefined
              ? { ...prevConfig.boneMapOverrides, ...patch.boneMapOverrides }
              : prevConfig.boneMapOverrides,
          limbRollOffsetsDeg:
            patch?.limbRollOffsetsDeg !== undefined
              ? { ...prevConfig.limbRollOffsetsDeg, ...patch.limbRollOffsetsDeg }
              : prevConfig.limbRollOffsetsDeg,
          poseTweaks:
            patch?.poseTweaks !== undefined ? patch.poseTweaks : prevConfig.poseTweaks,
          poseKeyframes:
            patch?.poseKeyframes !== undefined ? patch.poseKeyframes : prevConfig.poseKeyframes,
          poseKeyframeMode:
            patch?.poseKeyframeMode !== undefined
              ? patch.poseKeyframeMode
              : prevConfig.poseKeyframeMode,
          poseSequence:
            patch?.poseSequence !== undefined
              ? { ...prevConfig.poseSequence, ...patch.poseSequence }
              : prevConfig.poseSequence,
          grounding: mergedGrounding,
          denoise:
            patch?.denoise !== undefined
              ? { ...prevConfig.denoise, ...patch.denoise }
              : prevConfig.denoise,
          hands:
            patch?.hands !== undefined
              ? {
                  ...prevConfig.hands,
                  ...patch.hands,
                  windows:
                    patch.hands.windows !== undefined
                      ? patch.hands.windows
                      : prevConfig.hands.windows,
                }
              : prevConfig.hands,
          face:
            patch?.face !== undefined
              ? {
                  ...prevConfig.face,
                  ...patch.face,
                  expressions:
                    patch.face.expressions !== undefined
                      ? patch.face.expressions
                      : prevConfig.face.expressions,
                }
              : prevConfig.face,
          cleanup:
            patch?.cleanup !== undefined
              ? { ...prevConfig.cleanup, ...patch.cleanup }
              : prevConfig.cleanup,
          autoCleanup:
            patch?.autoCleanup !== undefined
              ? {
                  ...prevConfig.autoCleanup,
                  ...patch.autoCleanup,
                  cases:
                    patch.autoCleanup.cases !== undefined
                      ? { ...prevConfig.autoCleanup.cases, ...patch.autoCleanup.cases }
                      : prevConfig.autoCleanup.cases,
                }
              : prevConfig.autoCleanup,
        };

    // Clean explicit undefined keys in boneMapOverrides (undefined means clear override back to auto)
    if (!reset && patch?.boneMapOverrides) {
      for (const [k, v] of Object.entries(patch.boneMapOverrides)) {
        if (v === undefined && merged.boneMapOverrides) {
          delete merged.boneMapOverrides[k];
        }
      }
    }

    const nextConfig = normalizeRetargetConfig(merged);
    const oldConfig = record.source.retargetConfig;
    const oldMapping = record.source.mappingReport;
    const oldRetargeted = record.source.lastRetargeted;

    // Validate & re-evaluate non-destructively (rolls back if user unmaps a core bone)
    try {
      record.source.retargetConfig = nextConfig;
      if (this.currentVrm && this.mixer) {
        const wasActive = this.activeClipId === record.id;
        const wasPlaying = this.animPlaying;
        const prevTime = wasActive ? this.getCurrentClipTime() : this.savedAnimTimeSec;
        const existingLayerCfg = this.layerConfigs.get(record.id);

        const case4Active =
          nextConfig.autoCleanup.enabled &&
          nextConfig.autoCleanup.cases.case4SpringBones &&
          !nextConfig.bypassRaw;
        this.lastSpringGuardAdded = syncSpringBoneGuard(
          this.currentVrm,
          this.geometryProfile,
          case4Active,
        );

        const bound = bindAnimationSourceToVrm(
          record.source,
          this.currentVrm,
          record.info.name,
          this.restSoleBaseline,
          this.geometryProfile,
        );

        // Uncache old Three.js clip before swapping
        if (wasActive && this.activeAction) {
          this.activeAction.stop();
          this.activeAction = null;
        }
        const existingLayer = this.layers.get(record.id);
        if (existingLayer) {
          existingLayer.action.stop();
          this.layers.delete(record.id);
        }
        if (record.clip) this.mixer.uncacheClip(record.clip);
        if (record.additiveClip) this.mixer.uncacheClip(record.additiveClip);

        record.clip = bound.clip;
        record.additiveClip = null;
        record.source.boneCount = bound.boneCount;
        record.source.expressionCount = bound.expressionCount;
        record.info = {
          ...record.info,
          duration: Number(bound.duration.toFixed(4)),
          trackCount: bound.clip.tracks.length,
          boneCount: bound.boneCount,
          expressionCount: bound.expressionCount,
          warnings: bound.warnings,
          compatible: true,
          ...this.extractRetargetClipMeta(record.source),
        };

        if (wasActive) {
          this.resetVrmPoseAndExpressions();
          const action = this.mixer.clipAction(record.clip);
          action.stop();
          this.configureActionLoop(action);
          action.stopFading().stopWarping().reset();
          action.enabled = true;
          action.paused = false;
          action.setEffectiveTimeScale(1);
          action.setEffectiveWeight(1);
          action.play();
          const dur = Math.max(record.info.duration, 0.001);
          action.time = this.animLoop ? prevTime % dur : Math.min(prevTime, dur);
          this.activeAction = action;
          this.animPlaying = wasPlaying;
          this.savedAnimTimeSec = action.time;
        } else if (existingLayerCfg) {
          let layerClip = record.clip;
          if (existingLayerCfg.additive) {
            const cloned = record.clip.clone();
            cloned.name = `${record.clip.name}__additive`;
            THREE.AnimationUtils.makeClipAdditive(cloned);
            record.additiveClip = cloned;
            layerClip = cloned;
          }
          const action = this.mixer.clipAction(layerClip);
          action.blendMode = existingLayerCfg.additive
            ? THREE.AdditiveAnimationBlendMode
            : THREE.NormalAnimationBlendMode;
          action.stop();
          this.configureActionLoop(action);
          action.reset();
          action.enabled = true;
          action.paused = false;
          action.setEffectiveTimeScale(1);
          action.setEffectiveWeight(existingLayerCfg.weight);
          action.play();
          this.layers.set(record.id, { ...existingLayerCfg, action });
        }

        this.mixer.update(0);
        this.currentVrm.update(0);
        this.renderLiveFrame();
      } else {
        const retargeted = retargetSourceMotion(record.source.sourceMotion, nextConfig, null);
        record.source.mappingReport = retargeted.mappingReport;
        record.source.lastRetargeted = retargeted;
        record.info = {
          ...record.info,
          duration: Number(retargeted.duration.toFixed(4)),
          boneCount: retargeted.bones.length,
          expressionCount: retargeted.expressions.length,
          warnings: retargeted.warnings,
          ...this.extractRetargetClipMeta(record.source),
        };
      }
    } catch (err) {
      record.source.retargetConfig = oldConfig;
      record.source.mappingReport = oldMapping;
      record.source.lastRetargeted = oldRetargeted;
      throw err;
    }

    this.emitAnimationState();
    return {
      summary: this.getAnimationRetargetInfo(record.id),
      state: this.getAnimationState(),
    };
  }

  public getPoseTelemetry(options?: {
    timeSec?: number;
    timesSec?: number[];
    includeAllBones?: boolean;
    includeRotations?: boolean;
  }): PoseTelemetry | BatchPoseTelemetry {
    if (!this.currentVrm || !this.currentModelInfo) {
      throw new Error('NO_MODEL_LOADED');
    }

    const sampleCurrent = (): PoseTelemetry => {
      this.avatarRoot.updateMatrixWorld(true);
      const activeRecord = this.activeClipId ? this.clips.get(this.activeClipId) ?? null : null;
      const duration = activeRecord?.info.duration ?? 0;
      const timeSec = this.activeClipId ? this.getCurrentClipTime() : 0;

      return computePoseTelemetry({
        vrm: this.currentVrm!,
        modelId: this.currentModelInfo!.id,
        modelName: this.currentModelInfo!.title,
        vrmVersion: this.currentModelInfo!.vrmVersion,
        avatarHeight: this.currentModelInfo!.height,
        cameraPosition: this.activeCamera.position,
        restSoleBaseline: this.restSoleBaseline,
        activeClipId: activeRecord?.id ?? null,
        activeClipName: activeRecord?.info.name ?? null,
        timeSec,
        duration,
        includeAllBones: options?.includeAllBones,
        includeRotations: options?.includeRotations,
      });
    };

    if (options?.timesSec && options.timesSec.length > 0) {
      const prevPlaying = this.animPlaying;
      const prevTime = this.activeClipId ? this.getCurrentClipTime() : this.savedAnimTimeSec;
      const samples: PoseTelemetry[] = [];
      for (const t of options.timesSec) {
        if (this.activeClipId) {
          this.scrubAnimation(t);
        } else if (this.mixer) {
          this.mixer.update(0);
          this.currentVrm.update(0);
        }
        samples.push(sampleCurrent());
      }
      if (this.activeClipId) {
        this.scrubAnimation(prevTime);
        if (prevPlaying) {
          this.playAnimation(this.activeClipId, false);
        }
      }
      return { samples };
    }

    if (options?.timeSec !== undefined && this.activeClipId) {
      this.scrubAnimation(options.timeSec);
    } else if (this.mixer && !this.sculptActive) {
      this.mixer.update(0);
      this.currentVrm.update(0);
    }

    return sampleCurrent();
  }

  private roundDeg1(n: number): number {
    if (!Number.isFinite(n)) return 0;
    const r = Math.round(n * 10) / 10;
    return Object.is(r, -0) ? 0 : r;
  }

  private readCanonicalBoneEulerDeg(bone: VrmHumanBoneName): [number, number, number] | null {
    if (!this.currentVrm?.humanoid) return null;
    const node = this.currentVrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) return null;
    const isVrm0 = this.currentVrm.meta?.metaVersion === '0';
    const q = node.quaternion.clone().normalize();
    if (isVrm0) {
      q.set(-q.x, q.y, -q.z, q.w);
    }
    const euler = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    return [
      this.roundDeg1(THREE.MathUtils.radToDeg(euler.x)),
      this.roundDeg1(THREE.MathUtils.radToDeg(euler.y)),
      this.roundDeg1(THREE.MathUtils.radToDeg(euler.z)),
    ];
  }

  private writeCanonicalBoneEulerDeg(
    bone: VrmHumanBoneName,
    deg: readonly [number, number, number],
  ): boolean {
    if (!this.currentVrm?.humanoid) return false;
    const node = this.currentVrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) return false;
    const isVrm0 = this.currentVrm.meta?.metaVersion === '0';
    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(deg[0]),
      THREE.MathUtils.degToRad(deg[1]),
      THREE.MathUtils.degToRad(deg[2]),
      'XYZ',
    );
    const q = new THREE.Quaternion().setFromEuler(euler).normalize();
    if (isVrm0) {
      q.set(-q.x, q.y, -q.z, q.w);
    }
    node.quaternion.copy(q);
    return true;
  }

  private computeModifiedSculptBones(): VrmHumanBoneName[] {
    const modified: VrmHumanBoneName[] = [];
    for (const bone of this.sculptPresentBones) {
      const cur = this.sculptCurrent[bone];
      const snap = this.sculptSnapshot[bone];
      if (!cur || !snap) continue;
      if (
        Math.abs(cur[0] - snap[0]) > 0.15 ||
        Math.abs(cur[1] - snap[1]) > 0.15 ||
        Math.abs(cur[2] - snap[2]) > 0.15
      ) {
        modified.push(bone);
      }
    }
    return modified;
  }

  private emitPoseSculptState(): void {
    this.callbacks.onPoseSculptChange?.(this.getPoseSculptState());
  }

  private isCurrentVrm0(): boolean {
    return this.currentVrm?.meta?.metaVersion === '0';
  }

  private worldToCanonicalPoint(world: readonly [number, number, number]): [number, number, number] {
    this.avatarRoot.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.avatarRoot.matrixWorld).invert();
    const v = new THREE.Vector3(world[0], world[1], world[2]).applyMatrix4(inv);
    // Both VRM 0.x (after VRMUtils.rotateVRM0) and VRM 1.0 face +Z with +X left inside avatarRoot.
    return [v.x, v.y, v.z];
  }

  private canonicalToWorldPoint(canon: readonly [number, number, number]): [number, number, number] {
    this.avatarRoot.updateMatrixWorld(true);
    const v = new THREE.Vector3(canon[0], canon[1], canon[2]).applyMatrix4(this.avatarRoot.matrixWorld);
    return [v.x, v.y, v.z];
  }

  private worldToCanonicalQuat(
    worldQ: readonly [number, number, number, number],
  ): [number, number, number, number] {
    this.avatarRoot.updateMatrixWorld(true);
    const rootQ = new THREE.Quaternion();
    this.avatarRoot.getWorldQuaternion(rootQ);
    const q = new THREE.Quaternion(worldQ[0], worldQ[1], worldQ[2], worldQ[3]).normalize();
    q.premultiply(rootQ.invert()).normalize();
    return [q.x, q.y, q.z, q.w];
  }

  private readCanonicalHipsPos(): [number, number, number] {
    const node = this.currentVrm?.humanoid?.getNormalizedBoneNode('hips');
    if (!node) return [...this.sculptHipsRestPos];
    if (this.isCurrentVrm0()) {
      return [-node.position.x, node.position.y, -node.position.z];
    }
    return [node.position.x, node.position.y, node.position.z];
  }

  private writeCanonicalHipsPos(pos: readonly [number, number, number]): void {
    const node = this.currentVrm?.humanoid?.getNormalizedBoneNode('hips');
    if (!node) return;
    if (this.isCurrentVrm0()) {
      node.position.set(-pos[0], pos[1], -pos[2]);
    } else {
      node.position.set(pos[0], pos[1], pos[2]);
    }
  }

  private buildCanonicalPoseQuatsFromCurrent(): Partial<Record<VrmHumanBoneName, THREE.Quaternion>> {
    const out: Partial<Record<VrmHumanBoneName, THREE.Quaternion>> = {};
    const deg2rad = Math.PI / 180;
    const euler = new THREE.Euler(0, 0, 0, 'XYZ');
    for (const bone of this.sculptPresentBones) {
      const deg = this.sculptCurrent[bone];
      if (!deg) continue;
      euler.set(deg[0] * deg2rad, deg[1] * deg2rad, deg[2] * deg2rad, 'XYZ');
      out[bone] = new THREE.Quaternion().setFromEuler(euler).normalize();
    }
    return out;
  }

  private captureSculptPinnedAnchors(): void {
    if (!this.currentVrm?.humanoid) return;
    this.avatarRoot.updateMatrixWorld(true);
    const boneMap: Record<PbikEffectorId, VrmHumanBoneName> = {
      hips: 'hips',
      chest: 'chest',
      head: 'head',
      leftHand: 'leftHand',
      rightHand: 'rightHand',
      leftFoot: 'leftFoot',
      rightFoot: 'rightFoot',
    };
    const next: Partial<Record<PbikEffectorId, [number, number, number]>> = {};
    const v = new THREE.Vector3();
    for (const id of PBIK_EFFECTOR_IDS) {
      const node = this.currentVrm.humanoid.getNormalizedBoneNode(boneMap[id]);
      if (!node) continue;
      node.getWorldPosition(v);
      next[id] = this.worldToCanonicalPoint([v.x, v.y, v.z]);
    }
    this.sculptPinnedAnchors = next;
  }

  private cloneSculptBones(
    src: Partial<Record<VrmHumanBoneName, [number, number, number]>>,
  ): Partial<Record<VrmHumanBoneName, [number, number, number]>> {
    const out: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    for (const [k, v] of Object.entries(src) as Array<
      [VrmHumanBoneName, [number, number, number] | undefined]
    >) {
      if (v) out[k] = [v[0], v[1], v[2]];
    }
    return out;
  }

  private pushSculptUndoSnapshot(): void {
    this.sculptUndoStack.push({
      bones: this.cloneSculptBones(this.sculptCurrent),
      hipsPos: [
        this.sculptHipsCurrentPos[0],
        this.sculptHipsCurrentPos[1],
        this.sculptHipsCurrentPos[2],
      ],
      pins: { ...this.sculptPins },
    });
    if (this.sculptUndoStack.length > 50) {
      this.sculptUndoStack.shift();
    }
    this.sculptRedoStack = [];
  }

  private applySculptSnapshotState(snap: {
    bones: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    hipsPos: [number, number, number];
    pins: PbikPinMap;
  }): void {
    this.sculptCurrent = this.cloneSculptBones(snap.bones);
    this.sculptHipsCurrentPos = [snap.hipsPos[0], snap.hipsPos[1], snap.hipsPos[2]];
    this.sculptPins = { ...snap.pins };

    this.writeCanonicalHipsPos(this.sculptHipsCurrentPos);
    for (const bone of this.sculptPresentBones) {
      const deg = this.sculptCurrent[bone];
      if (deg) {
        this.writeCanonicalBoneEulerDeg(bone, deg);
      }
    }
    this.avatarRoot.updateMatrixWorld(true);
    this.currentVrm?.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.captureSculptPinnedAnchors();
    this.refreshSculptComAndOverlay();
    this.renderLiveFrame();
    this.emitPoseSculptState();
  }

  private toWorldComReport(canonCom: PbikComReport | null): PbikComReport | null {
    if (!canonCom) return null;
    const worldPos = this.canonicalToWorldPoint(canonCom.worldPos);
    const floorProj = this.canonicalToWorldPoint(canonCom.floorProj);
    const supportPolygon: Array<[number, number]> = canonCom.supportPolygon.map(([x, z]) => {
      const w = this.canonicalToWorldPoint([x, 0, z]);
      return [w[0], w[2]];
    });
    return {
      worldPos,
      floorProj: [floorProj[0], 0, floorProj[2]],
      inSupport: canonCom.inSupport,
      marginM: canonCom.marginM,
      supportPolygon,
    };
  }

  private refreshSculptComAndOverlay(): void {
    if (!this.sculptActive || !this.currentVrm) return;
    if (this.sculptSkeletonSpec) {
      const fk = this.evaluateCanonicalFkState(
        this.sculptHipsCurrentPos,
        this.buildCanonicalPoseQuatsFromCurrent(),
      );
      const canonCom = computePbikComReport(
        this.sculptSkeletonSpec,
        fk.worldPos,
        fk.worldQuat,
        this.sculptPins,
      );
      this.sculptCom = this.toWorldComReport(canonCom);
    } else {
      this.sculptCom = null;
    }
    this.sculptOverlay.updateConfig({
      mode: this.sculptMode,
      gizmoMode: this.sculptGizmoMode,
      gizmoSpace: this.sculptGizmoSpace,
      selectedHandle: this.sculptSelectedHandle,
      selectedBone: this.sculptSelectedBone,
      pins: this.sculptPins,
      aids: this.sculptAids,
    });
    this.sculptOverlay.syncFromVrm(this.sculptCom);
  }

  private evaluateCanonicalFkState(
    hipsPos: readonly [number, number, number],
    rotations: Partial<Record<VrmHumanBoneName, THREE.Quaternion>>,
  ): {
    worldPos: Map<VrmHumanBoneName, THREE.Vector3>;
    worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>;
  } {
    const spec = this.sculptSkeletonSpec;
    const worldPos = new Map<VrmHumanBoneName, THREE.Vector3>();
    const worldQuat = new Map<VrmHumanBoneName, THREE.Quaternion>();
    if (!spec) return { worldPos, worldQuat };
    for (const bone of spec.order) {
      const localQ = rotations[bone] ?? new THREE.Quaternion();
      if (bone === 'hips') {
        worldPos.set('hips', new THREE.Vector3(hipsPos[0], hipsPos[1], hipsPos[2]));
        worldQuat.set('hips', localQ.clone());
        continue;
      }
      const parent = spec.parentOf[bone];
      const offset = spec.restLocalOffset[bone];
      if (!parent || !offset) continue;
      const pPos = worldPos.get(parent);
      const pQuat = worldQuat.get(parent);
      if (!pPos || !pQuat) continue;
      const offVec = new THREE.Vector3(offset[0], offset[1], offset[2]);
      worldPos.set(bone, offVec.applyQuaternion(pQuat).add(pPos));
      worldQuat.set(bone, pQuat.clone().multiply(localQ));
    }
    return { worldPos, worldQuat };
  }

  /**
   * Evaluates canonical bone world positions from local rotations + hipsPos via lightweight FK
   * (zero mutations on live VRM) for 3D motion arc trails and onion-skin ghosts.
   */
  private evaluateCanonicalFkPositions(
    hipsPos: readonly [number, number, number],
    rotations: Partial<Record<VrmHumanBoneName, THREE.Quaternion>>,
  ): Partial<Record<VrmHumanBoneName, THREE.Vector3>> {
    const { worldPos } = this.evaluateCanonicalFkState(hipsPos, rotations);
    const out: Partial<Record<VrmHumanBoneName, THREE.Vector3>> = {};
    for (const [bone, pos] of worldPos.entries()) {
      out[bone] = pos;
    }
    return out;
  }

  private refreshSculptMotionTrail(): void {
    if (!this.sculptActive || !this.sculptAids.showTrail || !this.sculptSkeletonSpec) {
      this.sculptOverlay.setMotionTrail([], []);
      return;
    }
    const rec = this.sculptClipId ? this.clips.get(this.sculptClipId) ?? null : null;
    const retargeted = rec?.source.lastRetargeted;
    if (!retargeted || retargeted.times.length < 2) {
      this.sculptOverlay.setMotionTrail([], []);
      return;
    }

    const handle = this.sculptSelectedHandle ?? 'hips';
    const boneMap: Record<PbikHandleId, VrmHumanBoneName> = {
      hips: 'hips',
      chest: 'chest',
      head: 'head',
      leftHand: 'leftHand',
      rightHand: 'rightHand',
      leftFoot: 'leftFoot',
      rightFoot: 'rightFoot',
      leftKneePole: 'leftLowerLeg',
      rightKneePole: 'rightLowerLeg',
      leftElbowPole: 'leftLowerArm',
      rightElbowPole: 'rightLowerArm',
    };
    const targetBone = boneMap[handle] ?? 'hips';

    const frameCount = retargeted.times.length;
    const sampleCount = Math.min(36, frameCount);
    const points: Array<[number, number, number]> = [];
    const boneMapRet = new Map<VrmHumanBoneName, Float32Array>();
    for (const b of retargeted.bones) {
      boneMapRet.set(b.vrmBone, b.rotations);
    }

    const sampleAtFrame = (fIdx: number): [number, number, number] | null => {
      const f = Math.max(0, Math.min(frameCount - 1, fIdx));
      const hp: [number, number, number] = [
        retargeted.hipsPositions[f * 3],
        retargeted.hipsPositions[f * 3 + 1],
        retargeted.hipsPositions[f * 3 + 2],
      ];
      const rots: Partial<Record<VrmHumanBoneName, THREE.Quaternion>> = {};
      for (const [bName, arr] of boneMapRet) {
        const o = f * 4;
        rots[bName] = new THREE.Quaternion(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]);
      }
      const fk = this.evaluateCanonicalFkPositions(hp, rots);
      const p = fk[targetBone];
      if (!p) return null;
      return this.canonicalToWorldPoint([p.x, p.y, p.z]);
    };

    for (let i = 0; i < sampleCount; i++) {
      const f = Math.round((i / Math.max(1, sampleCount - 1)) * (frameCount - 1));
      const pt = sampleAtFrame(f);
      if (pt) points.push(pt);
    }

    const keyframePoints: Array<[number, number, number]> = [];
    const cfg = rec?.source.retargetConfig
      ? normalizeRetargetConfig(rec.source.retargetConfig)
      : null;
    if (cfg && retargeted.duration > 0) {
      for (const kf of cfg.poseKeyframes) {
        if (!kf.enabled) continue;
        const midT = (kf.startSec + kf.endSec) * 0.5;
        const frac = THREE.MathUtils.clamp(midT / Math.max(retargeted.duration, 1e-4), 0, 1);
        const pt = sampleAtFrame(Math.round(frac * (frameCount - 1)));
        if (pt) keyframePoints.push(pt);
      }
    }

    this.sculptOverlay.setMotionTrail(points, keyframePoints);
  }

  private refreshSculptGhostFrames(): void {
    if (!this.sculptActive || !this.sculptAids.showGhost || !this.sculptSkeletonSpec) {
      this.sculptOverlay.setGhostFrames([]);
      return;
    }
    const rec = this.sculptClipId ? this.clips.get(this.sculptClipId) ?? null : null;
    const cfg = rec?.source.retargetConfig
      ? normalizeRetargetConfig(rec.source.retargetConfig)
      : null;
    if (!cfg || cfg.poseKeyframes.length === 0) {
      this.sculptOverlay.setGhostFrames([]);
      return;
    }

    let prevKf: PoseKeyframe | null = null;
    let prevDist = Infinity;
    let nextKf: PoseKeyframe | null = null;
    let nextDist = Infinity;

    for (const kf of cfg.poseKeyframes) {
      if (!kf.enabled) continue;
      const mid = (kf.startSec + kf.endSec) * 0.5;
      const delta = mid - this.sculptTimeSec;
      if (delta < -0.02 && Math.abs(delta) < prevDist) {
        prevDist = Math.abs(delta);
        prevKf = kf;
      } else if (delta > 0.02 && delta < nextDist) {
        nextDist = delta;
        nextKf = kf;
      }
    }

    const edges = this.sculptOverlay.getSkeletonEdgePairs();
    const deg2rad = Math.PI / 180;
    const euler = new THREE.Euler(0, 0, 0, 'XYZ');

    const buildGhost = (kind: 'prev' | 'next', kf: PoseKeyframe): GhostSkeletonFrame => {
      const rots: Partial<Record<VrmHumanBoneName, THREE.Quaternion>> = {};
      for (const [bName, deg] of Object.entries(kf.bones) as Array<
        [VrmHumanBoneName, [number, number, number] | undefined]
      >) {
        if (!deg) continue;
        euler.set(deg[0] * deg2rad, deg[1] * deg2rad, deg[2] * deg2rad, 'XYZ');
        rots[bName] = new THREE.Quaternion().setFromEuler(euler).normalize();
      }
      const d = kf.hipsPositionDelta ?? [0, 0, 0];
      const hp: [number, number, number] = [
        this.sculptHipsRestPos[0] + d[0],
        this.sculptHipsRestPos[1] + d[1],
        this.sculptHipsRestPos[2] + d[2],
      ];
      const fk = this.evaluateCanonicalFkPositions(hp, rots);
      const pts = new Float32Array(edges.length * 6);
      let idx = 0;
      for (const [bA, bB] of edges) {
        const pA = fk[bA];
        const pB = fk[bB];
        if (pA && pB) {
          const wA = this.canonicalToWorldPoint([pA.x, pA.y, pA.z]);
          const wB = this.canonicalToWorldPoint([pB.x, pB.y, pB.z]);
          pts[idx] = wA[0];
          pts[idx + 1] = wA[1];
          pts[idx + 2] = wA[2];
          pts[idx + 3] = wB[0];
          pts[idx + 4] = wB[1];
          pts[idx + 5] = wB[2];
        }
        idx += 6;
      }
      return { kind, points: pts };
    };

    const frames: GhostSkeletonFrame[] = [];
    if (prevKf) frames.push(buildGhost('prev', prevKf));
    if (nextKf) frames.push(buildGhost('next', nextKf));
    this.sculptOverlay.setGhostFrames(frames);
  }

  private getActiveSculptKeyframesSummary(): PoseSculptKeyframeSummary[] {
    const rec = this.sculptClipId ? this.clips.get(this.sculptClipId) ?? null : null;
    if (!rec?.source.retargetConfig) return [];
    const cfg = normalizeRetargetConfig(rec.source.retargetConfig);
    return cfg.poseKeyframes
      .filter((k) => k.enabled)
      .map((k) => ({
        id: k.id,
        startSec: k.startSec,
        endSec: k.endSec,
        fadeInSec: k.fadeInSec,
        fadeOutSec: k.fadeOutSec,
        mask: k.mask,
        ...(k.label ? { label: k.label } : {}),
      }))
      .sort((a, b) => a.startSec - b.startSec);
  }

  private clearPoseSculptSession(emit = true): void {
    const wasActive = this.sculptActive;
    this.sculptActive = false;
    this.sculptClipId = null;
    this.sculptIsScratchClip = false;
    this.sculptTimeSec = 0;
    this.sculptSnapshot = {};
    this.sculptCurrent = {};
    this.sculptPresentBones = [];
    this.sculptUndoStack = [];
    this.sculptRedoStack = [];
    this.sculptPinnedAnchors = {};
    this.sculptPoleTargets = {};
    this.sculptCom = null;
    this.sculptOverlay.setActive(false, null, null);
    this.sculptOverlay.setMotionTrail([], []);
    this.sculptOverlay.setGhostFrames([]);
    if (wasActive && this.sculptPrevTransformMode !== 'view') {
      this.setTransformMode(this.sculptPrevTransformMode);
      this.sculptPrevTransformMode = 'view';
    }
    if (emit && wasActive) {
      this.emitPoseSculptState();
    }
  }

  private buildPbikSpecForCurrentVrm(): PbikSkeletonSpec | null {
    if (!this.currentVrm) return null;
    const leftSoleOffset =
      this.restSoleBaseline?.leftFootOffsetY !== null &&
      this.restSoleBaseline?.leftFootOffsetY !== undefined &&
      this.restSoleBaseline.leftFootOffsetY > 0.01
        ? this.restSoleBaseline.leftFootOffsetY
        : undefined;
    const rightSoleOffset =
      this.restSoleBaseline?.rightFootOffsetY !== null &&
      this.restSoleBaseline?.rightFootOffsetY !== undefined &&
      this.restSoleBaseline.rightFootOffsetY > 0.01
        ? this.restSoleBaseline.rightFootOffsetY
        : undefined;
    return buildPbikSkeletonSpecFromVrm(this.currentVrm, {
      ...(leftSoleOffset !== undefined ? { leftSoleOffset } : {}),
      ...(rightSoleOffset !== undefined ? { rightSoleOffset } : {}),
    });
  }

  private computeLiveSculptSpatialTelemetry(): {
    effectorPositions: Partial<Record<PbikEffectorId, [number, number, number]>>;
    polePositions: Partial<Record<PbikPoleId, [number, number, number]>>;
    restEffectorCanonical: Partial<Record<PbikEffectorId, [number, number, number]>>;
  } {
    const effectorPositions: Partial<Record<PbikEffectorId, [number, number, number]>> = {};
    const polePositions: Partial<Record<PbikPoleId, [number, number, number]>> = {};
    const restEffectorCanonical: Partial<Record<PbikEffectorId, [number, number, number]>> = {};

    const round4 = (n: number) => {
      const r = Math.round(n * 10000) / 10000;
      return Object.is(r, -0) ? 0 : r;
    };

    if (this.sculptSkeletonSpec) {
      const fk = this.evaluateCanonicalFkState(
        this.sculptHipsCurrentPos,
        this.buildCanonicalPoseQuatsFromCurrent(),
      );
      const restFk = this.evaluateCanonicalFkState(this.sculptHipsRestPos, {});

      for (const id of PBIK_EFFECTOR_IDS) {
        const bone = this.sculptSkeletonSpec.effectorBones[id];
        if (!bone) continue;
        const cp = fk.worldPos.get(bone);
        if (cp) {
          const wp = this.canonicalToWorldPoint([cp.x, cp.y, cp.z]);
          effectorPositions[id] = [round4(wp[0]), round4(wp[1]), round4(wp[2])];
        }
        const rp = restFk.worldPos.get(bone);
        if (rp) {
          restEffectorCanonical[id] = [rp.x, rp.y, rp.z];
        }
      }

      const poleJoints: ReadonlyArray<{ id: PbikPoleId; bone: VrmHumanBoneName; off: [number, number, number] }> = [
        { id: 'leftKneePole', bone: 'leftLowerLeg', off: [0.02, 0, 0.28] },
        { id: 'rightKneePole', bone: 'rightLowerLeg', off: [-0.02, 0, 0.28] },
        { id: 'leftElbowPole', bone: 'leftLowerArm', off: [0.08, 0, -0.26] },
        { id: 'rightElbowPole', bone: 'rightLowerArm', off: [-0.08, 0, -0.26] },
      ];
      for (const pj of poleJoints) {
        const explicit = this.sculptPoleTargets[pj.id];
        if (explicit) {
          polePositions[pj.id] = [round4(explicit[0]), round4(explicit[1]), round4(explicit[2])];
          continue;
        }
        const jp = fk.worldPos.get(pj.bone);
        if (jp) {
          const wp = this.canonicalToWorldPoint([jp.x + pj.off[0], jp.y + pj.off[1], jp.z + pj.off[2]]);
          polePositions[pj.id] = [round4(wp[0]), round4(wp[1]), round4(wp[2])];
        }
      }
    }

    return { effectorPositions, polePositions, restEffectorCanonical };
  }

  public getPoseSculptState(): PoseSculptState {
    if (!this.sculptActive || !this.currentVrm) {
      const rigMetrics = this.getRigMetrics();
      return {
        ...EMPTY_POSE_SCULPT_STATE,
        pins: { ...EMPTY_POSE_SCULPT_STATE.pins },
        aids: { ...EMPTY_POSE_SCULPT_STATE.aids },
        hipsPos: [...EMPTY_POSE_SCULPT_STATE.hipsPos],
        hipsRestPos: [...EMPTY_POSE_SCULPT_STATE.hipsRestPos],
        hipsDelta: [...EMPTY_POSE_SCULPT_STATE.hipsDelta],
        effectorPositions: {},
        polePositions: {},
        soleOffsets: rigMetrics ? { ...rigMetrics.soleOffsetM } : { ...EMPTY_POSE_SCULPT_STATE.soleOffsets },
        poseKeyframeMode: 'overlay',
        keyframes: [],
        rigMetrics,
        bones: {},
        modifiedBones: [],
        presentBones: [],
      };
    }
    const rec = this.sculptClipId ? this.clips.get(this.sculptClipId) ?? null : null;
    const cfg = rec?.source.retargetConfig
      ? normalizeRetargetConfig(rec.source.retargetConfig)
      : null;
    const poseKeyframeMode: PoseKeyframeBlendMode =
      cfg?.poseKeyframeMode ?? (this.sculptIsScratchClip ? 'sequence' : 'overlay');
    const bonesCopy: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    for (const bone of this.sculptPresentBones) {
      const val = this.sculptCurrent[bone];
      if (val) {
        bonesCopy[bone] = [val[0], val[1], val[2]];
      }
    }
    const deltaRef =
      poseKeyframeMode === 'sequence' || this.sculptIsScratchClip
        ? this.sculptHipsRestPos
        : this.sculptHipsBasePos;
    const hipsDelta: [number, number, number] = [
      Number((this.sculptHipsCurrentPos[0] - deltaRef[0]).toFixed(4)),
      Number((this.sculptHipsCurrentPos[1] - deltaRef[1]).toFixed(4)),
      Number((this.sculptHipsCurrentPos[2] - deltaRef[2]).toFixed(4)),
    ];
    const spatial = this.computeLiveSculptSpatialTelemetry();
    const soleOffsets = {
      left: Number((this.sculptSkeletonSpec?.leftSoleOffset ?? 0.08).toFixed(4)),
      right: Number((this.sculptSkeletonSpec?.rightSoleOffset ?? 0.08).toFixed(4)),
    };
    return {
      active: true,
      clipId: rec?.id ?? this.sculptClipId,
      clipName: rec?.info.name ?? null,
      isScratchClip: this.sculptIsScratchClip,
      playing: Boolean(this.currentVrm && this.animPlaying),
      timeSec: Number(this.sculptTimeSec.toFixed(4)),
      duration: rec ? Number(rec.info.duration.toFixed(4)) : 0,
      mask: this.sculptMask,
      mode: this.sculptMode,
      gizmoMode: this.sculptGizmoMode,
      gizmoSpace: this.sculptGizmoSpace,
      selectedHandle: this.sculptSelectedHandle,
      selectedBone: this.sculptSelectedBone,
      pins: { ...this.sculptPins },
      aids: { ...this.sculptAids },
      hipsPos: [
        Number(this.sculptHipsCurrentPos[0].toFixed(4)),
        Number(this.sculptHipsCurrentPos[1].toFixed(4)),
        Number(this.sculptHipsCurrentPos[2].toFixed(4)),
      ],
      hipsRestPos: [
        Number(this.sculptHipsRestPos[0].toFixed(4)),
        Number(this.sculptHipsRestPos[1].toFixed(4)),
        Number(this.sculptHipsRestPos[2].toFixed(4)),
      ],
      hipsDelta,
      effectorPositions: spatial.effectorPositions,
      polePositions: spatial.polePositions,
      soleOffsets,
      poseKeyframeMode,
      com: this.sculptCom ? { ...this.sculptCom } : null,
      canUndo: this.sculptUndoStack.length > 0,
      canRedo: this.sculptRedoStack.length > 0,
      keyframes: this.getActiveSculptKeyframesSummary(),
      rigMetrics: this.getRigMetrics(),
      bones: bonesCopy,
      modifiedBones: this.computeModifiedSculptBones(),
      presentBones: [...this.sculptPresentBones],
    };
  }

  /**
   * Avatar-proportional rig metrics for scale-independent `space: "rig"` animation authoring.
   */
  public getRigMetrics(): RigMetrics | null {
    if (!this.currentVrm || !this.currentModelInfo) return null;
    const spec = this.sculptSkeletonSpec ?? this.buildPbikSpecForCurrentVrm();
    const heightM = Math.max(0.4, this.currentModelInfo.height || 1.55);
    const baseLeft = this.restSoleBaseline?.leftFootOffsetY ?? 0;
    const baseRight = this.restSoleBaseline?.rightFootOffsetY ?? 0;
    const soleLeft = spec?.leftSoleOffset ?? (baseLeft > 0.01 ? baseLeft : 0.08);
    const soleRight = spec?.rightSoleOffset ?? (baseRight > 0.01 ? baseRight : 0.08);

    let hipsRestY = spec?.restHipsY ?? heightM * 0.56;
    let chestRestY = heightM * 0.72;
    let headRestY = heightM * 0.85;
    let armSpanHalfM = heightM * 0.36;

    if (spec) {
      const restHips = spec.restLocalOffset.hips ?? [0, spec.restHipsY, 0];
      const restFk = this.evaluateCanonicalFkState(restHips, {});
      hipsRestY = restFk.worldPos.get('hips')?.y ?? hipsRestY;
      chestRestY =
        restFk.worldPos.get('upperChest')?.y ??
        restFk.worldPos.get('chest')?.y ??
        chestRestY;
      headRestY = restFk.worldPos.get('head')?.y ?? headRestY;
      const lHand = restFk.worldPos.get('leftHand');
      const rHand = restFk.worldPos.get('rightHand');
      if (lHand && rHand) {
        const span = (Math.abs(lHand.x) + Math.abs(rHand.x)) * 0.5;
        if (span > 0.15) armSpanHalfM = span;
      } else if (lHand && Math.abs(lHand.x) > 0.15) {
        armSpanHalfM = Math.abs(lHand.x);
      }
    }

    return {
      heightM: Number(heightM.toFixed(4)),
      hipsRestY: Number(hipsRestY.toFixed(4)),
      chestRestY: Number(chestRestY.toFixed(4)),
      headRestY: Number(headRestY.toFixed(4)),
      armSpanHalfM: Number(armSpanHalfM.toFixed(4)),
      soleOffsetM: {
        left: Number(soleLeft.toFixed(4)),
        right: Number(soleRight.toFixed(4)),
      },
      hipsHeightRatio: Number((hipsRestY / heightM).toFixed(4)),
      axes: { left: '+X', up: '+Y', forward: '+Z' },
    };
  }

  private resolveRigSpaceEffectors(
    effectors: Partial<Record<PbikEffectorId, PbikEffectorTarget>> | undefined,
    metrics: RigMetrics,
  ): Partial<Record<PbikEffectorId, PbikEffectorTarget>> | undefined {
    if (!effectors) return undefined;
    const out: Partial<Record<PbikEffectorId, PbikEffectorTarget>> = {};
    for (const [id, tgt] of Object.entries(effectors) as Array<
      [PbikEffectorId, PbikEffectorTarget | undefined]
    >) {
      if (!tgt) continue;
      const isLeftFoot = id === 'leftFoot';
      const isRightFoot = id === 'rightFoot';
      const soleY = isLeftFoot
        ? metrics.soleOffsetM.left
        : isRightFoot
          ? metrics.soleOffsetM.right
          : 0;
      out[id] = {
        ...tgt,
        ...(tgt.position
          ? {
              position: [
                tgt.position[0] * metrics.armSpanHalfM,
                soleY + tgt.position[1] * metrics.heightM,
                tgt.position[2] * metrics.armSpanHalfM,
              ] as [number, number, number],
            }
          : {}),
        ...(tgt.offset
          ? {
              offset: [
                tgt.offset[0] * metrics.armSpanHalfM,
                tgt.offset[1] * metrics.heightM,
                tgt.offset[2] * metrics.armSpanHalfM,
              ] as [number, number, number],
            }
          : {}),
      };
    }
    return out;
  }

  private resolveRigSpacePoles(
    poleTargets: Partial<Record<PbikPoleId, [number, number, number]>> | undefined,
    metrics: RigMetrics,
  ): Partial<Record<PbikPoleId, [number, number, number]>> | undefined {
    if (!poleTargets) return undefined;
    const out: Partial<Record<PbikPoleId, [number, number, number]>> = {};
    for (const [id, pt] of Object.entries(poleTargets) as Array<
      [PbikPoleId, [number, number, number] | undefined]
    >) {
      if (!pt) continue;
      out[id] = [
        pt[0] * metrics.armSpanHalfM,
        pt[1] * metrics.heightM,
        pt[2] * metrics.armSpanHalfM,
      ];
    }
    return out;
  }

  public createPoseSculptClip(options?: {
    name?: string;
    durationSec?: number;
    fps?: number;
  }): PoseSculptState {
    if (!this.currentVrm || !this.currentModelInfo) {
      throw new Error('NO_MODEL_LOADED');
    }
    const name = options?.name?.trim() || 'Studio Clip';
    const durationSec = THREE.MathUtils.clamp(options?.durationSec ?? 2.0, 0.4, 60);
    const fps = THREE.MathUtils.clamp(options?.fps ?? 30, 12, 60);

    const parsedTimeline = parseJsonTimeline({
      format: 'vrm-playground-timeline',
      version: '1.0',
      name,
      duration: durationSec,
      loop: true,
      fps,
      bones: {
        hips: [
          { t: 0, rot: [0, 0, 0] },
          { t: durationSec, rot: [0, 0, 0] },
        ],
      },
      hipsPosition: [
        { t: 0, pos: [0, 0, 0] },
        { t: durationSec, pos: [0, 0, 0] },
      ],
    });
    if (!parsedTimeline.ok) {
      throw new Error(parsedTimeline.message);
    }
    const rawTimeline = parsedTimeline.data;
    const fileName = `${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'studio-clip'}.json`;
    const sourceMotion = jsonTimelineToSourceMotion(rawTimeline, { name, fileName });
    const parsed: ParsedAnimationSource = {
      format: 'json',
      name,
      fileName,
      sizeBytes: 256,
      duration: durationSec,
      boneCount: 1,
      expressionCount: 0,
      defaultLoop: true,
      jsonTimeline: rawTimeline,
      sourceMotion,
      retargetConfig: {
        ...DEFAULT_RETARGET_CONFIG,
        poseKeyframeMode: 'sequence',
        autoCleanup: { ...DEFAULT_RETARGET_CONFIG.autoCleanup, enabled: false },
      },
    };

    const id = `studio-clip-${++this.clipSeq}`;
    const bound = bindAnimationSourceToVrm(
      parsed,
      this.currentVrm,
      parsed.name,
      this.restSoleBaseline,
      this.geometryProfile,
    );
    const info: LoadedAnimationClipInfo = {
      id,
      name: parsed.name,
      fileName: parsed.fileName,
      format: parsed.format,
      sizeBytes: parsed.sizeBytes,
      duration: Number(bound.duration.toFixed(4)),
      trackCount: bound.clip.tracks.length,
      boneCount: bound.boneCount,
      expressionCount: bound.expressionCount,
      warnings: bound.warnings,
      compatible: true,
      ...this.extractRetargetClipMeta(parsed),
    };
    const record: ClipRecord = {
      id,
      info,
      source: parsed,
      clip: bound.clip,
      additiveClip: null,
    };
    this.clips.set(id, record);
    this.sculptIsScratchClip = true;
    this.playAnimation(id, false);
    this.pauseAnimation();
    this.scrubAnimation(0, id);
    this.emitAnimationState();
    return this.startPoseSculpt({ clipId: id, timeSec: 0, mask: 'fullBody', createIfMissing: false });
  }

  private captureCurrentFrameIntoSculptSession(): void {
    if (!this.currentVrm) return;
    const snapshot: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    const current: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    const presentBones: VrmHumanBoneName[] = [];

    for (const bone of VRM_HUMAN_BONE_NAMES) {
      const deg = this.readCanonicalBoneEulerDeg(bone);
      if (deg) {
        snapshot[bone] = [deg[0], deg[1], deg[2]];
        current[bone] = [deg[0], deg[1], deg[2]];
        presentBones.push(bone);
      }
    }

    this.sculptSnapshot = snapshot;
    this.sculptCurrent = current;
    this.sculptPresentBones = presentBones;

    const curHips = this.readCanonicalHipsPos();
    this.sculptHipsBasePos = [curHips[0], curHips[1], curHips[2]];
    this.sculptHipsCurrentPos = [curHips[0], curHips[1], curHips[2]];
    this.sculptPoleTargets = {};
    this.captureSculptPinnedAnchors();
  }

  public startPoseSculpt(options?: {
    timeSec?: number;
    clipId?: string;
    mask?: PoseKeyframeMask;
    createIfMissing?: boolean;
  }): PoseSculptState {
    if (!this.currentVrm || !this.currentModelInfo) {
      throw new Error('NO_MODEL_LOADED');
    }

    const wasAlreadyActive = this.sculptActive;
    let targetClipId = options?.clipId ?? this.activeClipId ?? undefined;
    if ((!targetClipId || !this.clips.has(targetClipId)) && options?.createIfMissing !== false) {
      return this.createPoseSculptClip({ name: 'Studio Clip', durationSec: 2.0, fps: 30 });
    }

    if (!wasAlreadyActive) {
      this.sculptPrevTransformMode = this.transformMode;
      if (this.transformMode !== 'view') {
        this.setTransformMode('view');
      }
      this.sculptSkeletonSpec = this.buildPbikSpecForCurrentVrm();
      const specHips = this.sculptSkeletonSpec?.restLocalOffset.hips;
      this.sculptHipsRestPos = specHips
        ? [specHips[0], specHips[1], specHips[2]]
        : [0, this.sculptSkeletonSpec?.restHipsY ?? 0.92, 0];
      this.sculptPins = { ...DEFAULT_PBIK_PINS };
      this.sculptUndoStack = [];
      this.sculptRedoStack = [];
      this.sculptMode = 'ik';
      this.sculptSelectedHandle = 'hips';
      this.sculptSelectedBone = 'chest';
    }

    if (targetClipId && this.clips.has(targetClipId)) {
      const targetTime =
        options?.timeSec !== undefined
          ? options.timeSec
          : this.activeClipId === targetClipId
            ? this.getCurrentClipTime()
            : 0;
      this.scrubAnimation(targetTime, targetClipId);
    } else {
      this.animPlaying = false;
      this.resumeAnimOnModelLoad = false;
      if (this.mixer) {
        this.mixer.update(0);
      }
      this.currentVrm.update(0);
    }

    this.sculptActive = true;
    this.sculptClipId = this.activeClipId;
    this.sculptTimeSec = this.activeClipId ? this.getCurrentClipTime() : 0;
    this.sculptMask = options?.mask ?? this.sculptMask ?? 'fullBody';
    this.captureCurrentFrameIntoSculptSession();

    this.sculptOverlay.setActive(true, this.currentVrm, this.avatarRoot);
    if (!wasAlreadyActive) {
      this.frameAvatar(true, true);
    }
    this.refreshSculptComAndOverlay();
    this.refreshSculptMotionTrail();
    this.refreshSculptGhostFrames();
    this.renderLiveFrame();
    this.emitPoseSculptState();
    this.emitAnimationState();
    return this.getPoseSculptState();
  }

  private solvePoseSculptIkInternal(options: {
    effectors?: Partial<Record<PbikEffectorId, PbikEffectorTarget>>;
    activeEffector?: PbikEffectorId | null;
    poleTargets?: Partial<Record<PbikPoleId, [number, number, number]>>;
    pins?: Partial<PbikPinMap>;
    aids?: Partial<PoseSculptAids>;
    pushUndo?: boolean;
    throttleEmit?: boolean;
    targetsAlreadyCanonical?: boolean;
  }): PoseSculptState {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      this.startPoseSculpt();
    }
    if (!this.sculptSkeletonSpec) {
      this.sculptSkeletonSpec = this.buildPbikSpecForCurrentVrm();
    }
    if (!this.sculptSkeletonSpec) {
      throw new Error('NO_MODEL_LOADED');
    }

    if (this.animPlaying) {
      this.pauseAnimation();
    }
    if (options.pushUndo) {
      this.pushSculptUndoSnapshot();
    }
    if (options.pins) {
      this.sculptPins = { ...this.sculptPins, ...options.pins };
    }
    if (options.aids) {
      this.sculptAids = { ...this.sculptAids, ...options.aids };
    }

    // Build canonical effector targets (combine pinned anchors with active drag targets)
    const canonicalEffectors: Partial<Record<PbikEffectorId, PbikEffectorTarget>> = {};
    for (const id of PBIK_EFFECTOR_IDS) {
      if (this.sculptPins[id] && this.sculptPinnedAnchors[id] && id !== options.activeEffector) {
        canonicalEffectors[id] = { position: [...this.sculptPinnedAnchors[id]!] };
      }
    }

    if (options.effectors) {
      const needsFkForOffset = Object.values(options.effectors).some(
        (t) => Boolean(t && !t.position && t.offset),
      );
      const curFk = needsFkForOffset
        ? this.evaluateCanonicalFkState(
            this.sculptHipsCurrentPos,
            this.buildCanonicalPoseQuatsFromCurrent(),
          )
        : null;
      const restFk = needsFkForOffset
        ? this.evaluateCanonicalFkState(this.sculptHipsRestPos, {})
        : null;

      for (const [id, tgt] of Object.entries(options.effectors) as Array<
        [PbikEffectorId, PbikEffectorTarget | undefined]
      >) {
        if (!tgt) continue;
        let pos: [number, number, number] | undefined;
        let rot: [number, number, number, number] | undefined;

        if (tgt.anchor) {
          const resolved = this.sceneObjects.resolveWorldAnchor(tgt.anchor);
          if (resolved) {
            const off = tgt.offset ?? [0, 0, 0];
            const worldTarget: [number, number, number] = [
              resolved.anchor.worldPosition[0] + off[0],
              resolved.anchor.worldPosition[1] + off[1],
              resolved.anchor.worldPosition[2] + off[2],
            ];
            pos = this.worldToCanonicalPoint(worldTarget);
            if (tgt.matchRotation) {
              const aq = eulerDegToQuaternion(resolved.anchor.worldRotationDeg);
              rot = this.worldToCanonicalQuat([aq.x, aq.y, aq.z, aq.w]);
            }
          }
        } else if (tgt.position) {
          pos = options.targetsAlreadyCanonical
            ? ([tgt.position[0], tgt.position[1], tgt.position[2]] as [number, number, number])
            : this.worldToCanonicalPoint(tgt.position);
        } else if (tgt.offset) {
          const bone = this.sculptSkeletonSpec.effectorBones[id];
          const refPos =
            tgt.offsetFrom === 'rest'
              ? (bone ? restFk?.worldPos.get(bone) : null)
              : (bone ? curFk?.worldPos.get(bone) : null);
          const bx = refPos ? refPos.x : this.sculptHipsCurrentPos[0];
          const by = refPos ? refPos.y : this.sculptHipsCurrentPos[1];
          const bz = refPos ? refPos.z : this.sculptHipsCurrentPos[2];
          pos = [bx + tgt.offset[0], by + tgt.offset[1], bz + tgt.offset[2]];
        }

        if (tgt.rotation) {
          rot = options.targetsAlreadyCanonical
            ? ([tgt.rotation[0], tgt.rotation[1], tgt.rotation[2], tgt.rotation[3]] as [
                number,
                number,
                number,
                number,
              ])
            : this.worldToCanonicalQuat(tgt.rotation);
        } else if (tgt.rotationEulerDeg) {
          const e = new THREE.Euler(
            THREE.MathUtils.degToRad(tgt.rotationEulerDeg[0]),
            THREE.MathUtils.degToRad(tgt.rotationEulerDeg[1]),
            THREE.MathUtils.degToRad(tgt.rotationEulerDeg[2]),
            'XYZ',
          );
          const q = new THREE.Quaternion().setFromEuler(e).normalize();
          rot = options.targetsAlreadyCanonical
            ? [q.x, q.y, q.z, q.w]
            : this.worldToCanonicalQuat([q.x, q.y, q.z, q.w]);
        }

        canonicalEffectors[id] = {
          ...(pos ? { position: pos } : {}),
          ...(rot ? { rotation: rot } : {}),
          ...(tgt.weight !== undefined ? { weight: tgt.weight } : {}),
        };
      }
    }

    // Convert pole targets to canonical space
    const canonicalPoles: Partial<Record<PbikPoleId, [number, number, number]>> = {};
    const mergedPoles = { ...this.sculptPoleTargets, ...(options.poleTargets ?? {}) };
    for (const [pId, pt] of Object.entries(mergedPoles) as Array<
      [PbikPoleId, [number, number, number] | undefined]
    >) {
      if (!pt) continue;
      canonicalPoles[pId] = options.targetsAlreadyCanonical ? pt : this.worldToCanonicalPoint(pt);
    }

    // Layer 3 Generalized Surface Lock: collect walkable/blocking contact planes from scene objects
    const worldSurfaces = this.sceneObjects.getWorldContactSurfaces();
    const includeStudioFloor = !this.sceneObjects.isStudioFloorHiddenByEnvironment();
    const surfaceHeightAt =
      worldSurfaces.length > 0
        ? (cx: number, cz: number, refY: number): number => {
            const wPt = this.canonicalToWorldPoint([cx, refY, cz]);
            const resolved = resolveSupportingSurfaceY(wPt[0], wPt[2], wPt[1], worldSurfaces, {
              includeStudioFloor,
            });
            return this.worldToCanonicalPoint([wPt[0], resolved.surfaceY, wPt[2]])[1];
          }
        : undefined;
    const clampHandTarget =
      worldSurfaces.length > 0
        ? (cPt: [number, number, number]): [number, number, number] => {
            const wPt = this.canonicalToWorldPoint(cPt);
            const clampedW = clampPointAboveBlockingSurfaces(wPt, worldSurfaces, 0.015);
            return this.worldToCanonicalPoint(clampedW);
          }
        : undefined;

    const result = solvePbikFullBody(
      this.sculptSkeletonSpec,
      {
        hipsPos: this.sculptHipsCurrentPos,
        localQuats: this.buildCanonicalPoseQuatsFromCurrent(),
      },
      canonicalEffectors,
      this.sculptPins,
      {
        activeEffector: options.activeEffector ?? null,
        poleTargets: canonicalPoles,
        floorLock: this.sculptAids.floorLock,
        surfaceHeightAt,
        clampHandTarget,
        chainStiffness: this.sculptAids.chainStiffness,
        autoBalance: this.sculptAids.autoBalance,
        symmetry: this.sculptAids.symmetry,
        iterations: 10,
      },
    );

    // Apply solved hips + canonical bones directly to live VRM (zero re-bake lag)
    this.sculptHipsCurrentPos = [result.hipsPos[0], result.hipsPos[1], result.hipsPos[2]];
    this.writeCanonicalHipsPos(this.sculptHipsCurrentPos);

    const euler = new THREE.Euler(0, 0, 0, 'XYZ');
    for (const [bone, q] of Object.entries(result.localQuats) as Array<
      [VrmHumanBoneName, THREE.Quaternion | undefined]
    >) {
      if (!q) continue;
      euler.setFromQuaternion(q, 'XYZ');
      const deg: [number, number, number] = [
        this.roundDeg1(THREE.MathUtils.radToDeg(euler.x)),
        this.roundDeg1(THREE.MathUtils.radToDeg(euler.y)),
        this.roundDeg1(THREE.MathUtils.radToDeg(euler.z)),
      ];
      if (this.writeCanonicalBoneEulerDeg(bone, deg)) {
        this.sculptCurrent[bone] = deg;
      }
    }

    this.avatarRoot.updateMatrixWorld(true);
    this.currentVrm.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.sceneObjects.evaluateBoneAttached(this.getCurrentClipTime(), this.getSceneObjectAvatarBridge());
    this.sculptCom = this.toWorldComReport(result.com);
    this.sculptOverlay.syncFromVrm(this.sculptCom);
    this.renderLiveFrame();

    if (options.throttleEmit) {
      const now = performance.now();
      if (now - this.lastSculptDragEmitMs >= 32) {
        this.lastSculptDragEmitMs = now;
        this.emitPoseSculptState();
      }
    } else {
      this.emitPoseSculptState();
    }
    return this.getPoseSculptState();
  }

  public solvePoseSculptIk(options: {
    space?: 'world' | 'rig';
    effectors?: Partial<Record<PbikEffectorId, PbikEffectorTarget>>;
    activeEffector?: PbikEffectorId | null;
    poleTargets?: Partial<Record<PbikPoleId, [number, number, number]>>;
    pins?: Partial<PbikPinMap>;
    aids?: Partial<PoseSculptAids>;
    pushUndo?: boolean;
  }): PoseSculptState {
    const useRigSpace = options.space === 'rig';
    const metrics = useRigSpace ? this.getRigMetrics() : null;
    const resolvedEffectors =
      useRigSpace && metrics
        ? this.resolveRigSpaceEffectors(options.effectors, metrics)
        : options.effectors;
    const resolvedPoles =
      useRigSpace && metrics
        ? this.resolveRigSpacePoles(options.poleTargets, metrics)
        : options.poleTargets;

    const state = this.solvePoseSculptIkInternal({
      ...options,
      effectors: resolvedEffectors,
      poleTargets: resolvedPoles,
      pushUndo: options.pushUndo ?? true,
      throttleEmit: false,
      targetsAlreadyCanonical: useRigSpace && Boolean(metrics),
    });
    this.captureSculptPinnedAnchors();
    return state;
  }

  public configurePoseSculpt(options: {
    mode?: PoseSculptMode;
    gizmoMode?: PoseSculptGizmoMode;
    gizmoSpace?: PoseSculptGizmoSpace;
    selectedHandle?: PbikHandleId | null;
    selectedBone?: VrmHumanBoneName | null;
    mask?: PoseKeyframeMask;
    pins?: Partial<PbikPinMap>;
    aids?: Partial<PoseSculptAids>;
    timeSec?: number;
  }): PoseSculptState {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      this.startPoseSculpt();
    }

    if (options.mode) this.sculptMode = options.mode;
    if (options.gizmoMode) this.sculptGizmoMode = options.gizmoMode;
    if (options.gizmoSpace) this.sculptGizmoSpace = options.gizmoSpace;
    if (options.selectedHandle !== undefined) this.sculptSelectedHandle = options.selectedHandle;
    if (options.selectedBone !== undefined) this.sculptSelectedBone = options.selectedBone;
    if (options.mask) this.sculptMask = options.mask;
    if (options.pins) {
      this.sculptPins = { ...this.sculptPins, ...options.pins };
      this.captureSculptPinnedAnchors();
    }
    if (options.aids) {
      this.sculptAids = { ...this.sculptAids, ...options.aids };
    }

    if (options.timeSec !== undefined && this.sculptClipId && this.clips.has(this.sculptClipId)) {
      this.scrubAnimation(options.timeSec, this.sculptClipId);
      this.sculptTimeSec = this.getCurrentClipTime();
      this.captureCurrentFrameIntoSculptSession();
    }

    this.refreshSculptComAndOverlay();
    this.refreshSculptMotionTrail();
    this.refreshSculptGhostFrames();
    this.renderLiveFrame();
    this.emitPoseSculptState();
    return this.getPoseSculptState();
  }

  public undoPoseSculpt(): PoseSculptState {
    if (!this.currentVrm || !this.sculptActive || this.sculptUndoStack.length === 0) {
      return this.getPoseSculptState();
    }
    this.sculptRedoStack.push({
      bones: this.cloneSculptBones(this.sculptCurrent),
      hipsPos: [
        this.sculptHipsCurrentPos[0],
        this.sculptHipsCurrentPos[1],
        this.sculptHipsCurrentPos[2],
      ],
      pins: { ...this.sculptPins },
    });
    const prev = this.sculptUndoStack.pop()!;
    this.applySculptSnapshotState(prev);
    return this.getPoseSculptState();
  }

  public redoPoseSculpt(): PoseSculptState {
    if (!this.currentVrm || !this.sculptActive || this.sculptRedoStack.length === 0) {
      return this.getPoseSculptState();
    }
    this.sculptUndoStack.push({
      bones: this.cloneSculptBones(this.sculptCurrent),
      hipsPos: [
        this.sculptHipsCurrentPos[0],
        this.sculptHipsCurrentPos[1],
        this.sculptHipsCurrentPos[2],
      ],
      pins: { ...this.sculptPins },
    });
    const next = this.sculptRedoStack.pop()!;
    this.applySculptSnapshotState(next);
    return this.getPoseSculptState();
  }

  public deletePoseSculptKeyframe(options: {
    clipId?: string;
    keyframeId: string;
  }): {
    summary: AnimationRetargetSummary;
    state: AnimationState;
    poseSculpt: PoseSculptState;
  } {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    const record = this.resolveClipRecord(options.clipId ?? this.sculptClipId ?? undefined);
    const prevConfig = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    const nextKeyframes = prevConfig.poseKeyframes.filter((k) => k.id !== options.keyframeId);

    const prevTime = this.sculptTimeSec;
    const wasActive = this.sculptActive;
    const prevMask = this.sculptMask;

    const { summary, state } = this.updateAnimationRetargetConfig(
      record.id,
      { poseKeyframes: nextKeyframes, bypassRaw: false },
      false,
    );

    if (this.activeClipId === record.id) {
      this.scrubAnimation(prevTime, record.id, wasActive);
    }

    if (wasActive) {
      this.sculptTimeSec = this.getCurrentClipTime();
      this.sculptMask = prevMask;
      this.captureCurrentFrameIntoSculptSession();
      this.refreshSculptComAndOverlay();
      this.refreshSculptMotionTrail();
      this.refreshSculptGhostFrames();
      this.renderLiveFrame();
      this.emitPoseSculptState();
    }

    return {
      summary,
      state,
      poseSculpt: this.getPoseSculptState(),
    };
  }

  public setPoseSculptBones(options: {
    bones?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    relative?: boolean;
    handPreset?: {
      hand: 'left' | 'right' | 'both';
      preset: ActiveHandPresetId;
      strength?: number;
    };
    sculptPreset?: PoseSculptPresetId;
    mirror?: 'leftToRight' | 'rightToLeft';
    mask?: PoseKeyframeMask;
  }): PoseSculptState {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      this.startPoseSculpt({ mask: options.mask });
    }
    if (this.animPlaying) {
      this.pauseAnimation();
    }
    if (options.mask) {
      this.sculptMask = options.mask;
    }

    this.pushSculptUndoSnapshot();

    // Physical full-body PBIK starters (stand, sit, crouch, kneel) settle feet cleanly onto y = 0
    let appliedFullBodyStarter = false;
    if (options.sculptPreset) {
      const fullBodyStarter = getPoseSculptFullBodyStarter(options.sculptPreset);
      if (fullBodyStarter && this.sculptSkeletonSpec) {
        // Reset legs to clean neutral before PBIK settles them onto the floor
        const resetLegs: VrmHumanBoneName[] = [
          'leftUpperLeg',
          'leftLowerLeg',
          'leftFoot',
          'rightUpperLeg',
          'rightLowerLeg',
          'rightFoot',
        ];
        for (const lb of resetLegs) {
          if (this.writeCanonicalBoneEulerDeg(lb, [0, 0, 0])) {
            this.sculptCurrent[lb] = [0, 0, 0];
          }
        }
        for (const [bName, deg] of Object.entries(fullBodyStarter.seedBones) as Array<
          [VrmHumanBoneName, [number, number, number]]
        >) {
          if (this.writeCanonicalBoneEulerDeg(bName, deg)) {
            this.sculptCurrent[bName] = [deg[0], deg[1], deg[2]];
          }
        }

        const restY = this.sculptHipsRestPos[1];
        const targetHips: [number, number, number] = [
          this.sculptHipsRestPos[0] + fullBodyStarter.hipsOffsetRatio[0] * restY,
          Math.max(0.22, restY + fullBodyStarter.hipsOffsetRatio[1] * restY),
          this.sculptHipsRestPos[2] + fullBodyStarter.hipsOffsetRatio[2] * restY,
        ];
        this.sculptPins = {
          ...this.sculptPins,
          leftFoot: fullBodyStarter.pinFeet,
          rightFoot: fullBodyStarter.pinFeet,
        };
        // Anchor feet at neutral stance on floor before PBIK pulls hips down
        const lfOff = this.sculptSkeletonSpec.restLocalOffset.leftUpperLeg;
        const rfOff = this.sculptSkeletonSpec.restLocalOffset.rightUpperLeg;
        const leftAnkleY = this.sculptSkeletonSpec.leftSoleOffset;
        const rightAnkleY = this.sculptSkeletonSpec.rightSoleOffset;
        const lfAnchor: [number, number, number] = [lfOff ? lfOff[0] * 1.15 : 0.1, leftAnkleY, 0.04];
        const rfAnchor: [number, number, number] = [rfOff ? rfOff[0] * 1.15 : -0.1, rightAnkleY, 0.04];
        this.sculptPinnedAnchors.leftFoot = lfAnchor;
        this.sculptPinnedAnchors.rightFoot = rfAnchor;

        this.solvePoseSculptIkInternal({
          effectors: {
            hips: { position: targetHips },
            leftFoot: { position: lfAnchor },
            rightFoot: { position: rfAnchor },
          },
          activeEffector: 'hips',
          pushUndo: false,
          throttleEmit: false,
          targetsAlreadyCanonical: true,
        });
        this.captureSculptPinnedAnchors();
        appliedFullBodyStarter = true;
        // If no additional handPreset, bones, or mirror were requested, return immediately
        if (!options.handPreset && !options.bones && !options.mirror) {
          return this.getPoseSculptState();
        }
      }
    }

    const incoming: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    if (options.sculptPreset && !appliedFullBodyStarter) {
      Object.assign(incoming, buildPoseSculptPresetBones(options.sculptPreset, this.currentVrm));
      if (options.sculptPreset === 'tPose') {
        this.sculptHipsCurrentPos = [...this.sculptHipsRestPos];
        this.writeCanonicalHipsPos(this.sculptHipsCurrentPos);
      }
    }
    if (options.handPreset) {
      Object.assign(
        incoming,
        getHandPresetCanonicalEulers(
          options.handPreset.hand,
          options.handPreset.preset,
          options.handPreset.strength ?? 1,
        ),
      );
    }
    if (options.bones) {
      for (const [bName, val] of Object.entries(options.bones) as Array<
        [VrmHumanBoneName, [number, number, number] | undefined]
      >) {
        if (!val) continue;
        incoming[bName] = [val[0], val[1], val[2]];
      }
    }

    const applyOne = (bone: VrmHumanBoneName, deg: readonly [number, number, number]) => {
      if (!this.currentVrm?.humanoid?.getNormalizedBoneNode(bone)) return;
      let finalDeg: [number, number, number];
      if (options.relative && !options.sculptPreset && !options.handPreset) {
        const cur = this.sculptCurrent[bone] ?? this.readCanonicalBoneEulerDeg(bone) ?? [0, 0, 0];
        const qCur = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(cur[0]),
            THREE.MathUtils.degToRad(cur[1]),
            THREE.MathUtils.degToRad(cur[2]),
            'XYZ',
          ),
        );
        const qDelta = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(deg[0]),
            THREE.MathUtils.degToRad(deg[1]),
            THREE.MathUtils.degToRad(deg[2]),
            'XYZ',
          ),
        );
        qCur.multiply(qDelta).normalize();
        const e = new THREE.Euler().setFromQuaternion(qCur, 'XYZ');
        finalDeg = [
          this.roundDeg1(THREE.MathUtils.radToDeg(e.x)),
          this.roundDeg1(THREE.MathUtils.radToDeg(e.y)),
          this.roundDeg1(THREE.MathUtils.radToDeg(e.z)),
        ];
      } else {
        finalDeg = [
          this.roundDeg1(THREE.MathUtils.clamp(deg[0], -180, 180)),
          this.roundDeg1(THREE.MathUtils.clamp(deg[1], -180, 180)),
          this.roundDeg1(THREE.MathUtils.clamp(deg[2], -180, 180)),
        ];
      }
      if (this.writeCanonicalBoneEulerDeg(bone, finalDeg)) {
        this.sculptCurrent[bone] = finalDeg;
      }
    };

    for (const [bName, deg] of Object.entries(incoming) as Array<
      [VrmHumanBoneName, [number, number, number]]
    >) {
      applyOne(bName, deg);
    }

    if (options.mirror) {
      this.applySculptMirrorInternal(options.mirror);
    }

    this.currentVrm.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.captureSculptPinnedAnchors();
    this.refreshSculptComAndOverlay();
    this.renderLiveFrame();
    this.emitPoseSculptState();
    return this.getPoseSculptState();
  }

  private applySculptMirrorInternal(
    direction: 'leftToRight' | 'rightToLeft',
    bonesFilter?: readonly VrmHumanBoneName[],
  ): void {
    const srcPrefix = direction === 'leftToRight' ? 'left' : 'right';
    const candidates = bonesFilter && bonesFilter.length > 0 ? bonesFilter : this.sculptPresentBones;
    for (const bone of candidates) {
      if (!bone.startsWith(srcPrefix)) continue;
      const cur = this.sculptCurrent[bone];
      if (!cur) continue;
      const mirroredBone = getMirroredBoneName(bone);
      const mirroredDeg = mirrorCanonicalEulerDeg(cur);
      if (this.writeCanonicalBoneEulerDeg(mirroredBone, mirroredDeg)) {
        this.sculptCurrent[mirroredBone] = mirroredDeg;
      }
    }
  }

  public mirrorPoseSculpt(options: {
    direction: 'leftToRight' | 'rightToLeft';
    bones?: VrmHumanBoneName[];
  }): PoseSculptState {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      this.startPoseSculpt();
    }
    this.pushSculptUndoSnapshot();
    this.applySculptMirrorInternal(options.direction, options.bones);
    this.currentVrm.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.captureSculptPinnedAnchors();
    this.refreshSculptComAndOverlay();
    this.renderLiveFrame();
    this.emitPoseSculptState();
    return this.getPoseSculptState();
  }

  public resetPoseSculpt(options?: { bones?: VrmHumanBoneName[] }): PoseSculptState {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      return this.getPoseSculptState();
    }
    this.pushSculptUndoSnapshot();
    const targetBones =
      options?.bones && options.bones.length > 0 ? options.bones : this.sculptPresentBones;
    for (const bone of targetBones) {
      const snap = this.sculptSnapshot[bone];
      if (!snap) continue;
      if (this.writeCanonicalBoneEulerDeg(bone, snap)) {
        this.sculptCurrent[bone] = [snap[0], snap[1], snap[2]];
      }
    }
    if (!options?.bones || options.bones.length === 0 || options.bones.includes('hips')) {
      this.sculptHipsCurrentPos = [...this.sculptHipsBasePos];
      this.writeCanonicalHipsPos(this.sculptHipsCurrentPos);
    }
    this.currentVrm.update(0);
    this.avatarRoot.updateMatrixWorld(true);
    this.captureSculptPinnedAnchors();
    this.refreshSculptComAndOverlay();
    this.renderLiveFrame();
    this.emitPoseSculptState();
    return this.getPoseSculptState();
  }

  public stampPoseSculptKeyframe(options?: {
    clipId?: string;
    id?: string;
    timeSec?: number;
    startSec?: number;
    endSec?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    mask?: PoseKeyframeMask;
    bones?: VrmHumanBoneName[];
    hipsPositionDelta?: [number, number, number];
    strength?: number;
    ease?: PoseTweakEase;
    label?: string;
    exitAfterStamp?: boolean;
  }): {
    keyframe: PoseKeyframe;
    summary: AnimationRetargetSummary;
    state: AnimationState;
    poseSculpt: PoseSculptState;
  } {
    if (!this.currentVrm) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!this.sculptActive) {
      this.startPoseSculpt({ clipId: options?.clipId, mask: options?.mask });
    }

    const record = this.resolveClipRecord(options?.clipId ?? this.sculptClipId ?? undefined);
    const duration = Math.max(record.info.duration, 0.1);
    const mask: PoseKeyframeMask = options?.mask ?? this.sculptMask ?? 'fullBody';
    this.sculptMask = mask;

    const prevConfig = normalizeRetargetConfig(record.source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    const isSequenceClip = prevConfig.poseKeyframeMode === 'sequence' || this.sculptIsScratchClip;

    let selectedBones: readonly VrmHumanBoneName[];
    if (options?.bones && options.bones.length > 0) {
      selectedBones = options.bones;
    } else if (mask === 'custom') {
      const modified = this.computeModifiedSculptBones();
      selectedBones = modified.length > 0 ? modified : getBonesForPoseMask('fullBody');
    } else {
      selectedBones = getBonesForPoseMask(mask);
    }

    const stampedBones: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
    for (const bone of selectedBones) {
      const deg = this.sculptCurrent[bone] ?? this.readCanonicalBoneEulerDeg(bone);
      if (deg) {
        stampedBones[bone] = [deg[0], deg[1], deg[2]];
      }
    }
    if (Object.keys(stampedBones).length === 0) {
      throw new Error('NO_SCULPT_BONES_MATCHED');
    }

    const centerTime = THREE.MathUtils.clamp(
      options?.timeSec !== undefined ? options.timeSec : this.sculptTimeSec,
      0,
      duration,
    );
    const startSec =
      options?.startSec !== undefined
        ? THREE.MathUtils.clamp(options.startSec, 0, duration)
        : Math.max(0, Number((centerTime - 0.35).toFixed(3)));
    const endSec =
      options?.endSec !== undefined
        ? THREE.MathUtils.clamp(options.endSec, startSec + 0.05, duration)
        : Math.min(duration, Math.max(startSec + 0.12, Number((centerTime + 0.35).toFixed(3))));

    const keyframeId =
      options?.id && options.id.trim().length > 0
        ? options.id.trim()
        : `pose-${Math.round(centerTime * 100)}-${Date.now().toString(36).slice(-4)}`;

    const existingIdx = prevConfig.poseKeyframes.findIndex((k) => k.id === keyframeId);
    const existingKf = existingIdx >= 0 ? prevConfig.poseKeyframes[existingIdx] : null;

    // On scratch/sequence clips, base clip hips are always restPos, so measure delta from restPos
    // (prevents re-stamping an existing keyframe from zeroing out its previous hipsPositionDelta!).
    // On overlay mocap clips, if updating an existing keyframe, preserve its existing baseline contribution.
    let baseHipsRef: [number, number, number] = isSequenceClip
      ? this.sculptHipsRestPos
      : this.sculptHipsBasePos;
    if (!isSequenceClip && existingKf?.hipsPositionDelta) {
      const prevD = existingKf.hipsPositionDelta;
      baseHipsRef = [
        this.sculptHipsBasePos[0] - prevD[0],
        this.sculptHipsBasePos[1] - prevD[1],
        this.sculptHipsBasePos[2] - prevD[2],
      ];
    }

    const autoHipsDelta: [number, number, number] = [
      Number((this.sculptHipsCurrentPos[0] - baseHipsRef[0]).toFixed(4)),
      Number((this.sculptHipsCurrentPos[1] - baseHipsRef[1]).toFixed(4)),
      Number((this.sculptHipsCurrentPos[2] - baseHipsRef[2]).toFixed(4)),
    ];
    const resolvedHipsDelta = options?.hipsPositionDelta ?? autoHipsDelta;
    const includeHipsDelta =
      (mask === 'fullBody' || mask === 'legs' || mask === 'custom' || options?.hipsPositionDelta !== undefined) &&
      (Math.abs(resolvedHipsDelta[0]) > 0.001 ||
        Math.abs(resolvedHipsDelta[1]) > 0.001 ||
        Math.abs(resolvedHipsDelta[2]) > 0.001);

    const defaultFadeIn =
      startSec <= 0.005 ? 0 : Math.min(0.18, Math.max(0, Number((centerTime - startSec).toFixed(3))));
    const defaultFadeOut =
      endSec >= duration - 0.005 ? 0 : Math.min(0.18, Math.max(0, Number((endSec - centerTime).toFixed(3))));

    const keyframe: PoseKeyframe = {
      id: keyframeId,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      fadeInSec: options?.fadeInSec !== undefined ? options.fadeInSec : defaultFadeIn,
      fadeOutSec: options?.fadeOutSec !== undefined ? options.fadeOutSec : defaultFadeOut,
      mask,
      strength: options?.strength !== undefined ? options.strength : 1,
      ease: options?.ease ?? 'smoothstep',
      enabled: true,
      bones: stampedBones,
      ...(includeHipsDelta ? { hipsPositionDelta: resolvedHipsDelta } : {}),
      label: options?.label?.trim() || `Pose @ ${centerTime.toFixed(2)}s`,
    };

    const nextKeyframes =
      existingIdx >= 0
        ? prevConfig.poseKeyframes.map((k, idx) => (idx === existingIdx ? keyframe : k))
        : [...prevConfig.poseKeyframes, keyframe];

    const exitAfterStamp = options?.exitAfterStamp !== false;
    const prevFrozenTime = centerTime;
    const prevIsScratch = this.sculptIsScratchClip;
    const prevMode = this.sculptMode;
    const prevHandle = this.sculptSelectedHandle;
    const prevPins = { ...this.sculptPins };
    const prevAids = { ...this.sculptAids };

    if (exitAfterStamp) {
      this.clearPoseSculptSession(false);
    }

    const { summary, state } = this.updateAnimationRetargetConfig(
      record.id,
      {
        poseKeyframes: nextKeyframes,
        ...(isSequenceClip ? { poseKeyframeMode: 'sequence' } : {}),
        bypassRaw: false,
      },
      false,
    );

    if (this.activeClipId === record.id) {
      this.scrubAnimation(prevFrozenTime, record.id, !exitAfterStamp);
    }

    if (!exitAfterStamp) {
      this.sculptIsScratchClip = prevIsScratch;
      this.sculptMode = prevMode;
      this.sculptSelectedHandle = prevHandle;
      this.sculptPins = prevPins;
      this.sculptAids = prevAids;
      this.sculptTimeSec = prevFrozenTime;
      this.captureCurrentFrameIntoSculptSession();
      this.refreshSculptComAndOverlay();
      this.refreshSculptMotionTrail();
      this.refreshSculptGhostFrames();
      this.renderLiveFrame();
      this.emitPoseSculptState();
    } else {
      this.emitPoseSculptState();
    }

    return {
      keyframe,
      summary,
      state,
      poseSculpt: this.getPoseSculptState(),
    };
  }

  public exitPoseSculpt(options?: { restoreFrame?: boolean }): PoseSculptState {
    if (!this.sculptActive) {
      return this.getPoseSculptState();
    }
    this.clearPoseSculptSession(false);
    if (options?.restoreFrame !== false && this.currentVrm) {
      if (this.activeClipId && this.activeAction && this.mixer) {
        this.reevaluateActiveAnimations();
      } else {
        this.resetVrmPoseAndExpressions();
      }
      this.renderLiveFrame();
    }
    this.emitPoseSculptState();
    return this.getPoseSculptState();
  }

  /**
   * One-shot PBIK multi-keyframe animation composer.
   * Builds a smooth, physically grounded Studio Clip (`poseKeyframeMode: 'sequence'`)
   * with full-body PBIK solving, hand presets, bone fine-tuning, facial expression windows,
   * auto-blink, seamless loop crossfading, and optional diagnostics in a single call.
   */
  public buildPoseSculptSequence(options: {
    name?: string;
    durationSec?: number;
    fps?: number;
    space?: 'world' | 'rig';
    interpolation?: PoseSequenceInterpolation;
    overlapSec?: number;
    breathing?: number;
    autoFootPins?: boolean;
    loop?: boolean;
    loopBlendSec?: number;
    autoBlink?: boolean;
    floorLock?: boolean;
    autoBalance?: boolean;
    chainStiffness?: number;
    play?: boolean;
    exitAfter?: boolean;
    analyze?: boolean;
    keyframes: ReadonlyArray<{
      timeSec: number;
      holdSec?: number;
      label?: string;
      fromPrevious?: boolean;
      sculptPreset?: PoseSculptPresetId;
      effectors?: Partial<Record<PbikEffectorId, PbikEffectorTarget>>;
      activeEffector?: PbikEffectorId | null;
      poleTargets?: Partial<Record<PbikPoleId, [number, number, number]>>;
      pins?: Partial<PbikPinMap>;
      aids?: Partial<PoseSculptAids>;
      handPreset?: {
        hand: 'left' | 'right' | 'both';
        preset: ActiveHandPresetId;
        strength?: number;
      };
      bones?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
      relativeBones?: boolean;
      mirror?: 'leftToRight' | 'rightToLeft';
      expressions?: Record<string, number>;
      ease?: PoseTweakEase;
      mask?: PoseKeyframeMask;
    }>;
  }): {
    clipId: string;
    name: string;
    duration: number;
    keyframeCount: number;
    footPinCount: number;
    rigMetrics: RigMetrics | null;
    keyframes: Array<{
      id: string;
      timeSec: number;
      label: string;
      hipsDelta: [number, number, number];
      comInSupport: boolean | null;
      comMarginM: number | null;
      effectorPositions: Partial<Record<PbikEffectorId, [number, number, number]>>;
    }>;
    analysis: ClipDiagnosticsReport | null;
    summary: AnimationRetargetSummary;
    state: AnimationState;
    poseSculpt: PoseSculptState;
  } {
    if (!this.currentVrm || !this.currentModelInfo) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (!options.keyframes || options.keyframes.length === 0) {
      throw new Error('Provide at least one keyframe for pose.sculptSequence.');
    }

    const sortedInputs = [...options.keyframes].sort((a, b) => a.timeSec - b.timeSec);
    const maxInputTime = sortedInputs[sortedInputs.length - 1].timeSec;
    const durationSec = THREE.MathUtils.clamp(
      options.durationSec ?? Math.max(1.5, maxInputTime + 0.4),
      0.4,
      60,
    );
    const fps = THREE.MathUtils.clamp(options.fps ?? 30, 12, 60);
    const name = options.name?.trim() || 'Studio Sequence';
    const loop = options.loop !== false;
    const space: 'world' | 'rig' = options.space ?? 'world';
    const interpolation: PoseSequenceInterpolation = options.interpolation ?? 'spline';
    const overlapSec = THREE.MathUtils.clamp(options.overlapSec ?? 0.06, 0, 0.25);
    const breathing = THREE.MathUtils.clamp(options.breathing ?? 0.35, 0, 1);
    const autoFootPins = options.autoFootPins !== false;
    // Periodic C1 spline (`loopWrap: true`) already wraps seamlessly with matching tangents,
    // so avoid double-blending the tail unless explicitly requested or using non-spline mode.
    const loopBlendSec =
      options.loopBlendSec !== undefined
        ? THREE.MathUtils.clamp(options.loopBlendSec, 0, durationSec * 0.4)
        : loop && interpolation !== 'spline'
          ? Math.min(0.22, Number((durationSec * 0.12).toFixed(3)))
          : 0;

    // 1. Create a fresh blank Studio Clip in sequence mode
    this.createPoseSculptClip({ name, durationSec, fps });
    const clipId = this.sculptClipId;
    if (!clipId) {
      throw new Error('Failed to initialize Studio Clip.');
    }

    const rigMetrics = this.getRigMetrics();
    const baseAids: PoseSculptAids = {
      ...DEFAULT_POSE_SCULPT_AIDS,
      floorLock: options.floorLock !== undefined ? options.floorLock : true,
      autoBalance: options.autoBalance !== undefined ? options.autoBalance : false,
      chainStiffness:
        options.chainStiffness !== undefined
          ? THREE.MathUtils.clamp(options.chainStiffness, 0, 1)
          : DEFAULT_POSE_SCULPT_AIDS.chainStiffness,
    };
    this.sculptAids = { ...baseAids };

    const builtPoseKeyframes: PoseKeyframe[] = [];
    const builtExpressions: ExpressionTrackWindow[] = [];
    const solvedFootSamples: Array<{
      timeSec: number;
      leftPinned: boolean;
      rightPinned: boolean;
      leftFootPos?: [number, number, number];
      rightFootPos?: [number, number, number];
    }> = [];
    const keyframeReports: Array<{
      id: string;
      timeSec: number;
      label: string;
      hipsDelta: [number, number, number];
      comInSupport: boolean | null;
      comMarginM: number | null;
      effectorPositions: Partial<Record<PbikEffectorId, [number, number, number]>>;
    }> = [];

    for (let i = 0; i < sortedInputs.length; i++) {
      const item = sortedInputs[i];
      const t = THREE.MathUtils.clamp(item.timeSec, 0, durationSec);
      // Default holdSec = 0 so Kim-Kim-Shin C1 splines flow continuously without robotic dead stops.
      // Only create an explicit hold plateau when the caller sets holdSec > 0.005.
      const holdSec = THREE.MathUtils.clamp(item.holdSec ?? 0, 0, Math.max(0.05, durationSec * 0.4));
      const startSec =
        holdSec > 0.005
          ? Number(Math.max(0, t - holdSec * 0.5).toFixed(3))
          : Number(t.toFixed(3));
      const endSec =
        holdSec > 0.005
          ? Number(Math.min(durationSec, Math.max(startSec + 0.02, t + holdSec * 0.5)).toFixed(3))
          : startSec;
      const label = item.label?.trim() || `Key ${i + 1} @ ${t.toFixed(2)}s`;
      const kfId = `seq-${i + 1}-${Math.round(t * 100)}`;

      // Decide starting pose for this keyframe:
      // - If `fromPrevious` is true, or no `sculptPreset` is specified after keyframe 0, build incrementally from previous solved pose.
      // - Otherwise reset cleanly to rest T-pose / stand base before applying this keyframe's preset/targets.
      const keepPrev = item.fromPrevious === true || (i > 0 && !item.sculptPreset && item.fromPrevious !== false);
      if (!keepPrev) {
        for (const bone of this.sculptPresentBones) {
          if (this.writeCanonicalBoneEulerDeg(bone, [0, 0, 0])) {
            this.sculptCurrent[bone] = [0, 0, 0];
          }
        }
        this.sculptHipsCurrentPos = [...this.sculptHipsRestPos];
        this.writeCanonicalHipsPos(this.sculptHipsCurrentPos);
        this.sculptPins = { ...DEFAULT_PBIK_PINS };
        this.sculptPoleTargets = {};
        this.sculptAids = { ...baseAids };
        this.currentVrm.update(0);
        this.avatarRoot.updateMatrixWorld(true);
        this.captureSculptPinnedAnchors();
      }

      if (item.pins) {
        this.sculptPins = { ...this.sculptPins, ...item.pins };
        this.captureSculptPinnedAnchors();
      }
      if (item.aids) {
        this.sculptAids = { ...this.sculptAids, ...item.aids };
      }

      // Apply preset first (if requested)
      if (item.sculptPreset) {
        this.setPoseSculptBones({ sculptPreset: item.sculptPreset });
      } else if (i === 0 && !item.bones && item.effectors) {
        // Seed a natural relaxed standing stance before applying PBIK offsets on frame 0
        this.setPoseSculptBones({ sculptPreset: 'stand' });
      }

      // Evaluate scene object world transforms at keyframe time `t` so object anchors resolve accurately
      this.sceneObjects.evaluateIndependent(t);

      // Apply PBIK effectors / pole targets (translating rig-proportional space when requested)
      if (
        (item.effectors && Object.keys(item.effectors).length > 0) ||
        (item.poleTargets && Object.keys(item.poleTargets).length > 0)
      ) {
        const effKeys = Object.keys(item.effectors ?? {}) as PbikEffectorId[];
        const inferredActive: PbikEffectorId | null =
          item.activeEffector !== undefined
            ? item.activeEffector
            : effKeys.length === 1
              ? effKeys[0]
              : effKeys.includes('hips')
                ? 'hips'
                : effKeys[0] ?? null;

        this.solvePoseSculptIk({
          space,
          effectors: item.effectors,
          activeEffector: inferredActive,
          poleTargets: item.poleTargets,
          pins: item.pins,
          aids: item.aids,
          pushUndo: false,
        });
      }

      // Apply handPreset, FK bone tweaks, and mirror on top of PBIK result
      if (item.handPreset || (item.bones && Object.keys(item.bones).length > 0) || item.mirror) {
        this.setPoseSculptBones({
          ...(item.handPreset ? { handPreset: item.handPreset } : {}),
          ...(item.bones ? { bones: item.bones, relative: item.relativeBones } : {}),
          ...(item.mirror ? { mirror: item.mirror } : {}),
        });
      }

      // Capture final canonical bones & hips delta relative to rest hips
      const mask: PoseKeyframeMask = item.mask ?? 'fullBody';
      const maskBones = mask === 'custom' ? this.sculptPresentBones : getBonesForPoseMask(mask);
      const stampedBones: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
      for (const bone of maskBones) {
        const deg = this.sculptCurrent[bone] ?? this.readCanonicalBoneEulerDeg(bone);
        if (deg) {
          stampedBones[bone] = [deg[0], deg[1], deg[2]];
        }
      }

      const hipsDelta: [number, number, number] = [
        Number((this.sculptHipsCurrentPos[0] - this.sculptHipsRestPos[0]).toFixed(4)),
        Number((this.sculptHipsCurrentPos[1] - this.sculptHipsRestPos[1]).toFixed(4)),
        Number((this.sculptHipsCurrentPos[2] - this.sculptHipsRestPos[2]).toFixed(4)),
      ];
      const hasHipsDelta =
        Math.abs(hipsDelta[0]) > 0.001 ||
        Math.abs(hipsDelta[1]) > 0.001 ||
        Math.abs(hipsDelta[2]) > 0.001;

      builtPoseKeyframes.push({
        id: kfId,
        startSec,
        endSec,
        fadeInSec: 0,
        fadeOutSec: 0,
        mask,
        strength: 1,
        ease: item.ease ?? 'smoothstep',
        enabled: true,
        bones: stampedBones,
        ...(hasHipsDelta ? { hipsPositionDelta: hipsDelta } : {}),
        label,
      });

      // Convert per-keyframe facial expressions into smooth ExpressionTrackWindows
      if (item.expressions) {
        const prevT = i > 0 ? THREE.MathUtils.clamp(sortedInputs[i - 1].timeSec, 0, durationSec) : 0;
        const nextT =
          i < sortedInputs.length - 1
            ? THREE.MathUtils.clamp(sortedInputs[i + 1].timeSec, 0, durationSec)
            : durationSec;
        const exprStart = i === 0 ? 0 : Number(((prevT + t) * 0.5).toFixed(3));
        const exprEnd = i === sortedInputs.length - 1 ? durationSec : Number(((t + nextT) * 0.5).toFixed(3));
        const span = Math.max(0.1, exprEnd - exprStart);
        const fadeIn = i === 0 ? 0 : Number(Math.min(0.25, span * 0.35).toFixed(3));
        const fadeOut = i === sortedInputs.length - 1 ? 0 : Number(Math.min(0.25, span * 0.35).toFixed(3));

        for (const [exprName, weight] of Object.entries(item.expressions)) {
          if (!Number.isFinite(weight) || weight <= 0.001) continue;
          builtExpressions.push({
            id: `seq-expr-${i + 1}-${exprName}`,
            expression: exprName,
            peakWeight: Number(THREE.MathUtils.clamp(weight, 0, 1).toFixed(2)),
            startSec: exprStart,
            endSec: Math.max(exprStart + 0.05, exprEnd),
            fadeInSec: fadeIn,
            fadeOutSec: fadeOut,
            ease: item.ease ?? 'smoothstep',
            enabled: true,
            label: `${label}: ${exprName}`,
          });
        }
      }

      const spatial = this.computeLiveSculptSpatialTelemetry();
      solvedFootSamples.push({
        timeSec: t,
        leftPinned: Boolean(this.sculptPins.leftFoot),
        rightPinned: Boolean(this.sculptPins.rightFoot),
        leftFootPos: spatial.effectorPositions.leftFoot,
        rightFootPos: spatial.effectorPositions.rightFoot,
      });
      keyframeReports.push({
        id: kfId,
        timeSec: Number(t.toFixed(3)),
        label,
        hipsDelta,
        comInSupport: this.sculptCom ? this.sculptCom.inSupport : null,
        comMarginM: this.sculptCom ? Number(this.sculptCom.marginM.toFixed(4)) : null,
        effectorPositions: spatial.effectorPositions,
      });
    }

    // Auto-emit Analytical 2-Bone IK FootPinConstraints for contiguous grounded stance spans
    // so planted feet never skate or dip through the floor between keyframes.
    const autoBuiltFootPins: FootPinConstraint[] = [];
    if (autoFootPins && solvedFootSamples.length >= 2) {
      const soleLeft = rigMetrics?.soleOffsetM.left ?? 0.08;
      const soleRight = rigMetrics?.soleOffsetM.right ?? 0.08;
      const buildSidePins = (side: 'left' | 'right', soleOffset: number) => {
        const groundTolY = soleOffset + 0.045;
        let spanStart: number | null = null;
        let spanEnd: number | null = null;
        for (let i = 0; i < solvedFootSamples.length - 1; i++) {
          const a = solvedFootSamples[i];
          const b = solvedFootSamples[i + 1];
          const pinnedA = side === 'left' ? a.leftPinned : a.rightPinned;
          const pinnedB = side === 'left' ? b.leftPinned : b.rightPinned;
          const posA = side === 'left' ? a.leftFootPos : a.rightFootPos;
          const posB = side === 'left' ? b.leftFootPos : b.rightFootPos;
          const groundedA = Boolean(posA && posA[1] <= groundTolY);
          const groundedB = Boolean(posB && posB[1] <= groundTolY);
          const dxz = posA && posB ? Math.hypot(posB[0] - posA[0], posB[2] - posA[2]) : 99;
          const isStanceInterval = pinnedA && pinnedB && groundedA && groundedB && dxz <= 0.06;
          if (isStanceInterval) {
            if (spanStart === null) spanStart = a.timeSec;
            spanEnd = b.timeSec;
          } else if (spanStart !== null && spanEnd !== null) {
            if (spanEnd - spanStart >= 0.06) {
              const fade = Number(Math.min(0.08, (spanEnd - spanStart) * 0.25).toFixed(3));
              autoBuiltFootPins.push({
                id: `seq-pin-${side}-${autoBuiltFootPins.length + 1}`,
                foot: side,
                mode: 'plant',
                startSec: Number(spanStart.toFixed(3)),
                endSec: Number(spanEnd.toFixed(3)),
                fadeInSec: fade,
                fadeOutSec: fade,
                lockXZ: true,
                floorYMm: 0,
                ankleLevel: true,
                ease: 'smoothstep',
                enabled: true,
                label: `Auto ${side} stance`,
              });
            }
            spanStart = null;
            spanEnd = null;
          }
        }
        if (spanStart !== null && spanEnd !== null && spanEnd - spanStart >= 0.06) {
          const fade = Number(Math.min(0.08, (spanEnd - spanStart) * 0.25).toFixed(3));
          autoBuiltFootPins.push({
            id: `seq-pin-${side}-${autoBuiltFootPins.length + 1}`,
            foot: side,
            mode: 'plant',
            startSec: Number(spanStart.toFixed(3)),
            endSec: Number(spanEnd.toFixed(3)),
            fadeInSec: fade,
            fadeOutSec: fade,
            lockXZ: true,
            floorYMm: 0,
            ankleLevel: true,
            ease: 'smoothstep',
            enabled: true,
            label: `Auto ${side} stance`,
          });
        }
      };
      buildSidePins('left', soleLeft);
      buildSidePins('right', soleRight);
    }

    // 2. Bake the entire sequence in ONE clean retarget pass
    const exitAfter = options.exitAfter === true;
    if (exitAfter) {
      this.clearPoseSculptSession(false);
    }

    const { summary, state } = this.updateAnimationRetargetConfig(
      clipId,
      {
        poseKeyframes: builtPoseKeyframes,
        poseKeyframeMode: 'sequence',
        poseSequence: {
          interpolation,
          overlapSec,
          breathing,
          loopWrap: loop,
        },
        footPins: autoBuiltFootPins,
        face: {
          autoBlink: options.autoBlink !== false,
          blinkIntervalSec: 3.2,
          blinkDurationSec: 0.14,
          expressions: builtExpressions,
        },
        cleanup: {
          ...DEFAULT_RETARGET_CONFIG.cleanup,
          loopBlendSec,
        },
        bypassRaw: false,
      },
      false,
    );

    this.configureAnimation({ loop });
    const shouldPlay = options.play !== false;
    if (shouldPlay) {
      this.playAnimation(clipId, true);
    } else {
      this.scrubAnimation(0, clipId, !exitAfter);
    }

    if (!exitAfter) {
      this.sculptIsScratchClip = true;
      this.sculptTimeSec = this.getCurrentClipTime();
      if (!shouldPlay) {
        this.captureCurrentFrameIntoSculptSession();
        this.refreshSculptComAndOverlay();
      }
      this.refreshSculptMotionTrail();
      this.refreshSculptGhostFrames();
      this.renderLiveFrame();
      this.emitPoseSculptState();
    } else {
      this.emitPoseSculptState();
    }

    let analysis: ClipDiagnosticsReport | null = null;
    if (options.analyze !== false) {
      try {
        analysis = this.analyzeAnimation(clipId);
      } catch {
        analysis = null;
      }
    }

    return {
      clipId,
      name,
      duration: Number(durationSec.toFixed(4)),
      keyframeCount: builtPoseKeyframes.length,
      footPinCount: autoBuiltFootPins.length,
      rigMetrics,
      keyframes: keyframeReports,
      analysis,
      summary,
      state: this.getAnimationState(),
      poseSculpt: this.getPoseSculptState(),
    };
  }

  public exportAnimationVrma(
    clipId?: string,
    options?: {
      includeLayers?: boolean;
      includeLookExpressions?: boolean;
      optimize?: boolean;
      loopBlendSec?: number;
      decimateRotationDeg?: number;
      decimatePositionMm?: number;
      decimateExpression?: number;
    },
  ): {
    clipId: string;
    name: string;
    fileName: string;
    byteLength: number;
    bytes: Uint8Array;
    stats: VrmaExportStats;
  } {
    const record = this.resolveClipRecord(clipId);
    const includeLayers = options?.includeLayers !== false;
    const includeLookExpressions = Boolean(options?.includeLookExpressions);

    const exportLayers: Array<{
      source: ParsedAnimationSource;
      name: string;
      weight: number;
      additive: boolean;
    }> = [];
    if (includeLayers) {
      for (const cfg of this.layerConfigs.values()) {
        if (cfg.clipId === record.id || cfg.weight <= 1e-4) continue;
        const layerRec = this.clips.get(cfg.clipId);
        if (!layerRec) continue;
        exportLayers.push({
          source: layerRec.source,
          name: layerRec.info.name,
          weight: cfg.weight,
          additive: cfg.additive,
        });
      }
    }

    let lookExpressions: Record<string, number> | undefined;
    if (includeLookExpressions && this.currentVrm) {
      const exprState = this.lookController.getState('expressions');
      const map: Record<string, number> = {};
      for (const p of exprState.parameters) {
        if (typeof p.value === 'number' && p.value > 0.001) {
          const exprName = p.id.startsWith('expression.') ? p.id.slice('expression.'.length) : p.id;
          map[exprName] = p.value;
        }
      }
      if (Object.keys(map).length > 0) {
        lookExpressions = map;
      }
    }

    const { bytes, fileName, stats } = exportAnimationSourceToVrmaBinary(record.source, {
      displayName: record.info.name,
      vrm: this.currentVrm,
      restSoleBaseline: this.restSoleBaseline,
      layers: exportLayers,
      lookExpressions,
      loopBlendSec: options?.loopBlendSec,
      optimize: options?.optimize,
      decimateRotationDeg: options?.decimateRotationDeg,
      decimatePositionMm: options?.decimatePositionMm,
      decimateExpression: options?.decimateExpression,
    });
    return {
      clipId: record.id,
      name: record.info.name,
      fileName,
      byteLength: bytes.byteLength,
      bytes,
      stats,
    };
  }

  public selectPendingAnimation(clipId: string | null, autoPlay = false): AnimationState {
    if (!clipId || !this.clips.has(clipId)) {
      this.activeClipId = null;
      this.activeAction = null;
      this.animPlaying = false;
      this.resumeAnimOnModelLoad = false;
      this.savedAnimTimeSec = 0;
      this.emitAnimationState();
      return this.getAnimationState();
    }
    this.activeClipId = clipId;
    this.resumeAnimOnModelLoad = autoPlay;
    this.savedAnimTimeSec = 0;
    if (this.currentVrm && this.mixer) {
      if (autoPlay) {
        return this.playAnimation(clipId, true);
      }
      return this.scrubAnimation(0, clipId);
    }
    this.emitAnimationState();
    return this.getAnimationState();
  }

  private fallbackToRestPoseWithMessage(message: string): AnimationState {
    this.compatibilityMessage = message;
    this.stopNonLayerActions();
    this.activeClipId = null;
    this.activeAction = null;
    this.animPlaying = this.layers.size > 0 && this.animPlaying;
    this.resumeAnimOnModelLoad = false;
    this.savedAnimTimeSec = 0;
    this.reevaluateActiveAnimations();
    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public playAnimation(clipId?: string, restart = false): AnimationState {
    if (!this.currentVrm || !this.mixer) {
      throw new Error('NO_MODEL_LOADED');
    }
    const stayInSculpt = this.sculptActive && (!clipId || clipId === this.sculptClipId);
    if (!stayInSculpt) {
      this.clearPoseSculptSession(true);
    } else {
      this.sculptOverlay.setTemporaryHidden(true);
    }
    const record = this.resolveClipRecord(clipId);

    if (!record.clip) {
      const msg =
        record.info.warnings[0] ||
        `Animation "${record.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}". Returned to rest pose.`;
      return this.fallbackToRestPoseWithMessage(msg);
    }

    this.compatibilityMessage = null;

    if (this.activeClipId !== record.id || !this.activeAction) {
      // If clip was layered, promote it cleanly out of layers
      const existingLayer = this.layers.get(record.id);
      if (existingLayer) {
        existingLayer.action.stop();
        this.layers.delete(record.id);
      }
      this.layerConfigs.delete(record.id);
      this.stopNonLayerActions();
      this.resetVrmPoseAndExpressions();
      const action = this.mixer.clipAction(record.clip);
      action.stop();
      this.configureActionLoop(action);
      action.stopFading().stopWarping().reset();
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(1);
      action.play();
      this.activeClipId = record.id;
      this.activeAction = action;
    } else {
      this.configureActionLoop(this.activeAction);
      this.activeAction.stopFading().stopWarping();
      this.activeAction.enabled = true;
      this.activeAction.paused = false;
      this.activeAction.setEffectiveWeight(1);
      if (restart || (!this.animLoop && this.activeAction.time >= record.info.duration - 1e-4)) {
        this.activeAction.reset();
      }
      this.activeAction.play();
    }

    for (const layer of this.layers.values()) {
      layer.action.paused = false;
      layer.action.enabled = true;
    }

    this.animPlaying = true;
    this.resumeAnimOnModelLoad = true;
    this.simPaused = false;
    this.lastTickMs = performance.now();
    this.syncActiveSpringBoneGuard();
    this.mixer.update(0);
    this.currentVrm.update(0);
    this.savedAnimTimeSec = this.getCurrentClipTime();
    this.renderLiveFrame();
    this.emitAnimationState();
    if (stayInSculpt) {
      this.emitPoseSculptState();
    }
    return this.getAnimationState();
  }

  public pauseAnimation(): AnimationState {
    this.savedAnimTimeSec = this.getCurrentClipTime();
    this.animPlaying = false;
    this.resumeAnimOnModelLoad = false;
    if (this.sculptActive) {
      this.sculptOverlay.setTemporaryHidden(false);
      this.sculptTimeSec = this.savedAnimTimeSec;
      this.captureCurrentFrameIntoSculptSession();
      this.refreshSculptComAndOverlay();
      this.refreshSculptMotionTrail();
      this.refreshSculptGhostFrames();
      this.renderLiveFrame();
      this.emitPoseSculptState();
    }
    this.emitAnimationState();
    return this.getAnimationState();
  }

  /**
   * Deselect active animation (and optionally all layers) to return the avatar to its rest pose
   * WITHOUT removing any loaded animation clips.
   */
  public stopAnimation(clearLayers = true): AnimationState {
    this.clearPoseSculptSession(true);
    this.compatibilityMessage = null;
    this.savedAnimTimeSec = 0;

    if (!this.currentVrm || !this.mixer) {
      this.activeClipId = null;
      this.activeAction = null;
      this.animPlaying = false;
      this.resumeAnimOnModelLoad = false;
      if (clearLayers) {
        this.layers.clear();
        this.layerConfigs.clear();
      }
      this.emitAnimationState();
      return this.getAnimationState();
    }

    if (clearLayers) {
      this.mixer.stopAllAction();
      this.layers.clear();
      this.layerConfigs.clear();
      this.activeClipId = null;
      this.activeAction = null;
      this.animPlaying = false;
      this.resumeAnimOnModelLoad = false;
      this.resetVrmPoseAndExpressions();
    } else {
      this.stopNonLayerActions(null);
      this.activeClipId = null;
      this.activeAction = null;
      if (this.layers.size === 0) {
        this.animPlaying = false;
        this.resumeAnimOnModelLoad = false;
      }
      this.reevaluateActiveAnimations();
    }

    this.syncActiveSpringBoneGuard();
    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public scrubAnimation(timeSec: number, clipId?: string, preserveSculpt = false): AnimationState {
    if (!this.currentVrm || !this.mixer) {
      throw new Error('NO_MODEL_LOADED');
    }
    const stayInSculpt =
      preserveSculpt || (this.sculptActive && (!clipId || clipId === this.sculptClipId));
    if (!stayInSculpt) {
      this.clearPoseSculptSession(true);
    } else {
      this.sculptOverlay.setTemporaryHidden(false);
    }
    const record = this.resolveClipRecord(clipId);
    if (!record.clip) {
      const msg =
        record.info.warnings[0] ||
        `Animation "${record.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}". Returned to rest pose.`;
      return this.fallbackToRestPoseWithMessage(msg);
    }

    this.compatibilityMessage = null;

    if (this.activeClipId !== record.id || !this.activeAction) {
      const existingLayer = this.layers.get(record.id);
      if (existingLayer) {
        existingLayer.action.stop();
        this.layers.delete(record.id);
      }
      this.layerConfigs.delete(record.id);
      this.stopNonLayerActions();
      this.resetVrmPoseAndExpressions();
      const action = this.mixer.clipAction(record.clip);
      action.stop();
      this.configureActionLoop(action);
      action.stopFading().stopWarping().reset();
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(1);
      action.play();
      this.activeClipId = record.id;
      this.activeAction = action;
    }

    const duration = Math.max(record.info.duration, 0.001);
    const clamped = THREE.MathUtils.clamp(timeSec, 0, duration);

    this.animPlaying = false;
    this.resumeAnimOnModelLoad = false;
    this.savedAnimTimeSec = clamped;
    this.activeAction.stopFading().stopWarping();
    this.activeAction.enabled = true;
    this.activeAction.paused = false;
    this.activeAction.setEffectiveWeight(1);
    this.activeAction.play();
    this.activeAction.time = clamped;

    for (const layer of this.layers.values()) {
      const lRec = this.clips.get(layer.clipId);
      if (!lRec) continue;
      const lDur = Math.max(lRec.info.duration, 0.001);
      layer.action.enabled = true;
      layer.action.paused = false;
      layer.action.time = this.animLoop ? clamped % lDur : Math.min(clamped, lDur);
    }

    this.reevaluateActiveAnimations();
    this.evaluateSceneObjectsAtTime(clamped);
    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public stepAnimation(frames: number, dt?: number): AnimationState {
    if (!this.currentVrm || !this.mixer) {
      throw new Error('NO_MODEL_LOADED');
    }
    const record = this.resolveClipRecord();
    if (!record.clip) {
      const msg =
        record.info.warnings[0] ||
        `Animation "${record.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}". Returned to rest pose.`;
      return this.fallbackToRestPoseWithMessage(msg);
    }
    if (!this.activeAction) {
      this.scrubAnimation(0, record.id);
    }

    const stepDt = dt !== undefined ? THREE.MathUtils.clamp(dt, 0.001, 0.1) : this.fixedDt;
    this.fixedDt = stepDt;
    this.simPaused = true;
    this.animPlaying = false;
    this.resumeAnimOnModelLoad = false;

    if (frames > 0) {
      const count = Math.min(600, Math.round(frames));
      this.activeAction!.enabled = true;
      this.activeAction!.paused = false;
      this.activeAction!.play();
      for (const layer of this.layers.values()) {
        layer.action.enabled = true;
        layer.action.paused = false;
      }

      this.avatarRoot.updateMatrixWorld(true);
      for (let i = 0; i < count; i++) {
        this.mixer.update(stepDt * this.animSpeed);
        this.currentVrm.update(stepDt);
        this.frameCount += 1;
        this.simTimeSec += stepDt;
      }
      this.savedAnimTimeSec = this.getCurrentClipTime();
      this.evaluateSceneObjectsAtTime(this.savedAnimTimeSec);
      this.controls.update();
      this.renderLiveFrame();
      this.emitAnimationState();
      return this.getAnimationState();
    }

    // Step backward deterministically by scrubbing
    const deltaSec = frames * stepDt * this.animSpeed;
    const nextTime = Math.max(0, this.getCurrentClipTime() + deltaSec);
    return this.scrubAnimation(nextTime, record.id);
  }

  public configureAnimation(options: { speed?: number; loop?: boolean }): AnimationState {
    if (options.speed !== undefined) {
      this.animSpeed = THREE.MathUtils.clamp(options.speed, 0.1, 4);
    }
    if (options.loop !== undefined) {
      this.animLoop = options.loop;
      if (this.activeAction) {
        this.configureActionLoop(this.activeAction);
      }
      for (const layer of this.layers.values()) {
        this.configureActionLoop(layer.action);
      }
    }
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public crossfadeAnimation(clipId: string, durationSec = 0.35): AnimationState {
    if (!this.currentVrm || !this.mixer) {
      throw new Error('NO_MODEL_LOADED');
    }
    const targetRecord = this.clips.get(clipId);
    if (!targetRecord) {
      throw new Error('NO_ANIMATION_LOADED');
    }
    if (!targetRecord.clip) {
      const msg =
        targetRecord.info.warnings[0] ||
        `Animation "${targetRecord.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}". Returned to rest pose.`;
      return this.fallbackToRestPoseWithMessage(msg);
    }

    if (clipId === this.activeClipId && this.activeAction) {
      return this.playAnimation(clipId, false);
    }

    this.compatibilityMessage = null;

    const existingLayer = this.layers.get(clipId);
    if (existingLayer) {
      existingLayer.action.stop();
      this.layers.delete(clipId);
    }
    this.layerConfigs.delete(clipId);

    this.stopNonLayerActions(this.activeAction);
    const nextAction = this.mixer.clipAction(targetRecord.clip);
    nextAction.stop();
    this.configureActionLoop(nextAction);
    nextAction.stopFading().stopWarping().reset();
    nextAction.enabled = true;
    nextAction.paused = false;
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.play();

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.stopFading().stopWarping();
      this.activeAction.enabled = true;
      this.activeAction.paused = false;
      this.activeAction.setEffectiveWeight(1);
      this.activeAction.crossFadeTo(nextAction, THREE.MathUtils.clamp(durationSec, 0.05, 5), false);
    }

    this.activeClipId = clipId;
    this.activeAction = nextAction;
    this.animPlaying = true;
    this.resumeAnimOnModelLoad = true;
    this.mixer.update(0);
    this.currentVrm.update(0);
    this.savedAnimTimeSec = this.getCurrentClipTime();
    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public setAnimationLayer(
    clipId: string | undefined,
    options: { enabled: boolean; weight?: number; additive?: boolean },
  ): AnimationState {
    if (!options.enabled) {
      let changed = false;
      if (!clipId) {
        if (this.layers.size > 0 || this.layerConfigs.size > 0) {
          for (const entry of this.layers.values()) {
            entry.action.stop();
          }
          this.layers.clear();
          this.layerConfigs.clear();
          changed = true;
        }
      } else {
        if (!this.clips.has(clipId)) {
          throw new Error('NO_ANIMATION_LOADED');
        }
        const existing = this.layers.get(clipId);
        if (existing) {
          existing.action.stop();
          this.layers.delete(clipId);
          changed = true;
        }
        if (this.layerConfigs.delete(clipId)) {
          changed = true;
        }
      }
      if (changed && this.currentVrm && this.mixer) {
        if (!this.activeClipId && this.layers.size === 0) {
          this.animPlaying = false;
          this.resumeAnimOnModelLoad = false;
        }
        // Reset pose before re-evaluating remaining active tracks so bones/expressions
        // driven solely by the disabled layer return cleanly to rest pose.
        this.reevaluateActiveAnimations();
        this.renderLiveFrame();
      }
      this.emitAnimationState();
      return this.getAnimationState();
    }

    if (!clipId) {
      throw new Error('NO_ANIMATION_LOADED');
    }
    const record = this.clips.get(clipId);
    if (!record) {
      throw new Error('NO_ANIMATION_LOADED');
    }

    if (clipId === this.activeClipId) {
      throw new Error(
        'Cannot layer the currently active base clip on top of itself. Select another base clip or None first.',
      );
    }

    const weight = THREE.MathUtils.clamp(options.weight ?? 1, 0, 1);
    const additive = Boolean(options.additive);

    if (!this.currentVrm || !this.mixer) {
      throw new Error('NO_MODEL_LOADED');
    }

    if (!record.clip) {
      this.layerConfigs.delete(clipId);
      const msg =
        record.info.warnings[0] ||
        `Animation "${record.info.name}" does not fit "${this.currentModelInfo?.title ?? 'the active avatar'}".`;
      this.compatibilityMessage = msg;
      this.emitAnimationState();
      throw new Error(msg);
    }

    const prev = this.layers.get(clipId);
    if (prev && prev.additive !== additive) {
      prev.action.stop();
      this.layers.delete(clipId);
    }

    let sourceClip = record.clip;
    if (additive) {
      if (!record.additiveClip) {
        const cloned = record.clip.clone();
        cloned.name = `${record.clip.name}__additive`;
        THREE.AnimationUtils.makeClipAdditive(cloned);
        record.additiveClip = cloned;
      }
      sourceClip = record.additiveClip;
    }

    const action = this.mixer.clipAction(sourceClip);
    action.blendMode = additive ? THREE.AdditiveAnimationBlendMode : THREE.NormalAnimationBlendMode;
    this.configureActionLoop(action);
    action.enabled = true;
    action.paused = false;
    action.setEffectiveTimeScale(1);
    action.setEffectiveWeight(weight);
    action.play();

    this.layerConfigs.set(clipId, { clipId, weight, additive });
    this.layers.set(clipId, {
      clipId,
      action,
      weight,
      additive,
    });

    // If base was rest pose, start ticking layers so the layered animation is immediately live
    if (!this.activeClipId) {
      this.animPlaying = true;
      this.resumeAnimOnModelLoad = true;
      this.simPaused = false;
      this.lastTickMs = performance.now();
    }

    this.mixer.update(0);
    this.currentVrm.update(0);
    this.renderLiveFrame();
    this.emitAnimationState();
    return this.getAnimationState();
  }

  public setTransformMode(mode: TransformMode): void {
    this.transformMode = mode;
    this.syncGizmoAttachment();
  }

  private syncGizmoAttachment(): void {
    const selectedObjContainer = !this.sculptActive ? this.sceneObjects.getSelectedContainer() : null;
    if (selectedObjContainer) {
      this.transformControls.setMode(this.sceneObjects.getTransformMode());
      this.transformControls.attach(selectedObjContainer);
      this.transformHelper.visible = true;
      return;
    }
    if (!this.currentVrm || this.transformMode === 'view') {
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }
    this.transformControls.setMode(this.transformMode);
    this.transformControls.attach(this.avatarRoot);
    this.transformHelper.visible = true;
  }

  public setAvatarTransform(next: AvatarTransform): AvatarTransform {
    this.avatarRoot.position.set(next.position.x, next.position.y, next.position.z);
    this.avatarRoot.rotation.set(
      THREE.MathUtils.degToRad(next.rotationDeg.x),
      THREE.MathUtils.degToRad(next.rotationDeg.y),
      THREE.MathUtils.degToRad(next.rotationDeg.z),
    );
    const clampedScale = THREE.MathUtils.clamp(next.scale, 0.1, 5);
    this.avatarRoot.scale.setScalar(clampedScale);
    this.avatarRoot.updateMatrixWorld(true);
    this.lookController.syncLookAtTargetPosition();
    if (this.currentVrm) {
      this.currentVrm.update(0);
    }
    this.renderLiveFrame();
    const current = this.getAvatarTransform();
    this.callbacks.onTransformChange?.(current);
    return current;
  }

  public getAvatarTransform(): AvatarTransform {
    return {
      position: {
        x: Number(this.avatarRoot.position.x.toFixed(4)),
        y: Number(this.avatarRoot.position.y.toFixed(4)),
        z: Number(this.avatarRoot.position.z.toFixed(4)),
      },
      rotationDeg: {
        x: Number(THREE.MathUtils.radToDeg(this.avatarRoot.rotation.x).toFixed(2)),
        y: Number(THREE.MathUtils.radToDeg(this.avatarRoot.rotation.y).toFixed(2)),
        z: Number(THREE.MathUtils.radToDeg(this.avatarRoot.rotation.z).toFixed(2)),
      },
      scale: Number(this.avatarRoot.scale.x.toFixed(4)),
    };
  }

  public resetAvatarTransform(): AvatarTransform {
    return this.setAvatarTransform({
      position: { ...DEFAULT_AVATAR_TRANSFORM.position },
      rotationDeg: { ...DEFAULT_AVATAR_TRANSFORM.rotationDeg },
      scale: DEFAULT_AVATAR_TRANSFORM.scale,
    });
  }

  private emitAvatarTransform(): void {
    this.callbacks.onTransformChange?.(this.getAvatarTransform());
  }

  public getLoadedModelInfo(): LoadedModelInfo | null {
    return this.currentModelInfo ? { ...this.currentModelInfo } : null;
  }

  // ---------------------------------------------------------------------------
  // Phase 4: Live Look Parameters (Expressions, Spring Bones, Look-At, Materials, Lighting)
  // ---------------------------------------------------------------------------

  private emitLookState(): void {
    this.callbacks.onLookChange?.(this.lookController.getState());
  }

  public getLookState(section?: LookParameterSection): LookState {
    return this.lookController.getState(section);
  }

  private clearWardrobeFlashTimer(): void {
    if (this.wardrobePickFlashTimer !== null) {
      window.clearTimeout(this.wardrobePickFlashTimer);
      this.wardrobePickFlashTimer = null;
    }
  }

  private flashWardrobeHighlight(itemId: string): void {
    this.clearWardrobeFlashTimer();
    this.wardrobeController.setHoveredItem(itemId);
    this.renderLiveFrame();
    this.wardrobePickFlashTimer = window.setTimeout(() => {
      this.wardrobePickFlashTimer = null;
      this.wardrobeController.clearHighlight();
      if (!this.disposed) this.renderLiveFrame();
    }, 1100);
  }

  private syncWardrobeLookParams(): void {
    this.lookController.setWardrobeParams(this.wardrobeController.getLookParameterBindings());
  }

  private emitWardrobeState(): void {
    this.callbacks.onWardrobeChange?.(this.wardrobeController.getState());
  }

  public getWardrobeState(category?: WardrobeCategory): WardrobeState {
    return this.wardrobeController.getState(category);
  }

  public setWardrobeHover(targetId: string | null): void {
    this.clearWardrobeFlashTimer();
    this.lastWardrobeHoverId = targetId;
    this.wardrobeController.setHoveredItem(targetId);
    this.renderLiveFrame();
  }

  public setWardrobeSelectedTargets(targetIds: string[]): void {
    this.wardrobeController.setSelectedTargets(targetIds);
    if (!this.disposed) this.renderLiveFrame();
  }

  public setWardrobePickMode(active: boolean): void {
    this.wardrobePickMode = active;
    if (!active) {
      this.clearWardrobeFlashTimer();
      this.lastWardrobeHoverId = null;
      this.wardrobeController.clearHighlight();
      this.callbacks.onWardrobeHoverTarget?.(null);
    }
    this.renderer.domElement.style.cursor = active ? 'crosshair' : '';
    if (!this.disposed) this.renderLiveFrame();
  }

  public setWardrobePickLevel(level: WardrobePickLevel): void {
    this.wardrobePickLevel = level;
    if (this.lastWardrobeHoverId !== null) {
      this.lastWardrobeHoverId = null;
      this.wardrobeController.clearHighlight();
      this.callbacks.onWardrobeHoverTarget?.(null);
      if (!this.disposed) this.renderLiveFrame();
    }
  }

  public describeWardrobeTarget(targetId: string): WardrobePickedTarget | null {
    return this.wardrobeController.describeTarget(targetId);
  }

  public setWardrobeItems(
    updates: Array<{ itemId: string; visible: boolean }>,
  ): { ok: true; state: WardrobeState; updated: number } | { ok: false; message: string } {
    // Group by target visibility so a batch hide/show records ONE clean undo step
    const toShow = updates.filter((u) => u.visible).map((u) => u.itemId);
    const toHide = updates.filter((u) => !u.visible).map((u) => u.itemId);
    let updated = 0;
    if (toShow.length > 0) {
      const c = this.wardrobeController.setTargetsVisibility(toShow, true, true);
      if (c === 0) {
        return { ok: false, message: `Wardrobe target "${toShow[0]}" not found on the active model.` };
      }
      updated += c;
    }
    if (toHide.length > 0) {
      const c = this.wardrobeController.setTargetsVisibility(toHide, false, true);
      if (c === 0) {
        return { ok: false, message: `Wardrobe target "${toHide[0]}" not found on the active model.` };
      }
      updated += c;
    }
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return { ok: true, state, updated };
  }

  public setWardrobeCategory(category: WardrobeCategory, visible: boolean): WardrobeState {
    this.wardrobeController.setCategoryVisibility(category, visible);
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return state;
  }

  public soloWardrobeTargets(
    targetIds: string[] | null,
  ): { ok: true; state: WardrobeState } | { ok: false; message: string } {
    if (!this.wardrobeController.soloTargets(targetIds)) {
      return {
        ok: false,
        message: `Wardrobe target "${targetIds?.[0] ?? ''}" not found on the active model.`,
      };
    }
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return { ok: true, state };
  }

  public soloWardrobeItem(
    itemId: string | null,
  ): { ok: true; state: WardrobeState } | { ok: false; message: string } {
    return this.soloWardrobeTargets(itemId ? [itemId] : null);
  }

  public undoWardrobe(): WardrobeState {
    this.wardrobeController.undo();
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return state;
  }

  public splitWardrobeItem(
    itemId: string,
    split: boolean,
  ): { ok: true; state: WardrobeState; shellCount: number } | { ok: false; message: string } {
    const res = this.wardrobeController.setPrimitiveSplit(itemId, split);
    if (!res.ok) return { ok: false, message: res.message ?? 'Cannot split piece.' };
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return { ok: true, state, shellCount: res.shellCount };
  }

  public focusWardrobeTargets(targetIds: string[], instant = false): CameraState | null {
    const box = this.wardrobeController.computeTargetsWorldBounds(targetIds);
    if (!box) return null;

    box.getCenter(_center);
    box.getSize(_size);
    const spanY = Math.max(_size.y, 0.22);
    const spanX = Math.max(_size.x, 0.22);
    const spanZ = Math.max(_size.z, 0.22);

    _goalTarget.copy(_center);
    _offset.copy(this.activeCamera.position).sub(this.controls.target);
    if (_offset.lengthSq() < 1e-6) {
      _offset.set(0.25, 0.1, 1);
    }
    _offset.normalize();

    const horizSpan = Math.abs(_offset.z) * spanX + Math.abs(_offset.x) * spanZ;
    const dist = this.computeFramingDistance(spanY, Math.max(horizSpan, 0.22), 1.48, 1.38);
    _goalPos.copy(_goalTarget).addScaledVector(_offset, Math.max(dist, 0.4));
    this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(
      spanY,
      Math.max(horizSpan, 0.22),
      1.48,
      1.38,
    );

    this.cameraPreset = 'custom';
    this.orthoCamera.zoom = 1;
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.startCameraTransition(instant);
    return this.getCameraState();
  }

  public focusWardrobeItem(itemId: string, instant = false): CameraState | null {
    return this.focusWardrobeTargets([itemId], instant);
  }

  public resetWardrobe(): WardrobeState {
    this.wardrobeController.resetAll();
    this.syncWardrobeLookParams();
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.wardrobeController.getState();
    this.callbacks.onWardrobeChange?.(state);
    this.emitLookState();
    return state;
  }

  public buildWardrobeKeepSpecs(
    scope: 'visible' | 'selection' | 'item',
    targetIds?: string[] | string,
  ): { specs: PrimitiveKeepSpec[]; itemLabel?: string } {
    return this.wardrobeController.buildKeepSpecs(scope, targetIds);
  }

  public setLookParameters(
    values: Record<string, number | boolean>,
  ): { ok: true; state: LookState; updated: string[] } | { ok: false; error: ParameterApplyError } {
    const res = this.lookController.setParameters(values);
    if (!res.ok) return res;
    if (this.currentVrm) {
      this.lookController.syncLookAtTargetPosition();
      this.currentVrm.update(0);
    }
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.lookController.getState();
    this.callbacks.onLookChange?.(state);
    this.emitWardrobeState();
    return { ok: true, state, updated: res.updated };
  }

  public applyLookPreset(
    values: Record<string, number | boolean>,
  ): { applied: string[]; skipped: string[]; state: LookState } {
    const { applied, skipped } = this.lookController.applyPresetValues(values);
    if (this.currentVrm) {
      this.lookController.syncLookAtTargetPosition();
      this.currentVrm.update(0);
    }
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.lookController.getState();
    this.callbacks.onLookChange?.(state);
    this.emitWardrobeState();
    return { applied, skipped, state };
  }

  public resetLookParameters(options?: {
    section?: LookParameterSection;
    ids?: string[];
  }): { ok: true; state: LookState; resetIds: string[] } | { ok: false; error: ParameterApplyError } {
    const res = this.lookController.resetParameters(options);
    if (!res.ok) return res;
    if (!options?.section || options.section === 'wardrobe') {
      if (!options?.ids) {
        this.wardrobeController.resetAll();
        this.syncWardrobeLookParams();
      }
    }
    if (this.currentVrm) {
      this.lookController.syncLookAtTargetPosition();
      this.currentVrm.update(0);
    }
    this.backdropForceSample = true;
    this.renderLiveFrame();
    const state = this.lookController.getState();
    this.callbacks.onLookChange?.(state);
    this.emitWardrobeState();
    return { ok: true, state, resetIds: res.resetIds };
  }

  public captureLookValues(onlyChanged = false): Record<string, number | boolean> {
    return this.lookController.captureValues(onlyChanged);
  }

  public getViewportSize(): ViewportSize {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    return {
      width,
      height,
      dpr: this.currentDpr,
    };
  }

  private syncInactiveCamera(): void {
    const other = this.activeCamera === this.camera ? this.orthoCamera : this.camera;
    other.position.copy(this.activeCamera.position);
    other.quaternion.copy(this.activeCamera.quaternion);
    other.up.copy(this.activeCamera.up);
    other.updateMatrixWorld(true);
  }

  public setCameraProjection(projection: CameraProjection, renderNow = true): CameraState {
    if (this.cameraProjection === projection) {
      return this.getCameraState();
    }
    const prevCam = this.activeCamera;
    const dist = Math.max(prevCam.position.distanceTo(this.controls.target), 0.1);

    if (projection === 'orthographic') {
      // Match current perspective vertical framing height at target distance
      const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
      this.orthoHalfHeight = Math.max(0.15, dist * Math.tan(vFovRad * 0.5));
      this.goalOrthoHalfHeight = this.orthoHalfHeight;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(this.camera.position);
      this.orthoCamera.up.copy(this.camera.up);
      this.activeCamera = this.orthoCamera;
    } else {
      // Match current orthographic framing back to perspective distance
      const effectiveHalf = this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 0.05);
      const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
      const matchedDist = THREE.MathUtils.clamp(
        effectiveHalf / Math.max(Math.tan(vFovRad * 0.5), 0.05),
        this.controls.minDistance,
        this.controls.maxDistance,
      );
      _offset.copy(this.orthoCamera.position).sub(this.controls.target);
      if (_offset.lengthSq() < 1e-6) _offset.set(0, 0, 1);
      _offset.normalize().multiplyScalar(matchedDist);
      this.camera.position.copy(this.controls.target).add(_offset);
      this.camera.up.copy(this.orthoCamera.up);
      this.activeCamera = this.camera;
    }

    this.cameraProjection = projection;
    this.updateCameraProjectionMatrices();
    this.controls.object = this.activeCamera;
    this.transformControls.camera = this.activeCamera;
    this.sculptOverlay.setCamera(this.activeCamera);
    this.controls.update();
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    if (renderNow) {
      this.renderLiveFrame();
    }
    return this.getCameraState();
  }

  public getCameraState(): CameraState {
    const distance = this.activeCamera.position.distanceTo(this.controls.target);
    const effectiveHalf =
      this.cameraProjection === 'orthographic'
        ? Number((this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 0.05)).toFixed(4))
        : undefined;
    return {
      position: {
        x: Number(this.activeCamera.position.x.toFixed(4)),
        y: Number(this.activeCamera.position.y.toFixed(4)),
        z: Number(this.activeCamera.position.z.toFixed(4)),
      },
      target: {
        x: Number(this.controls.target.x.toFixed(4)),
        y: Number(this.controls.target.y.toFixed(4)),
        z: Number(this.controls.target.z.toFixed(4)),
      },
      fov: Number(this.camera.fov.toFixed(2)),
      distance: Number(distance.toFixed(4)),
      aspect: Number(this.camera.aspect.toFixed(4)),
      near: this.activeCamera.near,
      far: this.activeCamera.far,
      projection: this.cameraProjection,
      preset: this.cameraPreset,
      ...(effectiveHalf !== undefined ? { orthoHalfHeight: effectiveHalf } : {}),
    };
  }

  public setCamera(options: {
    position?: Vec3;
    target?: Vec3;
    fov?: number;
    projection?: CameraProjection;
    instant?: boolean;
  }): CameraState {
    if (options.fov !== undefined) {
      this.camera.fov = THREE.MathUtils.clamp(options.fov, 10, 120);
      this.camera.updateProjectionMatrix();
    }
    if (options.projection && options.projection !== this.cameraProjection) {
      this.setCameraProjection(options.projection, false);
    }

    _goalPos.copy(this.activeCamera.position);
    _goalTarget.copy(this.controls.target);

    if (options.position) {
      _goalPos.set(options.position.x, options.position.y, options.position.z);
    }
    if (options.target) {
      _goalTarget.set(options.target.x, options.target.y, options.target.z);
    }
    if (options.position || options.target) {
      this.cameraPreset = 'custom';
      this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    }

    this.goalOrthoHalfHeight = this.orthoHalfHeight;
    const instant = options.instant !== false;
    this.startCameraTransition(instant);
    if (instant || this.isSoftwareGl) {
      this.renderLiveFrame();
    }
    return this.getCameraState();
  }

  public getCameraQuaternion(out = new THREE.Quaternion()): THREE.Quaternion {
    return out.copy(this.activeCamera.quaternion);
  }

  public setCameraAxisView(axis: AxisViewDirection, instant = false): CameraState {
    const axisVectors: Record<AxisViewDirection, [number, number, number]> = {
      '+x': [1, 0, 0],
      '-x': [-1, 0, 0],
      '+y': [0, 1, 0],
      '-y': [0, -1, 0],
      '+z': [0, 0, 1],
      '-z': [0, 0, -1],
    };
    const oppositeAxis: Record<AxisViewDirection, AxisViewDirection> = {
      '+x': '-x',
      '-x': '+x',
      '+y': '-y',
      '-y': '+y',
      '+z': '-z',
      '-z': '+z',
    };

    // Blender behavior: clicking the axis we are already looking down flips to the opposite side
    const [reqX, reqY, reqZ] = axisVectors[axis];
    _offset.copy(this.activeCamera.position).sub(this.controls.target);
    let resolvedAxis: AxisViewDirection = axis;
    if (_offset.lengthSq() > 1e-6) {
      _offset.normalize();
      const dot = _offset.x * reqX + _offset.y * reqY + _offset.z * reqZ;
      if (dot > 0.992) {
        resolvedAxis = oppositeAxis[axis];
      }
    }

    // Switch to true Orthographic view for axial alignment, matching Blender's gizmo
    if (this.cameraProjection !== 'orthographic') {
      this.setCameraProjection('orthographic', false);
    }

    this.cameraPreset =
      resolvedAxis === '+z'
        ? 'front'
        : resolvedAxis === '+x'
          ? 'side'
          : resolvedAxis === '+y'
            ? 'top'
            : 'custom';

    const [dx, dy, dz] = axisVectors[resolvedAxis];

    if (!this.currentVrm) {
      const dist = 3.1;
      _goalTarget.set(0, 0.88, 0);
      if (dy !== 0) {
        _goalPos.set(0, 0.88 + dy * dist, 0.015);
      } else {
        _goalPos.set(dx * dist, 0.88, dz * dist);
      }
      this.goalOrthoHalfHeight = 1.02;
      this.orthoCamera.zoom = 1;
      this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
      this.startCameraTransition(instant);
      return this.getCameraState();
    }

    this.avatarRoot.updateMatrixWorld(true);
    _box.setFromObject(this.avatarRoot);
    if (_box.isEmpty()) {
      _center.set(0, 0.85, 0);
      _size.set(0.6, 1.6, 0.5);
    } else {
      _box.getCenter(_center);
      _box.getSize(_size);
    }

    const hipsNode = this.currentVrm.humanoid?.getNormalizedBoneNode('hips');
    if (hipsNode) {
      hipsNode.getWorldPosition(_headPos);
      _center.x = _headPos.x;
      _center.z = _headPos.z;
    }

    const bodyHeight = Math.max(_size.y, 0.6);
    const bodyWidth = Math.min(Math.max(_size.x * 0.78, 0.55), bodyHeight * 0.95);
    const bodyDepth = Math.min(Math.max(_size.z * 0.85, 0.5), bodyHeight * 0.85);
    const framedTargetY = _box.min.y + bodyHeight * 0.55;

    if (dy !== 0) {
      // +Y (Top) or -Y (Bottom) orthographic view
      const span = Math.max(bodyWidth, bodyDepth, 0.85);
      const dist = Math.max(this.computeFramingDistance(span, span, 1.32, 1.32), bodyHeight + 1.8);
      const midY = _box.min.y + bodyHeight * 0.5;
      _goalTarget.set(_center.x, midY, _center.z);
      _goalPos.set(_center.x, midY + dy * dist, _center.z + 0.015);
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(span, span, 1.32, 1.32);
    } else {
      // ±X (Right/Left) or ±Z (Front/Back) orthographic view
      const horizontalSpan = dx !== 0 ? bodyDepth : bodyWidth;
      const dist = this.computeFramingDistance(bodyHeight, horizontalSpan, 1.25, 1.18);
      _goalTarget.set(_center.x, framedTargetY, _center.z);
      _goalPos.set(_center.x + dx * dist, framedTargetY, _center.z + dz * dist);
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(bodyHeight, horizontalSpan, 1.25, 1.18);
    }

    this.orthoCamera.zoom = 1;
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.startCameraTransition(instant);
    return this.getCameraState();
  }

  public orbitCamera(deltaAzimuthDeg: number, deltaPolarDeg: number): CameraState {
    this.transitionActive = false;
    this.cameraPreset = 'custom';
    _offset.copy(this.activeCamera.position).sub(this.controls.target);
    if (_offset.lengthSq() < 1e-6) {
      _offset.set(0, 0, 1);
    }
    _spherical.setFromVector3(_offset);
    _spherical.theta += THREE.MathUtils.degToRad(deltaAzimuthDeg);
    _spherical.phi = THREE.MathUtils.clamp(
      _spherical.phi + THREE.MathUtils.degToRad(deltaPolarDeg),
      0.015,
      Math.PI - 0.015,
    );
    _offset.setFromSpherical(_spherical);
    this.activeCamera.position.copy(this.controls.target).add(_offset);
    this.syncInactiveCamera();
    this.controls.update();
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.renderLiveFrame();
    return this.getCameraState();
  }

  public zoomCamera(options: { factor?: number; deltaDistance?: number }): CameraState {
    this.transitionActive = false;
    if (this.cameraProjection === 'orthographic') {
      const currentHalf = this.orthoHalfHeight / Math.max(this.orthoCamera.zoom, 0.05);
      let nextHalf = currentHalf;
      if (options.factor !== undefined) {
        nextHalf = currentHalf * options.factor;
      } else if (options.deltaDistance !== undefined) {
        nextHalf = currentHalf + options.deltaDistance * 0.35;
      }
      this.orthoHalfHeight = THREE.MathUtils.clamp(nextHalf, 0.12, 10);
      this.goalOrthoHalfHeight = this.orthoHalfHeight;
      this.orthoCamera.zoom = 1;
      this.updateCameraProjectionMatrices();
      this.controls.update();
      this.renderLiveFrame();
      return this.getCameraState();
    }

    _offset.copy(this.camera.position).sub(this.controls.target);
    const currentDist = Math.max(_offset.length(), 0.01);
    if (_offset.lengthSq() < 1e-6) {
      _offset.set(0, 0, 1);
    } else {
      _offset.normalize();
    }

    let nextDist = currentDist;
    if (options.factor !== undefined) {
      nextDist = currentDist * options.factor;
    } else if (options.deltaDistance !== undefined) {
      nextDist = currentDist + options.deltaDistance;
    }

    nextDist = THREE.MathUtils.clamp(nextDist, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).addScaledVector(_offset, nextDist);
    this.syncInactiveCamera();
    this.controls.update();
    this.renderLiveFrame();
    return this.getCameraState();
  }

  public panCamera(deltaX: number, deltaY: number): CameraState {
    this.transitionActive = false;
    this.cameraPreset = 'custom';
    this.activeCamera.updateMatrixWorld(true);
    _panRight.setFromMatrixColumn(this.activeCamera.matrixWorld, 0).normalize();
    _panUp.setFromMatrixColumn(this.activeCamera.matrixWorld, 1).normalize();

    _offset.set(0, 0, 0).addScaledVector(_panRight, deltaX).addScaledVector(_panUp, deltaY);
    this.activeCamera.position.add(_offset);
    this.controls.target.add(_offset);
    this.syncInactiveCamera();
    this.controls.update();
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.renderLiveFrame();
    return this.getCameraState();
  }

  public getTimeState(): TimeState {
    return {
      paused: this.simPaused,
      fixedDt: Number(this.fixedDt.toFixed(6)),
      frameCount: this.frameCount,
      simTimeSec: Number(this.simTimeSec.toFixed(4)),
      springBoneCount: this.currentVrm?.springBoneManager?.joints.size ?? 0,
    };
  }

  public pauseSimulation(): TimeState {
    this.simPaused = true;
    this.renderLiveFrame();
    return this.getTimeState();
  }

  public resumeSimulation(): TimeState {
    this.simPaused = false;
    this.lastTickMs = performance.now();
    return this.getTimeState();
  }

  public stepFrames(frames: number, dt?: number): TimeState {
    const count = Math.max(1, Math.min(600, Math.round(frames)));
    const stepDt = dt !== undefined ? THREE.MathUtils.clamp(dt, 0.001, 0.1) : this.fixedDt;
    this.fixedDt = stepDt;
    this.simPaused = true;

    if (this.transitionActive) {
      this.activeCamera.position.copy(_goalPos);
      this.controls.target.copy(_goalTarget);
      this.orthoHalfHeight = this.goalOrthoHalfHeight;
      this.updateCameraProjectionMatrices();
      this.syncInactiveCamera();
      this.transitionActive = false;
    }

    this.avatarRoot.updateMatrixWorld(true);
    for (let i = 0; i < count; i++) {
      if (this.mixer && this.animPlaying) {
        this.mixer.update(stepDt * this.animSpeed);
      } else {
        this.lookController.applyManualExpressionsToVrm();
      }
      if (this.currentVrm) {
        this.lookController.syncLookAtTargetPosition();
        this.currentVrm.update(stepDt);
      }
      this.frameCount += 1;
      this.simTimeSec += stepDt;
    }

    this.evaluateSceneObjectsAtTime(this.getCurrentClipTime());
    this.controls.update();
    this.renderLiveFrame();
    if (this.clips.size > 0) {
      this.emitAnimationState();
    }
    return this.getTimeState();
  }

  public setReferenceMediaSourceProvider(
    provider: (() => ReferenceCompositeSource | null) | null,
  ): void {
    this.referenceSourceProvider = provider;
  }

  public captureScreenshot(options?: {
    maxWidth?: number;
    format?: 'jpeg' | 'png' | 'webp';
    quality?: number;
    includeReference?: boolean;
    pass?: ScreenshotPass;
    includeHud?: boolean;
    includeMarkers?: boolean;
    includeMeasurements?: boolean;
    includeHeightRuler?: boolean;
  }): ScreenshotResult {
    const maxWidth = THREE.MathUtils.clamp(Math.round(options?.maxWidth ?? 1024), 128, 2048);
    const format = options?.format ?? 'jpeg';
    const quality = THREE.MathUtils.clamp(options?.quality ?? 0.85, 0.1, 1);
    const includeReference = options?.includeReference !== false;
    const isInspect = this.inspectSettings.canvasMode === 'inspect';
    const pass: ScreenshotPass = options?.pass ?? 'beauty';
    const showHud = options?.includeHud ?? (isInspect && this.inspectSettings.showHud);
    const showMarkers = options?.includeMarkers ?? (isInspect && this.inspectSettings.showBoneMarkers);
    const showMeasurements =
      options?.includeMeasurements ?? (isInspect && this.inspectSettings.showMeasurements);
    const showHeightRuler =
      options?.includeHeightRuler ?? (isInspect && this.inspectSettings.showHeightRuler);
    const mimeType: ScreenshotResult['mimeType'] =
      format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';

    if (this.transitionActive) {
      this.activeCamera.position.copy(_goalPos);
      this.controls.target.copy(_goalTarget);
      this.orthoHalfHeight = this.goalOrthoHalfHeight;
      this.updateCameraProjectionMatrices();
      this.syncInactiveCamera();
      this.transitionActive = false;
    }

    const prevViewportInset = { ...this.viewportInset };
    const hadViewportInset =
      prevViewportInset.left > 0 ||
      prevViewportInset.right > 0 ||
      prevViewportInset.top > 0 ||
      prevViewportInset.bottom > 0;
    if (hadViewportInset) {
      this.viewportInset = { left: 0, right: 0, top: 0, bottom: 0 };
      this.updateCameraProjectionMatrices();
    }

    this.controls.update();

    // Sample pose and ensure 3D height ruler matches screenshot toggle before WebGL draw
    const pose = this.sampleLivePoseFast();
    const prevRulerVis = this.heightRuler.group.visible;
    if (this.currentVrm) {
      this.avatarRoot.updateMatrixWorld(true);
      _box.setFromObject(this.avatarRoot);
      if (!_box.isEmpty() && Number.isFinite(_box.min.x) && Number.isFinite(_box.max.x)) {
        this.avatarWorldBounds = {
          minX: _box.min.x,
          maxX: _box.max.x,
          minY: _box.min.y,
          maxY: _box.max.y,
          minZ: _box.min.z,
          maxZ: _box.max.z,
        };
      } else {
        this.avatarWorldBounds = null;
      }
    } else {
      this.avatarWorldBounds = null;
    }
    if (showHeightRuler && this.currentVrm) {
      const anchorX = Number.isFinite(_box.max.x)
        ? Math.max(_box.max.x + 0.24, this.avatarRoot.position.x + 0.52)
        : 0.6;
      const topY =
        Number.isFinite(_box.max.y) && _box.max.y > 0.1
          ? _box.max.y
          : this.currentModelInfo?.height ?? 1.6;
      const visuals =
        this.inspectSettings.canvasMode === 'inspect'
          ? INSPECT_VISUALS
          : THEME_VISUALS[this.currentTheme];
      this.heightRuler.update({
        anchorX,
        anchorZ: this.avatarRoot.position.z,
        modelHeightM: topY,
        eyeHeightM: pose?.face ? pose.face.eyesCenter.y : null,
        mouthHeightM: pose?.face ? pose.face.mouth.y : null,
        lineColor: visuals.rulerLine,
        accentColor: visuals.rulerAccent,
      });
      this.heightRuler.setVisible(true);
    } else {
      this.heightRuler.setVisible(false);
    }

    // Detach live wireframe overlay before pass render so every pass sees authentic avatar materials
    const wasLiveWireframe = this.liveWireframe.isActive();
    if (wasLiveWireframe) {
      this.liveWireframe.detach(this.scene);
    }

    // Update live studio contact shadow & satin reflection right before beauty screenshot
    const prevStudioVisShot = this.studioRoom.group.visible;
    if (!isInspect && pass === 'beauty') {
      this.studioRoom.updateBeforeRender({
        renderer: this.renderer,
        scene: this.scene,
        camera: this.activeCamera,
        avatarRoot: this.avatarRoot,
        hasAvatar: Boolean(this.currentVrm),
        footAnchorXZ: this.getStudioFootAnchorXZ(),
        keyLightPos: this.keyLight.position,
        hideObjects: [
          this.grid.group,
          this.originGizmo.group,
          this.heightRuler.group,
          this.transformHelper,
          this.shadowPlane,
        ],
      });
    } else if (pass !== 'beauty') {
      this.studioRoom.setVisible(false);
    }

    this.sculptOverlay.setTemporaryHidden(true);
    // Synchronous multi-pass render right before reading the WebGL drawing buffer
    try {
      renderSceneForPass({
        renderer: this.renderer,
        scene: this.scene,
        camera: this.activeCamera,
        avatarRoot: this.avatarRoot,
        vrm: this.currentVrm,
        pass,
        hideTransformHelper: this.transformHelper,
      });
    } finally {
      this.sculptOverlay.setTemporaryHidden(false);
      this.studioRoom.setVisible(prevStudioVisShot);
    }

    const sourceCanvas = this.renderer.domElement;
    const srcW = Math.max(sourceCanvas.width, 1);
    const srcH = Math.max(sourceCanvas.height, 1);

    // Check if an active, ready reference media frame should be composited
    const refSource = includeReference ? this.referenceSourceProvider?.() ?? null : null;
    const refReady = (() => {
      if (!refSource || !refSource.state.visible) return false;
      const el = refSource.element;
      if (el instanceof HTMLVideoElement) {
        return el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0;
      }
      return el.complete && el.naturalWidth > 0 && el.naturalHeight > 0;
    })();

    const activeRec = this.activeClipId ? this.clips.get(this.activeClipId) ?? null : null;

    const paintScreenshotOverlay = (
      ctx: CanvasRenderingContext2D,
      viewportRect: { x: number; y: number; width: number; height: number },
    ) => {
      // Scale typography slightly with output width while guaranteeing 16px+ HUD readability
      const fontScale = THREE.MathUtils.clamp(viewportRect.width / 960, 0.9, 1.35);
      drawInspectOverlay2D({
        ctx,
        rect: viewportRect,
        fontScale,
        camera: this.activeCamera,
        target: this.controls.target,
        pose,
        avatarBounds: this.avatarWorldBounds,
        heightRuler: showHeightRuler && this.currentVrm ? this.heightRuler.getState() : null,
        originTips: null,
        unit: this.inspectSettings.unit,
        showOriginLabels: false,
        showHeightRulerLabels: showHeightRuler && Boolean(this.currentVrm),
        showBoneMarkers: showMarkers && Boolean(pose),
        showMeasurements: showMeasurements && Boolean(pose),
        showHud,
        hudMeta: {
          preset: this.cameraPreset,
          projection: this.cameraProjection,
          pass,
          modelName: this.currentModelInfo?.title ?? null,
          frame: this.frameCount,
          timeSec: this.activeClipId ? this.getCurrentClipTime() : this.simTimeSec,
          clipName: activeRec?.info.name ?? null,
        },
      });
    };

    let targetW = srcW;
    let targetH = srcH;
    let dataUrl: string | null = null;

    if (refReady && refSource) {
      try {
        const el = refSource.element;
        const refW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const refH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        const {
          mode,
          opacity,
          pipCorner,
          pipScale,
          pipHeightRatio,
          pipX,
          pipY,
          pipOpacity,
          zoom,
          panX,
          panY,
          mirror,
        } = refSource.state;
        const bgColor =
          this.inspectSettings.canvasMode === 'inspect'
            ? '#2b3038'
            : this.currentTheme === 'dark'
              ? '#191919'
              : '#fcfcfc';
        const borderColor =
          this.inspectSettings.canvasMode === 'inspect'
            ? '#4a525e'
            : this.currentTheme === 'dark'
              ? '#262626'
              : '#e0e0e0';

        const drawMedia = (
          ctx: CanvasRenderingContext2D,
          dx: number,
          dy: number,
          dw: number,
          dh: number,
          alpha = 1,
          applyZoomPan = false,
        ) => {
          ctx.save();
          ctx.beginPath();
          ctx.rect(dx, dy, dw, dh);
          ctx.clip();
          ctx.globalAlpha = Math.max(0.05, Math.min(1, alpha));
          const z = applyZoomPan ? Math.max(1, Math.min(4, zoom || 1)) : 1;
          const drawW = dw * z;
          const drawH = dh * z;
          const maxShiftX = Math.max(0, (drawW - dw) * 0.5);
          const maxShiftY = Math.max(0, (drawH - dh) * 0.5);
          const shiftX = applyZoomPan ? Math.max(-1, Math.min(1, panX || 0)) * maxShiftX : 0;
          const shiftY = applyZoomPan ? Math.max(-1, Math.min(1, panY || 0)) * maxShiftY : 0;
          const cx = dx + dw * 0.5 + shiftX;
          const cy = dy + dh * 0.5 + shiftY;
          ctx.translate(cx, cy);
          if (mirror) {
            ctx.scale(-1, 1);
          }
          ctx.drawImage(el, 0, 0, refW, refH, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          ctx.restore();
        };

        const outCanvas = document.createElement('canvas');
        if (mode === 'split') {
          const splitH = Math.max(240, Math.min(srcH, Math.round((maxWidth * 0.5 * srcH) / srcW)));
          const rightW = Math.max(128, Math.round((srcW * splitH) / srcH));
          const leftW = Math.max(
            128,
            Math.min(rightW, Math.round((refW * splitH) / Math.max(1, refH))),
          );
          const totalW = leftW + rightW + 2;
          const scaleDown = totalW > maxWidth ? maxWidth / totalW : 1;
          targetW = Math.max(128, Math.round(totalW * scaleDown));
          targetH = Math.max(128, Math.round(splitH * scaleDown));
          const scaledLeftW = Math.max(64, Math.round(leftW * scaleDown));
          const scaledRightW = Math.max(64, targetW - scaledLeftW - 2);

          outCanvas.width = targetW;
          outCanvas.height = targetH;
          const ctx = outCanvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, targetW, targetH);

            const fitScale = Math.min(scaledLeftW / refW, targetH / refH);
            const dw = refW * fitScale;
            const dh = refH * fitScale;
            const dx = (scaledLeftW - dw) * 0.5;
            const dy = (targetH - dh) * 0.5;
            drawMedia(ctx, dx, dy, dw, dh, 1, true);

            ctx.fillStyle = borderColor;
            ctx.fillRect(scaledLeftW, 0, 2, targetH);

            ctx.drawImage(sourceCanvas, 0, 0, srcW, srcH, scaledLeftW + 2, 0, scaledRightW, targetH);
            paintScreenshotOverlay(ctx, {
              x: scaledLeftW + 2,
              y: 0,
              width: scaledRightW,
              height: targetH,
            });
            dataUrl = outCanvas.toDataURL(mimeType, quality);
          }
        } else {
          if (srcW > maxWidth) {
            targetW = maxWidth;
            targetH = Math.max(1, Math.round((srcH * targetW) / srcW));
          }
          outCanvas.width = targetW;
          outCanvas.height = targetH;
          const ctx = outCanvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

            if (mode === 'ghost') {
              const fitScale = Math.min((targetW * 0.92) / refW, (targetH * 0.92) / refH);
              const dw = refW * fitScale;
              const dh = refH * fitScale;
              drawMedia(ctx, (targetW - dw) * 0.5, (targetH - dh) * 0.5, dw, dh, opacity, true);
              paintScreenshotOverlay(ctx, { x: 0, y: 0, width: targetW, height: targetH });
            } else {
              paintScreenshotOverlay(ctx, { x: 0, y: 0, width: targetW, height: targetH });

              const boxW = Math.max(80, Math.round(targetW * Math.max(0.16, Math.min(0.85, pipScale))));
              let boxH: number;
              if (typeof pipHeightRatio === 'number' && Number.isFinite(pipHeightRatio)) {
                boxH = Math.max(
                  60,
                  Math.round(targetH * Math.max(0.16, Math.min(0.85, pipHeightRatio))),
                );
              } else {
                const naturalAspect = refW / Math.max(1, refH);
                boxH = Math.max(
                  60,
                  Math.min(Math.round(targetH * 0.8), Math.round(boxW / Math.max(0.25, naturalAspect))),
                );
              }
              const pad = Math.max(8, Math.round(targetW * 0.014));
              const freeX = Math.max(0, targetW - boxW - pad * 2);
              const freeY = Math.max(0, targetH - boxH - pad * 2);
              const dx =
                typeof pipX === 'number' && Number.isFinite(pipX)
                  ? pad + Math.round(Math.max(0, Math.min(1, pipX)) * freeX)
                  : pipCorner === 'top-right' || pipCorner === 'bottom-right'
                    ? targetW - boxW - pad
                    : pad;
              const dy =
                typeof pipY === 'number' && Number.isFinite(pipY)
                  ? pad + Math.round(Math.max(0, Math.min(1, pipY)) * freeY)
                  : pipCorner === 'bottom-left' || pipCorner === 'bottom-right'
                    ? targetH - boxH - pad
                    : pad;

              const fitScale = Math.min(boxW / refW, boxH / refH);
              const dw = refW * fitScale;
              const dh = refH * fitScale;
              const alpha = Math.max(0.2, Math.min(1, pipOpacity ?? 1));

              ctx.save();
              ctx.globalAlpha = alpha;
              ctx.fillStyle = bgColor;
              ctx.fillRect(dx - 1, dy - 1, boxW + 2, boxH + 2);
              ctx.restore();

              drawMedia(ctx, dx + (boxW - dw) * 0.5, dy + (boxH - dh) * 0.5, dw, dh, alpha, true);

              ctx.save();
              ctx.globalAlpha = Math.max(0.45, alpha);
              ctx.strokeStyle = borderColor;
              ctx.lineWidth = 1;
              ctx.strokeRect(dx - 0.5, dy - 0.5, boxW + 1, boxH + 1);
              ctx.restore();
            }
            dataUrl = outCanvas.toDataURL(mimeType, quality);
          }
        }
      } catch {
        dataUrl = null;
      }
    }

    if (!dataUrl) {
      targetW = srcW > maxWidth ? maxWidth : srcW;
      targetH = srcW > maxWidth ? Math.max(1, Math.round((srcH * targetW) / srcW)) : srcH;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetW;
      outCanvas.height = targetH;
      const ctx = outCanvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
        paintScreenshotOverlay(ctx, { x: 0, y: 0, width: targetW, height: targetH });
        dataUrl = outCanvas.toDataURL(mimeType, quality);
      } else {
        targetW = srcW;
        targetH = srcH;
        dataUrl = sourceCanvas.toDataURL(mimeType, quality);
      }
    }

    // Restore live ruler visibility, viewport inset, and re-render live frame (including live wireframe if enabled)
    this.heightRuler.setVisible(prevRulerVis);
    if (hadViewportInset) {
      this.viewportInset = prevViewportInset;
      this.updateCameraProjectionMatrices();
    }
    if (hadViewportInset || wasLiveWireframe || pass !== 'beauty' || prevRulerVis !== showHeightRuler) {
      this.renderLiveFrame();
    }

    const commaIndex = dataUrl.indexOf(',');
    const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
    const byteLength = Math.floor((base64.length * 3) / 4);

    return {
      mimeType,
      base64,
      width: targetW,
      height: targetH,
      byteLength,
      pass,
    };
  }

  private getEffectiveVisibleAspect(): number {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const visW = Math.max(64, width - this.viewportInset.left - this.viewportInset.right);
    const visH = Math.max(64, height - this.viewportInset.top - this.viewportInset.bottom);
    return visW / visH;
  }

  private computeFramingDistance(
    height: number,
    width: number,
    heightPadding = 1.25,
    widthPadding = 1.18,
  ): number {
    const aspect = this.getEffectiveVisibleAspect();
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const distV = (height * heightPadding) / (2 * Math.tan(vFov / 2));
    const distH = (width * widthPadding) / (2 * Math.tan(Math.max(hFov, 0.2) / 2));
    return Math.max(distV, distH, 0.65);
  }

  private computeOrthoHalfHeight(
    height: number,
    width: number,
    heightPadding = 1.25,
    widthPadding = 1.18,
  ): number {
    const aspect = this.getEffectiveVisibleAspect();
    const halfV = height * heightPadding * 0.5;
    const halfH = (width * widthPadding * 0.5) / Math.max(aspect, 0.25);
    return Math.max(halfV, halfH, 0.2);
  }

  public frameAvatar(instant = false, keepAngle = true): CameraState {
    if (!keepAngle || !this.currentVrm) {
      const preset: CameraPreset =
        this.cameraPreset === 'custom' ? 'perspective' : this.cameraPreset;
      return this.setCameraPreset(preset, instant, this.cameraProjection);
    }

    // Keep current orbit angle & projection while recentering and rezooming to ~80% height, feet near bottom
    this.avatarRoot.updateMatrixWorld(true);
    _box.setFromObject(this.avatarRoot);
    if (_box.isEmpty()) {
      _center.set(0, 0.85, 0);
      _size.set(0.6, 1.6, 0.5);
    } else {
      _box.getCenter(_center);
      _box.getSize(_size);
    }

    const hipsNode = this.currentVrm.humanoid?.getNormalizedBoneNode('hips');
    if (hipsNode) {
      hipsNode.getWorldPosition(_headPos);
      _center.x = _headPos.x;
      _center.z = _headPos.z;
    }

    const bodyHeight = Math.max(_size.y, 0.6);
    const bodyWidth = Math.min(Math.max(_size.x * 0.78, 0.55), bodyHeight * 0.95);
    const bodyDepth = Math.min(Math.max(_size.z * 0.85, 0.5), bodyHeight * 0.85);

    // Target slightly above geometric midpoint so feet sit cleanly near the bottom of the viewport
    const targetY = _box.min.y + bodyHeight * 0.55;
    _goalTarget.set(_center.x, targetY, _center.z);

    _offset.copy(this.activeCamera.position).sub(this.controls.target);
    if (_offset.lengthSq() < 1e-6) {
      const azim = THREE.MathUtils.degToRad(16);
      _offset.set(Math.sin(azim), 0.1, Math.cos(azim));
    }
    _offset.normalize();

    const horizSpan = Math.abs(_offset.z) * bodyWidth + Math.abs(_offset.x) * bodyDepth;
    const dist = this.computeFramingDistance(bodyHeight, Math.max(horizSpan, 0.55), 1.25, 1.18);
    _goalPos.copy(_goalTarget).addScaledVector(_offset, dist);
    this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(
      bodyHeight,
      Math.max(horizSpan, 0.55),
      1.25,
      1.18,
    );

    this.orthoCamera.zoom = 1;
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.startCameraTransition(instant);
    return this.getCameraState();
  }

  public setCameraPreset(
    preset: CameraPreset,
    instant = false,
    projectionOverride?: CameraProjection,
  ): CameraState {
    // True orthographic by default for front/side/top; perspective for perspective/face
    const targetProjection: CameraProjection =
      projectionOverride ??
      (preset === 'front' || preset === 'side' || preset === 'top'
        ? 'orthographic'
        : 'perspective');

    if (this.cameraProjection !== targetProjection) {
      this.setCameraProjection(targetProjection, false);
    }
    this.cameraPreset = preset;

    if (!this.currentVrm) {
      if (preset === 'front') {
        _goalTarget.set(0, 0.88, 0);
        _goalPos.set(0, 0.88, 3.1);
        this.goalOrthoHalfHeight = 1.02;
      } else if (preset === 'side') {
        _goalTarget.set(0, 0.88, 0);
        _goalPos.set(3.1, 0.88, 0);
        this.goalOrthoHalfHeight = 1.02;
      } else if (preset === 'top') {
        _goalTarget.set(0, 0.88, 0);
        _goalPos.set(0, 4.1, 0.01);
        this.goalOrthoHalfHeight = 1.05;
      } else if (preset === 'face') {
        _goalTarget.set(0, 1.45, 0);
        _goalPos.set(0, 1.5, 1.15);
        this.goalOrthoHalfHeight = 0.35;
      } else {
        _goalTarget.set(0, 0.88, 0);
        _goalPos.set(0.75, 1.35, 2.85);
        this.goalOrthoHalfHeight = 1.02;
      }
      this.orthoCamera.zoom = 1;
      this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
      this.startCameraTransition(instant);
      return this.getCameraState();
    }

    this.avatarRoot.updateMatrixWorld(true);
    _box.setFromObject(this.avatarRoot);
    if (_box.isEmpty()) {
      _center.set(0, 0.85, 0);
      _size.set(0.6, 1.6, 0.5);
    } else {
      _box.getCenter(_center);
      _box.getSize(_size);
    }

    // Center horizontally on the humanoid hips/root so asymmetric accessories never push avatar off-center
    const hipsNode = this.currentVrm.humanoid?.getNormalizedBoneNode('hips');
    if (hipsNode) {
      hipsNode.getWorldPosition(_headPos);
      _center.x = _headPos.x;
      _center.z = _headPos.z;
    }

    const bodyHeight = Math.max(_size.y, 0.6);
    const bodyWidth = Math.min(Math.max(_size.x * 0.78, 0.55), bodyHeight * 0.95);
    const bodyDepth = Math.min(Math.max(_size.z * 0.85, 0.5), bodyHeight * 0.85);
    // ~80% vertical viewport fill (heightPadding = 1.25) with feet anchored near the bottom
    const framedTargetY = _box.min.y + bodyHeight * 0.55;

    if (preset === 'face') {
      const headNode = this.currentVrm.humanoid?.getNormalizedBoneNode('head');
      if (headNode) {
        headNode.getWorldPosition(_headPos);
        _headPos.y += 0.06 * this.avatarRoot.scale.y;
      } else {
        _headPos.set(_center.x, _box.max.y - bodyHeight * 0.14, _center.z);
      }
      const faceSpan = Math.max(bodyHeight * 0.24, 0.34);
      const dist = this.computeFramingDistance(faceSpan, faceSpan * 0.9, 1.3, 1.25);
      _goalTarget.copy(_headPos);
      _goalPos.set(_headPos.x, _headPos.y + 0.02, _headPos.z + dist);
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(faceSpan, faceSpan * 0.9, 1.3, 1.25);
    } else if (preset === 'side') {
      const dist = this.computeFramingDistance(bodyHeight, bodyDepth, 1.25, 1.18);
      _goalTarget.set(_center.x, framedTargetY, _center.z);
      _goalPos.set(
        _center.x + dist,
        targetProjection === 'orthographic' ? framedTargetY : framedTargetY + bodyHeight * 0.06,
        _center.z,
      );
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(bodyHeight, bodyDepth, 1.25, 1.18);
    } else if (preset === 'top') {
      const topSpan = Math.max(bodyWidth, bodyDepth, 0.85);
      const dist = Math.max(this.computeFramingDistance(topSpan, topSpan, 1.32, 1.32), bodyHeight + 1.8);
      _goalTarget.set(_center.x, _box.min.y + bodyHeight * 0.5, _center.z);
      _goalPos.set(_center.x, _box.max.y + dist, _center.z + 0.015);
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(topSpan, topSpan, 1.32, 1.32);
    } else if (preset === 'front') {
      const dist = this.computeFramingDistance(bodyHeight, bodyWidth, 1.25, 1.18);
      _goalTarget.set(_center.x, framedTargetY, _center.z);
      _goalPos.set(
        _center.x,
        targetProjection === 'orthographic' ? framedTargetY : framedTargetY + bodyHeight * 0.06,
        _center.z + dist,
      );
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(bodyHeight, bodyWidth + 0.32, 1.25, 1.15);
    } else {
      // 'perspective' — zoomed in to fill ~80% of screen height with feet near the bottom
      const dist = this.computeFramingDistance(bodyHeight, bodyWidth, 1.25, 1.18);
      _goalTarget.set(_center.x, framedTargetY, _center.z);
      const azim = THREE.MathUtils.degToRad(16);
      _goalPos.set(
        _center.x + Math.sin(azim) * dist,
        framedTargetY + bodyHeight * 0.09,
        _center.z + Math.cos(azim) * dist,
      );
      this.goalOrthoHalfHeight = this.computeOrthoHalfHeight(bodyHeight, bodyWidth + 0.25, 1.25, 1.15);
    }

    this.orthoCamera.zoom = 1;
    this.callbacks.onCameraMetaChange?.(this.cameraPreset, this.cameraProjection);
    this.startCameraTransition(instant);
    return this.getCameraState();
  }

  private startCameraTransition(instant = false): void {
    if (instant || this.isSoftwareGl) {
      this.activeCamera.position.copy(_goalPos);
      this.controls.target.copy(_goalTarget);
      this.orthoHalfHeight = this.goalOrthoHalfHeight;
      this.updateCameraProjectionMatrices();
      this.syncInactiveCamera();
      this.controls.update();
      this.transitionActive = false;
      this.renderLiveFrame();
      return;
    }
    this.transitionActive = true;
  }

  private startLoop(): void {
    this.stopLoop();
    this.lastTickMs = performance.now();
    this.fpsWindowStart = this.lastTickMs;
    this.fpsFrames = 0;

    const tick = () => {
      if (this.disposed) return;

      const now = performance.now();
      const rawDtMs = Math.max(now - this.lastTickMs, 0.1);
      this.lastTickMs = now;
      const dt = Math.min(rawDtMs / 1000, 0.05);

      if (this.transitionActive) {
        const lambda = 11;
        this.activeCamera.position.x = THREE.MathUtils.damp(
          this.activeCamera.position.x,
          _goalPos.x,
          lambda,
          dt,
        );
        this.activeCamera.position.y = THREE.MathUtils.damp(
          this.activeCamera.position.y,
          _goalPos.y,
          lambda,
          dt,
        );
        this.activeCamera.position.z = THREE.MathUtils.damp(
          this.activeCamera.position.z,
          _goalPos.z,
          lambda,
          dt,
        );

        this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, _goalTarget.x, lambda, dt);
        this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, _goalTarget.y, lambda, dt);
        this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, _goalTarget.z, lambda, dt);

        if (this.cameraProjection === 'orthographic') {
          this.orthoHalfHeight = THREE.MathUtils.damp(
            this.orthoHalfHeight,
            this.goalOrthoHalfHeight,
            lambda,
            dt,
          );
          this.updateCameraProjectionMatrices();
        }

        if (
          this.activeCamera.position.distanceToSquared(_goalPos) < 0.0001 &&
          this.controls.target.distanceToSquared(_goalTarget) < 0.0001 &&
          Math.abs(this.orthoHalfHeight - this.goalOrthoHalfHeight) < 0.0005
        ) {
          this.activeCamera.position.copy(_goalPos);
          this.controls.target.copy(_goalTarget);
          this.orthoHalfHeight = this.goalOrthoHalfHeight;
          this.updateCameraProjectionMatrices();
          this.syncInactiveCamera();
          this.transitionActive = false;
        }
      }

      this.controls.update();

      if (!this.simPaused) {
        if (this.mixer && this.animPlaying) {
          this.mixer.update(dt * this.animSpeed);
          if (!this.animLoop && this.activeAction && this.activeClipId) {
            const rec = this.clips.get(this.activeClipId);
            if (rec && this.activeAction.time >= rec.info.duration - 1e-4) {
              this.animPlaying = false;
              this.emitAnimationState();
            }
          }
          if (now - this.lastAnimEmitMs >= 80) {
            this.emitAnimationState();
          }
        } else {
          this.lookController.applyManualExpressionsToVrm();
        }
        if (this.currentVrm) {
          this.lookController.syncLookAtTargetPosition();
          this.currentVrm.update(dt);
        }
        this.evaluateSceneObjectsAtTime(this.getCurrentClipTime());
        this.frameCount += 1;
        this.simTimeSec += dt;
      }

      this.renderLiveFrame();
      this.sampleBackdropBehindSheet(now);

      // Update FPS telemetry roughly 4 times per second without causing GC
      this.emaFrameMs = this.emaFrameMs * 0.9 + rawDtMs * 0.1;
      this.fpsFrames += 1;
      const elapsedWindow = now - this.fpsWindowStart;
      if (elapsedWindow >= 350) {
        const fps = Math.round((this.fpsFrames * 1000) / elapsedWindow);
        this.fpsFrames = 0;
        this.fpsWindowStart = now;
        this.callbacks.onPerfUpdate?.({
          fps,
          frameMs: Number(this.emaFrameMs.toFixed(1)),
          dpr: this.currentDpr,
          isSoftwareGl: this.isSoftwareGl,
        });
      }

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    this.frameId = requestAnimationFrame(tick);
  }

  private afterDraw(cb: () => void): void {
    const scheduleNext = () => {
      if (this.disposed) return;
      this.frameId = requestAnimationFrame(cb);
    };
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(scheduleNext, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(scheduleNext, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.frameId = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();

    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('orientationchange', this.boundResize);
    window.visualViewport?.removeEventListener('resize', this.boundResize);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.boundContextLost);
    canvas.removeEventListener('webglcontextrestored', this.boundContextRestored);
    canvas.removeEventListener('pointerdown', this.boundPointerDown);
    canvas.removeEventListener('pointermove', this.boundPointerMove);
    canvas.removeEventListener('pointerleave', this.boundPointerLeave);
    canvas.removeEventListener('pointerup', this.boundPointerUp);
    canvas.removeEventListener('pointercancel', this.boundPointerCancel);

    this.backdropProbe = null;
    this.backdropCanvas = null;
    this.backdropCtx = null;

    this.clearWardrobeFlashTimer();
    this.liveWireframe.detach(this.scene);
    this.clearAllAnimations(false);
    this.unloadModel(false);
    this.sceneObjects.dispose();
    this.wardrobeController.dispose();
    this.sculptOverlay.dispose();
    this.transformControls.dispose();
    this.controls.dispose();
    this.grid.dispose();
    this.originGizmo.dispose();
    this.heightRuler.dispose();
    this.shadowPlane.geometry.dispose();
    this.shadowMat.dispose();
    this.studioRoom.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();

    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
    if (this.overlayCanvas.parentElement === this.container) {
      this.container.removeChild(this.overlayCanvas);
    }
  }

  // ---------------------------------------------------------------------------
  // Phase 8: Scene Objects & Interactive Props
  // ---------------------------------------------------------------------------

  private getSceneObjectAvatarBridge(): SceneObjectAvatarBridge {
    return {
      getBoneWorldMatrix: (bone: VrmHumanBoneName) => {
        if (!this.currentVrm) return null;
        this.avatarRoot.updateMatrixWorld(true);
        const node = this.currentVrm.humanoid.getNormalizedBoneNode(bone);
        if (!node) return null;
        node.updateMatrixWorld(true);
        return node.matrixWorld;
      },
      getAvatarWorldPosition: () => {
        if (!this.currentVrm) return null;
        return this.avatarRoot.getWorldPosition(new THREE.Vector3());
      },
    };
  }

  private emitSceneObjectsState(): void {
    this.callbacks.onSceneObjectsChange?.(this.sceneObjects.getStateSnapshot());
  }

  /**
   * 3-Layer Deterministic Evaluation per frame / scrub:
   * 1. World & object-parented props + embedded animations + video frame sync
   * 2. Layer 2 Reverse-IK: if active Reverse-IK bindings pin avatar hands/feet/hips to animated props,
   *    run PBIK directly onto those anchors before finalizing avatar skeleton
   * 3. Layer 1 Bone-attached props updated from finalized avatar bone world matrices (+ follow-through lag)
   */
  public evaluateSceneObjectsAtTime(timeSec: number): void {
    if (this.sceneObjects.getObjectIds().length === 0) return;
    this.sceneObjects.evaluateIndependent(timeSec);

    // Layer 2: Reverse-IK bindings (object drives avatar) when not interactively sculpting
    if (this.currentVrm && !this.sculptActive) {
      const reverseTargets = this.sceneObjects.getActiveReverseIkTargets(timeSec);
      if (reverseTargets.length > 0 && this.sculptSkeletonSpec) {
        const effMap: Partial<Record<PbikEffectorId, PbikEffectorTarget>> = {};
        for (const rt of reverseTargets) {
          const cPos = this.worldToCanonicalPoint(rt.worldPosition);
          let cRot: [number, number, number, number] | undefined;
          if (rt.evaluated.binding.matchRotation) {
            const q = eulerDegToQuaternion(rt.worldRotationDeg);
            cRot = this.worldToCanonicalQuat([q.x, q.y, q.z, q.w]);
          }
          effMap[rt.evaluated.binding.effector] = {
            position: cPos,
            ...(cRot ? { rotation: cRot } : {}),
            weight: rt.evaluated.effectiveWeight,
          };
        }
        const localQuats = this.captureLiveVrmCanonicalQuats();
        const hipsPos = this.captureLiveVrmCanonicalHipsPos();
        const worldSurfaces = this.sceneObjects.getWorldContactSurfaces();
        const res = solvePbikFullBody(
          this.sculptSkeletonSpec,
          { hipsPos, localQuats },
          effMap,
          { hips: false, chest: false, head: false, leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
          {
            floorLock: true,
            surfaceHeightAt:
              worldSurfaces.length > 0
                ? (cx, cz, refY) => {
                    const wp = this.canonicalToWorldPoint([cx, refY, cz]);
                    const r = resolveSupportingSurfaceY(wp[0], wp[2], wp[1], worldSurfaces, {
                      includeStudioFloor: !this.sceneObjects.isStudioFloorHiddenByEnvironment(),
                    });
                    return this.worldToCanonicalPoint([wp[0], r.surfaceY, wp[2]])[1];
                  }
                : undefined,
            iterations: 8,
          },
        );
        this.writeCanonicalHipsPos(res.hipsPos);
        const euler = new THREE.Euler(0, 0, 0, 'XYZ');
        for (const [bone, q] of Object.entries(res.localQuats) as Array<[VrmHumanBoneName, THREE.Quaternion | undefined]>) {
          if (!q) continue;
          euler.setFromQuaternion(q, 'XYZ');
          this.writeCanonicalBoneEulerDeg(bone, [
            THREE.MathUtils.radToDeg(euler.x),
            THREE.MathUtils.radToDeg(euler.y),
            THREE.MathUtils.radToDeg(euler.z),
          ]);
        }
        this.currentVrm.update(0);
      }
    }

    this.sceneObjects.evaluateBoneAttached(timeSec, this.getSceneObjectAvatarBridge());
  }

  private captureLiveVrmCanonicalQuats(): Partial<Record<VrmHumanBoneName, THREE.Quaternion>> {
    const out: Partial<Record<VrmHumanBoneName, THREE.Quaternion>> = {};
    if (!this.currentVrm) return out;
    const isV0 = this.currentModelInfo?.vrmVersion === '0.x';
    for (const bone of VRM_HUMAN_BONE_NAMES) {
      const node = this.currentVrm.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const q = node.quaternion.clone();
      if (isV0) {
        q.set(-q.x, q.y, -q.z, q.w);
      }
      out[bone] = q.normalize();
    }
    return out;
  }

  private captureLiveVrmCanonicalHipsPos(): [number, number, number] {
    if (!this.currentVrm) return [0, 0.9, 0];
    const hips = this.currentVrm.humanoid.getNormalizedBoneNode('hips');
    if (!hips) return [0, 0.9, 0];
    const isV0 = this.currentModelInfo?.vrmVersion === '0.x';
    return isV0
      ? [-hips.position.x, hips.position.y, -hips.position.z]
      : [hips.position.x, hips.position.y, hips.position.z];
  }

  public getSceneObjectsState(): SceneObjectsState {
    return this.sceneObjects.getStateSnapshot();
  }

  public getSceneObject(id: string): SceneObjectSummary | null {
    return this.sceneObjects.getSummary(id);
  }

  public async addSceneObjectFromBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    options?: AddSceneObjectOptions & { mtlText?: string; mimeType?: string },
  ): Promise<SceneObjectSummary> {
    const summary = await this.sceneObjects.addFromBuffer(
      buffer,
      fileName,
      options,
      this.getSceneObjectAvatarBridge(),
    );
    this.applyCanvasAppearance();
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public async addSceneMediaFromUrl(
    url: string,
    format: 'image' | 'video',
    name: string,
    options?: AddSceneObjectOptions,
  ): Promise<SceneObjectSummary> {
    const summary = await this.sceneObjects.addMediaFromUrl(
      url,
      format,
      name,
      options,
      this.getSceneObjectAvatarBridge(),
    );
    this.applyCanvasAppearance();
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public async replaceSceneObjectMesh(
    objectId: string,
    buffer: ArrayBuffer,
    fileName: string,
    options?: { mtlText?: string; mimeType?: string; assetHash?: string },
  ): Promise<SceneObjectSummary> {
    const summary = await this.sceneObjects.replaceMeshFromBuffer(objectId, buffer, fileName, options);
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public selectSceneObject(
    objectId: string | null,
    transformMode?: 'translate' | 'rotate' | 'scale',
  ): SceneObjectsState {
    if (transformMode) {
      this.sceneObjects.setTransformMode(transformMode);
    }
    this.sceneObjects.selectObject(objectId);
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return this.sceneObjects.getStateSnapshot();
  }

  public updateSceneObject(
    objectId: string,
    patch: Parameters<SceneObjectManager['updateObject']>[1],
  ): SceneObjectSummary {
    const summary = this.sceneObjects.updateObject(objectId, patch, this.getSceneObjectAvatarBridge());
    this.applyCanvasAppearance();
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public groundSceneObject(objectId: string, targetY = 0): SceneObjectSummary {
    const summary = this.sceneObjects.groundObject(objectId, targetY, this.getSceneObjectAvatarBridge());
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public placeSceneObjectOn(
    objectId: string,
    targetObjectId: string,
    options?: { surfaceId?: string; offset?: Vec3Tuple; parentToTarget?: boolean },
  ): SceneObjectSummary {
    const summary = this.sceneObjects.placeOnSurface(
      objectId,
      targetObjectId,
      options,
      this.getSceneObjectAvatarBridge(),
    );
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public attachSceneObject(
    objectId: string,
    parent: SceneObjectParentBinding,
    options: Parameters<SceneObjectManager['setParentBinding']>[2],
  ): SceneObjectSummary {
    const summary = this.sceneObjects.setParentBinding(
      objectId,
      parent,
      options,
      this.getSceneObjectAvatarBridge(),
    );
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public setSceneObjectAnchor(objectId: string, anchor: SceneObjectAnchor): SceneObjectSummary {
    const summary = this.sceneObjects.setAnchor(objectId, anchor);
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public animateSceneObject(
    objectId: string,
    patch: Parameters<SceneObjectManager['setAnimationTrack']>[1],
  ): SceneObjectSummary {
    const summary = this.sceneObjects.setAnimationTrack(
      objectId,
      patch,
      this.getSceneObjectAvatarBridge(),
    );
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return summary;
  }

  public removeSceneObject(objectId?: string, all = false): SceneObjectsState {
    if (all) {
      this.sceneObjects.clearAll();
    } else if (objectId) {
      this.sceneObjects.removeObject(objectId);
    }
    this.applyCanvasAppearance();
    this.syncGizmoAttachment();
    this.renderLiveFrame();
    this.emitSceneObjectsState();
    return this.sceneObjects.getStateSnapshot();
  }

  public focusSceneObject(objectId: string, instant = false): void {
    const container = this.sceneObjects.getObjectContainer(objectId);
    if (!container) return;
    container.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(container);
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const radius = Math.max(0.25, size.length() * 0.55);
    const dir = new THREE.Vector3()
      .subVectors(this.activeCamera.position, this.controls.target)
      .normalize();
    if (dir.lengthSq() < 1e-4) dir.set(0.4, 0.35, 0.85).normalize();
    const dist = Math.max(0.8, radius * 2.4);
    _goalTarget.copy(center);
    _goalPos.copy(center).addScaledVector(dir, dist);
    this.goalOrthoHalfHeight = Math.max(0.3, radius * 1.35);
    this.startCameraTransition(instant);
  }

  public raycastSceneDropPoint(clientX: number, clientY: number): {
    point: Vec3Tuple;
    hitObjectId: string | null;
    hitSurfaceId: string | null;
    nearAvatarHand: boolean;
  } {
    const canvas = this.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      rect.width > 0 ? ((clientX - rect.left) / rect.width) * 2 - 1 : 0,
      rect.height > 0 ? -((clientY - rect.top) / rect.height) * 2 + 1 : 0,
    );
    const res = this.sceneObjects.raycastPlacementPoint(ndc, this.activeCamera);
    let nearAvatarHand = false;
    if (this.currentVrm) {
      const rHand = this.currentVrm.humanoid.getNormalizedBoneNode('rightHand');
      if (rHand) {
        const hp = rHand.getWorldPosition(new THREE.Vector3());
        hp.project(this.activeCamera);
        const screenDist = Math.hypot(hp.x - ndc.x, hp.y - ndc.y);
        nearAvatarHand = screenDist < 0.28;
      }
    }
    return { ...res, nearAvatarHand };
  }

  public findNearestSceneSnapAnchor(worldPoint: Vec3Tuple, maxDistM = 0.18) {
    return this.sceneObjects.findNearestSnapAnchor(worldPoint, maxDistM);
  }

  public exportSceneProject(name?: string): SceneProjectDocument {
    return this.sceneObjects.exportSceneProject(name);
  }
}
