export const DEFAULT_SAMPLE_URL =
  'https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples/Seed-san/vrm/Seed-san.vrm';

const SAMPLE_URL_STORAGE_KEY = 'vrm-playground.sample-url';
const DB_NAME = 'vrm-playground-cache';
const DB_VERSION = 1;
const STORE_NAME = 'models';

export interface CachedSampleRecord {
  url: string;
  fileName: string;
  buffer: ArrayBuffer;
  size: number;
  cachedAt: number;
}

/**
 * Converts common web-viewer file URLs (such as GitHub `/blob/` links) into
 * direct CORS-friendly raw binary URLs so users can paste links directly.
 */
export function normalizeModelUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      // /<owner>/<repo>/blob/<ref>/<path...>
      if (parts.length >= 5 && parts[2] === 'blob') {
        const [owner, repo, , ref, ...rest] = parts;
        return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}`;
      }
    }
  } catch {
    // Return trimmed input; validation happens during fetch
  }
  return trimmed;
}

export function getStoredSampleUrl(): string {
  try {
    const saved = window.localStorage.getItem(SAMPLE_URL_STORAGE_KEY);
    if (saved && saved.trim().length > 0) return normalizeModelUrl(saved);
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return DEFAULT_SAMPLE_URL;
}

export function setStoredSampleUrl(url: string): string {
  const cleaned = normalizeModelUrl(url) || DEFAULT_SAMPLE_URL;
  try {
    window.localStorage.setItem(SAMPLE_URL_STORAGE_KEY, cleaned);
  } catch {
    // Ignore storage access errors
  }
  return cleaned;
}

export function extractFileNameFromUrl(url: string): string {
  try {
    const parsed = new URL(normalizeModelUrl(url));
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    if (segment) return decodeURIComponent(segment);
  } catch {
    // Fallback below
  }
  return 'sample.vrm';
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'url' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open local cache database.'));
  });
}

export async function getCachedSample(url: string): Promise<CachedSampleRecord | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(url);
      req.onsuccess = () => resolve((req.result as CachedSampleRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function putCachedSample(
  url: string,
  fileName: string,
  buffer: ArrayBuffer,
): Promise<void> {
  const db = await openCacheDb();
  const record: CachedSampleRecord = {
    url,
    fileName,
    buffer,
    size: buffer.byteLength,
    cachedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to write model to local cache.'));
    };
  });
}

export async function clearCachedSamples(): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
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

export async function fetchSampleWithProgress(
  url: string,
  onProgress?: (progress: number | null) => void,
): Promise<ArrayBuffer> {
  const normalized = normalizeModelUrl(url);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalized);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('Sample URL must use http:// or https://.');
    }
  } catch (err) {
    throw new Error(
      err instanceof Error ? err.message : 'Invalid sample model URL.',
    );
  }

  let response: Response;
  try {
    response = await fetch(parsedUrl.toString(), { mode: 'cors' });
  } catch {
    throw new Error(
      navigator.onLine
        ? 'Could not reach the sample model URL (network or CORS blocked).'
        : 'You are offline and this sample model is not cached yet.',
    );
  }

  if (!response.ok) {
    throw new Error(`Sample download failed (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

  if (!response.body || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    onProgress?.(null);
    return await response.arrayBuffer();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onProgress?.(Math.min(1, received / totalBytes));
    }
  }

  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}
