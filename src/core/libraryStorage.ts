import type { JsonTimeline } from './jsonTimeline';
import type { RetargetConfig } from './retarget/types';
import type {
  AnimationFormat,
  LibraryStats,
  ModelHealthSummary,
  ModelLibraryItem,
  ParameterPresetRecord,
  VrmFileMetadata,
} from './types';

const LIBRARY_DB_NAME = 'vrm-playground-library';
const LIBRARY_DB_VERSION = 3;
const MODELS_STORE = 'models';
const ANIMATIONS_STORE = 'animations';
const PRESETS_STORE = 'presets';
const SCENE_ASSETS_STORE = 'scene_assets';

const SESSION_STORAGE_KEY = 'vrm-playground.session.v1';
const SESSION_SCENE_PROJECT_KEY = 'vrm-playground.scene-project.v1';

export interface StoredModelMeta {
  id: string;
  hash: string;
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
  meta?: VrmFileMetadata;
  thumbnailDataUrl?: string;
  healthSummary?: ModelHealthSummary;
}

export interface StoredModelRecord extends StoredModelMeta {
  buffer: ArrayBuffer;
}

export interface StoredAnimationRecord {
  id: string;
  hash: string;
  name: string;
  fileName: string;
  format: AnimationFormat;
  sizeBytes: number;
  duration: number;
  boneCount: number;
  expressionCount: number;
  defaultLoop?: boolean;
  addedAt: number;
  buffer?: ArrayBuffer;
  jsonTimeline?: JsonTimeline;
  retargetConfig?: RetargetConfig;
}

export interface SessionSelection {
  lastActiveModelId: string | null;
  lastActiveAnimationId: string | null;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Deterministic 128-bit content hash over raw bytes + length.
 * Uses Web Crypto SHA-256 when available (HTTPS/localhost), and falls back to a fast
 * 4-lane 128-bit avalanche hash on non-secure HTTP LAN contexts (e.g. phone on LAN IP).
 */
export async function computeBytesHash(input: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes.slice());
      const out = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < out.length; i++) {
        hex += out[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // Fall through to pure-JS hash
    }
  }

  // Fast 4-lane 128-bit FNV/Murmur-style fallback (runs in <10ms even on 30MB VRMs)
  let h0 = (0x811c9dc5 ^ bytes.byteLength) >>> 0;
  let h1 = (0x9e3779b9 ^ (bytes.byteLength * 2654435761)) >>> 0;
  let h2 = 0x85ebca6b >>> 0;
  let h3 = 0xc2b2ae35 >>> 0;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fullWords = bytes.byteLength >>> 2;
  for (let i = 0; i < fullWords; i++) {
    const w = view.getUint32(i << 2, true);
    h0 = Math.imul(h0 ^ w, 0x01000193) >>> 0;
    h1 = Math.imul((h1 + w) >>> 0, 0x85ebca6b) >>> 0;
    h2 = Math.imul(h2 ^ ((w << 13) | (w >>> 19)), 0xc2b2ae35) >>> 0;
    h3 = (h3 + Math.imul(w ^ h0, 0x27d4eb2d)) >>> 0;
  }

  for (let i = fullWords << 2; i < bytes.byteLength; i++) {
    const b = bytes[i];
    h0 = Math.imul(h0 ^ b, 0x01000193) >>> 0;
    h1 = Math.imul((h1 + b) >>> 0, 0x85ebca6b) >>> 0;
    h2 = Math.imul(h2 ^ (b * 31), 0xc2b2ae35) >>> 0;
    h3 = (h3 + b + h1) >>> 0;
  }

  // Final avalanche mix
  const mix = (x: number) => {
    x ^= x >>> 16;
    x = Math.imul(x, 0x85ebca6b) >>> 0;
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35) >>> 0;
    x ^= x >>> 16;
    return x >>> 0;
  };

  return (
    mix(h0 ^ h2).toString(16).padStart(8, '0') +
    mix(h1 ^ h3).toString(16).padStart(8, '0') +
    mix(h2 ^ h1).toString(16).padStart(8, '0') +
    mix(h3 ^ h0).toString(16).padStart(8, '0')
  );
}

export async function computeJsonHash(obj: unknown): Promise<string> {
  const canonical = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(canonical);
  return computeBytesHash(bytes);
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(LIBRARY_DB_NAME, LIBRARY_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MODELS_STORE)) {
        const store = db.createObjectStore(MODELS_STORE, { keyPath: 'id' });
        store.createIndex('hash', 'hash', { unique: false });
      }
      if (!db.objectStoreNames.contains(ANIMATIONS_STORE)) {
        const store = db.createObjectStore(ANIMATIONS_STORE, { keyPath: 'id' });
        store.createIndex('hash', 'hash', { unique: false });
      }
      if (!db.objectStoreNames.contains(PRESETS_STORE)) {
        db.createObjectStore(PRESETS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SCENE_ASSETS_STORE)) {
        db.createObjectStore(SCENE_ASSETS_STORE, { keyPath: 'hash' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local library database.'));
  });
}

function stripModelBuffer(rec: StoredModelRecord): StoredModelMeta {
  return {
    id: rec.id,
    hash: rec.hash,
    name: rec.name,
    fileName: rec.fileName,
    sizeBytes: rec.sizeBytes,
    vrmVersion: rec.vrmVersion,
    source: rec.source,
    triangleCount: rec.triangleCount,
    meshCount: rec.meshCount,
    boneCount: rec.boneCount,
    ...(rec.springBoneCount !== undefined ? { springBoneCount: rec.springBoneCount } : {}),
    ...(rec.materialCount !== undefined ? { materialCount: rec.materialCount } : {}),
    ...(rec.drawCalls !== undefined ? { drawCalls: rec.drawCalls } : {}),
    ...(rec.textureMemoryBytes !== undefined ? { textureMemoryBytes: rec.textureMemoryBytes } : {}),
    height: rec.height,
    addedAt: rec.addedAt,
    ...(rec.meta ? { meta: rec.meta } : {}),
    ...(rec.thumbnailDataUrl ? { thumbnailDataUrl: rec.thumbnailDataUrl } : {}),
    ...(rec.healthSummary ? { healthSummary: rec.healthSummary } : {}),
  };
}

export async function listStoredModelsMeta(): Promise<StoredModelMeta[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredModelMeta[]>((resolve, reject) => {
      const tx = db.transaction(MODELS_STORE, 'readonly');
      const store = tx.objectStore(MODELS_STORE);
      const items: StoredModelMeta[] = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          items.push(stripModelBuffer(cursor.value as StoredModelRecord));
          cursor.continue();
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
      tx.oncomplete = () => {
        db.close();
        items.sort((a, b) => a.addedAt - b.addedAt);
        resolve(items);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    return [];
  }
}

export async function getStoredModelRecord(id: string): Promise<StoredModelRecord | null> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredModelRecord | null>((resolve, reject) => {
      const tx = db.transaction(MODELS_STORE, 'readonly');
      const req = tx.objectStore(MODELS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredModelRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function findStoredModelByHash(hash: string): Promise<StoredModelMeta | null> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredModelMeta | null>((resolve, reject) => {
      const tx = db.transaction(MODELS_STORE, 'readonly');
      const idx = tx.objectStore(MODELS_STORE).index('hash');
      const req = idx.get(hash);
      req.onsuccess = () => {
        const found = req.result as StoredModelRecord | undefined;
        resolve(found ? stripModelBuffer(found) : null);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function putStoredModel(record: StoredModelRecord): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MODELS_STORE, 'readwrite');
    tx.objectStore(MODELS_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save model to local library (storage may be full).'));
    };
  });
}

export async function renameStoredModel(id: string, name: string): Promise<StoredModelMeta | null> {
  const db = await openLibraryDb();
  return await new Promise<StoredModelMeta | null>((resolve, reject) => {
    const tx = db.transaction(MODELS_STORE, 'readwrite');
    const store = tx.objectStore(MODELS_STORE);
    const getReq = store.get(id);
    let updated: StoredModelMeta | null = null;
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredModelRecord | undefined;
      if (!existing) return;
      const next: StoredModelRecord = { ...existing, name };
      store.put(next);
      updated = stripModelBuffer(next);
    };
    tx.oncomplete = () => {
      db.close();
      resolve(updated);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function updateStoredModelDetails(
  id: string,
  details: Pick<
    StoredModelMeta,
    | 'springBoneCount'
    | 'materialCount'
    | 'drawCalls'
    | 'textureMemoryBytes'
    | 'meta'
    | 'thumbnailDataUrl'
    | 'healthSummary'
  >,
): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MODELS_STORE, 'readwrite');
      const store = tx.objectStore(MODELS_STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredModelRecord | undefined;
        if (!existing) return;
        store.put({
          ...existing,
          ...details,
        });
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Non-fatal metadata backfill
  }
}

export async function deleteStoredModel(id: string): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MODELS_STORE, 'readwrite');
    tx.objectStore(MODELS_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearStoredModels(): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MODELS_STORE, 'readwrite');
      tx.objectStore(MODELS_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore if unavailable
  }
}

export async function listStoredAnimations(): Promise<StoredAnimationRecord[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredAnimationRecord[]>((resolve, reject) => {
      const tx = db.transaction(ANIMATIONS_STORE, 'readonly');
      const req = tx.objectStore(ANIMATIONS_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredAnimationRecord[] | undefined) ?? [];
        items.sort((a, b) => a.addedAt - b.addedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function findStoredAnimationByHash(hash: string): Promise<StoredAnimationRecord | null> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredAnimationRecord | null>((resolve, reject) => {
      const tx = db.transaction(ANIMATIONS_STORE, 'readonly');
      const req = tx.objectStore(ANIMATIONS_STORE).index('hash').get(hash);
      req.onsuccess = () => resolve((req.result as StoredAnimationRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function putStoredAnimation(record: StoredAnimationRecord): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ANIMATIONS_STORE, 'readwrite');
    tx.objectStore(ANIMATIONS_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save animation to local library.'));
    };
  });
}

export async function renameStoredAnimation(
  id: string,
  name: string,
): Promise<StoredAnimationRecord | null> {
  const db = await openLibraryDb();
  return await new Promise<StoredAnimationRecord | null>((resolve, reject) => {
    const tx = db.transaction(ANIMATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ANIMATIONS_STORE);
    const getReq = store.get(id);
    let updated: StoredAnimationRecord | null = null;
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredAnimationRecord | undefined;
      if (!existing) return;
      const next: StoredAnimationRecord = { ...existing, name };
      store.put(next);
      updated = next;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(updated);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function updateStoredAnimationRetargetConfig(
  id: string,
  retargetConfig: RetargetConfig,
): Promise<StoredAnimationRecord | null> {
  const db = await openLibraryDb();
  return await new Promise<StoredAnimationRecord | null>((resolve, reject) => {
    const tx = db.transaction(ANIMATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ANIMATIONS_STORE);
    const getReq = store.get(id);
    let updated: StoredAnimationRecord | null = null;
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredAnimationRecord | undefined;
      if (!existing) return;
      const next: StoredAnimationRecord = { ...existing, retargetConfig };
      store.put(next);
      updated = next;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(updated);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteStoredAnimation(id: string): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ANIMATIONS_STORE, 'readwrite');
    tx.objectStore(ANIMATIONS_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearStoredAnimations(): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANIMATIONS_STORE, 'readwrite');
      tx.objectStore(ANIMATIONS_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore if unavailable
  }
}

export function getLastSessionSelection(): SessionSelection {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return { lastActiveModelId: null, lastActiveAnimationId: null };
    const parsed = JSON.parse(raw) as Partial<SessionSelection>;
    return {
      lastActiveModelId: typeof parsed.lastActiveModelId === 'string' ? parsed.lastActiveModelId : null,
      lastActiveAnimationId:
        typeof parsed.lastActiveAnimationId === 'string' ? parsed.lastActiveAnimationId : null,
    };
  } catch {
    return { lastActiveModelId: null, lastActiveAnimationId: null };
  }
}

function writeSessionSelection(next: SessionSelection): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function setLastSessionModelId(modelId: string | null): void {
  const cur = getLastSessionSelection();
  writeSessionSelection({ ...cur, lastActiveModelId: modelId });
}

export function setLastSessionAnimationId(animationId: string | null): void {
  const cur = getLastSessionSelection();
  writeSessionSelection({ ...cur, lastActiveAnimationId: animationId });
}

export async function listStoredPresets(): Promise<ParameterPresetRecord[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<ParameterPresetRecord[]>((resolve, reject) => {
      const tx = db.transaction(PRESETS_STORE, 'readonly');
      const req = tx.objectStore(PRESETS_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as ParameterPresetRecord[] | undefined) ?? [];
        items.sort((a, b) => a.createdAt - b.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function putStoredPreset(record: ParameterPresetRecord): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PRESETS_STORE, 'readwrite');
    tx.objectStore(PRESETS_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save preset to local storage.'));
    };
  });
}

export async function renameStoredPreset(
  id: string,
  name: string,
): Promise<ParameterPresetRecord | null> {
  const db = await openLibraryDb();
  return await new Promise<ParameterPresetRecord | null>((resolve, reject) => {
    const tx = db.transaction(PRESETS_STORE, 'readwrite');
    const store = tx.objectStore(PRESETS_STORE);
    const getReq = store.get(id);
    let updated: ParameterPresetRecord | null = null;
    getReq.onsuccess = () => {
      const existing = getReq.result as ParameterPresetRecord | undefined;
      if (!existing) return;
      const next: ParameterPresetRecord = { ...existing, name, updatedAt: Date.now() };
      store.put(next);
      updated = next;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(updated);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteStoredPreset(id: string): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PRESETS_STORE, 'readwrite');
    tx.objectStore(PRESETS_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearStoredPresets(): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PRESETS_STORE, 'readwrite');
      tx.objectStore(PRESETS_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore if unavailable
  }
}

export interface ExportedPresetPayload {
  format: 'vrm-playground-preset';
  version: '1.0';
  name: string;
  values: Record<string, number | boolean>;
}

export function serializePresetForExport(preset: {
  name: string;
  values: Record<string, number | boolean>;
}): ExportedPresetPayload {
  return {
    format: 'vrm-playground-preset',
    version: '1.0',
    name: preset.name,
    values: { ...preset.values },
  };
}

export function toModelLibraryItems(
  metas: StoredModelMeta[],
  activeModelId: string | null,
): ModelLibraryItem[] {
  return metas.map((m) => ({
    id: m.id,
    name: m.name,
    fileName: m.fileName,
    sizeBytes: m.sizeBytes,
    vrmVersion: m.vrmVersion,
    source: m.source,
    triangleCount: m.triangleCount,
    meshCount: m.meshCount,
    boneCount: m.boneCount,
    ...(m.springBoneCount !== undefined ? { springBoneCount: m.springBoneCount } : {}),
    ...(m.materialCount !== undefined ? { materialCount: m.materialCount } : {}),
    ...(m.drawCalls !== undefined ? { drawCalls: m.drawCalls } : {}),
    ...(m.textureMemoryBytes !== undefined ? { textureMemoryBytes: m.textureMemoryBytes } : {}),
    height: m.height,
    addedAt: m.addedAt,
    active: m.id === activeModelId,
    ...(m.meta ? { meta: m.meta } : {}),
    ...(m.thumbnailDataUrl ? { thumbnailDataUrl: m.thumbnailDataUrl } : {}),
    ...(m.healthSummary ? { healthSummary: m.healthSummary } : {}),
  }));
}

export function computeLibraryStats(
  models: Array<{ sizeBytes: number }>,
  animations: Array<{ sizeBytes: number }>,
): LibraryStats {
  let modelBytes = 0;
  for (const m of models) modelBytes += m.sizeBytes || 0;
  let animationBytes = 0;
  for (const a of animations) animationBytes += a.sizeBytes || 0;
  return {
    modelCount: models.length,
    modelBytes,
    animationCount: animations.length,
    animationBytes,
    totalBytes: modelBytes + animationBytes,
  };
}

export interface StoredSceneAssetRecord {
  hash: string;
  fileName: string;
  mimeType?: string;
  mtlText?: string;
  sizeBytes: number;
  addedAt: number;
  buffer: ArrayBuffer;
}

export async function putStoredSceneAsset(record: StoredSceneAssetRecord): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SCENE_ASSETS_STORE, 'readwrite');
      tx.objectStore(SCENE_ASSETS_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore IndexedDB quota/unavailability gracefully
  }
}

export async function getStoredSceneAsset(hash: string): Promise<StoredSceneAssetRecord | null> {
  try {
    const db = await openLibraryDb();
    return await new Promise<StoredSceneAssetRecord | null>((resolve, reject) => {
      const tx = db.transaction(SCENE_ASSETS_STORE, 'readonly');
      const req = tx.objectStore(SCENE_ASSETS_STORE).get(hash);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredSceneAssetRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export function saveSessionSceneProject(doc: unknown | null): void {
  try {
    if (!doc) {
      window.localStorage.removeItem(SESSION_SCENE_PROJECT_KEY);
    } else {
      window.localStorage.setItem(SESSION_SCENE_PROJECT_KEY, JSON.stringify(doc));
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadSessionSceneProject(): unknown | null {
  try {
    const raw = window.localStorage.getItem(SESSION_SCENE_PROJECT_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
