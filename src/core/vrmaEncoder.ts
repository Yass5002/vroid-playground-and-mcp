import * as THREE from 'three';

const VRM_EXPRESSION_PRESETS = new Set([
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
  'blink',
  'happy',
  'angry',
  'sad',
  'relaxed',
  'lookUp',
  'surprised',
  'lookDown',
  'lookLeft',
  'lookRight',
  'blinkLeft',
  'blinkRight',
  'neutral',
]);

export interface VrmaBoneRotationTrackInput {
  bone: string;
  times: number[];
  /** Flat quaternion values [x, y, z, w, ...] (length = times.length * 4) */
  quaternions: number[];
}

export interface VrmaHipsTranslationTrackInput {
  times: number[];
  /** Flat world-space positions [x, y, z, ...] (length = times.length * 3) */
  positions: number[];
}

export interface VrmaExpressionTrackInput {
  name: string;
  times: number[];
  /** Scalar weights 0..1 (length = times.length) */
  weights: number[];
}

export interface VrmaBoneNodeInput {
  bone: string;
  parentBone?: string | null;
  restTranslation?: [number, number, number];
}

export interface VrmaEncodeInput {
  name?: string;
  restHipsHeight?: number;
  /** Optional hierarchical humanoid skeleton definition (e.g. from retargeting engine). */
  boneNodes?: VrmaBoneNodeInput[];
  boneRotations?: VrmaBoneRotationTrackInput[];
  hipsTranslation?: VrmaHipsTranslationTrackInput;
  expressions?: VrmaExpressionTrackInput[];
}

/**
 * Helper to convert Euler degrees (XYZ) to a unit quaternion [x, y, z, w].
 */
export function eulerDegToQuatArray(xDeg: number, yDeg: number, zDeg: number): [number, number, number, number] {
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(xDeg),
    THREE.MathUtils.degToRad(yDeg),
    THREE.MathUtils.degToRad(zDeg),
    'XYZ',
  );
  const q = new THREE.Quaternion().setFromEuler(euler).normalize();
  return [q.x, q.y, q.z, q.w];
}

/**
 * Encodes humanoid bone rotation tracks, optional hips translation, and optional expression
 * tracks into a spec-compliant VRMC_vrm_animation 1.0 binary (.vrma / GLB 2.0).
 */
export function encodeVrmaBinary(input: VrmaEncodeInput): Uint8Array {
  const restHipsY = input.restHipsHeight ?? 1.0;
  const boneRotations = input.boneRotations ?? [];
  const expressions = input.expressions ?? [];

  const nodes: Array<Record<string, unknown>> = [];
  const sceneRootIndices: number[] = [];
  const humanBonesExt: Record<string, { node: number }> = {};
  const boneNodeIndex = new Map<string, number>();

  let hipsIdx = 0;

  if (input.boneNodes && input.boneNodes.length > 0) {
    // Hierarchical mode: preserve rest translations and parent-child bone tree
    const ensureHipsFirst = [...input.boneNodes].sort((a, b) => {
      if (a.bone === 'hips') return -1;
      if (b.bone === 'hips') return 1;
      return 0;
    });

    for (const bn of ensureHipsFirst) {
      if (boneNodeIndex.has(bn.bone)) continue;
      const idx = nodes.length;
      const t = bn.restTranslation ?? (bn.bone === 'hips' ? [0, restHipsY, 0] : [0, 0, 0]);
      nodes.push({
        name: bn.bone,
        translation: [
          Math.round(t[0] * 1e6) / 1e6,
          Math.round(t[1] * 1e6) / 1e6,
          Math.round(t[2] * 1e6) / 1e6,
        ],
        rotation: [0, 0, 0, 1],
      });
      boneNodeIndex.set(bn.bone, idx);
      humanBonesExt[bn.bone] = { node: idx };
    }

    // Wire parent -> children references
    const childLists = new Map<number, number[]>();
    for (const bn of ensureHipsFirst) {
      const childIdx = boneNodeIndex.get(bn.bone);
      if (childIdx === undefined) continue;
      const parentIdx = bn.parentBone ? boneNodeIndex.get(bn.parentBone) : undefined;
      if (parentIdx !== undefined && parentIdx !== childIdx) {
        const list = childLists.get(parentIdx) ?? [];
        list.push(childIdx);
        childLists.set(parentIdx, list);
      } else {
        sceneRootIndices.push(childIdx);
      }
    }
    for (const [parentIdx, children] of childLists.entries()) {
      nodes[parentIdx].children = children;
    }

    if (!boneNodeIndex.has('hips')) {
      hipsIdx = nodes.length;
      nodes.push({
        name: 'hips',
        translation: [0, restHipsY, 0],
        rotation: [0, 0, 0, 1],
      });
      sceneRootIndices.unshift(hipsIdx);
      boneNodeIndex.set('hips', hipsIdx);
      humanBonesExt['hips'] = { node: hipsIdx };
    } else {
      hipsIdx = boneNodeIndex.get('hips')!;
    }

    // Add any extra tracks not listed in boneNodes as root identity nodes
    for (const track of boneRotations) {
      if (!boneNodeIndex.has(track.bone)) {
        const idx = nodes.length;
        nodes.push({
          name: track.bone,
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 1],
        });
        sceneRootIndices.push(idx);
        boneNodeIndex.set(track.bone, idx);
        humanBonesExt[track.bone] = { node: idx };
      }
    }
  } else {
    // Always include a hips node at restHipsY so VRMC_vrm_animation T-pose rest hips height is valid
    hipsIdx = nodes.length;
    nodes.push({
      name: 'hips',
      translation: [0, restHipsY, 0],
      rotation: [0, 0, 0, 1],
    });
    sceneRootIndices.push(hipsIdx);
    boneNodeIndex.set('hips', hipsIdx);
    humanBonesExt['hips'] = { node: hipsIdx };

    // Create identity-oriented humanoid bone nodes under root (rest world rotation = identity)
    for (const track of boneRotations) {
      if (!boneNodeIndex.has(track.bone)) {
        const idx = nodes.length;
        nodes.push({
          name: track.bone,
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 1],
        });
        sceneRootIndices.push(idx);
        boneNodeIndex.set(track.bone, idx);
        humanBonesExt[track.bone] = { node: idx };
      }
    }
  }

  // Create expression nodes (VRMC_vrm_animation encodes expression weight in translation.x)
  const presetExprExt: Record<string, { node: number }> = {};
  const customExprExt: Record<string, { node: number }> = {};
  const exprNodeIndex = new Map<string, number>();

  for (const expr of expressions) {
    if (!exprNodeIndex.has(expr.name)) {
      const idx = nodes.length;
      nodes.push({
        name: `expr_${expr.name}`,
        translation: [0, 0, 0],
      });
      sceneRootIndices.push(idx);
      exprNodeIndex.set(expr.name, idx);
      if (VRM_EXPRESSION_PRESETS.has(expr.name)) {
        presetExprExt[expr.name] = { node: idx };
      } else {
        customExprExt[expr.name] = { node: idx };
      }
    }
  }

  // Binary buffer builder (all Float32Array segments, 4-byte aligned)
  const binChunks: Uint8Array[] = [];
  let binByteOffset = 0;
  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];

  const appendFloatAccessor = (
    values: number[],
    type: 'SCALAR' | 'VEC3' | 'VEC4',
    includeMinMax: boolean,
  ): number => {
    const f32 = new Float32Array(values);
    const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binByteOffset,
      byteLength: bytes.byteLength,
    });
    binChunks.push(bytes);
    binByteOffset += bytes.byteLength;

    const components = type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4;
    const count = Math.floor(values.length / components);
    const acc: Record<string, unknown> = {
      bufferView: viewIndex,
      componentType: 5126, // FLOAT
      count,
      type,
    };

    if (includeMinMax && count > 0) {
      const min = new Array<number>(components).fill(Infinity);
      const max = new Array<number>(components).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < components; c++) {
          const v = values[i * components + c];
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }

    const accIndex = accessors.length;
    accessors.push(acc);
    return accIndex;
  };

  const samplers: Array<Record<string, unknown>> = [];
  const channels: Array<Record<string, unknown>> = [];

  // Bone rotation channels
  for (const track of boneRotations) {
    if (track.times.length === 0 || track.quaternions.length !== track.times.length * 4) continue;
    const inputAcc = appendFloatAccessor(track.times, 'SCALAR', true);
    const outputAcc = appendFloatAccessor(track.quaternions, 'VEC4', false);
    const samplerIndex = samplers.length;
    samplers.push({ input: inputAcc, interpolation: 'LINEAR', output: outputAcc });
    channels.push({
      sampler: samplerIndex,
      target: {
        node: boneNodeIndex.get(track.bone)!,
        path: 'rotation',
      },
    });
  }

  // Optional hips translation channel
  if (
    input.hipsTranslation &&
    input.hipsTranslation.times.length > 0 &&
    input.hipsTranslation.positions.length === input.hipsTranslation.times.length * 3
  ) {
    const inputAcc = appendFloatAccessor(input.hipsTranslation.times, 'SCALAR', true);
    const outputAcc = appendFloatAccessor(input.hipsTranslation.positions, 'VEC3', false);
    const samplerIndex = samplers.length;
    samplers.push({ input: inputAcc, interpolation: 'LINEAR', output: outputAcc });
    channels.push({
      sampler: samplerIndex,
      target: {
        node: hipsIdx,
        path: 'translation',
      },
    });
  }

  // Expression channels (weight stored in translation.x)
  for (const expr of expressions) {
    if (expr.times.length === 0 || expr.weights.length !== expr.times.length) continue;
    const vec3Values: number[] = [];
    for (const w of expr.weights) {
      vec3Values.push(w, 0, 0);
    }
    const inputAcc = appendFloatAccessor(expr.times, 'SCALAR', true);
    const outputAcc = appendFloatAccessor(vec3Values, 'VEC3', false);
    const samplerIndex = samplers.length;
    samplers.push({ input: inputAcc, interpolation: 'LINEAR', output: outputAcc });
    channels.push({
      sampler: samplerIndex,
      target: {
        node: exprNodeIndex.get(expr.name)!,
        path: 'translation',
      },
    });
  }

  // Pad binary buffer to 4-byte boundary
  const binPad = (4 - (binByteOffset % 4)) % 4;
  const totalBinLength = binByteOffset + binPad;
  const binBuffer = new Uint8Array(totalBinLength);
  let writePos = 0;
  for (const chunk of binChunks) {
    binBuffer.set(chunk, writePos);
    writePos += chunk.byteLength;
  }

  const vrmaExtension: Record<string, unknown> = {
    specVersion: '1.0',
    humanoid: {
      humanBones: humanBonesExt,
    },
  };

  if (Object.keys(presetExprExt).length > 0 || Object.keys(customExprExt).length > 0) {
    vrmaExtension.expressions = {
      ...(Object.keys(presetExprExt).length > 0 ? { preset: presetExprExt } : {}),
      ...(Object.keys(customExprExt).length > 0 ? { custom: customExprExt } : {}),
    };
  }

  const gltfJson: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'VRM Playground',
    },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: {
      VRMC_vrm_animation: vrmaExtension,
    },
    scene: 0,
    scenes: [{ nodes: sceneRootIndices }],
    nodes,
    buffers: [{ byteLength: totalBinLength }],
    bufferViews,
    accessors,
    animations: [
      {
        name: input.name || 'Clip',
        channels,
        samplers,
      },
    ],
  };

  const rawJsonBytes = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPad = (4 - (rawJsonBytes.byteLength % 4)) % 4;
  const paddedJsonLength = rawJsonBytes.byteLength + jsonPad;
  const jsonChunk = new Uint8Array(paddedJsonLength);
  jsonChunk.set(rawJsonBytes, 0);
  for (let i = rawJsonBytes.byteLength; i < paddedJsonLength; i++) {
    jsonChunk[i] = 0x20; // GLB JSON chunk must be space-padded
  }

  // Assemble GLB: 12-byte header + 8-byte JSON header + JSON + 8-byte BIN header + BIN
  const totalLength = 12 + 8 + paddedJsonLength + 8 + totalBinLength;
  const glb = new Uint8Array(totalLength);
  const view = new DataView(glb.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true); // glTF version 2
  view.setUint32(8, totalLength, true);

  // JSON chunk
  view.setUint32(12, paddedJsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  glb.set(jsonChunk, 20);

  // BIN chunk
  const binHeaderOffset = 20 + paddedJsonLength;
  view.setUint32(binHeaderOffset, totalBinLength, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true); // "BIN\0"
  glb.set(binBuffer, binHeaderOffset + 8);

  return glb;
}
