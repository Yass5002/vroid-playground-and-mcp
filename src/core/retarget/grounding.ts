import * as THREE from 'three';
import type {
  GroundingConfig,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from './types';

export const FOOT_CONTACT_BONES: readonly VrmHumanBoneName[] = [
  'leftToes',
  'rightToes',
  'leftFoot',
  'rightFoot',
] as const;

export interface FootFkFrameSample {
  minSoleY: Float32Array;
  leftSoleY: Float32Array;
  rightSoleY: Float32Array;
  leftFootXZ: Float32Array;
  rightFootXZ: Float32Array;
  hasLeft: boolean;
  hasRight: boolean;
  activeFootBones: VrmHumanBoneName[];
}

export interface GroundingResult {
  maxLiftY: number;
  groundingOffsetY: number;
  driftRemovedY: number;
}

function getEffectiveBoneLocalOffset(
  bone: RetargetedBoneNode,
  scaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): [number, number, number] {
  const hint = targetVrmHints?.restBoneTranslations?.[bone.vrmBone];
  if (hint) {
    return hint;
  }
  if (bone.vrmBone === 'hips') {
    return [bone.restTranslation[0], bone.restTranslation[1], bone.restTranslation[2]];
  }
  return [
    bone.restTranslation[0] * scaleFactor,
    bone.restTranslation[1] * scaleFactor,
    bone.restTranslation[2] * scaleFactor,
  ];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Evaluates per-frame FK sole clearances and foot XZ trajectories across all frames.
 * Uses active VRM's `restSoleBaseline` and `restBoneTranslations` when provided,
 * falling back to the skeleton's own rest FK proportions when no VRM is loaded.
 */
export function evaluateFootSoleTrajectory(
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  frameCount: number,
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): FootFkFrameSample {
  const boneMap = new Map<VrmHumanBoneName, RetargetedBoneNode>();
  for (const b of bones) boneMap.set(b.vrmBone, b);

  const activeFootBones = FOOT_CONTACT_BONES.filter((b) => boneMap.has(b));
  const minSoleY = new Float32Array(frameCount);
  const leftSoleY = new Float32Array(frameCount);
  const rightSoleY = new Float32Array(frameCount);
  const leftFootXZ = new Float32Array(frameCount * 2);
  const rightFootXZ = new Float32Array(frameCount * 2);

  const hasLeft = boneMap.has('leftFoot') || boneMap.has('leftToes');
  const hasRight = boneMap.has('rightFoot') || boneMap.has('rightToes');

  if (frameCount === 0 || activeFootBones.length === 0 || !boneMap.has('hips')) {
    return {
      minSoleY,
      leftSoleY,
      rightSoleY,
      leftFootXZ,
      rightFootXZ,
      hasLeft,
      hasRight,
      activeFootBones,
    };
  }

  // 1. Compute rest-pose FK world Y for every bone so we know exact sole clearance per foot/toe joint
  const restFkPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  for (const b of bones) {
    const off = getEffectiveBoneLocalOffset(b, limbScaleFactor, targetVrmHints);
    if (b.vrmBone === 'hips' || !b.parentVrmBone) {
      restFkPos.set(b.vrmBone, new THREE.Vector3(off[0], off[1], off[2]));
    } else {
      const pPos = restFkPos.get(b.parentVrmBone) ?? new THREE.Vector3();
      restFkPos.set(b.vrmBone, new THREE.Vector3(pPos.x + off[0], pPos.y + off[1], pPos.z + off[2]));
    }
  }

  const footSoleOffset = new Map<VrmHumanBoneName, number>();
  const baseline = targetVrmHints?.restSoleBaseline ?? null;
  for (const fb of activeFootBones) {
    if (baseline) {
      if (fb === 'leftFoot') footSoleOffset.set(fb, Math.max(0, baseline.leftFootOffset));
      else if (fb === 'rightFoot') footSoleOffset.set(fb, Math.max(0, baseline.rightFootOffset));
      else if (fb === 'leftToes') footSoleOffset.set(fb, Math.max(0, baseline.leftToesOffset));
      else if (fb === 'rightToes') footSoleOffset.set(fb, Math.max(0, baseline.rightToesOffset));
    } else {
      const p = restFkPos.get(fb);
      // In canonical rest pose, mesh sole sits at Y = 0, so joint Y above floor is its sole offset
      const clearance = p ? Math.max(0, Math.min(0.18, p.y)) : 0;
      footSoleOffset.set(fb, clearance);
    }
  }

  // Only traverse the lower-body / hips chain needed for foot FK (huge speedup vs full 55-bone FK)
  const neededSet = new Set<VrmHumanBoneName>(['hips']);
  for (const fb of activeFootBones) {
    let cur: VrmHumanBoneName | null = fb;
    let guard = 0;
    while (cur && guard < 16) {
      neededSet.add(cur);
      cur = boneMap.get(cur)?.parentVrmBone ?? null;
      guard++;
    }
  }
  const fkBones = bones.filter((b) => neededSet.has(b.vrmBone));
  const fkOffsets = new Map<VrmHumanBoneName, [number, number, number]>();
  for (const b of fkBones) {
    fkOffsets.set(b.vrmBone, getEffectiveBoneLocalOffset(b, limbScaleFactor, targetVrmHints));
  }

  // Reusable scratch objects (zero per-frame heap allocations)
  const worldPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  const worldRot = new Map<VrmHumanBoneName, THREE.Quaternion>();
  for (const b of fkBones) {
    worldPos.set(b.vrmBone, new THREE.Vector3());
    worldRot.set(b.vrmBone, new THREE.Quaternion());
  }
  const qLocal = new THREE.Quaternion();
  const vOff = new THREE.Vector3();

  const leftRefBone: VrmHumanBoneName | null = boneMap.has('leftFoot')
    ? 'leftFoot'
    : boneMap.has('leftToes')
      ? 'leftToes'
      : null;
  const rightRefBone: VrmHumanBoneName | null = boneMap.has('rightFoot')
    ? 'rightFoot'
    : boneMap.has('rightToes')
      ? 'rightToes'
      : null;

  for (let f = 0; f < frameCount; f++) {
    const o3 = f * 3;
    const o4 = f * 4;

    for (let bi = 0; bi < fkBones.length; bi++) {
      const b = fkBones[bi];
      const quats = boneRotations.get(b.vrmBone);
      if (quats && quats.length >= o4 + 4) {
        qLocal.set(quats[o4], quats[o4 + 1], quats[o4 + 2], quats[o4 + 3]).normalize();
      } else {
        qLocal.identity();
      }

      const wp = worldPos.get(b.vrmBone)!;
      const wr = worldRot.get(b.vrmBone)!;

      if (b.vrmBone === 'hips' || !b.parentVrmBone) {
        wp.set(hipsPositions[o3], hipsPositions[o3 + 1], hipsPositions[o3 + 2]);
        wr.copy(qLocal);
      } else {
        const pPos = worldPos.get(b.parentVrmBone)!;
        const pRot = worldRot.get(b.parentVrmBone)!;
        const off = fkOffsets.get(b.vrmBone)!;
        vOff.set(off[0], off[1], off[2]).applyQuaternion(pRot).add(pPos);
        wp.copy(vOff);
        wr.copy(pRot).multiply(qLocal);
      }
    }

    let minY = Infinity;
    let lMin = Infinity;
    let rMin = Infinity;

    for (let fi = 0; fi < activeFootBones.length; fi++) {
      const fb = activeFootBones[fi];
      const wp = worldPos.get(fb);
      if (!wp) continue;
      const soleY = wp.y - (footSoleOffset.get(fb) ?? 0);
      if (soleY < minY) minY = soleY;
      if ((fb === 'leftFoot' || fb === 'leftToes') && soleY < lMin) lMin = soleY;
      if ((fb === 'rightFoot' || fb === 'rightToes') && soleY < rMin) rMin = soleY;
    }

    minSoleY[f] = Number.isFinite(minY) ? minY : 0;
    leftSoleY[f] = Number.isFinite(lMin) ? lMin : minSoleY[f];
    rightSoleY[f] = Number.isFinite(rMin) ? rMin : minSoleY[f];

    if (leftRefBone) {
      const lp = worldPos.get(leftRefBone)!;
      leftFootXZ[f * 2] = lp.x;
      leftFootXZ[f * 2 + 1] = lp.z;
    }
    if (rightRefBone) {
      const rp = worldPos.get(rightRefBone)!;
      rightFootXZ[f * 2] = rp.x;
      rightFootXZ[f * 2 + 1] = rp.z;
    }
  }

  return {
    minSoleY,
    leftSoleY,
    rightSoleY,
    leftFootXZ,
    rightFootXZ,
    hasLeft,
    hasRight,
    activeFootBones,
  };
}

/**
 * Fits a robust Theil-Sen linear trend `y(t) = intercept + slope * t` through
 * per-segment low-percentile stance floor heights so jumps cannot corrupt drift removal.
 */
function fitRobustFloorTrend(
  times: Float32Array,
  minSoleY: Float32Array,
): { intercept: number; slope: number; constantFloor: number } {
  const n = times.length;
  const allVals = Array.from(minSoleY);
  const constantFloor = percentile(allVals, 0.1);

  if (n < 12) {
    return { intercept: constantFloor, slope: 0, constantFloor };
  }

  const segCount = Math.max(3, Math.min(12, Math.floor(n / 12)));
  const ptsT: number[] = [];
  const ptsY: number[] = [];

  for (let s = 0; s < segCount; s++) {
    const i0 = Math.floor((s * n) / segCount);
    const i1 = Math.floor(((s + 1) * n) / segCount);
    if (i1 - i0 < 2) continue;
    const segVals: number[] = [];
    for (let i = i0; i < i1; i++) segVals.push(minSoleY[i]);
    const yLow = percentile(segVals, 0.1);
    const tMid = 0.5 * (times[i0] + times[i1 - 1]);
    ptsT.push(tMid);
    ptsY.push(yLow);
  }

  if (ptsT.length < 3) {
    return { intercept: constantFloor, slope: 0, constantFloor };
  }

  const slopes: number[] = [];
  for (let i = 0; i < ptsT.length; i++) {
    for (let j = i + 1; j < ptsT.length; j++) {
      const dt = ptsT[j] - ptsT[i];
      if (dt > 1e-4) {
        slopes.push((ptsY[j] - ptsY[i]) / dt);
      }
    }
  }
  const slope = slopes.length > 0 ? percentile(slopes, 0.5) : 0;

  const intercepts: number[] = [];
  for (let i = 0; i < ptsT.length; i++) {
    intercepts.push(ptsY[i] - slope * ptsT[i]);
  }
  const intercept = percentile(intercepts, 0.5);

  return { intercept, slope, constantFloor };
}

/**
 * Applies avatar-aware grounding (`off` | `clamp` | `ground`), optional linear drift removal,
 * fine foot offset (mm), and optional stance anti-skate damping onto `hipsPositions` in place.
 */
export function applyAvatarGrounding(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  grounding: GroundingConfig,
  targetVrmHints?: TargetVrmRetargetHints | null,
): GroundingResult {
  const frameCount = times.length;
  const footOffsetM = grounding.footOffsetMm / 1000;

  if (frameCount === 0) {
    return { maxLiftY: 0, groundingOffsetY: 0, driftRemovedY: 0 };
  }

  if (grounding.mode === 'off') {
    if (Math.abs(footOffsetM) > 1e-5) {
      for (let f = 0; f < frameCount; f++) {
        hipsPositions[f * 3 + 1] += footOffsetM;
      }
    }
    return {
      maxLiftY: 0,
      groundingOffsetY: Math.round(footOffsetM * 10000) / 10000,
      driftRemovedY: 0,
    };
  }

  const fk = evaluateFootSoleTrajectory(
    bones,
    boneRotations,
    hipsPositions,
    frameCount,
    limbScaleFactor,
    targetVrmHints,
  );
  if (fk.activeFootBones.length === 0) {
    return { maxLiftY: 0, groundingOffsetY: 0, driftRemovedY: 0 };
  }

  let maxLiftY = 0;
  let groundingOffsetY = 0;
  let driftRemovedY = 0;

  if (grounding.mode === 'clamp') {
    for (let f = 0; f < frameCount; f++) {
      let delta = footOffsetM;
      const sole = fk.minSoleY[f] + footOffsetM;
      if (sole < 0) {
        const lift = -sole;
        delta += lift;
        if (lift > maxLiftY) maxLiftY = lift;
      }
      hipsPositions[f * 3 + 1] += delta;
    }
    groundingOffsetY = footOffsetM + maxLiftY;
  } else {
    // Full 'ground' mode: remove static float/sink AND optional linear drift while preserving real jumps
    const duration = times[frameCount - 1] - times[0];
    const trend = fitRobustFloorTrend(times, fk.minSoleY);

    if (grounding.removeDrift && duration > 0.1) {
      let sumOffset = 0;
      for (let f = 0; f < frameCount; f++) {
        const floorEst = trend.intercept + trend.slope * times[f];
        const shift = -floorEst + footOffsetM;
        hipsPositions[f * 3 + 1] += shift;
        sumOffset += shift;
      }
      groundingOffsetY = sumOffset / frameCount;
      driftRemovedY = Math.abs(trend.slope * duration);
    } else {
      const shift = -trend.constantFloor + footOffsetM;
      for (let f = 0; f < frameCount; f++) {
        hipsPositions[f * 3 + 1] += shift;
      }
      groundingOffsetY = shift;
    }

    // Residual penetration clamp so slight dips below floor never clip through Y = 0
    for (let f = 0; f < frameCount; f++) {
      const floorEst =
        grounding.removeDrift && duration > 0.1
          ? trend.intercept + trend.slope * times[f]
          : trend.constantFloor;
      const adjustedSole = fk.minSoleY[f] - floorEst + footOffsetM;
      if (adjustedSole < -0.001) {
        const lift = -adjustedSole;
        hipsPositions[f * 3 + 1] += lift;
        if (lift > maxLiftY) maxLiftY = lift;
      }
    }
  }

  // Optional horizontal stance anti-skate damping
  if (grounding.antiSkate > 1e-3 && frameCount >= 4) {
    const postFk = evaluateFootSoleTrajectory(
      bones,
      boneRotations,
      hipsPositions,
      frameCount,
      limbScaleFactor,
      targetVrmHints,
    );
    const strength = Math.max(0, Math.min(1, grounding.antiSkate));
    const corrX = new Float32Array(frameCount);
    const corrZ = new Float32Array(frameCount);
    const weightSum = new Float32Array(frameCount);

    const accumulateFootStance = (soleY: Float32Array, xz: Float32Array, available: boolean) => {
      if (!available) return;
      const planted = new Uint8Array(frameCount);
      for (let f = 0; f < frameCount; f++) {
        if (soleY[f] > 0.04) continue;
        // Check horizontal foot speed against neighbors
        const fPrev = Math.max(0, f - 1);
        const fNext = Math.min(frameCount - 1, f + 1);
        const dt = Math.max(1e-3, times[fNext] - times[fPrev]);
        const dx = xz[fNext * 2] - xz[fPrev * 2];
        const dz = xz[fNext * 2 + 1] - xz[fPrev * 2 + 1];
        const speed = Math.hypot(dx, dz) / dt;
        if (speed < 0.55) {
          planted[f] = 1;
        }
      }

      let f = 0;
      while (f < frameCount) {
        if (!planted[f]) {
          f++;
          continue;
        }
        const start = f;
        while (f < frameCount && planted[f]) f++;
        const end = f - 1;
        const len = end - start + 1;
        if (len < 3) continue;

        let anchorX = 0;
        let anchorZ = 0;
        for (let k = start; k <= end; k++) {
          anchorX += xz[k * 2];
          anchorZ += xz[k * 2 + 1];
        }
        anchorX /= len;
        anchorZ /= len;

        const ramp = Math.min(3, Math.floor(len / 2));
        for (let k = start; k <= end; k++) {
          let env = 1;
          if (ramp > 0) {
            const dIn = k - start;
            const dOut = end - k;
            if (dIn < ramp) env = Math.min(env, (dIn + 1) / (ramp + 1));
            if (dOut < ramp) env = Math.min(env, (dOut + 1) / (ramp + 1));
          }
          const dx = anchorX - xz[k * 2];
          const dz = anchorZ - xz[k * 2 + 1];
          // Cap per-frame anti-skate pull to 6cm to prevent snapping on wide steps
          const dist = Math.hypot(dx, dz);
          const cap = dist > 0.06 ? 0.06 / dist : 1;
          corrX[k] += dx * cap * env;
          corrZ[k] += dz * cap * env;
          weightSum[k] += env;
        }
      }
    };

    accumulateFootStance(postFk.leftSoleY, postFk.leftFootXZ, postFk.hasLeft);
    accumulateFootStance(postFk.rightSoleY, postFk.rightFootXZ, postFk.hasRight);

    // Smooth anti-skate hips XZ shifts [0.25, 0.5, 0.25] twice so stance transitions never buzz
    const applyCorrX = new Float32Array(frameCount);
    const applyCorrZ = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      if (weightSum[f] > 1e-4) {
        const inv = strength / Math.max(1, weightSum[f]);
        applyCorrX[f] = corrX[f] * inv;
        applyCorrZ[f] = corrZ[f] * inv;
      }
    }
    const tmpX = new Float32Array(frameCount);
    const tmpZ = new Float32Array(frameCount);
    for (let pass = 0; pass < 2; pass++) {
      for (let f = 0; f < frameCount; f++) {
        const f0 = Math.max(0, f - 1);
        const f1 = Math.min(frameCount - 1, f + 1);
        tmpX[f] = 0.25 * applyCorrX[f0] + 0.5 * applyCorrX[f] + 0.25 * applyCorrX[f1];
        tmpZ[f] = 0.25 * applyCorrZ[f0] + 0.5 * applyCorrZ[f] + 0.25 * applyCorrZ[f1];
      }
      applyCorrX.set(tmpX);
      applyCorrZ.set(tmpZ);
    }

    for (let f = 0; f < frameCount; f++) {
      hipsPositions[f * 3] += applyCorrX[f];
      hipsPositions[f * 3 + 2] += applyCorrZ[f];
    }
  }

  return {
    maxLiftY: Math.round(maxLiftY * 10000) / 10000,
    groundingOffsetY: Math.round(groundingOffsetY * 10000) / 10000,
    driftRemovedY: Math.round(driftRemovedY * 10000) / 10000,
  };
}
