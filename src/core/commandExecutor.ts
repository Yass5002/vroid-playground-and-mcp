import type { VrmBenchEngine } from '../engine/VrmBenchEngine';
import {
  COMMAND_CONTRACT_VERSION,
  errorResult,
  isCommandName,
  normalizeHandPresetInput,
  okResult,
  parseCommandInput,
  type CommandInputMap,
  type CommandName,
  type CommandResult,
} from './commands';
import {
  clearStoredAnimations,
  clearStoredModels,
  clearStoredPresets,
  computeBytesHash,
  computeJsonHash,
  deleteStoredAnimation,
  deleteStoredModel,
  deleteStoredPreset,
  findStoredAnimationByHash,
  findStoredModelByHash,
  getLastSessionSelection,
  getStoredModelRecord,
  getStoredSceneAsset,
  listStoredAnimations,
  listStoredModelsMeta,
  listStoredPresets,
  loadSessionSceneProject,
  putStoredAnimation,
  putStoredModel,
  putStoredPreset,
  putStoredSceneAsset,
  renameStoredAnimation,
  renameStoredModel,
  renameStoredPreset,
  saveSessionSceneProject,
  setLastSessionAnimationId,
  setLastSessionModelId,
  toModelLibraryItems,
  updateStoredAnimationRetargetConfig,
  updateStoredModelDetails,
} from './libraryStorage';
import {
  parseSceneProjectDocument,
  type SceneObjectSummary,
  type Vec3Tuple,
} from './sceneObjects';
import { RetargetPipelineError } from './retarget/types';
import {
  extractFileNameFromUrl,
  fetchSampleWithProgress,
  getCachedSample,
  putCachedSample,
} from './sampleCache';
import { useBenchStore } from './store';
import type {
  AvatarTransform,
  LoadedModelInfo,
  ModelHealthReport,
  ModelHealthSummary,
  ParameterPresetRecord,
  ReferenceMediaState,
  ReferenceMediaSummary,
  SceneState,
  ScreenshotResult,
  VrmRepairPatch,
} from './types';
import {
  buildPatchedVrmFileName,
  isVrmRepairPatchNoop,
  patchVrmBinary,
  type VrmPatchSummary,
} from './vrmRepair';
import {
  buildExtractedGlbFileName,
  buildStrippedVrmFileName,
  extractGlbBinary,
  stripVrmBinary,
  type ExtractGlbSummary,
  type StripVrmSummary,
} from './vrmWardrobeBinary';

function toHealthSummary(report?: ModelHealthReport | null): ModelHealthSummary | undefined {
  if (!report) return undefined;
  return {
    problemCount: report.problemCount,
    fixableCount: report.fixableCount,
    soleMinYM: report.soleMinYM,
  };
}

function toReferenceSummary(media: ReferenceMediaState | null): ReferenceMediaSummary | null {
  if (!media) return null;
  return {
    kind: media.kind,
    name: media.name,
    durationSec: media.durationSec,
    naturalWidth: media.naturalWidth,
    naturalHeight: media.naturalHeight,
    visible: media.visible,
    mode: media.mode,
    opacity: media.opacity,
    pipCorner: media.pipCorner,
    pipScale: media.pipScale,
    pipHeightRatio: media.pipHeightRatio,
    pipX: media.pipX,
    pipY: media.pipY,
    pipOpacity: media.pipOpacity,
    zoom: media.zoom,
    panX: media.panX,
    panY: media.panY,
    mirror: media.mirror,
    syncEnabled: media.syncEnabled,
    offsetSec: media.offsetSec,
    muted: media.muted,
    currentTimeSec: media.currentTimeSec,
  };
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function makeRecordId(prefix: 'model' | 'clip' | 'preset'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function yieldPaintFrame(): Promise<void> {
  if (typeof requestAnimationFrame === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, 60);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    });
  });
}

export class BenchCommandExecutor {
  private readonly getEngine: () => VrmBenchEngine | null;
  private hydrated = false;
  private activeRawBuffer: { modelId: string; buffer: ArrayBuffer } | null = null;

  constructor(getEngine: () => VrmBenchEngine | null) {
    this.getEngine = getEngine;
  }

  private async resolveRawModelBuffer(modelId: string): Promise<ArrayBuffer | null> {
    if (this.activeRawBuffer && this.activeRawBuffer.modelId === modelId) {
      return this.activeRawBuffer.buffer.slice(0);
    }
    const stored = await getStoredModelRecord(modelId);
    if (stored?.buffer) {
      this.activeRawBuffer = { modelId, buffer: stored.buffer.slice(0) };
      return stored.buffer.slice(0);
    }
    return null;
  }

  public async buildPatchedActiveModel(patch: VrmRepairPatch): Promise<{
    fileName: string;
    bytes: Uint8Array;
    summary: VrmPatchSummary;
    sourceModel: LoadedModelInfo;
  }> {
    const engine = this.getEngine();
    const active = engine?.getLoadedModelInfo() ?? null;
    if (!engine || !active) {
      throw new Error('NO_MODEL_LOADED');
    }
    if (isVrmRepairPatchNoop(patch)) {
      throw new Error('No repair changes to apply.');
    }
    const rawBuffer = await this.resolveRawModelBuffer(active.id);
    if (!rawBuffer) {
      throw new Error('Original .vrm file bytes are unavailable for this model.');
    }
    const patched = patchVrmBinary(rawBuffer, patch);
    return {
      fileName: buildPatchedVrmFileName(active.fileName),
      bytes: new Uint8Array(patched.buffer),
      summary: patched.summary,
      sourceModel: active,
    };
  }

  public async buildStrippedActiveVrm(options?: {
    name?: string;
    pruneOrphanSpringBones?: boolean;
  }): Promise<{
    fileName: string;
    bytes: Uint8Array;
    summary: StripVrmSummary;
    sourceModel: LoadedModelInfo;
  }> {
    const engine = this.getEngine();
    const active = engine?.getLoadedModelInfo() ?? null;
    if (!engine || !active) {
      throw new Error('NO_MODEL_LOADED');
    }
    const rawBuffer = await this.resolveRawModelBuffer(active.id);
    if (!rawBuffer) {
      throw new Error('Original .vrm file bytes are unavailable for this model.');
    }
    const { specs } = engine.buildWardrobeKeepSpecs('visible');
    if (specs.length === 0) {
      throw new Error('Cannot strip all geometry from a VRM. Keep at least one visible piece.');
    }
    const result = stripVrmBinary(rawBuffer, {
      keepPrimitives: specs,
      pruneOrphanSpringBones: options?.pruneOrphanSpringBones ?? true,
    });
    return {
      fileName: buildStrippedVrmFileName(active.fileName, options?.name),
      bytes: new Uint8Array(result.buffer),
      summary: result.summary,
      sourceModel: active,
    };
  }

  public async buildExtractedGlb(options: {
    scope: 'item' | 'selection' | 'visible';
    itemId?: string;
    itemIds?: string[];
    name?: string;
  }): Promise<{
    fileName: string;
    bytes: Uint8Array;
    summary: ExtractGlbSummary;
    sourceModel: LoadedModelInfo;
  }> {
    const engine = this.getEngine();
    const active = engine?.getLoadedModelInfo() ?? null;
    if (!engine || !active) {
      throw new Error('NO_MODEL_LOADED');
    }
    const rawBuffer = await this.resolveRawModelBuffer(active.id);
    if (!rawBuffer) {
      throw new Error('Original .vrm file bytes are unavailable for this model.');
    }
    const targetIds =
      options.itemIds && options.itemIds.length > 0
        ? options.itemIds
        : options.itemId
          ? [options.itemId]
          : undefined;
    const { specs, itemLabel } = engine.buildWardrobeKeepSpecs(options.scope, targetIds);
    if (specs.length === 0) {
      throw new Error('No visible geometry selected to extract.');
    }
    const result = extractGlbBinary(rawBuffer, { keepPrimitives: specs });
    return {
      fileName: buildExtractedGlbFileName(active.fileName, itemLabel, options.name),
      bytes: new Uint8Array(result.buffer),
      summary: result.summary,
      sourceModel: active,
    };
  }

  public buildSceneState(engine: VrmBenchEngine): SceneState {
    const store = useBenchStore.getState();
    const model = engine.getLoadedModelInfo();
    return {
      contractVersion: COMMAND_CONTRACT_VERSION,
      model,
      activeModelId: model?.id ?? null,
      models: store.models,
      library: store.libraryStats,
      avatar: engine.getAvatarTransform(),
      camera: engine.getCameraState(),
      time: engine.getTimeState(),
      animation: engine.getAnimationState(),
      look: engine.getLookState(),
      wardrobe: engine.getWardrobeState(),
      presets: store.presets,
      reference: toReferenceSummary(store.referenceMedia),
      poseSculpt: engine.getPoseSculptState(),
      sceneObjects: engine.getSceneObjectsState(),
      viewport: engine.getViewportSize(),
      theme: store.theme,
      inspect: engine.getInspectSettings(),
      loadStatus: store.loadStatus,
    };
  }

  private persistSessionScene(engine: VrmBenchEngine): void {
    const state = engine.getSceneObjectsState();
    useBenchStore.getState().setSceneObjects(state);
    if (state.objects.length === 0) {
      saveSessionSceneProject(null);
    } else {
      saveSessionSceneProject(engine.exportSceneProject('Session Scene'));
    }
  }

  private async importSceneProjectIntoEngine(
    engine: VrmBenchEngine,
    rawProject: unknown,
    clearExisting: boolean,
  ): Promise<{ imported: number; skipped: string[] }> {
    const doc = parseSceneProjectDocument(rawProject);
    if (clearExisting) {
      engine.removeSceneObject(undefined, true);
    }
    let imported = 0;
    const skipped: string[] = [];

    for (const entry of doc.objects) {
      try {
        const common = {
          id: entry.id,
          name: entry.name,
          role: entry.role,
          position: entry.position,
          rotationDeg: entry.rotationDeg,
          scale: entry.scale,
          parent: entry.parent,
          locked: entry.locked,
          visible: entry.visible,
          materialMode: entry.materialMode,
          hideStudioFloor: entry.hideStudioFloor,
          colorTint: entry.colorTint,
          assetHash: entry.assetHash,
          fileName: entry.fileName,
          sourceUrl: entry.sourceUrl,
          anchors: entry.anchors,
          surfaces: entry.surfaces,
          track: entry.track,
          select: false,
        };
        if (entry.assetHash) {
          const cached = await getStoredSceneAsset(entry.assetHash);
          if (cached) {
            await engine.addSceneObjectFromBuffer(cached.buffer.slice(0), cached.fileName, {
              ...common,
              mtlText: cached.mtlText,
              mimeType: cached.mimeType,
            });
            imported++;
          } else {
            skipped.push(`${entry.name} (cached binary missing)`);
          }
        } else if (entry.sourceType === 'media' && entry.sourceUrl && (entry.format === 'image' || entry.format === 'video')) {
          await engine.addSceneMediaFromUrl(entry.sourceUrl, entry.format, entry.name, common);
          imported++;
        } else {
          skipped.push(`${entry.name} (source unavailable offline)`);
        }
      } catch {
        skipped.push(entry.name);
      }
    }

    engine.selectSceneObject(null);
    useBenchStore.getState().setSceneObjects(engine.getSceneObjectsState());
    return { imported, skipped };
  }

  private async refreshModelLibraryFromDb(engine: VrmBenchEngine): Promise<void> {
    try {
      const activeId = engine.getLoadedModelInfo()?.id ?? null;
      const meta = await listStoredModelsMeta();
      useBenchStore.getState().setModelLibrary(toModelLibraryItems(meta, activeId), activeId);
    } catch {
      // Keep current store state if IndexedDB is unavailable
    }
  }

  private async refreshPresetsFromDb(): Promise<ParameterPresetRecord[]> {
    try {
      const presets = await listStoredPresets();
      useBenchStore.getState().setPresets(presets);
      return presets;
    } catch {
      return useBenchStore.getState().presets;
    }
  }

  /**
   * Hydrate persisted offline models, animations & presets from IndexedDB on startup,
   * and automatically restore the last active model and animation selection.
   */
  public async hydrateFromLibrary(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;

    const engine = this.getEngine();
    if (!engine) return;

    useBenchStore.getState().setLook(engine.getLookState());

    try {
      const [storedModels, storedAnims, storedPresets] = await Promise.all([
        listStoredModelsMeta(),
        listStoredAnimations(),
        listStoredPresets(),
      ]);

      const store = useBenchStore.getState();
      const currentActiveId = engine.getLoadedModelInfo()?.id ?? null;
      store.setModelLibrary(toModelLibraryItems(storedModels, currentActiveId), currentActiveId);
      store.setPresets(storedPresets);

      for (const anim of storedAnims) {
        try {
          await engine.loadAnimation({
            id: anim.id,
            fileName: anim.fileName,
            displayName: anim.name,
            buffer: anim.buffer ? anim.buffer.slice(0) : undefined,
            json: anim.jsonTimeline,
            retargetConfig: anim.retargetConfig,
            autoPlay: false,
            skipActivate: true,
          });
        } catch {
          // Skip unreadable persisted animation without blocking startup
        }
      }

      const lastSession = getLastSessionSelection();
      if (
        lastSession.lastActiveAnimationId &&
        engine.hasAnimationClip(lastSession.lastActiveAnimationId)
      ) {
        engine.selectPendingAnimation(lastSession.lastActiveAnimationId, true);
      } else if (lastSession.lastActiveAnimationId) {
        setLastSessionAnimationId(null);
      }

      if (lastSession.lastActiveModelId) {
        const exists = storedModels.some((m) => m.id === lastSession.lastActiveModelId);
        if (exists) {
          await this.activateStoredModel(engine, lastSession.lastActiveModelId, true, 'model.select');
        } else {
          setLastSessionModelId(null);
        }
      }

      const savedScene = loadSessionSceneProject();
      if (savedScene) {
        try {
          await this.importSceneProjectIntoEngine(engine, savedScene, true);
        } catch {
          // Ignore malformed saved scene
        }
      }
    } catch {
      // IndexedDB unavailable in restricted browsing context; app still works in-session
    }
  }

  private async activateStoredModel(
    engine: VrmBenchEngine,
    modelId: string,
    instantFrame: boolean,
    command: 'model.load' | 'model.select',
  ): Promise<CommandResult<SceneState>> {
    const store = useBenchStore.getState();
    const listItem = store.models.find((m) => m.id === modelId);
    store.setLoadStatus({
      phase: 'parsing',
      label: `Opening ${listItem?.name ?? 'model'}`,
      progress: null,
      targetModelId: modelId,
      sourceAction: 'model',
    });
    await yieldPaintFrame();

    const record = await getStoredModelRecord(modelId);
    if (!record) {
      store.setLoadStatus({ phase: 'idle' });
      return errorResult(command, 'NO_MODEL_LOADED', `Model "${modelId}" was not found in the library.`, {
        hint: 'Call model_library with action="list" to see available model IDs.',
      });
    }

    store.setLoadStatus({
      phase: 'parsing',
      label: `Opening ${record.name}`,
      progress: null,
      targetModelId: modelId,
      sourceAction: 'model',
    });
    try {
      const rawCopy = record.buffer.slice(0);
      const info = await engine.loadVrmFromBuffer(
        record.buffer.slice(0),
        record.fileName,
        record.source,
        instantFrame,
        { id: record.id, displayName: record.name },
      );
      this.activeRawBuffer = { modelId: info.id, buffer: rawCopy };
      const healthSummary = toHealthSummary(info.health);
      if (
        !record.meta ||
        !record.thumbnailDataUrl ||
        !record.healthSummary ||
        record.healthSummary.problemCount !== healthSummary?.problemCount ||
        record.springBoneCount === undefined ||
        record.materialCount === undefined ||
        record.drawCalls === undefined ||
        record.textureMemoryBytes === undefined
      ) {
        await updateStoredModelDetails(info.id, {
          springBoneCount: info.springBoneCount,
          materialCount: info.materialCount,
          drawCalls: info.drawCalls,
          textureMemoryBytes: info.textureMemoryBytes,
          meta: info.meta,
          ...(info.thumbnailDataUrl ? { thumbnailDataUrl: info.thumbnailDataUrl } : {}),
          ...(healthSummary ? { healthSummary } : {}),
        });
        await this.refreshModelLibraryFromDb(engine);
      }
      store.setModel(info);
      store.setImportCheckDismissedId(info.id);
      store.setRepairPanelOpen(false);
      store.setRepairPreviewActive(false);
      store.setLookNotice(null);
      setLastSessionModelId(info.id);
      const animState = engine.getAnimationState();
      store.setAnimationError(animState.compatibilityMessage);
      store.setTransformMode('view');
      engine.setTransformMode('view');
      store.setLoadStatus({ phase: 'idle' });
      return okResult(command, this.buildSceneState(engine));
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to load "${record.name}".`;
      store.setLoadStatus({
        phase: 'error',
        error: message,
        canFallbackToPicker: true,
      });
      return errorResult(command, 'LOAD_FAILED', message);
    }
  }

  public async loadBufferInternal(
    engine: VrmBenchEngine,
    buffer: ArrayBuffer,
    fileName: string,
    source: 'file' | 'sample' | 'cache' | 'url',
    instantFrame: boolean,
    options?: {
      displayName?: string;
      suppressImportBanner?: boolean;
      statusLabel?: string;
      statusProgress?: number | null;
    },
  ): Promise<CommandResult<SceneState>> {
    const store = useBenchStore.getState();
    store.setLibraryNotice(null);

    // Content-hash duplicate detection so re-uploading the same model switches to it instead of duplicating
    const hash = await computeBytesHash(buffer);
    let existing: Awaited<ReturnType<typeof findStoredModelByHash>> = null;
    try {
      existing = await findStoredModelByHash(hash);
    } catch {
      existing = null;
    }

    if (existing) {
      await this.refreshModelLibraryFromDb(engine);
      if (engine.getLoadedModelInfo()?.id === existing.id) {
        store.setLibraryNotice('Already open.');
        store.setLoadStatus({ phase: 'idle' });
        return okResult('model.load', this.buildSceneState(engine));
      }
      const res = await this.activateStoredModel(engine, existing.id, instantFrame, 'model.load');
      if (res.ok) {
        store.setLibraryNotice(`Switched to "${existing.name}".`);
      }
      return res;
    }

    const modelId = makeRecordId('model');
    const storageCopy = buffer.slice(0);
    const sourceAction = source === 'sample' || source === 'cache' ? 'sample' : source === 'url' ? 'url' : 'file';
    store.setLoadStatus({
      phase: 'parsing',
      label: options?.statusLabel ?? `Opening ${fileName}`,
      progress: options?.statusProgress ?? null,
      targetModelId: null,
      sourceAction,
    });
    await yieldPaintFrame();
    try {
      const info = await engine.loadVrmFromBuffer(buffer, fileName, source, instantFrame, {
        id: modelId,
        ...(options?.displayName ? { displayName: options.displayName } : {}),
      });
      this.activeRawBuffer = { modelId, buffer: storageCopy.slice(0) };
      const healthSummary = toHealthSummary(info.health);

      try {
        await putStoredModel({
          id: modelId,
          hash,
          name: info.title,
          fileName: info.fileName,
          sizeBytes: info.sizeBytes,
          vrmVersion: info.vrmVersion,
          height: info.height,
          triangleCount: info.triangleCount,
          meshCount: info.meshCount,
          boneCount: info.boneCount,
          springBoneCount: info.springBoneCount,
          materialCount: info.materialCount,
          drawCalls: info.drawCalls,
          textureMemoryBytes: info.textureMemoryBytes,
          meta: info.meta,
          ...(info.thumbnailDataUrl ? { thumbnailDataUrl: info.thumbnailDataUrl } : {}),
          ...(healthSummary ? { healthSummary } : {}),
          source,
          addedAt: Date.now(),
          buffer: storageCopy,
        });
        await this.refreshModelLibraryFromDb(engine);
      } catch {
        // Fallback: keep model visible in library list for current session even if IDB quota failed
        const currentList = useBenchStore.getState().models;
        if (!currentList.some((m) => m.id === modelId)) {
          useBenchStore.getState().setModelLibrary(
            [
              {
                id: modelId,
                name: info.title,
                fileName: info.fileName,
                sizeBytes: info.sizeBytes,
                vrmVersion: info.vrmVersion,
                height: info.height,
                triangleCount: info.triangleCount,
                meshCount: info.meshCount,
                boneCount: info.boneCount,
                springBoneCount: info.springBoneCount,
                materialCount: info.materialCount,
                drawCalls: info.drawCalls,
                textureMemoryBytes: info.textureMemoryBytes,
                meta: info.meta,
                ...(info.thumbnailDataUrl ? { thumbnailDataUrl: info.thumbnailDataUrl } : {}),
                ...(healthSummary ? { healthSummary } : {}),
                source,
                addedAt: Date.now(),
                active: true,
              },
              ...currentList.map((m) => ({ ...m, active: false })),
            ],
            modelId,
          );
        }
      }

      store.setModel(info);
      store.setImportCheckDismissedId(options?.suppressImportBanner ? info.id : null);
      store.setRepairPanelOpen(false);
      store.setRepairPreviewActive(false);
      store.setLookNotice(null);
      setLastSessionModelId(info.id);
      const animState = engine.getAnimationState();
      store.setAnimationError(animState.compatibilityMessage);
      store.setTransformMode('view');
      engine.setTransformMode('view');
      store.setLoadStatus({ phase: 'idle' });
      return okResult('model.load', this.buildSceneState(engine));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to parse VRM model.';
      store.setLoadStatus({
        phase: 'error',
        error: message,
        canFallbackToPicker: true,
      });
      return errorResult('model.load', 'LOAD_FAILED', message, {
        hint: 'Ensure the file is a valid VRM 0.x or VRM 1.0 binary (.vrm).',
      });
    }
  }

  public async loadLocalFile(
    file: File,
    options?: { label?: string; progress?: number | null },
  ): Promise<CommandResult<SceneState>> {
    const engine = this.getEngine();
    if (!engine) {
      return errorResult('model.load', 'ENGINE_UNAVAILABLE', '3D viewport engine is not ready.');
    }
    const store = useBenchStore.getState();
    store.setLoadStatus({
      phase: 'parsing',
      label: options?.label ?? `Opening ${file.name}`,
      progress: options?.progress ?? null,
      targetModelId: null,
      sourceAction: 'file',
    });
    await yieldPaintFrame();
    try {
      const buffer = await file.arrayBuffer();
      return await this.loadBufferInternal(engine, buffer, file.name, 'file', false, {
        statusLabel: options?.label,
        statusProgress: options?.progress,
      });
    } catch (err) {
      const message = `Could not read "${file.name}".`;
      useBenchStore.getState().setLoadStatus({
        phase: 'error',
        error: message,
        canFallbackToPicker: true,
      });
      return errorResult('model.load', 'FILE_ERROR', message, {
        cause: err instanceof Error ? err.message : undefined,
      });
    }
  }

  private async loadAnimationInternal(
    engine: VrmBenchEngine,
    options: {
      fileName: string;
      buffer?: ArrayBuffer;
      json?: unknown;
      autoPlay: boolean;
    },
  ): Promise<CommandResult<SceneState>> {
    const store = useBenchStore.getState();
    store.setAnimationError(null);
    store.setLibraryNotice(null);

    try {
      const hash =
        options.json !== undefined
          ? await computeJsonHash(options.json)
          : await computeBytesHash(options.buffer!);

      let existing: Awaited<ReturnType<typeof findStoredAnimationByHash>> = null;
      try {
        existing = await findStoredAnimationByHash(hash);
      } catch {
        existing = null;
      }

      if (existing && engine.hasAnimationClip(existing.id)) {
        if (options.autoPlay && engine.getLoadedModelInfo()) {
          const state = engine.playAnimation(existing.id, false);
          setLastSessionAnimationId(state.activeClipId);
          store.setAnimationError(state.compatibilityMessage);
        }
        store.setLibraryNotice('Already added.');
        return okResult('animation.load', this.buildSceneState(engine));
      }

      const clipId = existing?.id ?? makeRecordId('clip');
      const storageBuffer = options.buffer ? options.buffer.slice(0) : undefined;

      const { clip, state, parsed } = await engine.loadAnimation({
        id: clipId,
        fileName: options.fileName,
        displayName: existing?.name,
        buffer: options.buffer,
        json: options.json,
        retargetConfig: existing?.retargetConfig,
        autoPlay: options.autoPlay,
      });

      try {
        await putStoredAnimation({
          id: clip.id,
          hash,
          name: clip.name,
          fileName: clip.fileName,
          format: clip.format,
          sizeBytes: clip.sizeBytes,
          duration: clip.duration,
          boneCount: clip.boneCount,
          expressionCount: clip.expressionCount,
          defaultLoop: parsed.defaultLoop,
          addedAt: existing?.addedAt ?? Date.now(),
          ...(storageBuffer ? { buffer: storageBuffer } : {}),
          ...(parsed.jsonTimeline ? { jsonTimeline: parsed.jsonTimeline } : {}),
          ...(parsed.retargetConfig ? { retargetConfig: parsed.retargetConfig } : {}),
        });
      } catch {
        // Non-fatal if IndexedDB quota is unavailable
      }

      setLastSessionAnimationId(state.activeClipId);
      store.setAnimationError(state.compatibilityMessage);
      return okResult('animation.load', this.buildSceneState(engine));
    } catch (err) {
      if (err instanceof RetargetPipelineError) {
        store.setAnimationError(err.message);
        return errorResult('animation.load', err.code, err.message, {
          hint: err.hint,
        });
      }
      const message = err instanceof Error ? err.message : `Could not load "${options.fileName}".`;
      store.setAnimationError(message);
      return errorResult('animation.load', 'LOAD_FAILED', message, {
        hint: 'Supported animation formats are .vrma, binary .fbx, .glb/.gltf, and .json timelines.',
      });
    }
  }

  public async loadLocalAnimationFile(
    file: File,
    options?: { autoPlay?: boolean },
  ): Promise<CommandResult<SceneState>> {
    const engine = this.getEngine();
    if (!engine) {
      return errorResult('animation.load', 'ENGINE_UNAVAILABLE', '3D viewport engine is not ready.');
    }
    try {
      const buffer = await file.arrayBuffer();
      return await this.loadAnimationInternal(engine, {
        fileName: file.name,
        buffer,
        autoPlay: options?.autoPlay ?? true,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : `Could not load "${file.name}".`;
      useBenchStore.getState().setAnimationError(message);
      return errorResult('animation.load', 'LOAD_FAILED', message, {
        hint: 'Supported animation formats are .vrma, .glb/.gltf with humanoid tracks, and .json timelines.',
      });
    }
  }

  public async execute(
    commandName: string,
    rawInput: unknown = {},
    options?: { source?: 'human' | 'ai' },
  ): Promise<CommandResult<unknown>> {
    if (!isCommandName(commandName)) {
      return errorResult(commandName, 'UNKNOWN_COMMAND', `Unknown command "${commandName}".`);
    }

    const parsed = parseCommandInput(commandName, rawInput);
    if (!parsed.ok) {
      return {
        ok: false,
        contractVersion: COMMAND_CONTRACT_VERSION,
        command: commandName,
        error: parsed.error,
      };
    }

    const engine = this.getEngine();
    if (!engine) {
      return errorResult(
        commandName,
        'ENGINE_UNAVAILABLE',
        '3D viewport engine is not initialized (WebGL may be unavailable).',
      );
    }

    const isAi = options?.source === 'ai';

    try {
      switch (commandName) {
        case 'scene.getState': {
          return okResult('scene.getState', this.buildSceneState(engine));
        }

        case 'scene.getPose': {
          const input = parsed.data as CommandInputMap['scene.getPose'];
          const telemetry = engine.getPoseTelemetry({
            timeSec: input.timeSec,
            timesSec: input.timesSec,
            includeAllBones: input.includeAllBones,
            includeRotations: input.includeRotations,
          });
          return okResult('scene.getPose', telemetry);
        }

        case 'scene.reset': {
          const input = parsed.data as CommandInputMap['scene.reset'];
          engine.resetAvatarTransform();
          engine.setCameraPreset('perspective', isAi ? true : input.instant, 'perspective');
          return okResult('scene.reset', this.buildSceneState(engine));
        }

        case 'scene.getInspectSettings': {
          return okResult('scene.getInspectSettings', engine.getInspectSettings());
        }

        case 'scene.setInspectSettings': {
          const input = parsed.data as CommandInputMap['scene.setInspectSettings'];
          const updated = engine.setInspectSettings(input);
          useBenchStore.getState().setInspectSettings(updated);
          return okResult('scene.setInspectSettings', {
            inspect: updated,
            state: this.buildSceneState(engine),
          });
        }

        case 'model.unload': {
          // Unload clears ONLY the active model from the viewport; keeps it in the library & keeps all animations
          const input = parsed.data as CommandInputMap['model.unload'];
          engine.unloadModel(input.resetView, isAi);
          this.activeRawBuffer = null;
          const store = useBenchStore.getState();
          store.setModel(null);
          setLastSessionModelId(null);
          setLastSessionAnimationId(null);
          store.setAnimationError(null);
          store.setLibraryNotice(null);
          store.setTransformMode('view');
          store.setLoadStatus({ phase: 'idle' });
          return okResult('model.unload', this.buildSceneState(engine));
        }

        case 'model.list': {
          await this.refreshModelLibraryFromDb(engine);
          return okResult('model.list', this.buildSceneState(engine));
        }

        case 'model.select': {
          const input = parsed.data as CommandInputMap['model.select'];
          useBenchStore.getState().setLibraryNotice(null);
          return await this.activateStoredModel(
            engine,
            input.modelId,
            isAi ? true : input.instant,
            'model.select',
          );
        }

        case 'model.remove': {
          const input = parsed.data as CommandInputMap['model.remove'];
          const store = useBenchStore.getState();
          store.setLibraryNotice(null);

          if (input.all) {
            await clearStoredModels();
            if (engine.getLoadedModelInfo()) {
              engine.unloadModel(true, isAi);
            }
            this.activeRawBuffer = null;
            store.setModel(null);
            setLastSessionModelId(null);
            setLastSessionAnimationId(null);
            store.setAnimationError(null);
            await this.refreshModelLibraryFromDb(engine);
            return okResult('model.remove', this.buildSceneState(engine));
          }

          const targetId = input.modelId ?? engine.getLoadedModelInfo()?.id;
          if (!targetId) {
            return errorResult(
              'model.remove',
              'NO_MODEL_LOADED',
              'Specify modelId or have an active model to remove.',
            );
          }

          await deleteStoredModel(targetId);
          if (engine.getLoadedModelInfo()?.id === targetId) {
            engine.unloadModel(true, isAi);
            this.activeRawBuffer = null;
            store.setModel(null);
            setLastSessionModelId(null);
            setLastSessionAnimationId(null);
            store.setAnimationError(null);
          }
          await this.refreshModelLibraryFromDb(engine);
          return okResult('model.remove', this.buildSceneState(engine));
        }

        case 'model.rename': {
          const input = parsed.data as CommandInputMap['model.rename'];
          const updated = await renameStoredModel(input.modelId, input.name);
          if (!updated) {
            return errorResult(
              'model.rename',
              'NO_MODEL_LOADED',
              `Model "${input.modelId}" was not found in the library.`,
            );
          }
          if (engine.getLoadedModelInfo()?.id === input.modelId) {
            engine.renameActiveModel(updated.id, updated.name);
            const info = engine.getLoadedModelInfo();
            if (info) {
              useBenchStore.getState().setModel(info);
            }
          }
          await this.refreshModelLibraryFromDb(engine);
          return okResult('model.rename', this.buildSceneState(engine));
        }

        case 'model.getInfo': {
          const input = parsed.data as CommandInputMap['model.getInfo'];
          const active = engine.getLoadedModelInfo();
          if (!input.modelId || (active && active.id === input.modelId)) {
            if (!active) {
              return errorResult(
                'model.getInfo',
                'NO_MODEL_LOADED',
                'No VRM model is currently open.',
                { hint: 'Load a VRM model first or pass a saved modelId.' },
              );
            }
            return okResult('model.getInfo', {
              modelId: active.id,
              name: active.title,
              fileName: active.fileName,
              vrmVersion: active.vrmVersion,
              sizeBytes: active.sizeBytes,
              height: active.height,
              triangleCount: active.triangleCount,
              meshCount: active.meshCount,
              boneCount: active.boneCount,
              springBoneCount: active.springBoneCount,
              materialCount: active.materialCount,
              drawCalls: active.drawCalls,
              textureMemoryBytes: active.textureMemoryBytes,
              meta: active.meta ?? { specVersion: active.vrmVersion },
            });
          }

          await this.refreshModelLibraryFromDb(engine);
          const item = useBenchStore.getState().models.find((m) => m.id === input.modelId);
          if (!item) {
            return errorResult(
              'model.getInfo',
              'NO_MODEL_LOADED',
              `Model "${input.modelId}" was not found in the library.`,
            );
          }
          return okResult('model.getInfo', {
            modelId: item.id,
            name: item.name,
            fileName: item.fileName,
            vrmVersion: item.vrmVersion,
            sizeBytes: item.sizeBytes,
            height: item.height,
            triangleCount: item.triangleCount,
            meshCount: item.meshCount,
            boneCount: item.boneCount,
            springBoneCount: item.springBoneCount,
            materialCount: item.materialCount,
            drawCalls: item.drawCalls,
            textureMemoryBytes: item.textureMemoryBytes,
            meta: item.meta ?? { specVersion: item.vrmVersion },
          });
        }

        case 'model.diagnose': {
          const active = engine.getLoadedModelInfo();
          const health = engine.getModelHealthReport();
          if (!active || !health) {
            return errorResult(
              'model.diagnose',
              'NO_MODEL_LOADED',
              'No VRM model is currently open.',
              { hint: 'Load a VRM model first with model_load.' },
            );
          }
          const previewPatch = engine.getRepairPreviewPatch();
          return okResult('model.diagnose', {
            modelId: active.id,
            name: active.title,
            fileName: active.fileName,
            vrmVersion: active.vrmVersion,
            previewActive: Boolean(previewPatch),
            previewPatch,
            health,
          });
        }

        case 'model.repair': {
          const input = parsed.data as CommandInputMap['model.repair'];
          const store = useBenchStore.getState();
          const active = engine.getLoadedModelInfo();
          if (!active) {
            return errorResult(
              'model.repair',
              'NO_MODEL_LOADED',
              'No VRM model is currently open.',
              { hint: 'Load a VRM model first with model_load.' },
            );
          }

          if (input.action === 'clearPreview') {
            engine.setRepairPreview(null);
            store.setRepairPreviewActive(false);
            return okResult('model.repair', {
              action: 'clearPreview',
              previewActive: false,
              previewPatch: null,
              health: engine.getModelHealthReport(),
            });
          }

          const patch: VrmRepairPatch = {
            offsetX: input.offsetX ?? 0,
            offsetY: input.offsetY ?? 0,
            offsetZ: input.offsetZ ?? 0,
            scale: input.scale ?? 1,
          };

          if (input.action === 'preview') {
            const previewActive = engine.setRepairPreview(patch);
            store.setRepairPreviewActive(previewActive);
            return okResult('model.repair', {
              action: 'preview',
              previewActive,
              previewPatch: engine.getRepairPreviewPatch(),
              health: engine.getModelHealthReport(),
            });
          }

          if (isVrmRepairPatchNoop(patch)) {
            return errorResult(
              'model.repair',
              'VALIDATION_ERROR',
              'Repair patch has no effect (all offsets are 0 and scale is 1).',
              { hint: 'Pass a non-zero offsetX/offsetY/offsetZ or scale !== 1.' },
            );
          }

          if (input.action === 'export') {
            const patched = await this.buildPatchedActiveModel(patch);
            return okResult('model.repair', {
              action: 'export',
              fileName: patched.fileName,
              byteLength: patched.bytes.byteLength,
              summary: patched.summary,
              base64: uint8ArrayToBase64(patched.bytes),
            });
          }

          // action === 'saveCopy': patch the real .vrm bytes, clear preview, save & reload the real patched file
          const patched = await this.buildPatchedActiveModel(patch);
          engine.setRepairPreview(null);
          store.setRepairPreviewActive(false);

          const baseTitle = patched.sourceModel.title.replace(/\s*\(Fixed\)$/i, '').trim() || patched.sourceModel.title;
          const displayName = input.name?.trim() || `${baseTitle} (Fixed)`;
          const arrayBuf = patched.bytes.buffer.slice(
            patched.bytes.byteOffset,
            patched.bytes.byteOffset + patched.bytes.byteLength,
          ) as ArrayBuffer;

          const loadRes = await this.loadBufferInternal(
            engine,
            arrayBuf,
            patched.fileName,
            'file',
            isAi,
            { displayName, suppressImportBanner: true },
          );
          if (!loadRes.ok) {
            return errorResult('model.repair', loadRes.error.code, loadRes.error.message, {
              cause: loadRes.error.cause,
              hint: loadRes.error.hint,
            });
          }

          const freshHealth = engine.getModelHealthReport();
          store.setLibraryNotice(
            freshHealth && freshHealth.problemCount === 0
              ? `Saved "${displayName}" — verified clean.`
              : `Saved fixed copy "${displayName}".`,
          );
          return okResult('model.repair', {
            action: 'saveCopy',
            fileName: patched.fileName,
            summary: patched.summary,
            health: freshHealth,
            scene: loadRes.data,
          });
        }

        case 'library.clear': {
          const input = parsed.data as CommandInputMap['library.clear'];
          const store = useBenchStore.getState();
          store.setLibraryNotice(null);

          if (input.target === 'models' || input.target === 'all') {
            await clearStoredModels();
            if (engine.getLoadedModelInfo()) {
              engine.unloadModel(true, isAi);
            }
            this.activeRawBuffer = null;
            store.setModel(null);
            setLastSessionModelId(null);
            await this.refreshModelLibraryFromDb(engine);
          }

          if (input.target === 'animations' || input.target === 'all') {
            await clearStoredAnimations();
            engine.unloadAnimation(undefined, true);
            setLastSessionAnimationId(null);
            store.setAnimationError(null);
          }

          if (input.target === 'presets' || input.target === 'all') {
            await clearStoredPresets();
            store.setPresets([]);
            store.setLookNotice(null);
          }

          return okResult('library.clear', this.buildSceneState(engine));
        }

        case 'model.load': {
          const input = parsed.data as CommandInputMap['model.load'];
          const store = useBenchStore.getState();

          if (input.source === 'buffer') {
            try {
              const buffer = base64ToArrayBuffer(input.base64);
              return await this.loadBufferInternal(engine, buffer, input.fileName, 'file', isAi);
            } catch (err) {
              return errorResult('model.load', 'FILE_ERROR', 'Failed to decode VRM file payload.', {
                cause: err instanceof Error ? err.message : undefined,
              });
            }
          }

          if (input.source === 'sample') {
            const url = input.url?.trim() || store.sampleUrl;
            const fileName = extractFileNameFromUrl(url);

            const cached = await getCachedSample(url);
            if (cached) {
              store.setSampleCached(true);
              return await this.loadBufferInternal(
                engine,
                cached.buffer.slice(0),
                cached.fileName,
                'cache',
                isAi,
              );
            }

            store.setLoadStatus({
              phase: 'downloading',
              label: `Downloading ${fileName}`,
              progress: 0,
              targetModelId: null,
              sourceAction: 'sample',
            });

            try {
              const buffer = await fetchSampleWithProgress(url, (progress) => {
                useBenchStore.getState().setLoadStatus({
                  phase: 'downloading',
                  label: `Downloading ${fileName}`,
                  progress,
                  targetModelId: null,
                  sourceAction: 'sample',
                });
              });

              try {
                await putCachedSample(url, fileName, buffer.slice(0));
                useBenchStore.getState().setSampleCached(true);
              } catch {
                // Non-fatal if IndexedDB quota is unavailable
              }

              return await this.loadBufferInternal(engine, buffer, fileName, 'sample', isAi);
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : 'Could not download the sample model. You can open a local .vrm file instead.';
              useBenchStore.getState().setLoadStatus({
                phase: 'error',
                error: message,
                canFallbackToPicker: true,
              });
              return errorResult('model.load', 'LOAD_FAILED', message, {
                hint: 'Check network access or load a local .vrm file path instead.',
              });
            }
          }

          // source === 'url'
          const fileName = input.fileName?.trim() || extractFileNameFromUrl(input.url);
          store.setLoadStatus({
            phase: 'downloading',
            label: `Downloading ${fileName}`,
            progress: 0,
            targetModelId: null,
            sourceAction: 'url',
          });
          try {
            const buffer = await fetchSampleWithProgress(input.url, (progress) => {
              useBenchStore.getState().setLoadStatus({
                phase: 'downloading',
                label: `Downloading ${fileName}`,
                progress,
                targetModelId: null,
                sourceAction: 'url',
              });
            });
            return await this.loadBufferInternal(engine, buffer, fileName, 'url', isAi);
          } catch (err) {
            const message =
              err instanceof Error ? err.message : `Could not download model from ${input.url}.`;
            useBenchStore.getState().setLoadStatus({
              phase: 'error',
              error: message,
              canFallbackToPicker: true,
            });
            return errorResult('model.load', 'LOAD_FAILED', message, {
              hint: 'Ensure the URL is reachable and permits CORS, or load from a local file path.',
            });
          }
        }

        case 'camera.set': {
          const input = parsed.data as CommandInputMap['camera.set'];
          engine.setCamera({
            position: input.position,
            target: input.target,
            fov: input.fov,
            projection: input.projection,
            instant: input.instant,
          });
          return okResult('camera.set', this.buildSceneState(engine));
        }

        case 'camera.orbit': {
          const input = parsed.data as CommandInputMap['camera.orbit'];
          engine.orbitCamera(input.deltaAzimuthDeg, input.deltaPolarDeg);
          return okResult('camera.orbit', this.buildSceneState(engine));
        }

        case 'camera.zoom': {
          const input = parsed.data as CommandInputMap['camera.zoom'];
          engine.zoomCamera({
            factor: input.factor,
            deltaDistance: input.deltaDistance,
          });
          return okResult('camera.zoom', this.buildSceneState(engine));
        }

        case 'camera.pan': {
          const input = parsed.data as CommandInputMap['camera.pan'];
          engine.panCamera(input.deltaX, input.deltaY);
          return okResult('camera.pan', this.buildSceneState(engine));
        }

        case 'camera.preset': {
          const input = parsed.data as CommandInputMap['camera.preset'];
          engine.setCameraPreset(input.preset, isAi ? true : input.instant, input.projection);
          return okResult('camera.preset', this.buildSceneState(engine));
        }

        case 'camera.frame': {
          const input = parsed.data as CommandInputMap['camera.frame'];
          engine.frameAvatar(isAi ? true : input.instant, input.keepAngle);
          return okResult('camera.frame', this.buildSceneState(engine));
        }

        case 'avatar.reset': {
          engine.resetAvatarTransform();
          return okResult('avatar.reset', this.buildSceneState(engine));
        }

        case 'avatar.transform': {
          const input = parsed.data as CommandInputMap['avatar.transform'];
          if (input.reset) {
            engine.resetAvatarTransform();
            return okResult('avatar.transform', this.buildSceneState(engine));
          }

          const current = engine.getAvatarTransform();
          const next: AvatarTransform = input.relative
            ? {
                position: {
                  x: current.position.x + (input.position?.x ?? 0),
                  y: current.position.y + (input.position?.y ?? 0),
                  z: current.position.z + (input.position?.z ?? 0),
                },
                rotationDeg: {
                  x: current.rotationDeg.x + (input.rotationDeg?.x ?? 0),
                  y: current.rotationDeg.y + (input.rotationDeg?.y ?? 0),
                  z: current.rotationDeg.z + (input.rotationDeg?.z ?? 0),
                },
                scale: input.scale !== undefined ? current.scale * input.scale : current.scale,
              }
            : {
                position: {
                  x: input.position?.x ?? current.position.x,
                  y: input.position?.y ?? current.position.y,
                  z: input.position?.z ?? current.position.z,
                },
                rotationDeg: {
                  x: input.rotationDeg?.x ?? current.rotationDeg.x,
                  y: input.rotationDeg?.y ?? current.rotationDeg.y,
                  z: input.rotationDeg?.z ?? current.rotationDeg.z,
                },
                scale: input.scale ?? current.scale,
              };

          engine.setAvatarTransform(next);
          return okResult('avatar.transform', this.buildSceneState(engine));
        }

        case 'time.pause': {
          engine.pauseSimulation();
          return okResult('time.pause', this.buildSceneState(engine));
        }

        case 'time.resume': {
          engine.resumeSimulation();
          return okResult('time.resume', this.buildSceneState(engine));
        }

        case 'time.step': {
          const input = parsed.data as CommandInputMap['time.step'];
          engine.stepFrames(input.frames, input.dt);
          return okResult('time.step', this.buildSceneState(engine));
        }

        case 'animation.list': {
          return okResult('animation.list', this.buildSceneState(engine));
        }

        case 'animation.rename': {
          const input = parsed.data as CommandInputMap['animation.rename'];
          engine.renameAnimation(input.clipId, input.name);
          try {
            await renameStoredAnimation(input.clipId, input.name);
          } catch {
            // Non-fatal if IndexedDB unavailable
          }
          return okResult('animation.rename', this.buildSceneState(engine));
        }

        case 'animation.load': {
          const input = parsed.data as CommandInputMap['animation.load'];
          if (input.source === 'json') {
            return await this.loadAnimationInternal(engine, {
              fileName: `${input.timeline.name}.json`,
              json: input.timeline,
              autoPlay: input.autoPlay,
            });
          }

          if (input.source === 'buffer') {
            const buffer = base64ToArrayBuffer(input.base64);
            return await this.loadAnimationInternal(engine, {
              fileName: input.fileName,
              buffer,
              autoPlay: input.autoPlay,
            });
          }

          // source === 'url'
          try {
            const fileName = input.fileName?.trim() || extractFileNameFromUrl(input.url);
            const buffer = await fetchSampleWithProgress(input.url);
            return await this.loadAnimationInternal(engine, {
              fileName,
              buffer,
              autoPlay: input.autoPlay,
            });
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to download animation.';
            useBenchStore.getState().setAnimationError(message);
            return errorResult('animation.load', 'LOAD_FAILED', message);
          }
        }

        case 'animation.unload': {
          const input = parsed.data as CommandInputMap['animation.unload'];
          const store = useBenchStore.getState();
          store.setAnimationError(null);
          store.setLibraryNotice(null);

          const before = engine.getAnimationState();
          const removeAll = input.all || (!input.clipId && before.clips.length <= 1);
          const targetId = input.clipId ?? before.activeClipId;

          const after = engine.unloadAnimation(input.clipId, input.all);

          try {
            if (removeAll) {
              await clearStoredAnimations();
            } else if (targetId) {
              await deleteStoredAnimation(targetId);
            }
          } catch {
            // Non-fatal if IndexedDB unavailable
          }

          setLastSessionAnimationId(after.activeClipId);
          return okResult('animation.unload', this.buildSceneState(engine));
        }

        case 'animation.play': {
          const input = parsed.data as CommandInputMap['animation.play'];
          const store = useBenchStore.getState();
          store.setAnimationError(null);
          const state = engine.playAnimation(input.clipId, input.restart);
          setLastSessionAnimationId(state.activeClipId);
          store.setAnimationError(state.compatibilityMessage);
          return okResult('animation.play', this.buildSceneState(engine));
        }

        case 'animation.pause': {
          engine.pauseAnimation();
          return okResult('animation.pause', this.buildSceneState(engine));
        }

        case 'animation.stop': {
          const input = parsed.data as CommandInputMap['animation.stop'];
          useBenchStore.getState().setAnimationError(null);
          const state = engine.stopAnimation(input.clearLayers);
          setLastSessionAnimationId(state.activeClipId);
          return okResult('animation.stop', this.buildSceneState(engine));
        }

        case 'animation.scrub': {
          const input = parsed.data as CommandInputMap['animation.scrub'];
          const state = engine.scrubAnimation(input.timeSec, input.clipId);
          setLastSessionAnimationId(state.activeClipId);
          useBenchStore.getState().setAnimationError(state.compatibilityMessage);
          return okResult('animation.scrub', this.buildSceneState(engine));
        }

        case 'animation.step': {
          const input = parsed.data as CommandInputMap['animation.step'];
          const state = engine.stepAnimation(input.frames, input.dt);
          useBenchStore.getState().setAnimationError(state.compatibilityMessage);
          return okResult('animation.step', this.buildSceneState(engine));
        }

        case 'animation.configure': {
          const input = parsed.data as CommandInputMap['animation.configure'];
          engine.configureAnimation({ speed: input.speed, loop: input.loop });
          return okResult('animation.configure', this.buildSceneState(engine));
        }

        case 'animation.crossfade': {
          const input = parsed.data as CommandInputMap['animation.crossfade'];
          const state = engine.crossfadeAnimation(input.clipId, input.durationSec);
          setLastSessionAnimationId(state.activeClipId);
          useBenchStore.getState().setAnimationError(state.compatibilityMessage);
          return okResult('animation.crossfade', this.buildSceneState(engine));
        }

        case 'animation.layer': {
          const input = parsed.data as CommandInputMap['animation.layer'];
          const state = engine.setAnimationLayer(input.clipId, {
            enabled: input.enabled,
            weight: input.weight,
            additive: input.additive,
          });
          useBenchStore.getState().setAnimationError(state.compatibilityMessage);
          return okResult('animation.layer', this.buildSceneState(engine));
        }

        case 'animation.analyze': {
          const input = parsed.data as CommandInputMap['animation.analyze'];
          const report = engine.analyzeAnimation(input.clipId, input.evaluateRaw);
          return okResult('animation.analyze', report);
        }

        case 'animation.retargetGet': {
          const input = parsed.data as CommandInputMap['animation.retargetGet'];
          const summary = engine.getAnimationRetargetInfo(input.clipId);
          return okResult('animation.retargetGet', summary);
        }

        case 'animation.retargetSet': {
          const input = parsed.data as CommandInputMap['animation.retargetSet'];
          if (input.autoPolish) {
            const { summary, diagnostics } = engine.autoPolishAnimation(input.clipId);
            try {
              await updateStoredAnimationRetargetConfig(summary.clipId, summary.config);
            } catch {
              // Non-fatal if IndexedDB unavailable
            }
            useBenchStore.getState().setAnimationError(null);
            return okResult('animation.retargetSet', {
              retarget: summary,
              diagnostics,
              state: this.buildSceneState(engine),
            });
          }

          const { summary } = engine.updateAnimationRetargetConfig(
            input.clipId,
            (input.config as Partial<import('./retarget/types').RetargetConfig>) ?? null,
            input.reset,
          );
          try {
            await updateStoredAnimationRetargetConfig(summary.clipId, summary.config);
          } catch {
            // Non-fatal if IndexedDB unavailable
          }
          useBenchStore.getState().setAnimationError(null);
          return okResult('animation.retargetSet', {
            retarget: summary,
            state: this.buildSceneState(engine),
          });
        }

        case 'animation.exportVrma': {
          const input = parsed.data as CommandInputMap['animation.exportVrma'];
          const exported = engine.exportAnimationVrma(input.clipId, {
            includeLayers: input.includeLayers,
            includeLookExpressions: input.includeLookExpressions,
            optimize: input.optimize,
            loopBlendSec: input.loopBlendSec,
            decimateRotationDeg: input.decimateRotationDeg,
            decimatePositionMm: input.decimatePositionMm,
            decimateExpression: input.decimateExpression,
          });
          return okResult('animation.exportVrma', {
            clipId: exported.clipId,
            name: exported.name,
            fileName: exported.fileName,
            byteLength: exported.byteLength,
            stats: exported.stats,
            base64: uint8ArrayToBase64(exported.bytes),
          });
        }

        case 'parameters.list': {
          const input = parsed.data as CommandInputMap['parameters.list'];
          const look = engine.getLookState(input.section);
          return okResult('parameters.list', look);
        }

        case 'parameters.set': {
          const input = parsed.data as CommandInputMap['parameters.set'];
          const res = engine.setLookParameters(input.values);
          if (!res.ok) {
            return errorResult('parameters.set', res.error.code, res.error.message, {
              hint: res.error.hint,
            });
          }
          useBenchStore.getState().setLookNotice(null);
          return okResult('parameters.set', {
            updated: res.updated,
            look: res.state,
            state: this.buildSceneState(engine),
          });
        }

        case 'parameters.reset': {
          const input = parsed.data as CommandInputMap['parameters.reset'];
          const res = engine.resetLookParameters({
            section: input.section,
            ids: input.ids,
          });
          if (!res.ok) {
            return errorResult('parameters.reset', res.error.code, res.error.message, {
              hint: res.error.hint,
            });
          }
          useBenchStore.getState().setLookNotice(null);
          return okResult('parameters.reset', {
            resetIds: res.resetIds,
            look: res.state,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.list': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.list', 'NO_MODEL_LOADED', 'No VRM model is currently open.', {
              hint: 'Load a VRM model first with model_load.',
            });
          }
          const input = parsed.data as CommandInputMap['wardrobe.list'];
          return okResult('wardrobe.list', {
            wardrobe: engine.getWardrobeState(input.category),
          });
        }

        case 'wardrobe.set': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.set', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.set'];
          if (input.items && input.items.length > 0) {
            const res = engine.setWardrobeItems(input.items);
            if (!res.ok) {
              return errorResult('wardrobe.set', 'UNKNOWN_PARAMETER', res.message, {
                hint: 'Call model_wardrobe with action="list" to see valid group/item IDs.',
              });
            }
            useBenchStore.getState().setLookNotice(null);
            return okResult('wardrobe.set', {
              wardrobe: res.state,
              state: this.buildSceneState(engine),
            });
          }
          if (input.itemIds && input.itemIds.length > 0 && input.visible !== undefined) {
            const updates = input.itemIds.map((id) => ({ itemId: id, visible: input.visible! }));
            const res = engine.setWardrobeItems(updates);
            if (!res.ok) {
              return errorResult('wardrobe.set', 'UNKNOWN_PARAMETER', res.message, {
                hint: 'Call model_wardrobe with action="list" to see valid group/item IDs.',
              });
            }
            useBenchStore.getState().setLookNotice(null);
            return okResult('wardrobe.set', {
              wardrobe: res.state,
              state: this.buildSceneState(engine),
            });
          }
          if (input.itemId && input.visible !== undefined) {
            const res = engine.setWardrobeItems([{ itemId: input.itemId, visible: input.visible }]);
            if (!res.ok) {
              return errorResult('wardrobe.set', 'UNKNOWN_PARAMETER', res.message, {
                hint: 'Call model_wardrobe with action="list" to see valid group/item IDs.',
              });
            }
            useBenchStore.getState().setLookNotice(null);
            return okResult('wardrobe.set', {
              wardrobe: res.state,
              state: this.buildSceneState(engine),
            });
          }
          if (input.category && input.visible !== undefined) {
            const wardrobe = engine.setWardrobeCategory(input.category, input.visible);
            useBenchStore.getState().setLookNotice(null);
            return okResult('wardrobe.set', {
              wardrobe,
              state: this.buildSceneState(engine),
            });
          }
          return errorResult('wardrobe.set', 'VALIDATION_ERROR', 'Provide items[] or visible with itemId/itemIds/category.');
        }

        case 'wardrobe.solo': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.solo', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.solo'];
          const ids =
            input.itemIds !== undefined
              ? input.itemIds
              : input.itemId
                ? [input.itemId]
                : null;
          const res = engine.soloWardrobeTargets(ids);
          if (!res.ok) {
            return errorResult('wardrobe.solo', 'UNKNOWN_PARAMETER', res.message, {
              hint: 'Call model_wardrobe with action="list" to see valid group/item IDs.',
            });
          }
          useBenchStore.getState().setLookNotice(null);
          return okResult('wardrobe.solo', {
            wardrobe: res.state,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.split': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.split', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.split'];
          const res = engine.splitWardrobeItem(input.itemId, input.split);
          if (!res.ok) {
            return errorResult('wardrobe.split', 'VALIDATION_ERROR', res.message);
          }
          useBenchStore.getState().setLookNotice(null);
          return okResult('wardrobe.split', {
            shellCount: res.shellCount,
            wardrobe: res.state,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.focus': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.focus', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.focus'];
          const ids = input.itemIds && input.itemIds.length > 0 ? input.itemIds : input.itemId ? [input.itemId] : [];
          const camera = engine.focusWardrobeTargets(ids, isAi ? true : input.instant);
          if (!camera) {
            return errorResult(
              'wardrobe.focus',
              'UNKNOWN_PARAMETER',
              `Wardrobe target "${ids.join(', ')}" was not found or has empty bounds.`,
            );
          }
          return okResult('wardrobe.focus', {
            camera,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.undo': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.undo', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const wardrobe = engine.undoWardrobe();
          useBenchStore.getState().setLookNotice(null);
          return okResult('wardrobe.undo', {
            wardrobe,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.reset': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.reset', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const wardrobe = engine.resetWardrobe();
          useBenchStore.getState().setLookNotice(null);
          return okResult('wardrobe.reset', {
            wardrobe,
            state: this.buildSceneState(engine),
          });
        }

        case 'wardrobe.stripVrm': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.stripVrm', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.stripVrm'];
          const built = await this.buildStrippedActiveVrm({
            name: input.name,
            pruneOrphanSpringBones: input.pruneOrphanSpringBones,
          });

          if (input.mode === 'export') {
            return okResult('wardrobe.stripVrm', {
              mode: 'export',
              fileName: built.fileName,
              byteLength: built.bytes.byteLength,
              summary: built.summary,
              base64: uint8ArrayToBase64(built.bytes),
            });
          }

          const baseTitle =
            built.sourceModel.title.replace(/\s*\(Stripped\)$/i, '').trim() || built.sourceModel.title;
          const displayName = input.name?.trim() || `${baseTitle} (Stripped)`;
          const arrayBuf = built.bytes.buffer.slice(
            built.bytes.byteOffset,
            built.bytes.byteOffset + built.bytes.byteLength,
          ) as ArrayBuffer;

          const loadRes = await this.loadBufferInternal(
            engine,
            arrayBuf,
            built.fileName,
            'file',
            isAi,
            { displayName, suppressImportBanner: true },
          );
          if (!loadRes.ok) {
            return errorResult('wardrobe.stripVrm', loadRes.error.code, loadRes.error.message, {
              cause: loadRes.error.cause,
              hint: loadRes.error.hint,
            });
          }

          const removedK =
            built.summary.removedTriangles >= 1000
              ? `${(built.summary.removedTriangles / 1000).toFixed(1)}k`
              : String(built.summary.removedTriangles);
          useBenchStore
            .getState()
            .setLookNotice(`Saved "${displayName}" (−${removedK} tris).`);
          return okResult('wardrobe.stripVrm', {
            mode: 'saveCopy',
            fileName: built.fileName,
            summary: built.summary,
            scene: loadRes.data,
          });
        }

        case 'wardrobe.extractGlb': {
          if (!engine.getLoadedModelInfo()) {
            return errorResult('wardrobe.extractGlb', 'NO_MODEL_LOADED', 'No VRM model is currently open.');
          }
          const input = parsed.data as CommandInputMap['wardrobe.extractGlb'];
          const built = await this.buildExtractedGlb({
            scope: input.scope,
            itemId: input.itemId,
            itemIds: input.itemIds,
            name: input.name,
          });
          return okResult('wardrobe.extractGlb', {
            scope: input.scope,
            fileName: built.fileName,
            byteLength: built.bytes.byteLength,
            summary: built.summary,
            base64: uint8ArrayToBase64(built.bytes),
          });
        }

        case 'preset.list': {
          const presets = await this.refreshPresetsFromDb();
          return okResult('preset.list', { presets });
        }

        case 'preset.save': {
          const input = parsed.data as CommandInputMap['preset.save'];
          const changedValues = engine.captureLookValues(true);
          const values =
            input.onlyChanged && Object.keys(changedValues).length > 0
              ? changedValues
              : engine.captureLookValues(false);

          const now = Date.now();
          const existing = input.presetId
            ? useBenchStore.getState().presets.find((p) => p.id === input.presetId)
            : undefined;
          const record: ParameterPresetRecord = {
            id: existing?.id ?? input.presetId ?? makeRecordId('preset'),
            name: input.name,
            values,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };

          try {
            await putStoredPreset(record);
            await this.refreshPresetsFromDb();
          } catch {
            const current = useBenchStore.getState().presets;
            const next = [...current.filter((p) => p.id !== record.id), record];
            useBenchStore.getState().setPresets(next);
          }

          useBenchStore.getState().setLookNotice(`Saved preset "${record.name}".`);
          return okResult('preset.save', {
            preset: record,
            presets: useBenchStore.getState().presets,
          });
        }

        case 'preset.apply': {
          const input = parsed.data as CommandInputMap['preset.apply'];
          let targetName = '';
          let targetId: string | undefined;
          let targetValues: Record<string, number | boolean> = {};

          if (input.preset) {
            targetName = input.preset.name;
            targetValues = input.preset.values;
          } else if (input.presetId) {
            const presets = await this.refreshPresetsFromDb();
            const found = presets.find((p) => p.id === input.presetId);
            if (!found) {
              return errorResult(
                'preset.apply',
                'PRESET_NOT_FOUND',
                `Preset "${input.presetId}" was not found.`,
                { hint: 'Call look_presets with action="list" to see saved preset IDs.' },
              );
            }
            targetId = found.id;
            targetName = found.name;
            targetValues = found.values;
          }

          const { applied, skipped, state: look } = engine.applyLookPreset(targetValues);
          if (skipped.length > 0) {
            const preview = skipped.slice(0, 3).join(', ');
            const suffix = skipped.length > 3 ? ` +${skipped.length - 3} more` : '';
            useBenchStore
              .getState()
              .setLookNotice(
                `Applied "${targetName}" (${applied.length} set, ${skipped.length} skipped: ${preview}${suffix}).`,
              );
          } else {
            useBenchStore.getState().setLookNotice(`Applied "${targetName}".`);
          }

          return okResult('preset.apply', {
            presetId: targetId,
            presetName: targetName,
            applied,
            skipped,
            look,
            state: this.buildSceneState(engine),
          });
        }

        case 'preset.rename': {
          const input = parsed.data as CommandInputMap['preset.rename'];
          const updated = await renameStoredPreset(input.presetId, input.name);
          if (!updated) {
            return errorResult(
              'preset.rename',
              'PRESET_NOT_FOUND',
              `Preset "${input.presetId}" was not found.`,
            );
          }
          await this.refreshPresetsFromDb();
          return okResult('preset.rename', {
            preset: updated,
            presets: useBenchStore.getState().presets,
          });
        }

        case 'preset.delete': {
          const input = parsed.data as CommandInputMap['preset.delete'];
          const presetsBefore = await this.refreshPresetsFromDb();
          if (!presetsBefore.some((p) => p.id === input.presetId)) {
            return errorResult(
              'preset.delete',
              'PRESET_NOT_FOUND',
              `Preset "${input.presetId}" was not found.`,
            );
          }
          await deleteStoredPreset(input.presetId);
          await this.refreshPresetsFromDb();
          return okResult('preset.delete', {
            deletedId: input.presetId,
            presets: useBenchStore.getState().presets,
          });
        }

        case 'preset.import': {
          const input = parsed.data as CommandInputMap['preset.import'];
          const now = Date.now();
          const record: ParameterPresetRecord = {
            id: makeRecordId('preset'),
            name: input.preset.name,
            values: { ...input.preset.values },
            createdAt: now,
            updatedAt: now,
          };
          try {
            await putStoredPreset(record);
            await this.refreshPresetsFromDb();
          } catch {
            const current = useBenchStore.getState().presets;
            useBenchStore.getState().setPresets([...current, record]);
          }
          useBenchStore.getState().setLookNotice(`Imported preset "${record.name}".`);
          return okResult('preset.import', {
            preset: record,
            presets: useBenchStore.getState().presets,
          });
        }

        case 'reference.load': {
          const input = parsed.data as CommandInputMap['reference.load'];
          const media: ReferenceMediaState = {
            kind: input.kind,
            name: input.name,
            sourceUrl: input.url,
            isObjectUrl: input.isObjectUrl,
            durationSec: null,
            naturalWidth: null,
            naturalHeight: null,
            visible: input.visible,
            mode: input.mode,
            opacity: input.opacity,
            pipCorner: input.pipCorner,
            pipScale: input.pipScale,
            pipHeightRatio: input.pipHeightRatio,
            pipX: input.pipX,
            pipY: input.pipY,
            pipOpacity: input.pipOpacity,
            zoom: input.zoom,
            panX: input.panX,
            panY: input.panY,
            mirror: input.mirror,
            syncEnabled: input.syncEnabled,
            offsetSec: input.offsetSec,
            muted: input.muted,
            currentTimeSec: 0,
          };
          useBenchStore.getState().setReferenceMedia(media);
          await yieldPaintFrame();
          return okResult('reference.load', {
            reference: toReferenceSummary(useBenchStore.getState().referenceMedia),
            state: this.buildSceneState(engine),
          });
        }

        case 'reference.configure': {
          const input = parsed.data as CommandInputMap['reference.configure'];
          const current = useBenchStore.getState().referenceMedia;
          if (!current) {
            return errorResult(
              'reference.configure',
              'FILE_ERROR',
              'No reference video or image is currently loaded.',
              { hint: 'Load a reference video or pose image first.' },
            );
          }
          useBenchStore.getState().patchReferenceMedia(input);
          await yieldPaintFrame();
          return okResult('reference.configure', {
            reference: toReferenceSummary(useBenchStore.getState().referenceMedia),
            state: this.buildSceneState(engine),
          });
        }

        case 'reference.clear': {
          useBenchStore.getState().clearReferenceMedia();
          await yieldPaintFrame();
          return okResult('reference.clear', {
            reference: null,
            state: this.buildSceneState(engine),
          });
        }

        case 'reference.getState': {
          return okResult('reference.getState', {
            reference: toReferenceSummary(useBenchStore.getState().referenceMedia),
          });
        }

        case 'pose.sculptStart': {
          const input = parsed.data as CommandInputMap['pose.sculptStart'];
          const poseSculpt = engine.startPoseSculpt({
            timeSec: input.timeSec,
            clipId: input.clipId,
            mask: input.mask,
            createIfMissing: input.createIfMissing,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptStart', {
            poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'pose.sculptGet': {
          const poseSculpt = engine.getPoseSculptState();
          return okResult('pose.sculptGet', { poseSculpt });
        }

        case 'pose.sculptSet': {
          const input = parsed.data as CommandInputMap['pose.sculptSet'];
          const poseSculpt = engine.setPoseSculptBones({
            bones: input.bones,
            relative: input.relative,
            handPreset: normalizeHandPresetInput(input.handPreset),
            sculptPreset: input.sculptPreset,
            mirror: input.mirror,
            mask: input.mask,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptSet', { poseSculpt });
        }

        case 'pose.sculptIkSolve': {
          const input = parsed.data as CommandInputMap['pose.sculptIkSolve'];
          const poseSculpt = engine.solvePoseSculptIk({
            space: input.space,
            effectors: input.effectors,
            activeEffector: input.activeEffector,
            poleTargets: input.poleTargets,
            pins: input.pins,
            aids: input.aids,
            pushUndo: input.pushUndo,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptIkSolve', { poseSculpt });
        }

        case 'pose.sculptConfig': {
          const input = parsed.data as CommandInputMap['pose.sculptConfig'];
          const poseSculpt = engine.configurePoseSculpt({
            mode: input.mode,
            gizmoMode: input.gizmoMode,
            gizmoSpace: input.gizmoSpace,
            selectedHandle: input.selectedHandle,
            selectedBone: input.selectedBone,
            mask: input.mask,
            pins: input.pins,
            aids: input.aids,
            timeSec: input.timeSec,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptConfig', { poseSculpt });
        }

        case 'pose.sculptUndo': {
          const poseSculpt = engine.undoPoseSculpt();
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptUndo', { poseSculpt });
        }

        case 'pose.sculptRedo': {
          const poseSculpt = engine.redoPoseSculpt();
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptRedo', { poseSculpt });
        }

        case 'pose.sculptCreateClip': {
          const input = parsed.data as CommandInputMap['pose.sculptCreateClip'];
          const poseSculpt = engine.createPoseSculptClip({
            name: input.name,
            durationSec: input.durationSec,
            fps: input.fps,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptCreateClip', {
            poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'pose.sculptDeleteKeyframe': {
          const input = parsed.data as CommandInputMap['pose.sculptDeleteKeyframe'];
          const res = engine.deletePoseSculptKeyframe({
            clipId: input.clipId,
            keyframeId: input.keyframeId,
          });
          useBenchStore.getState().setPoseSculpt(res.poseSculpt);
          try {
            await updateStoredAnimationRetargetConfig(res.summary.clipId, res.summary.config);
          } catch {
            // Non-fatal if IndexedDB unavailable
          }
          return okResult('pose.sculptDeleteKeyframe', {
            retarget: res.summary,
            poseSculpt: res.poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'pose.sculptMirror': {
          const input = parsed.data as CommandInputMap['pose.sculptMirror'];
          const poseSculpt = engine.mirrorPoseSculpt({
            direction: input.direction,
            bones: input.bones,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptMirror', { poseSculpt });
        }

        case 'pose.sculptReset': {
          const input = parsed.data as CommandInputMap['pose.sculptReset'];
          const poseSculpt = engine.resetPoseSculpt({
            bones: input.bones,
          });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptReset', { poseSculpt });
        }

        case 'pose.sculptStamp': {
          const input = parsed.data as CommandInputMap['pose.sculptStamp'];
          const res = engine.stampPoseSculptKeyframe({
            clipId: input.clipId,
            id: input.id,
            timeSec: input.timeSec,
            startSec: input.startSec,
            endSec: input.endSec,
            fadeInSec: input.fadeInSec,
            fadeOutSec: input.fadeOutSec,
            mask: input.mask,
            bones: input.bones,
            hipsPositionDelta: input.hipsPositionDelta,
            strength: input.strength,
            ease: input.ease,
            label: input.label,
            exitAfterStamp: input.exitAfterStamp,
          });
          useBenchStore.getState().setPoseSculpt(res.poseSculpt);
          useBenchStore.getState().setAnimationError(null);
          try {
            await updateStoredAnimationRetargetConfig(res.summary.clipId, res.summary.config);
          } catch {
            // Non-fatal if IndexedDB unavailable
          }
          return okResult('pose.sculptStamp', {
            keyframe: res.keyframe,
            retarget: res.summary,
            poseSculpt: res.poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'pose.sculptSequence': {
          const input = parsed.data as CommandInputMap['pose.sculptSequence'];
          const res = engine.buildPoseSculptSequence({
            name: input.name,
            durationSec: input.durationSec,
            fps: input.fps,
            space: input.space,
            interpolation: input.interpolation,
            overlapSec: input.overlapSec,
            breathing: input.breathing,
            autoFootPins: input.autoFootPins,
            loop: input.loop,
            loopBlendSec: input.loopBlendSec,
            autoBlink: input.autoBlink,
            floorLock: input.floorLock,
            autoBalance: input.autoBalance,
            chainStiffness: input.chainStiffness,
            play: input.play,
            exitAfter: input.exitAfter,
            analyze: input.analyze,
            keyframes: input.keyframes.map((kf) => ({
              ...kf,
              handPreset: normalizeHandPresetInput(kf.handPreset),
            })),
          });
          useBenchStore.getState().setPoseSculpt(res.poseSculpt);
          useBenchStore.getState().setAnimation(res.state);
          useBenchStore.getState().setAnimationError(null);
          try {
            await updateStoredAnimationRetargetConfig(res.summary.clipId, res.summary.config);
          } catch {
            // Non-fatal if IndexedDB unavailable
          }
          return okResult('pose.sculptSequence', {
            clipId: res.clipId,
            name: res.name,
            duration: res.duration,
            keyframeCount: res.keyframeCount,
            footPinCount: res.footPinCount,
            rigMetrics: res.rigMetrics,
            keyframes: res.keyframes,
            analysis: res.analysis,
            retarget: res.summary,
            poseSculpt: res.poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'pose.sculptExit': {
          const input = parsed.data as CommandInputMap['pose.sculptExit'];
          const poseSculpt = engine.exitPoseSculpt({ restoreFrame: input.restoreFrame });
          useBenchStore.getState().setPoseSculpt(poseSculpt);
          return okResult('pose.sculptExit', {
            poseSculpt,
            state: this.buildSceneState(engine),
          });
        }

        case 'sceneObject.add': {
          const input = parsed.data as CommandInputMap['sceneObject.add'];
          const scaleTuple: Vec3Tuple | undefined =
            typeof input.scale === 'number'
              ? [input.scale, input.scale, input.scale]
              : input.scale;
          const baseOpts = {
            id: input.id,
            name: input.name,
            role: input.role,
            position: input.position,
            rotationDeg: input.rotationDeg,
            scale: scaleTuple,
            parent: input.parent,
            locked: input.locked,
            visible: input.visible,
            materialMode: input.materialMode,
            hideStudioFloor: input.hideStudioFloor,
            colorTint: input.colorTint,
            select: input.select,
          };

          let created: SceneObjectSummary;
          if (input.source === 'buffer') {
            const buffer = base64ToArrayBuffer(input.base64);
            const hash = await computeBytesHash(buffer);
            await putStoredSceneAsset({
              hash,
              fileName: input.fileName,
              mimeType: input.mimeType,
              mtlText: input.mtlText,
              sizeBytes: buffer.byteLength,
              addedAt: Date.now(),
              buffer: buffer.slice(0),
            });
            created = await engine.addSceneObjectFromBuffer(buffer, input.fileName, {
              ...baseOpts,
              assetHash: hash,
              mtlText: input.mtlText,
              mimeType: input.mimeType,
            });
          } else if (input.source === 'url') {
            const res = await fetch(input.url);
            if (!res.ok) {
              return errorResult('sceneObject.add', 'LOAD_FAILED', `Could not fetch object URL (HTTP ${res.status}).`);
            }
            const buffer = await res.arrayBuffer();
            const fileName = input.fileName ?? extractFileNameFromUrl(input.url);
            const hash = await computeBytesHash(buffer);
            await putStoredSceneAsset({
              hash,
              fileName,
              sizeBytes: buffer.byteLength,
              addedAt: Date.now(),
              buffer: buffer.slice(0),
            });
            created = await engine.addSceneObjectFromBuffer(buffer, fileName, {
              ...baseOpts,
              assetHash: hash,
              sourceUrl: input.url,
            });
          } else {
            created = await engine.addSceneMediaFromUrl(
              input.url,
              input.mediaKind,
              input.name ?? (input.mediaKind === 'video' ? 'Stage Video' : 'Stage Image'),
              baseOpts,
            );
          }
          this.persistSessionScene(engine);
          return okResult('sceneObject.add', {
            object: created,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.list': {
          return okResult('sceneObject.list', engine.getSceneObjectsState());
        }

        case 'sceneObject.get': {
          const input = parsed.data as CommandInputMap['sceneObject.get'];
          const obj = engine.getSceneObject(input.objectId);
          if (!obj) {
            return errorResult('sceneObject.get', 'FILE_ERROR', `Scene object "${input.objectId}" not found.`);
          }
          return okResult('sceneObject.get', { object: obj });
        }

        case 'sceneObject.select': {
          const input = parsed.data as CommandInputMap['sceneObject.select'];
          const sceneObjects = engine.selectSceneObject(input.objectId, input.transformMode);
          useBenchStore.getState().setSceneObjects(sceneObjects);
          return okResult('sceneObject.select', { sceneObjects });
        }

        case 'sceneObject.update': {
          const input = parsed.data as CommandInputMap['sceneObject.update'];
          const scaleTuple: Vec3Tuple | undefined =
            typeof input.scale === 'number'
              ? [input.scale, input.scale, input.scale]
              : input.scale;
          const updated = engine.updateSceneObject(input.objectId, {
            name: input.name,
            role: input.role,
            visible: input.visible,
            locked: input.locked,
            materialMode: input.materialMode,
            castShadow: input.castShadow,
            receiveShadow: input.receiveShadow,
            hideStudioFloor: input.hideStudioFloor,
            position: input.position,
            rotationDeg: input.rotationDeg,
            scale: scaleTuple,
            activeEmbeddedClip: input.activeEmbeddedClip,
            embeddedClipSpeed: input.embeddedClipSpeed,
            embeddedClipLoop: input.embeddedClipLoop,
          });
          this.persistSessionScene(engine);
          return okResult('sceneObject.update', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.ground': {
          const input = parsed.data as CommandInputMap['sceneObject.ground'];
          const updated = engine.groundSceneObject(input.objectId, input.targetY);
          this.persistSessionScene(engine);
          return okResult('sceneObject.ground', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.placeOn': {
          const input = parsed.data as CommandInputMap['sceneObject.placeOn'];
          const updated = engine.placeSceneObjectOn(input.objectId, input.targetObjectId, {
            surfaceId: input.surfaceId,
            offset: input.offset,
            parentToTarget: input.parentToTarget,
          });
          this.persistSessionScene(engine);
          return okResult('sceneObject.placeOn', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.attach': {
          const input = parsed.data as CommandInputMap['sceneObject.attach'];
          const updated = engine.attachSceneObject(input.objectId, input.parent, {
            preserveWorldPose: input.preserveWorldPose,
            snapGripToBone: input.snapGripToBone,
            localPosition: input.localPosition,
            localRotationDeg: input.localRotationDeg,
            localScale: input.localScale,
            recordAtTimeSec: input.recordAtTimeSec,
            inertiaLagSec: input.inertiaLagSec,
            label: input.label,
          });
          this.persistSessionScene(engine);
          return okResult('sceneObject.attach', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.setAnchor': {
          const input = parsed.data as CommandInputMap['sceneObject.setAnchor'];
          const updated = engine.setSceneObjectAnchor(input.objectId, input.anchor);
          this.persistSessionScene(engine);
          return okResult('sceneObject.setAnchor', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.animate': {
          const input = parsed.data as CommandInputMap['sceneObject.animate'];
          const updated = engine.animateSceneObject(input.objectId, {
            transformKeyframes: input.transformKeyframes?.map((k, idx) => ({
              id: k.id ?? `tkf-${idx + 1}`,
              timeSec: k.timeSec,
              position: k.position,
              rotationDeg: k.rotationDeg ?? [0, 0, 0],
              scale: k.scale ?? [1, 1, 1],
              ease: k.ease ?? 'smoothstep',
              ...(k.label ? { label: k.label } : {}),
            })),
            ownershipKeyframes: input.ownershipKeyframes?.map((k, idx) => ({
              id: k.id ?? `own-${idx + 1}`,
              timeSec: k.timeSec,
              parent: k.parent,
              localPosition: k.localPosition ?? [0, 0, 0],
              localRotationDeg: k.localRotationDeg ?? [0, 0, 0],
              localScale: k.localScale ?? [1, 1, 1],
              ...(k.inertiaLagSec !== undefined ? { inertiaLagSec: k.inertiaLagSec } : {}),
              ...(k.label ? { label: k.label } : {}),
            })),
            reverseIkBindings: input.reverseIkBindings?.map((b, idx) => ({
              id: b.id ?? `rik-${idx + 1}`,
              startSec: b.startSec,
              endSec: b.endSec,
              fadeInSec: b.fadeInSec ?? 0.15,
              fadeOutSec: b.fadeOutSec ?? 0.15,
              effector: b.effector,
              anchorId: b.anchorId,
              weight: b.weight ?? 1,
              matchRotation: b.matchRotation ?? true,
              ...(b.offset ? { offset: b.offset } : {}),
              enabled: b.enabled ?? true,
              ...(b.label ? { label: b.label } : {}),
            })),
            stampTransformAtTimeSec: input.stampTransformAtTimeSec,
            clearTrack: input.clearTrack,
          });
          this.persistSessionScene(engine);
          return okResult('sceneObject.animate', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.replaceMesh': {
          const input = parsed.data as CommandInputMap['sceneObject.replaceMesh'];
          const buffer = base64ToArrayBuffer(input.base64);
          const hash = await computeBytesHash(buffer);
          await putStoredSceneAsset({
            hash,
            fileName: input.fileName,
            mimeType: input.mimeType,
            mtlText: input.mtlText,
            sizeBytes: buffer.byteLength,
            addedAt: Date.now(),
            buffer: buffer.slice(0),
          });
          const updated = await engine.replaceSceneObjectMesh(input.objectId, buffer, input.fileName, {
            mtlText: input.mtlText,
            mimeType: input.mimeType,
            assetHash: hash,
          });
          this.persistSessionScene(engine);
          return okResult('sceneObject.replaceMesh', {
            object: updated,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'sceneObject.remove': {
          const input = parsed.data as CommandInputMap['sceneObject.remove'];
          const sceneObjects = engine.removeSceneObject(input.objectId, input.all);
          this.persistSessionScene(engine);
          return okResult('sceneObject.remove', { sceneObjects });
        }

        case 'sceneObject.exportProject': {
          const input = parsed.data as CommandInputMap['sceneObject.exportProject'];
          const project = engine.exportSceneProject(input.name);
          return okResult('sceneObject.exportProject', { project });
        }

        case 'sceneObject.importProject': {
          const input = parsed.data as CommandInputMap['sceneObject.importProject'];
          const res = await this.importSceneProjectIntoEngine(
            engine,
            input.project,
            input.clearExisting,
          );
          this.persistSessionScene(engine);
          return okResult('sceneObject.importProject', {
            ...res,
            sceneObjects: engine.getSceneObjectsState(),
          });
        }

        case 'viewport.screenshot': {
          const input = parsed.data as CommandInputMap['viewport.screenshot'];
          const shot = engine.captureScreenshot({
            maxWidth: input.maxWidth,
            format: input.format,
            quality: input.quality,
            includeReference: input.includeReference,
            pass: input.pass,
            includeHud: input.includeHud,
            includeMarkers: input.includeMarkers,
            includeMeasurements: input.includeMeasurements,
            includeHeightRuler: input.includeHeightRuler,
          });
          return okResult('viewport.screenshot', shot);
        }
      }
    } catch (err) {
      if (err instanceof RetargetPipelineError) {
        return errorResult(commandName, err.code, err.message, {
          hint: err.hint,
        });
      }
      const msg = err instanceof Error ? err.message : 'Unexpected command execution error.';
      if (msg === 'NO_MODEL_LOADED') {
        return errorResult(commandName, 'NO_MODEL_LOADED', 'No VRM model is currently loaded.', {
          hint: 'Load or select a VRM model first.',
        });
      }
      if (msg === 'NO_ANIMATION_LOADED') {
        return errorResult(
          commandName,
          'NO_ANIMATION_LOADED',
          'No matching animation clip is loaded. Load an animation first.',
        );
      }
      return errorResult(commandName, 'INTERNAL_ERROR', msg);
    }
  }
}

export type CommandNameUnion = CommandName;
