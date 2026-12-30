import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import {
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
  type PbikEffectorId,
  type PbikEffectorTarget,
  type PbikHandleId,
  type PbikPinMap,
  type PbikPoleId,
  type PoseKeyframeMask,
  type PoseSculptAids,
  type PoseSculptGizmoMode,
  type PoseSculptGizmoSpace,
  type PoseSculptMode,
  type PoseSculptPresetId,
  type PoseTelemetry,
  type ReferenceMediaMode,
  type ReferenceMediaPatch,
  type RetargetConfig,
  type SceneObjectAnchor,
  type SceneObjectMaterialMode,
  type SceneObjectOwnershipKeyframe,
  type SceneObjectParentBinding,
  type SceneObjectReverseIkBinding,
  type SceneObjectRole,
  type SceneObjectTransformKeyframe,
  type ScreenshotResult,
  type VrmHumanBoneName,
  type VrmRepairPatch,
  type WardrobePickLevel,
} from '../../core';
import { VrmBenchEngine } from '../../engine';
import { BenchStateService } from './bench-state.service';

export interface SceneDropPrompt {
  objectId: string;
  objectName: string;
  nearAvatarHand: boolean;
  hitObjectName: string | null;
}

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

export interface RetargetExportOptions {
  includeLayers?: boolean;
  includeLookExpressions?: boolean;
  optimize?: boolean;
}

@Injectable({ providedIn: 'root' })
export class BenchWorkbenchService {
  private readonly destroyRef = inject(DestroyRef);
  readonly state = inject(BenchStateService);

  private engine: VrmBenchEngine | null = null;
  private executor: BenchCommandExecutor | null = null;
  private bridge: BenchBridgeClient | null = null;

  private fileInputEl: HTMLInputElement | null = null;
  private animationInputEl: HTMLInputElement | null = null;
  private referenceInputEl: HTMLInputElement | null = null;
  private sceneObjectInputEl: HTMLInputElement | null = null;
  private replaceMeshInputEl: HTMLInputElement | null = null;
  private sceneProjectInputEl: HTMLInputElement | null = null;
  private pendingReplaceMeshObjectId: string | null = null;

  readonly engineReady = signal<boolean>(false);
  readonly retargetSummary = signal<AnimationRetargetSummary | null>(null);
  readonly retargetDiagnostics = signal<ClipDiagnosticsReport | null>(null);
  readonly retargetError = signal<string | null>(null);

  readonly poseTelemetry = signal<PoseTelemetry | null>(null);
  readonly poseError = signal<string | null>(null);
  readonly poseIncludeAllBones = signal<boolean>(false);
  readonly sculptError = signal<string | null>(null);
  readonly sculptDetailOpen = signal<boolean>(false);
  readonly sceneObjectError = signal<string | null>(null);
  readonly sceneDropPrompt = signal<SceneDropPrompt | null>(null);
  private sceneDropPromptTimer: number | null = null;

  readonly hasDesktopTimeline = computed(() => {
    const model = this.state.model();
    const anim = this.state.animation();
    return Boolean(model && anim.clips.some((c) => c.id === anim.activeClipId));
  });

  private poseIntervalId: number | null = null;

  constructor() {
    // Sync HTML theme class (.dark-theme / .light-theme), theme-color meta, and Three.js engine backdrop
    effect(() => {
      const theme = this.state.theme();
      const root = document.documentElement;
      const isDark = theme === 'dark';
      root.classList.toggle('dark-theme', isDark);
      root.classList.toggle('light-theme', !isDark);
      root.setAttribute('data-theme', theme);
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', isDark ? '#191919' : '#fcfcfc');
      }
      this.engine?.setTheme(theme);
    });

    // Auto-close manual pairing dialog once paired
    effect(() => {
      const status = this.state.bridgeStatus();
      if (status === 'paired' || status === 'ai_connected') {
        this.state.pairModalOpen.set(false);
      }
    });

    // Check IndexedDB cache whenever sample URL changes
    effect((onCleanup) => {
      const url = this.state.sampleUrl();
      let cancelled = false;
      void getCachedSample(url).then((record) => {
        if (!cancelled) {
          useBenchStore.getState().setSampleCached(Boolean(record));
        }
      });
      onCleanup(() => {
        cancelled = true;
      });
    });

    // Re-measure viewport when layout geometry changes
    effect(() => {
      this.state.desktopPanelOpen();
      this.state.desktopPanelWidth();
      this.hasDesktopTimeline();
      const ref = this.state.referenceMedia();
      void ref?.mode;
      void ref?.visible;
      this.handleViewportResize();
    });

    // Optical camera centering within the unobstructed full-bleed stage (desktop islands + mobile sheet + Sculpt Studio)
    effect((onCleanup) => {
      const sheetOpen = this.state.sheetOpen();
      const desktopPanelOpen = this.state.desktopPanelOpen();
      const desktopPanelWidth = this.state.desktopPanelWidth();
      const hasTimeline = this.hasDesktopTimeline();
      const sculptActive = this.state.poseSculpt().active;
      const sculptDetail = this.sculptDetailOpen();
      const ready = this.engineReady();
      if (!ready || !this.engine) return;
      const updateInset = () => {
        if (!this.engine) return;
        const w = window.innerWidth;
        const h = window.innerHeight;
        const store = useBenchStore.getState();
        if (store.poseSculpt.active) {
          const detailOpen = this.sculptDetailOpen();
          const isShortLandscape = h <= 460;
          if (w < 768) {
            this.engine.setViewportInset({
              top: 56,
              left: 56,
              right: 8,
              bottom: detailOpen ? Math.round(h * 0.48) : isShortLandscape ? 66 : 126,
            });
          } else {
            this.engine.setViewportInset({
              top: 72,
              left: 68,
              right: detailOpen ? 324 : 16,
              bottom: 100,
            });
          }
          return;
        }
        if (w < 768) {
          const isOpen = store.sheetOpen;
          this.engine.setViewportInset({
            top: 60,
            left: 0,
            right: 0,
            bottom: isOpen ? Math.round(h * 0.42) : 72,
          });
        } else {
          const panelOpen = store.desktopPanelOpen;
          const panelW = Math.min(store.desktopPanelWidth, Math.floor(w * 0.46), 560);
          this.engine.setViewportInset({
            top: 72,
            left: 0,
            right: panelOpen ? panelW + 24 : 0,
            bottom: this.hasDesktopTimeline() ? 72 : 0,
          });
        }
      };
      void sheetOpen;
      void desktopPanelOpen;
      void desktopPanelWidth;
      void hasTimeline;
      void sculptActive;
      void sculptDetail;
      updateInset();
      window.addEventListener('resize', updateInset);
      onCleanup(() => window.removeEventListener('resize', updateInset));
    });

    // Sync Wardrobe pick level, selection, and pick mode
    effect(() => {
      const level = this.state.wardrobePickLevel();
      if (this.engineReady()) {
        this.engine?.setWardrobePickLevel(level);
      }
    });

    effect(() => {
      const ids = this.state.wardrobeSelectedIds();
      if (this.engineReady()) {
        this.engine?.setWardrobeSelectedTargets(ids);
      }
    });

    effect((onCleanup) => {
      const pickMode = this.state.wardrobePickMode();
      if (!this.engineReady()) return;
      this.engine?.setWardrobePickMode(pickMode);
      if (!pickMode) {
        this.engine?.setWardrobeHover(null);
        useBenchStore.getState().setWardrobeHoveredTarget(null);
        return;
      }
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          useBenchStore.getState().setWardrobePickMode(false);
          return;
        }
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
          const tag = (e.target as HTMLElement | null)?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
          if (useBenchStore.getState().wardrobe.canUndo) {
            e.preventDefault();
            void this.executor?.execute('wardrobe.undo', {}, { source: 'human' });
          }
        }
      };
      window.addEventListener('keydown', onKeyDown);
      onCleanup(() => window.removeEventListener('keydown', onKeyDown));
    });

    // Pose telemetry live refresh
    effect(() => {
      const open = this.state.poseCardOpen();
      const activeId = this.state.activeModelId();
      const anim = this.state.animation();
      const lookChanged = this.state.look().changedCount;
      this.retargetSummary();
      this.poseIncludeAllBones();
      void anim.activeClipId;
      void anim.timeSec;
      void anim.layers.length;
      void lookChanged;

      if (!open) return;
      if (!activeId) {
        useBenchStore.getState().setPoseCardOpen(false);
        this.poseTelemetry.set(null);
        return;
      }
      void this.refreshPoseTelemetry();
    });

    effect(() => {
      const open = this.state.poseCardOpen();
      const activeId = this.state.activeModelId();
      const playing = this.state.animation().playing;
      if (this.poseIntervalId !== null) {
        window.clearInterval(this.poseIntervalId);
        this.poseIntervalId = null;
      }
      if (open && activeId && playing) {
        this.poseIntervalId = window.setInterval(() => {
          void this.refreshPoseTelemetry();
        }, 200);
      }
    });

    // Retarget clip lifecycle
    effect(() => {
      const clipId = this.state.retargetClipId();
      this.state.activeModelId();
      const clips = this.state.animation().clips;
      if (!clipId) {
        this.retargetSummary.set(null);
        this.retargetDiagnostics.set(null);
        this.retargetError.set(null);
        return;
      }
      const exists = clips.some((c) => c.id === clipId && c.retargetable);
      if (!exists) {
        useBenchStore.getState().setRetargetClipId(null);
        return;
      }
      void this.refreshRetargetSummary(clipId);
    });

    // Global desktop keyboard shortcuts
    const onGlobalKeyDown = (e: KeyboardEvent) => this.handleGlobalKeyDown(e);
    window.addEventListener('keydown', onGlobalKeyDown);

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('keydown', onGlobalKeyDown);
      if (this.poseIntervalId !== null) {
        window.clearInterval(this.poseIntervalId);
        this.poseIntervalId = null;
      }
      this.unmountViewport();
    });
  }

  getEngine(): VrmBenchEngine | null {
    return this.engine;
  }

  registerFileInputs(
    modelInput: HTMLInputElement | null,
    animationInput: HTMLInputElement | null,
    referenceInput: HTMLInputElement | null,
    sceneObjectInput?: HTMLInputElement | null,
    replaceMeshInput?: HTMLInputElement | null,
    sceneProjectInput?: HTMLInputElement | null,
  ): void {
    this.fileInputEl = modelInput;
    this.animationInputEl = animationInput;
    this.referenceInputEl = referenceInput;
    this.sceneObjectInputEl = sceneObjectInput ?? null;
    this.replaceMeshInputEl = replaceMeshInput ?? null;
    this.sceneProjectInputEl = sceneProjectInput ?? null;
  }

  openModelPicker(): void {
    this.fileInputEl?.click();
  }

  mountViewport(container: HTMLDivElement): void {
    if (this.engine) return;
    const executor = new BenchCommandExecutor(() => this.engine);
    this.executor = executor;

    try {
      const initialState = useBenchStore.getState();
      const engine = new VrmBenchEngine(
        container,
        initialState.theme,
        {
          onTransformChange: (transform) => useBenchStore.getState().setAvatarTransform(transform),
          onAnimationChange: (animState) => useBenchStore.getState().setAnimation(animState),
          onLookChange: (lookState) => useBenchStore.getState().setLook(lookState),
          onWardrobeChange: (wardrobeState) => useBenchStore.getState().setWardrobe(wardrobeState),
          onWardrobePick: ({ target, shiftKey }) => {
            const store = useBenchStore.getState();
            store.toggleWardrobeSelectedId(target.id, shiftKey || store.wardrobeMultiSelect);
            if (window.innerWidth >= 768) {
              store.setActiveTab('look');
            }
          },
          onWardrobeHoverTarget: (target) =>
            useBenchStore.getState().setWardrobeHoveredTarget(target),
          onPoseSculptChange: (sculptState) => useBenchStore.getState().setPoseSculpt(sculptState),
          onSceneObjectsChange: (sceneObjState) =>
            useBenchStore.getState().setSceneObjects(sceneObjState),
          onCameraMetaChange: (preset, projection) =>
            useBenchStore.getState().setCameraMeta(preset, projection),
          onPerfUpdate: (stats) => useBenchStore.getState().setPerf(stats),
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
      this.engine = engine;
      engine.setDprPreset(initialState.dprPreset);
      useBenchStore.getState().setLook(engine.getLookState());
      useBenchStore.getState().setWardrobe(engine.getWardrobeState());
      useBenchStore.getState().setSceneObjects(engine.getSceneObjectsState());
      this.engineReady.set(true);
      void executor.hydrateFromLibrary();
    } catch {
      useBenchStore.getState().setWebglUnavailable(true);
    }

    const bridge = new BenchBridgeClient(executor);
    this.bridge = bridge;
    void bridge.start();
  }

  unmountViewport(): void {
    this.engineReady.set(false);
    this.bridge?.dispose();
    this.bridge = null;
    this.engine?.dispose();
    this.engine = null;
    this.executor = null;
  }

  handleViewportResize(): void {
    requestAnimationFrame(() => this.engine?.handleResize());
  }

  // ---- File Pickers & Drag-and-Drop ----
  openFilePicker(): void {
    if (!this.fileInputEl) return;
    this.fileInputEl.value = '';
    this.fileInputEl.click();
  }

  openAnimationPicker(): void {
    if (!this.animationInputEl) return;
    this.animationInputEl.value = '';
    this.animationInputEl.click();
  }

  openReferencePicker(): void {
    if (!this.referenceInputEl) return;
    this.referenceInputEl.value = '';
    this.referenceInputEl.click();
  }

  openSceneObjectPicker(): void {
    if (!this.sceneObjectInputEl) return;
    this.sceneObjectInputEl.value = '';
    this.sceneObjectInputEl.click();
  }

  openReplaceMeshPicker(objectId: string): void {
    this.pendingReplaceMeshObjectId = objectId;
    if (!this.replaceMeshInputEl) return;
    this.replaceMeshInputEl.value = '';
    this.replaceMeshInputEl.click();
  }

  openSceneProjectPicker(): void {
    if (!this.sceneProjectInputEl) return;
    this.sceneProjectInputEl.value = '';
    this.sceneProjectInputEl.click();
  }

  private async readFileAsBase64(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  private showSceneDropPrompt(prompt: SceneDropPrompt): void {
    this.sceneDropPrompt.set(prompt);
    if (this.sceneDropPromptTimer !== null) {
      window.clearTimeout(this.sceneDropPromptTimer);
    }
    this.sceneDropPromptTimer = window.setTimeout(() => {
      this.sceneDropPrompt.set(null);
      this.sceneDropPromptTimer = null;
    }, 6500);
  }

  dismissSceneDropPrompt(): void {
    if (this.sceneDropPromptTimer !== null) {
      window.clearTimeout(this.sceneDropPromptTimer);
      this.sceneDropPromptTimer = null;
    }
    this.sceneDropPrompt.set(null);
  }

  async loadSceneObjectFiles(
    files: readonly File[],
    dropClientPos?: { x: number; y: number },
  ): Promise<{ imported: number; failed: string[] }> {
    if (files.length === 0) return { imported: 0, failed: [] };
    this.sceneObjectError.set(null);

    // Pair .mtl files with .obj files by filename stem
    const mtlByStem = new Map<string, string>();
    const nonMtlFiles: File[] = [];
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.mtl')) {
        const stem = lower.replace(/\.mtl$/, '');
        mtlByStem.set(stem, await f.text());
      } else {
        nonMtlFiles.push(f);
      }
    }

    const dropHint = dropClientPos
      ? this.engine?.raycastSceneDropPoint(dropClientPos.x, dropClientPos.y) ?? null
      : null;

    let imported = 0;
    const failed: string[] = [];
    let lastCreated: { id: string; name: string } | null = null;

    for (const file of nonMtlFiles) {
      const lower = file.name.toLowerCase();
      try {
        if (lower.endsWith('.vrmscene.json')) {
          await this.importSceneProjectFile(file);
          imported++;
          continue;
        }
        const base64 = await this.readFileAsBase64(file);
        const stem = lower.replace(/\.obj$/, '');
        const mtlText = lower.endsWith('.obj') ? mtlByStem.get(stem) : undefined;
        const res = await this.executor?.execute(
          'sceneObject.add',
          {
            source: 'buffer',
            fileName: file.name,
            base64,
            ...(mtlText ? { mtlText } : {}),
            ...(file.type ? { mimeType: file.type } : {}),
            ...(dropHint?.point ? { position: dropHint.point } : {}),
            select: true,
          },
          { source: 'human' },
        );
        if (res?.ok) {
          imported++;
          const obj = (res.data as { object?: { id: string; name: string } } | undefined)?.object;
          if (obj) lastCreated = obj;
        } else {
          failed.push(file.name);
          this.sceneObjectError.set(res?.error?.message ?? `Could not import ${file.name}.`);
        }
      } catch (err) {
        failed.push(file.name);
        this.sceneObjectError.set(err instanceof Error ? err.message : `Could not import ${file.name}.`);
      }
    }

    if (lastCreated && dropHint && (dropHint.nearAvatarHand || dropHint.hitObjectId)) {
      const hitObj = dropHint.hitObjectId
        ? useBenchStore.getState().sceneObjects.objects.find((o) => o.id === dropHint.hitObjectId)
        : null;
      this.showSceneDropPrompt({
        objectId: lastCreated.id,
        objectName: lastCreated.name,
        nearAvatarHand: dropHint.nearAvatarHand,
        hitObjectName: hitObj?.name ?? null,
      });
    }

    return { imported, failed };
  }

  async replaceSceneObjectMeshFiles(files: readonly File[]): Promise<void> {
    const objectId = this.pendingReplaceMeshObjectId ?? this.state.sceneObjects().selectedObjectId;
    this.pendingReplaceMeshObjectId = null;
    if (!objectId || files.length === 0) return;

    this.sceneObjectError.set(null);
    let mtlText: string | undefined;
    let mainFile: File | null = null;
    for (const f of files) {
      if (f.name.toLowerCase().endsWith('.mtl')) {
        mtlText = await f.text();
      } else if (!mainFile) {
        mainFile = f;
      }
    }
    if (!mainFile) return;

    try {
      const base64 = await this.readFileAsBase64(mainFile);
      const res = await this.executor?.execute(
        'sceneObject.replaceMesh',
        {
          objectId,
          fileName: mainFile.name,
          base64,
          ...(mtlText ? { mtlText } : {}),
          ...(mainFile.type ? { mimeType: mainFile.type } : {}),
        },
        { source: 'human' },
      );
      if (res && !res.ok) {
        this.sceneObjectError.set(res.error?.message ?? 'Could not replace mesh.');
      }
    } catch (err) {
      this.sceneObjectError.set(err instanceof Error ? err.message : 'Could not replace mesh.');
    }
  }

  selectSceneObject(
    objectId: string | null,
    transformMode?: 'translate' | 'rotate' | 'scale',
  ): void {
    void this.executor?.execute(
      'sceneObject.select',
      { objectId, ...(transformMode ? { transformMode } : {}) },
      { source: 'human' },
    );
  }

  updateSceneObject(
    objectId: string,
    patch: {
      name?: string;
      role?: SceneObjectRole;
      visible?: boolean;
      locked?: boolean;
      materialMode?: SceneObjectMaterialMode;
      castShadow?: boolean;
      receiveShadow?: boolean;
      hideStudioFloor?: boolean;
      position?: [number, number, number];
      rotationDeg?: [number, number, number];
      scale?: number | [number, number, number];
      activeEmbeddedClip?: string | null;
      embeddedClipSpeed?: number;
      embeddedClipLoop?: boolean;
    },
  ): void {
    this.sceneObjectError.set(null);
    void this.executor?.execute(
      'sceneObject.update',
      { objectId, ...patch },
      { source: 'human' },
    );
  }

  groundSceneObject(objectId: string, targetY = 0): void {
    void this.executor?.execute('sceneObject.ground', { objectId, targetY }, { source: 'human' });
  }

  placeSceneObjectOn(
    objectId: string,
    targetObjectId: string,
    options?: { surfaceId?: string; parentToTarget?: boolean },
  ): void {
    void this.executor?.execute(
      'sceneObject.placeOn',
      {
        objectId,
        targetObjectId,
        ...(options?.surfaceId ? { surfaceId: options.surfaceId } : {}),
        parentToTarget: options?.parentToTarget ?? false,
      },
      { source: 'human' },
    );
  }

  attachSceneObject(
    objectId: string,
    parent: SceneObjectParentBinding,
    options?: {
      preserveWorldPose?: boolean;
      snapGripToBone?: boolean;
      recordAtTimeSec?: number;
      inertiaLagSec?: number;
      label?: string;
    },
  ): void {
    this.dismissSceneDropPrompt();
    void this.executor?.execute(
      'sceneObject.attach',
      {
        objectId,
        parent,
        preserveWorldPose: options?.preserveWorldPose ?? true,
        snapGripToBone: options?.snapGripToBone ?? false,
        ...(options?.recordAtTimeSec !== undefined ? { recordAtTimeSec: options.recordAtTimeSec } : {}),
        ...(options?.inertiaLagSec !== undefined ? { inertiaLagSec: options.inertiaLagSec } : {}),
        ...(options?.label ? { label: options.label } : {}),
      },
      { source: 'human' },
    );
  }

  setSceneObjectAnchor(objectId: string, anchor: SceneObjectAnchor): void {
    void this.executor?.execute('sceneObject.setAnchor', { objectId, anchor }, { source: 'human' });
  }

  stampObjectTransformKeyframe(objectId: string, timeSec?: number): void {
    const t = timeSec ?? useBenchStore.getState().animation.timeSec;
    void this.executor?.execute(
      'sceneObject.animate',
      { objectId, stampTransformAtTimeSec: Number(t.toFixed(3)) },
      { source: 'human' },
    );
  }

  recordObjectOwnershipHandoff(
    objectId: string,
    parent: SceneObjectParentBinding,
    label?: string,
    snapGripToBone = false,
  ): void {
    const t = useBenchStore.getState().animation.timeSec;
    this.attachSceneObject(objectId, parent, {
      preserveWorldPose: !snapGripToBone,
      snapGripToBone,
      recordAtTimeSec: Number(t.toFixed(3)),
      label,
    });
  }

  setSceneObjectAnimation(
    objectId: string,
    patch: {
      transformKeyframes?: SceneObjectTransformKeyframe[];
      ownershipKeyframes?: SceneObjectOwnershipKeyframe[];
      reverseIkBindings?: SceneObjectReverseIkBinding[];
      clearTrack?: boolean;
    },
  ): void {
    void this.executor?.execute(
      'sceneObject.animate',
      { objectId, ...patch },
      { source: 'human' },
    );
  }

  addReverseIkBinding(
    objectId: string,
    effector: PbikEffectorId,
    anchorId: string,
    label?: string,
  ): void {
    const obj = useBenchStore.getState().sceneObjects.objects.find((o) => o.id === objectId);
    if (!obj) return;
    const dur = Math.max(2, useBenchStore.getState().animation.duration || 4);
    const t = useBenchStore.getState().animation.timeSec;
    const existing = obj.track.reverseIkBindings;
    const next: SceneObjectReverseIkBinding[] = [
      ...existing.filter((b) => b.effector !== effector),
      {
        id: `rik-${effector}-${Date.now().toString(36)}`,
        startSec: Number(Math.max(0, t).toFixed(3)),
        endSec: Number(Math.min(dur, Math.max(t + 1.2, dur)).toFixed(3)),
        fadeInSec: 0.18,
        fadeOutSec: 0.18,
        effector,
        anchorId,
        weight: 1,
        matchRotation: true,
        enabled: true,
        label: label ?? `${effector} → ${obj.name}`,
      },
    ];
    this.setSceneObjectAnimation(objectId, { reverseIkBindings: next });
  }

  removeSceneObject(objectId?: string, all = false): void {
    this.dismissSceneDropPrompt();
    void this.executor?.execute(
      'sceneObject.remove',
      { ...(objectId ? { objectId } : {}), all },
      { source: 'human' },
    );
  }

  focusSceneObject(objectId: string): void {
    this.engine?.focusSceneObject(objectId);
  }

  async exportSceneProjectFile(): Promise<void> {
    const res = await this.executor?.execute(
      'sceneObject.exportProject',
      { name: 'VRM Playground Scene' },
      { source: 'human' },
    );
    if (!res?.ok) return;
    const project = (res.data as { project?: unknown } | undefined)?.project;
    if (!project) return;
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vrm-playground-${new Date().toISOString().slice(0, 10)}.vrmscene.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async importSceneProjectFile(file: File): Promise<void> {
    this.sceneObjectError.set(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await this.executor?.execute(
        'sceneObject.importProject',
        { project: parsed, clearExisting: true },
        { source: 'human' },
      );
      if (res && !res.ok) {
        this.sceneObjectError.set(res.error?.message ?? 'Could not import .vrmscene.json.');
      }
    } catch (err) {
      this.sceneObjectError.set(err instanceof Error ? err.message : 'Invalid .vrmscene.json file.');
    }
  }

  async sculptSnapToObject(
    objectId: string,
    mode: 'sit' | 'stand' | 'reach',
    hand: 'leftHand' | 'rightHand' = 'rightHand',
  ): Promise<void> {
    const obj = useBenchStore.getState().sceneObjects.objects.find((o) => o.id === objectId);
    if (!obj || !useBenchStore.getState().model) return;
    if (!useBenchStore.getState().poseSculpt.active) {
      await this.executor?.execute('pose.sculptStart', {}, { source: 'human' });
    }
    if (mode === 'sit') {
      const seat = obj.anchors.find((a) => a.kind === 'seat') ?? obj.anchors[0];
      if (!seat) return;
      await this.executor?.execute('pose.sculptSet', { sculptPreset: 'sit' }, { source: 'human' });
      await this.executor?.execute(
        'pose.sculptIkSolve',
        {
          effectors: {
            hips: { anchor: `${obj.id}:${seat.id}`, weight: 1 },
          },
          activeEffector: 'hips',
          pins: { leftFoot: true, rightFoot: true },
        },
        { source: 'human' },
      );
      return;
    }
    if (mode === 'stand') {
      const stand =
        obj.anchors.find((a) => a.kind === 'surface' || a.kind === 'step') ??
        obj.anchors[0];
      if (!stand) return;
      await this.executor?.execute(
        'pose.sculptIkSolve',
        {
          effectors: {
            leftFoot: { anchor: `${obj.id}:${stand.id}`, offset: [-0.11, 0, 0], weight: 1 },
            rightFoot: { anchor: `${obj.id}:${stand.id}`, offset: [0.11, 0, 0], weight: 1 },
          },
          activeEffector: 'hips',
          aids: { floorLock: true, autoBalance: true },
        },
        { source: 'human' },
      );
      return;
    }
    // reach
    const grip =
      obj.anchors.find((a) => a.kind === 'grip') ??
      obj.anchors.find((a) => a.kind === 'target') ??
      obj.anchors[0];
    if (!grip) return;
    await this.executor?.execute(
      'pose.sculptIkSolve',
      {
        effectors: {
          [hand]: { anchor: `${obj.id}:${grip.id}`, matchRotation: true, weight: 1 },
        },
        activeEffector: hand,
      },
      { source: 'human' },
    );
    if (grip.suggestedHandPreset) {
      await this.executor?.execute(
        'pose.sculptSet',
        {
          handPreset: {
            hand: hand === 'leftHand' ? 'left' : 'right',
            preset: grip.suggestedHandPreset,
          },
        },
        { source: 'human' },
      );
    }
  }

  async loadFile(file: File): Promise<void> {
    await this.executor?.loadLocalFile(file);
  }

  async loadFiles(files: readonly File[]): Promise<{ imported: number; failed: string[] }> {
    if (files.length === 0) return { imported: 0, failed: [] };
    if (files.length === 1) {
      const res = await this.executor?.loadLocalFile(files[0]);
      return res?.ok
        ? { imported: 1, failed: [] }
        : { imported: 0, failed: [files[0].name] };
    }

    let imported = 0;
    const failed: string[] = [];
    const total = files.length;

    for (let i = 0; i < total; i++) {
      const file = files[i];
      const progress = Math.round((i / total) * 100);
      const res = await this.executor?.loadLocalFile(file, {
        label: `Opening ${i + 1} / ${total}: ${file.name}`,
        progress,
      });
      if (res?.ok) {
        imported++;
      } else {
        failed.push(file.name);
      }
    }

    const store = useBenchStore.getState();
    if (imported > 0) {
      store.setLoadStatus({ phase: 'idle' });
      const summary =
        failed.length === 0
          ? `Imported ${imported} models.`
          : `Imported ${imported} of ${total} models (failed: ${failed.join(', ')}).`;
      store.setLibraryNotice(summary);
    }
    return { imported, failed };
  }

  async loadAnimationFile(file: File): Promise<void> {
    await this.executor?.loadLocalAnimationFile(file);
  }

  async loadAnimationFiles(files: readonly File[]): Promise<{ imported: number; failed: string[] }> {
    if (files.length === 0) return { imported: 0, failed: [] };
    if (files.length === 1) {
      const res = await this.executor?.loadLocalAnimationFile(files[0]);
      return res?.ok
        ? { imported: 1, failed: [] }
        : { imported: 0, failed: [files[0].name] };
    }

    let imported = 0;
    const failed: string[] = [];
    const total = files.length;

    for (let i = 0; i < total; i++) {
      const file = files[i];
      const res = await this.executor?.loadLocalAnimationFile(file, {
        autoPlay: i === total - 1,
      });
      if (res?.ok) {
        imported++;
      } else {
        failed.push(file.name);
      }
    }

    const store = useBenchStore.getState();
    if (imported > 0) {
      const summary =
        failed.length === 0
          ? `Imported ${imported} animations.`
          : `Imported ${imported} of ${total} animations (failed: ${failed.join(', ')}).`;
      store.setLibraryNotice(summary);
      if (failed.length > 0) {
        store.setAnimationError(`Could not load: ${failed.join(', ')}`);
      }
    }
    return { imported, failed };
  }

  async loadReferenceFile(file: File): Promise<void> {
    const lower = file.name.toLowerCase();
    const isVideo =
      file.type.startsWith('video/') ||
      lower.endsWith('.mp4') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.ogv');
    const url = URL.createObjectURL(file);
    await this.executor?.execute(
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
  }

  async dropFile(file: File): Promise<void> {
    await this.dropFiles([file]);
  }

  async dropFiles(
    files: readonly File[],
    dropClientPos?: { x: number; y: number },
  ): Promise<void> {
    if (files.length === 0) return;

    const onSceneTab = useBenchStore.getState().activeTab === 'scene';
    const sceneObjectFiles: File[] = [];
    const referenceFiles: File[] = [];
    const animationFiles: File[] = [];
    const modelFiles: File[] = [];

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.vrmscene.json') || /\.(obj|mtl|stl|ply)$/.test(lower)) {
        sceneObjectFiles.push(file);
      } else if (lower.endsWith('.vrm')) {
        modelFiles.push(file);
      } else if (
        file.type.startsWith('video/') ||
        file.type.startsWith('image/') ||
        /\.(mp4|webm|mov|ogv|png|jpg|jpeg|webp|gif)$/.test(lower)
      ) {
        if (onSceneTab) {
          sceneObjectFiles.push(file);
        } else {
          referenceFiles.push(file);
        }
      } else if (/\.(glb|gltf|fbx)$/.test(lower)) {
        if (onSceneTab) {
          sceneObjectFiles.push(file);
        } else {
          animationFiles.push(file);
        }
      } else if (/\.(vrma|json)$/.test(lower)) {
        animationFiles.push(file);
      } else {
        modelFiles.push(file);
      }
    }

    // Load models first so any animations or props dropped alongside them bind cleanly to the loaded avatar
    const modelOutcome = modelFiles.length > 0 ? await this.loadFiles(modelFiles) : null;

    if (sceneObjectFiles.length > 0) {
      useBenchStore.getState().setActiveTab('scene');
      await this.loadSceneObjectFiles(sceneObjectFiles, dropClientPos);
    }

    let animOutcome: { imported: number; failed: string[] } | null = null;
    if (animationFiles.length > 0) {
      useBenchStore.getState().setActiveTab('animation');
      animOutcome = await this.loadAnimationFiles(animationFiles);
    }

    if (referenceFiles.length > 0) {
      await this.loadReferenceFile(referenceFiles[referenceFiles.length - 1]);
    }

    // Combined summary when both models and animations were dropped together
    if (modelOutcome && animOutcome && (modelOutcome.imported > 0 || animOutcome.imported > 0)) {
      const parts: string[] = [];
      if (modelOutcome.imported > 0) {
        parts.push(`${modelOutcome.imported} model${modelOutcome.imported === 1 ? '' : 's'}`);
      }
      if (animOutcome.imported > 0) {
        parts.push(`${animOutcome.imported} animation${animOutcome.imported === 1 ? '' : 's'}`);
      }
      const failedCount = modelOutcome.failed.length + animOutcome.failed.length;
      const suffix = failedCount > 0 ? ` (${failedCount} failed)` : '';
      useBenchStore.getState().setLibraryNotice(`Imported ${parts.join(' and ')}${suffix}.`);
    }
  }

  // ---- Reference Media ----
  configureReference(patch: ReferenceMediaPatch): void {
    void this.executor?.execute('reference.configure', patch, { source: 'human' });
  }

  clearReference(): void {
    void this.executor?.execute('reference.clear', {}, { source: 'human' });
  }

  toggleReferenceVisible(): void {
    const current = useBenchStore.getState().referenceMedia;
    if (!current) return;
    void this.executor?.execute('reference.configure', { visible: !current.visible }, { source: 'human' });
  }

  // ---- Models & Library ----
  async loadSample(): Promise<void> {
    await this.executor?.execute('model.load', { source: 'sample' }, { source: 'human' });
  }

  unloadModel(): void {
    void this.executor?.execute('model.unload', { resetView: true }, { source: 'human' });
  }

  selectModel(modelId: string): void {
    void this.executor?.execute('model.select', { modelId, instant: false }, { source: 'human' });
  }

  removeModel(modelId?: string, all = false): void {
    void this.executor?.execute(
      'model.remove',
      { ...(modelId ? { modelId } : {}), all },
      { source: 'human' },
    );
  }

  renameModel(modelId: string, name: string): void {
    void this.executor?.execute('model.rename', { modelId, name }, { source: 'human' });
  }

  openModelInfo(modelId: string): void {
    useBenchStore.getState().setInfoModelId(modelId);
  }

  async openModelRepair(modelId?: string): Promise<void> {
    const store = useBenchStore.getState();
    if (modelId && store.activeModelId !== modelId) {
      const res = await this.executor?.execute(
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
    if (window.innerWidth < 768) {
      nextStore.setSheetOpen(false);
    }
  }

  closeRepairPanel(): void {
    this.engine?.setRepairPreview(null);
    const store = useBenchStore.getState();
    store.setRepairPreviewActive(false);
    store.setRepairPanelOpen(false);
  }

  dismissImportCheck(): void {
    const store = useBenchStore.getState();
    if (store.model) {
      store.setImportCheckDismissedId(store.model.id);
    }
  }

  previewRepairPatch(patch: VrmRepairPatch | null): void {
    if (!this.engine) return;
    const active = this.engine.setRepairPreview(patch);
    useBenchStore.getState().setRepairPreviewActive(active);
  }

  private downloadBinaryFile(bytes: Uint8Array, fileName: string, mime = 'model/gltf-binary'): void {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  async exportFixedVrm(patch: VrmRepairPatch): Promise<void> {
    if (!this.executor) throw new Error('Engine is not ready.');
    const patched = await this.executor.buildPatchedActiveModel(patch);
    this.downloadBinaryFile(patched.bytes, patched.fileName);
    useBenchStore.getState().setLibraryNotice(`Exported "${patched.fileName}".`);
  }

  async saveFixedCopy(patch: VrmRepairPatch): Promise<void> {
    if (!this.executor) throw new Error('Engine is not ready.');
    const res = await this.executor.execute(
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
    if (!res.ok) throw new Error(res.error.message);
    useBenchStore.getState().setRepairPanelOpen(false);
  }

  focusFeet(view: 'side' | 'front'): void {
    this.engine?.focusFeetOrtho(view, false);
  }

  async clearStorage(): Promise<void> {
    await this.executor?.execute('library.clear', { target: 'all' }, { source: 'human' });
    await clearCachedSamples();
    useBenchStore.getState().setSampleCached(false);
  }

  openLibrary(): void {
    const store = useBenchStore.getState();
    store.setActiveTab('model');
    store.setSheetOpen(true);
    store.setDesktopPanelOpen(true);
  }

  // ---- Look Parameters & Presets ----
  setParameters(values: Record<string, number | boolean>): void {
    void this.executor?.execute('parameters.set', { values }, { source: 'human' });
  }

  resetParameters(options?: { section?: LookParameterSection; ids?: string[] }): void {
    void this.executor?.execute('parameters.reset', options ?? {}, { source: 'human' });
  }

  savePreset(name: string): void {
    void this.executor?.execute('preset.save', { name, onlyChanged: true }, { source: 'human' });
  }

  applyPreset(presetId: string): void {
    void this.executor?.execute('preset.apply', { presetId }, { source: 'human' });
  }

  renamePreset(presetId: string, name: string): void {
    void this.executor?.execute('preset.rename', { presetId, name }, { source: 'human' });
  }

  deletePreset(presetId: string): void {
    void this.executor?.execute('preset.delete', { presetId }, { source: 'human' });
  }

  importPreset(preset: {
    format?: 'vrm-playground-preset';
    version?: string;
    name: string;
    values: Record<string, number | boolean>;
  }): void {
    void this.executor?.execute('preset.import', { preset }, { source: 'human' });
  }

  // ---- Wardrobe ----
  setWardrobeTargetsVisible(targetIds: string[], visible: boolean): void {
    if (targetIds.length === 0) return;
    void this.executor?.execute('wardrobe.set', { itemIds: targetIds, visible }, { source: 'human' });
  }

  soloWardrobeTargets(targetIds: string[] | null): void {
    void this.executor?.execute(
      'wardrobe.solo',
      targetIds && targetIds.length > 0 ? { itemIds: targetIds } : { itemIds: null },
      { source: 'human' },
    );
  }

  focusWardrobeTargets(targetIds: string[]): void {
    if (targetIds.length === 0) return;
    void this.executor?.execute('wardrobe.focus', { itemIds: targetIds }, { source: 'human' });
  }

  hoverWardrobeTarget(targetId: string | null): void {
    this.engine?.setWardrobeHover(targetId);
  }

  undoWardrobe(): void {
    void this.executor?.execute('wardrobe.undo', {}, { source: 'human' });
  }

  resetWardrobe(): void {
    void this.executor?.execute('wardrobe.reset', {}, { source: 'human' });
  }

  toggleWardrobePickMode(): void {
    const store = useBenchStore.getState();
    const next = !store.wardrobePickMode;
    store.setWardrobePickMode(next);
    if (next && window.innerWidth < 768) {
      store.setSheetOpen(false);
    }
  }

  exitWardrobePickMode(): void {
    useBenchStore.getState().setWardrobePickMode(false);
  }

  setWardrobePickLevel(level: WardrobePickLevel): void {
    useBenchStore.getState().setWardrobePickLevel(level);
  }

  toggleWardrobeMultiSelect(): void {
    const store = useBenchStore.getState();
    store.setWardrobeMultiSelect(!store.wardrobeMultiSelect);
  }

  clearWardrobeSelection(): void {
    useBenchStore.getState().setWardrobeSelectedIds([]);
  }

  hideSelectedWardrobe(): void {
    const store = useBenchStore.getState();
    const ids = store.wardrobeSelectedIds;
    if (ids.length === 0) return;
    const anyVisible = ids.some((id) => {
      const g = store.wardrobe.groups.find((gr) => gr.id === id);
      if (g) return g.visibility !== 'hidden';
      const it = store.wardrobe.items.find((i) => i.id === id);
      if (it) return it.visible;
      return !store.wardrobe.hiddenPieces.some((p) => p.id === id);
    });
    void this.executor?.execute('wardrobe.set', { itemIds: ids, visible: !anyVisible }, { source: 'human' });
    if (anyVisible) {
      store.setWardrobeSelectedIds([]);
    }
  }

  soloSelectedWardrobe(): void {
    const store = useBenchStore.getState();
    const ids = store.wardrobeSelectedIds;
    if (ids.length === 0) return;
    const soloIds = store.wardrobe.soloIds;
    const isSoloingThis =
      Boolean(soloIds) &&
      soloIds!.length === ids.length &&
      ids.every((id) => soloIds!.includes(id));
    void this.executor?.execute(
      'wardrobe.solo',
      { itemIds: isSoloingThis ? null : ids },
      { source: 'human' },
    );
  }

  async saveStrippedVrm(): Promise<void> {
    if (!this.executor) throw new Error('Engine is not ready.');
    const res = await this.executor.execute('wardrobe.stripVrm', { mode: 'saveCopy' }, { source: 'human' });
    if (!res.ok) throw new Error(res.error.message);
  }

  async exportStrippedVrm(): Promise<void> {
    if (!this.executor) throw new Error('Engine is not ready.');
    const stripped = await this.executor.buildStrippedActiveVrm({ pruneOrphanSpringBones: true });
    this.downloadBinaryFile(stripped.bytes, stripped.fileName);
    useBenchStore.getState().setLookNotice(`Exported "${stripped.fileName}".`);
  }

  async extractWardrobeGlb(targetIds?: string[]): Promise<void> {
    if (!this.executor) throw new Error('Engine is not ready.');
    const extracted = await this.executor.buildExtractedGlb(
      targetIds && targetIds.length > 0
        ? { scope: 'selection', itemIds: targetIds }
        : { scope: 'visible' },
    );
    this.downloadBinaryFile(extracted.bytes, extracted.fileName);
    useBenchStore
      .getState()
      .setLookNotice(
        `Extracted "${extracted.fileName}" (${extracted.summary.rigged ? 'rigged' : 'rigid'}).`,
      );
  }

  async extractSelectedWardrobeGlb(): Promise<void> {
    const ids = useBenchStore.getState().wardrobeSelectedIds;
    if (ids.length === 0) return;
    await this.extractWardrobeGlb(ids);
  }

  // ---- Animations & Retarget ----
  renameAnimation(clipId: string, name: string): void {
    void this.executor?.execute('animation.rename', { clipId, name }, { source: 'human' });
  }

  playAnimation(clipId?: string, restart = false): void {
    void this.executor?.execute(
      'animation.play',
      { ...(clipId ? { clipId } : {}), restart },
      { source: 'human' },
    );
  }

  pauseAnimation(): void {
    void this.executor?.execute('animation.pause', {}, { source: 'human' });
  }

  stopAnimation(): void {
    void this.executor?.execute('animation.stop', { clearLayers: true }, { source: 'human' });
  }

  scrubAnimation(timeSec: number): void {
    void this.executor?.execute('animation.scrub', { timeSec }, { source: 'human' });
  }

  stepAnimation(frames: number): void {
    void this.executor?.execute('animation.step', { frames }, { source: 'human' });
  }

  configureAnimation(opts: { speed?: number; loop?: boolean }): void {
    void this.executor?.execute('animation.configure', opts, { source: 'human' });
  }

  crossfadeAnimation(clipId: string): void {
    void this.executor?.execute('animation.crossfade', { clipId, durationSec: 0.35 }, { source: 'human' });
  }

  layerAnimation(clipId: string, opts: { enabled: boolean; weight: number; additive: boolean }): void {
    void this.executor?.execute(
      'animation.layer',
      { clipId, enabled: opts.enabled, weight: opts.weight, additive: opts.additive },
      { source: 'human' },
    );
  }

  unloadAnimation(clipId?: string, all = false): void {
    void this.executor?.execute(
      'animation.unload',
      { ...(clipId ? { clipId } : {}), all },
      { source: 'human' },
    );
  }

  async refreshClipDiagnostics(clipId: string): Promise<void> {
    const res = await this.executor?.execute(
      'animation.analyze',
      { clipId, evaluateRaw: false },
      { source: 'human' },
    );
    if (res?.ok) {
      this.retargetDiagnostics.set(res.data as ClipDiagnosticsReport);
    }
  }

  async refreshRetargetSummary(clipId: string): Promise<void> {
    const [summaryRes, diagRes] = await Promise.all([
      this.executor?.execute('animation.retargetGet', { clipId }, { source: 'human' }),
      this.executor?.execute('animation.analyze', { clipId, evaluateRaw: false }, { source: 'human' }),
    ]);
    if (summaryRes) {
      if (summaryRes.ok) {
        this.retargetSummary.set(summaryRes.data as AnimationRetargetSummary);
        this.retargetError.set(null);
      } else {
        this.retargetError.set(summaryRes.error.message);
      }
    }
    if (diagRes?.ok) {
      this.retargetDiagnostics.set(diagRes.data as ClipDiagnosticsReport);
    }
  }

  openRetarget(clipId: string): void {
    useBenchStore.getState().setRetargetClipId(clipId);
    this.retargetError.set(null);
    void this.refreshRetargetSummary(clipId);
  }

  updateRetargetConfig(clipId: string, patch: Partial<RetargetConfig>): void {
    void this.executor
      ?.execute(
        'animation.retargetSet',
        { clipId, config: patch, reset: false, autoPolish: false },
        { source: 'human' },
      )
      .then((res) => {
        if (!res) return;
        if (res.ok) {
          const payload = res.data as { retarget?: AnimationRetargetSummary };
          if (payload.retarget) this.retargetSummary.set(payload.retarget);
          this.retargetError.set(null);
          void this.refreshClipDiagnostics(clipId);
        } else {
          this.retargetError.set(res.error.message);
        }
      });
  }

  autoPolish(clipId: string): void {
    void this.executor
      ?.execute('animation.retargetSet', { clipId, autoPolish: true, reset: false }, { source: 'human' })
      .then((res) => {
        if (!res) return;
        if (res.ok) {
          const payload = res.data as {
            retarget?: AnimationRetargetSummary;
            diagnostics?: ClipDiagnosticsReport;
          };
          if (payload.retarget) this.retargetSummary.set(payload.retarget);
          if (payload.diagnostics) this.retargetDiagnostics.set(payload.diagnostics);
          else void this.refreshClipDiagnostics(clipId);
          this.retargetError.set(null);
        } else {
          this.retargetError.set(res.error.message);
        }
      });
  }

  resetRetargetConfig(clipId: string): void {
    void this.executor
      ?.execute('animation.retargetSet', { clipId, reset: true, autoPolish: false }, { source: 'human' })
      .then((res) => {
        if (!res) return;
        if (res.ok) {
          const payload = res.data as { retarget?: AnimationRetargetSummary };
          if (payload.retarget) this.retargetSummary.set(payload.retarget);
          this.retargetError.set(null);
          void this.refreshClipDiagnostics(clipId);
        } else {
          this.retargetError.set(res.error.message);
        }
      });
  }

  exportVrma(clipId: string, options?: RetargetExportOptions): void {
    void this.executor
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
        const payload = res.data as { fileName: string; base64: string };
        try {
          const binary = atob(payload.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          this.downloadBinaryFile(bytes, payload.fileName, 'application/octet-stream');
        } catch {
          useBenchStore.getState().setAnimationError('Could not save .vrma file.');
        }
      });
  }

  // ---- Pose Telemetry & Sculpt ----
  async refreshPoseTelemetry(): Promise<void> {
    const res = await this.executor?.execute(
      'scene.getPose',
      { includeAllBones: this.poseIncludeAllBones() },
      { source: 'human' },
    );
    if (!res) return;
    if (res.ok) {
      this.poseTelemetry.set(res.data as PoseTelemetry);
      this.poseError.set(null);
    } else {
      this.poseTelemetry.set(null);
      this.poseError.set(res.error.message);
    }
  }

  togglePoseCard(): void {
    const store = useBenchStore.getState();
    const nextOpen = !store.poseCardOpen;
    store.setPoseCardOpen(nextOpen);
    if (nextOpen) {
      store.setActiveTab('animation');
      store.setDesktopPanelOpen(true);
      if (window.innerWidth < 768) store.setSheetOpen(true);
      void this.refreshPoseTelemetry();
    }
  }

  openSculpt(opts?: {
    timeSec?: number;
    clipId?: string;
    mask?: PoseKeyframeMask;
    createIfMissing?: boolean;
  }): void {
    this.sculptError.set(null);
    const store = useBenchStore.getState();
    store.setRetargetClipId(null);
    store.setRepairPanelOpen(false);
    store.setWardrobePickMode(false);
    store.setSheetOpen(false);
    this.sculptDetailOpen.set(false);
    void this.executor
      ?.execute('pose.sculptStart', { createIfMissing: true, ...(opts ?? {}) }, { source: 'human' })
      .then((res) => {
        if (res && !res.ok) {
          this.sculptError.set(res.error.message);
        }
      });
  }

  sculptConfig(opts: {
    mode?: PoseSculptMode;
    gizmoMode?: PoseSculptGizmoMode;
    gizmoSpace?: PoseSculptGizmoSpace;
    selectedHandle?: PbikHandleId | null;
    selectedBone?: VrmHumanBoneName | null;
    mask?: PoseKeyframeMask;
    pins?: Partial<PbikPinMap>;
    aids?: Partial<PoseSculptAids>;
    timeSec?: number;
  }): void {
    void this.executor?.execute('pose.sculptConfig', opts, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptIkSolve(opts: {
    effectors?: Partial<Record<PbikEffectorId, PbikEffectorTarget>>;
    activeEffector?: PbikEffectorId | null;
    poleTargets?: Partial<Record<PbikPoleId, [number, number, number]>>;
    pins?: Partial<PbikPinMap>;
    aids?: Partial<PoseSculptAids>;
    pushUndo?: boolean;
  }): void {
    void this.executor?.execute('pose.sculptIkSolve', opts, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptUndo(): void {
    void this.executor?.execute('pose.sculptUndo', {}, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptRedo(): void {
    void this.executor?.execute('pose.sculptRedo', {}, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptCreateClip(opts?: { name?: string; durationSec?: number; fps?: number }): void {
    void this.executor?.execute('pose.sculptCreateClip', opts ?? {}, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptDeleteKeyframe(keyframeId: string): void {
    void this.executor
      ?.execute('pose.sculptDeleteKeyframe', { keyframeId }, { source: 'human' })
      .then((res) => {
        if (res && !res.ok) this.sculptError.set(res.error.message);
        else this.sculptError.set(null);
      });
  }

  sculptSetBones(opts: {
    bones?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    handPreset?: { hand: 'left' | 'right' | 'both'; preset: ActiveHandPresetId; strength?: number };
    sculptPreset?: PoseSculptPresetId;
    mask?: PoseKeyframeMask;
  }): void {
    void this.executor?.execute('pose.sculptSet', opts, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptMirror(direction: 'leftToRight' | 'rightToLeft'): void {
    void this.executor?.execute('pose.sculptMirror', { direction }, { source: 'human' }).then((res) => {
      if (res && !res.ok) this.sculptError.set(res.error.message);
      else this.sculptError.set(null);
    });
  }

  sculptReset(bones?: VrmHumanBoneName[]): void {
    void this.executor
      ?.execute('pose.sculptReset', bones ? { bones } : {}, { source: 'human' })
      .then((res) => {
        if (res && !res.ok) this.sculptError.set(res.error.message);
        else this.sculptError.set(null);
      });
  }

  sculptStamp(opts: {
    id?: string;
    startSec: number;
    endSec: number;
    fadeInSec: number;
    fadeOutSec: number;
    mask: PoseKeyframeMask;
    label?: string;
    exitAfterStamp?: boolean;
  }): void {
    void this.executor?.execute('pose.sculptStamp', opts, { source: 'human' }).then((res) => {
      if (!res) return;
      if (res.ok) {
        this.sculptError.set(null);
        const payload = res.data as { retarget?: AnimationRetargetSummary };
        if (payload.retarget && useBenchStore.getState().retargetClipId === payload.retarget.clipId) {
          this.retargetSummary.set(payload.retarget);
        }
      } else {
        this.sculptError.set(res.error.message);
      }
    });
  }

  closeSculpt(): void {
    useBenchStore.getState().setSculptModalOpen(false);
    this.sculptDetailOpen.set(false);
    this.sculptError.set(null);
    void this.executor?.execute('pose.sculptExit', { restoreFrame: true }, { source: 'human' });
  }

  // ---- Camera, Inspect & Viewport ----
  resetScene(): void {
    void this.executor?.execute('scene.reset', { instant: false }, { source: 'human' });
  }

  frameAvatar(): void {
    void this.executor?.execute('camera.frame', { instant: false, keepAngle: true }, { source: 'human' });
  }

  setCameraPreset(preset: CameraPreset): void {
    void this.executor?.execute('camera.preset', { preset, instant: false }, { source: 'human' });
  }

  cycleCameraAngle(): void {
    const cycle: CameraPreset[] = ['perspective', 'front', 'side', 'top', 'face'];
    const current = useBenchStore.getState().cameraPreset;
    const idx = current === 'custom' ? -1 : cycle.indexOf(current);
    const next = cycle[(idx + 1) % cycle.length];
    this.setCameraPreset(next);
  }

  setCameraProjection(projection: CameraProjection): void {
    void this.executor?.execute('camera.set', { projection, instant: true }, { source: 'human' });
  }

  toggleProjection(): void {
    const current = useBenchStore.getState().cameraProjection;
    const next: CameraProjection = current === 'orthographic' ? 'perspective' : 'orthographic';
    this.setCameraProjection(next);
  }

  updateInspect(patch: Partial<InspectSettings>): void {
    void this.executor?.execute('scene.setInspectSettings', patch, { source: 'human' });
  }

  toggleWireframe(): void {
    const current = useBenchStore.getState().inspect.wireframe;
    this.updateInspect({ wireframe: !current });
  }

  async captureCanvas(): Promise<boolean> {
    const store = useBenchStore.getState();
    const res = await this.executor?.execute(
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
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const rawName = (store.model?.title || 'vrm-canvas')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
      this.downloadBinaryFile(bytes, `${rawName || 'vrm-canvas'}-capture.png`, shot.mimeType);
      return true;
    } catch {
      return false;
    }
  }

  cycleModel(direction: -1 | 1): void {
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
      this.selectModel(target.id);
    }
  }

  setDprPreset(preset: DprPreset): void {
    useBenchStore.getState().setDprPreset(preset);
    this.engine?.setDprPreset(preset);
  }

  dismissError(): void {
    useBenchStore.getState().setLoadStatus({ phase: 'idle' });
  }

  // ---- Bridge / AI Connect ----
  submitPairingCode(code: string): void {
    this.bridge?.submitPairingCode(code);
  }

  recheckLocalBridge(): Promise<boolean> {
    return this.bridge?.recheckLocalBridge() ?? Promise.resolve(false);
  }

  regenerateCloudSession(): void {
    this.bridge?.regenerateCloudSession();
  }

  // ---- Command Palette Actions ----
  readonly paletteActions = computed<PaletteAction[]>(() => {
    const model = this.state.model();
    const models = this.state.models();
    const activeModelId = this.state.activeModelId();
    const animation = this.state.animation();
    const referenceMedia = this.state.referenceMedia();
    const inspect = this.state.inspect();
    const look = this.state.look();
    const wardrobePickMode = this.state.wardrobePickMode();
    const theme = this.state.theme();
    const desktopPanelOpen = this.state.desktopPanelOpen();
    const showFps = this.state.showFps();

    const items: PaletteAction[] = [
      {
        id: 'open-model',
        label: 'Open model',
        group: 'Model',
        keywords: 'import load vrm file',
        run: () => this.openFilePicker(),
      },
      {
        id: 'load-sample',
        label: 'Load sample',
        group: 'Model',
        keywords: 'demo sample vrm',
        run: () => void this.loadSample(),
      },
      {
        id: 'open-animation',
        label: 'Open animation',
        group: 'Animation',
        keywords: 'import vrma fbx glb json mixamo',
        run: () => this.openAnimationPicker(),
      },
      {
        id: 'attach-reference',
        label: 'Attach reference video or image',
        group: 'Reference',
        keywords: 'reference video image overlay ghost pip split pose compare',
        run: () => this.openReferencePicker(),
      },
    ];

    if (model) {
      items.push({
        id: 'check-fix-model',
        label: 'Check & fix active model',
        group: 'Model',
        keywords: 'health diagnose repair floor feet origin scale export fixed vrm',
        run: () => void this.openModelRepair(),
      });
    }

    if (referenceMedia) {
      items.push(
        {
          id: 'toggle-reference',
          label: referenceMedia.visible ? 'Hide reference media' : 'Show reference media',
          group: 'Reference',
          keywords: 'reference overlay hide show',
          run: () => this.toggleReferenceVisible(),
        },
        {
          id: 'cycle-reference-mode',
          label: 'Switch reference mode (Split / PiP / Ghost)',
          group: 'Reference',
          keywords: 'split pip ghost overlay reference',
          run: () => {
            const order: ReferenceMediaMode[] = ['split', 'pip', 'ghost'];
            const next = order[(order.indexOf(referenceMedia.mode) + 1) % order.length];
            this.configureReference({ mode: next, visible: true });
          },
        },
        {
          id: 'clear-reference',
          label: 'Remove reference media',
          group: 'Reference',
          keywords: 'clear close remove reference video image',
          run: () => this.clearReference(),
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
        run: () => this.frameAvatar(),
      });
    }

    items.push(
      {
        id: 'reset-view',
        label: 'Reset view',
        group: 'View',
        shortcut: 'R',
        keywords: 'camera origin avatar',
        run: () => this.resetScene(),
      },
      {
        id: 'camera-front',
        label: 'Camera: Front (Ortho)',
        group: 'View',
        keywords: 'front orthographic preset camera',
        run: () => this.setCameraPreset('front'),
      },
      {
        id: 'camera-side',
        label: 'Camera: Side (Ortho)',
        group: 'View',
        keywords: 'side profile orthographic preset camera',
        run: () => this.setCameraPreset('side'),
      },
      {
        id: 'camera-top',
        label: 'Camera: Top (Ortho)',
        group: 'View',
        keywords: 'top overhead orthographic preset camera',
        run: () => this.setCameraPreset('top'),
      },
      {
        id: 'camera-perspective',
        label: 'Camera: 3/4 Perspective',
        group: 'View',
        keywords: 'perspective 3/4 preset camera',
        run: () => this.setCameraPreset('perspective'),
      },
      {
        id: 'camera-face',
        label: 'Camera: Face close-up',
        group: 'View',
        keywords: 'face head portrait close-up preset camera',
        run: () => this.setCameraPreset('face'),
      },
    );

    if (inspect.canvasMode === 'inspect') {
      items.push({
        id: 'toggle-wireframe',
        label: inspect.wireframe ? 'Wireframe: Turn off' : 'Wireframe: Show mesh & joints',
        group: 'View',
        keywords: 'wireframe mesh joints skeleton shoulders fingers skirts',
        run: () => this.toggleWireframe(),
      });
    }

    items.push(
      {
        id: 'capture-canvas',
        label: 'Capture clean canvas PNG',
        group: 'View',
        keywords: 'capture screenshot save png image canvas',
        run: () => void this.captureCanvas(),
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
          this.updateInspect({
            canvasMode: inspect.canvasMode === 'inspect' ? 'studio' : 'inspect',
          }),
      },
    );

    if (model && animation.activeClipId) {
      items.push(
        {
          id: 'play-pause',
          label: animation.playing ? 'Pause animation' : 'Play animation',
          group: 'Playback',
          shortcut: 'Space',
          run: () => (animation.playing ? this.pauseAnimation() : this.playAnimation()),
        },
        {
          id: 'step-back',
          label: 'Previous frame',
          group: 'Playback',
          shortcut: '←',
          run: () => this.stepAnimation(-1),
        },
        {
          id: 'step-forward',
          label: 'Next frame',
          group: 'Playback',
          shortcut: '→',
          run: () => this.stepAnimation(1),
        },
        {
          id: 'toggle-loop',
          label: animation.loop ? 'Disable loop' : 'Enable loop',
          group: 'Playback',
          shortcut: 'L',
          run: () => this.configureAnimation({ loop: !animation.loop }),
        },
        {
          id: 'stop-animation',
          label: 'Stop animation (Rest pose)',
          group: 'Playback',
          shortcut: 'S',
          keywords: 'none clear rest pose',
          run: () => this.stopAnimation(),
        },
      );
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
        run: () => this.openRetarget(activeClip.id),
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
        run: () => this.exportVrma(activeClip.id),
      });
    }

    for (const item of models) {
      if (item.id === activeModelId) continue;
      items.push({
        id: `select-model-${item.id}`,
        label: `Switch to ${item.name}`,
        group: 'Models',
        keywords: item.fileName,
        run: () => this.selectModel(item.id),
      });
    }

    if (model) {
      items.push(
        {
          id: 'model-info',
          label: 'Model information',
          group: 'Model',
          keywords: 'metadata author license copyright version vrm',
          run: () => this.openModelInfo(model.id),
        },
        {
          id: 'deselect-model',
          label: 'Deselect model',
          group: 'Model',
          keywords: 'clear empty unload',
          run: () => this.unloadModel(),
        },
      );
    }

    if (look.changedCount > 0) {
      items.push({
        id: 'reset-look',
        label: 'Reset all look parameters',
        group: 'Look',
        keywords: 'expressions spring bones materials lighting wardrobe defaults',
        run: () => this.resetParameters(),
      });
    }

    if (model) {
      items.push(
        {
          id: 'wardrobe-pick-mode',
          label: wardrobePickMode ? 'Wardrobe: Exit pick mode' : 'Wardrobe: Pick piece on avatar',
          group: 'Look',
          keywords: 'wardrobe pick clothes garment hair mesh hide strip extract glb',
          run: () => this.toggleWardrobePickMode(),
        },
        {
          id: 'pose-telemetry',
          label: 'Pose telemetry',
          group: 'Animations',
          keywords: 'pose bones mouth hand palm feet clearance inspect',
          run: () => this.togglePoseCard(),
        },
      );
    }

    for (const clip of animation.clips) {
      if (clip.id === animation.activeClipId) continue;
      if (model && clip.compatible === false) continue;
      items.push({
        id: `play-clip-${clip.id}`,
        label: `Play ${clip.name}`,
        group: 'Animations',
        keywords: clip.fileName,
        run: () => this.playAnimation(clip.id, false),
      });
    }

    items.push(
      {
        id: 'toggle-theme',
        label: theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode',
        group: 'Interface',
        keywords: 'theme charcoal appearance',
        run: () => useBenchStore.getState().toggleTheme(),
      },
      {
        id: 'toggle-sidebar',
        label: desktopPanelOpen ? 'Hide sidebar' : 'Show sidebar',
        group: 'Interface',
        shortcut: 'B',
        keywords: 'panel controls',
        run: () => useBenchStore.getState().setDesktopPanelOpen(!desktopPanelOpen),
      },
      {
        id: 'toggle-fps',
        label: showFps ? 'Hide FPS' : 'Show FPS',
        group: 'Interface',
        keywords: 'performance frames',
        run: () => useBenchStore.getState().toggleFps(),
      },
      {
        id: 'open-shortcuts',
        label: 'Keyboard shortcuts',
        group: 'Interface',
        shortcut: '?',
        keywords: 'keys hotkeys help',
        run: () => useBenchStore.getState().setShortcutsOpen(true),
      },
    );

    return items;
  });

  // ---- Desktop Keyboard Shortcuts ----
  private handleGlobalKeyDown(e: KeyboardEvent): void {
    if (window.innerWidth < 768) return;

    const target = e.target as HTMLElement | null;
    const inEditable =
      Boolean(target) &&
      (target!.tagName === 'INPUT' ||
        target!.tagName === 'TEXTAREA' ||
        target!.tagName === 'SELECT' ||
        target!.isContentEditable);

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const store = useBenchStore.getState();
      store.setShortcutsOpen(false);
      store.setPaletteOpen(!store.paletteOpen);
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      const store = useBenchStore.getState();
      store.setDesktopPanelOpen(!store.desktopPanelOpen);
      return;
    }

    if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;

    const store = useBenchStore.getState();
    if (store.poseSculpt.active) {
      return;
    }
    if (
      store.paletteOpen ||
      store.shortcutsOpen ||
      store.infoModelId !== null ||
      store.retargetClipId !== null ||
      this.state.connectAiOpen() ||
      this.state.pairModalOpen()
    ) {
      if (e.key === '?' && store.shortcutsOpen) {
        e.preventDefault();
        store.setShortcutsOpen(false);
      }
      return;
    }

    const key = e.key;
    if (key === 'Escape' && store.sceneObjects.selectedObjectId) {
      e.preventDefault();
      this.selectSceneObject(null);
      return;
    }

    if ((key === 'Delete' || key === 'Backspace') && store.sceneObjects.selectedObjectId) {
      const selected = store.sceneObjects.objects.find(
        (o) => o.id === store.sceneObjects.selectedObjectId,
      );
      if (selected && !selected.locked) {
        e.preventDefault();
        this.removeSceneObject(selected.id);
        return;
      }
    }

    if (key === '?') {
      e.preventDefault();
      store.setShortcutsOpen(true);
      return;
    }

    if (key === ' ') {
      if (store.model && store.animation.activeClipId) {
        e.preventDefault();
        if (store.animation.playing) this.pauseAnimation();
        else this.playAnimation();
      }
      return;
    }

    if (key === 'ArrowLeft') {
      if (store.model && store.animation.activeClipId) {
        e.preventDefault();
        this.stepAnimation(e.shiftKey ? -5 : -1);
      }
      return;
    }

    if (key === 'ArrowRight') {
      if (store.model && store.animation.activeClipId) {
        e.preventDefault();
        this.stepAnimation(e.shiftKey ? 5 : 1);
      }
      return;
    }

    const lower = key.toLowerCase();
    if (lower === 's') {
      if (store.model && (store.animation.activeClipId || store.animation.layers.length > 0)) {
        e.preventDefault();
        this.stopAnimation();
      }
      return;
    }
    if (lower === 'l') {
      if (store.model && store.animation.activeClipId) {
        e.preventDefault();
        this.configureAnimation({ loop: !store.animation.loop });
      }
      return;
    }
    if (lower === 'f') {
      e.preventDefault();
      this.frameAvatar();
      return;
    }
    if (lower === 'r' || key === '0') {
      e.preventDefault();
      this.resetScene();
      return;
    }
    if (lower === 'b') {
      e.preventDefault();
      store.setDesktopPanelOpen(!store.desktopPanelOpen);
      return;
    }
    if (key === '[') {
      e.preventDefault();
      this.cycleModel(-1);
      return;
    }
    if (key === ']') {
      e.preventDefault();
      this.cycleModel(1);
      return;
    }
    if (key >= '1' && key <= '9') {
      const idx = Number(key) - 1;
      const chosen = store.models[idx];
      if (chosen && chosen.id !== store.activeModelId) {
        e.preventDefault();
        this.selectModel(chosen.id);
      }
    }
  }
}
