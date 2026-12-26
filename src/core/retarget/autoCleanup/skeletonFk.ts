import * as THREE from 'three';
import type {
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';

export interface CleanupFkRig {
  order: VrmHumanBoneName[];
  parentOf: Map<VrmHumanBoneName, VrmHumanBoneName | null>;
  localOffset: Map<VrmHumanBoneName, THREE.Vector3>;
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>;
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>;
  soleOffset: Map<VrmHumanBoneName, number>;
  restBoneDir: Map<VrmHumanBoneName, THREE.Vector3>;
  hasBone: (bone: VrmHumanBoneName) => boolean;
}

const _qTmp = new THREE.Quaternion();

/**
 * Shared lightweight FK evaluator for all Automatic Animation Cleanup solvers.
 * Uses target VRM normalized bone local offsets & sole baselines when available.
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

  for (const name of order) {
    const b = boneMap.get(name)!;
    const parent = b.parentVrmBone && boneMap.has(b.parentVrmBone) ? b.parentVrmBone : null;
    parentOf.set(name, parent);

    const hint = targetVrmHints?.restBoneTranslations?.[name];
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

  return {
    order,
    parentOf,
    localOffset,
    worldPos,
    worldQuat,
    soleOffset,
    restBoneDir,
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
