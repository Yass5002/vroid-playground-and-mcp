import type { VrmRepairPatch } from './types';

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMPONENT_FLOAT = 5126;

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
  sparse?: {
    count: number;
    values?: {
      bufferView: number;
      byteOffset?: number;
    };
  };
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfPrimitive {
  attributes?: Record<string, number>;
  targets?: Array<Record<string, number>>;
}

interface GltfMesh {
  primitives?: GltfPrimitive[];
}

interface GltfNode {
  name?: string;
  children?: number[];
  mesh?: number;
  skin?: number;
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

interface GltfSkin {
  inverseBindMatrices?: number;
  joints?: number[];
  skeleton?: number;
}

interface GltfScene {
  nodes?: number[];
}

interface GltfRoot {
  asset?: { version?: string; generator?: string };
  scene?: number;
  scenes?: GltfScene[];
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  skins?: GltfSkin[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: Array<{ byteLength: number; uri?: string }>;
  extensions?: {
    VRM?: {
      firstPerson?: {
        firstPersonBoneOffset?: { x?: number; y?: number; z?: number };
      };
      secondaryAnimation?: {
        boneGroups?: Array<{ hitRadius?: number }>;
        colliderGroups?: Array<{
          colliders?: Array<{
            offset?: { x?: number; y?: number; z?: number };
            radius?: number;
          }>;
        }>;
      };
    };
    VRMC_vrm?: {
      lookAt?: {
        offsetFromHeadBone?: [number, number, number];
      };
    };
    VRMC_springBone?: {
      colliders?: Array<{
        shape?: {
          sphere?: { offset?: [number, number, number]; radius?: number };
          capsule?: {
            offset?: [number, number, number];
            tail?: [number, number, number];
            radius?: number;
          };
        };
      }>;
      springs?: Array<{
        joints?: Array<{ hitRadius?: number }>;
      }>;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface VrmPatchSummary {
  vrmVersion: '0.x' | '1.0';
  gltfOffset: [number, number, number];
  scale: number;
  patchedNodes: number;
  patchedPositionAccessors: number;
  patchedMorphAccessors: number;
  patchedIbmAccessors: number;
  byteLength: number;
}

export interface PatchedVrmResult {
  buffer: ArrayBuffer;
  summary: VrmPatchSummary;
}

export function isVrmRepairPatchNoop(patch: VrmRepairPatch): boolean {
  return (
    Math.abs(patch.offsetX) < 1e-6 &&
    Math.abs(patch.offsetY) < 1e-6 &&
    Math.abs(patch.offsetZ) < 1e-6 &&
    Math.abs(patch.scale - 1) < 1e-6
  );
}

function parseGlbChunks(buffer: ArrayBuffer): { json: GltfRoot; bin: Uint8Array | null } {
  if (buffer.byteLength < 20) {
    throw new Error('Invalid VRM/GLB binary: file is too small.');
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  if (magic !== GLB_MAGIC || version !== GLB_VERSION) {
    throw new Error('Invalid VRM/GLB binary header.');
  }

  let offset = 12;
  let jsonBytes: Uint8Array | null = null;
  let binBytes: Uint8Array | null = null;

  while (offset + 8 <= buffer.byteLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    if (dataEnd > buffer.byteLength) {
      throw new Error('Corrupt VRM/GLB chunk bounds.');
    }
    if (chunkType === CHUNK_JSON && !jsonBytes) {
      jsonBytes = new Uint8Array(buffer, dataStart, chunkLength);
    } else if (chunkType === CHUNK_BIN && !binBytes) {
      // Copy BIN bytes so we never mutate the caller's original buffer
      binBytes = new Uint8Array(chunkLength);
      binBytes.set(new Uint8Array(buffer, dataStart, chunkLength));
    }
    offset = dataEnd;
  }

  if (!jsonBytes) {
    throw new Error('Invalid VRM/GLB file: missing JSON chunk.');
  }

  const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
  const json = JSON.parse(jsonText) as GltfRoot;
  return { json, bin: binBytes };
}

function packGlbChunks(json: GltfRoot, bin: Uint8Array | null): ArrayBuffer {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binRawLen = bin ? bin.byteLength : 0;
  const binPad = bin ? (4 - (binRawLen % 4)) % 4 : 0;
  const binChunkLen = bin ? binRawLen + binPad : 0;

  if (bin && Array.isArray(json.buffers) && json.buffers.length > 0 && !json.buffers[0].uri) {
    // Ensure glTF buffer[0].byteLength matches the binary chunk (excluding trailing alignment pad)
    json.buffers[0].byteLength = binRawLen;
  }

  const totalLength = 12 + 8 + jsonChunkLen + (bin ? 8 + binChunkLen : 0);
  const out = new ArrayBuffer(totalLength);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLength, true);

  let cursor = 12;
  view.setUint32(cursor, jsonChunkLen, true);
  view.setUint32(cursor + 4, CHUNK_JSON, true);
  cursor += 8;
  bytes.set(jsonRaw, cursor);
  for (let i = 0; i < jsonPad; i++) {
    bytes[cursor + jsonRaw.byteLength + i] = 0x20; // space padding per glTF 2.0 spec
  }
  cursor += jsonChunkLen;

  if (bin) {
    view.setUint32(cursor, binChunkLen, true);
    view.setUint32(cursor + 4, CHUNK_BIN, true);
    cursor += 8;
    bytes.set(bin, cursor);
    // Remaining binPad bytes are already 0x00 in fresh ArrayBuffer
  }

  return out;
}

function transformVec3AccessorInPlace(
  json: GltfRoot,
  bin: Uint8Array,
  accessorIndex: number,
  scale: number,
  tx: number,
  ty: number,
  tz: number,
): boolean {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'VEC3' || accessor.componentType !== COMPONENT_FLOAT) {
    return false;
  }

  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let touched = false;

  if (accessor.bufferView !== undefined) {
    const bv = json.bufferViews?.[accessor.bufferView];
    if (!bv || bv.buffer !== 0) return false;
    const baseOffset = (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = bv.byteStride ?? 12;

    for (let i = 0; i < accessor.count; i++) {
      const off = baseOffset + i * stride;
      if (off + 12 > bin.byteLength) break;
      const nx = view.getFloat32(off, true) * scale + tx;
      const ny = view.getFloat32(off + 4, true) * scale + ty;
      const nz = view.getFloat32(off + 8, true) * scale + tz;
      view.setFloat32(off, nx, true);
      view.setFloat32(off + 4, ny, true);
      view.setFloat32(off + 8, nz, true);
      if (nx < minX) minX = nx;
      if (ny < minY) minY = ny;
      if (nz < minZ) minZ = nz;
      if (nx > maxX) maxX = nx;
      if (ny > maxY) maxY = ny;
      if (nz > maxZ) maxZ = nz;
      touched = true;
    }
  }

  if (accessor.sparse && accessor.sparse.count > 0 && accessor.sparse.values) {
    const sv = accessor.sparse.values;
    const bv = json.bufferViews?.[sv.bufferView];
    if (bv && bv.buffer === 0) {
      const baseOffset = (bv.byteOffset ?? 0) + (sv.byteOffset ?? 0);
      const stride = bv.byteStride ?? 12;
      for (let i = 0; i < accessor.sparse.count; i++) {
        const off = baseOffset + i * stride;
        if (off + 12 > bin.byteLength) break;
        const nx = view.getFloat32(off, true) * scale + tx;
        const ny = view.getFloat32(off + 4, true) * scale + ty;
        const nz = view.getFloat32(off + 8, true) * scale + tz;
        view.setFloat32(off, nx, true);
        view.setFloat32(off + 4, ny, true);
        view.setFloat32(off + 8, nz, true);
        if (nx < minX) minX = nx;
        if (ny < minY) minY = ny;
        if (nz < minZ) minZ = nz;
        if (nx > maxX) maxX = nx;
        if (ny > maxY) maxY = ny;
        if (nz > maxZ) maxZ = nz;
        touched = true;
      }
    }
  }

  if (touched && Number.isFinite(minX)) {
    if (accessor.sparse && accessor.bufferView === undefined) {
      // Sparse-only accessor starts from zeroed base vectors
      minX = Math.min(minX, 0);
      minY = Math.min(minY, 0);
      minZ = Math.min(minZ, 0);
      maxX = Math.max(maxX, 0);
      maxY = Math.max(maxY, 0);
      maxZ = Math.max(maxZ, 0);
    }
    accessor.min = [minX, minY, minZ];
    accessor.max = [maxX, maxY, maxZ];
  } else if (accessor.min && accessor.min.length === 3 && accessor.max && accessor.max.length === 3) {
    accessor.min = [
      accessor.min[0] * scale + tx,
      accessor.min[1] * scale + ty,
      accessor.min[2] * scale + tz,
    ];
    accessor.max = [
      accessor.max[0] * scale + tx,
      accessor.max[1] * scale + ty,
      accessor.max[2] * scale + tz,
    ];
  }

  return touched;
}

function transformIbmAccessorInPlace(
  json: GltfRoot,
  bin: Uint8Array,
  accessorIndex: number,
  scale: number,
  tx: number,
  ty: number,
  tz: number,
): boolean {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'MAT4' || accessor.componentType !== COMPONENT_FLOAT) {
    return false;
  }
  if (accessor.bufferView === undefined) return false;
  const bv = json.bufferViews?.[accessor.bufferView];
  if (!bv || bv.buffer !== 0) return false;

  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const baseOffset = (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bv.byteStride ?? 64;

  for (let i = 0; i < accessor.count; i++) {
    const off = baseOffset + i * stride;
    if (off + 64 > bin.byteLength) break;
    // Column-major 4x4 matrix: B is columns 0..2, c is column 3 (indices 12, 13, 14)
    const m0 = view.getFloat32(off + 0, true);
    const m1 = view.getFloat32(off + 4, true);
    const m2 = view.getFloat32(off + 8, true);
    const m4 = view.getFloat32(off + 16, true);
    const m5 = view.getFloat32(off + 20, true);
    const m6 = view.getFloat32(off + 24, true);
    const m8 = view.getFloat32(off + 32, true);
    const m9 = view.getFloat32(off + 36, true);
    const m10 = view.getFloat32(off + 40, true);
    const m12 = view.getFloat32(off + 48, true);
    const m13 = view.getFloat32(off + 52, true);
    const m14 = view.getFloat32(off + 56, true);

    // c' = s * c - B * t so IBM' * (s * v + t) = s * (IBM * v) identically across all poses
    const c0 = scale * m12 - (m0 * tx + m4 * ty + m8 * tz);
    const c1 = scale * m13 - (m1 * tx + m5 * ty + m9 * tz);
    const c2 = scale * m14 - (m2 * tx + m6 * ty + m10 * tz);

    view.setFloat32(off + 48, c0, true);
    view.setFloat32(off + 52, c1, true);
    view.setFloat32(off + 56, c2, true);
  }

  // Drop stale optional min/max if present on MAT4 accessor
  delete accessor.min;
  delete accessor.max;
  return true;
}

function scaleVec3Tuple(arr: [number, number, number] | undefined, s: number): void {
  if (!Array.isArray(arr) || arr.length < 3) return;
  arr[0] *= s;
  arr[1] *= s;
  arr[2] *= s;
}

function scaleVec3Obj(obj: { x?: number; y?: number; z?: number } | undefined, s: number): void {
  if (!obj) return;
  if (typeof obj.x === 'number') obj.x *= s;
  if (typeof obj.y === 'number') obj.y *= s;
  if (typeof obj.z === 'number') obj.z *= s;
}

/**
 * Patches an original VRM 0.x or VRM 1.0 binary (.vrm / GLB) cleanly in-place (on a copy)
 * to bake world-space floor/origin translation and optional uniform scaling directly into
 * scene nodes, mesh vertices, morph targets, skin inverseBindMatrices, and VRM scale-dependent
 * extensions — preserving every MToon material, texture, blendshape, spring bone, and license field.
 *
 * World-space convention matches the Three.js / VRM 1.0 viewport (+Z forward, +Y up, +X avatar-left).
 * For VRM 0.x files (which face -Z in raw glTF prior to rotateVRM0), X and Z offsets are automatically
 * mapped into raw glTF space (-offsetX, +offsetY, -offsetZ).
 */
export function patchVrmBinary(rawBuffer: ArrayBuffer, patch: VrmRepairPatch): PatchedVrmResult {
  const s = Number.isFinite(patch.scale) && patch.scale > 0.0001 ? patch.scale : 1;
  const worldDx = Number.isFinite(patch.offsetX) ? patch.offsetX : 0;
  const worldDy = Number.isFinite(patch.offsetY) ? patch.offsetY : 0;
  const worldDz = Number.isFinite(patch.offsetZ) ? patch.offsetZ : 0;

  const { json, bin } = parseGlbChunks(rawBuffer);

  const isVrm1 = Boolean(json.extensions?.VRMC_vrm);
  const isVrm0 = !isVrm1 && Boolean(json.extensions?.VRM);
  const vrmVersion: '0.x' | '1.0' = isVrm0 ? '0.x' : '1.0';

  const gx = isVrm0 ? -worldDx : worldDx;
  const gy = worldDy;
  const gz = isVrm0 ? -worldDz : worldDz;

  const scaleChanged = Math.abs(s - 1) > 1e-6;
  const translateChanged = Math.abs(gx) > 1e-6 || Math.abs(gy) > 1e-6 || Math.abs(gz) > 1e-6;

  if (!scaleChanged && !translateChanged) {
    const copy = rawBuffer.slice(0);
    return {
      buffer: copy,
      summary: {
        vrmVersion,
        gltfOffset: [0, 0, 0],
        scale: 1,
        patchedNodes: 0,
        patchedPositionAccessors: 0,
        patchedMorphAccessors: 0,
        patchedIbmAccessors: 0,
        byteLength: copy.byteLength,
      },
    };
  }

  const nodes = json.nodes ?? [];
  const childSet = new Set<number>();
  for (const node of nodes) {
    if (Array.isArray(node.children)) {
      for (const ci of node.children) childSet.add(ci);
    }
  }

  const activeSceneIdx = typeof json.scene === 'number' ? json.scene : 0;
  const rootIndices = new Set<number>();
  const sceneNodes = json.scenes?.[activeSceneIdx]?.nodes;
  if (Array.isArray(sceneNodes) && sceneNodes.length > 0) {
    for (const ni of sceneNodes) rootIndices.add(ni);
  } else {
    for (let i = 0; i < nodes.length; i++) {
      if (!childSet.has(i)) rootIndices.add(i);
    }
  }

  // Classify meshes & skins: skinned-only meshes get baked vertices + matching IBM;
  // meshes shared with unskinned nodes only scale vertices so unskinned instances never double-shift.
  const skinnedMeshIndices = new Set<number>();
  const unskinnedMeshIndices = new Set<number>();
  const skinToMeshIndices = new Map<number, Set<number>>();

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.mesh === undefined) continue;
    if (node.skin !== undefined) {
      skinnedMeshIndices.add(node.mesh);
      let set = skinToMeshIndices.get(node.skin);
      if (!set) {
        set = new Set<number>();
        skinToMeshIndices.set(node.skin, set);
      }
      set.add(node.mesh);
    } else {
      unskinnedMeshIndices.add(node.mesh);
    }
  }

  const sharedMeshIndices = new Set<number>();
  for (const mi of skinnedMeshIndices) {
    if (unskinnedMeshIndices.has(mi)) sharedMeshIndices.add(mi);
  }

  // Check if any POSITION accessor is shared between a skinned-only mesh and an unskinned mesh
  const unskinnedPosAccessors = new Set<number>();
  for (const mi of unskinnedMeshIndices) {
    const mesh = json.meshes?.[mi];
    for (const prim of mesh?.primitives ?? []) {
      const posAcc = prim.attributes?.POSITION;
      if (posAcc !== undefined) unskinnedPosAccessors.add(posAcc);
    }
  }

  const bakedSkinnedMeshIndices = new Set<number>();
  for (const mi of skinnedMeshIndices) {
    if (sharedMeshIndices.has(mi)) continue;
    const mesh = json.meshes?.[mi];
    const sharesPosWithUnskinned = (mesh?.primitives ?? []).some(
      (prim) => prim.attributes?.POSITION !== undefined && unskinnedPosAccessors.has(prim.attributes.POSITION),
    );
    if (!sharesPosWithUnskinned) {
      bakedSkinnedMeshIndices.add(mi);
    }
  }

  // 1. Update node translations (keeping every bone's rotation and scale untouched!)
  let patchedNodes = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const isRoot = rootIndices.has(i);
    const isPureSkinnedLeaf =
      isRoot && node.skin !== undefined && (!node.children || node.children.length === 0);

    if (isRoot && !isPureSkinnedLeaf) {
      if (Array.isArray(node.matrix) && node.matrix.length === 16) {
        node.matrix[12] = node.matrix[12] * s + gx;
        node.matrix[13] = node.matrix[13] * s + gy;
        node.matrix[14] = node.matrix[14] * s + gz;
        patchedNodes++;
      } else {
        const cur = node.translation ?? [0, 0, 0];
        node.translation = [cur[0] * s + gx, cur[1] * s + gy, cur[2] * s + gz];
        patchedNodes++;
      }
    } else if (!isRoot && scaleChanged) {
      if (Array.isArray(node.matrix) && node.matrix.length === 16) {
        node.matrix[12] *= s;
        node.matrix[13] *= s;
        node.matrix[14] *= s;
        patchedNodes++;
      } else if (Array.isArray(node.translation) && node.translation.length === 3) {
        node.translation = [node.translation[0] * s, node.translation[1] * s, node.translation[2] * s];
        patchedNodes++;
      }
    }
  }

  // 2. Patch mesh vertex POSITIONs and morph target POSITION deltas
  let patchedPositionAccessors = 0;
  let patchedMorphAccessors = 0;
  const transformedPosAccessors = new Set<number>();
  const transformedMorphAccessors = new Set<number>();

  if (bin && Array.isArray(json.meshes)) {
    for (let mi = 0; mi < json.meshes.length; mi++) {
      const mesh = json.meshes[mi];
      const bakeTranslate = bakedSkinnedMeshIndices.has(mi);
      if (!bakeTranslate && !scaleChanged) continue;

      const mtx = bakeTranslate ? gx : 0;
      const mty = bakeTranslate ? gy : 0;
      const mtz = bakeTranslate ? gz : 0;

      for (const prim of mesh.primitives ?? []) {
        const posAcc = prim.attributes?.POSITION;
        if (posAcc !== undefined && !transformedPosAccessors.has(posAcc)) {
          if (transformVec3AccessorInPlace(json, bin, posAcc, s, mtx, mty, mtz)) {
            transformedPosAccessors.add(posAcc);
            patchedPositionAccessors++;
          }
        }
        if (scaleChanged && Array.isArray(prim.targets)) {
          for (const target of prim.targets) {
            const morphPosAcc = target.POSITION;
            if (morphPosAcc !== undefined && !transformedMorphAccessors.has(morphPosAcc)) {
              if (transformVec3AccessorInPlace(json, bin, morphPosAcc, s, 0, 0, 0)) {
                transformedMorphAccessors.add(morphPosAcc);
                patchedMorphAccessors++;
              }
            }
          }
        }
      }
    }
  }

  // 3. Patch skin inverseBindMatrices so rest pose AND every animated pose stay exact
  let patchedIbmAccessors = 0;
  const transformedIbmAccessors = new Set<number>();
  if (bin && Array.isArray(json.skins)) {
    for (let si = 0; si < json.skins.length; si++) {
      const skin = json.skins[si];
      const ibmAcc = skin.inverseBindMatrices;
      if (ibmAcc === undefined || transformedIbmAccessors.has(ibmAcc)) continue;

      const meshesForSkin = skinToMeshIndices.get(si);
      const skinUsesBakedTranslate =
        meshesForSkin !== undefined &&
        meshesForSkin.size > 0 &&
        Array.from(meshesForSkin).every((mi) => bakedSkinnedMeshIndices.has(mi));

      if (!skinUsesBakedTranslate && !scaleChanged) continue;

      const itx = skinUsesBakedTranslate ? gx : 0;
      const ity = skinUsesBakedTranslate ? gy : 0;
      const itz = skinUsesBakedTranslate ? gz : 0;

      if (transformIbmAccessorInPlace(json, bin, ibmAcc, s, itx, ity, itz)) {
        transformedIbmAccessors.add(ibmAcc);
        patchedIbmAccessors++;
      }
    }
  }

  // 4. Scale VRM 0.x / 1.0 bone-local radii & offsets when uniform scale changed
  // (When s === 1, bone-local offsets automatically move with their parent bones.)
  if (scaleChanged && json.extensions) {
    const vrm0 = json.extensions.VRM;
    if (vrm0) {
      scaleVec3Obj(vrm0.firstPerson?.firstPersonBoneOffset, s);
      for (const bg of vrm0.secondaryAnimation?.boneGroups ?? []) {
        if (typeof bg.hitRadius === 'number') bg.hitRadius *= s;
      }
      for (const cg of vrm0.secondaryAnimation?.colliderGroups ?? []) {
        for (const col of cg.colliders ?? []) {
          scaleVec3Obj(col.offset, s);
          if (typeof col.radius === 'number') col.radius *= s;
        }
      }
    }

    const vrm1 = json.extensions.VRMC_vrm;
    if (vrm1?.lookAt?.offsetFromHeadBone) {
      scaleVec3Tuple(vrm1.lookAt.offsetFromHeadBone, s);
    }

    const springBone = json.extensions.VRMC_springBone;
    if (springBone) {
      for (const col of springBone.colliders ?? []) {
        const sp = col.shape?.sphere;
        if (sp) {
          scaleVec3Tuple(sp.offset, s);
          if (typeof sp.radius === 'number') sp.radius *= s;
        }
        const cap = col.shape?.capsule;
        if (cap) {
          scaleVec3Tuple(cap.offset, s);
          scaleVec3Tuple(cap.tail, s);
          if (typeof cap.radius === 'number') cap.radius *= s;
        }
      }
      for (const sp of springBone.springs ?? []) {
        for (const j of sp.joints ?? []) {
          if (typeof j.hitRadius === 'number') j.hitRadius *= s;
        }
      }
    }
  }

  const outBuffer = packGlbChunks(json, bin);
  return {
    buffer: outBuffer,
    summary: {
      vrmVersion,
      gltfOffset: [gx, gy, gz],
      scale: s,
      patchedNodes,
      patchedPositionAccessors,
      patchedMorphAccessors,
      patchedIbmAccessors,
      byteLength: outBuffer.byteLength,
    },
  };
}

export function buildPatchedVrmFileName(originalFileName: string): string {
  const clean = originalFileName.trim() || 'avatar.vrm';
  const base = clean.replace(/\.vrm$/i, '');
  if (/-fixed$/i.test(base)) return `${base}.vrm`;
  return `${base}-fixed.vrm`;
}
