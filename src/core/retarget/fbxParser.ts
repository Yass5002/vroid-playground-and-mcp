import { unzlibSync } from 'fflate';
import {
  RetargetPipelineError,
  type RotationOrderCode,
  type SourceBoneNode,
  type SourceMotion,
  type SourceScalarCurve,
  type SourceVec3Track,
} from './types';

const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  \x00';
const FBX_TIME_SECOND = 46186158000;

const ROT_ORDER_MAP: Record<number, RotationOrderCode> = {
  0: 'XYZ',
  1: 'XZY',
  2: 'YZX',
  3: 'YXZ',
  4: 'ZXY',
  5: 'ZYX',
};

type FbxPropValue =
  | number
  | bigint
  | boolean
  | string
  | Uint8Array
  | Float32Array
  | Float64Array
  | Int32Array
  | BigInt64Array;

interface FbxBinaryNode {
  name: string;
  props: FbxPropValue[];
  children: FbxBinaryNode[];
}

const textDecoder = new TextDecoder('utf-8');

export function isBinaryFbxBuffer(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 27) return false;
  for (let i = 0; i < FBX_BINARY_MAGIC.length; i++) {
    if (bytes[i] !== FBX_BINARY_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

export function isAsciiFbxBuffer(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) return false;
  if (isBinaryFbxBuffer(bytes)) return false;
  const head = textDecoder.decode(bytes.subarray(0, Math.min(bytes.byteLength, 1024)));
  const trimmed = head.trimStart();
  return (
    /^;\s*FBX/i.test(trimmed) ||
    trimmed.includes('FBXHeaderExtension:') ||
    trimmed.includes('FBXHeaderVersion:')
  );
}

function readFbxBinaryTree(buffer: ArrayBuffer | Uint8Array): {
  version: number;
  nodes: FbxBinaryNode[];
} {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (!isBinaryFbxBuffer(bytes)) {
    if (isAsciiFbxBuffer(bytes)) {
      throw new RetargetPipelineError(
        'ASCII_FBX_UNSUPPORTED',
        'ASCII FBX files are not supported. Export or save the animation as Binary FBX.',
        undefined,
        'Re-export from Blender, Maya, or Mixamo as FBX Binary.',
      );
    }
    throw new RetargetPipelineError(
      'INVALID_FBX',
      'File is not a valid binary FBX animation.',
    );
  }

  const version = view.getUint32(23, true);
  const is64Bit = version >= 7500;
  const nullRecordSize = is64Bit ? 25 : 13;

  const ensureBounds = (offset: number, size: number) => {
    if (offset < 0 || offset + size > bytes.byteLength) {
      throw new RetargetPipelineError(
        'INVALID_FBX',
        'Unexpected end of binary FBX file while reading data.',
      );
    }
  };

  const readProp = (offset: number): [FbxPropValue, number] => {
    ensureBounds(offset, 1);
    const typeCode = String.fromCharCode(bytes[offset]);
    let pos = offset + 1;

    switch (typeCode) {
      case 'Y': {
        ensureBounds(pos, 2);
        return [view.getInt16(pos, true), pos + 2];
      }
      case 'C': {
        ensureBounds(pos, 1);
        return [bytes[pos] !== 0, pos + 1];
      }
      case 'I': {
        ensureBounds(pos, 4);
        return [view.getInt32(pos, true), pos + 4];
      }
      case 'F': {
        ensureBounds(pos, 4);
        return [view.getFloat32(pos, true), pos + 4];
      }
      case 'D': {
        ensureBounds(pos, 8);
        return [view.getFloat64(pos, true), pos + 8];
      }
      case 'L': {
        ensureBounds(pos, 8);
        return [view.getBigInt64(pos, true), pos + 8];
      }
      case 'S':
      case 'R': {
        ensureBounds(pos, 4);
        const len = view.getUint32(pos, true);
        pos += 4;
        ensureBounds(pos, len);
        const slice = bytes.subarray(pos, pos + len);
        if (typeCode === 'S') {
          return [textDecoder.decode(slice), pos + len];
        }
        return [slice.slice(), pos + len];
      }
      case 'f':
      case 'd':
      case 'l':
      case 'i':
      case 'b': {
        ensureBounds(pos, 12);
        const arrayLength = view.getUint32(pos, true);
        const encoding = view.getUint32(pos + 4, true);
        const compressedLength = view.getUint32(pos + 8, true);
        pos += 12;
        ensureBounds(pos, compressedLength);

        let raw = bytes.subarray(pos, pos + compressedLength);
        pos += compressedLength;

        if (encoding === 1) {
          try {
            raw = unzlibSync(raw);
          } catch {
            throw new RetargetPipelineError(
              'INVALID_FBX',
              'Failed to decompress binary FBX property array.',
            );
          }
        } else if (encoding !== 0) {
          throw new RetargetPipelineError(
            'INVALID_FBX',
            `Unsupported binary FBX array encoding (${encoding}).`,
          );
        }

        const rawView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        if (typeCode === 'f') {
          const out = new Float32Array(arrayLength);
          for (let i = 0; i < arrayLength; i++) out[i] = rawView.getFloat32(i * 4, true);
          return [out, pos];
        }
        if (typeCode === 'd') {
          const out = new Float64Array(arrayLength);
          for (let i = 0; i < arrayLength; i++) out[i] = rawView.getFloat64(i * 8, true);
          return [out, pos];
        }
        if (typeCode === 'l') {
          const out = new BigInt64Array(arrayLength);
          for (let i = 0; i < arrayLength; i++) out[i] = rawView.getBigInt64(i * 8, true);
          return [out, pos];
        }
        if (typeCode === 'i') {
          const out = new Int32Array(arrayLength);
          for (let i = 0; i < arrayLength; i++) out[i] = rawView.getInt32(i * 4, true);
          return [out, pos];
        }
        const out = new Uint8Array(arrayLength);
        out.set(raw.subarray(0, arrayLength));
        return [out, pos];
      }
      default:
        throw new RetargetPipelineError(
          'INVALID_FBX',
          `Unsupported binary FBX property type "${typeCode}".`,
        );
    }
  };

  const readNode = (offset: number): [FbxBinaryNode | null, number] => {
    ensureBounds(offset, nullRecordSize);
    let endOffset: number;
    let numProps: number;
    let nameLen: number;
    let pos = offset;

    if (is64Bit) {
      endOffset = Number(view.getBigUint64(pos, true));
      numProps = Number(view.getBigUint64(pos + 8, true));
      // propListLen at pos + 16
      nameLen = bytes[pos + 24];
      pos += 25;
    } else {
      endOffset = view.getUint32(pos, true);
      numProps = view.getUint32(pos + 4, true);
      // propListLen at pos + 8
      nameLen = bytes[pos + 12];
      pos += 13;
    }

    if (endOffset === 0) {
      return [null, pos];
    }

    if (endOffset > bytes.byteLength || endOffset < pos + nameLen) {
      throw new RetargetPipelineError(
        'INVALID_FBX',
        'Corrupted node offset in binary FBX file.',
      );
    }

    const name = textDecoder.decode(bytes.subarray(pos, pos + nameLen));
    pos += nameLen;

    const props: FbxPropValue[] = [];
    for (let i = 0; i < numProps; i++) {
      const [val, nextPos] = readProp(pos);
      props.push(val);
      pos = nextPos;
    }

    const children: FbxBinaryNode[] = [];
    while (pos < endOffset - nullRecordSize) {
      const [child, nextPos] = readNode(pos);
      pos = nextPos;
      if (!child) break;
      children.push(child);
    }

    return [{ name, props, children }, endOffset];
  };

  const nodes: FbxBinaryNode[] = [];
  let pos = 27;
  while (pos <= bytes.byteLength - nullRecordSize) {
    const [node, nextPos] = readNode(pos);
    pos = nextPos;
    if (!node) break;
    nodes.push(node);
  }

  return { version, nodes };
}

function toIdString(value: FbxPropValue | undefined): string {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Math.trunc(value).toString();
  if (typeof value === 'string') return value;
  return '';
}

function toNumber(value: FbxPropValue | undefined, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  return fallback;
}

function readProperties70(node: FbxBinaryNode): Record<string, FbxPropValue[]> {
  const propsMap: Record<string, FbxPropValue[]> = {};
  for (const child of node.children) {
    if (child.name !== 'Properties70') continue;
    for (const p of child.children) {
      if (p.props.length > 0 && typeof p.props[0] === 'string') {
        propsMap[p.props[0]] = p.props.slice(4);
      }
    }
  }
  return propsMap;
}

function readVec3Prop(
  props: Record<string, FbxPropValue[]>,
  key: string,
  fallback: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const arr = props[key];
  if (!arr || arr.length < 3) return [...fallback] as [number, number, number];
  return [
    toNumber(arr[0], fallback[0]),
    toNumber(arr[1], fallback[1]),
    toNumber(arr[2], fallback[2]),
  ];
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '') || fileName;
}

interface RawCurveNode {
  id: string;
  props: Record<string, FbxPropValue[]>;
  curves: Record<string, RawCurve>;
}

interface RawCurve {
  keyTime: BigInt64Array;
  keyValue: Float32Array;
}

/**
 * Parses a binary FBX file directly into the format-agnostic `SourceMotion` IR.
 * Pure TypeScript (uses `fflate` for zlib arrays) — works identically in browser & Node.js.
 */
export function parseFbxToSourceMotion(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): SourceMotion {
  const { version, nodes } = readFbxBinaryTree(buffer);

  // 1. GlobalSettings: axis basis + unit scale
  const gs: Record<string, number> = {
    UpAxis: 1,
    UpAxisSign: 1,
    FrontAxis: 2,
    FrontAxisSign: 1,
    CoordAxis: 0,
    CoordAxisSign: 1,
    UnitScaleFactor: 1.0,
  };

  for (const n of nodes) {
    if (n.name !== 'GlobalSettings') continue;
    for (const ch of n.children) {
      if (ch.name !== 'Properties70') continue;
      for (const p of ch.children) {
        if (p.props.length > 0 && typeof p.props[0] === 'string' && p.props[0] in gs) {
          gs[p.props[0]] = toNumber(p.props[p.props.length - 1], gs[p.props[0]]);
        }
      }
    }
  }

  const unitScale = (gs.UnitScaleFactor || 1.0) * 0.01; // FBX default cm -> meters

  // Build 3x3 coordinate basis matrix from FBX world to glTF right-handed (+X, +Y up, +Z front)
  const fbxX: [number, number, number] = [0, 0, 0];
  const fbxY: [number, number, number] = [0, 0, 0];
  const fbxZ: [number, number, number] = [0, 0, 0];
  const coordAxis = Math.max(0, Math.min(2, Math.trunc(gs.CoordAxis)));
  const upAxis = Math.max(0, Math.min(2, Math.trunc(gs.UpAxis)));
  const frontAxis = Math.max(0, Math.min(2, Math.trunc(gs.FrontAxis)));
  fbxX[coordAxis] = gs.CoordAxisSign >= 0 ? 1 : -1;
  fbxY[upAxis] = gs.UpAxisSign >= 0 ? 1 : -1;
  fbxZ[frontAxis] = gs.FrontAxisSign >= 0 ? 1 : -1;

  // Columns are [fbxX, fbxY, fbxZ]; store in row-major order
  const m00 = fbxX[0], m01 = fbxY[0], m02 = fbxZ[0];
  const m10 = fbxX[1], m11 = fbxY[1], m12 = fbxZ[1];
  const m20 = fbxX[2], m21 = fbxY[2], m22 = fbxZ[2];
  const det =
    m00 * (m11 * m22 - m12 * m21) -
    m01 * (m10 * m22 - m12 * m20) +
    m02 * (m10 * m21 - m11 * m20);

  const coordBasisMatrix: SourceMotion['coordBasisMatrix'] =
    det > 0
      ? [m00, m01, m02, m10, m11, m12, m20, m21, m22]
      : [1, 0, 0, 0, 1, 0, 0, 0, 1];

  // 2. Objects & Connections
  const objectsNode = nodes.find((n) => n.name === 'Objects');
  const connectionsNode = nodes.find((n) => n.name === 'Connections');
  if (!objectsNode) {
    throw new RetargetPipelineError(
      'INVALID_FBX',
      'FBX file is missing an Objects section.',
    );
  }

  interface RawModel {
    id: string;
    name: string;
    subType: string;
    props: Record<string, FbxPropValue[]>;
    parentId: string | null;
    childrenIds: string[];
    anim: Record<string, RawCurveNode>;
  }

  const models = new Map<string, RawModel>();
  const curveNodes = new Map<string, RawCurveNode>();
  const curves = new Map<string, RawCurve>();

  for (const obj of objectsNode.children) {
    const oid = toIdString(obj.props[0]);
    if (!oid) continue;

    if (obj.name === 'Model') {
      const rawName = typeof obj.props[1] === 'string' ? obj.props[1] : '';
      const cleanName = rawName.split('\x00')[0].trim() || `Model_${oid}`;
      const subType = typeof obj.props[2] === 'string' ? obj.props[2] : '';
      models.set(oid, {
        id: oid,
        name: cleanName,
        subType,
        props: readProperties70(obj),
        parentId: null,
        childrenIds: [],
        anim: {},
      });
    } else if (obj.name === 'AnimationCurveNode') {
      curveNodes.set(oid, {
        id: oid,
        props: readProperties70(obj),
        curves: {},
      });
    } else if (obj.name === 'AnimationCurve') {
      let keyTime: BigInt64Array | null = null;
      let keyValue: Float32Array | null = null;
      for (const ch of obj.children) {
        if (ch.name === 'KeyTime' && ch.props[0] instanceof BigInt64Array) {
          keyTime = ch.props[0];
        } else if (ch.name === 'KeyValueFloat' && ch.props[0] instanceof Float32Array) {
          keyValue = ch.props[0];
        }
      }
      if (keyTime && keyValue && keyTime.length > 0 && keyValue.length > 0) {
        curves.set(oid, { keyTime, keyValue });
      }
    }
  }

  if (connectionsNode) {
    for (const conn of connectionsNode.children) {
      if (conn.name !== 'C' || conn.props.length < 3) continue;
      const ctype = typeof conn.props[0] === 'string' ? conn.props[0] : '';
      const src = toIdString(conn.props[1]);
      const dst = toIdString(conn.props[2]);
      const propName = typeof conn.props[3] === 'string' ? conn.props[3] : '';

      if (ctype === 'OO') {
        const srcModel = models.get(src);
        const dstModel = models.get(dst);
        if (srcModel && dstModel) {
          srcModel.parentId = dst;
          dstModel.childrenIds.push(src);
        }
      } else if (ctype === 'OP') {
        const srcCurveNode = curveNodes.get(src);
        const dstModel = models.get(dst);
        if (srcCurveNode && dstModel && propName) {
          dstModel.anim[propName] = srcCurveNode;
          continue;
        }
        const srcCurve = curves.get(src);
        const dstCurveNode = curveNodes.get(dst);
        if (srcCurve && dstCurveNode && propName) {
          dstCurveNode.curves[propName] = srcCurve;
        }
      }
    }
  }

  // 3. Determine reference time grid from animation curves connected to models
  let refKeyTimes: BigInt64Array | null = null;
  let connectedCurveCount = 0;

  for (const model of models.values()) {
    for (const propKey of ['Lcl Rotation', 'Lcl Translation'] as const) {
      const cn = model.anim[propKey];
      if (!cn) continue;
      for (const axisName of ['d|X', 'd|Y', 'd|Z'] as const) {
        const curve = cn.curves[axisName];
        if (!curve || curve.keyTime.length === 0) continue;
        connectedCurveCount++;
        if (!refKeyTimes || curve.keyTime.length > refKeyTimes.length) {
          refKeyTimes = curve.keyTime;
        }
      }
    }
  }

  if (!refKeyTimes || refKeyTimes.length === 0 || connectedCurveCount === 0) {
    throw new RetargetPipelineError(
      'NO_ANIMATION_CURVES',
      'This FBX file contains no skeletal animation curves (it may be a static mesh or pose).',
      { modelCount: models.size, curveCount: curves.size },
      'Export an FBX with animation keyframes (for example, a Mixamo animation clip).',
    );
  }

  const startTick = refKeyTimes[0];
  const times = new Float64Array(refKeyTimes.length);
  for (let i = 0; i < refKeyTimes.length; i++) {
    times[i] = Number(refKeyTimes[i] - startTick) / FBX_TIME_SECOND;
  }
  const duration = times.length > 0 ? Math.max(0, times[times.length - 1]) : 0;
  let fpsEstimate = 30;
  if (times.length >= 2 && duration > 1e-4) {
    fpsEstimate = Math.round(((times.length - 1) / duration) * 100) / 100;
  }

  const convertCurve = (curve: RawCurve): SourceScalarCurve => {
    const len = Math.min(curve.keyTime.length, curve.keyValue.length);
    const tOut = new Float64Array(len);
    const vOut = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      tOut[i] = Number(curve.keyTime[i] - startTick) / FBX_TIME_SECOND;
      vOut[i] = curve.keyValue[i];
    }
    return { times: tOut, values: vOut };
  };

  const convertCurveNode = (
    cn: RawCurveNode | undefined,
    fallbackDefault: [number, number, number],
  ): SourceVec3Track | undefined => {
    if (!cn) return undefined;
    const defaultValues: [number, number, number] = [
      cn.props['d|X']?.length ? toNumber(cn.props['d|X'][0], fallbackDefault[0]) : fallbackDefault[0],
      cn.props['d|Y']?.length ? toNumber(cn.props['d|Y'][0], fallbackDefault[1]) : fallbackDefault[1],
      cn.props['d|Z']?.length ? toNumber(cn.props['d|Z'][0], fallbackDefault[2]) : fallbackDefault[2],
    ];
    const x = cn.curves['d|X'] ? convertCurve(cn.curves['d|X']) : undefined;
    const y = cn.curves['d|Y'] ? convertCurve(cn.curves['d|Y']) : undefined;
    const z = cn.curves['d|Z'] ? convertCurve(cn.curves['d|Z']) : undefined;
    if (!x && !y && !z) return undefined;
    return { x, y, z, defaultValues };
  };

  // 4. Build normalized SourceBoneNode hierarchy
  const rootNodeIds: string[] = [];
  const sourceNodes: Record<string, SourceBoneNode> = {};

  for (const model of models.values()) {
    if (!model.parentId || !models.has(model.parentId)) {
      rootNodeIds.push(model.id);
    }

    const restLocalTranslation = readVec3Prop(model.props, 'Lcl Translation', [0, 0, 0]);
    const restLocalRotationDeg = readVec3Prop(model.props, 'Lcl Rotation', [0, 0, 0]);
    const preRotationDeg = readVec3Prop(model.props, 'PreRotation', [0, 0, 0]);
    const postRotationDeg = readVec3Prop(model.props, 'PostRotation', [0, 0, 0]);
    const rotOrderNum = model.props['RotationOrder']?.length
      ? Math.trunc(toNumber(model.props['RotationOrder'][0], 0))
      : 0;
    const rotationOrder: RotationOrderCode = ROT_ORDER_MAP[rotOrderNum] ?? 'XYZ';

    sourceNodes[model.id] = {
      id: model.id,
      name: model.name,
      parentId: model.parentId && models.has(model.parentId) ? model.parentId : null,
      childrenIds: [...model.childrenIds],
      restLocalTranslation,
      restLocalRotationDeg,
      preRotationDeg,
      postRotationDeg,
      rotationOrder,
      translationTrack: convertCurveNode(model.anim['Lcl Translation'], restLocalTranslation),
      rotationTrack: convertCurveNode(model.anim['Lcl Rotation'], restLocalRotationDeg),
    };
  }

  // Deterministic depth-first node ordering
  const orderedNodeIds: string[] = [];
  const visited = new Set<string>();
  const walk = (id: string) => {
    if (visited.has(id)) return;
    const node = sourceNodes[id];
    if (!node) return;
    visited.add(id);
    orderedNodeIds.push(id);
    for (const cid of node.childrenIds) {
      walk(cid);
    }
  };
  for (const rid of rootNodeIds) walk(rid);
  for (const id of Object.keys(sourceNodes)) walk(id);

  return {
    format: 'fbx',
    name: stripExtension(fileName),
    fileName,
    unitScale,
    coordBasisMatrix,
    times,
    duration,
    fpsEstimate,
    rootNodeIds,
    nodes: sourceNodes,
    orderedNodeIds,
    hasAnimationCurves: true,
    curveCount: connectedCurveCount,
    metadata: {
      fbxVersion: version,
      unitScaleFactor: gs.UnitScaleFactor,
    },
  };
}
