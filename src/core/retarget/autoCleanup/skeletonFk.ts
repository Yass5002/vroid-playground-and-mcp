import * as THREE from 'three';
import { CANONICAL_VRM_PARENT_MAP } from '../vrmaIngest';
import type {
  AvatarFootHullPoint,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import { buildFallbackFootHull } from './avatarProfiler';

export interface CleanupFkRig {
  order: VrmHumanBoneName[];
  parentOf: Map<VrmHumanBoneName, VrmHumanBoneName | null>;
  localOffset: Map<VrmHumanBoneName, THREE.Vector3>;
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>;
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>;
  soleOffset: Map<VrmHumanBoneName, number>;
  restBoneDir: Map<VrmHumanBoneName, THREE.Vector3>;
  /** Exact bone-local foot sole contact hull points (rotates with foot/toe bones in world space). */
  footHull: {
    left: AvatarFootHullPoint[];
    right: AvatarFootHullPoint[];
  };
  hasBone: (bone: VrmHumanBoneName) => boolean;
}

const _qTmp = new THREE.Quaternion();
const _vHullTmp = new THREE.Vector3();

/**
 * Resolves a bone's effective local translation relative to `parent` using target VRM
 * normalized rest pose translations — properly summing across any skipped/folded
 * intermediate VRM bones (e.g. folded `upperChest` or missing `leftShoulder`) so FK
 * segment lengths match the real rendered avatar exactly.
 */
function resolveAccumulatedTargetOffset(
  boneName: VrmHumanBoneName,
  parentName: VrmHumanBoneName | null,
  restTranslations: Partial<Record<VrmHumanBoneName, [number, number, number]>>,
): [number, number, number] | null {
  const direct = restTranslations[boneName];
  if (!direct) return null;
  if (boneName === 'hips' || !parentName) {
    return [direct[0], direct[1], direct[2]];
  }
  let x = 0;
  let y = 0;
  let z = 0;
  let cur: VrmHumanBoneName | null = boneName;
  let guard = 0;
  while (cur && cur !== parentName && guard < 16) {
    const off = restTranslations[cur];
    if (off) {
      x += off[0];
      y += off[1];
      z += off[2];
    }
    cur = CANONICAL_VRM_PARENT_MAP[cur];
    guard++;
  }
  return [x, y, z];
}

/**
 * Shared lightweight FK evaluator for all Automatic Animation Cleanup solvers.
 * Uses target VRM normalized bone local offsets (summing across folded/skipped bones),
 * sole baselines, and oriented bone-local foot contact hulls when available.
 */
export function createCleanupFkRig(
  bones: readonly RetargetedBoneNode[],
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): CleanupFkRig {
  const boneMap = new Map<VrmHumanBoneName, RetargetedBoneNode>();
  for (const b of bones) boneMap.set(b.vrmBone, b);

  const order: VrmHumanBoneName[] = [];
  const visited = new Set<VrmHumanBoneName>();
  const visit = (name: VrmHumanBoneName) => {
    if (visited.has(name)) return;
    const b = boneMap.get(name);
    if (!b) return;
    if (b.parentVrmBone && boneMap.has(b.parentVrmBone)) {
      visit(b.parentVrmBone);
    }
    visited.add(name);
    order.push(name);
  };
  for (const b of bones) visit(b.vrmBone);

  const parentOf = new Map<VrmHumanBoneName, VrmHumanBoneName | null>();
  const localOffset = new Map<VrmHumanBoneName, THREE.Vector3>();
  const worldPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  const worldQuat = new Map<VrmHumanBoneName, THREE.Quaternion>();
  const restBoneDir = new Map<VrmHumanBoneName, THREE.Vector3>();
  const restTranslations = targetVrmHints?.restBoneTranslations;

  for (const name of order) {
    const b = boneMap.get(name)!;
    const parent = b.parentVrmBone && boneMap.has(b.parentVrmBone) ? b.parentVrmBone : null;
    parentOf.set(name, parent);

    const hint = restTranslations
      ? resolveAccumulatedTargetOffset(name, parent, restTranslations)
      : null;
    let ox: number;
    let oy: number;
    let oz: number;
    if (hint) {
      [ox, oy, oz] = hint;
    } else if (name === 'hips') {
      [ox, oy, oz] = b.restTranslation;
    } else {
      ox = b.restTranslation[0] * limbScaleFactor;
      oy = b.restTranslation[1] * limbScaleFactor;
      oz = b.restTranslation[2] * limbScaleFactor;
    }
    const off = new THREE.Vector3(ox, oy, oz);
    localOffset.set(name, off);
    worldPos.set(name, new THREE.Vector3());
    worldQuat.set(name, new THREE.Quaternion());
    if (off.lengthSq() > 1e-8) {
      restBoneDir.set(name, off.clone().normalize());
    }
  }

  const restPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  for (const name of order) {
    const off = localOffset.get(name)!;
    const p = parentOf.get(name);
    if (!p || name === 'hips') {
      restPos.set(name, off.clone());
    } else {
      const pp = restPos.get(p) ?? new THREE.Vector3();
      restPos.set(name, pp.clone().add(off));
    }
  }

  const soleOffset = new Map<VrmHumanBoneName, number>();
  const baseline = targetVrmHints?.restSoleBaseline ?? null;
  for (const fb of ['leftFoot', 'rightFoot', 'leftToes', 'rightToes'] as const) {
    if (!boneMap.has(fb)) continue;
    const rawBaseline =
      baseline && typeof baseline === 'object'
        ? fb === 'leftFoot'
          ? baseline.leftFootOffset
          : fb === 'rightFoot'
            ? baseline.rightFootOffset
            : fb === 'leftToes'
              ? baseline.leftToesOffset
              : baseline.rightToesOffset
        : undefined;
    if (typeof rawBaseline === 'number' && Number.isFinite(rawBaseline)) {
      soleOffset.set(fb, Math.max(0, rawBaseline));
    } else {
      const rp = restPos.get(fb);
      soleOffset.set(fb, rp ? Math.max(0, Math.min(0.18, rp.y)) : 0);
    }
  }

  const restHipsY = restPos.get('hips')?.y ?? targetVrmHints?.restHipsY ?? 0.9;
  const profileHull = targetVrmHints?.geometryProfile?.footHull;

  const filterValidHull = (
    pts: AvatarFootHullPoint[] | undefined,
    side: 'left' | 'right',
  ): AvatarFootHullPoint[] => {
    if (pts && pts.length > 0) {
      const valid = pts.filter((pt) => boneMap.has(pt.bone));
      if (valid.length > 0) return valid;
      // If hull points reference toe bone omitted by clip, remap onto the foot bone using rest delta
      const footBone = side === 'left' ? 'leftFoot' : 'rightFoot';
      const toesBone = side === 'left' ? 'leftToes' : 'rightToes';
      if (boneMap.has(footBone)) {
        const toeHint = restTranslations?.[toesBone];
        const dx = toeHint ? toeHint[0] : 0;
        const dy = toeHint ? toeHint[1] : -0.05;
        const dz = toeHint ? toeHint[2] : 0.1;
        return pts.map((pt) =>
          pt.bone === toesBone
            ? {
                bone: footBone,
                localPos: [pt.localPos[0] + dx, pt.localPos[1] + dy, pt.localPos[2] + dz],
              }
            : pt,
        );
      }
    }
    const footBone = side === 'left' ? 'leftFoot' : 'rightFoot';
    const toesBone = side === 'left' ? 'leftToes' : 'rightToes';
    if (!boneMap.has(footBone)) return [];
    return buildFallbackFootHull(
      side,
      soleOffset.get(footBone) ?? 0.08,
      boneMap.has(toesBone) ? (soleOffset.get(toesBone) ?? 0.02) : null,
      boneMap.has(toesBone),
      restHipsY,
    );
  };

  const footHull = {
    left: filterValidHull(profileHull?.left, 'left'),
    right: filterValidHull(profileHull?.right, 'right'),
  };

  return {
    order,
    parentOf,
    localOffset,
    worldPos,
    worldQuat,
    soleOffset,
    restBoneDir,
    footHull,
    hasBone: (bone) => boneMap.has(bone),
  };
}

export function evaluateCleanupFkFrame(
  fk: CleanupFkRig,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  frame: number,
): void {
  const o4 = frame * 4;
  const o3 = frame * 3;
  for (let i = 0; i < fk.order.length; i++) {
    const name = fk.order[i];
    const parent = fk.parentOf.get(name);
    const pos = fk.worldPos.get(name)!;
    const quat = fk.worldQuat.get(name)!;
    const arr = boneRotations.get(name);
    if (arr && o4 + 3 < arr.length) {
      _qTmp.set(arr[o4], arr[o4 + 1], arr[o4 + 2], arr[o4 + 3]).normalize();
    } else {
      _qTmp.identity();
    }

    if (name === 'hips' || !parent) {
      pos.set(hipsPositions[o3], hipsPositions[o3 + 1], hipsPositions[o3 + 2]);
      quat.copy(_qTmp);
    } else {
      const pPos = fk.worldPos.get(parent)!;
      const pQuat = fk.worldQuat.get(parent)!;
      pos.copy(fk.localOffset.get(name)!).applyQuaternion(pQuat).add(pPos);
      quat.multiplyQuaternions(pQuat, _qTmp).normalize();
    }
  }
}

/**
 * Evaluates the exact lowest world-space Y of a foot's oriented contact hull
 * (`p_world = p_bone + R_bone * p_local`) on the currently evaluated FK frame.
 */
export function evaluateFootHullMinY(fk: CleanupFkRig, side: 'left' | 'right'): number {
  const hull = side === 'left' ? fk.footHull.left : fk.footHull.right;
  if (hull.length === 0) {
    const fb = side === 'left' ? 'leftFoot' : 'rightFoot';
    const wp = fk.worldPos.get(fb);
    return wp ? wp.y - (fk.soleOffset.get(fb) ?? 0) : Infinity;
  }
  let minY = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const pt = hull[i];
    const bp = fk.worldPos.get(pt.bone);
    const bq = fk.worldQuat.get(pt.bone);
    if (!bp || !bq) continue;
    _vHullTmp.set(pt.localPos[0], pt.localPos[1], pt.localPos[2]).applyQuaternion(bq).add(bp);
    if (_vHullTmp.y < minY) minY = _vHullTmp.y;
  }
  return minY;
}

/**
 * Evaluates all world-space XZ footprint points of a foot's oriented contact hull
 * whose height is within `maxHeightAboveFloor` of the floor plane.
 */
export function collectGroundedFootHullXZ(
  fk: CleanupFkRig,
  side: 'left' | 'right',
  maxWorldY: number,
  out: Array<{ x: number; z: number }>,
): void {
  const hull = side === 'left' ? fk.footHull.left : fk.footHull.right;
  for (let i = 0; i < hull.length; i++) {
    const pt = hull[i];
    const bp = fk.worldPos.get(pt.bone);
    const bq = fk.worldQuat.get(pt.bone);
    if (!bp || !bq) continue;
    _vHullTmp.set(pt.localPos[0], pt.localPos[1], pt.localPos[2]).applyQuaternion(bq).add(bp);
    if (_vHullTmp.y <= maxWorldY) {
      out.push({ x: _vHullTmp.x, z: _vHullTmp.z });
    }
  }
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function round(val: number, decimals = 3): number {
  const s = Math.pow(10, decimals);
  const r = Math.round(val * s) / s;
  return Object.is(r, -0) ? 0 : r;
}
