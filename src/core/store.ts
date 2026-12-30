import { createStore } from 'zustand/vanilla';
import { DEFAULT_INSPECT_SETTINGS } from './inspectUtils';
import { computeLibraryStats } from './libraryStorage';
import { getStoredSampleUrl, setStoredSampleUrl } from './sampleCache';
import {
  DEFAULT_AVATAR_TRANSFORM,
  EMPTY_ANIMATION_STATE,
  EMPTY_LIBRARY_STATS,
  EMPTY_LOOK_STATE,
  EMPTY_POSE_SCULPT_STATE,
  EMPTY_WARDROBE_STATE,
  type AnimationState,
  type AvatarTransform,
  type BridgeConnectionStatus,
  type CameraPreset,
  type CameraProjection,
  type DprPreset,
  type InspectSettings,
  type LibraryStats,
  type LoadedModelInfo,
  type LoadStatus,
  type LookState,
  type ModelHealthReport,
  type ModelLibraryItem,
  type ParameterPresetRecord,
  type PerformanceStats,
  type PoseSculptState,
  type ReferenceMediaPatch,
  type ReferenceMediaState,
  type SheetTab,
  type ThemeMode,
  type TransformMode,
  type WardrobePickedTarget,
  type WardrobePickLevel,
  type WardrobeState,
} from './types';
import {
  EMPTY_SCENE_OBJECTS_STATE,
  type SceneObjectsState,
} from './sceneObjects/types';

const THEME_STORAGE_KEY = 'vrm-playground.theme';
const SIDEBAR_WIDTH_STORAGE_KEY = 'vrm-playground.sidebarWidth';
const INSPECT_STORAGE_KEY = 'vrm-playground.inspect.v2';

export const DESKTOP_SIDEBAR_MIN_WIDTH = 240;
export const DESKTOP_SIDEBAR_MAX_WIDTH = 480;
export const DESKTOP_SIDEBAR_DEFAULT_WIDTH = 300;

export function clampSidebarWidth(width: number): number {
  return Math.round(
    Math.min(DESKTOP_SIDEBAR_MAX_WIDTH, Math.max(DESKTOP_SIDEBAR_MIN_WIDTH, width)),
  );
}

function getInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Default to dark mode (Google AI Studio signature look)
  }
  return 'dark';
}

function getInitialSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return clampSidebarWidth(parsed);
    }
  } catch {
    // Default width
  }
  return DESKTOP_SIDEBAR_DEFAULT_WIDTH;
}

function getInitialInspectSettings(): InspectSettings {
  try {
    const raw = window.localStorage.getItem(INSPECT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<InspectSettings>;
      return {
        canvasMode: parsed.canvasMode === 'inspect' ? 'inspect' : 'studio',
        studioColor:
          typeof parsed.studioColor === 'string' && /^#?[0-9a-fA-F]{6}$/.test(parsed.studioColor.trim())
            ? `#${parsed.studioColor.trim().replace(/^#/, '').toLowerCase()}`
            : DEFAULT_INSPECT_SETTINGS.studioColor,
        studioGloss:
          typeof parsed.studioGloss === 'number' && Number.isFinite(parsed.studioGloss)
            ? Math.max(0, Math.min(1, Math.round(parsed.studioGloss * 100) / 100))
            : DEFAULT_INSPECT_SETTINGS.studioGloss,
        showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : DEFAULT_INSPECT_SETTINGS.showGrid,
        gridSizeM:
          typeof parsed.gridSizeM === 'number' && Number.isFinite(parsed.gridSizeM)
            ? Math.max(2, Math.min(24, Math.round(parsed.gridSizeM)))
            : DEFAULT_INSPECT_SETTINGS.gridSizeM,
        unit: parsed.unit === 'cm' || parsed.unit === 'mm' ? parsed.unit : 'm',
        showBoneMarkers:
          typeof parsed.showBoneMarkers === 'boolean'
            ? parsed.showBoneMarkers
            : DEFAULT_INSPECT_SETTINGS.showBoneMarkers,
        showHeightRuler:
          typeof parsed.showHeightRuler === 'boolean'
            ? parsed.showHeightRuler
            : DEFAULT_INSPECT_SETTINGS.showHeightRuler,
        showMeasurements:
          typeof parsed.showMeasurements === 'boolean'
            ? parsed.showMeasurements
            : DEFAULT_INSPECT_SETTINGS.showMeasurements,
        showHud:
          typeof parsed.showHud === 'boolean' ? parsed.showHud : DEFAULT_INSPECT_SETTINGS.showHud,
        wireframe:
          typeof parsed.wireframe === 'boolean'
            ? parsed.wireframe
            : DEFAULT_INSPECT_SETTINGS.wireframe,
      };
    }
  } catch {
    // Use default Inspect settings
  }
  return { ...DEFAULT_INSPECT_SETTINGS };
}

function saveInspectSettings(settings: InspectSettings): void {
  try {
    window.localStorage.setItem(INSPECT_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export interface BenchState {
  theme: ThemeMode;
  inspect: InspectSettings;
  cameraPreset: CameraPreset | 'custom';
  cameraProjection: CameraProjection;
  poseCardOpen: boolean;
  activeModelId: string | null;
  model: LoadedModelInfo | null;
  models: ModelLibraryItem[];
  libraryStats: LibraryStats;
  libraryNotice: string | null;
  loadStatus: LoadStatus;
  animation: AnimationState;
  animationError: string | null;
  look: LookState;
  wardrobe: WardrobeState;
  wardrobePickMode: boolean;
  wardrobePickLevel: WardrobePickLevel;
  wardrobeMultiSelect: boolean;
  wardrobeSelectedIds: string[];
  wardrobeHoveredTarget: WardrobePickedTarget | null;
  presets: ParameterPresetRecord[];
  lookNotice: string | null;
  infoModelId: string | null;
  modelHealth: ModelHealthReport | null;
  importCheckDismissedId: string | null;
  repairPanelOpen: boolean;
  repairPreviewActive: boolean;
  retargetClipId: string | null;
  poseModalOpen: boolean;
  sculptModalOpen: boolean;
  poseSculpt: PoseSculptState;
  sceneObjects: SceneObjectsState;
  activeTab: SheetTab;
  transformMode: TransformMode;
  avatarTransform: AvatarTransform;
  showFps: boolean;
  dprPreset: DprPreset;
  perf: PerformanceStats;
  sampleUrl: string;
  sampleCached: boolean;
  sheetOpen: boolean;
  desktopPanelOpen: boolean;
  desktopPanelWidth: number;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  webglUnavailable: boolean;
  bridgeStatus: BridgeConnectionStatus;
  bridgeError: string | null;
  bridgeMcpUrl: string | null;
  bridgeMode: 'local' | 'cloud' | null;
  localBridgeAvailable: boolean;
  referenceMedia: ReferenceMediaState | null;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setInspectSettings: (patch: Partial<InspectSettings>) => void;
  resetInspectSettings: () => void;
  setCameraMeta: (preset: CameraPreset | 'custom', projection: CameraProjection) => void;
  setPoseCardOpen: (open: boolean) => void;
  setModel: (model: LoadedModelInfo | null) => void;
  setModelLibrary: (models: ModelLibraryItem[], activeModelId: string | null) => void;
  setLibraryNotice: (notice: string | null) => void;
  setLoadStatus: (status: LoadStatus) => void;
  setAnimation: (animation: AnimationState) => void;
  setAnimationError: (error: string | null) => void;
  setLook: (look: LookState) => void;
  setWardrobe: (wardrobe: WardrobeState) => void;
  setWardrobePickMode: (active: boolean) => void;
  setWardrobePickLevel: (level: WardrobePickLevel) => void;
  setWardrobeMultiSelect: (multi: boolean) => void;
  setWardrobeSelectedIds: (ids: string[]) => void;
  toggleWardrobeSelectedId: (id: string, additive: boolean) => void;
  setWardrobeHoveredTarget: (target: WardrobePickedTarget | null) => void;
  setPresets: (presets: ParameterPresetRecord[]) => void;
  setLookNotice: (notice: string | null) => void;
  setInfoModelId: (modelId: string | null) => void;
  setModelHealth: (health: ModelHealthReport | null) => void;
  setImportCheckDismissedId: (modelId: string | null) => void;
  setRepairPanelOpen: (open: boolean) => void;
  setRepairPreviewActive: (active: boolean) => void;
  setRetargetClipId: (clipId: string | null) => void;
  setPoseModalOpen: (open: boolean) => void;
  setSculptModalOpen: (open: boolean) => void;
  setPoseSculpt: (poseSculpt: PoseSculptState) => void;
  setSceneObjects: (sceneObjects: SceneObjectsState) => void;
  setActiveTab: (tab: SheetTab) => void;
  setTransformMode: (mode: TransformMode) => void;
  setAvatarTransform: (transform: AvatarTransform) => void;
  setShowFps: (show: boolean) => void;
  toggleFps: () => void;
  setDprPreset: (preset: DprPreset) => void;
  setPerf: (perf: PerformanceStats) => void;
  setSampleUrl: (url: string) => void;
  setSampleCached: (cached: boolean) => void;
  setSheetOpen: (open: boolean) => void;
  setDesktopPanelOpen: (open: boolean) => void;
  setDesktopPanelWidth: (width: number) => void;
  setPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setWebglUnavailable: (unavailable: boolean) => void;
  setBridgeStatus: (status: BridgeConnectionStatus, error?: string | null) => void;
  setBridgeMcpUrl: (url: string | null) => void;
  setBridgeMode: (mode: 'local' | 'cloud' | null) => void;
  setLocalBridgeAvailable: (available: boolean) => void;
  setReferenceMedia: (media: ReferenceMediaState | null) => void;
  patchReferenceMedia: (patch: ReferenceMediaPatch) => void;
  clearReferenceMedia: () => void;
}

export const useBenchStore = createStore<BenchState>((set) => ({
  theme: getInitialTheme(),
  inspect: getInitialInspectSettings(),
  cameraPreset: 'perspective',
  cameraProjection: 'perspective',
  poseCardOpen: false,
  activeModelId: null,
  model: null,
  models: [],
  libraryStats: { ...EMPTY_LIBRARY_STATS },
  libraryNotice: null,
  loadStatus: { phase: 'idle' },
  animation: { ...EMPTY_ANIMATION_STATE, clips: [], layers: [] },
  animationError: null,
  look: { ...EMPTY_LOOK_STATE, sections: [], parameters: [], changedIds: [] },
  wardrobe: {
    ...EMPTY_WARDROBE_STATE,
    groups: [],
    items: [],
    hiddenPieces: [],
    splitPrimitiveIds: [],
  },
  wardrobePickMode: false,
  wardrobePickLevel: 'mesh',
  wardrobeMultiSelect: false,
  wardrobeSelectedIds: [],
  wardrobeHoveredTarget: null,
  presets: [],
  lookNotice: null,
  infoModelId: null,
  modelHealth: null,
  importCheckDismissedId: null,
  repairPanelOpen: false,
  repairPreviewActive: false,
  retargetClipId: null,
  poseModalOpen: false,
  sculptModalOpen: false,
  poseSculpt: {
    ...EMPTY_POSE_SCULPT_STATE,
    pins: { ...EMPTY_POSE_SCULPT_STATE.pins },
    aids: { ...EMPTY_POSE_SCULPT_STATE.aids },
    hipsPos: [...EMPTY_POSE_SCULPT_STATE.hipsPos],
    hipsRestPos: [...EMPTY_POSE_SCULPT_STATE.hipsRestPos],
    hipsDelta: [...EMPTY_POSE_SCULPT_STATE.hipsDelta],
    keyframes: [],
    bones: {},
    modifiedBones: [],
    presentBones: [],
  },
  sceneObjects: { ...EMPTY_SCENE_OBJECTS_STATE, objects: [] },
  activeTab: 'model',
  transformMode: 'view',
  avatarTransform: {
    position: { ...DEFAULT_AVATAR_TRANSFORM.position },
    rotationDeg: { ...DEFAULT_AVATAR_TRANSFORM.rotationDeg },
    scale: DEFAULT_AVATAR_TRANSFORM.scale,
  },
  showFps: false,
  dprPreset: 'auto',
  perf: {
    fps: 0,
    frameMs: 0,
    dpr: 1,
    isSoftwareGl: false,
  },
  sampleUrl: getStoredSampleUrl(),
  sampleCached: false,
  sheetOpen: false,
  desktopPanelOpen: true,
  desktopPanelWidth: getInitialSidebarWidth(),
  paletteOpen: false,
  shortcutsOpen: false,
  webglUnavailable: false,
  bridgeStatus: 'unavailable',
  bridgeError: null,
  bridgeMcpUrl: null,
  bridgeMode: null,
  localBridgeAvailable: false,
  referenceMedia: null,

  setTheme: (theme) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
    set({ theme });
  },
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'light' ? 'dark' : 'light';
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return { theme: next };
    }),
  setInspectSettings: (patch) =>
    set((state) => {
      const next: InspectSettings = {
        ...state.inspect,
        ...patch,
        gridSizeM:
          patch.gridSizeM !== undefined
            ? Math.max(2, Math.min(24, Math.round(patch.gridSizeM)))
            : state.inspect.gridSizeM,
      };
      saveInspectSettings(next);
      return { inspect: next };
    }),
  resetInspectSettings: () => {
    const next = { ...DEFAULT_INSPECT_SETTINGS };
    saveInspectSettings(next);
    set({ inspect: next });
  },
  setCameraMeta: (cameraPreset, cameraProjection) => set({ cameraPreset, cameraProjection }),
  setPoseCardOpen: (poseCardOpen) => set({ poseCardOpen }),
  setModel: (model) =>
    set((state) => {
      const activeModelId = model?.id ?? null;
      const models = state.models.map((item) => ({
        ...item,
        active: item.id === activeModelId,
      }));
      return {
        model,
        activeModelId,
        models,
        modelHealth: model?.health ?? null,
        ...(model
          ? {
              wardrobePickMode: false,
              wardrobeMultiSelect: false,
              wardrobeSelectedIds: [],
              wardrobeHoveredTarget: null,
            }
          : {
              repairPanelOpen: false,
              repairPreviewActive: false,
              wardrobePickMode: false,
              wardrobeMultiSelect: false,
              wardrobeSelectedIds: [],
              wardrobeHoveredTarget: null,
              wardrobe: {
                ...EMPTY_WARDROBE_STATE,
                groups: [],
                items: [],
                hiddenPieces: [],
                splitPrimitiveIds: [],
              },
            }),
      };
    }),
  setModelLibrary: (models, activeModelId) =>
    set((state) => {
      const normalized = models.map((item) => ({
        ...item,
        active: item.id === activeModelId,
      }));
      return {
        models: normalized,
        activeModelId,
        libraryStats: computeLibraryStats(normalized, state.animation.clips),
      };
    }),
  setLibraryNotice: (libraryNotice) => set({ libraryNotice }),
  setLoadStatus: (loadStatus) => set({ loadStatus }),
  setAnimation: (animation) =>
    set((state) => ({
      animation,
      libraryStats: computeLibraryStats(state.models, animation.clips),
    })),
  setAnimationError: (animationError) => set({ animationError }),
  setLook: (look) => set({ look }),
  setWardrobe: (wardrobe) => set({ wardrobe }),
  setWardrobePickMode: (wardrobePickMode) =>
    set((state) => ({
      wardrobePickMode,
      ...(wardrobePickMode ? {} : { wardrobeHoveredTarget: null }),
      wardrobeSelectedIds: wardrobePickMode ? state.wardrobeSelectedIds : state.wardrobeSelectedIds,
    })),
  setWardrobePickLevel: (wardrobePickLevel) => set({ wardrobePickLevel }),
  setWardrobeMultiSelect: (wardrobeMultiSelect) => set({ wardrobeMultiSelect }),
  setWardrobeSelectedIds: (wardrobeSelectedIds) => set({ wardrobeSelectedIds }),
  toggleWardrobeSelectedId: (id, additive) =>
    set((state) => {
      if (!additive) {
        if (state.wardrobeSelectedIds.length === 1 && state.wardrobeSelectedIds[0] === id) {
          return { wardrobeSelectedIds: [] };
        }
        return { wardrobeSelectedIds: [id] };
      }
      const exists = state.wardrobeSelectedIds.includes(id);
      return {
        wardrobeSelectedIds: exists
          ? state.wardrobeSelectedIds.filter((x) => x !== id)
          : [...state.wardrobeSelectedIds, id],
      };
    }),
  setWardrobeHoveredTarget: (wardrobeHoveredTarget) => set({ wardrobeHoveredTarget }),
  setPresets: (presets) => set({ presets }),
  setLookNotice: (lookNotice) => set({ lookNotice }),
  setInfoModelId: (infoModelId) => set({ infoModelId }),
  setModelHealth: (modelHealth) => set({ modelHealth }),
  setImportCheckDismissedId: (importCheckDismissedId) => set({ importCheckDismissedId }),
  setRepairPanelOpen: (repairPanelOpen) => set({ repairPanelOpen }),
  setRepairPreviewActive: (repairPreviewActive) => set({ repairPreviewActive }),
  setRetargetClipId: (retargetClipId) => set({ retargetClipId }),
  setPoseModalOpen: (poseModalOpen) => set({ poseModalOpen }),
  setSculptModalOpen: (sculptModalOpen) => set({ sculptModalOpen }),
  setPoseSculpt: (poseSculpt) => set({ poseSculpt }),
  setSceneObjects: (sceneObjects) => set({ sceneObjects }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setTransformMode: (transformMode) => set({ transformMode }),
  setAvatarTransform: (avatarTransform) => set({ avatarTransform }),
  setShowFps: (showFps) => set({ showFps }),
  toggleFps: () => set((state) => ({ showFps: !state.showFps })),
  setDprPreset: (dprPreset) => set({ dprPreset }),
  setPerf: (perf) => set({ perf }),
  setSampleUrl: (url) => {
    const saved = setStoredSampleUrl(url);
    set({ sampleUrl: saved });
  },
  setSampleCached: (sampleCached) => set({ sampleCached }),
  setSheetOpen: (sheetOpen) => set({ sheetOpen }),
  setDesktopPanelOpen: (desktopPanelOpen) => set({ desktopPanelOpen }),
  setDesktopPanelWidth: (width) => {
    const clamped = clampSidebarWidth(width);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
    set({ desktopPanelWidth: clamped });
  },
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setWebglUnavailable: (webglUnavailable) => set({ webglUnavailable }),
  setBridgeStatus: (bridgeStatus, bridgeError = null) => set({ bridgeStatus, bridgeError }),
  setBridgeMcpUrl: (bridgeMcpUrl) => set({ bridgeMcpUrl }),
  setBridgeMode: (bridgeMode) => set({ bridgeMode }),
  setLocalBridgeAvailable: (localBridgeAvailable) => set({ localBridgeAvailable }),
  setReferenceMedia: (media) =>
    set((state) => {
      const prev = state.referenceMedia;
      if (prev?.isObjectUrl && prev.sourceUrl && prev.sourceUrl !== media?.sourceUrl) {
        try {
          URL.revokeObjectURL(prev.sourceUrl);
        } catch {
          // Ignore revoke errors
        }
      }
      return { referenceMedia: media };
    }),
  patchReferenceMedia: (patch) =>
    set((state) => {
      if (!state.referenceMedia) return {};
      return {
        referenceMedia: {
          ...state.referenceMedia,
          ...patch,
        },
      };
    }),
  clearReferenceMedia: () =>
    set((state) => {
      const prev = state.referenceMedia;
      if (prev?.isObjectUrl && prev.sourceUrl) {
        try {
          URL.revokeObjectURL(prev.sourceUrl);
        } catch {
          // Ignore revoke errors
        }
      }
      return { referenceMedia: null };
    }),
}));
