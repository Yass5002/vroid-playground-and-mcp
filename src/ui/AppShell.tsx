import { type ChangeEvent, type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Moon, PanelRightClose, PanelRightOpen, Sun, X } from 'lucide-react';
import {
  APP_META,
  BenchBridgeClient,
  BenchCommandExecutor,
  clearCachedSamples,
  getCachedSample,
  useBenchStore,
  type ActiveHandPresetId,
  type AnimationRetargetSummary,
  type CameraPreset,
  type CameraProjection,
  type ClipDiagnosticsReport,
  type DprPreset,
  type InspectSettings,
  type LookParameterSection,
  type PoseKeyframeMask,
  type PoseSculptPresetId,
  type PoseTelemetry,
  type ReferenceMediaMode,
  type ReferenceMediaPatch,
  type RetargetConfig,
  type ScreenshotResult,
  type VrmHumanBoneName,
  type VrmRepairPatch,
} from '../core';
import { VrmBenchEngine } from '../engine';
import { BottomSheet } from './BottomSheet';
import { CommandPalette, type PaletteAction } from './CommandPalette';
import { ControlContents } from './ControlContents';
import { DesktopTimeline } from './DesktopTimeline';
import { ConnectAiModal } from './ConnectAiModal';
import { ModelInfoModal } from './ModelInfoModal';
import { PoseSculptModal } from './PoseSculptModal';
import { RetargetModal, type RetargetExportOptions } from './RetargetModal';
import { ShortcutsModal } from './ShortcutsModal';
import { SidePanel } from './SidePanel';
import { useOnlineStatus } from './usePWAInstall';
import { ViewportCanvas } from './ViewportCanvas';

export function AppShell() {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<VrmBenchEngine | null>(null);
  const executorRef = useRef<BenchCommandExecutor | null>(null);
  const bridgeRef = useRef<BenchBridgeClient | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const animationInputRef = useRef<HTMLInputElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);

  const theme = useBenchStore((s) => s.theme);
  const toggleTheme = useBenchStore((s) => s.toggleTheme);
  const model = useBenchStore((s) => s.model);
  const models = useBenchStore((s) => s.models);
  const activeModelId = useBenchStore((s) => s.activeModelId);
  const animation = useBenchStore((s) => s.animation);
  const referenceMedia = useBenchStore((s) => s.referenceMedia);
  const look = useBenchStore((s) => s.look);
  const infoModelId = useBenchStore((s) => s.infoModelId);
  const setInfoModelId = useBenchStore((s) => s.setInfoModelId);
  const retargetClipId = useBenchStore((s) => s.retargetClipId);
  const setRetargetClipId = useBenchStore((s) => s.setRetargetClipId);
  const poseCardOpen = useBenchStore((s) => s.poseCardOpen);
  const setPoseCardOpen = useBenchStore((s) => s.setPoseCardOpen);
  const sculptModalOpen = useBenchStore((s) => s.sculptModalOpen);
  const setSculptModalOpen = useBenchStore((s) => s.setSculptModalOpen);
  const poseSculpt = useBenchStore((s) => s.poseSculpt);
  const inspect = useBenchStore((s) => s.inspect);
  const showFps = useBenchStore((s) => s.showFps);
  const toggleFps = useBenchStore((s) => s.toggleFps);
  const sampleUrl = useBenchStore((s) => s.sampleUrl);
  const desktopPanelOpen = useBenchStore((s) => s.desktopPanelOpen);
  const setDesktopPanelOpen = useBenchStore((s) => s.setDesktopPanelOpen);
  const desktopPanelWidth = useBenchStore((s) => s.desktopPanelWidth);
  const sheetOpen = useBenchStore((s) => s.sheetOpen);
  const paletteOpen = useBenchStore((s) => s.paletteOpen);
  const setPaletteOpen = useBenchStore((s) => s.setPaletteOpen);
  const shortcutsOpen = useBenchStore((s) => s.shortcutsOpen);
  const setShortcutsOpen = useBenchStore((s) => s.setShortcutsOpen);
  const bridgeStatus = useBenchStore((s) => s.bridgeStatus);
  const bridgeError = useBenchStore((s) => s.bridgeError);
  const bridgeMcpUrl = useBenchStore((s) => s.bridgeMcpUrl);
  const bridgeMode = useBenchStore((s) => s.bridgeMode);
  const localBridgeAvailable = useBenchStore((s) => s.localBridgeAvailable);
  const [connectOpen, setConnectOpen] = useState(false);

  const [pairDialogOpen, setPairDialogOpen] = useState(false);
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [engineReady, setEngineReady] = useState(false);
  const [retargetSummary, setRetargetSummary] = useState<AnimationRetargetSummary | null>(null);
  const [retargetDiagnostics, setRetargetDiagnostics] = useState<ClipDiagnosticsReport | null>(null);
  const [retargetError, setRetargetError] = useState<string | null>(null);
  const [poseTelemetry, setPoseTelemetry] = useState<PoseTelemetry | null>(null);
  const [poseError, setPoseError] = useState<string | null>(null);
  const [poseIncludeAllBones, setPoseIncludeAllBones] = useState(false);
  const [sculptError, setSculptError] = useState<string | null>(null);

  const isOnline = useOnlineStatus();
  const hasDesktopTimeline = Boolean(
    model && animation.clips.some((c) => c.id === animation.activeClipId),
  );

  // Sync HTML theme class & browser theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#2c3033' : '#f7f8f6');
    }
    engineRef.current?.setTheme(theme);
  }, [theme]);

  // Close manual pairing dialog automatically once paired
  useEffect(() => {
    if (bridgeStatus === 'paired' || bridgeStatus === 'ai_connected') {
      setPairDialogOpen(false);
      setPairCodeInput('');
    }
  }, [bridgeStatus]);

  // Check IndexedDB cache state whenever the configured sample URL changes
  useEffect(() => {
    let cancelled = false;
    getCachedSample(sampleUrl).then((record) => {
      if (!cancelled) {
        useBenchStore.getState().setSampleCached(Boolean(record));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sampleUrl]);

  // Mount imperative Three.js + three-vrm engine, unified command executor, and local bridge
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const executor = new BenchCommandExecutor(() => engineRef.current);
    executorRef.current = executor;

    try {
      const initialState = useBenchStore.getState();
      const engine = new VrmBenchEngine(
        container,
        initialState.theme,
        {
          onTransformChange: (transform) => {
            useBenchStore.getState().setAvatarTransform(transform);
          },
          onAnimationChange: (animState) => {
            useBenchStore.getState().setAnimation(animState);
          },
          onLookChange: (lookState) => {
            useBenchStore.getState().setLook(lookState);
          },
          onPoseSculptChange: (sculptState) => {
            useBenchStore.getState().setPoseSculpt(sculptState);
          },
          onCameraMetaChange: (preset, projection) => {
            useBenchStore.getState().setCameraMeta(preset, projection);
          },
          onPerfUpdate: (stats) => {
            useBenchStore.getState().setPerf(stats);
          },
          onContextLost: () => {
            useBenchStore.getState().setLoadStatus({
              phase: 'error',
              error: '3D view paused. Reload to restore.',
            });
          },
          onContextRestored: () => {
            useBenchStore.getState().setLoadStatus({ phase: 'idle' });
          },
        },
        initialState.inspect,
      );
      engineRef.current = engine;
      engine.setDprPreset(initialState.dprPreset);
      useBenchStore.getState().setLook(engine.getLookState());
      setEngineReady(true);
      void executor.hydrateFromLibrary();
    } catch {
      useBenchStore.getState().setWebglUnavailable(true);
    }

    const bridge = new BenchBridgeClient(executor);
    bridgeRef.current = bridge;
    void bridge.start();

    return () => {
      setEngineReady(false);
      bridge.dispose();
      bridgeRef.current = null;
      engineRef.current?.dispose();
      engineRef.current = null;
      executorRef.current = null;
    };
  }, []);

  const handleViewportResize = useCallback(() => {
    requestAnimationFrame(() => engineRef.current?.handleResize());
  }, []);

  // Re-measure viewport when desktop side panel, docked timeline, or split reference pane changes geometry
  useEffect(() => {
    handleViewportResize();
  }, [
    desktopPanelOpen,
    desktopPanelWidth,
    hasDesktopTimeline,
    referenceMedia?.mode,
    referenceMedia?.visible,
    handleViewportResize,
  ]);

  // Keep avatar centered in unobscured area when the mobile bottom sheet is open
  useEffect(() => {
    const updateMobileInset = () => {
      const engine = engineRef.current;
      if (!engine) return;
      if (window.innerWidth < 768 && useBenchStore.getState().sheetOpen) {
        engine.setViewportInset({ bottom: Math.round(window.innerHeight * 0.42), right: 0 });
      } else {
        engine.setViewportInset({ bottom: 0, right: 0 });
      }
    };
    updateMobileInset();
    window.addEventListener('resize', updateMobileInset);
    return () => window.removeEventListener('resize', updateMobileInset);
  }, [sheetOpen, engineReady]);

  const handleOpenFilePicker = useCallback(() => {
    const input = fileInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, []);

  const handleOpenAnimationPicker = useCallback(() => {
    const input = animationInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, []);

  const handleOpenReferencePicker = useCallback(() => {
    const input = referenceInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, []);

  const handleLoadFile = useCallback(async (file: File) => {
    await executorRef.current?.loadLocalFile(file);
  }, []);

  const handleLoadAnimationFile = useCallback(async (file: File) => {
    await executorRef.current?.loadLocalAnimationFile(file);
  }, []);

  const handleLoadReferenceFile = useCallback(async (file: File) => {
    const lower = file.name.toLowerCase();
    const isVideo =
      file.type.startsWith('video/') ||
      lower.endsWith('.mp4') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.ogv');
    const url = URL.createObjectURL(file);
    await executorRef.current?.execute(
      'reference.load',
      {
        url,
        kind: isVideo ? 'video' : 'image',
        name: file.name,
        isObjectUrl: true,
        mode: 'split',
      },
      { source: 'human' },
    );
  }, []);

  const handleConfigureReference = useCallback((patch: ReferenceMediaPatch) => {
    void executorRef.current?.execute('reference.configure', patch, { source: 'human' });
  }, []);

  const handleClearReference = useCallback(() => {
    void executorRef.current?.execute('reference.clear', {}, { source: 'human' });
  }, []);

  const handleToggleReferenceVisible = useCallback(() => {
    const current = useBenchStore.getState().referenceMedia;
    if (!current) return;
    void executorRef.current?.execute(
      'reference.configure',
      { visible: !current.visible },
      { source: 'human' },
    );
  }, []);

  const handleDropFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (
        file.type.startsWith('video/') ||
        file.type.startsWith('image/') ||
        lower.endsWith('.mp4') ||
        lower.endsWith('.webm') ||
        lower.endsWith('.mov') ||
        lower.endsWith('.ogv') ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp') ||
        lower.endsWith('.gif')
      ) {
        await handleLoadReferenceFile(file);
        return;
      }
      if (
        lower.endsWith('.vrma') ||
        lower.endsWith('.fbx') ||
        lower.endsWith('.glb') ||
        lower.endsWith('.gltf') ||
        lower.endsWith('.json')
      ) {
        useBenchStore.getState().setActiveTab('animation');
        await handleLoadAnimationFile(file);
        return;
      }
      await handleLoadFile(file);
    },
    [handleLoadAnimationFile, handleLoadFile, handleLoadReferenceFile],
  );

  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        void handleLoadFile(file);
      }
    },
    [handleLoadFile],
  );

  const handleAnimationInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        void handleLoadAnimationFile(file);
      }
    },
    [handleLoadAnimationFile],
  );

  const handleReferenceInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        void handleLoadReferenceFile(file);
      }
    },
    [handleLoadReferenceFile],
  );

  const handleLoadSample = useCallback(async () => {
    await executorRef.current?.execute('model.load', { source: 'sample' }, { source: 'human' });
  }, []);

  const handleUnloadModel = useCallback(() => {
    void executorRef.current?.execute('model.unload', { resetView: true }, { source: 'human' });
  }, []);

  const handleSelectModel = useCallback((modelId: string) => {
    void executorRef.current?.execute(
      'model.select',
      { modelId, instant: false },
      { source: 'human' },
    );
  }, []);

  const handleRemoveModel = useCallback((modelId?: string, all = false) => {
    void executorRef.current?.execute(
      'model.remove',
      { ...(modelId ? { modelId } : {}), all },
      { source: 'human' },
    );
  }, []);

  const handleRenameModel = useCallback((modelId: string, name: string) => {
    void executorRef.current?.execute('model.rename', { modelId, name }, { source: 'human' });
  }, []);

  const handleOpenModelInfo = useCallback(
    (modelId: string) => {
      setInfoModelId(modelId);
    },
    [setInfoModelId],
  );

  const handleOpenModelRepair = useCallback(async (modelId?: string) => {
    const store = useBenchStore.getState();
    if (modelId && store.activeModelId !== modelId) {
      const res = await executorRef.current?.execute(
        'model.select',
        { modelId, instant: false },
        { source: 'human' },
      );
      if (!res?.ok) return;
    }
    const nextStore = useBenchStore.getState();
    if (!nextStore.model || !nextStore.modelHealth) return;
    nextStore.setImportCheckDismissedId(nextStore.model.id);
    nextStore.setRepairPanelOpen(true);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      nextStore.setSheetOpen(false);
    }
  }, []);

  const handleCloseRepairPanel = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      engine.setRepairPreview(null);
    }
    const store = useBenchStore.getState();
    store.setRepairPreviewActive(false);
    store.setRepairPanelOpen(false);
  }, []);

  const handleDismissImportCheck = useCallback(() => {
    const store = useBenchStore.getState();
    if (store.model) {
      store.setImportCheckDismissedId(store.model.id);
    }
  }, []);

  const handlePreviewRepairPatch = useCallback((patch: VrmRepairPatch | null) => {
    const engine = engineRef.current;
    if (!engine) return;
    const active = engine.setRepairPreview(patch);
    useBenchStore.getState().setRepairPreviewActive(active);
  }, []);

  const handleExportFixedVrm = useCallback(async (patch: VrmRepairPatch) => {
    const executor = executorRef.current;
    if (!executor) throw new Error('Engine is not ready.');
    const patched = await executor.buildPatchedActiveModel(patch);
    const blobBytes = new Uint8Array(patched.bytes.byteLength);
    blobBytes.set(patched.bytes);
    const blob = new Blob([blobBytes], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = patched.fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    useBenchStore.getState().setLibraryNotice(`Exported "${patched.fileName}".`);
  }, []);

  const handleSaveFixedCopy = useCallback(async (patch: VrmRepairPatch) => {
    const executor = executorRef.current;
    if (!executor) throw new Error('Engine is not ready.');
    const res = await executor.execute(
      'model.repair',
      {
        action: 'saveCopy',
        offsetX: patch.offsetX,
        offsetY: patch.offsetY,
        offsetZ: patch.offsetZ,
        scale: patch.scale,
      },
      { source: 'human' },
    );
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    useBenchStore.getState().setRepairPanelOpen(false);
  }, []);

  const handleFocusFeet = useCallback((view: 'side' | 'front') => {
    engineRef.current?.focusFeetOrtho(view, false);
  }, []);

  const handleSetParameters = useCallback((values: Record<string, number | boolean>) => {
    void executorRef.current?.execute('parameters.set', { values }, { source: 'human' });
  }, []);

  const handleResetParameters = useCallback(
    (options?: { section?: LookParameterSection; ids?: string[] }) => {
      void executorRef.current?.execute('parameters.reset', options ?? {}, { source: 'human' });
    },
    [],
  );

  const handleSavePreset = useCallback((name: string) => {
    void executorRef.current?.execute('preset.save', { name, onlyChanged: true }, { source: 'human' });
  }, []);

  const handleApplyPreset = useCallback((presetId: string) => {
    void executorRef.current?.execute('preset.apply', { presetId }, { source: 'human' });
  }, []);

  const handleRenamePreset = useCallback((presetId: string, name: string) => {
    void executorRef.current?.execute('preset.rename', { presetId, name }, { source: 'human' });
  }, []);

  const handleDeletePreset = useCallback((presetId: string) => {
    void executorRef.current?.execute('preset.delete', { presetId }, { source: 'human' });
  }, []);

  const handleImportPreset = useCallback(
    (preset: {
      format?: 'vrm-playground-preset';
      version?: string;
      name: string;
      values: Record<string, number | boolean>;
    }) => {
      void executorRef.current?.execute('preset.import', { preset }, { source: 'human' });
    },
    [],
  );

  const handleRenameAnimation = useCallback((clipId: string, name: string) => {
    void executorRef.current?.execute('animation.rename', { clipId, name }, { source: 'human' });
  }, []);

  const handleClearStorage = useCallback(async () => {
    await executorRef.current?.execute('library.clear', { target: 'all' }, { source: 'human' });
    await clearCachedSamples();
    useBenchStore.getState().setSampleCached(false);
  }, []);

  const handleOpenLibrary = useCallback(() => {
    const store = useBenchStore.getState();
    store.setActiveTab('model');
    store.setSheetOpen(true);
    store.setDesktopPanelOpen(true);
  }, []);

  const handlePlayAnimation = useCallback((clipId?: string, restart = false) => {
    void executorRef.current?.execute(
      'animation.play',
      { ...(clipId ? { clipId } : {}), restart },
      { source: 'human' },
    );
  }, []);

  const handlePauseAnimation = useCallback(() => {
    void executorRef.current?.execute('animation.pause', {}, { source: 'human' });
  }, []);

  const handleStopAnimation = useCallback(() => {
    void executorRef.current?.execute('animation.stop', { clearLayers: true }, { source: 'human' });
  }, []);

  const handleScrubAnimation = useCallback((timeSec: number) => {
    void executorRef.current?.execute('animation.scrub', { timeSec }, { source: 'human' });
  }, []);

  const handleStepAnimation = useCallback((frames: number) => {
    void executorRef.current?.execute('animation.step', { frames }, { source: 'human' });
  }, []);

  const handleConfigureAnimation = useCallback((opts: { speed?: number; loop?: boolean }) => {
    void executorRef.current?.execute('animation.configure', opts, { source: 'human' });
  }, []);

  const handleCrossfadeAnimation = useCallback((clipId: string) => {
    void executorRef.current?.execute(
      'animation.crossfade',
      { clipId, durationSec: 0.35 },
      { source: 'human' },
    );
  }, []);

  const handleLayerAnimation = useCallback(
    (clipId: string, opts: { enabled: boolean; weight: number; additive: boolean }) => {
      void executorRef.current?.execute(
        'animation.layer',
        { clipId, enabled: opts.enabled, weight: opts.weight, additive: opts.additive },
        { source: 'human' },
      );
    },
    [],
  );

  const handleUnloadAnimation = useCallback((clipId?: string, all = false) => {
    void executorRef.current?.execute(
      'animation.unload',
      { ...(clipId ? { clipId } : {}), all },
      { source: 'human' },
    );
  }, []);

  const refreshClipDiagnostics = useCallback(async (clipId: string) => {
    const res = await executorRef.current?.execute(
      'animation.analyze',
      { clipId, evaluateRaw: false },
      { source: 'human' },
    );
    if (!res) return;
    if (res.ok) {
      setRetargetDiagnostics(res.data as ClipDiagnosticsReport);
    }
  }, []);

  const refreshRetargetSummary = useCallback(
    async (clipId: string) => {
      const [summaryRes, diagRes] = await Promise.all([
        executorRef.current?.execute('animation.retargetGet', { clipId }, { source: 'human' }),
        executorRef.current?.execute(
          'animation.analyze',
          { clipId, evaluateRaw: false },
          { source: 'human' },
        ),
      ]);
      if (summaryRes) {
        if (summaryRes.ok) {
          setRetargetSummary(summaryRes.data as AnimationRetargetSummary);
          setRetargetError(null);
        } else {
          setRetargetError(summaryRes.error.message);
        }
      }
      if (diagRes?.ok) {
        setRetargetDiagnostics(diagRes.data as ClipDiagnosticsReport);
      }
    },
    [],
  );

  const handleOpenRetarget = useCallback(
    (clipId: string) => {
      setRetargetClipId(clipId);
      setRetargetError(null);
      void refreshRetargetSummary(clipId);
    },
    [refreshRetargetSummary, setRetargetClipId],
  );

  const handleUpdateRetargetConfig = useCallback(
    (clipId: string, patch: Partial<RetargetConfig>) => {
      void executorRef.current
        ?.execute(
          'animation.retargetSet',
          { clipId, config: patch, reset: false, autoPolish: false },
          { source: 'human' },
        )
        .then((res) => {
          if (!res) return;
          if (res.ok) {
            const payload = res.data as { retarget?: AnimationRetargetSummary };
            if (payload.retarget) {
              setRetargetSummary(payload.retarget);
            }
            setRetargetError(null);
            void refreshClipDiagnostics(clipId);
          } else {
            setRetargetError(res.error.message);
          }
        });
    },
    [refreshClipDiagnostics],
  );

  const handleAutoPolish = useCallback(
    (clipId: string) => {
      void executorRef.current
        ?.execute(
          'animation.retargetSet',
          { clipId, autoPolish: true, reset: false },
          { source: 'human' },
        )
        .then((res) => {
          if (!res) return;
          if (res.ok) {
            const payload = res.data as {
              retarget?: AnimationRetargetSummary;
              diagnostics?: ClipDiagnosticsReport;
            };
            if (payload.retarget) {
              setRetargetSummary(payload.retarget);
            }
            if (payload.diagnostics) {
              setRetargetDiagnostics(payload.diagnostics);
            } else {
              void refreshClipDiagnostics(clipId);
            }
            setRetargetError(null);
          } else {
            setRetargetError(res.error.message);
          }
        });
    },
    [refreshClipDiagnostics],
  );

  const handleResetRetargetConfig = useCallback(
    (clipId: string) => {
      void executorRef.current
        ?.execute(
          'animation.retargetSet',
          { clipId, reset: true, autoPolish: false },
          { source: 'human' },
        )
        .then((res) => {
          if (!res) return;
          if (res.ok) {
            const payload = res.data as { retarget?: AnimationRetargetSummary };
            if (payload.retarget) {
              setRetargetSummary(payload.retarget);
            }
            setRetargetError(null);
            void refreshClipDiagnostics(clipId);
          } else {
            setRetargetError(res.error.message);
          }
        });
    },
    [refreshClipDiagnostics],
  );

  const handleExportVrma = useCallback((clipId: string, options?: RetargetExportOptions) => {
    void executorRef.current
      ?.execute(
        'animation.exportVrma',
        {
          clipId,
          includeLayers: options?.includeLayers ?? true,
          includeLookExpressions: options?.includeLookExpressions ?? false,
          ...(options?.optimize !== undefined ? { optimize: options.optimize } : {}),
        },
        { source: 'human' },
      )
      .then((res) => {
        if (!res) return;
        if (!res.ok) {
          useBenchStore.getState().setAnimationError(res.error.message);
          return;
        }
        const payload = res.data as {
          fileName: string;
          base64: string;
        };
        try {
          const binary = atob(payload.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: 'application/octet-stream' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = payload.fileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
          useBenchStore.getState().setAnimationError('Could not save .vrma file.');
        }
      });
  }, []);

  const refreshPoseTelemetry = useCallback(async () => {
    const res = await executorRef.current?.execute(
      'scene.getPose',
      { includeAllBones: poseIncludeAllBones },
      { source: 'human' },
    );
    if (!res) return;
    if (res.ok) {
      setPoseTelemetry(res.data as PoseTelemetry);
      setPoseError(null);
    } else {
      setPoseTelemetry(null);
      setPoseError(res.error.message);
    }
  }, [poseIncludeAllBones]);

  const handleOpenPose = useCallback(() => {
    const store = useBenchStore.getState();
    const nextOpen = !store.poseCardOpen;
    store.setPoseCardOpen(nextOpen);
    if (nextOpen) {
      store.setActiveTab('animation');
      store.setDesktopPanelOpen(true);
      if (window.innerWidth < 768) {
        store.setSheetOpen(true);
      }
      void refreshPoseTelemetry();
    }
  }, [refreshPoseTelemetry]);

  const handleOpenSculpt = useCallback(
    (opts?: { timeSec?: number; clipId?: string; mask?: PoseKeyframeMask }) => {
      setSculptError(null);
      setRetargetClipId(null);
      void executorRef.current
        ?.execute('pose.sculptStart', opts ?? {}, { source: 'human' })
        .then((res) => {
          if (!res) return;
          if (res.ok) {
            setSculptModalOpen(true);
          } else {
            setSculptError(res.error.message);
          }
        });
    },
    [setRetargetClipId, setSculptModalOpen],
  );

  const handleSculptSetBones = useCallback(
    (opts: {
      bones?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
      handPreset?: { hand: 'left' | 'right' | 'both'; preset: ActiveHandPresetId; strength?: number };
      sculptPreset?: PoseSculptPresetId;
      mask?: PoseKeyframeMask;
    }) => {
      void executorRef.current
        ?.execute('pose.sculptSet', opts, { source: 'human' })
        .then((res) => {
          if (res && !res.ok) setSculptError(res.error.message);
          else setSculptError(null);
        });
    },
    [],
  );

  const handleSculptMirror = useCallback((direction: 'leftToRight' | 'rightToLeft') => {
    void executorRef.current
      ?.execute('pose.sculptMirror', { direction }, { source: 'human' })
      .then((res) => {
        if (res && !res.ok) setSculptError(res.error.message);
        else setSculptError(null);
      });
  }, []);

  const handleSculptReset = useCallback((bones?: VrmHumanBoneName[]) => {
    void executorRef.current
      ?.execute('pose.sculptReset', bones ? { bones } : {}, { source: 'human' })
      .then((res) => {
        if (res && !res.ok) setSculptError(res.error.message);
        else setSculptError(null);
      });
  }, []);

  const handleSculptStamp = useCallback(
    (opts: {
      startSec: number;
      endSec: number;
      fadeInSec: number;
      fadeOutSec: number;
      mask: PoseKeyframeMask;
      label?: string;
      exitAfterStamp?: boolean;
    }) => {
      void executorRef.current
        ?.execute('pose.sculptStamp', opts, { source: 'human' })
        .then((res) => {
          if (!res) return;
          if (res.ok) {
            setSculptError(null);
            const payload = res.data as { retarget?: AnimationRetargetSummary };
            if (payload.retarget && retargetClipId === payload.retarget.clipId) {
              setRetargetSummary(payload.retarget);
            }
          } else {
            setSculptError(res.error.message);
          }
        });
    },
    [retargetClipId],
  );

  const handleCloseSculpt = useCallback(() => {
    setSculptModalOpen(false);
    setSculptError(null);
    void executorRef.current?.execute('pose.sculptExit', { restoreFrame: true }, { source: 'human' });
  }, [setSculptModalOpen]);

  useEffect(() => {
    if (!poseCardOpen) return;
    if (!activeModelId) {
      setPoseCardOpen(false);
      setPoseTelemetry(null);
      return;
    }
    void refreshPoseTelemetry();
  }, [
    poseCardOpen,
    activeModelId,
    animation.activeClipId,
    animation.timeSec,
    animation.layers.length,
    look.changedCount,
    retargetSummary,
    poseIncludeAllBones,
    refreshPoseTelemetry,
    setPoseCardOpen,
  ]);

  useEffect(() => {
    if (!poseCardOpen || !activeModelId || !animation.playing) return;
    const id = window.setInterval(() => {
      void refreshPoseTelemetry();
    }, 200);
    return () => window.clearInterval(id);
  }, [poseCardOpen, activeModelId, animation.playing, refreshPoseTelemetry]);

  useEffect(() => {
    if (!retargetClipId) {
      setRetargetSummary(null);
      setRetargetDiagnostics(null);
      setRetargetError(null);
      return;
    }
    const exists = animation.clips.some((c) => c.id === retargetClipId && c.retargetable);
    if (!exists) {
      setRetargetClipId(null);
      return;
    }
    void refreshRetargetSummary(retargetClipId);
  }, [retargetClipId, activeModelId, animation.clips, refreshRetargetSummary, setRetargetClipId]);

  const handleReset = useCallback(() => {
    void executorRef.current?.execute('scene.reset', { instant: false }, { source: 'human' });
  }, []);

  const handleFrameAvatar = useCallback(() => {
    void executorRef.current?.execute(
      'camera.frame',
      { instant: false, keepAngle: true },
      { source: 'human' },
    );
  }, []);

  const handleCameraPreset = useCallback((preset: CameraPreset) => {
    void executorRef.current?.execute(
      'camera.preset',
      { preset, instant: false },
      { source: 'human' },
    );
  }, []);

  const handleCycleCameraAngle = useCallback(() => {
    const cycle: CameraPreset[] = ['perspective', 'front', 'side', 'top', 'face'];
    const current = useBenchStore.getState().cameraPreset;
    const idx = current === 'custom' ? -1 : cycle.indexOf(current);
    const next = cycle[(idx + 1) % cycle.length];
    void executorRef.current?.execute(
      'camera.preset',
      { preset: next, instant: false },
      { source: 'human' },
    );
  }, []);

  const handleCameraProjection = useCallback((projection: CameraProjection) => {
    void executorRef.current?.execute(
      'camera.set',
      { projection, instant: true },
      { source: 'human' },
    );
  }, []);

  const handleToggleProjection = useCallback(() => {
    const current = useBenchStore.getState().cameraProjection;
    const next: CameraProjection = current === 'orthographic' ? 'perspective' : 'orthographic';
    void executorRef.current?.execute(
      'camera.set',
      { projection: next, instant: true },
      { source: 'human' },
    );
  }, []);

  const handleUpdateInspect = useCallback((patch: Partial<InspectSettings>) => {
    void executorRef.current?.execute('scene.setInspectSettings', patch, { source: 'human' });
  }, []);

  const handleToggleWireframe = useCallback(() => {
    const current = useBenchStore.getState().inspect.wireframe;
    void executorRef.current?.execute(
      'scene.setInspectSettings',
      { wireframe: !current },
      { source: 'human' },
    );
  }, []);

  const handleCaptureCanvas = useCallback(async (): Promise<boolean> => {
    const store = useBenchStore.getState();
    const res = await executorRef.current?.execute(
      'viewport.screenshot',
      {
        format: 'png',
        maxWidth: 2048,
        quality: 1,
        includeReference: false,
        includeHud: false,
        pass:
          store.inspect.canvasMode === 'inspect' && store.inspect.wireframe
            ? 'wireframe'
            : 'beauty',
      },
      { source: 'human' },
    );
    if (!res || !res.ok) return false;
    const shot = res.data as ScreenshotResult;
    try {
      const binary = atob(shot.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: shot.mimeType });
      const url = URL.createObjectURL(blob);
      const rawName = (store.model?.title || 'vrm-canvas')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${rawName || 'vrm-canvas'}-capture.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleCycleModel = useCallback(
    (direction: -1 | 1) => {
      const store = useBenchStore.getState();
      if (store.models.length === 0) return;
      if (store.loadStatus.phase === 'downloading' || store.loadStatus.phase === 'parsing') return;
      const currentIdx = store.models.findIndex((m) => m.id === store.activeModelId);
      const nextIdx =
        currentIdx === -1
          ? direction > 0
            ? 0
            : store.models.length - 1
          : (currentIdx + direction + store.models.length) % store.models.length;
      const target = store.models[nextIdx];
      if (target && target.id !== store.activeModelId) {
        handleSelectModel(target.id);
      }
    },
    [handleSelectModel],
  );

  const handleDprPreset = useCallback((preset: DprPreset) => {
    useBenchStore.getState().setDprPreset(preset);
    engineRef.current?.setDprPreset(preset);
  }, []);

  const handleDismissError = useCallback(() => {
    useBenchStore.getState().setLoadStatus({ phase: 'idle' });
  }, []);

  const handleSubmitPairCode = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      bridgeRef.current?.submitPairingCode(pairCodeInput);
    },
    [pairCodeInput],
  );

  // Desktop keyboard shortcuts — every scene/model/animation/camera action routes through BenchCommandExecutor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (window.innerWidth < 768) return;

      const target = e.target as HTMLElement | null;
      const inEditable =
        Boolean(target) &&
        (target!.tagName === 'INPUT' ||
          target!.tagName === 'TEXTAREA' ||
          target!.tagName === 'SELECT' ||
          target!.isContentEditable);

      // Command palette (Ctrl+K / Cmd+K) works even from inputs
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const store = useBenchStore.getState();
        store.setShortcutsOpen(false);
        store.setPaletteOpen(!store.paletteOpen);
        return;
      }

      // Toggle sidebar (Ctrl+B / Cmd+B)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        const store = useBenchStore.getState();
        store.setDesktopPanelOpen(!store.desktopPanelOpen);
        return;
      }

      if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;

      const store = useBenchStore.getState();
      if (
        store.paletteOpen ||
        store.shortcutsOpen ||
        store.infoModelId !== null ||
        store.retargetClipId !== null
      ) {
        if (e.key === '?' && store.shortcutsOpen) {
          e.preventDefault();
          store.setShortcutsOpen(false);
        }
        return;
      }

      const key = e.key;

      if (key === '?') {
        e.preventDefault();
        store.setShortcutsOpen(true);
        return;
      }

      if (key === ' ') {
        if (store.model && store.animation.activeClipId) {
          e.preventDefault();
          if (store.animation.playing) {
            handlePauseAnimation();
          } else {
            handlePlayAnimation();
          }
        }
        return;
      }

      if (key === 'ArrowLeft') {
        if (store.model && store.animation.activeClipId) {
          e.preventDefault();
          handleStepAnimation(e.shiftKey ? -5 : -1);
        }
        return;
      }

      if (key === 'ArrowRight') {
        if (store.model && store.animation.activeClipId) {
          e.preventDefault();
          handleStepAnimation(e.shiftKey ? 5 : 1);
        }
        return;
      }

      const lower = key.toLowerCase();

      if (lower === 's') {
        if (store.model && (store.animation.activeClipId || store.animation.layers.length > 0)) {
          e.preventDefault();
          handleStopAnimation();
        }
        return;
      }

      if (lower === 'l') {
        if (store.model && store.animation.activeClipId) {
          e.preventDefault();
          handleConfigureAnimation({ loop: !store.animation.loop });
        }
        return;
      }

      if (lower === 'f') {
        e.preventDefault();
        handleFrameAvatar();
        return;
      }

      if (lower === 'r' || key === '0') {
        e.preventDefault();
        handleReset();
        return;
      }

      if (lower === 'b') {
        e.preventDefault();
        store.setDesktopPanelOpen(!store.desktopPanelOpen);
        return;
      }

      if (key === '[') {
        e.preventDefault();
        handleCycleModel(-1);
        return;
      }

      if (key === ']') {
        e.preventDefault();
        handleCycleModel(1);
        return;
      }

      if (key >= '1' && key <= '9') {
        const idx = Number(key) - 1;
        const chosen = store.models[idx];
        if (chosen && chosen.id !== store.activeModelId) {
          e.preventDefault();
          handleSelectModel(chosen.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleConfigureAnimation,
    handleCycleModel,
    handleFrameAvatar,
    handlePauseAnimation,
    handlePlayAnimation,
    handleReset,
    handleSelectModel,
    handleStepAnimation,
    handleStopAnimation,
  ]);

  // Desktop command palette: ONLY real, currently executable actions
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const items: PaletteAction[] = [
      {
        id: 'open-model',
        label: 'Open model',
        group: 'Model',
        keywords: 'import load vrm file',
        run: handleOpenFilePicker,
      },
      {
        id: 'load-sample',
        label: 'Load sample',
        group: 'Model',
        keywords: 'demo sample vrm',
        run: () => void handleLoadSample(),
      },
      {
        id: 'open-animation',
        label: 'Open animation',
        group: 'Animation',
        keywords: 'import vrma fbx glb json mixamo',
        run: handleOpenAnimationPicker,
      },
      {
        id: 'attach-reference',
        label: 'Attach reference video or image',
        group: 'Reference',
        keywords: 'reference video image overlay ghost pip split pose compare',
        run: handleOpenReferencePicker,
      },
      ...(model
        ? [
            {
              id: 'check-fix-model',
              label: 'Check & fix active model',
              group: 'Model' as const,
              keywords: 'health diagnose repair floor feet origin scale export fixed vrm',
              run: () => void handleOpenModelRepair(),
            },
          ]
        : []),
    ];

    if (referenceMedia) {
      items.push(
        {
          id: 'toggle-reference',
          label: referenceMedia.visible ? 'Hide reference media' : 'Show reference media',
          group: 'Reference',
          keywords: 'reference overlay hide show',
          run: handleToggleReferenceVisible,
        },
        {
          id: 'cycle-reference-mode',
          label: 'Switch reference mode (Split / PiP / Ghost)',
          group: 'Reference',
          keywords: 'split pip ghost overlay reference',
          run: () => {
            const order: ReferenceMediaMode[] = ['split', 'pip', 'ghost'];
            const next = order[(order.indexOf(referenceMedia.mode) + 1) % order.length];
            handleConfigureReference({ mode: next, visible: true });
          },
        },
        {
          id: 'clear-reference',
          label: 'Remove reference media',
          group: 'Reference',
          keywords: 'clear close remove reference video image',
          run: handleClearReference,
        },
      );
    }

    if (model) {
      items.push({
        id: 'frame-avatar',
        label: 'Frame avatar',
        group: 'View',
        shortcut: 'F',
        keywords: 'focus fit camera center',
        run: handleFrameAvatar,
      });
    }

    items.push(
      {
        id: 'reset-view',
        label: 'Reset view',
        group: 'View',
        shortcut: 'R',
        keywords: 'camera origin avatar',
        run: handleReset,
      },
      {
        id: 'camera-front',
        label: 'Camera: Front (Ortho)',
        group: 'View',
        keywords: 'front orthographic preset camera',
        run: () => handleCameraPreset('front'),
      },
      {
        id: 'camera-side',
        label: 'Camera: Side (Ortho)',
        group: 'View',
        keywords: 'side profile orthographic preset camera',
        run: () => handleCameraPreset('side'),
      },
      {
        id: 'camera-top',
        label: 'Camera: Top (Ortho)',
        group: 'View',
        keywords: 'top overhead orthographic preset camera',
        run: () => handleCameraPreset('top'),
      },
      {
        id: 'camera-perspective',
        label: 'Camera: 3/4 Perspective',
        group: 'View',
        keywords: 'perspective 3/4 preset camera',
        run: () => handleCameraPreset('perspective'),
      },
      {
        id: 'camera-face',
        label: 'Camera: Face close-up',
        group: 'View',
        keywords: 'face head portrait close-up preset camera',
        run: () => handleCameraPreset('face'),
      },
      ...(inspect.canvasMode === 'inspect'
        ? [
            {
              id: 'toggle-wireframe',
              label: inspect.wireframe ? 'Wireframe: Turn off' : 'Wireframe: Show mesh & joints',
              group: 'View',
              keywords: 'wireframe mesh joints skeleton shoulders fingers skirts',
              run: handleToggleWireframe,
            },
          ]
        : []),
      {
        id: 'capture-canvas',
        label: 'Capture clean canvas PNG',
        group: 'View',
        keywords: 'capture screenshot save png image canvas',
        run: () => void handleCaptureCanvas(),
      },
      {
        id: 'toggle-canvas-mode',
        label:
          inspect.canvasMode === 'inspect'
            ? 'Canvas: Switch to Studio mode'
            : 'Canvas: Switch to Inspect mode',
        group: 'View',
        keywords: 'inspect studio neutral gray flat lighting background',
        run: () =>
          handleUpdateInspect({
            canvasMode: inspect.canvasMode === 'inspect' ? 'studio' : 'inspect',
          }),
      },
    );

    if (model && animation.activeClipId) {
      items.push({
        id: 'play-pause',
        label: animation.playing ? 'Pause animation' : 'Play animation',
        group: 'Playback',
        shortcut: 'Space',
        run: () => (animation.playing ? handlePauseAnimation() : handlePlayAnimation()),
      });
      items.push({
        id: 'step-back',
        label: 'Previous frame',
        group: 'Playback',
        shortcut: '←',
        run: () => handleStepAnimation(-1),
      });
      items.push({
        id: 'step-forward',
        label: 'Next frame',
        group: 'Playback',
        shortcut: '→',
        run: () => handleStepAnimation(1),
      });
      items.push({
        id: 'toggle-loop',
        label: animation.loop ? 'Disable loop' : 'Enable loop',
        group: 'Playback',
        shortcut: 'L',
        run: () => handleConfigureAnimation({ loop: !animation.loop }),
      });
      items.push({
        id: 'stop-animation',
        label: 'Stop animation (Rest pose)',
        group: 'Playback',
        shortcut: 'S',
        keywords: 'none clear rest pose',
        run: handleStopAnimation,
      });
    }

    const activeClip = animation.activeClipId
      ? animation.clips.find((c) => c.id === animation.activeClipId) ?? null
      : null;
    if (activeClip?.retargetable) {
      items.push({
        id: 'retarget-active-animation',
        label: 'Polish active animation',
        group: 'Animation',
        keywords: 'polish retarget fbx vrma ground denoise hands face blink yaw bone map in place',
        run: () => handleOpenRetarget(activeClip.id),
      });
    }
    if (
      activeClip &&
      (activeClip.format === 'fbx' || activeClip.format === 'json' || activeClip.format === 'vrma')
    ) {
      items.push({
        id: 'export-active-vrma',
        label: 'Export active animation as .vrma',
        group: 'Animation',
        keywords: 'download save vrma convert fbx',
        run: () => handleExportVrma(activeClip.id),
      });
    }

    for (const item of models) {
      if (item.id === activeModelId) continue;
      items.push({
        id: `select-model-${item.id}`,
        label: `Switch to ${item.name}`,
        group: 'Models',
        keywords: item.fileName,
        run: () => handleSelectModel(item.id),
      });
    }

    if (model) {
      items.push(
        {
          id: 'model-info',
          label: 'Model information',
          group: 'Model',
          keywords: 'metadata author license copyright version vrm',
          run: () => handleOpenModelInfo(model.id),
        },
        {
          id: 'deselect-model',
          label: 'Deselect model',
          group: 'Model',
          keywords: 'clear empty unload',
          run: handleUnloadModel,
        },
      );
    }

    if (look.changedCount > 0) {
      items.push({
        id: 'reset-look',
        label: 'Reset all look parameters',
        group: 'Look',
        keywords: 'expressions spring bones materials lighting defaults',
        run: () => handleResetParameters(),
      });
    }

    if (model) {
      items.push({
        id: 'pose-telemetry',
        label: 'Pose telemetry',
        group: 'Animations',
        keywords: 'pose bones mouth hand palm feet clearance inspect',
        run: handleOpenPose,
      });
    }

    for (const clip of animation.clips) {
      if (clip.id === animation.activeClipId) continue;
      if (model && clip.compatible === false) continue;
      items.push({
        id: `play-clip-${clip.id}`,
        label: `Play ${clip.name}`,
        group: 'Animations',
        keywords: clip.fileName,
        run: () => handlePlayAnimation(clip.id, false),
      });
    }

    items.push(
      {
        id: 'toggle-theme',
        label: theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode',
        group: 'Interface',
        keywords: 'theme charcoal appearance',
        run: toggleTheme,
      },
      {
        id: 'toggle-sidebar',
        label: desktopPanelOpen ? 'Hide sidebar' : 'Show sidebar',
        group: 'Interface',
        shortcut: 'B',
        keywords: 'panel controls',
        run: () => setDesktopPanelOpen(!desktopPanelOpen),
      },
      {
        id: 'toggle-fps',
        label: showFps ? 'Hide FPS' : 'Show FPS',
        group: 'Interface',
        keywords: 'performance frames',
        run: toggleFps,
      },
      {
        id: 'open-shortcuts',
        label: 'Keyboard shortcuts',
        group: 'Interface',
        shortcut: '?',
        keywords: 'keys hotkeys help',
        run: () => setShortcutsOpen(true),
      },
    );

    return items;
  }, [
    activeModelId,
    animation.activeClipId,
    animation.clips,
    animation.loop,
    animation.playing,
    desktopPanelOpen,
    handleCameraPreset,
    handleCaptureCanvas,
    handleClearReference,
    handleConfigureAnimation,
    handleConfigureReference,
    handleExportVrma,
    handleFrameAvatar,
    handleLoadSample,
    handleOpenAnimationPicker,
    handleOpenFilePicker,
    handleOpenModelInfo,
    handleOpenModelRepair,
    handleOpenPose,
    handleOpenReferencePicker,
    handleOpenRetarget,
    handlePauseAnimation,
    handlePlayAnimation,
    handleReset,
    handleResetParameters,
    handleSelectModel,
    handleStepAnimation,
    handleStopAnimation,
    handleToggleReferenceVisible,
    handleToggleWireframe,
    handleUnloadModel,
    handleUpdateInspect,
    inspect.canvasMode,
    inspect.wireframe,
    look.changedCount,
    model,
    models,
    referenceMedia,
    setDesktopPanelOpen,
    setShortcutsOpen,
    showFps,
    theme,
    toggleFps,
    toggleTheme,
  ]);

  const infoModelItem = useMemo(
    () => (infoModelId ? models.find((m) => m.id === infoModelId) ?? null : null),
    [infoModelId, models],
  );
  const infoActiveModel = infoModelId && model?.id === infoModelId ? model : null;

  const controlsNode = (
    <ControlContents
      onOpenFilePicker={handleOpenFilePicker}
      onLoadSample={() => void handleLoadSample()}
      onUnloadModel={handleUnloadModel}
      onSelectModel={handleSelectModel}
      onRemoveModel={handleRemoveModel}
      onRenameModel={handleRenameModel}
      onOpenModelInfo={handleOpenModelInfo}
      onOpenModelRepair={(modelId) => void handleOpenModelRepair(modelId)}
      onSetParameters={handleSetParameters}
      onResetParameters={handleResetParameters}
      onSavePreset={handleSavePreset}
      onApplyPreset={handleApplyPreset}
      onRenamePreset={handleRenamePreset}
      onDeletePreset={handleDeletePreset}
      onImportPreset={handleImportPreset}
      onOpenAnimationPicker={handleOpenAnimationPicker}
      onOpenReferencePicker={handleOpenReferencePicker}
      onConfigureReference={handleConfigureReference}
      onClearReference={handleClearReference}
      onPlayAnimation={handlePlayAnimation}
      onPauseAnimation={handlePauseAnimation}
      onStopAnimation={handleStopAnimation}
      onScrubAnimation={handleScrubAnimation}
      onStepAnimation={handleStepAnimation}
      onConfigureAnimation={handleConfigureAnimation}
      onCrossfadeAnimation={handleCrossfadeAnimation}
      onLayerAnimation={handleLayerAnimation}
      onUnloadAnimation={handleUnloadAnimation}
      onRenameAnimation={handleRenameAnimation}
      onOpenRetarget={handleOpenRetarget}
      onExportVrma={(clipId) => handleExportVrma(clipId)}
      onOpenPose={handleOpenPose}
      poseTelemetry={poseTelemetry}
      poseError={poseError}
      poseIncludeAllBones={poseIncludeAllBones}
      onTogglePoseAllBones={setPoseIncludeAllBones}
      onRefreshPose={() => void refreshPoseTelemetry()}
      onOpenSculpt={() => handleOpenSculpt()}
      onCameraPreset={handleCameraPreset}
      onCameraProjection={handleCameraProjection}
      onUpdateInspect={handleUpdateInspect}
      onClearStorage={() => void handleClearStorage()}
      onDprPreset={handleDprPreset}
      onDismissError={handleDismissError}
    />
  );

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-[#ebece9] pt-[var(--safe-top)] pr-[var(--safe-right)] pl-[var(--safe-left)] text-[#1c1f1e] dark:bg-[#242729] dark:text-[#ecefeb]">
      {/* Hidden native file inputs — omit restrictive accept so mobile file pickers allow .vrm / .vrma / .glb / .json */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileInputChange}
      />
      <input
        ref={animationInputRef}
        type="file"
        className="hidden"
        onChange={handleAnimationInputChange}
      />
      <input
        ref={referenceInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={handleReferenceInputChange}
      />

      {/* Quiet flat top bar (56px): Theme toggle, then Sidebar toggle farthest on right edge on desktop */}
      <header className="z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#d4d7d1] bg-[#f7f8f6] px-3 sm:px-4 dark:border-[#3d4347] dark:bg-[#2c3033]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#1c1f1e] whitespace-nowrap shrink-0 dark:text-[#ecefeb]">
            {APP_META.name}
          </span>
          {!isOnline ? (
            <span className="text-xs text-[#5c625f] whitespace-nowrap dark:text-[#989e9b]">
              · Offline
            </span>
          ) : bridgeStatus === 'ai_connected' ? (
            <span className="text-xs font-medium text-[#1c6e69] whitespace-nowrap dark:text-[#52aaa5]">
              · Connected
            </span>
          ) : bridgeStatus === 'pairing_required' ? (
            <button
              type="button"
              onClick={() => setPairDialogOpen(true)}
              className="flex min-h-[44px] items-center text-xs font-medium text-[#1c6e69] underline-offset-2 hover:underline whitespace-nowrap dark:text-[#52aaa5]"
            >
              · Pair
            </button>
          ) : null}
          {bridgeMcpUrl || bridgeMode ? (
            <button
              type="button"
              onClick={() => setConnectOpen(true)}
              className="ml-1 flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#196661] px-3 text-xs font-semibold whitespace-nowrap text-white hover:bg-[#145450] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]"
            >
              <span>Connect AI</span>
              {bridgeMode ? (
                <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                  {bridgeMode}
                </span>
              ) : null}
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="hidden h-11 w-11 items-center justify-center rounded-md text-[#5c625f] transition-colors hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:flex dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
          >
            <Keyboard className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Dark mode' : 'Light mode'}
            title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            className="flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] transition-colors hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setDesktopPanelOpen(!desktopPanelOpen)}
            aria-label={desktopPanelOpen ? 'Hide sidebar' : 'Show sidebar'}
            title={desktopPanelOpen ? 'Hide sidebar (B)' : 'Show sidebar (B)'}
            className="hidden h-11 w-11 items-center justify-center rounded-md text-[#5c625f] transition-colors hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:flex dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
          >
            {desktopPanelOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main area: hero 3D viewport (+ docked desktop timeline below it) + resizable desktop side panel */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ViewportCanvas
            mountRef={mountRef}
            engineRef={engineRef}
            engineReady={engineReady}
            onOpenFilePicker={handleOpenFilePicker}
            onDropFile={(file) => void handleDropFile(file)}
            onLoadSample={() => void handleLoadSample()}
            onOpenLibrary={handleOpenLibrary}
            onDismissError={handleDismissError}
            onCycleAngle={handleCycleCameraAngle}
            onToggleProjection={handleToggleProjection}
            onToggleWireframe={handleToggleWireframe}
            onCapture={handleCaptureCanvas}
            onReset={handleReset}
            onConfigureReference={handleConfigureReference}
            onClearReference={handleClearReference}
            onScrubAnimation={handleScrubAnimation}
            onPlayAnimation={() => handlePlayAnimation()}
            onPauseAnimation={handlePauseAnimation}
            onStepAnimation={handleStepAnimation}
            onOpenRepairPanel={() => void handleOpenModelRepair()}
            onCloseRepairPanel={handleCloseRepairPanel}
            onDismissImportCheck={handleDismissImportCheck}
            onPreviewRepairPatch={handlePreviewRepairPatch}
            onExportFixedVrm={handleExportFixedVrm}
            onSaveFixedCopy={handleSaveFixedCopy}
            onFocusFeet={handleFocusFeet}
          />

          <DesktopTimeline
            onPlay={() => handlePlayAnimation()}
            onPause={handlePauseAnimation}
            onStop={handleStopAnimation}
            onScrub={handleScrubAnimation}
            onStep={handleStepAnimation}
            onConfigure={handleConfigureAnimation}
            onOpenReferencePicker={handleOpenReferencePicker}
            onToggleReferenceVisible={handleToggleReferenceVisible}
          />
        </div>

        <SidePanel onWidthChange={handleViewportResize}>{controlsNode}</SidePanel>
      </main>

      {/* Phone-first swipeable adaptive translucent bottom sheet (collapsed by default, unchanged) */}
      <BottomSheet engineRef={engineRef} engineReady={engineReady}>
        {controlsNode}
      </BottomSheet>

      {/* Desktop-only Command Palette (Ctrl+K / Cmd+K) & Keyboard Shortcuts dialog (?) */}
      <CommandPalette
        open={paletteOpen}
        actions={paletteActions}
        onClose={() => setPaletteOpen(false)}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ModelInfoModal
        open={infoModelId !== null && Boolean(infoActiveModel || infoModelItem)}
        model={infoActiveModel}
        libraryItem={infoModelItem}
        onClose={() => setInfoModelId(null)}
      />
      <PoseSculptModal
        open={sculptModalOpen}
        sculpt={poseSculpt}
        error={sculptError}
        hasActiveClip={Boolean(animation.activeClipId)}
        onSetBones={handleSculptSetBones}
        onMirror={handleSculptMirror}
        onReset={handleSculptReset}
        onStamp={handleSculptStamp}
        onClose={handleCloseSculpt}
      />
      <RetargetModal
        open={retargetClipId !== null}
        summary={retargetSummary}
        diagnostics={retargetDiagnostics}
        error={retargetError}
        currentTimeSec={animation.timeSec}
        activeLayerCount={
          animation.layers.filter((l) => l.clipId !== retargetClipId && l.weight > 1e-4).length
        }
        hasActiveModel={Boolean(model)}
        onClose={() => setRetargetClipId(null)}
        onOpenPose={() => {
          setRetargetClipId(null);
          const store = useBenchStore.getState();
          store.setPoseCardOpen(true);
          store.setActiveTab('animation');
          store.setDesktopPanelOpen(true);
          if (window.innerWidth < 768) store.setSheetOpen(true);
          void refreshPoseTelemetry();
        }}
        onOpenSculptAt={(clipId, timeSec, mask) => handleOpenSculpt({ clipId, timeSec, mask })}
        onUpdateConfig={handleUpdateRetargetConfig}
        onAutoPolish={handleAutoPolish}
        onResetConfig={handleResetRetargetConfig}
        onExportVrma={handleExportVrma}
      />

      {connectOpen && (
        <ConnectAiModal
          mcpUrl={bridgeMcpUrl}
          bridgeMode={bridgeMode}
          localBridgeAvailable={localBridgeAvailable}
          onRecheckLocal={() => bridgeRef.current?.recheckLocalBridge() ?? Promise.resolve(false)}
          onRegenerateCloudSession={() => bridgeRef.current?.regenerateCloudSession()}
          onClose={() => setConnectOpen(false)}
        />
      )}

      {/* Compact pairing prompt shown only if a LAN device opens without the QR ?pair= code */}
      {pairDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pair device"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
        >
          <form
            onSubmit={handleSubmitPairCode}
            className="w-full max-w-[320px] rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-4 dark:border-[#3d4347] dark:bg-[#2c3033]"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
                Pair device
              </h2>
              <button
                type="button"
                onClick={() => setPairDialogOpen(false)}
                aria-label="Close"
                title="Close"
                className="-mr-1.5 flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] dark:text-[#989e9b] dark:hover:bg-[#353a3e]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={pairCodeInput}
              onChange={(e) => setPairCodeInput(e.target.value.toUpperCase())}
              placeholder="Pairing code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={32}
              aria-label="Pairing code"
              className="mt-3 min-h-[44px] w-full rounded-md border border-[#d4d7d1] bg-white px-3 font-mono text-sm tracking-widest text-[#1c1f1e] uppercase focus:border-[#1c6e69] focus:outline-none dark:border-[#43494d] dark:bg-[#232629] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
            />
            {bridgeError && (
              <p className="mt-2 text-xs text-[#a93b32] dark:text-[#e3827a]">{bridgeError}</p>
            )}
            <button
              type="submit"
              className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-md bg-[#196661] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#145450] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]"
            >
              Pair
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
