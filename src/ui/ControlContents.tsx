import { type FormEvent, type MouseEvent, useState } from 'react';
import {
  FolderOpen,
  Download,
  Smartphone,
  Play,
  Pause,
  Square,
  SkipBack,
  SkipForward,
  Repeat,
  X,
  Film,
  Check,
  Circle,
  Loader2,
  MoreHorizontal,
  Crosshair,
  SlidersHorizontal,
  Image as ImageIcon,
  Eye,
  EyeOff,
  Sliders,
  AlertTriangle,
  CheckCircle2,
  User,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_SAMPLE_URL,
  formatByteSize,
  useBenchStore,
  type CameraPreset,
  type CameraProjection,
  type DisplayUnit,
  type DprPreset,
  type InspectSettings,
  type LoadedAnimationClipInfo,
  type ModelLibraryItem,
  type PoseTelemetry,
  type ReferenceMediaMode,
  type ReferenceMediaPatch,
  type SheetTab,
} from '../core';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { LookTab, type LookTabProps } from './LookTab';
import { PoseTelemetryCard } from './PoseTelemetryCard';
import { usePWAInstall } from './usePWAInstall';

interface ControlContentsProps extends LookTabProps {
  onOpenFilePicker: () => void;
  onLoadSample: () => void;
  onUnloadModel: () => void;
  onSelectModel: (modelId: string) => void;
  onRemoveModel: (modelId?: string, all?: boolean) => void;
  onRenameModel: (modelId: string, name: string) => void;
  onOpenModelInfo: (modelId: string) => void;
  onOpenModelRepair: (modelId: string) => void;
  onOpenAnimationPicker: () => void;
  onOpenReferencePicker: () => void;
  onConfigureReference: (patch: ReferenceMediaPatch) => void;
  onClearReference: () => void;
  onPlayAnimation: (clipId?: string, restart?: boolean) => void;
  onPauseAnimation: () => void;
  onStopAnimation: () => void;
  onScrubAnimation: (timeSec: number) => void;
  onStepAnimation: (frames: number) => void;
  onConfigureAnimation: (opts: { speed?: number; loop?: boolean }) => void;
  onCrossfadeAnimation: (clipId: string) => void;
  onLayerAnimation: (clipId: string, opts: { enabled: boolean; weight: number; additive: boolean }) => void;
  onUnloadAnimation: (clipId?: string, all?: boolean) => void;
  onRenameAnimation: (clipId: string, name: string) => void;
  onOpenRetarget: (clipId: string) => void;
  onExportVrma: (clipId: string) => void;
  onOpenPose: () => void;
  poseTelemetry: PoseTelemetry | null;
  poseError: string | null;
  poseIncludeAllBones: boolean;
  onTogglePoseAllBones: (next: boolean) => void;
  onRefreshPose: () => void;
  onOpenSculpt: () => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onCameraProjection: (projection: CameraProjection) => void;
  onUpdateInspect: (patch: Partial<InspectSettings>) => void;
  onClearStorage: () => void;
  onDprPreset: (preset: DprPreset) => void;
  onDismissError: () => void;
}

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2] as const;

function formatTriangles(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k tris`;
  return `${count} tris`;
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(2)}s`;
}

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth >= 768;
}

export function ControlContents({
  onOpenFilePicker,
  onLoadSample,
  onUnloadModel,
  onSelectModel,
  onRemoveModel,
  onRenameModel,
  onOpenModelInfo,
  onOpenModelRepair,
  onSetParameters,
  onResetParameters,
  onSavePreset,
  onApplyPreset,
  onRenamePreset,
  onDeletePreset,
  onImportPreset,
  onOpenAnimationPicker,
  onOpenReferencePicker,
  onConfigureReference,
  onClearReference,
  onPlayAnimation,
  onPauseAnimation,
  onStopAnimation,
  onScrubAnimation,
  onStepAnimation,
  onConfigureAnimation,
  onCrossfadeAnimation,
  onLayerAnimation,
  onUnloadAnimation,
  onRenameAnimation,
  onOpenRetarget,
  onExportVrma,
  onOpenPose,
  poseTelemetry,
  poseError,
  poseIncludeAllBones,
  onTogglePoseAllBones,
  onRefreshPose,
  onOpenSculpt,
  onCameraPreset,
  onCameraProjection,
  onUpdateInspect,
  onClearStorage,
  onDprPreset,
  onDismissError,
}: ControlContentsProps) {
  const activeTab = useBenchStore((s) => s.activeTab);
  const setActiveTab = useBenchStore((s) => s.setActiveTab);

  const model = useBenchStore((s) => s.model);
  const models = useBenchStore((s) => s.models);
  const activeModelId = useBenchStore((s) => s.activeModelId);
  const modelHealth = useBenchStore((s) => s.modelHealth);
  const loadStatus = useBenchStore((s) => s.loadStatus);
  const libraryStats = useBenchStore((s) => s.libraryStats);
  const libraryNotice = useBenchStore((s) => s.libraryNotice);
  const setLibraryNotice = useBenchStore((s) => s.setLibraryNotice);

  const animation = useBenchStore((s) => s.animation);
  const animationError = useBenchStore((s) => s.animationError);
  const setAnimationError = useBenchStore((s) => s.setAnimationError);
  const referenceMedia = useBenchStore((s) => s.referenceMedia);
  const look = useBenchStore((s) => s.look);
  const presets = useBenchStore((s) => s.presets);

  const inspect = useBenchStore((s) => s.inspect);
  const cameraPreset = useBenchStore((s) => s.cameraPreset);
  const cameraProjection = useBenchStore((s) => s.cameraProjection);
  const poseCardOpen = useBenchStore((s) => s.poseCardOpen);
  const setPoseCardOpen = useBenchStore((s) => s.setPoseCardOpen);

  const showFps = useBenchStore((s) => s.showFps);
  const toggleFps = useBenchStore((s) => s.toggleFps);
  const dprPreset = useBenchStore((s) => s.dprPreset);
  const perf = useBenchStore((s) => s.perf);
  const sampleUrl = useBenchStore((s) => s.sampleUrl);
  const setSampleUrl = useBenchStore((s) => s.setSampleUrl);
  const sampleCached = useBenchStore((s) => s.sampleCached);

  const [draftUrl, setDraftUrl] = useState(sampleUrl);
  const [urlSavedNotice, setUrlSavedNotice] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [modelNameDraft, setModelNameDraft] = useState('');
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [clipNameDraft, setClipNameDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const tabs: Array<{ id: SheetTab; label: string; dot?: boolean }> = [
    { id: 'model', label: 'Model' },
    { id: 'look', label: 'Look', dot: look.changedCount > 0 },
    { id: 'animation', label: 'Animation' },
    { id: 'settings', label: 'Settings' },
  ];

  const dprItems: Array<{ id: DprPreset; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 1, label: '1x' },
    { id: 1.5, label: '1.5x' },
    { id: 2, label: '2x' },
  ];

  const activeClip = animation.clips.find((c) => c.id === animation.activeClipId) ?? null;
  const isNoModelSelected = activeModelId === null;
  const isNoneAnimationSelected = animation.activeClipId === null && animation.layers.length === 0;
  const effectiveAnimBanner = animationError || animation.compatibilityMessage;
  const hasStoredData =
    libraryStats.modelCount > 0 ||
    libraryStats.animationCount > 0 ||
    presets.length > 0 ||
    sampleCached;

  const isModelLoading = loadStatus.phase === 'downloading' || loadStatus.phase === 'parsing';
  const isImportingFile = isModelLoading && loadStatus.sourceAction === 'file';
  const isLoadingSample = isModelLoading && loadStatus.sourceAction === 'sample';
  const loadingModelId = isModelLoading ? (loadStatus.targetModelId ?? null) : null;

  const commitModelRename = (e: FormEvent, modelId: string) => {
    e.preventDefault();
    const trimmed = modelNameDraft.trim();
    if (trimmed) {
      onRenameModel(modelId, trimmed);
    }
    setEditingModelId(null);
  };

  const commitClipRename = (e: FormEvent, clipId: string) => {
    e.preventDefault();
    const trimmed = clipNameDraft.trim();
    if (trimmed) {
      onRenameAnimation(clipId, trimmed);
    }
    setEditingClipId(null);
  };

  const buildModelMenuItems = (item: ModelLibraryItem): ContextMenuItem[] => {
    const isActive = item.id === activeModelId;
    const isLoadingThis = loadingModelId === item.id;
    return [
      isActive
        ? {
            id: 'deselect',
            label: 'Deselect',
            disabled: isModelLoading,
            onSelect: onUnloadModel,
          }
        : {
            id: 'select',
            label: 'Select',
            disabled: isModelLoading,
            onSelect: () => onSelectModel(item.id),
          },
      {
        id: 'information',
        label: 'Information',
        disabled: isLoadingThis,
        onSelect: () => onOpenModelInfo(item.id),
      },
      {
        id: 'check-fix',
        label: 'Check & fix',
        disabled: isModelLoading,
        onSelect: () => onOpenModelRepair(item.id),
      },
      {
        id: 'rename',
        label: 'Rename',
        disabled: isLoadingThis,
        onSelect: () => {
          setEditingModelId(item.id);
          setModelNameDraft(item.name);
        },
      },
      {
        id: 'delete',
        label: 'Delete',
        danger: true,
        dividerBefore: true,
        disabled: isLoadingThis,
        onSelect: () => onRemoveModel(item.id, false),
      },
    ];
  };

  const buildAnimationMenuItems = (clip: LoadedAnimationClipInfo): ContextMenuItem[] => {
    const isActive = clip.id === animation.activeClipId;
    const layer = animation.layers.find((l) => l.clipId === clip.id);
    const isIncompatible = model !== null && clip.compatible === false;
    const items: ContextMenuItem[] = [];

    if (isActive && model) {
      items.push({
        id: 'toggle-play',
        label: animation.playing ? 'Pause' : 'Play',
        shortcut: 'Space',
        onSelect: () => (animation.playing ? onPauseAnimation() : onPlayAnimation(clip.id, false)),
      });
      items.push({
        id: 'stop',
        label: 'Stop',
        shortcut: 'S',
        onSelect: onStopAnimation,
      });
    } else {
      items.push({
        id: 'play',
        label: 'Play',
        disabled: !model || isIncompatible,
        onSelect: () => onPlayAnimation(clip.id, false),
      });
      if (activeClip && model && !isIncompatible) {
        items.push({
          id: 'crossfade',
          label: 'Crossfade',
          onSelect: () => onCrossfadeAnimation(clip.id),
        });
      }
      if (model && !isIncompatible) {
        items.push({
          id: 'layer',
          label: layer ? 'Turn layer off' : 'Add as layer',
          onSelect: () =>
            onLayerAnimation(clip.id, {
              enabled: !layer,
              weight: layer?.weight ?? 0.6,
              additive: layer?.additive ?? false,
            }),
        });
      }
    }

    const canExportVrma =
      clip.format === 'fbx' || clip.format === 'json' || clip.format === 'vrma';
    if (clip.retargetable || canExportVrma) {
      if (clip.retargetable) {
        items.push({
          id: 'retarget',
          label: clip.format === 'fbx' ? 'Polish / Retarget' : 'Polish',
          dividerBefore: true,
          onSelect: () => onOpenRetarget(clip.id),
        });
      }
      if (canExportVrma) {
        items.push({
          id: 'export-vrma',
          label: 'Export .vrma',
          dividerBefore: !clip.retargetable,
          onSelect: () => onExportVrma(clip.id),
        });
      }
    }

    items.push({
      id: 'rename',
      label: 'Rename',
      dividerBefore: true,
      onSelect: () => {
        setEditingClipId(clip.id);
        setClipNameDraft(clip.name);
      },
    });
    items.push({
      id: 'delete',
      label: 'Delete',
      danger: true,
      dividerBefore: true,
      onSelect: () => onUnloadAnimation(clip.id, false),
    });

    return items;
  };

  const openModelContextMenu = (e: MouseEvent, item: ModelLibraryItem) => {
    if (!isDesktopViewport()) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, items: buildModelMenuItems(item) });
  };

  const openAnimationContextMenu = (e: MouseEvent, clip: LoadedAnimationClipInfo) => {
    if (!isDesktopViewport()) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, items: buildAnimationMenuItems(clip) });
  };

  // Solid Layer-3 interactive button styles (WCAG AA contrast in light & dark modes)
  const solidPrimaryBtn =
    'bg-[#196661] text-white font-semibold hover:bg-[#145450] active:bg-[#104441] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]';
  const solidSecondaryBtn =
    'border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] hover:bg-[#e7e9e5] active:bg-[#dcdfda] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40] dark:active:bg-[#3f454a]';
  const solidMutedBtn =
    'border border-[#cfd3cd] bg-[#f7f8f6] text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b8c1bf] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]';

  return (
    <div className="text-[#1c1f1e] dark:text-[#ecefeb]">
      {/* Layer 3: Solid sticky 4-tab bar (Model | Look | Animation | Settings) */}
      <div
        role="tablist"
        aria-label="Sections"
        className="sticky top-0 z-10 grid grid-cols-4 border-b border-[#cfd3cd] bg-[#f7f8f6] dark:border-[#3e4449] dark:bg-[#2c3033]"
      >
        {tabs.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                if (tab.id === 'settings') setDraftUrl(sampleUrl);
                setActiveTab(tab.id);
              }}
              className={`flex min-h-[44px] items-center justify-center gap-1 border-b-2 px-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selected
                  ? 'border-[#1c6e69] text-[#1c6e69] dark:border-[#52aaa5] dark:text-[#52aaa5]'
                  : 'border-transparent text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:text-[#ecefeb]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.dot && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1c6e69] dark:bg-[#52aaa5]" />
              )}
            </button>
          );
        })}
      </div>

      {/* MODEL TAB */}
      {activeTab === 'model' && (
        <div className="space-y-2.5 p-3 md:p-4">
          {/* Layer 3: Solid model import actions */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isModelLoading}
              aria-busy={isImportingFile}
              onClick={onOpenFilePicker}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors disabled:cursor-wait whitespace-nowrap ${
                isModelLoading && !isImportingFile ? solidMutedBtn : solidPrimaryBtn
              }`}
            >
              {isImportingFile ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{isImportingFile ? 'Opening…' : 'Open model'}</span>
            </button>

            <button
              type="button"
              disabled={isModelLoading}
              aria-busy={isLoadingSample}
              onClick={onLoadSample}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors disabled:cursor-wait whitespace-nowrap ${solidSecondaryBtn}`}
            >
              {isLoadingSample ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1c6e69] dark:text-[#52aaa5]" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0 text-[#464c49] dark:text-[#b4bcba]" />
              )}
              <span>{isLoadingSample ? 'Loading…' : 'Load sample'}</span>
            </button>
          </div>

          {/* Mobile inline progress when importing a file, downloading sample, or loading URL from Controls */}
          {isModelLoading && !loadingModelId && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 py-2.5 md:hidden dark:border-[#495055] dark:bg-[#2c3033]"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                <span className="truncate">{loadStatus.label || 'Opening model'}</span>
                {typeof loadStatus.progress === 'number' && (
                  <span className="shrink-0 font-mono text-[11px] text-[#464c49] tabular-nums dark:text-[#b4bcba]">
                    {Math.round(loadStatus.progress * 100)}%
                  </span>
                )}
              </div>
              <progress
                max={100}
                value={
                  typeof loadStatus.progress === 'number'
                    ? Math.max(8, Math.round(loadStatus.progress * 100))
                    : undefined
                }
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-[#e4e6e2] dark:[&::-webkit-progress-bar]:bg-[#3a3f43] [&::-webkit-progress-value]:bg-[#1c6e69] dark:[&::-webkit-progress-value]:bg-[#52aaa5] [&::-moz-progress-bar]:bg-[#1c6e69] dark:[&::-moz-progress-bar]:bg-[#52aaa5]"
              />
            </div>
          )}

          {/* Mobile inline error banner when a model load fails while Controls are open */}
          {loadStatus.phase === 'error' && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-md border border-[#c98983] bg-[#f8efee] p-2.5 text-xs leading-relaxed text-[#7c261f] md:hidden dark:border-[#6e403c] dark:bg-[#332726] dark:text-[#eab0ab]"
            >
              <span>{loadStatus.error || "This file couldn't be opened as a VRM model."}</span>
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss"
                title="Dismiss"
                className="-m-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {libraryNotice && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 py-2 text-xs text-[#464c49] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba]"
            >
              <span className="min-w-0">{libraryNotice}</span>
              <button
                type="button"
                onClick={() => setLibraryNotice(null)}
                aria-label="Dismiss"
                title="Dismiss"
                className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Models list: None + saved models with technical specs shown once */}
          {models.length > 0 && (
            <section className="space-y-2">
              <div className="sheet-row flex items-center justify-between gap-2 rounded-md border border-[#d4d7d1]/90 px-3 py-2 dark:border-[#3d4347]/90">
                <h2 className="sheet-muted text-xs font-semibold">Models ({models.length})</h2>
                <span className="sheet-muted font-mono text-[11px] tabular-nums">
                  {formatByteSize(libraryStats.modelBytes)}
                </span>
              </div>

              <div className="space-y-1.5" role="radiogroup" aria-label="Models">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isNoModelSelected}
                  onClick={() => {
                    if (!isNoModelSelected) onUnloadModel();
                  }}
                  className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors md:min-h-[40px] ${
                    isNoModelSelected
                      ? 'sheet-row-active border-[#1c6e69] dark:border-[#52aaa5]'
                      : 'sheet-row border-[#d4d7d1]/90 hover:border-[#adb3ab] dark:border-[#3d4347]/90 dark:hover:border-[#525a60]'
                  }`}
                >
                  {isNoModelSelected ? (
                    <Check className="h-4 w-4 shrink-0 text-[#1c6e69] dark:text-[#52aaa5]" />
                  ) : (
                    <Circle className="sheet-muted h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                    None
                  </span>
                </button>

                {models.map((item) => {
                  const isActive = item.id === activeModelId;
                  const isLoadingThis = loadingModelId === item.id;
                  const isEditing = editingModelId === item.id;
                  return (
                    <div
                      key={item.id}
                      onContextMenu={(e) => openModelContextMenu(e, item)}
                      className={`group relative rounded-md border p-2.5 ${
                        isActive || isLoadingThis
                          ? 'sheet-row-active border-[#1c6e69] dark:border-[#52aaa5]'
                          : 'sheet-row border-[#d4d7d1]/90 dark:border-[#3d4347]/90'
                      }`}
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(e) => commitModelRename(e, item.id)}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={modelNameDraft}
                            onChange={(e) => setModelNameDraft(e.target.value)}
                            aria-label={`Rename ${item.name}`}
                            autoFocus
                            maxLength={160}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingModelId(null);
                              }
                            }}
                            className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[#1c6e69] bg-white px-2.5 text-xs text-[#1c1f1e] focus:outline-none md:min-h-[34px] dark:border-[#52aaa5] dark:bg-[#232629] dark:text-[#ecefeb]"
                          />
                          <button
                            type="submit"
                            aria-label="Save name"
                            title="Save"
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidPrimaryBtn}`}
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingModelId(null)}
                            aria-label="Cancel"
                            title="Cancel"
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidMutedBtn}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-1.5">
                            <button
                              type="button"
                              role="radio"
                              aria-checked={isActive}
                              aria-busy={isLoadingThis}
                              disabled={isModelLoading}
                              onClick={() => {
                                if (!isActive && !isModelLoading) onSelectModel(item.id);
                              }}
                              className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 rounded py-0.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c6e69] disabled:opacity-80 md:min-h-0 dark:focus-visible:outline-[#52aaa5]"
                            >
                              {/* Auto-rendered avatar portrait thumbnail */}
                              {(() => {
                                const thumb =
                                  item.thumbnailDataUrl ||
                                  (isActive ? model?.thumbnailDataUrl : undefined);
                                return (
                                  <span
                                    className={`relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-[#323842] ${
                                      isActive || isLoadingThis
                                        ? 'border-[#1c6e69] dark:border-[#52aaa5]'
                                        : 'border-[#cfd3cd] dark:border-[#495055]'
                                    }`}
                                  >
                                    {thumb ? (
                                      <img
                                        src={thumb}
                                        alt=""
                                        className="h-full w-full object-cover"
                                        loading="lazy"
                                      />
                                    ) : (
                                      <User className="h-5 w-5 text-[#9aa3b2]" />
                                    )}
                                    {isLoadingThis ? (
                                      <span className="absolute inset-0 flex items-center justify-center bg-black/45">
                                        <Loader2 className="h-4 w-4 animate-spin text-white" />
                                      </span>
                                    ) : isActive ? (
                                      <span className="absolute right-0.5 bottom-0.5 flex h-4 w-4 items-center justify-center rounded-sm bg-[#196661] text-white dark:bg-[#5cc2bc] dark:text-[#0b1313]">
                                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                                      </span>
                                    ) : null}
                                  </span>
                                );
                              })()}
                              <div className="min-w-0 flex-1">
                                <p
                                  title={item.name}
                                  className="truncate text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
                                >
                                  {item.name}
                                </p>
                                <div className="sheet-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                  <span>VRM {item.vrmVersion}</span>
                                  <span>{formatByteSize(item.sizeBytes)}</span>
                                  {isLoadingThis && <span>Opening…</span>}
                                </div>
                                {isActive && model && !isLoadingThis && (
                                  <>
                                    <div className="sheet-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                      <span>{model.height.toFixed(2)} m</span>
                                      <span>{formatTriangles(model.triangleCount)}</span>
                                      <span>{model.boneCount} bones</span>
                                    </div>
                                    <div className="sheet-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                      <span>{model.springBoneCount} springs</span>
                                      <span>{model.materialCount} mats</span>
                                      <span>{model.drawCalls} draws</span>
                                      <span>{formatByteSize(model.textureMemoryBytes)} tex</span>
                                    </div>
                                  </>
                                )}
                              </div>
                            </button>

                            {/* Phone three-dots menu trigger (44px touch target: Information, Check & fix, Rename, Delete) */}
                            <button
                              type="button"
                              disabled={isLoadingThis}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setContextMenu({
                                  x: rect.right - 168,
                                  y: rect.bottom + 4,
                                  items: buildModelMenuItems(item),
                                });
                              }}
                              aria-label={`Actions for ${item.name}`}
                              title="Actions"
                              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40 md:hidden ${solidMutedBtn}`}
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>

                            {/* Desktop-only hover menu trigger (zero space stolen at rest) */}
                            <button
                              type="button"
                              disabled={isLoadingThis}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setContextMenu({
                                  x: rect.right - 168,
                                  y: rect.bottom + 4,
                                  items: buildModelMenuItems(item),
                                });
                              }}
                              aria-label={`Actions for ${item.name}`}
                              title="Actions (or right-click)"
                              className={`absolute top-2 right-2 hidden h-7 w-7 items-center justify-center rounded-md opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0 md:flex ${solidMutedBtn}`}
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Active model ground-truth health row (permanent home for Check & fix) */}
                          {isActive && model && modelHealth && !isLoadingThis && (
                            <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#d4d7d1]/80 pt-2 dark:border-[#3d4347]/80">
                              <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                                {modelHealth.problemCount > 0 ? (
                                  <>
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#8a5a14] dark:text-[#e0b065]" />
                                    <span className="truncate font-medium text-[#734a0e] dark:text-[#e6be7a]">
                                      {modelHealth.problemCount}{' '}
                                      {modelHealth.problemCount === 1 ? 'issue' : 'issues'} detected
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#1c6e69] dark:text-[#52aaa5]" />
                                    <span className="sheet-muted truncate">All checks passed</span>
                                  </>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => onOpenModelRepair(item.id)}
                                className={`flex min-h-[36px] shrink-0 items-center gap-1 rounded px-2.5 text-[11px] font-medium transition-colors md:min-h-[26px] ${
                                  modelHealth.problemCount > 0
                                    ? solidPrimaryBtn
                                    : solidMutedBtn
                                }`}
                              >
                                <Wrench className="h-3 w-3 shrink-0" />
                                <span>
                                  {modelHealth.problemCount > 0 ? 'Check & fix' : 'Report'}
                                </span>
                              </button>
                            </div>
                          )}

                          {isLoadingThis && (
                            <progress
                              max={100}
                              className="mt-2 block h-1 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-[#e4e6e2] dark:[&::-webkit-progress-bar]:bg-[#3a3f43] [&::-webkit-progress-value]:bg-[#1c6e69] dark:[&::-webkit-progress-value]:bg-[#52aaa5] [&::-moz-progress-bar]:bg-[#1c6e69] dark:[&::-moz-progress-bar]:bg-[#52aaa5]"
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* LOOK TAB */}
      {activeTab === 'look' && (
        <LookTab
          onSetParameters={onSetParameters}
          onResetParameters={onResetParameters}
          onSavePreset={onSavePreset}
          onApplyPreset={onApplyPreset}
          onRenamePreset={onRenamePreset}
          onDeletePreset={onDeletePreset}
          onImportPreset={onImportPreset}
        />
      )}

      {/* ANIMATION TAB */}
      {activeTab === 'animation' && (
        <div className="space-y-2.5 p-3 md:p-4">
          <section className="space-y-2">
            <div className="space-y-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <button
                  type="button"
                  onClick={onOpenAnimationPicker}
                  className={`flex min-h-[44px] min-w-0 items-center justify-center gap-2 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${solidPrimaryBtn}`}
                >
                  <Film className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Open animation</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenReferencePicker}
                  title="Attach reference video or pose image"
                  className={`flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${solidSecondaryBtn}`}
                >
                  <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>Ref</span>
                </button>
              </div>
              {(activeClip?.retargetable || model) && (
                <div
                  className={`grid gap-2 ${
                    activeClip?.retargetable && model ? 'grid-cols-3' : 'grid-cols-2'
                  }`}
                >
                  {activeClip?.retargetable && (
                    <button
                      type="button"
                      onClick={() => onOpenRetarget(activeClip.id)}
                      title="Polish active animation"
                      className={`flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        !model ? 'col-span-2' : ''
                      } ${solidSecondaryBtn}`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Polish</span>
                    </button>
                  )}
                  {model && (
                    <button
                      type="button"
                      onClick={onOpenSculpt}
                      title="Freeze current frame and sculpt pose keyframe"
                      className={`flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap ${solidSecondaryBtn}`}
                    >
                      <Sliders className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Sculpt</span>
                    </button>
                  )}
                  {model && (
                    <button
                      type="button"
                      onClick={onOpenPose}
                      aria-expanded={poseCardOpen}
                      title="Toggle pose telemetry card"
                      className={`flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        poseCardOpen
                          ? 'border-[#196661] bg-[#e5efee] text-[#196661] dark:border-[#5cc2bc] dark:bg-[#233333] dark:text-[#6fd1cb]'
                          : solidSecondaryBtn
                      }`}
                    >
                      <Crosshair className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Pose</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {model && (
              <PoseTelemetryCard
                open={poseCardOpen}
                telemetry={poseTelemetry}
                error={poseError}
                unit={inspect.unit}
                includeAllBones={poseIncludeAllBones}
                onToggleOpen={() => setPoseCardOpen(!poseCardOpen)}
                onToggleAllBones={onTogglePoseAllBones}
                onRefresh={onRefreshPose}
              />
            )}

            {referenceMedia && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 py-1.5 text-xs dark:border-[#495055] dark:bg-[#2c3033]">
                <span
                  title={referenceMedia.name}
                  className="min-w-0 truncate text-[11px] font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
                >
                  {referenceMedia.name}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const order: ReferenceMediaMode[] = ['split', 'pip', 'ghost'];
                      const next = order[(order.indexOf(referenceMedia.mode) + 1) % order.length];
                      onConfigureReference({ mode: next, visible: true });
                    }}
                    title="Switch reference layout mode"
                    className="rounded border border-[#cfd3cd] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#464c49] hover:bg-[#e7e9e5] dark:border-[#495055] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
                  >
                    {referenceMedia.mode}
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfigureReference({ visible: !referenceMedia.visible })}
                    aria-label={referenceMedia.visible ? 'Hide reference' : 'Show reference'}
                    title={referenceMedia.visible ? 'Hide reference' : 'Show reference'}
                    className="flex h-7 w-7 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] dark:text-[#989e9b] dark:hover:bg-[#353a3e]"
                  >
                    {referenceMedia.visible ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onClearReference}
                    aria-label="Remove reference"
                    title="Remove reference"
                    className="flex h-7 w-7 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {effectiveAnimBanner && (
              <div
                role="alert"
                className="flex items-start justify-between gap-2 rounded-md border border-[#c98983] bg-[#f8efee] p-2.5 text-xs leading-relaxed text-[#7c261f] dark:border-[#6e403c] dark:bg-[#332726] dark:text-[#eab0ab]"
              >
                <span>{effectiveAnimBanner}</span>
                {animationError && (
                  <button
                    type="button"
                    onClick={() => setAnimationError(null)}
                    aria-label="Dismiss"
                    title="Dismiss"
                    className="-m-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {libraryNotice && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 py-2 text-xs text-[#464c49] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba]"
              >
                <span className="min-w-0">{libraryNotice}</span>
                <button
                  type="button"
                  onClick={() => setLibraryNotice(null)}
                  aria-label="Dismiss"
                  title="Dismiss"
                  className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>

          {/* Phone-only transport controls (on desktop these live in the docked bottom DesktopTimeline — never duplicated) */}
          {activeClip && model && (
            <section className="space-y-2 md:hidden">
              <div className="flex min-h-[44px] items-center gap-3 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 dark:border-[#495055] dark:bg-[#2c3033]">
                <input
                  type="range"
                  aria-label="Timeline"
                  min={0}
                  max={Math.max(animation.duration, 0.001)}
                  step={0.01}
                  value={Math.min(animation.timeSec, Math.max(animation.duration, 0.001))}
                  onChange={(e) => onScrubAnimation(Number(e.target.value))}
                  className="bench-range min-w-0 flex-1 cursor-pointer"
                />
                <span className="shrink-0 font-mono text-[11px] text-[#464c49] tabular-nums dark:text-[#b4bcba]">
                  {formatSeconds(animation.timeSec)} / {formatSeconds(animation.duration)}
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                <button
                  type="button"
                  onClick={() => onStepAnimation(-1)}
                  aria-label="Previous frame"
                  title="Previous frame"
                  className={`flex min-h-[44px] items-center justify-center rounded-md px-1.5 text-xs font-medium transition-colors ${solidSecondaryBtn}`}
                >
                  <SkipBack className="h-3.5 w-3.5 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => (animation.playing ? onPauseAnimation() : onPlayAnimation())}
                  aria-label={animation.playing ? 'Pause' : 'Play'}
                  title={animation.playing ? 'Pause' : 'Play'}
                  className={`flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs font-medium transition-colors ${solidPrimaryBtn}`}
                >
                  {animation.playing ? (
                    <Pause className="h-4 w-4 shrink-0" />
                  ) : (
                    <Play className="h-4 w-4 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onStopAnimation}
                  aria-label="Stop"
                  title="Stop"
                  className={`flex min-h-[44px] items-center justify-center rounded-md px-1.5 text-xs font-medium transition-colors ${solidSecondaryBtn}`}
                >
                  <Square className="h-3.5 w-3.5 shrink-0 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={() => onStepAnimation(1)}
                  aria-label="Next frame"
                  title="Next frame"
                  className={`flex min-h-[44px] items-center justify-center rounded-md px-1.5 text-xs font-medium transition-colors ${solidSecondaryBtn}`}
                >
                  <SkipForward className="h-3.5 w-3.5 shrink-0" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={animation.loop}
                  aria-label="Loop"
                  title="Loop"
                  onClick={() => onConfigureAnimation({ loop: !animation.loop })}
                  className={`flex min-h-[44px] items-center justify-center rounded-md border px-1.5 text-xs font-medium transition-colors ${
                    animation.loop
                      ? 'border-[#1c6e69] bg-[#e5efee] text-[#1c6e69] dark:border-[#52aaa5] dark:bg-[#233333] dark:text-[#52aaa5]'
                      : solidMutedBtn
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>

              <div className="rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-1 dark:border-[#43494d] dark:bg-[#232629]">
                <div className="grid grid-cols-5 gap-1">
                  {SPEED_PRESETS.map((spd) => {
                    const active = Math.abs(animation.speed - spd) < 0.01;
                    return (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => onConfigureAnimation({ speed: spd })}
                        className={`flex min-h-[40px] items-center justify-center rounded font-mono text-xs font-medium transition-colors ${
                          active
                            ? 'border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c6e69] dark:border-[#4c5459] dark:bg-[#34393d] dark:text-[#52aaa5]'
                            : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:text-[#ecefeb]'
                        }`}
                      >
                        {spd}x
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Animations list: None (Rest pose) + clips with metadata shown once */}
          {animation.clips.length > 0 && (
            <section className="space-y-2">
              <div className="sheet-row flex items-center justify-between gap-2 rounded-md border border-[#d4d7d1]/90 px-3 py-2 dark:border-[#3d4347]/90">
                <h2 className="sheet-muted text-xs font-semibold">
                  Animations ({animation.clips.length})
                </h2>
                <span className="sheet-muted font-mono text-[11px] tabular-nums">
                  {formatByteSize(libraryStats.animationBytes)}
                </span>
              </div>

              <div className="space-y-1.5" role="radiogroup" aria-label="Animations">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isNoneAnimationSelected}
                  onClick={onStopAnimation}
                  className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors md:min-h-[40px] ${
                    isNoneAnimationSelected
                      ? 'sheet-row-active border-[#1c6e69] dark:border-[#52aaa5]'
                      : 'sheet-row border-[#d4d7d1]/90 hover:border-[#adb3ab] dark:border-[#3d4347]/90 dark:hover:border-[#525a60]'
                  }`}
                >
                  {isNoneAnimationSelected ? (
                    <Check className="h-4 w-4 shrink-0 text-[#1c6e69] dark:text-[#52aaa5]" />
                  ) : (
                    <Circle className="sheet-muted h-3.5 w-3.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                      None
                    </p>
                    <p className="sheet-muted font-mono text-[11px]">Rest pose</p>
                  </div>
                </button>

                {animation.clips.map((clip) => {
                  const isActive = clip.id === animation.activeClipId;
                  const layer = animation.layers.find((l) => l.clipId === clip.id);
                  const isEditing = editingClipId === clip.id;
                  const isIncompatible = model !== null && clip.compatible === false;
                  return (
                    <div
                      key={clip.id}
                      onContextMenu={(e) => openAnimationContextMenu(e, clip)}
                      className={`group relative rounded-md border p-2.5 ${
                        isActive
                          ? 'sheet-row-active border-[#1c6e69] dark:border-[#52aaa5]'
                          : 'sheet-row border-[#d4d7d1]/90 dark:border-[#3d4347]/90'
                      }`}
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(e) => commitClipRename(e, clip.id)}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={clipNameDraft}
                            onChange={(e) => setClipNameDraft(e.target.value)}
                            aria-label={`Rename ${clip.name}`}
                            autoFocus
                            maxLength={160}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingClipId(null);
                              }
                            }}
                            className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[#1c6e69] bg-white px-2.5 text-xs text-[#1c1f1e] focus:outline-none md:min-h-[34px] dark:border-[#52aaa5] dark:bg-[#232629] dark:text-[#ecefeb]"
                          />
                          <button
                            type="submit"
                            aria-label="Save name"
                            title="Save"
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidPrimaryBtn}`}
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingClipId(null)}
                            aria-label="Cancel"
                            title="Cancel"
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidMutedBtn}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={isActive}
                            disabled={!model || isIncompatible}
                            onClick={() => {
                              if (model && !isIncompatible) onPlayAnimation(clip.id, false);
                            }}
                            className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 rounded py-0.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c6e69] disabled:cursor-not-allowed disabled:opacity-60 md:min-h-0 dark:focus-visible:outline-[#52aaa5]"
                          >
                            <span className="mt-0.5 shrink-0">
                              {isActive ? (
                                <Check className="h-4 w-4 text-[#1c6e69] dark:text-[#52aaa5]" />
                              ) : (
                                <Circle className="sheet-muted h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p
                                title={clip.name}
                                className="truncate text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
                              >
                                {clip.name}
                              </p>
                              <div className="sheet-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                <span>{clip.format.toUpperCase()}</span>
                                <span>{formatSeconds(clip.duration)}</span>
                                <span>{formatByteSize(clip.sizeBytes)}</span>
                              </div>
                              <div className="sheet-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                                <span>{clip.boneCount} bones</span>
                                {clip.expressionCount > 0 && (
                                  <span>{clip.expressionCount} expr</span>
                                )}
                                {clip.polished && (
                                  <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                                    Polished
                                  </span>
                                )}
                                {isIncompatible && <span>Incompatible</span>}
                                {!isIncompatible && layer && (
                                  <span>Layer {Math.round(layer.weight * 100)}%</span>
                                )}
                              </div>
                            </div>
                          </button>

                          {/* Phone three-dots menu trigger (matches Model rows: Play/Stop/Crossfade/Layer/Rename/Delete) */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setContextMenu({
                                x: rect.right - 168,
                                y: rect.bottom + 4,
                                items: buildAnimationMenuItems(clip),
                              });
                            }}
                            aria-label={`Actions for ${clip.name}`}
                            title="Actions"
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors md:hidden ${solidMutedBtn}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>

                          {/* Desktop-only hover menu trigger */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setContextMenu({
                                x: rect.right - 168,
                                y: rect.bottom + 4,
                                items: buildAnimationMenuItems(clip),
                              });
                            }}
                            aria-label={`Actions for ${clip.name}`}
                            title="Actions (or right-click)"
                            className={`absolute top-2 right-2 hidden h-7 w-7 items-center justify-center rounded-md opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 md:flex ${solidMutedBtn}`}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}

                      {isActive &&
                        !isEditing &&
                        (!clip.retargetable || isIncompatible) &&
                        clip.warnings.length > 0 && (
                        <div className="mt-2 space-y-1 rounded border border-[#cfd3cd] bg-[#eceee9] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#464c49] dark:border-[#43494d] dark:bg-[#232629] dark:text-[#b4bcba]">
                          {clip.warnings.map((w, i) => (
                            <p key={i}>{w}</p>
                          ))}
                        </div>
                      )}

                      {!isActive && !isEditing && !isIncompatible && layer && (
                        <div className="mt-2">
                          {/* Active layer blend weight slider stays visible on both phone & desktop */}
                          <div className="space-y-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] p-2.5 dark:border-[#495055] dark:bg-[#2c3033]">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="sheet-muted font-mono tabular-nums">
                                  Weight {Math.round(layer.weight * 100)}%
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onLayerAnimation(clip.id, {
                                        enabled: true,
                                        weight: layer.weight,
                                        additive: !layer.additive,
                                      })
                                    }
                                    className="min-h-[32px] rounded border border-[#cfd3cd] bg-[#e7e9e5] px-2 font-mono text-[11px] font-medium text-[#1c6e69] md:min-h-[26px] dark:border-[#495055] dark:bg-[#232629] dark:text-[#52aaa5]"
                                  >
                                    {layer.additive ? 'Additive' : 'Normal'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onLayerAnimation(clip.id, {
                                        enabled: false,
                                        weight: layer.weight,
                                        additive: layer.additive,
                                      })
                                    }
                                    aria-label={`Turn off ${clip.name} layer`}
                                    title="Turn layer off"
                                    className="flex h-[32px] w-[32px] items-center justify-center rounded border border-[#cfd3cd] bg-[#e7e9e5] text-[#464c49] hover:text-[#1c1f1e] md:h-[26px] md:w-[26px] dark:border-[#495055] dark:bg-[#232629] dark:text-[#b4bcba] dark:hover:text-[#ecefeb]"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="flex min-h-[36px] items-center md:min-h-[28px]">
                                <input
                                  type="range"
                                  aria-label={`Layer weight for ${clip.name}`}
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  value={layer.weight}
                                  onChange={(e) =>
                                    onLayerAnimation(clip.id, {
                                      enabled: true,
                                      weight: Number(e.target.value),
                                      additive: layer.additive,
                                    })
                                  }
                                  className="bench-range w-full cursor-pointer"
                                />
                              </div>
                            </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* SETTINGS TAB */}
      {activeTab === 'settings' && (
        <div className="space-y-2.5 p-3 md:p-4">
          {/* Canvas Mode (independent from UI Light/Dark toggle) */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#1c1f1e] dark:text-[#ecefeb]">Canvas mode</span>
              <span className="sheet-muted font-mono text-[10px]">
                {inspect.canvasMode === 'inspect' ? '#2B3038 flat' : 'Theme studio'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-1 dark:border-[#43494d] dark:bg-[#232629]">
              {(
                [
                  { id: 'inspect', label: 'Inspect' },
                  { id: 'studio', label: 'Studio' },
                ] as const
              ).map((mode) => {
                const active = inspect.canvasMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onUpdateInspect({ canvasMode: mode.id })}
                    className={`flex min-h-[40px] items-center justify-center rounded text-xs font-medium transition-colors whitespace-nowrap md:min-h-[32px] ${
                      active
                        ? 'border border-[#cfd3cd] bg-[#f7f8f6] text-[#196661] dark:border-[#4c5459] dark:bg-[#34393d] dark:text-[#6fd1cb]'
                        : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b8c1bf] dark:hover:text-[#ecefeb]'
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Camera Presets & Projection */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#1c1f1e] dark:text-[#ecefeb]">Camera</span>
              <div className="flex items-center gap-1 rounded border border-[#cfd3cd] bg-[#e7e9e5] p-0.5 dark:border-[#43494d] dark:bg-[#232629]">
                {(
                  [
                    { id: 'orthographic', label: 'Ortho' },
                    { id: 'perspective', label: 'Persp' },
                  ] as const
                ).map((proj) => {
                  const active = cameraProjection === proj.id;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => onCameraProjection(proj.id)}
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                        active
                          ? 'bg-[#f7f8f6] text-[#196661] dark:bg-[#34393d] dark:text-[#6fd1cb]'
                          : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b8c1bf] dark:hover:text-[#ecefeb]'
                      }`}
                    >
                      {proj.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  { id: 'front', label: 'Front' },
                  { id: 'side', label: 'Side' },
                  { id: 'top', label: 'Top' },
                  { id: 'perspective', label: '3/4' },
                  { id: 'face', label: 'Face' },
                ] as Array<{ id: CameraPreset; label: string }>
              ).map((preset) => {
                const active = cameraPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onCameraPreset(preset.id)}
                    className={`flex min-h-[40px] items-center justify-center rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap md:min-h-[32px] ${
                      active
                        ? 'border-[#196661] bg-[#e5efee] text-[#196661] dark:border-[#5cc2bc] dark:bg-[#233333] dark:text-[#6fd1cb]'
                        : solidSecondaryBtn
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Floor Grid & Display Units */}
          <section className="sheet-row space-y-2.5 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                Floor grid
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={inspect.showGrid}
                onClick={() => onUpdateInspect({ showGrid: !inspect.showGrid })}
                className={`flex min-h-[38px] min-w-[68px] items-center justify-center rounded-md border px-3 text-xs font-semibold transition-colors whitespace-nowrap md:min-h-[30px] ${
                  inspect.showGrid
                    ? 'border-[#196661] bg-[#196661] text-white dark:border-[#5cc2bc] dark:bg-[#5cc2bc] dark:text-[#0b1313]'
                    : solidMutedBtn
                }`}
              >
                {inspect.showGrid ? 'On' : 'Off'}
              </button>
            </div>

            {inspect.showGrid && (
              <div className="flex items-center justify-between gap-2">
                <span className="sheet-muted text-xs">Grid size</span>
                <div className="grid grid-cols-3 gap-1 rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-0.5 dark:border-[#43494d] dark:bg-[#232629]">
                  {([4, 8, 12] as const).map((sz) => {
                    const active = Math.abs(inspect.gridSizeM - sz) < 0.1;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => onUpdateInspect({ gridSizeM: sz })}
                        className={`min-h-[32px] rounded px-2.5 font-mono text-[11px] font-medium transition-colors md:min-h-[26px] ${
                          active
                            ? 'bg-[#f7f8f6] text-[#196661] dark:bg-[#34393d] dark:text-[#6fd1cb]'
                            : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b8c1bf] dark:hover:text-[#ecefeb]'
                        }`}
                      >
                        {sz}m
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="sheet-muted text-xs">Units</span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-0.5 dark:border-[#43494d] dark:bg-[#232629]">
                {(['m', 'cm', 'mm'] as DisplayUnit[]).map((u) => {
                  const active = inspect.unit === u;
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => onUpdateInspect({ unit: u })}
                      className={`min-h-[32px] rounded px-2.5 font-mono text-[11px] font-medium transition-colors md:min-h-[26px] ${
                        active
                          ? 'bg-[#f7f8f6] text-[#196661] dark:bg-[#34393d] dark:text-[#6fd1cb]'
                          : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b8c1bf] dark:hover:text-[#ecefeb]'
                      }`}
                    >
                      {u}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Inspection Overlays */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                Inspect overlays
              </span>
              {inspect.canvasMode === 'studio' && (
                <span className="sheet-muted font-mono text-[10px]">Hidden in Studio</span>
              )}
            </div>
            {(
              [
                { key: 'showBoneMarkers', label: 'Bone markers (#IDs)' },
                { key: 'showHeightRuler', label: 'Height ruler (eye / mouth)' },
                { key: 'showMeasurements', label: 'Measurements & floor alerts' },
              ] as const
            ).map((item) => {
              const on = inspect[item.key];
              return (
                <div
                  key={item.key}
                  className={`flex items-center justify-between gap-3 ${
                    inspect.canvasMode === 'studio' ? 'opacity-65' : ''
                  }`}
                >
                  <span className="sheet-muted text-xs">{item.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    onClick={() => onUpdateInspect({ [item.key]: !on })}
                    className={`flex min-h-[36px] min-w-[64px] items-center justify-center rounded-md border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap md:min-h-[28px] ${
                      on
                        ? 'border-[#196661] bg-[#196661] text-white dark:border-[#5cc2bc] dark:bg-[#5cc2bc] dark:text-[#0b1313]'
                        : solidMutedBtn
                    }`}
                  >
                    {on ? 'On' : 'Off'}
                  </button>
                </div>
              );
            })}
          </section>

          {/* Show FPS */}
          <section className="sheet-row rounded-md border border-[#d4d7d1]/90 px-3 py-2.5 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                Show FPS
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showFps}
                onClick={toggleFps}
                className={`flex min-h-[44px] min-w-[72px] items-center justify-center rounded-md border px-3 text-xs font-semibold transition-colors whitespace-nowrap md:min-h-[34px] ${
                  showFps
                    ? 'border-[#196661] bg-[#196661] text-white dark:border-[#5cc2bc] dark:bg-[#5cc2bc] dark:text-[#0b1313]'
                    : solidMutedBtn
                }`}
              >
                {showFps ? 'On' : 'Off'}
              </button>
            </div>
          </section>

          {/* Storage — single clean clear button, no explanation paragraph */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#1c1f1e] dark:text-[#ecefeb]">Storage</span>
              <span className="sheet-muted font-mono text-[11px] tabular-nums">
                {formatByteSize(libraryStats.totalBytes)}
              </span>
            </div>
            <p className="sheet-muted font-mono text-[11px] tabular-nums">
              {libraryStats.modelCount} model{libraryStats.modelCount === 1 ? '' : 's'} ·{' '}
              {libraryStats.animationCount} animation{libraryStats.animationCount === 1 ? '' : 's'}
              {presets.length > 0
                ? ` · ${presets.length} preset${presets.length === 1 ? '' : 's'}`
                : ''}
            </p>
            <button
              type="button"
              disabled={!hasStoredData}
              onClick={onClearStorage}
              className={`flex min-h-[44px] w-full items-center justify-center rounded-md px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap md:min-h-[36px] ${solidMutedBtn}`}
            >
              Clear storage
            </button>
          </section>

          {/* Resolution */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#1c1f1e] dark:text-[#ecefeb]">Resolution</span>
              <span className="sheet-muted font-mono text-[11px] tabular-nums">{perf.dpr}x</span>
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-1 dark:border-[#43494d] dark:bg-[#232629]">
              {dprItems.map((item) => {
                const active = dprPreset === item.id;
                return (
                  <button
                    key={String(item.id)}
                    type="button"
                    onClick={() => onDprPreset(item.id)}
                    className={`flex min-h-[44px] items-center justify-center rounded text-xs font-medium transition-colors whitespace-nowrap md:min-h-[34px] ${
                      active
                        ? 'border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c6e69] dark:border-[#4c5459] dark:bg-[#34393d] dark:text-[#52aaa5]'
                        : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:text-[#ecefeb]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Sample URL — quiet secondary Save button (never loud accent) */}
          <section className="sheet-row space-y-2 rounded-md border border-[#d4d7d1]/90 p-3 dark:border-[#3d4347]/90">
            <span className="block text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
              Sample URL
            </span>
            <input
              type="url"
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                if (urlSavedNotice) setUrlSavedNotice(false);
              }}
              placeholder={DEFAULT_SAMPLE_URL}
              aria-label="Sample URL"
              className="min-h-[44px] w-full rounded-md border border-[#cfd3cd] bg-white px-3 text-xs text-[#1c1f1e] focus:border-[#1c6e69] focus:outline-none md:min-h-[36px] dark:border-[#495055] dark:bg-[#232629] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setSampleUrl(draftUrl);
                  setUrlSavedNotice(true);
                }}
                className={`flex min-h-[44px] flex-1 items-center justify-center rounded-md px-3 text-xs font-medium whitespace-nowrap md:min-h-[36px] ${solidSecondaryBtn}`}
              >
                {urlSavedNotice ? 'Saved' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftUrl(DEFAULT_SAMPLE_URL);
                  setSampleUrl(DEFAULT_SAMPLE_URL);
                  setUrlSavedNotice(false);
                }}
                className={`flex min-h-[44px] items-center justify-center rounded-md px-3 text-xs whitespace-nowrap md:min-h-[36px] ${solidMutedBtn}`}
              >
                Default
              </button>
            </div>

            {!isInstalled && (isInstallable || isIOS) && (
              <div className="pt-1">
                {isInstallable ? (
                  <button
                    type="button"
                    onClick={install}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[#1c6e69] bg-[#f7f8f6] px-3 text-xs font-medium text-[#1c6e69] hover:bg-[#e7e9e5] md:min-h-[36px] dark:border-[#52aaa5] dark:bg-[#2c3033] dark:text-[#52aaa5] dark:hover:bg-[#353a3e] whitespace-nowrap"
                  >
                    <Smartphone className="h-4 w-4 shrink-0" />
                    <span>Install app</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide((v) => !v)}
                      className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md px-3 text-xs font-medium whitespace-nowrap md:min-h-[36px] ${solidSecondaryBtn}`}
                    >
                      <Smartphone className="h-4 w-4 shrink-0" />
                      <span>Add to Home Screen</span>
                    </button>
                    {showIOSGuide && (
                      <p className="mt-2 rounded-md border border-[#cfd3cd] bg-[#eceee9] p-3 text-xs leading-relaxed text-[#1c1f1e] dark:border-[#495055] dark:bg-[#232629] dark:text-[#ecefeb]">
                        In Safari, tap <strong>Share</strong>, then{' '}
                        <strong>Add to Home Screen</strong>.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Desktop right-click / row-action context menu */}
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
}
