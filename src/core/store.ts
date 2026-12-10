import { create } from 'zustand';
import { computeLibraryStats } from './libraryStorage';
import { getStoredSampleUrl, setStoredSampleUrl } from './sampleCache';
import {
  DEFAULT_AVATAR_TRANSFORM,
  EMPTY_ANIMATION_STATE,
  EMPTY_LIBRARY_STATS,
  EMPTY_LOOK_STATE,
  type AnimationState,
  type AvatarTransform,
  type BridgeConnectionStatus,
  type DprPreset,
  type LibraryStats,
  type LoadedModelInfo,
  type LoadStatus,
  type LookState,
  type ModelLibraryItem,
  type ParameterPresetRecord,
  type PerformanceStats,
  type ReferenceMediaPatch,
  type ReferenceMediaState,
  type SheetTab,
  type ThemeMode,
  type TransformMode,
} from './types';

const THEME_STORAGE_KEY = 'vrm-playground.theme';
const SIDEBAR_WIDTH_STORAGE_KEY = 'vrm-playground.sidebarWidth';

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
    // Default to light mode
  }
  return 'light';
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

interface BenchState {
  theme: ThemeMode;
  activeModelId: string | null;
  model: LoadedModelInfo | null;
  models: ModelLibraryItem[];
  libraryStats: LibraryStats;
  libraryNotice: string | null;
  loadStatus: LoadStatus;
  animation: AnimationState;
  animationError: string | null;
  look: LookState;
  presets: ParameterPresetRecord[];
  lookNotice: string | null;
  infoModelId: string | null;
  retargetClipId: string | null;
  poseModalOpen: boolean;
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
  setModel: (model: LoadedModelInfo | null) => void;
  setModelLibrary: (models: ModelLibraryItem[], activeModelId: string | null) => void;
  setLibraryNotice: (notice: string | null) => void;
  setLoadStatus: (status: LoadStatus) => void;
  setAnimation: (animation: AnimationState) => void;
  setAnimationError: (error: string | null) => void;
  setLook: (look: LookState) => void;
  setPresets: (presets: ParameterPresetRecord[]) => void;
  setLookNotice: (notice: string | null) => void;
  setInfoModelId: (modelId: string | null) => void;
  setRetargetClipId: (clipId: string | null) => void;
  setPoseModalOpen: (open: boolean) => void;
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

export const useBenchStore = create<BenchState>((set) => ({
  theme: getInitialTheme(),
  activeModelId: null,
  model: null,
  models: [],
  libraryStats: { ...EMPTY_LIBRARY_STATS },
  libraryNotice: null,
  loadStatus: { phase: 'idle' },
  animation: { ...EMPTY_ANIMATION_STATE, clips: [], layers: [] },
  animationError: null,
  look: { ...EMPTY_LOOK_STATE, sections: [], parameters: [], changedIds: [] },
  presets: [],
  lookNotice: null,
  infoModelId: null,
  retargetClipId: null,
  poseModalOpen: false,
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
  setModel: (model) =>
    set((state) => {
      const activeModelId = model?.id ?? null;
      const models = state.models.map((item) => ({
        ...item,
        active: item.id === activeModelId,
      }));
      return { model, activeModelId, models };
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
  setPresets: (presets) => set({ presets }),
  setLookNotice: (lookNotice) => set({ lookNotice }),
  setInfoModelId: (infoModelId) => set({ infoModelId }),
  setRetargetClipId: (retargetClipId) => set({ retargetClipId }),
  setPoseModalOpen: (poseModalOpen) => set({ poseModalOpen }),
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
