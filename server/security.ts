import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

// Unambiguous uppercase alphanumeric set (omits 0, O, 1, I, L for easy phone entry)
const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const MAX_LOCAL_VRM_BYTES = 150 * 1024 * 1024; // 150 MB

export function resolvePairingToken(): string {
  const configured = process.env.VRM_BENCH_TOKEN?.trim();
  if (configured && configured.length >= 4) {
    return configured.toUpperCase();
  }
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return code;
}

export function timingSafeTokenEquals(candidate: string, expected: string): boolean {
  const normCandidate = candidate.trim().toUpperCase();
  const normExpected = expected.trim().toUpperCase();
  if (normCandidate.length === 0 || normCandidate.length !== normExpected.length) {
    return false;
  }
  const a = Buffer.from(normCandidate, 'utf8');
  const b = Buffer.from(normExpected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isLoopbackAddress(remoteAddress: string | undefined | null): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

function isLocalHostname(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  // Strip optional port while preserving IPv6 brackets
  const host = hostHeader.trim().toLowerCase();
  if (host === 'localhost' || host.startsWith('localhost:')) return true;
  if (host === '127.0.0.1' || host.startsWith('127.0.0.1:')) return true;
  if (host === '[::1]' || host.startsWith('[::1]:')) return true;
  return false;
}

/** Extra web origins allowed to drive the local bridge (the hosted page). Comma-separated override. */
export const ALLOWED_WEB_ORIGINS = (process.env.VRM_BENCH_ALLOWED_ORIGINS ?? 'https://vroid.wtf.mom')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export function isAllowedWebOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader) && ALLOWED_WEB_ORIGINS.includes(originHeader!);
}

function isTrustedOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true; // Non-browser local clients (curl, MCP SDK, stdio proxy)
  if (isAllowedWebOrigin(originHeader)) return true;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

/**
 * Verifies that an HTTP request originates from the local machine (loopback socket,
 * localhost Host header to block DNS rebinding, and absent or localhost Origin header).
 */
export function isTrustedLocalRequest(req: IncomingMessage): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!isLocalHostname(req.headers.host)) return false;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!isTrustedOrigin(origin)) return false;
  return true;
}

export class PairingRateLimiter {
  private readonly failures = new Map<string, number[]>();
  private readonly maxFailures: number;
  private readonly windowMs: number;

  constructor(maxFailures = 12, windowMs = 60_000) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
  }

  public isBlocked(ip: string): boolean {
    const now = Date.now();
    const list = this.failures.get(ip);
    if (!list) return false;
    const recent = list.filter((ts) => now - ts < this.windowMs);
    if (recent.length === 0) {
      this.failures.delete(ip);
      return false;
    }
    this.failures.set(ip, recent);
    return recent.length >= this.maxFailures;
  }

  public recordFailure(ip: string): void {
    const now = Date.now();
    const list = this.failures.get(ip) ?? [];
    const recent = list.filter((ts) => now - ts < this.windowMs);
    recent.push(now);
    this.failures.set(ip, recent);
  }

  public reset(ip: string): void {
    this.failures.delete(ip);
  }
}

export interface LocalVrmFilePayload {
  fileName: string;
  resolvedPath: string;
  base64: string;
  byteLength: number;
}

export type LocalVrmReadResult =
  | { ok: true; data: LocalVrmFilePayload }
  | { ok: false; message: string; hint?: string };

export async function readLocalVrmFile(rawPath: string): Promise<LocalVrmReadResult> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'File path is required.',
      hint: 'Provide a path to a local .vrm file on this machine.',
    };
  }

  const resolvedPath = path.resolve(trimmed);

  // Optional strict directory confinement when VRM_BENCH_MODELS_DIR is configured
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'File path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Place .vrm files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  if (!resolvedPath.toLowerCase().endsWith('.vrm')) {
    return {
      ok: false,
      message: `Unsupported file extension for "${path.basename(resolvedPath)}". Only .vrm files are allowed.`,
      hint: 'Pass the path to a .vrm avatar file.',
    };
  }

  let stat;
  try {
    stat = await fs.stat(resolvedPath);
  } catch {
    return {
      ok: false,
      message: `File not found: ${resolvedPath}`,
      hint: 'Check that the path exists on the machine running VRM Playground.',
    };
  }

  if (!stat.isFile()) {
    return {
      ok: false,
      message: `Path is not a regular file: ${resolvedPath}`,
    };
  }

  if (stat.size < 12) {
    return {
      ok: false,
      message: 'File is too small to be a valid VRM model.',
    };
  }

  if (stat.size > MAX_LOCAL_VRM_BYTES) {
    return {
      ok: false,
      message: `File exceeds the 150 MB size limit (${Math.round(stat.size / (1024 * 1024))} MB).`,
    };
  }

  let buffer: Buffer;
  try {
    buffer = await fs.readFile(resolvedPath);
  } catch (err) {
    return {
      ok: false,
      message: `Unable to read file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // Verify GLB ("glTF" = 0x46546c67 LE) or JSON glTF ('{' = 0x7b) header before transfer
  const magic = buffer.readUInt32LE(0);
  const firstByte = buffer.readUInt8(0);
  if (magic !== 0x46546c67 && firstByte !== 0x7b) {
    return {
      ok: false,
      message: `File "${path.basename(resolvedPath)}" does not have a valid VRM/glTF header.`,
      hint: 'Ensure the file is a valid VRM 0.x or VRM 1.0 binary.',
    };
  }

  return {
    ok: true,
    data: {
      fileName: path.basename(resolvedPath),
      resolvedPath,
      base64: buffer.toString('base64'),
      byteLength: buffer.byteLength,
    },
  };
}

const MAX_LOCAL_ANIMATION_BYTES = 100 * 1024 * 1024; // 100 MB
const ALLOWED_ANIMATION_EXTS = ['.vrma', '.fbx', '.glb', '.gltf', '.json'] as const;

export async function readLocalAnimationFile(rawPath: string): Promise<LocalVrmReadResult> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Animation file path is required.',
      hint: 'Provide a local path to a .vrma, .fbx, .glb, .gltf, or .json animation file.',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'Animation path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Place animation files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  const lower = resolvedPath.toLowerCase();
  if (!ALLOWED_ANIMATION_EXTS.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      message: `Unsupported animation extension for "${path.basename(resolvedPath)}".`,
      hint: 'Supported extensions: .vrma, .fbx, .glb, .gltf, .json.',
    };
  }

  let stat;
  try {
    stat = await fs.stat(resolvedPath);
  } catch {
    return {
      ok: false,
      message: `Animation file not found: ${resolvedPath}`,
      hint: 'Check that the file exists on the machine running VRM Playground.',
    };
  }

  if (!stat.isFile()) {
    return {
      ok: false,
      message: `Path is not a regular file: ${resolvedPath}`,
    };
  }

  if (stat.size < 2) {
    return {
      ok: false,
      message: 'Animation file is empty.',
    };
  }

  if (stat.size > MAX_LOCAL_ANIMATION_BYTES) {
    return {
      ok: false,
      message: `Animation file exceeds the 100 MB size limit (${Math.round(stat.size / (1024 * 1024))} MB).`,
    };
  }

  let buffer: Buffer;
  try {
    buffer = await fs.readFile(resolvedPath);
  } catch (err) {
    return {
      ok: false,
      message: `Unable to read animation file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (lower.endsWith('.vrma') || lower.endsWith('.glb')) {
    if (buffer.byteLength < 12 || buffer.readUInt32LE(0) !== 0x46546c67) {
      return {
        ok: false,
        message: `File "${path.basename(resolvedPath)}" does not have a valid GLB/VRMA binary header.`,
      };
    }
  } else if (lower.endsWith('.fbx')) {
    // Allow binary or ASCII .fbx to reach the retarget pipeline so ASCII/invalid FBX returns exact structured error codes
  } else {
    const firstNonSpace = buffer.toString('utf8', 0, Math.min(64, buffer.byteLength)).trimStart();
    if (!firstNonSpace.startsWith('{')) {
      return {
        ok: false,
        message: `File "${path.basename(resolvedPath)}" does not contain a valid JSON object.`,
      };
    }
  }

  return {
    ok: true,
    data: {
      fileName: path.basename(resolvedPath),
      resolvedPath,
      base64: buffer.toString('base64'),
      byteLength: buffer.byteLength,
    },
  };
}

const MAX_LOCAL_SCENE_OBJECT_BYTES = 150 * 1024 * 1024; // 150 MB
const ALLOWED_SCENE_OBJECT_EXTS = [
  '.glb',
  '.gltf',
  '.obj',
  '.fbx',
  '.stl',
  '.ply',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp4',
  '.webm',
] as const;

export type LocalSceneObjectReadResult =
  | {
      ok: true;
      data: {
        fileName: string;
        resolvedPath: string;
        base64: string;
        byteLength: number;
        mtlText?: string;
      };
    }
  | {
      ok: false;
      message: string;
      hint?: string;
    };

export async function readLocalSceneObjectFile(rawPath: string): Promise<LocalSceneObjectReadResult> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Scene object file path is required.',
      hint: 'Provide a local path to a .glb, .gltf, .obj, .fbx, .stl, .ply, image, or video file.',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'Scene object path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Place scene object files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  const lower = resolvedPath.toLowerCase();
  if (!ALLOWED_SCENE_OBJECT_EXTS.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      message: `Unsupported scene object extension for "${path.basename(resolvedPath)}".`,
      hint: 'Supported extensions: .glb, .gltf, .obj, .fbx, .stl, .ply, .png, .jpg, .webp, .mp4, .webm.',
    };
  }

  let stat;
  try {
    stat = await fs.stat(resolvedPath);
  } catch {
    return {
      ok: false,
      message: `Scene object file not found: ${resolvedPath}`,
      hint: 'Check that the file exists on the machine running VRM Playground.',
    };
  }

  if (!stat.isFile()) {
    return {
      ok: false,
      message: `Path is not a regular file: ${resolvedPath}`,
    };
  }

  if (stat.size < 2) {
    return {
      ok: false,
      message: 'Scene object file is empty.',
    };
  }

  if (stat.size > MAX_LOCAL_SCENE_OBJECT_BYTES) {
    return {
      ok: false,
      message: `Scene object file exceeds the 150 MB size limit (${Math.round(stat.size / (1024 * 1024))} MB).`,
    };
  }

  let buffer: Buffer;
  try {
    buffer = await fs.readFile(resolvedPath);
  } catch (err) {
    return {
      ok: false,
      message: `Unable to read scene object file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let mtlText: string | undefined;
  if (lower.endsWith('.obj')) {
    const siblingMtl = resolvedPath.slice(0, -4) + '.mtl';
    try {
      mtlText = await fs.readFile(siblingMtl, 'utf8');
    } catch {
      // Optional sibling .mtl
    }
  }

  return {
    ok: true,
    data: {
      fileName: path.basename(resolvedPath),
      resolvedPath,
      base64: buffer.toString('base64'),
      byteLength: buffer.byteLength,
      ...(mtlText ? { mtlText } : {}),
    },
  };
}

export async function writeLocalVrmaFile(
  rawPath: string,
  bytes: Buffer,
): Promise<{ ok: true; resolvedPath: string; byteLength: number } | { ok: false; message: string; hint?: string }> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Output path is required.',
      hint: 'Provide a local path ending in .vrma.',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'Export path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Write exported .vrma files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  const lower = resolvedPath.toLowerCase();
  if (!lower.endsWith('.vrma') && !lower.endsWith('.glb')) {
    return {
      ok: false,
      message: `Unsupported export extension for "${path.basename(resolvedPath)}".`,
      hint: 'Export path must end in .vrma (or .glb).',
    };
  }

  try {
    await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
    await fs.writeFile(resolvedPath, bytes);
    return {
      ok: true,
      resolvedPath,
      byteLength: bytes.byteLength,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to write exported .vrma file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function writeLocalWardrobeFile(
  rawPath: string,
  bytes: Buffer,
  expectedExt: '.vrm' | '.glb',
): Promise<{ ok: true; resolvedPath: string; byteLength: number } | { ok: false; message: string; hint?: string }> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Output path is required.',
      hint: `Provide a local path ending in ${expectedExt}.`,
    };
  }

  const resolvedPath = path.resolve(trimmed);
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'Export path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Write exported ${expectedExt} files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  if (!resolvedPath.toLowerCase().endsWith(expectedExt)) {
    return {
      ok: false,
      message: `Unsupported export extension for "${path.basename(resolvedPath)}".`,
      hint: `Export path must end in ${expectedExt}.`,
    };
  }

  try {
    await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
    await fs.writeFile(resolvedPath, bytes);
    return {
      ok: true,
      resolvedPath,
      byteLength: bytes.byteLength,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to write exported ${expectedExt} file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

const MAX_LOCAL_REFERENCE_BYTES = 250 * 1024 * 1024; // 250 MB for local reference videos/images
const REFERENCE_MEDIA_MIME_BY_EXT: Record<
  string,
  { kind: 'video' | 'image'; mimeType: string }
> = {
  '.mp4': { kind: 'video', mimeType: 'video/mp4' },
  '.webm': { kind: 'video', mimeType: 'video/webm' },
  '.mov': { kind: 'video', mimeType: 'video/quicktime' },
  '.ogv': { kind: 'video', mimeType: 'video/ogg' },
  '.png': { kind: 'image', mimeType: 'image/png' },
  '.jpg': { kind: 'image', mimeType: 'image/jpeg' },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg' },
  '.webp': { kind: 'image', mimeType: 'image/webp' },
  '.gif': { kind: 'image', mimeType: 'image/gif' },
};

export interface ValidatedReferenceMediaFile {
  fileName: string;
  resolvedPath: string;
  kind: 'video' | 'image';
  mimeType: string;
  byteLength: number;
}

export type LocalReferenceMediaResult =
  | { ok: true; data: ValidatedReferenceMediaFile }
  | { ok: false; message: string; hint?: string };

export async function validateLocalReferenceMediaFile(
  rawPath: string,
): Promise<LocalReferenceMediaResult> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Reference media file path is required.',
      hint: 'Provide a local path to a video (.mp4, .webm, .mov) or image (.png, .jpg, .webp).',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  const confinedRoot = process.env.VRM_BENCH_MODELS_DIR?.trim();
  if (confinedRoot) {
    const normalizedRoot = path.resolve(confinedRoot);
    const boundary = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : normalizedRoot + path.sep;
    if (!resolvedPath.startsWith(boundary)) {
      return {
        ok: false,
        message: 'Reference media path is outside the allowed VRM_BENCH_MODELS_DIR directory.',
        hint: `Place reference files under ${normalizedRoot} or update VRM_BENCH_MODELS_DIR.`,
      };
    }
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const meta = REFERENCE_MEDIA_MIME_BY_EXT[ext];
  if (!meta) {
    return {
      ok: false,
      message: `Unsupported reference media extension for "${path.basename(resolvedPath)}".`,
      hint: 'Supported video: .mp4, .webm, .mov, .ogv. Supported image: .png, .jpg, .jpeg, .webp, .gif.',
    };
  }

  let realPath: string;
  let stat;
  try {
    realPath = await fs.realpath(resolvedPath);
    stat = await fs.stat(realPath);
  } catch {
    return {
      ok: false,
      message: `Reference media file not found: ${resolvedPath}`,
      hint: 'Check that the file exists on the machine running VRM Playground.',
    };
  }

  // Re-verify confinement on symlink-resolved canonical path
  if (confinedRoot) {
    const realRoot = await fs.realpath(path.resolve(confinedRoot)).catch(() => path.resolve(confinedRoot));
    const realBoundary = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (!realPath.startsWith(realBoundary)) {
      return {
        ok: false,
        message: 'Reference media symlink resolves outside the allowed VRM_BENCH_MODELS_DIR directory.',
      };
    }
  }

  if (!stat.isFile()) {
    return {
      ok: false,
      message: `Path is not a regular file: ${resolvedPath}`,
    };
  }

  if (stat.size < 8) {
    return {
      ok: false,
      message: 'Reference media file is empty or too small.',
    };
  }

  if (stat.size > MAX_LOCAL_REFERENCE_BYTES) {
    return {
      ok: false,
      message: `Reference media file exceeds the 250 MB size limit (${Math.round(stat.size / (1024 * 1024))} MB).`,
    };
  }

  return {
    ok: true,
    data: {
      fileName: path.basename(resolvedPath),
      resolvedPath: realPath,
      kind: meta.kind,
      mimeType: meta.mimeType,
      byteLength: stat.size,
    },
  };
}

