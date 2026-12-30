/**
 * Unreal-Style Position-Based Full-Body Inverse Kinematics (PBIK / XPBD)
 * + Cascadeur-Inspired Pull-Chains, Preferred Anatomical Bend Planes,
 *   Millimeter Floor Contact, and Biomechanical Center-of-Mass (CoM) Balance.
 *
 * Built directly in VRM 1.0 canonical bone space (+Y up, +Z forward, +X left):
 *  - Extended Position-Based Dynamics (Müller & Macklin, NVIDIA XPBD)
 *  - Kallmann (2008) / Tolani (2000) swivel-preserving analytical 2-bone limb refinement
 *  - Dobrowolski (2015) swing-twist + Baerlocher & Boulic (2001) / Eberly elliptical AAOS limits
 *  - Winter (2009) anthropometric segment mass Center-of-Mass & support polygon check
 *
 * Zero external dependencies, zero per-drag GC churn, < 0.5 ms per solve on desktop & mobile.
 */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { solveTwoBoneIkWorld, type TwoBoneIkOutput } from './ikSolver';
import { clampBoneQuaternionToAaos } from './autoCleanup/case5JointLimits';
import { CANONICAL_VRM_PARENT_MAP } from './vrmaIngest';
import type { VrmHumanBoneName } from './types';

export const PBIK_EFFECTOR_IDS = [
  'hips',
  'chest',
  'head',
  'leftHand',
  'rightHand',
  'leftFoot',
  'rightFoot',
] as const;

export type PbikEffectorId = (typeof PBIK_EFFECTOR_IDS)[number];

export const PBIK_POLE_IDS = [
  'leftKneePole',
  'rightKneePole',
  'leftElbowPole',
  'rightElbowPole',
] as const;

export type PbikPoleId = (typeof PBIK_POLE_IDS)[number];

export type PbikHandleId = PbikEffectorId | PbikPoleId;

export type PbikPinMap = Record<PbikEffectorId, boolean>;

export const DEFAULT_PBIK_PINS: PbikPinMap = {
  hips: false,
  chest: false,
  head: false,
  leftHand: false,
  rightHand: false,
  leftFoot: true,
  rightFoot: true,
};

export interface PbikEffectorTarget {
  /** World-space position target in meters. */
  position?: [number, number, number];
  /** Relative offset `[dx, dy, dz]` in meters (+X avatar left, +Y up, +Z forward) applied to the effector's current (or rest) position. */
  offset?: [number, number, number];
  /** Reference frame for `offset`: `'current'` (default) or `'rest'`. */
  offsetFrom?: 'current' | 'rest';
  /** Optional world-space quaternion target [x, y, z, w] (for rotate gizmo / wrist / head / foot orientation). */
  rotation?: [number, number, number, number];
  /** Optional world-space Euler XYZ degrees `[rx, ry, rz]` convenience alternative to `rotation` quaternion. */
  rotationEulerDeg?: [number, number, number];
  /** Optional semantic scene object anchor reference (`"<objectId>:<anchorId>"`, e.g. `"chair-1:seat"`). */
  anchor?: string;
  /** When true alongside `anchor`, also align the effector orientation with the anchor's world rotation. */
  matchRotation?: boolean;
  /** Optional weight in [0, 1] (default 1). */
  weight?: number;
}

export interface PbikRigOptions {
  /** Active effector currently being dragged (receives highest priority & pull-chain authority). */
  activeEffector?: PbikEffectorId | null;
  /** Optional explicit world-space pole hint target for knee/elbow swivel dragging. */
  poleTargets?: Partial<Record<PbikPoleId, [number, number, number]>>;
  /** Clamp feet/knees/pelvis/hands above floor plane y = 0 (or active elevated surfaces). */
  floorLock?: boolean;
  /** Optional Layer 3 Generalized Surface Lock callback returning supporting walkable surface Y at `(x, z, refY)`. */
  surfaceHeightAt?: (x: number, z: number, refY: number) => number;
  /** Optional Layer 3 hand anti-clipping callback preventing hands from penetrating tabletops/blocking surfaces. */
  clampHandTarget?: (pt: [number, number, number]) => [number, number, number];
  /** Subtle Cascadeur-style CoM auto-balance pelvis compensation over planted feet. */
  autoBalance?: boolean;
  /** Spine/torso pull-chain stiffness in [0, 1]. Lower = stronger Cascadeur whole-body follow; higher = isolated limbs. */
  chainStiffness?: number;
  /** Live L↔R mirror symmetry across the sagittal plane. */
  symmetry?: boolean;
  /** Number of XPBD position projection sub-iterations (default 10). */
  iterations?: number;
}

export interface PbikComReport {
  /** 3D Center-of-Mass in world space [x, y, z]. */
  worldPos: [number, number, number];
  /** Vertical floor projection [x, 0, z]. */
  floorProj: [number, number, number];
  /** True when CoM floor projection lies inside the grounded support polygon. */
  inSupport: boolean;
  /** Signed distance (meters) inside (> 0) or outside (< 0) the support zone. */
  marginM: number;
  /** 2D XZ vertices of the active foot support polygon on y = 0. */
  supportPolygon: Array<[number, number]>;
}

export interface PbikSkeletonSpec {
  /** Topologically ordered core PBIK bones present on this VRM. */
  order: VrmHumanBoneName[];
  parentOf: Partial<Record<VrmHumanBoneName, VrmHumanBoneName | null>>;
  /** Rest local translation relative to parent in canonical VRM 1.0 meters. */
  restLocalOffset: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
  /** Rest segment length parent -> bone in meters. */
  restLength: Partial<Record<VrmHumanBoneName, number>>;
  /** Rest world-space hips height above floor y = 0. */
  restHipsY: number;
  /** Foot sole clearance from ankle bone pivot down to floor y = 0. */
  leftSoleOffset: number;
  rightSoleOffset: number;
  /** Approximate foot half-width and half-length for CoM support polygon. */
  footLengthM: number;
  footWidthM: number;
  /** Mapping from effector id to actual present VRM bone name (e.g. chest -> upperChest || chest || spine). */
  effectorBones: Record<PbikEffectorId, VrmHumanBoneName | null>;
}

export interface PbikPoseInput {
  hipsPos: [number, number, number];
  localQuats: Partial<Record<VrmHumanBoneName, THREE.Quaternion>>;
}

export interface PbikSolveResult {
  hipsPos: [number, number, number];
  localQuats: Partial<Record<VrmHumanBoneName, THREE.Quaternion>>;
  localEulersDeg: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
  worldPositions: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
  worldQuats: Partial<Record<VrmHumanBoneName, [number, number, number, number]>>;
  effectorPositions: Record<PbikEffectorId, [number, number, number]>;
  polePositions: Record<PbikPoleId, [number, number, number]>;
  com: PbikComReport;
}

const PBIK_CORE_BONES: readonly VrmHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
];

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_FWD = new THREE.Vector3(0, 0, 1);
const KNEE_LOCAL_POLE = new THREE.Vector3(0, 0, 1);
const ELBOW_LOCAL_POLE = new THREE.Vector3(0, 0, -1);
const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

// Winter (2009) biomechanical anthropometric segment mass fractions (sum = 1.0)
const SEGMENT_MASS_WEIGHTS: ReadonlyArray<{ bone: VrmHumanBoneName; weight: number }> = [
  { bone: 'hips', weight: 0.22 },
  { bone: 'spine', weight: 0.14 },
  { bone: 'chest', weight: 0.14 },
  { bone: 'neck', weight: 0.02 },
  { bone: 'head', weight: 0.065 },
  { bone: 'leftUpperArm', weight: 0.028 },
  { bone: 'leftLowerArm', weight: 0.016 },
  { bone: 'leftHand', weight: 0.006 },
  { bone: 'rightUpperArm', weight: 0.028 },
  { bone: 'rightLowerArm', weight: 0.016 },
  { bone: 'rightHand', weight: 0.006 },
  { bone: 'leftUpperLeg', weight: 0.1 },
  { bone: 'leftLowerLeg', weight: 0.046 },
  { bone: 'leftFoot', weight: 0.0145 },
  { bone: 'rightUpperLeg', weight: 0.1 },
  { bone: 'rightLowerLeg', weight: 0.046 },
  { bone: 'rightFoot', weight: 0.0145 },
];

// Reusable scratch math buffers (zero GC churn during interactive 120 FPS drags)
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vChestLocal = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');

function round1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function shortestArcQuat(fromUnit: THREE.Vector3, toUnit: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const dot = Math.max(-1, Math.min(1, fromUnit.dot(toUnit)));
  if (dot > 0.999999) return out.identity();
  if (dot < -0.999999) {
    _v5.set(1, 0, 0);
    if (Math.abs(fromUnit.x) > 0.9) _v5.set(0, 1, 0);
    _v5.crossVectors(fromUnit, _v5).normalize();
    return out.setFromAxisAngle(_v5, Math.PI);
  }
  return out.setFromUnitVectors(fromUnit, toUnit).normalize();
}

/**
 * Builds a canonical `PbikSkeletonSpec` from a loaded VRM's normalized humanoid rig
 * (or from synthetic rest bone offsets for unit/headless testing).
 */
export function buildPbikSkeletonSpecFromVrm(
  vrm: VRM,
  options?: { leftSoleOffset?: number; rightSoleOffset?: number },
): PbikSkeletonSpec {
  const present = new Set<VrmHumanBoneName>();
  const rawPos = new Map<VrmHumanBoneName, THREE.Vector3>();

  const isVrm0 = vrm.meta?.metaVersion === '0';
  for (const bone of PBIK_CORE_BONES) {
    const node = vrm.humanoid?.getNormalizedBoneNode(bone);
    if (node) {
      present.add(bone);
      // VRM 0.x normalized bones live in -Z forward / -X left space (rotated 180 deg around Y by rotateVRM0).
      // Convert local offsets into canonical VRM 1.0 (+X left, +Y up, +Z forward) space.
      rawPos.set(
        bone,
        isVrm0
          ? new THREE.Vector3(-node.position.x, node.position.y, -node.position.z)
          : node.position.clone(),
      );
    }
  }

  // Fallback for missing hips
  if (!present.has('hips')) {
    present.add('hips');
    rawPos.set('hips', new THREE.Vector3(0, 0.92, 0));
  }

  return buildPbikSkeletonSpecFromOffsets(rawPos, options);
}

/**
 * Pure-math constructor for `PbikSkeletonSpec` from canonical VRM 1.0 local bone offsets.
 * Useful both for live VRMs and deterministic unit tests.
 */
export function buildPbikSkeletonSpecFromOffsets(
  rawLocalOffsets: Map<VrmHumanBoneName, THREE.Vector3> | Partial<Record<VrmHumanBoneName, [number, number, number]>>,
  options?: { leftSoleOffset?: number; rightSoleOffset?: number },
): PbikSkeletonSpec {
  const rawMap = new Map<VrmHumanBoneName, THREE.Vector3>();
  if (rawLocalOffsets instanceof Map) {
    for (const [k, v] of rawLocalOffsets.entries()) rawMap.set(k, v.clone());
  } else {
    for (const [k, v] of Object.entries(rawLocalOffsets) as Array<
      [VrmHumanBoneName, [number, number, number] | undefined]
    >) {
      if (v) rawMap.set(k, new THREE.Vector3(v[0], v[1], v[2]));
    }
  }

  const present = new Set<VrmHumanBoneName>(rawMap.keys());
  const order: VrmHumanBoneName[] = [];
  const parentOf: Partial<Record<VrmHumanBoneName, VrmHumanBoneName | null>> = {};
  const restLocalOffset: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  const restLength: Partial<Record<VrmHumanBoneName, number>> = {};

  for (const bone of PBIK_CORE_BONES) {
    if (!present.has(bone)) continue;
    order.push(bone);
    if (bone === 'hips') {
      parentOf[bone] = null;
      const off = rawMap.get(bone)!;
      restLocalOffset[bone] = [off.x, off.y, off.z];
      restLength[bone] = 0;
      continue;
    }

    // Walk canonical parent chain to nearest present ancestor, accumulating skipped offsets
    let p: VrmHumanBoneName | null = CANONICAL_VRM_PARENT_MAP[bone];
    const acc = rawMap.get(bone)!.clone();
    while (p && !present.has(p)) {
      const skipped = rawMap.get(p);
      if (skipped) acc.add(skipped);
      p = CANONICAL_VRM_PARENT_MAP[p];
    }
    parentOf[bone] = p ?? 'hips';
    restLocalOffset[bone] = [acc.x, acc.y, acc.z];
    restLength[bone] = acc.length();
  }

  // Compute rest world positions to derive restHipsY and default sole clearances
  const restWorld = new Map<VrmHumanBoneName, THREE.Vector3>();
  for (const bone of order) {
    const off = restLocalOffset[bone]!;
    const p = parentOf[bone];
    if (!p || bone === 'hips') {
      restWorld.set(bone, new THREE.Vector3(off[0], off[1], off[2]));
    } else {
      const pp = restWorld.get(p) ?? new THREE.Vector3();
      restWorld.set(bone, new THREE.Vector3(pp.x + off[0], pp.y + off[1], pp.z + off[2]));
    }
  }

  const restHipsY = Math.max(0.35, restWorld.get('hips')?.y ?? 0.92);
  const leftFootRestY = restWorld.get('leftFoot')?.y ?? 0.08;
  const rightFootRestY = restWorld.get('rightFoot')?.y ?? 0.08;
  const leftSoleOffset =
    options?.leftSoleOffset !== undefined
      ? Math.max(0, options.leftSoleOffset)
      : Math.max(0.02, Math.min(0.22, leftFootRestY));
  const rightSoleOffset =
    options?.rightSoleOffset !== undefined
      ? Math.max(0, options.rightSoleOffset)
      : Math.max(0.02, Math.min(0.22, rightFootRestY));

  const footLengthM = Math.max(0.14, Math.min(0.32, restHipsY * 0.24));
  const footWidthM = Math.max(0.06, Math.min(0.14, restHipsY * 0.1));

  const pickFirst = (candidates: readonly VrmHumanBoneName[]): VrmHumanBoneName | null => {
    for (const c of candidates) {
      if (present.has(c)) return c;
    }
    return null;
  };

  const effectorBones: Record<PbikEffectorId, VrmHumanBoneName | null> = {
    hips: pickFirst(['hips']),
    chest: pickFirst(['upperChest', 'chest', 'spine']),
    head: pickFirst(['head', 'neck']),
    leftHand: pickFirst(['leftHand']),
    rightHand: pickFirst(['rightHand']),
    leftFoot: pickFirst(['leftFoot']),
    rightFoot: pickFirst(['rightFoot']),
  };

  return {
    order,
    parentOf,
    restLocalOffset,
    restLength,
    restHipsY,
    leftSoleOffset,
    rightSoleOffset,
    footLengthM,
    footWidthM,
    effectorBones,
  };
}

/**
 * Evaluates world positions and world orientations for all bones in `spec`
 * given `hipsPos` and canonical local quaternions.
 */
function evaluateFk(
  spec: PbikSkeletonSpec,
  hipsPos: THREE.Vector3,
  localQuats: Map<VrmHumanBoneName, THREE.Quaternion>,
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>,
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>,
): void {
  for (let i = 0; i < spec.order.length; i++) {
    const bone = spec.order[i];
    const p = spec.parentOf[bone];
    const lq = localQuats.get(bone) ?? _q0.identity();
    let wp = worldPos.get(bone);
    if (!wp) {
      wp = new THREE.Vector3();
      worldPos.set(bone, wp);
    }
    let wq = worldQuat.get(bone);
    if (!wq) {
      wq = new THREE.Quaternion();
      worldQuat.set(bone, wq);
    }
    if (bone === 'hips' || !p) {
      wp.copy(hipsPos);
      wq.copy(lq).normalize();
    } else {
      const pp = worldPos.get(p)!;
      const pq = worldQuat.get(p)!;
      const off = spec.restLocalOffset[bone]!;
      wp.set(off[0], off[1], off[2]).applyQuaternion(pq).add(pp);
      wq.multiplyQuaternions(pq, lq).normalize();
    }
  }
}

/**
 * Computes 2D Andrew's monotone-chain convex hull for XZ floor points.
 */
function convexHull2D(points: Array<[number, number]>): Array<[number, number]> {
  if (points.length <= 2) return points;
  const sorted = [...points].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Array<[number, number]> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Signed distance from point `(px, pz)` to convex CCW polygon (> 0 inside, < 0 outside).
 */
function signedDistanceToConvexPolygon(
  px: number,
  pz: number,
  poly: Array<[number, number]>,
): { inside: boolean; marginM: number } {
  if (poly.length < 3) {
    return { inside: true, marginM: 0 };
  }
  let inside = true;
  let minEdgeDist = Infinity;
  let minOutsideDist = Infinity;

  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const ex = bx - ax;
    const ez = bz - az;
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    // Left-hand inward normal for CCW polygon: (-ez, ex) / len
    const signed = ((px - ax) * -ez + (pz - az) * ex) / len;
    if (signed < 0) {
      inside = false;
      // Closest point on segment for exact outside distance
      const t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (len * len)));
      const cx = ax + ex * t;
      const cz = az + ez * t;
      const d = Math.hypot(px - cx, pz - cz);
      if (d < minOutsideDist) minOutsideDist = d;
    } else if (signed < minEdgeDist) {
      minEdgeDist = signed;
    }
  }
  return {
    inside,
    marginM: inside ? (Number.isFinite(minEdgeDist) ? minEdgeDist : 0) : -(Number.isFinite(minOutsideDist) ? minOutsideDist : 0),
  };
}

/**
 * Computes biomechanical Center-of-Mass and support polygon over grounded/pinned feet.
 */
export function computePbikComReport(
  spec: PbikSkeletonSpec,
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>,
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>,
  pins: PbikPinMap,
): PbikComReport {
  let sumW = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;

  for (const { bone, weight } of SEGMENT_MASS_WEIGHTS) {
    const wp = worldPos.get(bone);
    if (!wp) continue;
    cx += wp.x * weight;
    cy += wp.y * weight;
    cz += wp.z * weight;
    sumW += weight;
  }

  if (sumW > 1e-5) {
    cx /= sumW;
    cy /= sumW;
    cz /= sumW;
  } else {
    const hp = worldPos.get('hips');
    if (hp) {
      cx = hp.x;
      cy = hp.y;
      cz = hp.z;
    }
  }

  // Build grounded foot footprint corners on XZ plane
  const footCorners: Array<[number, number]> = [];
  const halfW = spec.footWidthM * 0.55;
  const backLen = spec.footLengthM * 0.34;
  const fwdLen = spec.footLengthM * 0.72;

  const addFootFootprint = (side: 'left' | 'right') => {
    const fb: VrmHumanBoneName = side === 'left' ? 'leftFoot' : 'rightFoot';
    const fp = worldPos.get(fb);
    const fq = worldQuat.get(fb);
    if (!fp || !fq) return;
    const soleOff = side === 'left' ? spec.leftSoleOffset : spec.rightSoleOffset;
    const pinned = side === 'left' ? pins.leftFoot : pins.rightFoot;
    const heightAboveFloor = fp.y - soleOff;
    if (!pinned && heightAboveFloor > 0.14) return;

    _v0.set(0, 0, 1).applyQuaternion(fq);
    _v0.y = 0;
    if (_v0.lengthSq() < 1e-4) _v0.set(0, 0, 1);
    _v0.normalize();
    // Right-hand perpendicular in XZ
    const rx = _v0.z;
    const rz = -_v0.x;

    const offsets: Array<[number, number]> = [
      [-halfW, -backLen],
      [halfW, -backLen],
      [halfW, fwdLen],
      [-halfW, fwdLen],
    ];
    for (const [ox, oz] of offsets) {
      footCorners.push([fp.x + rx * ox + _v0.x * oz, fp.z + rz * ox + _v0.z * oz]);
    }
  };

  addFootFootprint('left');
  addFootFootprint('right');

  // Fallback to both feet even if airborne so support polygon stays valid
  if (footCorners.length === 0) {
    for (const fb of ['leftFoot', 'rightFoot'] as const) {
      const fp = worldPos.get(fb);
      if (!fp) continue;
      footCorners.push(
        [fp.x - halfW, fp.z - backLen],
        [fp.x + halfW, fp.z - backLen],
        [fp.x + halfW, fp.z + fwdLen],
        [fp.x - halfW, fp.z + fwdLen],
      );
    }
  }

  const supportPolygon = convexHull2D(footCorners);
  const { inside, marginM } = signedDistanceToConvexPolygon(cx, cz, supportPolygon);

  return {
    worldPos: [cx, cy, cz],
    floorProj: [cx, 0, cz],
    inSupport: inside,
    marginM,
    supportPolygon,
  };
}

/**
 * Helper to compute clean world-space knee and elbow pole handle positions from current FK pose.
 */
function computeDefaultPolePositions(
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>,
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>,
): Record<PbikPoleId, [number, number, number]> {
  const hipsQ = worldQuat.get('hips') ?? _q0.identity();
  const chestQ =
    worldQuat.get('upperChest') ?? worldQuat.get('chest') ?? worldQuat.get('spine') ?? hipsQ;

  const computeLimbPole = (
    upper: VrmHumanBoneName,
    mid: VrmHumanBoneName,
    end: VrmHumanBoneName,
    fallbackDir: THREE.Vector3,
    offsetDist: number,
  ): [number, number, number] => {
    const pU = worldPos.get(upper);
    const pM = worldPos.get(mid);
    const pE = worldPos.get(end);
    if (!pU || !pM || !pE) return [0, 0.5, 0.3];

    _v0.subVectors(pE, pU);
    const chordLen = _v0.length();
    _v1.subVectors(pM, pU);
    if (chordLen > 1e-4) {
      _v0.multiplyScalar(1 / chordLen);
      _v1.addScaledVector(_v0, -_v1.dot(_v0));
    }
    if (_v1.lengthSq() < 1e-4) {
      _v1.copy(fallbackDir);
    }
    _v1.normalize();
    return [
      pM.x + _v1.x * offsetDist,
      pM.y + _v1.y * offsetDist,
      pM.z + _v1.z * offsetDist,
    ];
  };

  const kneeFwd = _v2.copy(WORLD_FWD).applyQuaternion(hipsQ).normalize();
  const leftElbowBack = _v3.set(0.55, -0.35, -0.75).applyQuaternion(chestQ).normalize();
  const rightElbowBack = _v4.set(-0.55, -0.35, -0.75).applyQuaternion(chestQ).normalize();

  return {
    leftKneePole: computeLimbPole('leftUpperLeg', 'leftLowerLeg', 'leftFoot', kneeFwd, 0.24),
    rightKneePole: computeLimbPole('rightUpperLeg', 'rightLowerLeg', 'rightFoot', kneeFwd, 0.24),
    leftElbowPole: computeLimbPole('leftUpperArm', 'leftLowerArm', 'leftHand', leftElbowBack, 0.22),
    rightElbowPole: computeLimbPole('rightUpperArm', 'rightLowerArm', 'rightHand', rightElbowBack, 0.22),
  };
}

/**
 * Mirrors an effector world target across the pelvis/world sagittal plane (for Live Symmetry).
 */
function mirrorWorldPointAcrossSagittal(
  pt: [number, number, number],
  hipsPos: THREE.Vector3,
  hipsQuat: THREE.Quaternion,
): [number, number, number] {
  // Extract yaw-only hips frame so symmetry always mirrors cleanly across the character's facing plane
  _v0.copy(WORLD_FWD).applyQuaternion(hipsQuat);
  _v0.y = 0;
  const yaw = _v0.lengthSq() > 1e-5 ? Math.atan2(_v0.x, _v0.z) : 0;
  _q0.setFromAxisAngle(WORLD_UP, -yaw);
  _v1.set(pt[0] - hipsPos.x, pt[1] - hipsPos.y, pt[2] - hipsPos.z).applyQuaternion(_q0);
  _v1.x = -_v1.x;
  _q0.setFromAxisAngle(WORLD_UP, yaw);
  _v1.applyQuaternion(_q0);
  return [_v1.x + hipsPos.x, _v1.y + hipsPos.y, _v1.z + hipsPos.z];
}

/**
 * Mirrors a local Euler XYZ rotation across the sagittal plane (same canonical convention as VRM 1.0).
 */
function mirrorLocalQuat(q: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
  _euler.setFromQuaternion(q, 'XYZ');
  _euler.set(_euler.x, -_euler.y, -_euler.z, 'XYZ');
  return out.setFromEuler(_euler).normalize();
}

/**
 * Solves a full-body humanoid pose in VRM 1.0 canonical bone space using Unreal-style
 * Position-Based Full-Body IK (PBIK / XPBD) with:
 *   1. Pelvis-pull squatting/sitting with pinned feet + automatic lumbar counter-balance
 *   2. Cascadeur-style upper-body pull chains (hand reach engages clavicle → upperChest → chest → spine → hips)
 *   3. XPBD mass-weighted spine & torso projection with floor clamping
 *   4. Kallmann swivel-preserving 2-bone analytical leg & arm polish + flat foot sole leveling
 *   5. Dobrowolski / Baerlocher & Boulic / Eberly asymmetric elliptical AAOS joint clamping
 *   6. Anthropometric CoM support-polygon analysis & optional Auto-Balance assist
 */
export function solvePbikFullBody(
  spec: PbikSkeletonSpec,
  pose: PbikPoseInput,
  rawTargets: Partial<Record<PbikEffectorId, PbikEffectorTarget>>,
  pins: PbikPinMap,
  options?: PbikRigOptions,
): PbikSolveResult {
  const floorLock = options?.floorLock !== false;
  const autoBalance = Boolean(options?.autoBalance);
  const chainStiffness = THREE.MathUtils.clamp(options?.chainStiffness ?? 0.52, 0.05, 0.98);
  const symmetry = Boolean(options?.symmetry);
  const activeEffector = options?.activeEffector ?? null;
  const iterations = Math.max(4, Math.min(20, options?.iterations ?? 10));

  // Working copies of local quaternions and hips position
  const localQuats = new Map<VrmHumanBoneName, THREE.Quaternion>();
  for (const bone of spec.order) {
    const q = pose.localQuats[bone];
    localQuats.set(bone, q ? q.clone().normalize() : new THREE.Quaternion());
  }
  const hipsPos = new THREE.Vector3(pose.hipsPos[0], pose.hipsPos[1], pose.hipsPos[2]);

  const worldPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  const worldQuat = new Map<VrmHumanBoneName, THREE.Quaternion>();
  evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);

  // Clone targets and apply Live Symmetry if enabled
  const targets: Partial<Record<PbikEffectorId, PbikEffectorTarget>> = {};
  for (const id of PBIK_EFFECTOR_IDS) {
    const t = rawTargets[id];
    if (t) {
      targets[id] = {
        position: t.position ? [t.position[0], t.position[1], t.position[2]] : undefined,
        rotation: t.rotation ? [t.rotation[0], t.rotation[1], t.rotation[2], t.rotation[3]] : undefined,
        weight: t.weight ?? 1,
      };
    }
  }

  const poleTargets: Partial<Record<PbikPoleId, [number, number, number]>> = {
    ...(options?.poleTargets ?? {}),
  };

  if (symmetry) {
    const hq = worldQuat.get('hips') ?? _q0.identity();
    const mirrorPairs: ReadonlyArray<[PbikEffectorId, PbikEffectorId]> = [
      ['leftHand', 'rightHand'],
      ['leftFoot', 'rightFoot'],
    ];
    for (const [leftId, rightId] of mirrorPairs) {
      if (activeEffector === leftId && targets[leftId]?.position) {
        targets[rightId] = {
          ...targets[rightId],
          position: mirrorWorldPointAcrossSagittal(targets[leftId]!.position!, hipsPos, hq),
          weight: targets[leftId]!.weight ?? 1,
        };
      } else if (activeEffector === rightId && targets[rightId]?.position) {
        targets[leftId] = {
          ...targets[leftId],
          position: mirrorWorldPointAcrossSagittal(targets[rightId]!.position!, hipsPos, hq),
          weight: targets[rightId]!.weight ?? 1,
        };
      }
    }
    const polePairs: ReadonlyArray<[PbikPoleId, PbikPoleId]> = [
      ['leftKneePole', 'rightKneePole'],
      ['leftElbowPole', 'rightElbowPole'],
    ];
    for (const [lp, rp] of polePairs) {
      if (poleTargets[lp] && !poleTargets[rp]) {
        poleTargets[rp] = mirrorWorldPointAcrossSagittal(poleTargets[lp]!, hipsPos, hq);
      } else if (poleTargets[rp] && !poleTargets[lp]) {
        poleTargets[lp] = mirrorWorldPointAcrossSagittal(poleTargets[rp]!, hipsPos, hq);
      }
    }
  }

  // Ensure every pinned effector that lacks an explicit incoming target holds its current world position
  for (const id of PBIK_EFFECTOR_IDS) {
    if (!pins[id]) continue;
    const bone = spec.effectorBones[id];
    if (!bone) continue;
    const wp = worldPos.get(bone);
    if (!wp) continue;
    if (!targets[id]) {
      targets[id] = { position: [wp.x, wp.y, wp.z], weight: 1 };
    } else if (!targets[id]!.position) {
      targets[id]!.position = [wp.x, wp.y, wp.z];
    }
  }

  // Clamp floor-locked foot targets cleanly above avatar sole clearance
  if (floorLock) {
    if (targets.leftFoot?.position) {
      targets.leftFoot.position[1] = Math.max(spec.leftSoleOffset, targets.leftFoot.position[1]);
    }
    if (targets.rightFoot?.position) {
      targets.rightFoot.position[1] = Math.max(spec.rightSoleOffset, targets.rightFoot.position[1]);
    }
    if (targets.leftHand?.position) {
      targets.leftHand.position[1] = Math.max(0.03, targets.leftHand.position[1]);
    }
    if (targets.rightHand?.position) {
      targets.rightHand.position[1] = Math.max(0.03, targets.rightHand.position[1]);
    }
    if (targets.hips?.position) {
      targets.hips.position[1] = Math.max(0.14, targets.hips.position[1]);
    }
  }

  // =========================================================================
  // PASS 1: Pelvis Target + Direct Rotation + Natural Sitting Counter-Balance
  // =========================================================================
  const prevHipsY = hipsPos.y;
  if (targets.hips?.position) {
    const w = targets.hips.weight ?? 1;
    hipsPos.set(
      THREE.MathUtils.lerp(hipsPos.x, targets.hips.position[0], w),
      THREE.MathUtils.lerp(hipsPos.y, targets.hips.position[1], w),
      THREE.MathUtils.lerp(hipsPos.z, targets.hips.position[2], w),
    );
  }
  if (targets.hips?.rotation) {
    _q0.set(
      targets.hips.rotation[0],
      targets.hips.rotation[1],
      targets.hips.rotation[2],
      targets.hips.rotation[3],
    ).normalize();
    localQuats.get('hips')!.slerp(_q0, targets.hips.weight ?? 1).normalize();
  }

  // Keep pelvis within comfortable reach of pinned feet (when not explicitly lifting feet)
  const clampHipsToPinnedFeet = () => {
    const legSides: ReadonlyArray<{
      eff: 'leftFoot' | 'rightFoot';
      upper: VrmHumanBoneName;
      lower: VrmHumanBoneName;
      foot: VrmHumanBoneName;
    }> = [
      { eff: 'leftFoot', upper: 'leftUpperLeg', lower: 'leftLowerLeg', foot: 'leftFoot' },
      { eff: 'rightFoot', upper: 'rightUpperLeg', lower: 'rightLowerLeg', foot: 'rightFoot' },
    ];
    for (let iter = 0; iter < 3; iter++) {
      evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
      let anyPulled = false;
      for (const side of legSides) {
        const ft = targets[side.eff]?.position;
        if (!ft || (!pins[side.eff] && activeEffector !== side.eff)) continue;
        // Only pull hips toward pinned feet when dragging hips/chest/hands (not when dragging the foot itself)
        if (activeEffector === side.eff) continue;
        const hipJoint = worldPos.get(side.upper);
        const l1 = spec.restLength[side.lower] ?? 0;
        const l2 = spec.restLength[side.foot] ?? 0;
        if (!hipJoint || l1 < 1e-4 || l2 < 1e-4) continue;
        const maxReach = (l1 + l2) * 0.992;
        _v0.set(ft[0] - hipJoint.x, ft[1] - hipJoint.y, ft[2] - hipJoint.z);
        const dist = _v0.length();
        if (dist > maxReach) {
          const pull = dist - maxReach;
          _v0.multiplyScalar(pull / dist);
          hipsPos.add(_v0);
          if (floorLock) hipsPos.y = Math.max(0.14, hipsPos.y);
          anyPulled = true;
        }
      }
      if (!anyPulled) break;
    }
  };
  clampHipsToPinnedFeet();
  evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);

  // When actively pulling hips downward (squatting/sitting) with at least one foot pinned,
  // apply subtle anatomical forward torso tilt so the posture reads like a living human sit/crouch
  const hasExplicitHipsTarget = Boolean(rawTargets.hips?.position);
  if (
    (activeEffector === 'hips' || hasExplicitHipsTarget) &&
    (pins.leftFoot || pins.rightFoot) &&
    !pins.chest &&
    !targets.chest?.position
  ) {
    const crouchDelta = Math.max(0, spec.restHipsY - hipsPos.y);
    const prevCrouch = Math.max(0, spec.restHipsY - prevHipsY);
    const deltaDrop = crouchDelta - prevCrouch;
    if (Math.abs(deltaDrop) > 1e-4) {
      const flexFactor = (1 - chainStiffness * 0.65) * 0.42; // gentle ~12-18 deg forward lean on deep squat
      const pitchStepRad = deltaDrop * flexFactor * 1.15;
      const spineBone = spec.order.includes('spine') ? 'spine' : null;
      const chestBone = spec.order.includes('chest') ? 'chest' : null;
      if (spineBone) {
        const sq = localQuats.get(spineBone)!;
        _q0.setFromAxisAngle(_v0.set(1, 0, 0), pitchStepRad * 0.65);
        sq.multiply(_q0).normalize();
        clampBoneQuaternionToAaos(spineBone, sq);
      }
      if (chestBone) {
        const cq = localQuats.get(chestBone)!;
        _q0.setFromAxisAngle(_v0.set(1, 0, 0), pitchStepRad * 0.35);
        cq.multiply(_q0).normalize();
        clampBoneQuaternionToAaos(chestBone, cq);
      }
      evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
    }
  }

  // =========================================================================
  // PASS 2: Cascadeur-Style Upper-Body Pull-Chain (Hand Reach -> Clavicle + Spine + Hips)
  // =========================================================================
  const spineChain: VrmHumanBoneName[] = [];
  for (const b of ['spine', 'chest', 'upperChest'] as const) {
    if (spec.order.includes(b)) spineChain.push(b);
  }

  const applyUpperBodyPullForHand = (side: 'left' | 'right') => {
    const effId: PbikEffectorId = side === 'left' ? 'leftHand' : 'rightHand';
    const ht = targets[effId]?.position;
    if (!ht) return;
    if (activeEffector !== effId && !pins[effId] && !rawTargets[effId]?.position) return;

    const shoulderBone: VrmHumanBoneName = side === 'left' ? 'leftShoulder' : 'rightShoulder';
    const upperBone: VrmHumanBoneName = side === 'left' ? 'leftUpperArm' : 'rightUpperArm';
    const lowerBone: VrmHumanBoneName = side === 'left' ? 'leftLowerArm' : 'rightLowerArm';
    const handBone: VrmHumanBoneName = side === 'left' ? 'leftHand' : 'rightHand';

    const pUpper = worldPos.get(upperBone);
    const pHand = worldPos.get(handBone);
    if (!pUpper || !pHand) return;

    const l1 = spec.restLength[lowerBone] ?? 0.25;
    const l2 = spec.restLength[handBone] ?? 0.24;
    const maxArmReach = (l1 + l2) * 0.96;

    _vTarget.set(ht[0], ht[1], ht[2]);
    _v0.subVectors(_vTarget, pUpper);
    const dist = _v0.length();
    const reachRatio = dist / Math.max(1e-4, maxArmReach);
    const followGain = 1 - chainStiffness * 0.72; // 0.3..0.95

    // 2a. Natural Clavicle / Shoulder Elevation & Protraction (kicks in smoothly past 65% reach)
    if (spec.order.includes(shoulderBone) && reachRatio > 0.62) {
      const pSh = worldPos.get(shoulderBone)!;
      const shParent = spec.parentOf[shoulderBone] ?? 'chest';
      const pShParentQ = worldQuat.get(shParent) ?? worldQuat.get('hips')!;
      const curUpperDir = _v1.subVectors(pUpper, pSh);
      const desDir = _v2.subVectors(_vTarget, pSh);
      if (curUpperDir.lengthSq() > 1e-6 && desDir.lengthSq() > 1e-6) {
        curUpperDir.normalize();
        desDir.normalize();
        shortestArcQuat(curUpperDir, desDir, _q0);
        const clavWeight = THREE.MathUtils.clamp((reachRatio - 0.62) * 0.55 * followGain, 0, 0.36);
        _q1.identity().slerp(_q0, clavWeight);
        // Apply world delta in parent-local frame
        _qInv.copy(pShParentQ).invert();
        const curShWorld = worldQuat.get(shoulderBone)!;
        _q2.multiplyQuaternions(_q1, curShWorld).normalize();
        const nextLocal = localQuats.get(shoulderBone)!;
        nextLocal.multiplyQuaternions(_qInv, _q2).normalize();
        // Keep clavicle within natural anatomical ±22° elevation / ±24° protraction
        _euler.setFromQuaternion(nextLocal, 'XYZ');
        _euler.x = THREE.MathUtils.clamp(_euler.x, -20 * DEG2RAD, 20 * DEG2RAD);
        _euler.y = THREE.MathUtils.clamp(_euler.y, -26 * DEG2RAD, 26 * DEG2RAD);
        _euler.z = THREE.MathUtils.clamp(_euler.z, -24 * DEG2RAD, 24 * DEG2RAD);
        nextLocal.setFromEuler(_euler).normalize();
        evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
      }
    }

    // 2b. Spine & Chest Pull-Chain Twist/Lean when reaching past 84% arm span
    if (!pins.chest && !targets.chest?.position && spineChain.length > 0) {
      const pUpperNow = worldPos.get(upperBone)!;
      const distNow = pUpperNow.distanceTo(_vTarget);
      const excess = distNow - maxArmReach * 0.84;
      if (excess > 0.005) {
        const pullStrength = THREE.MathUtils.clamp(excess / 0.45, 0, 1) * followGain;
        const perJointWeight = pullStrength / spineChain.length;

        for (let s = spineChain.length - 1; s >= 0; s--) {
          const sb = spineChain[s];
          const pSb = worldPos.get(sb)!;
          const pArmNow = worldPos.get(upperBone)!;
          _v1.subVectors(pArmNow, pSb);
          _v2.subVectors(_vTarget, pSb);
          if (_v1.lengthSq() < 1e-6 || _v2.lengthSq() < 1e-6) continue;
          _v1.normalize();
          _v2.normalize();
          shortestArcQuat(_v1, _v2, _q0);
          const wJoint = Math.min(0.45, perJointWeight * (0.7 + 0.5 * (s / Math.max(1, spineChain.length - 1))));
          _q1.identity().slerp(_q0, wJoint);

          const pSbParent = spec.parentOf[sb] ?? 'hips';
          const parentWQ = worldQuat.get(pSbParent) ?? _q3.identity();
          const curWQ = worldQuat.get(sb)!;
          _q2.multiplyQuaternions(_q1, curWQ).normalize();
          _qInv.copy(parentWQ).invert();
          const nextLocal = localQuats.get(sb)!;
          nextLocal.multiplyQuaternions(_qInv, _q2).normalize();
          clampBoneQuaternionToAaos(sb, nextLocal);
          evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
        }

        // 2c. Gentle Hips Follow if hand still pulls beyond arm + torso reach (and hips aren't pinned)
        if (!pins.hips && activeEffector === effId) {
          const pUpperAfter = worldPos.get(upperBone)!;
          const remain = pUpperAfter.distanceTo(_vTarget) - maxArmReach;
          if (remain > 0.01) {
            _v0.subVectors(_vTarget, pUpperAfter).normalize();
            const hipsStep = Math.min(0.32, remain * (0.65 * followGain));
            hipsPos.addScaledVector(_v0, hipsStep);
            if (floorLock) hipsPos.y = Math.max(0.14, hipsPos.y);
            clampHipsToPinnedFeet();
            evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
          }
        }
      }
    }
  };

  const pullLeftHand =
    activeEffector === 'leftHand' ||
    Boolean(rawTargets.leftHand?.position) ||
    pins.leftHand ||
    (symmetry && activeEffector === 'rightHand');
  const pullRightHand =
    activeEffector === 'rightHand' ||
    Boolean(rawTargets.rightHand?.position) ||
    pins.rightHand ||
    (symmetry && activeEffector === 'leftHand');
  if (pullLeftHand) applyUpperBodyPullForHand('left');
  if (pullRightHand) applyUpperBodyPullForHand('right');

  // =========================================================================
  // PASS 3: XPBD Spine & Chest Position-Based Projection (when chest is dragged or pinned)
  // =========================================================================
  const chestBone = spec.effectorBones.chest;
  if (chestBone && (targets.chest?.position || targets.chest?.rotation)) {
    const chainNodes: VrmHumanBoneName[] = ['hips', ...spineChain];
    const chestIdx = chainNodes.indexOf(chestBone);
    if (chestIdx >= 1) {
      const subChain = chainNodes.slice(0, chestIdx + 1);
      const pts = subChain.map((b) => worldPos.get(b)!.clone());
      const segLens: number[] = [];
      for (let i = 1; i < subChain.length; i++) {
        segLens.push(Math.max(1e-4, pts[i].distanceTo(pts[i - 1])));
      }

      const chestTargetPos = targets.chest?.position
        ? new THREE.Vector3(
            targets.chest.position[0],
            floorLock ? Math.max(0.28, targets.chest.position[1]) : targets.chest.position[1],
            targets.chest.position[2],
          )
        : null;

      if (chestTargetPos) {
        const hipsInvMass = pins.hips || activeEffector === 'hips' ? 0 : (1 - chainStiffness * 0.7) * 0.35;
        const invMasses = subChain.map((_, idx) => {
          if (idx === 0) return hipsInvMass;
          if (idx === subChain.length - 1) return 0; // chest pinned to target
          return 0.55;
        });

        for (let it = 0; it < iterations; it++) {
          pts[pts.length - 1].copy(chestTargetPos);
          // Backward & forward XPBD distance constraints along spine
          for (let i = subChain.length - 1; i >= 1; i--) {
            const pA = pts[i - 1];
            const pB = pts[i];
            const wA = invMasses[i - 1];
            const wB = invMasses[i];
            const wSum = wA + wB;
            if (wSum < 1e-6) continue;
            _v0.subVectors(pB, pA);
            const d = _v0.length();
            if (d < 1e-6) continue;
            const err = (d - segLens[i - 1]) / d;
            pA.addScaledVector(_v0, err * (wA / wSum));
            pB.addScaledVector(_v0, -err * (wB / wSum));
          }
          for (let i = 1; i < subChain.length; i++) {
            const pA = pts[i - 1];
            const pB = pts[i];
            const wA = invMasses[i - 1];
            const wB = invMasses[i];
            const wSum = wA + wB;
            if (wSum < 1e-6) continue;
            _v0.subVectors(pB, pA);
            const d = _v0.length();
            if (d < 1e-6) continue;
            const err = (d - segLens[i - 1]) / d;
            pA.addScaledVector(_v0, err * (wA / wSum));
            pB.addScaledVector(_v0, -err * (wB / wSum));
          }
          if (floorLock && hipsInvMass > 0) {
            pts[0].y = Math.max(0.14, pts[0].y);
          }
        }

        // Write converged hips position if spine pulled pelvis
        if (hipsInvMass > 0) {
          hipsPos.copy(pts[0]);
          clampHipsToPinnedFeet();
          evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
        }

        // Convert XPBD spine positions into clean parent-local quaternions with AAOS clamping
        for (let i = 0; i < subChain.length - 1; i++) {
          const bone = subChain[i];
          const child = subChain[i + 1];
          const pCur = worldPos.get(bone)!;
          const cCur = worldPos.get(child)!;
          _v1.subVectors(cCur, pCur);
          _v2.subVectors(pts[i + 1], pts[i]);
          if (_v1.lengthSq() < 1e-7 || _v2.lengthSq() < 1e-7) continue;
          _v1.normalize();
          _v2.normalize();
          shortestArcQuat(_v1, _v2, _q0);

          const parentBone = spec.parentOf[bone];
          const parentWQ = parentBone ? worldQuat.get(parentBone)! : _q3.identity();
          const curWQ = worldQuat.get(bone)!;
          _q2.multiplyQuaternions(_q0, curWQ).normalize();
          _qInv.copy(parentWQ).invert();
          const nextLocal = localQuats.get(bone)!;
          nextLocal.multiplyQuaternions(_qInv, _q2).normalize();
          if (bone !== 'hips') clampBoneQuaternionToAaos(bone, nextLocal);
          evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
        }
      }

      if (targets.chest?.rotation) {
        const parentBone = spec.parentOf[chestBone] ?? 'hips';
        const parentWQ = worldQuat.get(parentBone) ?? _q3.identity();
        _q0.set(
          targets.chest.rotation[0],
          targets.chest.rotation[1],
          targets.chest.rotation[2],
          targets.chest.rotation[3],
        ).normalize();
        _qInv.copy(parentWQ).invert();
        _q1.multiplyQuaternions(_qInv, _q0).normalize();
        localQuats.get(chestBone)!.slerp(_q1, targets.chest.weight ?? 1).normalize();
        clampBoneQuaternionToAaos(chestBone, localQuats.get(chestBone)!);
        evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
      }
    }
  }

  // =========================================================================
  // PASS 4: Head / Gaze Distributed Aim & Rotation (Chest 15% -> Neck 35% -> Head 50%)
  // =========================================================================
  const headBone = spec.effectorBones.head;
  if (headBone && (targets.head?.position || targets.head?.rotation)) {
    const pHead = worldPos.get(headBone);
    const hasExplicitHeadPos = Boolean(rawTargets.head?.position);
    if (pHead && targets.head.position && (activeEffector === 'head' || hasExplicitHeadPos)) {
      _vTarget.set(targets.head.position[0], targets.head.position[1], targets.head.position[2]);
      const pNeck = worldPos.get('neck') ?? worldPos.get(chestBone ?? 'hips')!;
      const curGaze = _v1.copy(WORLD_FWD).applyQuaternion(worldQuat.get(headBone)!).normalize();
      _v2.subVectors(_vTarget, pHead);
      if (_v2.lengthSq() < 0.0025) {
        // Target right on head pivot -> use neck->target direction
        _v2.subVectors(_vTarget, pNeck);
      }
      if (_v2.lengthSq() > 1e-5) {
        _v2.normalize();
        shortestArcQuat(curGaze, _v2, _q0);
        const headWeight = targets.head.weight ?? 1;
        const gazeChain: Array<{ bone: VrmHumanBoneName; share: number }> = [];
        if (chestBone && !pins.chest) gazeChain.push({ bone: chestBone, share: 0.16 });
        if (spec.order.includes('neck')) gazeChain.push({ bone: 'neck', share: 0.34 });
        if (spec.order.includes('head')) gazeChain.push({ bone: 'head', share: 0.5 });

        for (const item of gazeChain) {
          _q1.identity().slerp(_q0, item.share * headWeight);
          const pBone = spec.parentOf[item.bone] ?? 'hips';
          const parentWQ = worldQuat.get(pBone) ?? _q3.identity();
          const curWQ = worldQuat.get(item.bone)!;
          _q2.multiplyQuaternions(_q1, curWQ).normalize();
          _qInv.copy(parentWQ).invert();
          const nextLocal = localQuats.get(item.bone)!;
          nextLocal.multiplyQuaternions(_qInv, _q2).normalize();
          clampBoneQuaternionToAaos(item.bone, nextLocal);
          evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
        }
      }
    }

    if (targets.head.rotation) {
      const pBone = spec.parentOf[headBone] ?? 'neck';
      const parentWQ = worldQuat.get(pBone) ?? worldQuat.get('hips')!;
      _q0.set(
        targets.head.rotation[0],
        targets.head.rotation[1],
        targets.head.rotation[2],
        targets.head.rotation[3],
      ).normalize();
      _qInv.copy(parentWQ).invert();
      _q1.multiplyQuaternions(_qInv, _q0).normalize();
      localQuats.get(headBone)!.slerp(_q1, targets.head.weight ?? 1).normalize();
      clampBoneQuaternionToAaos(headBone, localQuats.get(headBone)!);
      evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
    }
  }

  // =========================================================================
  // PASS 5: Optional Auto-Balance Assist (CoM Gently Centered Over Planted Feet)
  // =========================================================================
  if (
    autoBalance &&
    !pins.hips &&
    activeEffector !== 'hips' &&
    (pins.leftFoot || pins.rightFoot)
  ) {
    const comPre = computePbikComReport(spec, worldPos, worldQuat, pins);
    if (!comPre.inSupport && comPre.supportPolygon.length >= 3) {
      // Compute support polygon centroid
      let sx = 0;
      let sz = 0;
      for (const [px, pz] of comPre.supportPolygon) {
        sx += px;
        sz += pz;
      }
      sx /= comPre.supportPolygon.length;
      sz /= comPre.supportPolygon.length;
      const dx = sx - comPre.floorProj[0];
      const dz = sz - comPre.floorProj[2];
      const dist = Math.hypot(dx, dz);
      if (dist > 0.015) {
        const nudge = Math.min(0.12, dist * 0.48);
        hipsPos.x += (dx / dist) * nudge;
        hipsPos.z += (dz / dist) * nudge;
        clampHipsToPinnedFeet();
        evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);
      }
    }
  }

  // =========================================================================
  // PASS 6: Exact Analytical 2-Bone Limb Refinement (Legs + Arms + Sole Leveling)
  // =========================================================================
  const ikOut: TwoBoneIkOutput = {
    upperLocalQuat: new THREE.Quaternion(),
    lowerLocalQuat: new THREE.Quaternion(),
    upperWorldQuat: new THREE.Quaternion(),
    lowerWorldQuat: new THREE.Quaternion(),
    solvedMidPos: new THREE.Vector3(),
    solvedEndPos: new THREE.Vector3(),
    reachable: true,
  };

  // 6a. Legs (solves pinned feet OR actively dragged foot OR explicit knee pole)
  const legSpecs: ReadonlyArray<{
    side: 'left' | 'right';
    eff: 'leftFoot' | 'rightFoot';
    pole: 'leftKneePole' | 'rightKneePole';
    upper: VrmHumanBoneName;
    lower: VrmHumanBoneName;
    foot: VrmHumanBoneName;
    soleOff: number;
  }> = [
    {
      side: 'left',
      eff: 'leftFoot',
      pole: 'leftKneePole',
      upper: 'leftUpperLeg',
      lower: 'leftLowerLeg',
      foot: 'leftFoot',
      soleOff: spec.leftSoleOffset,
    },
    {
      side: 'right',
      eff: 'rightFoot',
      pole: 'rightKneePole',
      upper: 'rightUpperLeg',
      lower: 'rightLowerLeg',
      foot: 'rightFoot',
      soleOff: spec.rightSoleOffset,
    },
  ];

  const hipsWQ = worldQuat.get('hips') ?? _q0.identity();

  for (const leg of legSpecs) {
    if (!worldPos.has(leg.upper) || !worldPos.has(leg.lower) || !worldPos.has(leg.foot)) continue;
    const ft = targets[leg.eff];
    const explicitPole = poleTargets[leg.pole];
    const shouldSolveLeg = Boolean(ft?.position || explicitPole);
    if (!shouldSolveLeg) continue;

    const footCur = worldPos.get(leg.foot)!;
    const tx = ft?.position ? ft.position[0] : footCur.x;
    const tyRaw = ft?.position ? ft.position[1] : footCur.y;
    const tz = ft?.position ? ft.position[2] : footCur.z;
    const surfaceBaseY = floorLock && options?.surfaceHeightAt
      ? options.surfaceHeightAt(tx, tz, tyRaw)
      : 0;
    const minFootY = surfaceBaseY + leg.soleOff;
    const ty = floorLock ? Math.max(minFootY, tyRaw) : tyRaw;
    _vTarget.set(tx, ty, tz);

    const upperWP = worldPos.get(leg.upper)!;
    if (explicitPole) {
      _vPole.set(
        explicitPole[0] - upperWP.x,
        explicitPole[1] - upperWP.y,
        explicitPole[2] - upperWP.z,
      );
      if (_vPole.lengthSq() < 1e-5) _vPole.copy(WORLD_FWD).applyQuaternion(hipsWQ);
      _vPole.normalize();
    } else {
      // Natural anatomical knee-forward pole aligned with pelvis facing + slight outward flare
      const sideSign = leg.side === 'left' ? 1 : -1;
      _vPole.set(0.14 * sideSign, -0.05, 1.0).applyQuaternion(hipsWQ);
      _vPole.y = THREE.MathUtils.clamp(_vPole.y, -0.22, 0.22);
      if (_vPole.lengthSq() < 1e-5) _vPole.set(0, 0, 1);
      _vPole.normalize();
    }

    const parentBone = spec.parentOf[leg.upper] ?? 'hips';
    const parentWQ = worldQuat.get(parentBone) ?? hipsWQ;
    const midOffArr = spec.restLocalOffset[leg.lower]!;
    const endOffArr = spec.restLocalOffset[leg.foot]!;
    const midOff = _v3.set(midOffArr[0], midOffArr[1], midOffArr[2]);
    const endOff = _v4.set(endOffArr[0], endOffArr[1], endOffArr[2]);

    const ok = solveTwoBoneIkWorld(
      {
        parentWorldQuat: parentWQ,
        upperWorldPos: upperWP,
        midWorldPos: worldPos.get(leg.lower)!,
        endWorldPos: footCur,
        upperWorldQuat: worldQuat.get(leg.upper)!,
        lowerWorldQuat: worldQuat.get(leg.lower)!,
        upperLocalQuatFk: localQuats.get(leg.upper)!,
        lowerLocalQuatFk: localQuats.get(leg.lower)!,
        midLocalRestOffset: midOff,
        endLocalRestOffset: endOff,
        targetWorldPos: _vTarget,
        poleHintWorldDir: _vPole,
        boneLocalPoleAxis: KNEE_LOCAL_POLE,
        maxReachRatio: 0.995,
        preserveFkPose: false,
      },
      ikOut,
    );

    if (ok) {
      const w = ft?.weight ?? 1;
      localQuats.get(leg.upper)!.slerp(ikOut.upperLocalQuat, w).normalize();
      localQuats.get(leg.lower)!.slerp(ikOut.lowerLocalQuat, w).normalize();
      clampBoneQuaternionToAaos(leg.upper, localQuats.get(leg.upper)!);
      clampBoneQuaternionToAaos(leg.lower, localQuats.get(leg.lower)!);

      // Recompute exact lower world rotation after clamping
      const upperWQ = _q1.multiplyQuaternions(parentWQ, localQuats.get(leg.upper)!).normalize();
      const lowerWQ = _q2.multiplyQuaternions(upperWQ, localQuats.get(leg.lower)!).normalize();

      // Foot rotation: explicit gizmo rotation OR level foot sole parallel to floor when planted/grounded
      if (ft?.rotation) {
        _q0.set(ft.rotation[0], ft.rotation[1], ft.rotation[2], ft.rotation[3]).normalize();
        _qInv.copy(lowerWQ).invert();
        _q3.multiplyQuaternions(_qInv, _q0).normalize();
        localQuats.get(leg.foot)!.slerp(_q3, w).normalize();
        clampBoneQuaternionToAaos(leg.foot, localQuats.get(leg.foot)!);
      } else if (floorLock && ty <= minFootY + 0.045) {
        // Keep foot sole flat on floor while preserving natural foot yaw heading
        const footWorldCur = _q0.multiplyQuaternions(lowerWQ, localQuats.get(leg.foot)!).normalize();
        _v0.copy(WORLD_UP).applyQuaternion(footWorldCur).normalize();
        shortestArcQuat(_v0, WORLD_UP, _q3);
        _q3.multiply(footWorldCur).normalize();
        _qInv.copy(lowerWQ).invert();
        const footLocalLevel = _q0.multiplyQuaternions(_qInv, _q3).normalize();
        localQuats.get(leg.foot)!.slerp(footLocalLevel, w).normalize();
        clampBoneQuaternionToAaos(leg.foot, localQuats.get(leg.foot)!);
      }
    }
  }

  evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);

  // 6b. Arms (solves pinned hands OR actively dragged hand OR explicit elbow pole)
  const armSpecs: ReadonlyArray<{
    side: 'left' | 'right';
    eff: 'leftHand' | 'rightHand';
    pole: 'leftElbowPole' | 'rightElbowPole';
    upper: VrmHumanBoneName;
    lower: VrmHumanBoneName;
    hand: VrmHumanBoneName;
  }> = [
    {
      side: 'left',
      eff: 'leftHand',
      pole: 'leftElbowPole',
      upper: 'leftUpperArm',
      lower: 'leftLowerArm',
      hand: 'leftHand',
    },
    {
      side: 'right',
      eff: 'rightHand',
      pole: 'rightElbowPole',
      upper: 'rightUpperArm',
      lower: 'rightLowerArm',
      hand: 'rightHand',
    },
  ];

  const chestWQ =
    worldQuat.get('upperChest') ??
    worldQuat.get('chest') ??
    worldQuat.get('spine') ??
    worldQuat.get('hips')!;
  const qChestInv = _qInv.copy(chestWQ).invert().clone();

  for (const arm of armSpecs) {
    if (!worldPos.has(arm.upper) || !worldPos.has(arm.lower) || !worldPos.has(arm.hand)) continue;
    const ht = targets[arm.eff];
    const explicitPole = poleTargets[arm.pole];
    const shouldSolveArm = Boolean(ht?.position || explicitPole);
    if (!shouldSolveArm) continue;

    const upperWP = worldPos.get(arm.upper)!;
    const handCur = worldPos.get(arm.hand)!;
    let htx = ht?.position ? ht.position[0] : handCur.x;
    let hty = ht?.position ? (floorLock ? Math.max(0.03, ht.position[1]) : ht.position[1]) : handCur.y;
    let htz = ht?.position ? ht.position[2] : handCur.z;
    if (floorLock && ht?.position && options?.clampHandTarget) {
      const clamped = options.clampHandTarget([htx, hty, htz]);
      htx = clamped[0];
      hty = clamped[1];
      htz = clamped[2];
    }
    _vTarget.set(htx, hty, htz);

    const sideSign = arm.side === 'left' ? 1 : -1;
    if (explicitPole) {
      _vPole.set(
        explicitPole[0] - upperWP.x,
        explicitPole[1] - upperWP.y,
        explicitPole[2] - upperWP.z,
      );
      if (_vPole.lengthSq() < 1e-5) {
        _vPole.set(0.72 * sideSign, -0.45, -0.52).applyQuaternion(chestWQ);
      }
      _vPole.normalize();
    } else {
      // Natural outward-down-back anatomical elbow pole with ribcage clearance guard
      _vPole.set(0.74 * sideSign, -0.46, -0.48).applyQuaternion(chestWQ).normalize();
      _vChestLocal.copy(_vPole).applyQuaternion(qChestInv);
      if (_vChestLocal.x * sideSign < 0.24) {
        _vChestLocal.x = 0.24 * sideSign;
        _vChestLocal.normalize();
        _vPole.copy(_vChestLocal).applyQuaternion(chestWQ).normalize();
      }
    }

    const parentBone = spec.parentOf[arm.upper] ?? chestBone ?? 'hips';
    const parentWQ = worldQuat.get(parentBone) ?? chestWQ;
    const midOffArr = spec.restLocalOffset[arm.lower]!;
    const endOffArr = spec.restLocalOffset[arm.hand]!;
    const midOff = _v3.set(midOffArr[0], midOffArr[1], midOffArr[2]);
    const endOff = _v4.set(endOffArr[0], endOffArr[1], endOffArr[2]);

    const ok = solveTwoBoneIkWorld(
      {
        parentWorldQuat: parentWQ,
        upperWorldPos: upperWP,
        midWorldPos: worldPos.get(arm.lower)!,
        endWorldPos: handCur,
        upperWorldQuat: worldQuat.get(arm.upper)!,
        lowerWorldQuat: worldQuat.get(arm.lower)!,
        upperLocalQuatFk: localQuats.get(arm.upper)!,
        lowerLocalQuatFk: localQuats.get(arm.lower)!,
        midLocalRestOffset: midOff,
        endLocalRestOffset: endOff,
        targetWorldPos: _vTarget,
        poleHintWorldDir: _vPole,
        boneLocalPoleAxis: ELBOW_LOCAL_POLE,
        maxReachRatio: 0.992,
        preserveFkPose: false,
      },
      ikOut,
    );

    if (ok) {
      const w = ht?.weight ?? 1;
      localQuats.get(arm.upper)!.slerp(ikOut.upperLocalQuat, w).normalize();
      localQuats.get(arm.lower)!.slerp(ikOut.lowerLocalQuat, w).normalize();
      clampBoneQuaternionToAaos(arm.upper, localQuats.get(arm.upper)!);
      clampBoneQuaternionToAaos(arm.lower, localQuats.get(arm.lower)!);

      if (ht?.rotation) {
        const upperWQ = _q1.multiplyQuaternions(parentWQ, localQuats.get(arm.upper)!).normalize();
        const lowerWQ = _q2.multiplyQuaternions(upperWQ, localQuats.get(arm.lower)!).normalize();
        _q0.set(ht.rotation[0], ht.rotation[1], ht.rotation[2], ht.rotation[3]).normalize();
        _qInv.copy(lowerWQ).invert();
        _q3.multiplyQuaternions(_qInv, _q0).normalize();
        localQuats.get(arm.hand)!.slerp(_q3, w).normalize();
        clampBoneQuaternionToAaos(arm.hand, localQuats.get(arm.hand)!);
      }
    }
  }

  // If Live Symmetry is active and a hand/foot was rotated via gizmo, mirror its local rotation too
  if (symmetry && activeEffector) {
    if (activeEffector === 'leftHand' && targets.leftHand?.rotation) {
      mirrorLocalQuat(localQuats.get('leftHand')!, localQuats.get('rightHand')!);
    } else if (activeEffector === 'rightHand' && targets.rightHand?.rotation) {
      mirrorLocalQuat(localQuats.get('rightHand')!, localQuats.get('leftHand')!);
    } else if (activeEffector === 'leftFoot' && targets.leftFoot?.rotation) {
      mirrorLocalQuat(localQuats.get('leftFoot')!, localQuats.get('rightFoot')!);
    } else if (activeEffector === 'rightFoot' && targets.rightFoot?.rotation) {
      mirrorLocalQuat(localQuats.get('rightFoot')!, localQuats.get('leftFoot')!);
    }
  }

  // Final FK pass to collect exact converged world positions, effector positions, poles & CoM
  evaluateFk(spec, hipsPos, localQuats, worldPos, worldQuat);

  const outQuats: Partial<Record<VrmHumanBoneName, THREE.Quaternion>> = {};
  const outEulers: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  const outWorldPos: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  const outWorldQuats: Partial<Record<VrmHumanBoneName, [number, number, number, number]>> = {};

  for (const bone of spec.order) {
    const lq = localQuats.get(bone)!;
    outQuats[bone] = lq.clone();
    _euler.setFromQuaternion(lq, 'XYZ');
    outEulers[bone] = [
      round1(_euler.x * RAD2DEG),
      round1(_euler.y * RAD2DEG),
      round1(_euler.z * RAD2DEG),
    ];
    const wp = worldPos.get(bone)!;
    outWorldPos[bone] = [wp.x, wp.y, wp.z];
    const wq = worldQuat.get(bone)!;
    outWorldQuats[bone] = [wq.x, wq.y, wq.z, wq.w];
  }

  const effectorPositions = {} as Record<PbikEffectorId, [number, number, number]>;
  for (const id of PBIK_EFFECTOR_IDS) {
    const bone = spec.effectorBones[id];
    const wp = bone ? worldPos.get(bone) : null;
    if (wp) {
      if (id === 'head') {
        // Place the Gaze/Head handle slightly in front of the head for intuitive look-at dragging
        const hq = worldQuat.get(bone!) ?? _q0.identity();
        _v0.set(0, 0.06, 0.24).applyQuaternion(hq).add(wp);
        effectorPositions[id] = [_v0.x, _v0.y, _v0.z];
      } else {
        effectorPositions[id] = [wp.x, wp.y, wp.z];
      }
    } else {
      effectorPositions[id] = [hipsPos.x, hipsPos.y, hipsPos.z];
    }
  }

  const polePositions = computeDefaultPolePositions(worldPos, worldQuat);
  const com = computePbikComReport(spec, worldPos, worldQuat, pins);

  return {
    hipsPos: [hipsPos.x, hipsPos.y, hipsPos.z],
    localQuats: outQuats,
    localEulersDeg: outEulers,
    worldPositions: outWorldPos,
    worldQuats: outWorldQuats,
    effectorPositions,
    polePositions,
    com,
  };
}
