/**
 * Surgical VRM 0.x / 1.0 Wardrobe binary operations:
 * 1. Deterministic spatial-welded connected-shell decomposition (shared with runtime engine).
 * 2. Strip stripped primitives or split-shell triangles from a VRM binary, remapping all
 *    VRM 0.x & 1.0 metadata/blendshape/expression/firstPerson/materialProperties indices,
 *    pruning orphaned spring-bone chains, and garbage-collecting unused resources + BIN chunk.
 * 3. Extract one or more visible items as a clean, standard glTF 2.0 `.glb` binary—preserving
 *    full skinning, skeleton, inverseBindMatrices, and morph targets when rigged, or exporting
 *    honestly as a rigid mesh when unskinned.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMPONENT_BYTE = 5120;
const COMPONENT_UNSIGNED_BYTE = 5121;
const COMPONENT_SHORT = 5122;
const COMPONENT_UNSIGNED_SHORT = 5123;
const COMPONENT_UNSIGNED_INT = 5125;
const COMPONENT_FLOAT = 5126;

const TARGET_ELEMENT_ARRAY_BUFFER = 34963;

/** Maximum individual shell rows before collapsing tiny micro-fragments into "Small details". */
export const MAX_INDIVIDUAL_SHELLS = 16;

export interface ConnectedShell {
  index: number;
  triangleIndices: Uint32Array;
  triangleCount: number;
  isSmallDetailsGroup: boolean;
  /** Number of raw disconnected components merged into this shell (1 for normal shells). */
  mergedComponentCount: number;
}

export interface ConnectedShellDecomposition {
  totalTriangles: number;
  rawShellCount: number;
  shells: ConnectedShell[];
  /** Maps each triangle index (0..totalTriangles-1) to its shell index in `shells`. */
  triangleToShell: Int32Array;
}

export interface PrimitiveKeepSpec {
  meshIndex: number;
  primitiveIndex: number;
  /** If omitted or null, all triangles of this primitive are kept. */
  keptTriangleIndices?: number[] | Uint32Array | null;
}

export interface StripVrmOptions {
  keepPrimitives: PrimitiveKeepSpec[];
  pruneOrphanSpringBones?: boolean;
}

export interface StripVrmSummary {
  vrmVersion: '0.x' | '1.0';
  originalBytes: number;
  byteLength: number;
  savedBytes: number;
  keptMeshes: number;
  keptPrimitives: number;
  removedPrimitives: number;
  keptTriangles: number;
  removedTriangles: number;
  prunedSpringGroups: number;
  keptMaterials: number;
  keptTextures: number;
  keptImages: number;
}

export interface StripVrmResult {
  buffer: ArrayBuffer;
  summary: StripVrmSummary;
}

export interface ExtractGlbOptions {
  keepPrimitives: PrimitiveKeepSpec[];
}

export interface ExtractGlbSummary {
  rigged: boolean;
  meshCount: number;
  primitiveCount: number;
  triangleCount: number;
  jointCount: number;
  nodeCount: number;
  materialCount: number;
  textureCount: number;
  byteLength: number;
}

export interface ExtractGlbResult {
  buffer: ArrayBuffer;
  summary: ExtractGlbSummary;
}

// ---------------------------------------------------------------------------
// Connected-shell decomposition (spatially welded at 0.1mm so UV seams stay intact)
// ---------------------------------------------------------------------------

/**
 * Decomposes triangle geometry into physically connected 3D shells.
 * Vertices sharing the same quantized 3D position (0.1mm grid) are welded before
 * running Union-Find across triangles so UV seams or hard-normal splits never break a garment.
 */
export function decomposeConnectedShells(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  maxIndividualShells = MAX_INDIVIDUAL_SHELLS,
): ConnectedShellDecomposition {
  const vertexCount = Math.floor(positions.length / 3);
  const indexCount = indices ? indices.length : vertexCount;
  const totalTriangles = Math.floor(indexCount / 3);

  if (totalTriangles <= 0) {
    return {
      totalTriangles: 0,
      rawShellCount: 0,
      shells: [],
      triangleToShell: new Int32Array(0),
    };
  }

  // 1. Spatial vertex welding (0.1mm precision)
  const weldMap = new Map<string, number>();
  const vertexToWeld = new Int32Array(vertexCount);
  let nextWeldId = 0;

  for (let v = 0; v < vertexCount; v++) {
    const base = v * 3;
    const qx = Math.round(positions[base] * 10000);
    const qy = Math.round(positions[base + 1] * 10000);
    const qz = Math.round(positions[base + 2] * 10000);
    const key = `${qx},${qy},${qz}`;
    let wid = weldMap.get(key);
    if (wid === undefined) {
      wid = nextWeldId++;
      weldMap.set(key, wid);
    }
    vertexToWeld[v] = wid;
  }

  // 2. Union-Find over triangles connected through shared welded vertices
  const parent = new Int32Array(totalTriangles);
  const rank = new Uint8Array(totalTriangles);
  for (let t = 0; t < totalTriangles; t++) {
    parent[t] = t;
  }

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) {
      parent[ra] = rb;
    } else if (rank[ra] > rank[rb]) {
      parent[rb] = ra;
    } else {
      parent[rb] = ra;
      rank[ra]++;
    }
  };

  const firstTriForWeld = new Int32Array(nextWeldId);
  firstTriForWeld.fill(-1);

  for (let t = 0; t < totalTriangles; t++) {
    const i0 = indices ? indices[t * 3] : t * 3;
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2;

    if (i0 < vertexCount) {
      const w0 = vertexToWeld[i0];
      const f0 = firstTriForWeld[w0];
      if (f0 === -1) firstTriForWeld[w0] = t;
      else union(t, f0);
    }
    if (i1 < vertexCount) {
      const w1 = vertexToWeld[i1];
      const f1 = firstTriForWeld[w1];
      if (f1 === -1) firstTriForWeld[w1] = t;
      else union(t, f1);
    }
    if (i2 < vertexCount) {
      const w2 = vertexToWeld[i2];
      const f2 = firstTriForWeld[w2];
      if (f2 === -1) firstTriForWeld[w2] = t;
      else union(t, f2);
    }
  }

  // 3. Group triangles by root
  const buckets = new Map<number, number[]>();
  for (let t = 0; t < totalTriangles; t++) {
    const root = find(t);
    let arr = buckets.get(root);
    if (!arr) {
      arr = [];
      buckets.set(root, arr);
    }
    arr.push(t);
  }

  const rawComponents = Array.from(buckets.values()).sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return a[0] - b[0];
  });

  const rawShellCount = rawComponents.length;
  const shells: ConnectedShell[] = [];
  const triangleToShell = new Int32Array(totalTriangles);

  if (rawShellCount <= maxIndividualShells) {
    for (let s = 0; s < rawShellCount; s++) {
      const tris = Uint32Array.from(rawComponents[s]);
      for (let i = 0; i < tris.length; i++) {
        triangleToShell[tris[i]] = s;
      }
      shells.push({
        index: s,
        triangleIndices: tris,
        triangleCount: tris.length,
        isSmallDetailsGroup: false,
        mergedComponentCount: 1,
      });
    }
  } else {
    const keepDirect = Math.max(1, maxIndividualShells - 1);
    for (let s = 0; s < keepDirect; s++) {
      const tris = Uint32Array.from(rawComponents[s]);
      for (let i = 0; i < tris.length; i++) {
        triangleToShell[tris[i]] = s;
      }
      shells.push({
        index: s,
        triangleIndices: tris,
        triangleCount: tris.length,
        isSmallDetailsGroup: false,
        mergedComponentCount: 1,
      });
    }

    const mergedList: number[] = [];
    let mergedComponents = 0;
    for (let s = keepDirect; s < rawShellCount; s++) {
      const comp = rawComponents[s];
      mergedComponents++;
      for (let i = 0; i < comp.length; i++) {
        mergedList.push(comp[i]);
      }
    }
    mergedList.sort((a, b) => a - b);
    const mergedTris = Uint32Array.from(mergedList);
    const groupIdx = keepDirect;
    for (let i = 0; i < mergedTris.length; i++) {
      triangleToShell[mergedTris[i]] = groupIdx;
    }
    shells.push({
      index: groupIdx,
      triangleIndices: mergedTris,
      triangleCount: mergedTris.length,
      isSmallDetailsGroup: true,
      mergedComponentCount: mergedComponents,
    });
  }

  return {
    totalTriangles,
    rawShellCount,
    shells,
    triangleToShell,
  };
}

// ---------------------------------------------------------------------------
// GLB chunk parse / pack & typed accessor readers
// ---------------------------------------------------------------------------

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
  sparse?: {
    count: number;
    indices?: { bufferView: number; byteOffset?: number; componentType: number };
    values?: { bufferView: number; byteOffset?: number };
  };
  [key: string]: unknown;
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  target?: number;
  [key: string]: unknown;
}

interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
  targets?: Array<Record<string, number>>;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

interface GltfMesh {
  name?: string;
  primitives?: GltfPrimitive[];
  weights?: number[];
  extras?: Record<string, unknown>;
  [key: string]: unknown;
}

interface GltfNode {
  name?: string;
  children?: number[];
  mesh?: number;
  skin?: number;
  weights?: number[];
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  [key: string]: unknown;
}

interface GltfSkin {
  name?: string;
  inverseBindMatrices?: number;
  joints?: number[];
  skeleton?: number;
  [key: string]: unknown;
}

interface GltfTexture {
  sampler?: number;
  source?: number;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

interface GltfImage {
  uri?: string;
  mimeType?: string;
  bufferView?: number;
  name?: string;
  [key: string]: unknown;
}

interface GltfMaterial {
  name?: string;
  pbrMetallicRoughness?: Record<string, unknown>;
  normalTexture?: { index?: number; [key: string]: unknown };
  occlusionTexture?: { index?: number; [key: string]: unknown };
  emissiveTexture?: { index?: number; [key: string]: unknown };
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

interface GltfRoot {
  asset?: { version?: string; generator?: string; [key: string]: unknown };
  scene?: number;
  scenes?: Array<{ name?: string; nodes?: number[]; [key: string]: unknown }>;
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  skins?: GltfSkin[];
  materials?: GltfMaterial[];
  textures?: GltfTexture[];
  images?: GltfImage[];
  samplers?: Array<Record<string, unknown>>;
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: Array<{ byteLength: number; uri?: string; [key: string]: unknown }>;
  animations?: Array<{
    channels?: Array<{ target?: { node?: number }; sampler?: number }>;
    samplers?: Array<{ input?: number; output?: number }>;
    [key: string]: unknown;
  }>;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

export function parseGlbBinary(buffer: ArrayBuffer): { json: GltfRoot; bin: Uint8Array | null } {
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

export function packGlbBinary(json: GltfRoot, bin: Uint8Array | null): ArrayBuffer {
  if (bin && Array.isArray(json.buffers) && json.buffers.length > 0 && !json.buffers[0].uri) {
    json.buffers[0].byteLength = bin.byteLength;
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binRawLen = bin ? bin.byteLength : 0;
  const binPad = bin ? (4 - (binRawLen % 4)) % 4 : 0;
  const binChunkLen = bin ? binRawLen + binPad : 0;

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
    bytes[cursor + jsonRaw.byteLength + i] = 0x20;
  }
  cursor += jsonChunkLen;

  if (bin) {
    view.setUint32(cursor, binChunkLen, true);
    view.setUint32(cursor + 4, CHUNK_BIN, true);
    cursor += 8;
    bytes.set(bin, cursor);
  }

  return out;
}

function componentByteSize(componentType: number): number {
  switch (componentType) {
    case COMPONENT_BYTE:
    case COMPONENT_UNSIGNED_BYTE:
      return 1;
    case COMPONENT_SHORT:
    case COMPONENT_UNSIGNED_SHORT:
      return 2;
    case COMPONENT_UNSIGNED_INT:
    case COMPONENT_FLOAT:
      return 4;
    default:
      return 4;
  }
}

function typeComponentCount(type: string): number {
  switch (type) {
    case 'SCALAR':
      return 1;
    case 'VEC2':
      return 2;
    case 'VEC3':
      return 3;
    case 'VEC4':
    case 'MAT2':
      return 4;
    case 'MAT3':
      return 9;
    case 'MAT4':
      return 16;
    default:
      return 1;
  }
}

function readScalarComponent(
  view: DataView,
  byteOffset: number,
  componentType: number,
  normalized = false,
): number {
  switch (componentType) {
    case COMPONENT_BYTE: {
      const v = view.getInt8(byteOffset);
      return normalized ? Math.max(v / 127, -1) : v;
    }
    case COMPONENT_UNSIGNED_BYTE: {
      const v = view.getUint8(byteOffset);
      return normalized ? v / 255 : v;
    }
    case COMPONENT_SHORT: {
      const v = view.getInt16(byteOffset, true);
      return normalized ? Math.max(v / 32767, -1) : v;
    }
    case COMPONENT_UNSIGNED_SHORT: {
      const v = view.getUint16(byteOffset, true);
      return normalized ? v / 65535 : v;
    }
    case COMPONENT_UNSIGNED_INT:
      return view.getUint32(byteOffset, true);
    case COMPONENT_FLOAT:
      return view.getFloat32(byteOffset, true);
    default:
      return 0;
  }
}

function readIndexAccessor(
  json: GltfRoot,
  bin: Uint8Array | null,
  accessorIndex: number,
): Uint32Array | null {
  if (!bin) return null;
  const acc = json.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) return null;
  const bv = json.bufferViews?.[acc.bufferView];
  if (!bv || (bv.buffer ?? 0) !== 0) return null;

  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compSize = componentByteSize(acc.componentType);
  const stride = bv.byteStride ?? compSize;

  const out = new Uint32Array(acc.count);
  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    if (off + compSize > bin.byteLength) break;
    out[i] = readScalarComponent(view, off, acc.componentType, false);
  }
  return out;
}

function readVec4Accessor(
  json: GltfRoot,
  bin: Uint8Array | null,
  accessorIndex: number,
): Float32Array | null {
  if (!bin) return null;
  const acc = json.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined || acc.type !== 'VEC4') return null;
  const bv = json.bufferViews?.[acc.bufferView];
  if (!bv || (bv.buffer ?? 0) !== 0) return null;

  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compSize = componentByteSize(acc.componentType);
  const stride = bv.byteStride ?? compSize * 4;
  const normalized = Boolean(acc.normalized);

  const out = new Float32Array(acc.count * 4);
  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    if (off + compSize * 4 > bin.byteLength) break;
    out[i * 4] = readScalarComponent(view, off, acc.componentType, normalized);
    out[i * 4 + 1] = readScalarComponent(view, off + compSize, acc.componentType, normalized);
    out[i * 4 + 2] = readScalarComponent(view, off + compSize * 2, acc.componentType, normalized);
    out[i * 4 + 3] = readScalarComponent(view, off + compSize * 3, acc.componentType, normalized);
  }
  return out;
}

function getPrimitiveTriangleCount(json: GltfRoot, prim: GltfPrimitive): number {
  const mode = prim.mode ?? 4; // TRIANGLES
  if (mode !== 4) return 0;
  if (prim.indices !== undefined) {
    const acc = json.accessors?.[prim.indices];
    return acc ? Math.floor(acc.count / 3) : 0;
  }
  const posAccIdx = prim.attributes?.POSITION;
  if (posAccIdx !== undefined) {
    const acc = json.accessors?.[posAccIdx];
    return acc ? Math.floor(acc.count / 3) : 0;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Shared texture discovery/remapping & resource GC + BIN compaction
// ---------------------------------------------------------------------------

/**
 * Recursively collects or remaps texture indices inside a material object or its extensions.
 * Recognizes standard glTF `*Texture.index` objects (including `VRMC_materials_mtoon`).
 */
function visitMaterialTextureRefs(
  obj: unknown,
  visitor: (texIdx: number) => number | void,
): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) visitMaterialTextureRefs(item, visitor);
    return;
  }
  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const val = record[key];
    if (!val || typeof val !== 'object') continue;
    if (
      !Array.isArray(val) &&
      /texture/i.test(key) &&
      typeof (val as Record<string, unknown>).index === 'number'
    ) {
      const texObj = val as Record<string, unknown>;
      const next = visitor(texObj.index as number);
      if (typeof next === 'number') {
        texObj.index = next;
      }
    } else {
      visitMaterialTextureRefs(val, visitor);
    }
  }
}

function visitTextureExtensionImageSources(
  tex: GltfTexture,
  visitor: (imgIdx: number) => number | void,
): void {
  if (!tex.extensions || typeof tex.extensions !== 'object') return;
  for (const extVal of Object.values(tex.extensions)) {
    if (extVal && typeof extVal === 'object' && !Array.isArray(extVal)) {
      const rec = extVal as Record<string, unknown>;
      if (typeof rec.source === 'number') {
        const next = visitor(rec.source);
        if (typeof next === 'number') rec.source = next;
      }
    }
  }
}

interface ExtraBufferChunk {
  bufferViewIndex: number;
  bytes: Uint8Array;
}

/**
 * Garbage-collects unused skins, materials (+ VRM 0.x materialProperties), textures,
 * images, samplers, accessors, and bufferViews, then repacks BIN into a tight 4-byte-aligned chunk.
 */
function garbageCollectAndCompact(
  json: GltfRoot,
  originalBin: Uint8Array | null,
  extraChunks: ExtraBufferChunk[],
): {
  bin: Uint8Array | null;
  keptMaterials: number;
  keptTextures: number;
  keptImages: number;
} {
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];

  // 1. Skins GC
  if (Array.isArray(json.skins)) {
    const usedSkins = new Set<number>();
    for (const node of nodes) {
      if (typeof node.skin === 'number') usedSkins.add(node.skin);
    }
    const skinOldToNew = new Map<number, number>();
    const nextSkins: GltfSkin[] = [];
    for (let i = 0; i < json.skins.length; i++) {
      if (!usedSkins.has(i)) continue;
      skinOldToNew.set(i, nextSkins.length);
      nextSkins.push(json.skins[i]);
    }
    if (nextSkins.length > 0) {
      json.skins = nextSkins;
      for (const node of nodes) {
        if (typeof node.skin === 'number') {
          const mapped = skinOldToNew.get(node.skin);
          if (mapped !== undefined) node.skin = mapped;
          else delete node.skin;
        }
      }
    } else {
      delete json.skins;
      for (const node of nodes) delete node.skin;
    }
  }

  // 2. Materials GC (+ VRM 0.x materialProperties 1:1 parity + VRM 1.0 material binds)
  let keptMaterials = 0;
  if (Array.isArray(json.materials)) {
    const usedMaterials = new Set<number>();
    for (const mesh of meshes) {
      for (const prim of mesh.primitives ?? []) {
        if (typeof prim.material === 'number') usedMaterials.add(prim.material);
      }
    }
    const matOldToNew = new Map<number, number>();
    const nextMaterials: GltfMaterial[] = [];
    const survivingMaterialNames = new Set<string>();

    const vrm0 = json.extensions?.VRM as Record<string, unknown> | undefined;
    const oldMatProps = Array.isArray(vrm0?.materialProperties)
      ? (vrm0.materialProperties as Array<Record<string, unknown>>)
      : null;
    const nextMatProps: Array<Record<string, unknown>> = [];

    for (let i = 0; i < json.materials.length; i++) {
      if (!usedMaterials.has(i)) continue;
      matOldToNew.set(i, nextMaterials.length);
      const mat = json.materials[i];
      nextMaterials.push(mat);
      if (typeof mat.name === 'string') survivingMaterialNames.add(mat.name);
      if (oldMatProps && i < oldMatProps.length) {
        nextMatProps.push(oldMatProps[i]);
      }
    }

    json.materials = nextMaterials;
    keptMaterials = nextMaterials.length;

    for (const mesh of meshes) {
      for (const prim of mesh.primitives ?? []) {
        if (typeof prim.material === 'number') {
          const mapped = matOldToNew.get(prim.material);
          if (mapped !== undefined) prim.material = mapped;
          else delete prim.material;
        }
      }
    }

    if (vrm0) {
      if (oldMatProps) {
        vrm0.materialProperties = nextMatProps;
      }
      // Filter VRM 0.x blendShapeGroup materialValues by surviving material names
      const bsm = vrm0.blendShapeMaster as
        | { blendShapeGroups?: Array<{ materialValues?: Array<{ materialName?: string }> }> }
        | undefined;
      if (Array.isArray(bsm?.blendShapeGroups)) {
        for (const group of bsm.blendShapeGroups) {
          if (Array.isArray(group.materialValues)) {
            group.materialValues = group.materialValues.filter(
              (mv) => !mv.materialName || survivingMaterialNames.has(mv.materialName),
            );
          }
        }
      }
    }

    // Remap VRM 1.0 expression materialColorBinds & textureTransformBinds
    const vrm1 = json.extensions?.VRMC_vrm as
      | {
          expressions?: {
            preset?: Record<string, Record<string, unknown>>;
            custom?: Record<string, Record<string, unknown>>;
          };
        }
      | undefined;
    const remapVrm1Expressions = (map?: Record<string, Record<string, unknown>>) => {
      if (!map) return;
      for (const expr of Object.values(map)) {
        if (!expr || typeof expr !== 'object') continue;
        if (Array.isArray(expr.materialColorBinds)) {
          expr.materialColorBinds = (expr.materialColorBinds as Array<Record<string, unknown>>)
            .filter((b) => typeof b.material === 'number' && matOldToNew.has(b.material))
            .map((b) => ({ ...b, material: matOldToNew.get(b.material as number)! }));
        }
        if (Array.isArray(expr.textureTransformBinds)) {
          expr.textureTransformBinds = (
            expr.textureTransformBinds as Array<Record<string, unknown>>
          )
            .filter((b) => typeof b.material === 'number' && matOldToNew.has(b.material))
            .map((b) => ({ ...b, material: matOldToNew.get(b.material as number)! }));
        }
      }
    };
    remapVrm1Expressions(vrm1?.expressions?.preset);
    remapVrm1Expressions(vrm1?.expressions?.custom);
  }

  // 3. Textures GC
  let keptTextures = 0;
  if (Array.isArray(json.textures)) {
    const usedTextures = new Set<number>();
    for (const mat of json.materials ?? []) {
      visitMaterialTextureRefs(mat, (idx) => {
        if (idx >= 0) usedTextures.add(idx);
      });
    }

    const vrm0 = json.extensions?.VRM as Record<string, unknown> | undefined;
    if (vrm0) {
      const meta = vrm0.meta as Record<string, unknown> | undefined;
      if (meta && typeof meta.texture === 'number' && meta.texture >= 0) {
        usedTextures.add(meta.texture);
      }
      if (Array.isArray(vrm0.materialProperties)) {
        for (const mp of vrm0.materialProperties as Array<Record<string, unknown>>) {
          const tp = mp.textureProperties as Record<string, unknown> | undefined;
          if (tp && typeof tp === 'object') {
            for (const val of Object.values(tp)) {
              if (typeof val === 'number' && val >= 0) usedTextures.add(val);
            }
          }
        }
      }
    }

    const texOldToNew = new Map<number, number>();
    const nextTextures: GltfTexture[] = [];
    for (let i = 0; i < json.textures.length; i++) {
      if (!usedTextures.has(i)) continue;
      texOldToNew.set(i, nextTextures.length);
      nextTextures.push(json.textures[i]);
    }
    if (nextTextures.length > 0) {
      json.textures = nextTextures;
      keptTextures = nextTextures.length;
    } else {
      delete json.textures;
    }

    for (const mat of json.materials ?? []) {
      visitMaterialTextureRefs(mat, (idx) => {
        const mapped = texOldToNew.get(idx);
        return mapped !== undefined ? mapped : idx;
      });
    }

    if (vrm0) {
      const meta = vrm0.meta as Record<string, unknown> | undefined;
      if (meta && typeof meta.texture === 'number' && meta.texture >= 0) {
        const mapped = texOldToNew.get(meta.texture);
        if (mapped !== undefined) meta.texture = mapped;
        else delete meta.texture;
      }
      if (Array.isArray(vrm0.materialProperties)) {
        for (const mp of vrm0.materialProperties as Array<Record<string, unknown>>) {
          const tp = mp.textureProperties as Record<string, unknown> | undefined;
          if (tp && typeof tp === 'object') {
            for (const key of Object.keys(tp)) {
              const val = tp[key];
              if (typeof val === 'number' && val >= 0) {
                const mapped = texOldToNew.get(val);
                if (mapped !== undefined) tp[key] = mapped;
                else delete tp[key];
              }
            }
          }
        }
      }
    }
  }

  // 4. Images & Samplers GC
  let keptImages = 0;
  if (Array.isArray(json.images)) {
    const usedImages = new Set<number>();
    for (const tex of json.textures ?? []) {
      if (typeof tex.source === 'number' && tex.source >= 0) usedImages.add(tex.source);
      visitTextureExtensionImageSources(tex, (idx) => {
        if (idx >= 0) usedImages.add(idx);
      });
    }

    const vrm1 = json.extensions?.VRMC_vrm as { meta?: Record<string, unknown> } | undefined;
    if (vrm1?.meta && typeof vrm1.meta.thumbnailImage === 'number' && vrm1.meta.thumbnailImage >= 0) {
      usedImages.add(vrm1.meta.thumbnailImage);
    }

    const imgOldToNew = new Map<number, number>();
    const nextImages: GltfImage[] = [];
    for (let i = 0; i < json.images.length; i++) {
      if (!usedImages.has(i)) continue;
      imgOldToNew.set(i, nextImages.length);
      nextImages.push(json.images[i]);
    }
    if (nextImages.length > 0) {
      json.images = nextImages;
      keptImages = nextImages.length;
    } else {
      delete json.images;
    }

    for (const tex of json.textures ?? []) {
      if (typeof tex.source === 'number' && tex.source >= 0) {
        const mapped = imgOldToNew.get(tex.source);
        if (mapped !== undefined) tex.source = mapped;
      }
      visitTextureExtensionImageSources(tex, (idx) => imgOldToNew.get(idx));
    }

    if (vrm1?.meta && typeof vrm1.meta.thumbnailImage === 'number' && vrm1.meta.thumbnailImage >= 0) {
      const mapped = imgOldToNew.get(vrm1.meta.thumbnailImage);
      if (mapped !== undefined) vrm1.meta.thumbnailImage = mapped;
      else delete vrm1.meta.thumbnailImage;
    }
  }

  if (Array.isArray(json.samplers)) {
    const usedSamplers = new Set<number>();
    for (const tex of json.textures ?? []) {
      if (typeof tex.sampler === 'number' && tex.sampler >= 0) usedSamplers.add(tex.sampler);
    }
    const samplerOldToNew = new Map<number, number>();
    const nextSamplers: Array<Record<string, unknown>> = [];
    for (let i = 0; i < json.samplers.length; i++) {
      if (!usedSamplers.has(i)) continue;
      samplerOldToNew.set(i, nextSamplers.length);
      nextSamplers.push(json.samplers[i]);
    }
    if (nextSamplers.length > 0) {
      json.samplers = nextSamplers;
      for (const tex of json.textures ?? []) {
        if (typeof tex.sampler === 'number') {
          const mapped = samplerOldToNew.get(tex.sampler);
          if (mapped !== undefined) tex.sampler = mapped;
        }
      }
    } else {
      delete json.samplers;
      for (const tex of json.textures ?? []) delete tex.sampler;
    }
  }

  // 5. Accessors GC
  if (Array.isArray(json.accessors)) {
    const usedAccessors = new Set<number>();
    for (const mesh of meshes) {
      for (const prim of mesh.primitives ?? []) {
        if (typeof prim.indices === 'number') usedAccessors.add(prim.indices);
        if (prim.attributes) {
          for (const accIdx of Object.values(prim.attributes)) {
            if (typeof accIdx === 'number') usedAccessors.add(accIdx);
          }
        }
        if (Array.isArray(prim.targets)) {
          for (const target of prim.targets) {
            for (const accIdx of Object.values(target)) {
              if (typeof accIdx === 'number') usedAccessors.add(accIdx);
            }
          }
        }
      }
    }
    for (const skin of json.skins ?? []) {
      if (typeof skin.inverseBindMatrices === 'number') {
        usedAccessors.add(skin.inverseBindMatrices);
      }
    }
    for (const anim of json.animations ?? []) {
      for (const s of anim.samplers ?? []) {
        if (typeof s.input === 'number') usedAccessors.add(s.input);
        if (typeof s.output === 'number') usedAccessors.add(s.output);
      }
    }

    const accOldToNew = new Map<number, number>();
    const nextAccessors: GltfAccessor[] = [];
    for (let i = 0; i < json.accessors.length; i++) {
      if (!usedAccessors.has(i)) continue;
      accOldToNew.set(i, nextAccessors.length);
      nextAccessors.push(json.accessors[i]);
    }
    json.accessors = nextAccessors;

    for (const mesh of meshes) {
      for (const prim of mesh.primitives ?? []) {
        if (typeof prim.indices === 'number') {
          prim.indices = accOldToNew.get(prim.indices)!;
        }
        if (prim.attributes) {
          for (const key of Object.keys(prim.attributes)) {
            prim.attributes[key] = accOldToNew.get(prim.attributes[key])!;
          }
        }
        if (Array.isArray(prim.targets)) {
          for (const target of prim.targets) {
            for (const key of Object.keys(target)) {
              target[key] = accOldToNew.get(target[key])!;
            }
          }
        }
      }
    }
    for (const skin of json.skins ?? []) {
      if (typeof skin.inverseBindMatrices === 'number') {
        skin.inverseBindMatrices = accOldToNew.get(skin.inverseBindMatrices)!;
      }
    }
    for (const anim of json.animations ?? []) {
      for (const s of anim.samplers ?? []) {
        if (typeof s.input === 'number') s.input = accOldToNew.get(s.input)!;
        if (typeof s.output === 'number') s.output = accOldToNew.get(s.output)!;
      }
    }
  }

  // 6. BufferViews GC + BIN compaction
  const extraChunkMap = new Map<number, Uint8Array>();
  for (const chunk of extraChunks) {
    extraChunkMap.set(chunk.bufferViewIndex, chunk.bytes);
  }

  if (!Array.isArray(json.bufferViews)) {
    return { bin: originalBin, keptMaterials, keptTextures, keptImages };
  }

  const usedBufferViews = new Set<number>();
  for (const acc of json.accessors ?? []) {
    if (typeof acc.bufferView === 'number') usedBufferViews.add(acc.bufferView);
    if (typeof acc.sparse?.indices?.bufferView === 'number') {
      usedBufferViews.add(acc.sparse.indices.bufferView);
    }
    if (typeof acc.sparse?.values?.bufferView === 'number') {
      usedBufferViews.add(acc.sparse.values.bufferView);
    }
  }
  for (const img of json.images ?? []) {
    if (typeof img.bufferView === 'number') usedBufferViews.add(img.bufferView);
  }
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const draco = prim.extensions?.KHR_draco_mesh_compression as
        | { bufferView?: number }
        | undefined;
      if (typeof draco?.bufferView === 'number') usedBufferViews.add(draco.bufferView);
    }
  }

  const bvOldToNew = new Map<number, number>();
  const nextBufferViews: GltfBufferView[] = [];
  const binParts: Array<{ bv: GltfBufferView; bytes: Uint8Array; alignedOffset: number }> = [];
  let binCursor = 0;

  for (let i = 0; i < json.bufferViews.length; i++) {
    if (!usedBufferViews.has(i)) continue;
    const oldBv = json.bufferViews[i];
    const clonedBv: GltfBufferView = { ...oldBv };
    bvOldToNew.set(i, nextBufferViews.length);
    nextBufferViews.push(clonedBv);

    if ((clonedBv.buffer ?? 0) === 0) {
      const extraBytes = extraChunkMap.get(i);
      let slice: Uint8Array;
      if (extraBytes) {
        slice = extraBytes;
      } else if (originalBin) {
        const start = oldBv.byteOffset ?? 0;
        const end = Math.min(originalBin.byteLength, start + oldBv.byteLength);
        slice = originalBin.subarray(start, end);
      } else {
        slice = new Uint8Array(0);
      }

      // Align every bufferView start to a 4-byte boundary (required for Float32 / Uint32 / MAT4)
      binCursor = (binCursor + 3) & ~3;
      clonedBv.byteOffset = binCursor;
      clonedBv.byteLength = slice.byteLength;
      binParts.push({ bv: clonedBv, bytes: slice, alignedOffset: binCursor });
      binCursor += slice.byteLength;
    }
  }

  json.bufferViews = nextBufferViews;

  for (const acc of json.accessors ?? []) {
    if (typeof acc.bufferView === 'number') {
      acc.bufferView = bvOldToNew.get(acc.bufferView)!;
    }
    if (typeof acc.sparse?.indices?.bufferView === 'number') {
      acc.sparse.indices.bufferView = bvOldToNew.get(acc.sparse.indices.bufferView)!;
    }
    if (typeof acc.sparse?.values?.bufferView === 'number') {
      acc.sparse.values.bufferView = bvOldToNew.get(acc.sparse.values.bufferView)!;
    }
  }
  for (const img of json.images ?? []) {
    if (typeof img.bufferView === 'number') {
      img.bufferView = bvOldToNew.get(img.bufferView)!;
    }
  }
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const draco = prim.extensions?.KHR_draco_mesh_compression as
        | { bufferView?: number }
        | undefined;
      if (typeof draco?.bufferView === 'number') {
        draco.bufferView = bvOldToNew.get(draco.bufferView)!;
      }
    }
  }

  let compactedBin: Uint8Array | null = null;
  if (binCursor > 0) {
    compactedBin = new Uint8Array(binCursor);
    for (const part of binParts) {
      compactedBin.set(part.bytes, part.alignedOffset);
    }
    if (!Array.isArray(json.buffers) || json.buffers.length === 0) {
      json.buffers = [{ byteLength: binCursor }];
    } else {
      json.buffers[0].byteLength = binCursor;
    }
  }

  return { bin: compactedBin, keptMaterials, keptTextures, keptImages };
}

/**
 * Filters a primitive's triangle index buffer to only `keptTriangleIndices`,
 * appending a new accessor + bufferView + extra BIN chunk.
 */
function applyTriangleFilterToPrimitive(
  json: GltfRoot,
  bin: Uint8Array | null,
  prim: GltfPrimitive,
  keptTriangleIndices: number[] | Uint32Array,
  extraChunks: ExtraBufferChunk[],
): number {
  const totalTris = getPrimitiveTriangleCount(json, prim);
  if (totalTris <= 0) return 0;

  let origIndices: Uint32Array;
  if (prim.indices !== undefined) {
    const read = readIndexAccessor(json, bin, prim.indices);
    if (!read) return totalTris;
    origIndices = read;
  } else {
    const posAccIdx = prim.attributes?.POSITION;
    const vertCount = posAccIdx !== undefined ? (json.accessors?.[posAccIdx]?.count ?? 0) : 0;
    origIndices = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) origIndices[i] = i;
  }

  const validTris: number[] = [];
  for (let i = 0; i < keptTriangleIndices.length; i++) {
    const t = keptTriangleIndices[i];
    if (t >= 0 && t < totalTris) validTris.push(t);
  }
  if (validTris.length === 0) return 0;
  if (validTris.length === totalTris) return totalTris;

  const newIndexCount = validTris.length * 3;
  let maxVertIdx = 0;
  let minVertIdx = Number.MAX_SAFE_INTEGER;
  const temp = new Uint32Array(newIndexCount);
  for (let i = 0; i < validTris.length; i++) {
    const t = validTris[i];
    const a = origIndices[t * 3];
    const b = origIndices[t * 3 + 1];
    const c = origIndices[t * 3 + 2];
    temp[i * 3] = a;
    temp[i * 3 + 1] = b;
    temp[i * 3 + 2] = c;
    if (a > maxVertIdx) maxVertIdx = a;
    if (b > maxVertIdx) maxVertIdx = b;
    if (c > maxVertIdx) maxVertIdx = c;
    if (a < minVertIdx) minVertIdx = a;
    if (b < minVertIdx) minVertIdx = b;
    if (c < minVertIdx) minVertIdx = c;
  }

  const useUint16 = maxVertIdx <= 65535;
  let rawBytes: Uint8Array;
  let componentType: number;
  if (useUint16) {
    const u16 = new Uint16Array(newIndexCount);
    u16.set(temp);
    rawBytes = new Uint8Array(u16.buffer, u16.byteOffset, u16.byteLength);
    componentType = COMPONENT_UNSIGNED_SHORT;
  } else {
    rawBytes = new Uint8Array(temp.buffer, temp.byteOffset, temp.byteLength);
    componentType = COMPONENT_UNSIGNED_INT;
  }

  if (!Array.isArray(json.bufferViews)) json.bufferViews = [];
  if (!Array.isArray(json.accessors)) json.accessors = [];

  const newBvIdx = json.bufferViews.length;
  json.bufferViews.push({
    buffer: 0,
    byteOffset: 0,
    byteLength: rawBytes.byteLength,
    target: TARGET_ELEMENT_ARRAY_BUFFER,
  });
  extraChunks.push({ bufferViewIndex: newBvIdx, bytes: rawBytes });

  const newAccIdx = json.accessors.length;
  json.accessors.push({
    bufferView: newBvIdx,
    byteOffset: 0,
    componentType,
    count: newIndexCount,
    type: 'SCALAR',
    min: [minVertIdx === Number.MAX_SAFE_INTEGER ? 0 : minVertIdx],
    max: [maxVertIdx],
  });

  prim.indices = newAccIdx;
  return validTris.length;
}

/**
 * Computes which node indices are actively weighted (> 0.001) by surviving skinned geometry
 * OR carry a surviving unskinned mesh (plus their ancestors).
 */
function computeActiveGeometryNodes(
  json: GltfRoot,
  bin: Uint8Array | null,
  extraChunks: ExtraBufferChunk[],
): Set<number> {
  const activeNodes = new Set<number>();
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  const skins = json.skins ?? [];

  // Build parent lookup
  const parentOf = new Map<number, number>();
  for (let ni = 0; ni < nodes.length; ni++) {
    for (const child of nodes[ni].children ?? []) {
      parentOf.set(child, ni);
    }
  }

  const extraChunkMap = new Map<number, Uint8Array>();
  for (const chunk of extraChunks) {
    extraChunkMap.set(chunk.bufferViewIndex, chunk.bytes);
  }

  const readPrimIndices = (prim: GltfPrimitive): Uint32Array | null => {
    if (prim.indices === undefined) return null;
    const acc = json.accessors?.[prim.indices];
    if (!acc || acc.bufferView === undefined) return null;
    const extra = extraChunkMap.get(acc.bufferView);
    if (extra) {
      const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
      const compSize = componentByteSize(acc.componentType);
      const out = new Uint32Array(acc.count);
      for (let i = 0; i < acc.count; i++) {
        out[i] = readScalarComponent(view, i * compSize, acc.componentType, false);
      }
      return out;
    }
    return readIndexAccessor(json, bin, prim.indices);
  };

  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    if (node.mesh === undefined) continue;
    const mesh = meshes[node.mesh];
    if (!mesh || !mesh.primitives || mesh.primitives.length === 0) continue;

    if (node.skin === undefined) {
      // Unskinned rigid mesh: mark node and its ancestors as active
      let cur: number | undefined = ni;
      while (cur !== undefined) {
        activeNodes.add(cur);
        cur = parentOf.get(cur);
      }
      continue;
    }

    const skin = skins[node.skin];
    if (!skin || !Array.isArray(skin.joints)) continue;

    for (const prim of mesh.primitives) {
      const jointsAccIdx = prim.attributes?.JOINTS_0;
      const weightsAccIdx = prim.attributes?.WEIGHTS_0;
      if (jointsAccIdx === undefined || weightsAccIdx === undefined) continue;

      const jointsArr = readVec4Accessor(json, bin, jointsAccIdx);
      const weightsArr = readVec4Accessor(json, bin, weightsAccIdx);
      if (!jointsArr || !weightsArr) continue;

      const idxArr = readPrimIndices(prim);
      const vertexCount = Math.floor(jointsArr.length / 4);

      if (idxArr) {
        const visited = new Uint8Array(vertexCount);
        for (let k = 0; k < idxArr.length; k++) {
          const vi = idxArr[k];
          if (vi >= vertexCount || visited[vi]) continue;
          visited[vi] = 1;
          const base = vi * 4;
          for (let c = 0; c < 4; c++) {
            if (weightsArr[base + c] > 0.001) {
              const jointSlot = Math.round(jointsArr[base + c]);
              const jointNodeIdx = skin.joints[jointSlot];
              if (typeof jointNodeIdx === 'number') activeNodes.add(jointNodeIdx);
            }
          }
        }
      } else {
        for (let vi = 0; vi < vertexCount; vi++) {
          const base = vi * 4;
          for (let c = 0; c < 4; c++) {
            if (weightsArr[base + c] > 0.001) {
              const jointSlot = Math.round(jointsArr[base + c]);
              const jointNodeIdx = skin.joints[jointSlot];
              if (typeof jointNodeIdx === 'number') activeNodes.add(jointNodeIdx);
            }
          }
        }
      }
    }
  }

  return activeNodes;
}

function collectHumanoidNodes(json: GltfRoot): Set<number> {
  const out = new Set<number>();
  const vrm0 = json.extensions?.VRM as
    | { humanoid?: { humanBones?: Array<{ node?: number }> } }
    | undefined;
  for (const hb of vrm0?.humanoid?.humanBones ?? []) {
    if (typeof hb.node === 'number') out.add(hb.node);
  }
  const vrm1 = json.extensions?.VRMC_vrm as
    | { humanoid?: { humanBones?: Record<string, { node?: number }> } }
    | undefined;
  if (vrm1?.humanoid?.humanBones) {
    for (const hb of Object.values(vrm1.humanoid.humanBones)) {
      if (typeof hb?.node === 'number') out.add(hb.node);
    }
  }
  return out;
}

function pruneOrphanedSpringBones(
  json: GltfRoot,
  bin: Uint8Array | null,
  extraChunks: ExtraBufferChunk[],
): number {
  const activeNodes = computeActiveGeometryNodes(json, bin, extraChunks);
  const humanoidNodes = collectHumanoidNodes(json);
  const nodes = json.nodes ?? [];

  const memo = new Map<number, boolean>();
  const subtreeActive = (nodeIdx: number): boolean => {
    const cached = memo.get(nodeIdx);
    if (cached !== undefined) return cached;
    if (activeNodes.has(nodeIdx) || humanoidNodes.has(nodeIdx)) {
      memo.set(nodeIdx, true);
      return true;
    }
    memo.set(nodeIdx, false); // cycle guard
    const children = nodes[nodeIdx]?.children ?? [];
    for (const c of children) {
      if (subtreeActive(c)) {
        memo.set(nodeIdx, true);
        return true;
      }
    }
    return false;
  };

  let pruned = 0;

  // VRM 0.x secondaryAnimation.boneGroups
  const vrm0 = json.extensions?.VRM as
    | { secondaryAnimation?: { boneGroups?: Array<{ bones?: number[] }> } }
    | undefined;
  if (Array.isArray(vrm0?.secondaryAnimation?.boneGroups)) {
    const keptGroups: Array<{ bones?: number[] }> = [];
    for (const bg of vrm0.secondaryAnimation.boneGroups) {
      if (!Array.isArray(bg.bones) || bg.bones.length === 0) {
        pruned++;
        continue;
      }
      const keptBones = bg.bones.filter((b) => subtreeActive(b));
      if (keptBones.length === 0) {
        pruned++;
      } else {
        bg.bones = keptBones;
        keptGroups.push(bg);
      }
    }
    vrm0.secondaryAnimation.boneGroups = keptGroups;
  }

  // VRM 1.0 VRMC_springBone.springs
  const springExt = json.extensions?.VRMC_springBone as
    | { springs?: Array<{ joints?: Array<{ node?: number }> }> }
    | undefined;
  if (Array.isArray(springExt?.springs)) {
    const keptSprings: Array<{ joints?: Array<{ node?: number }> }> = [];
    for (const spring of springExt.springs) {
      const joints = spring.joints ?? [];
      const anyActive = joints.some(
        (j) => typeof j.node === 'number' && subtreeActive(j.node),
      );
      if (anyActive) {
        keptSprings.push(spring);
      } else {
        pruned++;
      }
    }
    springExt.springs = keptSprings;
  }

  return pruned;
}

// ---------------------------------------------------------------------------
// Public API: stripVrmBinary
// ---------------------------------------------------------------------------

/**
 * Surgically strips unkept primitives (or split-shell triangles) from a VRM 0.x or 1.0 binary,
 * remaps VRM metadata/blendshapes/expressions/firstPerson/materialProperties, optionally prunes
 * orphaned spring-bone chains, and compacts all unused materials/textures/images/buffers.
 */
export function stripVrmBinary(rawBuffer: ArrayBuffer, options: StripVrmOptions): StripVrmResult {
  const { json, bin } = parseGlbBinary(rawBuffer);
  const isVrm1 = Boolean(json.extensions?.VRMC_vrm);
  const vrmVersion: '0.x' | '1.0' = isVrm1 ? '1.0' : '0.x';

  const keepMap = new Map<string, PrimitiveKeepSpec>();
  for (const spec of options.keepPrimitives) {
    keepMap.set(`${spec.meshIndex}:${spec.primitiveIndex}`, spec);
  }

  const origMeshes = json.meshes ?? [];
  const extraChunks: ExtraBufferChunk[] = [];

  let totalOrigTriangles = 0;
  let keptTriangles = 0;
  let keptPrimitives = 0;
  let removedPrimitives = 0;

  const meshOldToNew = new Map<number, number>();
  const nextMeshes: GltfMesh[] = [];

  for (let mi = 0; mi < origMeshes.length; mi++) {
    const mesh = origMeshes[mi];
    const origPrims = mesh.primitives ?? [];
    const nextPrims: GltfPrimitive[] = [];

    for (let pi = 0; pi < origPrims.length; pi++) {
      const prim = origPrims[pi];
      const origTriCount = getPrimitiveTriangleCount(json, prim);
      totalOrigTriangles += origTriCount;

      const spec = keepMap.get(`${mi}:${pi}`);
      if (!spec) {
        removedPrimitives++;
        continue;
      }

      if (spec.keptTriangleIndices != null) {
        const filteredTris = applyTriangleFilterToPrimitive(
          json,
          bin,
          prim,
          spec.keptTriangleIndices,
          extraChunks,
        );
        if (filteredTris <= 0) {
          removedPrimitives++;
          continue;
        }
        keptTriangles += filteredTris;
      } else {
        keptTriangles += origTriCount;
      }

      nextPrims.push(prim);
      keptPrimitives++;
    }

    if (nextPrims.length > 0) {
      meshOldToNew.set(mi, nextMeshes.length);
      mesh.primitives = nextPrims;
      nextMeshes.push(mesh);
    }
  }

  if (nextMeshes.length === 0 || keptTriangles <= 0) {
    throw new Error('Cannot strip all geometry from a VRM. Keep at least one visible piece.');
  }

  json.meshes = nextMeshes;

  // Update node.mesh references (keeping json.nodes[] indices 100% stable!)
  for (const node of json.nodes ?? []) {
    if (typeof node.mesh === 'number') {
      const mapped = meshOldToNew.get(node.mesh);
      if (mapped !== undefined) {
        node.mesh = mapped;
      } else {
        delete node.mesh;
        delete node.skin;
        delete node.weights;
      }
    }
  }

  // Remap VRM 0.x mesh references
  const vrm0 = json.extensions?.VRM as
    | {
        firstPerson?: { meshAnnotations?: Array<{ mesh?: number; [key: string]: unknown }> };
        blendShapeMaster?: {
          blendShapeGroups?: Array<{
            binds?: Array<{ mesh?: number; [key: string]: unknown }>;
            [key: string]: unknown;
          }>;
        };
      }
    | undefined;
  if (vrm0) {
    if (Array.isArray(vrm0.firstPerson?.meshAnnotations)) {
      vrm0.firstPerson.meshAnnotations = vrm0.firstPerson.meshAnnotations
        .filter((a) => typeof a.mesh === 'number' && meshOldToNew.has(a.mesh))
        .map((a) => ({ ...a, mesh: meshOldToNew.get(a.mesh!)! }));
    }
    if (Array.isArray(vrm0.blendShapeMaster?.blendShapeGroups)) {
      for (const group of vrm0.blendShapeMaster.blendShapeGroups) {
        if (Array.isArray(group.binds)) {
          group.binds = group.binds
            .filter((b) => typeof b.mesh === 'number' && meshOldToNew.has(b.mesh))
            .map((b) => ({ ...b, mesh: meshOldToNew.get(b.mesh!)! }));
        }
      }
    }
  }

  // Remap VRM 1.0 node-based meshAnnotations & morphTargetBinds
  const nodes = json.nodes ?? [];
  const nodeHasMesh = (nodeIdx: unknown): boolean =>
    typeof nodeIdx === 'number' && nodes[nodeIdx]?.mesh !== undefined;

  const vrm1 = json.extensions?.VRMC_vrm as
    | {
        firstPerson?: { meshAnnotations?: Array<{ node?: number; [key: string]: unknown }> };
        expressions?: {
          preset?: Record<string, { morphTargetBinds?: Array<{ node?: number }> }>;
          custom?: Record<string, { morphTargetBinds?: Array<{ node?: number }> }>;
        };
      }
    | undefined;
  if (vrm1) {
    if (Array.isArray(vrm1.firstPerson?.meshAnnotations)) {
      vrm1.firstPerson.meshAnnotations = vrm1.firstPerson.meshAnnotations.filter((a) =>
        nodeHasMesh(a.node),
      );
    }
    const filterExprMorphs = (
      map?: Record<string, { morphTargetBinds?: Array<{ node?: number }> }>,
    ) => {
      if (!map) return;
      for (const expr of Object.values(map)) {
        if (Array.isArray(expr?.morphTargetBinds)) {
          expr.morphTargetBinds = expr.morphTargetBinds.filter((b) => nodeHasMesh(b.node));
        }
      }
    };
    filterExprMorphs(vrm1.expressions?.preset);
    filterExprMorphs(vrm1.expressions?.custom);
  }

  // Optionally prune orphaned spring-bone chains (keeping humanoid skeleton intact)
  let prunedSpringGroups = 0;
  if (options.pruneOrphanSpringBones !== false) {
    prunedSpringGroups = pruneOrphanedSpringBones(json, bin, extraChunks);
  }

  // GC unused skins, materials (+ materialProperties), textures, images, samplers, accessors, bufferViews
  const gc = garbageCollectAndCompact(json, bin, extraChunks);
  const outBuffer = packGlbBinary(json, gc.bin);

  return {
    buffer: outBuffer,
    summary: {
      vrmVersion,
      originalBytes: rawBuffer.byteLength,
      byteLength: outBuffer.byteLength,
      savedBytes: Math.max(0, rawBuffer.byteLength - outBuffer.byteLength),
      keptMeshes: nextMeshes.length,
      keptPrimitives,
      removedPrimitives,
      keptTriangles,
      removedTriangles: Math.max(0, totalOrigTriangles - keptTriangles),
      prunedSpringGroups,
      keptMaterials: gc.keptMaterials,
      keptTextures: gc.keptTextures,
      keptImages: gc.keptImages,
    },
  };
}

// ---------------------------------------------------------------------------
// Public API: extractGlbBinary
// ---------------------------------------------------------------------------

const STRIPPED_GLB_VRM_EXTENSIONS = new Set([
  'VRM',
  'VRMC_vrm',
  'VRMC_springBone',
  'VRMC_node_constraint',
  'VRMC_materials_mtoon',
]);

/**
 * Extracts selected garment/hair/accessory primitives (single item or all visible items)
 * into a clean, self-contained glTF 2.0 `.glb` binary.
 *
 * Honest rigging:
 * - If any extracted mesh is skinned (`node.skin !== undefined`), its full skeleton hierarchy,
 *   `skins[]`, `inverseBindMatrices`, `JOINTS_0`/`WEIGHTS_0`, and morph targets are preserved.
 * - If an extracted mesh is naturally unskinned/rigid, it exports cleanly with its transform
 *   hierarchy and materials/textures without fabricating a rig.
 */
export function extractGlbBinary(
  rawBuffer: ArrayBuffer,
  options: ExtractGlbOptions,
): ExtractGlbResult {
  const { json, bin } = parseGlbBinary(rawBuffer);

  const keepMap = new Map<string, PrimitiveKeepSpec>();
  for (const spec of options.keepPrimitives) {
    keepMap.set(`${spec.meshIndex}:${spec.primitiveIndex}`, spec);
  }

  const origMeshes = json.meshes ?? [];
  const extraChunks: ExtraBufferChunk[] = [];

  let keptPrimitives = 0;
  let keptTriangles = 0;
  const meshOldToNew = new Map<number, number>();
  const nextMeshes: GltfMesh[] = [];

  for (let mi = 0; mi < origMeshes.length; mi++) {
    const mesh = origMeshes[mi];
    const origPrims = mesh.primitives ?? [];
    const nextPrims: GltfPrimitive[] = [];

    for (let pi = 0; pi < origPrims.length; pi++) {
      const prim = origPrims[pi];
      const spec = keepMap.get(`${mi}:${pi}`);
      if (!spec) continue;

      if (spec.keptTriangleIndices != null) {
        const filteredTris = applyTriangleFilterToPrimitive(
          json,
          bin,
          prim,
          spec.keptTriangleIndices,
          extraChunks,
        );
        if (filteredTris <= 0) continue;
        keptTriangles += filteredTris;
      } else {
        keptTriangles += getPrimitiveTriangleCount(json, prim);
      }

      nextPrims.push(prim);
      keptPrimitives++;
    }

    if (nextPrims.length > 0) {
      meshOldToNew.set(mi, nextMeshes.length);
      mesh.primitives = nextPrims;
      nextMeshes.push(mesh);
    }
  }

  if (nextMeshes.length === 0 || keptTriangles <= 0) {
    throw new Error('No visible geometry selected to extract.');
  }

  json.meshes = nextMeshes;

  // Build parent map over original nodes
  const origNodes = json.nodes ?? [];
  const parentOf = new Map<number, number>();
  for (let ni = 0; ni < origNodes.length; ni++) {
    for (const child of origNodes[ni].children ?? []) {
      parentOf.set(child, ni);
    }
  }

  // Determine which nodes are needed: kept mesh nodes + their skin joints + skeleton + all ancestors
  const neededNodes = new Set<number>();
  const addWithAncestors = (idx: number) => {
    let cur: number | undefined = idx;
    while (cur !== undefined && !neededNodes.has(cur)) {
      neededNodes.add(cur);
      cur = parentOf.get(cur);
    }
  };

  let rigged = false;
  const usedJointNodes = new Set<number>();

  for (let ni = 0; ni < origNodes.length; ni++) {
    const node = origNodes[ni];
    if (typeof node.mesh === 'number' && meshOldToNew.has(node.mesh)) {
      node.mesh = meshOldToNew.get(node.mesh)!;
      addWithAncestors(ni);
      if (typeof node.skin === 'number') {
        const skin = json.skins?.[node.skin];
        if (skin) {
          rigged = true;
          for (const j of skin.joints ?? []) {
            usedJointNodes.add(j);
            addWithAncestors(j);
          }
          if (typeof skin.skeleton === 'number') {
            addWithAncestors(skin.skeleton);
          }
        }
      }
    } else {
      delete node.mesh;
      delete node.skin;
      delete node.weights;
    }
  }

  // Compact json.nodes to only neededNodes and remap node indices everywhere
  const nodeOldToNew = new Map<number, number>();
  const nextNodes: GltfNode[] = [];
  for (let ni = 0; ni < origNodes.length; ni++) {
    if (!neededNodes.has(ni)) continue;
    nodeOldToNew.set(ni, nextNodes.length);
    nextNodes.push(origNodes[ni]);
  }

  for (const node of nextNodes) {
    if (Array.isArray(node.children)) {
      const remapped = node.children
        .filter((c) => nodeOldToNew.has(c))
        .map((c) => nodeOldToNew.get(c)!);
      if (remapped.length > 0) node.children = remapped;
      else delete node.children;
    }
  }
  json.nodes = nextNodes;

  // Update skins to point to compacted node indices
  for (const skin of json.skins ?? []) {
    if (Array.isArray(skin.joints)) {
      skin.joints = skin.joints.map((j) => nodeOldToNew.get(j) ?? j);
    }
    if (typeof skin.skeleton === 'number') {
      const mapped = nodeOldToNew.get(skin.skeleton);
      if (mapped !== undefined) skin.skeleton = mapped;
      else delete skin.skeleton;
    }
  }

  // Update scene root nodes
  const childSet = new Set<number>();
  for (const node of nextNodes) {
    for (const c of node.children ?? []) childSet.add(c);
  }
  const newRoots: number[] = [];
  const activeSceneIdx = typeof json.scene === 'number' ? json.scene : 0;
  const origSceneNodes = json.scenes?.[activeSceneIdx]?.nodes ?? [];
  for (const oldRoot of origSceneNodes) {
    const mapped = nodeOldToNew.get(oldRoot);
    if (mapped !== undefined && !childSet.has(mapped)) {
      newRoots.push(mapped);
    }
  }
  // Ensure every orphan root is attached to the scene
  for (let i = 0; i < nextNodes.length; i++) {
    if (!childSet.has(i) && !newRoots.includes(i)) {
      newRoots.push(i);
    }
  }
  json.scene = 0;
  json.scenes = [{ name: json.scenes?.[activeSceneIdx]?.name ?? 'Scene', nodes: newRoots }];

  // Drop embedded animations (extracted GLB is a static/rigged garment asset, not an animation pack)
  delete json.animations;

  // Strip avatar-level VRM extensions and MToon extension so standalone GLB is pure standard glTF 2.0
  if (json.extensions) {
    for (const extName of STRIPPED_GLB_VRM_EXTENSIONS) {
      delete json.extensions[extName];
    }
    if (Object.keys(json.extensions).length === 0) {
      delete json.extensions;
    }
  }
  for (const mat of json.materials ?? []) {
    if (mat.extensions) {
      for (const extName of STRIPPED_GLB_VRM_EXTENSIONS) {
        delete mat.extensions[extName];
      }
      if (Object.keys(mat.extensions).length === 0) {
        delete mat.extensions;
      }
    }
  }
  if (Array.isArray(json.extensionsUsed)) {
    json.extensionsUsed = json.extensionsUsed.filter((e) => !STRIPPED_GLB_VRM_EXTENSIONS.has(e));
    if (json.extensionsUsed.length === 0) delete json.extensionsUsed;
  }
  if (Array.isArray(json.extensionsRequired)) {
    json.extensionsRequired = json.extensionsRequired.filter(
      (e) => !STRIPPED_GLB_VRM_EXTENSIONS.has(e),
    );
    if (json.extensionsRequired.length === 0) delete json.extensionsRequired;
  }

  // GC unused skins, materials, textures, images, samplers, accessors, bufferViews + compact BIN
  const gc = garbageCollectAndCompact(json, bin, extraChunks);
  const outBuffer = packGlbBinary(json, gc.bin);

  return {
    buffer: outBuffer,
    summary: {
      rigged,
      meshCount: nextMeshes.length,
      primitiveCount: keptPrimitives,
      triangleCount: keptTriangles,
      jointCount: rigged ? usedJointNodes.size : 0,
      nodeCount: nextNodes.length,
      materialCount: gc.keptMaterials,
      textureCount: gc.keptTextures,
      byteLength: outBuffer.byteLength,
    },
  };
}

// ---------------------------------------------------------------------------
// File name helpers
// ---------------------------------------------------------------------------

export function buildStrippedVrmFileName(originalFileName: string, customName?: string): string {
  const cleanCustom = customName?.trim();
  if (cleanCustom) {
    const safe = cleanCustom.replace(/[<>:"/\\|?*]+/g, '_').replace(/\.vrm$/i, '');
    return `${safe || 'avatar-stripped'}.vrm`;
  }
  const clean = originalFileName.trim() || 'avatar.vrm';
  const base = clean.replace(/\.vrm$/i, '');
  if (/-stripped$/i.test(base)) return `${base}.vrm`;
  return `${base}-stripped.vrm`;
}

export function buildExtractedGlbFileName(
  modelFileName: string,
  itemLabel?: string,
  customName?: string,
): string {
  const cleanCustom = customName?.trim();
  if (cleanCustom) {
    const safe = cleanCustom.replace(/[<>:"/\\|?*]+/g, '_').replace(/\.glb$/i, '');
    return `${safe || 'garment'}.glb`;
  }
  const baseModel = (modelFileName.trim() || 'avatar').replace(/\.vrm$/i, '');
  if (itemLabel) {
    const slug = itemLabel
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return `${baseModel}-${slug || 'piece'}.glb`;
  }
  return `${baseModel}-outfit.glb`;
}
