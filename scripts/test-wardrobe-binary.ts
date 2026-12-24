import assert from 'node:assert/strict';
import {
  decomposeConnectedShells,
  extractGlbBinary,
  packGlbBinary,
  parseGlbBinary,
  stripVrmBinary,
} from '../src/core/vrmWardrobeBinary';

function align4(n: number): number {
  return (n + 3) & ~3;
}

class BinBuilder {
  private chunks: Uint8Array[] = [];
  private offset = 0;

  append(bytes: Uint8Array): { byteOffset: number; byteLength: number } {
    const padded = align4(this.offset);
    if (padded > this.offset) {
      this.chunks.push(new Uint8Array(padded - this.offset));
      this.offset = padded;
    }
    const byteOffset = this.offset;
    this.chunks.push(bytes);
    this.offset += bytes.byteLength;
    return { byteOffset, byteLength: bytes.byteLength };
  }

  build(): Uint8Array {
    const total = align4(this.offset);
    const out = new Uint8Array(total);
    let cursor = 0;
    for (const c of this.chunks) {
      out.set(c, cursor);
      cursor += c.byteLength;
    }
    return out;
  }
}

function f32Bytes(arr: number[]): Uint8Array {
  return new Uint8Array(new Float32Array(arr).buffer);
}

function u16Bytes(arr: number[]): Uint8Array {
  return new Uint8Array(new Uint16Array(arr).buffer);
}

function assertValidGlb(buf: ArrayBuffer): { json: Record<string, any>; bin: Uint8Array } {
  const view = new DataView(buf);
  assert.equal(view.getUint32(0, true), 0x46546c67, 'GLB magic must be glTF');
  assert.equal(view.getUint32(4, true), 2, 'GLB version must be 2');
  assert.equal(view.getUint32(8, true), buf.byteLength, 'GLB header length must match byteLength');
  assert.equal(buf.byteLength % 4, 0, 'GLB must be 4-byte aligned');
  const parsed = parseGlbBinary(buf);
  assert.ok(parsed.bin !== null, 'BIN chunk must be present');
  assert.equal(parsed.bin.byteLength % 4, 0, 'BIN chunk must be 4-byte aligned');
  return { json: parsed.json, bin: parsed.bin };
}

// ---------------------------------------------------------------------------
// Test 1: Connected-shell decomposition
// ---------------------------------------------------------------------------
{
  // Two triangles sharing an edge via UV-seam split vertices (same 3D coordinates)
  const seamPositions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
    // Duplicate seam vertices at exact same 3D position:
    1, 0, 0,
    0, 1, 0,
    1, 1, 0,
  ]);
  const seamIndices = new Uint16Array([0, 1, 2, 3, 5, 4]);
  const welded = decomposeConnectedShells(seamPositions, seamIndices);
  assert.equal(welded.totalTriangles, 2);
  assert.equal(welded.rawShellCount, 1, 'UV-seam split garment must stay 1 connected shell');
  assert.equal(welded.shells.length, 1);

  // Two physically separate triangles (e.g. left shoe & right shoe)
  const twoPositions = new Float32Array([
    0, 0, 0, 0.2, 0, 0, 0, 0.2, 0,
    2, 0, 0, 2.2, 0, 0, 2, 0.2, 0,
  ]);
  const twoIndices = new Uint16Array([0, 1, 2, 3, 4, 5]);
  const two = decomposeConnectedShells(twoPositions, twoIndices);
  assert.equal(two.rawShellCount, 2);
  assert.equal(two.shells.length, 2);
  assert.equal(two.shells[0].triangleCount, 1);
  assert.equal(two.shells[1].triangleCount, 1);

  // 22 tiny disconnected shells -> capped to 16 (15 individual + 1 "Small details" bucket)
  const manyPos: number[] = [];
  const manyIdx: number[] = [];
  for (let i = 0; i < 22; i++) {
    const base = i * 3;
    const x = i * 5;
    manyPos.push(x, 0, 0, x + 0.5, 0, 0, x, 0.5, 0);
    manyIdx.push(base, base + 1, base + 2);
  }
  const capped = decomposeConnectedShells(new Float32Array(manyPos), new Uint16Array(manyIdx), 16);
  assert.equal(capped.rawShellCount, 22);
  assert.equal(capped.shells.length, 16);
  assert.equal(capped.shells[15].isSmallDetailsGroup, true);
  assert.equal(capped.shells[15].mergedComponentCount, 7);
}

// ---------------------------------------------------------------------------
// Helper: Build synthetic VRM 0.x GLB with:
// - Mesh 0 (Face/Body): 1 rigged primitive with morph target (Smile)
// - Mesh 1 (Outfit): 2 rigged primitives (Jacket mat 1, Hat mat 2) where Hat uses spring bone node 4
// - Mesh 2 (RigidPin): 1 unskinned primitive (mat 3)
// - 4 materials + 4 textures + 4 images (plus thumbnail image 4 referenced by meta.texture)
// ---------------------------------------------------------------------------
function buildSyntheticVrm0(): ArrayBuffer {
  const bin = new BinBuilder();
  const bufferViews: any[] = [];
  const accessors: any[] = [];

  const addBuf = (bytes: Uint8Array, target?: number): number => {
    const slice = bin.append(bytes);
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: slice.byteOffset,
      byteLength: slice.byteLength,
      ...(target ? { target } : {}),
    });
    return idx;
  };

  const addAcc = (
    bv: number,
    componentType: number,
    count: number,
    type: string,
    min?: number[],
    max?: number[],
  ): number => {
    const idx = accessors.length;
    accessors.push({
      bufferView: bv,
      componentType,
      count,
      type,
      ...(min ? { min } : {}),
      ...(max ? { max } : {}),
    });
    return idx;
  };

  // Face primitive (3 verts, rigged to bone 0, 1 morph target)
  const facePos = addAcc(addBuf(f32Bytes([0, 1.5, 0, 0.2, 1.5, 0, 0, 1.7, 0]), 34962), 5126, 3, 'VEC3', [0, 1.5, 0], [0.2, 1.7, 0]);
  const faceMorph = addAcc(addBuf(f32Bytes([0, 0.01, 0, 0, 0.01, 0, 0, 0.02, 0]), 34962), 5126, 3, 'VEC3');
  const faceJoints = addAcc(addBuf(u16Bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 34962), 5123, 3, 'VEC4');
  const faceWeights = addAcc(addBuf(f32Bytes([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 34962), 5126, 3, 'VEC4');
  const faceIdx = addAcc(addBuf(u16Bytes([0, 1, 2]), 34963), 5123, 3, 'SCALAR');

  // Jacket primitive (3 verts, rigged to bone 0)
  const jacketPos = addAcc(addBuf(f32Bytes([0, 1.0, 0, 0.3, 1.0, 0, 0, 1.3, 0]), 34962), 5126, 3, 'VEC3', [0, 1.0, 0], [0.3, 1.3, 0]);
  const jacketJoints = addAcc(addBuf(u16Bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 34962), 5123, 3, 'VEC4');
  const jacketWeights = addAcc(addBuf(f32Bytes([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 34962), 5126, 3, 'VEC4');
  const jacketIdx = addAcc(addBuf(u16Bytes([0, 1, 2]), 34963), 5123, 3, 'SCALAR');

  // Hat primitive (3 verts, rigged to spring bone joint 1 -> node 4)
  const hatPos = addAcc(addBuf(f32Bytes([0, 1.8, 0, 0.25, 1.8, 0, 0, 2.0, 0]), 34962), 5126, 3, 'VEC3', [0, 1.8, 0], [0.25, 2.0, 0]);
  const hatJoints = addAcc(addBuf(u16Bytes([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 34962), 5123, 3, 'VEC4');
  const hatWeights = addAcc(addBuf(f32Bytes([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 34962), 5126, 3, 'VEC4');
  const hatIdx = addAcc(addBuf(u16Bytes([0, 1, 2]), 34963), 5123, 3, 'SCALAR');

  // Rigid pin primitive (unskinned)
  const pinPos = addAcc(addBuf(f32Bytes([0.1, 1.2, 0.1, 0.15, 1.2, 0.1, 0.1, 1.25, 0.1]), 34962), 5126, 3, 'VEC3', [0.1, 1.2, 0.1], [0.15, 1.25, 0.1]);
  const pinIdx = addAcc(addBuf(u16Bytes([0, 1, 2]), 34963), 5123, 3, 'SCALAR');

  // Inverse bind matrices for 2 joints (identity x2)
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const ibmAcc = addAcc(addBuf(f32Bytes([...identity, ...identity])), 5126, 2, 'MAT4');

  // 5 dummy PNG blobs (one huge for Hat so stripping visibly shrinks BIN)
  const imgBvs = [
    addBuf(new Uint8Array(64).fill(1)),
    addBuf(new Uint8Array(64).fill(2)),
    addBuf(new Uint8Array(4096).fill(3)), // Hat texture (large)
    addBuf(new Uint8Array(64).fill(4)),
    addBuf(new Uint8Array(128).fill(5)), // Thumbnail
  ];

  const binBytes = bin.build();
  const json = {
    asset: { version: '2.0', generator: 'test-wardrobe' },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 5] }],
    nodes: [
      { name: 'Hips', children: [3, 4] }, // 0 (humanoid)
      { name: 'FaceNode', mesh: 0, skin: 0 }, // 1
      { name: 'OutfitNode', mesh: 1, skin: 0 }, // 2
      { name: 'Head', children: [] }, // 3 (humanoid)
      { name: 'HatSpringBone', children: [] }, // 4 (spring bone only)
      { name: 'PinNode', mesh: 2 }, // 5 (rigid)
    ],
    skins: [
      {
        name: 'AvatarSkin',
        skeleton: 0,
        joints: [0, 4],
        inverseBindMatrices: ibmAcc,
      },
    ],
    meshes: [
      {
        name: 'Face',
        primitives: [
          {
            attributes: { POSITION: facePos, JOINTS_0: faceJoints, WEIGHTS_0: faceWeights },
            indices: faceIdx,
            material: 0,
            targets: [{ POSITION: faceMorph }],
          },
        ],
      },
      {
        name: 'Outfit',
        primitives: [
          {
            attributes: { POSITION: jacketPos, JOINTS_0: jacketJoints, WEIGHTS_0: jacketWeights },
            indices: jacketIdx,
            material: 1,
          },
          {
            attributes: { POSITION: hatPos, JOINTS_0: hatJoints, WEIGHTS_0: hatWeights },
            indices: hatIdx,
            material: 2,
          },
        ],
      },
      {
        name: 'RigidPin',
        primitives: [
          {
            attributes: { POSITION: pinPos },
            indices: pinIdx,
            material: 3,
          },
        ],
      },
    ],
    materials: [
      { name: 'Mat_Face', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: 'Mat_Jacket', pbrMetallicRoughness: { baseColorTexture: { index: 1 } } },
      { name: 'Mat_Hat', pbrMetallicRoughness: { baseColorTexture: { index: 2 } } },
      { name: 'Mat_Pin', pbrMetallicRoughness: { baseColorTexture: { index: 3 } } },
    ],
    textures: [
      { source: 0 },
      { source: 1 },
      { source: 2 },
      { source: 3 },
      { source: 4 },
    ],
    images: imgBvs.map((bv, i) => ({ name: `img_${i}`, mimeType: 'image/png', bufferView: bv })),
    bufferViews,
    accessors,
    buffers: [{ byteLength: binBytes.byteLength }],
    extensionsUsed: ['VRM'],
    extensions: {
      VRM: {
        exporterVersion: 'test',
        specVersion: '0.0',
        meta: { title: 'SynthVrm0', texture: 4 },
        humanoid: {
          humanBones: [
            { bone: 'hips', node: 0 },
            { bone: 'head', node: 3 },
          ],
        },
        firstPerson: {
          firstPersonBone: 3,
          meshAnnotations: [
            { mesh: 0, firstPersonFlag: 'Auto' },
            { mesh: 1, firstPersonFlag: 'ThirdPersonOnly' },
            { mesh: 2, firstPersonFlag: 'Both' },
          ],
        },
        blendShapeMaster: {
          blendShapeGroups: [
            {
              name: 'Joy',
              presetName: 'joy',
              binds: [{ mesh: 0, index: 0, weight: 100 }],
              materialValues: [{ materialName: 'Mat_Face', propertyName: '_Color', targetValue: [1, 1, 1, 1] }],
            },
          ],
        },
        secondaryAnimation: {
          boneGroups: [
            { comment: 'HatPhysics', bones: [4], colliderGroups: [] },
            { comment: 'HipsPhysics', bones: [0], colliderGroups: [] },
          ],
          colliderGroups: [],
        },
        materialProperties: [
          { name: 'Mat_Face', shader: 'VRM/MToon', textureProperties: { _MainTex: 0 } },
          { name: 'Mat_Jacket', shader: 'VRM/MToon', textureProperties: { _MainTex: 1 } },
          { name: 'Mat_Hat', shader: 'VRM/MToon', textureProperties: { _MainTex: 2 } },
          { name: 'Mat_Pin', shader: 'VRM/MToon', textureProperties: { _MainTex: 3 } },
        ],
      },
    },
  };

  return packGlbBinary(json, binBytes);
}

// ---------------------------------------------------------------------------
// Test 2: VRM 0.x stripVrmBinary (strip Hat & Pin, keep Face & Jacket)
// ---------------------------------------------------------------------------
{
  const vrm0Buf = buildSyntheticVrm0();

  // Reject stripping everything
  assert.throws(
    () => stripVrmBinary(vrm0Buf, { keepPrimitives: [] }),
    /at least one/i,
    'Must reject stripping all geometry',
  );

  const stripped = stripVrmBinary(vrm0Buf, {
    keepPrimitives: [
      { meshIndex: 0, primitiveIndex: 0 },
      { meshIndex: 1, primitiveIndex: 0 },
    ],
    pruneOrphanSpringBones: true,
  });

  const { json } = assertValidGlb(stripped.buffer);
  assert.equal(stripped.summary.vrmVersion, '0.x');
  assert.equal(stripped.summary.keptPrimitives, 2);
  assert.equal(stripped.summary.removedPrimitives, 2);
  assert.equal(stripped.summary.prunedSpringGroups, 1, 'Orphaned HatPhysics spring group must be pruned');
  assert.ok(stripped.summary.savedBytes > 3000, 'Large Hat texture must be garbage-collected');

  // 1:1 materialProperties invariant
  assert.equal(json.materials.length, 2);
  assert.equal(json.extensions.VRM.materialProperties.length, 2);
  assert.equal(json.extensions.VRM.materialProperties[0].name, 'Mat_Face');
  assert.equal(json.extensions.VRM.materialProperties[1].name, 'Mat_Jacket');

  // Thumbnail preserved and remapped
  const thumbTexIdx = json.extensions.VRM.meta.texture;
  assert.equal(typeof thumbTexIdx, 'number');
  assert.ok(json.textures[thumbTexIdx], 'Thumbnail texture must survive GC');

  // Blendshape binds & firstPerson meshAnnotations remapped cleanly
  assert.equal(json.extensions.VRM.blendShapeMaster.blendShapeGroups[0].binds.length, 1);
  assert.equal(json.extensions.VRM.blendShapeMaster.blendShapeGroups[0].binds[0].mesh, 0);
  assert.equal(json.extensions.VRM.firstPerson.meshAnnotations.length, 2);
  assert.equal(json.extensions.VRM.secondaryAnimation.boneGroups.length, 1);
  assert.equal(json.extensions.VRM.secondaryAnimation.boneGroups[0].comment, 'HipsPhysics');
}

// ---------------------------------------------------------------------------
// Test 3: extractGlbBinary (rigged single item, rigid single item, multi visible)
// ---------------------------------------------------------------------------
{
  const vrm0Buf = buildSyntheticVrm0();

  // 3a. Extract single rigged item (Face with morph targets + skin)
  const riggedGlb = extractGlbBinary(vrm0Buf, {
    keepPrimitives: [{ meshIndex: 0, primitiveIndex: 0 }],
  });
  const parsedRigged = assertValidGlb(riggedGlb.buffer);
  assert.equal(riggedGlb.summary.rigged, true);
  assert.equal(riggedGlb.summary.meshCount, 1);
  assert.ok(Array.isArray(parsedRigged.json.skins) && parsedRigged.json.skins.length === 1, 'Rigged GLB must preserve skin');
  assert.ok(
    parsedRigged.json.meshes[0].primitives[0].attributes.JOINTS_0 !== undefined &&
      parsedRigged.json.meshes[0].primitives[0].attributes.WEIGHTS_0 !== undefined,
    'Rigged GLB must preserve JOINTS_0 and WEIGHTS_0',
  );
  assert.ok(
    Array.isArray(parsedRigged.json.meshes[0].primitives[0].targets) &&
      parsedRigged.json.meshes[0].primitives[0].targets.length === 1,
    'Rigged GLB must preserve morph targets',
  );
  assert.equal(parsedRigged.json.extensions?.VRM, undefined, 'Avatar VRM extension must be stripped from garment GLB');

  // 3b. Extract single rigid item (RigidPin) -> honestly unskinned
  const rigidGlb = extractGlbBinary(vrm0Buf, {
    keepPrimitives: [{ meshIndex: 2, primitiveIndex: 0 }],
  });
  const parsedRigid = assertValidGlb(rigidGlb.buffer);
  assert.equal(rigidGlb.summary.rigged, false);
  assert.equal(parsedRigid.json.skins, undefined, 'Rigid GLB must not invent fake skins');
  assert.equal(parsedRigid.json.meshes.length, 1);

  // 3c. Extract multiple visible items together (Jacket + Pin)
  const multiGlb = extractGlbBinary(vrm0Buf, {
    keepPrimitives: [
      { meshIndex: 1, primitiveIndex: 0 },
      { meshIndex: 2, primitiveIndex: 0 },
    ],
  });
  const parsedMulti = assertValidGlb(multiGlb.buffer);
  assert.equal(multiGlb.summary.rigged, true);
  assert.equal(multiGlb.summary.meshCount, 2);
  assert.equal(parsedMulti.json.meshes.length, 2);
  assert.equal(parsedMulti.json.materials.length, 2);
}

// ---------------------------------------------------------------------------
// Test 4: VRM 1.0 split-shell triangle filtering + expression/springBone remap
// ---------------------------------------------------------------------------
{
  const bin = new BinBuilder();
  const bufferViews: any[] = [];
  const accessors: any[] = [];
  const addBuf = (bytes: Uint8Array, target?: number): number => {
    const slice = bin.append(bytes);
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: slice.byteOffset,
      byteLength: slice.byteLength,
      ...(target ? { target } : {}),
    });
    return idx;
  };
  const addAcc = (bv: number, componentType: number, count: number, type: string): number => {
    const idx = accessors.length;
    accessors.push({ bufferView: bv, componentType, count, type });
    return idx;
  };

  // Single merged primitive with 2 separate shells (triangle 0 at y=1, triangle 1 at y=2)
  const mergedPos = addAcc(
    addBuf(
      f32Bytes([
        0, 1, 0, 0.2, 1, 0, 0, 1.2, 0, // shell 0 (body) -> joint 0 (hips)
        0, 2, 0, 0.2, 2, 0, 0, 2.2, 0, // shell 1 (hair) -> joint 1 (hairSpring)
      ]),
      34962,
    ),
    5126,
    6,
    'VEC3',
  );
  const mergedJoints = addAcc(
    addBuf(
      u16Bytes([
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
      ]),
      34962,
    ),
    5123,
    6,
    'VEC4',
  );
  const mergedWeights = addAcc(
    addBuf(
      f32Bytes([
        1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
        1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
      ]),
      34962,
    ),
    5126,
    6,
    'VEC4',
  );
  const mergedIdx = addAcc(addBuf(u16Bytes([0, 1, 2, 3, 4, 5]), 34963), 5123, 6, 'SCALAR');
  const morphPos = addAcc(addBuf(f32Bytes(new Array(18).fill(0.01)), 34962), 5126, 6, 'VEC3');
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const ibmAcc = addAcc(addBuf(f32Bytes([...identity, ...identity])), 5126, 2, 'MAT4');
  const thumbBv = addBuf(new Uint8Array(64).fill(9));
  const binBytes = bin.build();

  const vrm1Json = {
    asset: { version: '2.0', generator: 'test-wardrobe-vrm1' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'Hips', children: [2] }, // 0
      { name: 'MergedMeshNode', mesh: 0, skin: 0 }, // 1
      { name: 'HairSpring', children: [] }, // 2
    ],
    skins: [{ joints: [0, 2], inverseBindMatrices: ibmAcc }],
    meshes: [
      {
        name: 'MergedAvatar',
        primitives: [
          {
            attributes: { POSITION: mergedPos, JOINTS_0: mergedJoints, WEIGHTS_0: mergedWeights },
            indices: mergedIdx,
            material: 0,
            targets: [{ POSITION: morphPos }],
          },
        ],
      },
    ],
    materials: [{ name: 'AtlasMat' }],
    images: [{ name: 'thumb', mimeType: 'image/png', bufferView: thumbBv }],
    bufferViews,
    accessors,
    buffers: [{ byteLength: binBytes.byteLength }],
    extensionsUsed: ['VRMC_vrm', 'VRMC_springBone'],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'SynthVrm1', authors: ['Test'], thumbnailImage: 0 },
        humanoid: { humanBones: { hips: { node: 0 } } },
        expressions: {
          preset: {
            happy: {
              morphTargetBinds: [{ node: 1, index: 0, weight: 1 }],
            },
          },
        },
      },
      VRMC_springBone: {
        specVersion: '1.0',
        springs: [{ name: 'HairChain', joints: [{ node: 2 }] }],
      },
    },
  };

  const vrm1Buf = packGlbBinary(vrm1Json, binBytes);

  // Strip shell 1 (triangle 1), keep only shell 0 (triangle 0)
  const stripped1 = stripVrmBinary(vrm1Buf, {
    keepPrimitives: [{ meshIndex: 0, primitiveIndex: 0, keptTriangleIndices: [0] }],
    pruneOrphanSpringBones: true,
  });

  const parsed1 = assertValidGlb(stripped1.buffer);
  assert.equal(stripped1.summary.vrmVersion, '1.0');
  assert.equal(stripped1.summary.keptTriangles, 1);
  assert.equal(stripped1.summary.removedTriangles, 1);
  assert.equal(stripped1.summary.prunedSpringGroups, 1, 'Orphaned HairChain spring must be pruned after stripping shell 1');
  assert.equal(parsed1.json.extensions.VRMC_springBone.springs.length, 0);
  assert.equal(parsed1.json.extensions.VRMC_vrm.expressions.preset.happy.morphTargetBinds.length, 1);
  assert.equal(parsed1.json.extensions.VRMC_vrm.meta.thumbnailImage, 0);
  assert.ok(parsed1.json.images[0], 'VRM 1.0 thumbnail image must be preserved');

  // Verify the filtered index accessor has count === 3 (1 triangle)
  const outIdxAccIdx = parsed1.json.meshes[0].primitives[0].indices;
  assert.equal(parsed1.json.accessors[outIdxAccIdx].count, 3);
}

console.log('✓ All Wardrobe binary strip, extract, and connected-shell tests passed.');
