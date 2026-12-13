import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildPatchedVrmFileName,
  isVrmRepairPatchNoop,
  patchVrmBinary,
} from '../src/core/vrmRepair';

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

function packGlb(json: Record<string, unknown>, binChunks: Uint8Array[]): ArrayBuffer {
  let binTotal = 0;
  for (const c of binChunks) binTotal += c.byteLength;
  const binPad = (4 - (binTotal % 4)) % 4;
  const binLen = binTotal + binPad;
  const bin = new Uint8Array(binLen);
  let off = 0;
  for (const c of binChunks) {
    bin.set(c, off);
    off += c.byteLength;
  }

  const jsonObj = {
    ...json,
    buffers: [{ byteLength: binTotal }],
  };
  const jsonRaw = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonLen = jsonRaw.byteLength + jsonPad;

  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLen, true);

  let pos = 12;
  view.setUint32(pos, jsonLen, true);
  view.setUint32(pos + 4, CHUNK_JSON, true);
  pos += 8;
  out.set(jsonRaw, pos);
  out.fill(0x20, pos + jsonRaw.byteLength, pos + jsonLen);
  pos += jsonLen;

  view.setUint32(pos, binLen, true);
  view.setUint32(pos + 4, CHUNK_BIN, true);
  pos += 8;
  out.set(bin, pos);
  return out.buffer;
}

function unpackGlb(bytes: Uint8Array): { json: any; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), GLB_MAGIC, 'GLB magic must be preserved');
  assert.equal(view.getUint32(4, true), GLB_VERSION, 'GLB version must be 2');
  assert.equal(view.getUint32(8, true), bytes.byteLength, 'GLB totalLength must match byteLength');

  const jsonLen = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), CHUNK_JSON);
  assert.equal(jsonLen % 4, 0, 'JSON chunk must be 4-byte aligned');
  const jsonStr = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)).trim();
  const json = JSON.parse(jsonStr);

  const binOffset = 20 + jsonLen;
  const binLen = view.getUint32(binOffset, true);
  assert.equal(view.getUint32(binOffset + 4, true), CHUNK_BIN);
  assert.equal(binLen % 4, 0, 'BIN chunk must be 4-byte aligned');
  const bin = bytes.subarray(binOffset + 8, binOffset + 8 + binLen);
  return { json, bin };
}

function f32Bytes(values: number[]): Uint8Array {
  const arr = new Float32Array(values);
  return new Uint8Array(arr.buffer);
}

function readF32Accessor(json: any, bin: Uint8Array, accessorIdx: number): number[] {
  const acc = json.accessors[accessorIdx];
  const bv = json.bufferViews[acc.bufferView];
  const comps = acc.type === 'VEC3' ? 3 : acc.type === 'MAT4' ? 16 : 1;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const view = new DataView(bin.buffer, bin.byteOffset + start, acc.count * comps * 4);
  const out: number[] = [];
  for (let i = 0; i < acc.count * comps; i++) {
    out.push(view.getFloat32(i * 4, true));
  }
  return out;
}

function computeJointWorldMatrix(
  nodes: any[],
  nodeIdx: number,
  extraLocalRotations?: Record<number, THREE.Quaternion>,
): THREE.Matrix4 {
  // Build parent map
  const parentOf = new Map<number, number>();
  nodes.forEach((n, idx) => {
    for (const child of n.children ?? []) {
      parentOf.set(child, idx);
    }
  });
  const chain: number[] = [];
  let cur: number | undefined = nodeIdx;
  while (cur !== undefined) {
    chain.push(cur);
    cur = parentOf.get(cur);
  }
  chain.reverse();

  const world = new THREE.Matrix4().identity();
  for (const idx of chain) {
    const n = nodes[idx];
    const t = n.translation ?? [0, 0, 0];
    const r = n.rotation ?? [0, 0, 0, 1];
    const s = n.scale ?? [1, 1, 1];
    const q = new THREE.Quaternion(r[0], r[1], r[2], r[3]);
    if (extraLocalRotations?.[idx]) {
      q.multiply(extraLocalRotations[idx]);
    }
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(t[0], t[1], t[2]),
      q,
      new THREE.Vector3(s[0], s[1], s[2]),
    );
    world.multiply(local);
  }
  return world;
}

function assertClose(actual: number, expected: number, eps = 1e-5, label = ''): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

function testVrm0FloorAndOriginPatch(): void {
  // Synthetic VRM 0.x model:
  // Remember VRM 0.x raw glTF coordinates are rotated 180 deg around Y in Three.js (x_world = -x_raw, z_world = -z_raw).
  // Suppose in Three.js world space:
  //   - Soles sit at Y = -0.015 m (15 mm below floor)
  //   - Avatar center is at world X = +0.04 m, Z = -0.03 m => raw glTF X = -0.04 m, Z = +0.03 m
  // Skeleton:
  //   node 0: Root [0, 0, 0] -> children [1 (hips), 3 (skinned mesh), 4 (unskinned hat)]
  //   node 1: hips [-0.04, 0.885, 0.03] -> children [2 (foot)]
  //   node 2: foot [0, -0.80, 0] (world raw pos: [-0.04, 0.085, 0.03])
  //   node 3: skinned mesh (mesh 0, skin 0) with sole vertex at [-0.04, -0.015, 0.03] and head vertex at [-0.04, 1.585, 0.03]
  //   node 4: unskinned accessory at [-0.04, 1.62, 0.03] with mesh 1 vertex at [0, 0, 0]

  const skinnedPositions = [-0.04, -0.015, 0.03, -0.04, 1.585, 0.03];
  const morphDeltas = [0.0, 0.02, -0.01, 0.0, 0.05, 0.0];
  const hatPositions = [0, 0, 0];

  const hipsWorld = new THREE.Matrix4().makeTranslation(-0.04, 0.885, 0.03);
  const footWorld = new THREE.Matrix4().makeTranslation(-0.04, 0.085, 0.03);
  const ibmHips = hipsWorld.clone().invert().elements;
  const ibmFoot = footWorld.clone().invert().elements;

  const b0 = f32Bytes(skinnedPositions);
  const b1 = f32Bytes(morphDeltas);
  const b2 = f32Bytes(hatPositions);
  const b3 = f32Bytes([...ibmHips, ...ibmFoot]);

  const json = {
    asset: { version: '2.0', generator: 'test-vrm-repair' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Root', children: [1, 3, 4] },
      { name: 'hips', translation: [-0.04, 0.885, 0.03], children: [2] },
      { name: 'leftFoot', translation: [0, -0.8, 0] },
      { name: 'Body', mesh: 0, skin: 0 },
      { name: 'Hat', translation: [-0.04, 1.62, 0.03], mesh: 1 },
    ],
    meshes: [
      {
        name: 'BodyMesh',
        primitives: [
          {
            attributes: { POSITION: 0 },
            targets: [{ POSITION: 1 }],
          },
        ],
      },
      {
        name: 'HatMesh',
        primitives: [{ attributes: { POSITION: 2 } }],
      },
    ],
    skins: [{ joints: [1, 2], inverseBindMatrices: 3 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: b0.byteLength },
      { buffer: 0, byteOffset: b0.byteLength, byteLength: b1.byteLength },
      { buffer: 0, byteOffset: b0.byteLength + b1.byteLength, byteLength: b2.byteLength },
      {
        buffer: 0,
        byteOffset: b0.byteLength + b1.byteLength + b2.byteLength,
        byteLength: b3.byteLength,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
        min: [-0.04, -0.015, 0.03],
        max: [-0.04, 1.585, 0.03],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
        min: [0, 0.02, -0.01],
        max: [0, 0.05, 0],
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: 1,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [0, 0, 0],
      },
      {
        bufferView: 3,
        componentType: 5126,
        count: 2,
        type: 'MAT4',
      },
    ],
    extensions: {
      VRM: {
        specVersion: '0.0',
        meta: { title: 'TestVrm0', author: 'UnitTest' },
        firstPerson: { firstPersonBoneOffset: { x: 0, y: 0.06, z: 0 } },
        secondaryAnimation: {
          boneGroups: [{ hitRadius: 0.02 }],
          colliderGroups: [{ colliders: [{ offset: { x: 0, y: 0.1, z: 0 }, radius: 0.08 }] }],
        },
      },
    },
  };

  const rawGlb = packGlb(json, [b0, b1, b2, b3]);

  // Patch in Three.js world space: lift +0.015 m in Y, shift -0.04 m in X, +0.03 m in Z
  const patched = patchVrmBinary(rawGlb, {
    offsetX: -0.04,
    offsetY: 0.015,
    offsetZ: 0.03,
    scale: 1,
  });

  assert.equal(patched.summary.vrmVersion, '0.x');
  assert.equal(patched.summary.patchedPositionAccessors, 1);
  assert.equal(patched.summary.patchedIbmAccessors, 1);

  const parsed = unpackGlb(new Uint8Array(patched.buffer));
  // Preserved metadata byte-for-byte
  assert.equal(parsed.json.extensions.VRM.meta.title, 'TestVrm0');
  assert.equal(parsed.json.extensions.VRM.meta.author, 'UnitTest');

  // Check raw glTF rest-pose skinned sole vertex & accessor bounds
  const newPos = readF32Accessor(parsed.json, parsed.bin, 0);
  const newIbm = readF32Accessor(parsed.json, parsed.bin, 3);

  const footRestWorld = computeJointWorldMatrix(parsed.json.nodes, 2);
  const footIbmMat = new THREE.Matrix4().fromArray(newIbm.slice(16, 32));
  const soleV = new THREE.Vector3(newPos[0], newPos[1], newPos[2]);
  const skinnedRestSole = soleV.clone().applyMatrix4(footIbmMat).applyMatrix4(footRestWorld);

  // Raw glTF shift for VRM 0.x is (-offsetX, +offsetY, -offsetZ) = (+0.04, +0.015, -0.03)
  assertClose(skinnedRestSole.x, 0, 1e-5, 'VRM 0.x rest sole X');
  assertClose(skinnedRestSole.y, 0, 1e-5, 'VRM 0.x rest sole Y');
  assertClose(skinnedRestSole.z, 0, 1e-5, 'VRM 0.x rest sole Z');
  assertClose(parsed.json.accessors[0].min[1], 0, 1e-5, 'accessor min.y updated');
  assertClose(parsed.json.accessors[0].max[1], 1.6, 1e-5, 'accessor max.y updated');

  // Check ANIMATED pose (hips rotated 35 deg around X, 25 deg around Y):
  // The skinned sole vertex must match rotating the original rest offset around the new hips pivot!
  const animRot = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(35), THREE.MathUtils.degToRad(25), 0, 'XYZ'),
  );
  const animFootWorld = computeJointWorldMatrix(parsed.json.nodes, 2, { 1: animRot });
  const animSkinnedSole = soleV.clone().applyMatrix4(footIbmMat).applyMatrix4(animFootWorld);

  // Expected: original animated sole shifted by raw (+0.04, +0.015, -0.03)
  const origAnimFootWorld = computeJointWorldMatrix(json.nodes, 2, { 1: animRot });
  const origFootIbm = new THREE.Matrix4().fromArray(ibmFoot);
  const origSoleV = new THREE.Vector3(-0.04, -0.015, 0.03);
  const expectedAnimSole = origSoleV
    .clone()
    .applyMatrix4(origFootIbm)
    .applyMatrix4(origAnimFootWorld)
    .add(new THREE.Vector3(0.04, 0.015, -0.03));

  assertClose(animSkinnedSole.x, expectedAnimSole.x, 1e-5, 'VRM 0.x animated sole X');
  assertClose(animSkinnedSole.y, expectedAnimSole.y, 1e-5, 'VRM 0.x animated sole Y');
  assertClose(animSkinnedSole.z, expectedAnimSole.z, 1e-5, 'VRM 0.x animated sole Z');

  // Check unskinned accessory shifted once (no double shift)
  const hatWorld = computeJointWorldMatrix(parsed.json.nodes, 4);
  const hatPos = new THREE.Vector3(0, 0, 0).applyMatrix4(hatWorld);
  assertClose(hatPos.x, 0, 1e-5, 'VRM 0.x unskinned hat X');
  assertClose(hatPos.y, 1.635, 1e-5, 'VRM 0.x unskinned hat Y');
  assertClose(hatPos.z, 0, 1e-5, 'VRM 0.x unskinned hat Z');
}

function testVrm1UnitScaleAndFloorPatch(): void {
  // Synthetic VRM 1.0 exported in centimeters (100x too large) + 1.5 m below floor (= -15 mm after 0.01x)
  const skinnedPositions = [0, -1.5, 0, 0, 158.5, 0];
  const morphDeltas = [0, 5, 0, 0, 10, 0];

  const hipsWorld = new THREE.Matrix4().makeTranslation(0, 88.5, 0);
  const ibmHips = hipsWorld.clone().invert().elements;

  const b0 = f32Bytes(skinnedPositions);
  const b1 = f32Bytes(morphDeltas);
  const b2 = f32Bytes([...ibmHips]);

  const json = {
    asset: { version: '2.0', generator: 'test-vrm-repair' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'hips', translation: [0, 88.5, 0] },
      { name: 'Body', mesh: 0, skin: 0 },
    ],
    meshes: [
      {
        name: 'BodyMesh',
        primitives: [
          {
            attributes: { POSITION: 0 },
            targets: [{ POSITION: 1 }],
          },
        ],
      },
    ],
    skins: [{ joints: [0], inverseBindMatrices: 2 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: b0.byteLength },
      { buffer: 0, byteOffset: b0.byteLength, byteLength: b1.byteLength },
      { buffer: 0, byteOffset: b0.byteLength + b1.byteLength, byteLength: b2.byteLength },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
        min: [0, -1.5, 0],
        max: [0, 158.5, 0],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
        min: [0, 5, 0],
        max: [0, 10, 0],
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: 1,
        type: 'MAT4',
      },
    ],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'CmAvatar' },
        lookAt: { offsetFromHeadBone: [0, 6, 0] },
      },
      VRMC_springBone: {
        specVersion: '1.0',
        colliders: [{ node: 0, shape: { sphere: { offset: [0, 10, 0], radius: 8 } } }],
        springs: [{ joints: [{ node: 0, hitRadius: 5 }] }],
      },
    },
  };

  const rawGlb = packGlb(json, [b0, b1, b2]);
  const patched = patchVrmBinary(rawGlb, {
    offsetX: 0,
    offsetY: 0.015,
    offsetZ: 0,
    scale: 0.01,
  });

  assert.equal(patched.summary.vrmVersion, '1.0');
  assert.equal(patched.summary.patchedMorphAccessors, 1);

  const parsed = unpackGlb(new Uint8Array(patched.buffer));
  const newPos = readF32Accessor(parsed.json, parsed.bin, 0);
  const newMorph = readF32Accessor(parsed.json, parsed.bin, 1);
  const newIbm = readF32Accessor(parsed.json, parsed.bin, 2);

  // Rest sole = (-1.5 * 0.01) + 0.015 = 0.0 m; head = (158.5 * 0.01) + 0.015 = 1.60 m
  assertClose(newPos[1], 0, 1e-5, 'VRM 1.0 scaled+grounded sole Y');
  assertClose(newPos[4], 1.6, 1e-5, 'VRM 1.0 scaled+grounded head Y');

  // Morph delta scaled cleanly by 0.01
  assertClose(newMorph[1], 0.05, 1e-5, 'VRM 1.0 morph delta 0 Y');
  assertClose(newMorph[4], 0.1, 1e-5, 'VRM 1.0 morph delta 1 Y');

  // Animated rotation at 0.01x scale: zero distortion
  const animRot = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(40), 0, 0, 'XYZ'),
  );
  const hipsAnimWorld = computeJointWorldMatrix(parsed.json.nodes, 0, { 0: animRot });
  const hipsIbmMat = new THREE.Matrix4().fromArray(newIbm);
  const soleV = new THREE.Vector3(newPos[0], newPos[1], newPos[2]);
  const animSole = soleV.clone().applyMatrix4(hipsIbmMat).applyMatrix4(hipsAnimWorld);

  // Original distance from hips (88.5) to sole (-1.5) is 90.0 cm = 0.90 m along -Y;
  // rotated +40 deg around X -> y = 0.90 - 0.90*cos(40), z = -0.90*sin(40)
  const expectedY = 0.9 - 0.9 * Math.cos(THREE.MathUtils.degToRad(40));
  const expectedZ = -0.9 * Math.sin(THREE.MathUtils.degToRad(40));
  assertClose(animSole.y, expectedY, 1e-5, 'VRM 1.0 scaled animated sole Y');
  assertClose(animSole.z, expectedZ, 1e-5, 'VRM 1.0 scaled animated sole Z');

  // VRM 1.0 extensions scaled cleanly
  assertClose(parsed.json.extensions.VRMC_vrm.lookAt.offsetFromHeadBone[1], 0.06, 1e-5, 'lookAt offset Y');
  assertClose(
    parsed.json.extensions.VRMC_springBone.colliders[0].shape.sphere.offset[1],
    0.1,
    1e-5,
    'springBone collider offset Y',
  );
  assertClose(
    parsed.json.extensions.VRMC_springBone.colliders[0].shape.sphere.radius,
    0.08,
    1e-5,
    'springBone collider radius',
  );
  assertClose(
    parsed.json.extensions.VRMC_springBone.springs[0].joints[0].hitRadius,
    0.05,
    1e-5,
    'springBone hitRadius',
  );
}

function testHelpers(): void {
  assert.equal(isVrmRepairPatchNoop({ offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1 }), true);
  assert.equal(isVrmRepairPatchNoop({ offsetX: 0, offsetY: 0.015, offsetZ: 0, scale: 1 }), false);
  assert.equal(buildPatchedVrmFileName('MANUKA.vrm'), 'MANUKA-fixed.vrm');
  assert.equal(buildPatchedVrmFileName('MANUKA-fixed.vrm'), 'MANUKA-fixed.vrm');
  assert.equal(buildPatchedVrmFileName('avatar'), 'avatar-fixed.vrm');
}

testHelpers();
testVrm0FloorAndOriginPatch();
testVrm1UnitScaleAndFloorPatch();
console.log('test-vrm-repair: ALL PASS');
