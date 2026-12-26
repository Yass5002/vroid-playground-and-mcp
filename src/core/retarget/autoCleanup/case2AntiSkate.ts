import * as THREE from 'three';
import { solveTwoBoneIkWorld, type TwoBoneIkOutput } from '../ikSolver';
import { enforceQuaternionContinuity } from '../postProcess';
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import { createCleanupFkRig, evaluateCleanupFkFrame, round } from './skeletonFk';

const KNEE_POLE = new THREE.Vector3(0, 0, 1);
const ELBOW_POLE = new THREE.Vector3(0, 0, -1);
const WORLD_FWD = new THREE.Vector3(0, 0, 1);

const CONTACT_HEIGHT_THRESHOLD_M = 0.035;
const SLIDE_MAX_SPEED_MPS = 0.42;
const MIN_SKATE_SPEED_MPS = 0.035;
const MIN_CONTACT_FRAMES = 3;

const ALGORITHM =
  'Kovar, Gleicher & Schreiner (2002) SCA Footskate Cleanup; Tolani, Goswami & Badler (2000) Analytical 2-Bone IK';
const LICENSE = 'Published academic papers (unencumbered)';
const CAVEAT =
  'Simultaneous 4-limb locking when root distance exceeds limb reach cannot satisfy every anchor without moving the hips; infeasible frames are clamped to max reach and logged as unresolved.';

interface LimbSpec {
  label: string;
  kind: 'foot' | 'hand';
  upper: VrmHumanBoneName;
  lower: VrmHumanBoneName;
  end: VrmHumanBoneName;
  poleLocal: THREE.Vector3;
}

const LIMB_SPECS: readonly LimbSpec[] = [
  { label: 'leftFoot', kind: 'foot', upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', poleLocal: KNEE_POLE },
  { label: 'rightFoot', kind: 'foot', upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', poleLocal: KNEE_POLE },
  { label: 'leftHand', kind: 'hand', upper: 'leftUpperArm', lower: 'leftLowerArm', end: 'leftHand', poleLocal: ELBOW_POLE },
  { label: 'rightHand', kind: 'hand', upper: 'rightUpperArm', lower: 'rightLowerArm', end: 'rightHand', poleLocal: ELBOW_POLE },
];

interface ContactInterval {
  limb: LimbSpec;
  start: number;
  end: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  preSlideSpeedMps: number;
}

function readLocalQ(
  rotMap: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  f: number,
  out: THREE.Quaternion,
): THREE.Quaternion {
  const arr = rotMap.get(bone);
  if (!arr) return out.identity();
  const o = f * 4;
  return out.set(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]).normalize();
}

function writeLocalQ(
  rotMap: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  f: number,
  q: THREE.Quaternion,
  w: number,
  scratch: THREE.Quaternion,
): void {
  const arr = rotMap.get(bone);
  if (!arr || w <= 1e-4) return;
  const o = f * 4;
  scratch.set(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]).normalize();
  if (scratch.dot(q) < 0) {
    scratch.slerp(new THREE.Quaternion(-q.x, -q.y, -q.z, -q.w), w).normalize();
  } else {
    scratch.slerp(q, w).normalize();
  }
  arr[o] = scratch.x;
  arr[o + 1] = scratch.y;
  arr[o + 2] = scratch.z;
  arr[o + 3] = scratch.w;
}

/**
 * Case 2: Planted Feet & Hands Do Not Slide.
 * Segments sustained floor-contact windows (>= 3 frames, height < 3.5 cm, speed < 0.42 m/s),
 * locks stationary anchors, and solves analytical 2-bone IK with smooth ease-in/out transitions.
 */
export function runCase2AntiSkate(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): AutoCleanupCaseReport {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];

  if (n < MIN_CONTACT_FRAMES) {
    return {
      id: 'case2',
      order: 3,
      title: 'Planted Feet & Hands Anti-Skate',
      status: 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: 'Clip too short for contact segmentation',
      fixed: 'None',
      unresolved: 'None',
      metrics: { intervalsLocked: 0, unreachableFrames: 0 },
      issues,
      caveat: CAVEAT,
    };
  }

  const fk = createCleanupFkRig(bones, limbScaleFactor, targetVrmHints);
  const activeLimbs = LIMB_SPECS.filter(
    (s) => fk.hasBone(s.upper) && fk.hasBone(s.lower) && fk.hasBone(s.end),
  );

  // Sample limb end-effector world trajectories once
  const limbPos = new Map<string, Float32Array>();
  const limbSoleOff = new Map<string, number>();
  for (const limb of activeLimbs) {
    limbPos.set(limb.label, new Float32Array(n * 3));
    const off =
      limb.kind === 'foot'
        ? (fk.soleOffset.get(limb.end) ?? 0)
        : (targetVrmHints?.geometryProfile?.capsules[limb.end]?.radius ?? 0.02) * 0.65;
    limbSoleOff.set(limb.label, off);
  }

  for (let f = 0; f < n; f++) {
    evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
    for (const limb of activeLimbs) {
      const wp = fk.worldPos.get(limb.end)!;
      const arr = limbPos.get(limb.label)!;
      arr[f * 3] = wp.x;
      arr[f * 3 + 1] = wp.y;
      arr[f * 3 + 2] = wp.z;
    }
  }

  // Segment contact windows that actually exhibit sliding (> MIN_SKATE_SPEED_MPS)
  const intervals: ContactInterval[] = [];
  let maxPreSpeed = 0;

  for (const limb of activeLimbs) {
    const arr = limbPos.get(limb.label)!;
    const soleOff = limbSoleOff.get(limb.label)!;
    const nearFloor = new Uint8Array(n);

    for (let f = 0; f < n; f++) {
      const clearance = arr[f * 3 + 1] - soleOff;
      if (clearance > CONTACT_HEIGHT_THRESHOLD_M || clearance < -0.05) continue;
      const f0 = Math.max(0, f - 1);
      const f1 = Math.min(n - 1, f + 1);
      const dt = Math.max(1e-3, times[f1] - times[f0]);
      const speed = Math.hypot(
        arr[f1 * 3] - arr[f0 * 3],
        arr[f1 * 3 + 2] - arr[f0 * 3 + 2],
      ) / dt;
      if (speed < SLIDE_MAX_SPEED_MPS) {
        nearFloor[f] = 1;
      }
    }

    let f = 0;
    while (f < n) {
      if (!nearFloor[f]) {
        f++;
        continue;
      }
      const start = f;
      while (f < n && nearFloor[f]) f++;
      const end = f - 1;
      const len = end - start + 1;
      if (len < MIN_CONTACT_FRAMES) continue;

      let sumX = 0;
      let sumZ = 0;
      let speedSum = 0;
      let speedCount = 0;
      for (let k = start; k <= end; k++) {
        sumX += arr[k * 3];
        sumZ += arr[k * 3 + 2];
        if (k > start) {
          const dt = Math.max(1e-3, times[k] - times[k - 1]);
          const spd = Math.hypot(
            arr[k * 3] - arr[(k - 1) * 3],
            arr[k * 3 + 2] - arr[(k - 1) * 3 + 2],
          ) / dt;
          speedSum += spd;
          speedCount++;
        }
      }
      const meanSpeed = speedCount > 0 ? speedSum / speedCount : 0;
      if (meanSpeed > maxPreSpeed) maxPreSpeed = meanSpeed;
      if (meanSpeed < MIN_SKATE_SPEED_MPS) continue; // Already planted cleanly

      intervals.push({
        limb,
        start,
        end,
        anchorX: sumX / len,
        anchorY: soleOff,
        anchorZ: sumZ / len,
        preSlideSpeedMps: meanSpeed,
      });
    }
  }

  if (intervals.length === 0) {
    return {
      id: 'case2',
      order: 3,
      title: 'Planted Feet & Hands Anti-Skate',
      status: 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: `No sliding contacts detected (peak contact speed ${round(maxPreSpeed, 2)} m/s)`,
      fixed: 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        intervalsLocked: 0,
        maxPreSlideSpeedMps: round(maxPreSpeed, 3),
        unreachableFrames: 0,
      },
      issues,
      caveat: CAVEAT,
    };
  }

  // Apply analytical 2-bone IK anchor locking with smooth ease-in/out ramps
  const ikOut: TwoBoneIkOutput = {
    upperLocalQuat: new THREE.Quaternion(),
    lowerLocalQuat: new THREE.Quaternion(),
    upperWorldQuat: new THREE.Quaternion(),
    lowerWorldQuat: new THREE.Quaternion(),
    solvedMidPos: new THREE.Vector3(),
    solvedEndPos: new THREE.Vector3(),
    reachable: true,
  };
  const qUpperFk = new THREE.Quaternion();
  const qLowerFk = new THREE.Quaternion();
  const qScratch = new THREE.Quaternion();
  const vTarget = new THREE.Vector3();
  const vPole = new THREE.Vector3();
  const modifiedBones = new Set<VrmHumanBoneName>();

  let unreachableFrames = 0;
  let firstUnreachable: { timeSec: number; limb: VrmHumanBoneName } | null = null;
  let maxResidualErrorM = 0;

  for (const iv of intervals) {
    const len = iv.end - iv.start + 1;
    const ramp = Math.min(3, Math.floor(len / 3));

    for (let f = iv.start; f <= iv.end; f++) {
      let w = 1;
      if (ramp > 0) {
        const dIn = f - iv.start;
        const dOut = iv.end - f;
        if (dIn < ramp) {
          const u = (dIn + 1) / (ramp + 1);
          w = Math.min(w, u * u * (3 - 2 * u));
        }
        if (dOut < ramp) {
          const u = (dOut + 1) / (ramp + 1);
          w = Math.min(w, u * u * (3 - 2 * u));
        }
      }

      evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
      const upperPos = fk.worldPos.get(iv.limb.upper)!;
      const midPos = fk.worldPos.get(iv.limb.lower)!;
      const endPos = fk.worldPos.get(iv.limb.end)!;
      const parentName = fk.parentOf.get(iv.limb.upper);
      const parentWorldQuat = parentName ? fk.worldQuat.get(parentName)! : new THREE.Quaternion();
      const hipsWorldQuat = fk.worldQuat.get('hips') ?? new THREE.Quaternion();

      vTarget.set(iv.anchorX, Math.max(iv.anchorY, endPos.y), iv.anchorZ);
      // Cap target pull to 10cm to avoid snapping intentional drag transitions
      const pullDist = Math.hypot(vTarget.x - endPos.x, vTarget.z - endPos.z);
      if (pullDist > 0.1) {
        const s = 0.1 / pullDist;
        vTarget.x = endPos.x + (vTarget.x - endPos.x) * s;
        vTarget.z = endPos.z + (vTarget.z - endPos.z) * s;
      }

      if (iv.limb.kind === 'foot') {
        vPole.copy(WORLD_FWD).applyQuaternion(hipsWorldQuat);
        vPole.y = Math.max(-0.25, Math.min(0.25, vPole.y));
        if (vPole.lengthSq() < 1e-5) vPole.set(0, 0, 1);
        vPole.normalize();
      } else {
        vPole.set(0, -0.35, -1).applyQuaternion(hipsWorldQuat).normalize();
      }

      readLocalQ(boneRotations, iv.limb.upper, f, qUpperFk);
      readLocalQ(boneRotations, iv.limb.lower, f, qLowerFk);

      const solved = solveTwoBoneIkWorld(
        {
          parentWorldQuat,
          upperWorldPos: upperPos,
          midWorldPos: midPos,
          endWorldPos: endPos,
          upperWorldQuat: fk.worldQuat.get(iv.limb.upper)!,
          lowerWorldQuat: fk.worldQuat.get(iv.limb.lower)!,
          upperLocalQuatFk: qUpperFk,
          lowerLocalQuatFk: qLowerFk,
          midLocalRestOffset: fk.localOffset.get(iv.limb.lower)!,
          endLocalRestOffset: fk.localOffset.get(iv.limb.end)!,
          targetWorldPos: vTarget,
          poleHintWorldDir: vPole,
          boneLocalPoleAxis: iv.limb.poleLocal,
        },
        ikOut,
      );

      if (!solved) continue;
      if (!ikOut.reachable) {
        unreachableFrames++;
        const err = ikOut.solvedEndPos.distanceTo(vTarget);
        if (err > maxResidualErrorM) maxResidualErrorM = err;
        if (!firstUnreachable) {
          firstUnreachable = { timeSec: round(times[f], 3), limb: iv.limb.end };
        }
      }

      writeLocalQ(boneRotations, iv.limb.upper, f, ikOut.upperLocalQuat, w, qScratch);
      writeLocalQ(boneRotations, iv.limb.lower, f, ikOut.lowerLocalQuat, w, qScratch);
      modifiedBones.add(iv.limb.upper);
      modifiedBones.add(iv.limb.lower);
    }

    issues.push({
      timeSec: round(times[iv.start], 3),
      endTimeSec: round(times[iv.end], 3),
      bone: iv.limb.end,
      severity: 'info',
      message: `Locked ${iv.limb.label} (${len} frames, ${round(iv.preSlideSpeedMps, 2)} m/s slide).`,
    });
  }

  for (const b of modifiedBones) {
    const arr = boneRotations.get(b);
    if (arr) enforceQuaternionContinuity(arr, n);
  }

  if (firstUnreachable) {
    issues.push({
      timeSec: firstUnreachable.timeSec,
      bone: firstUnreachable.limb,
      severity: 'warn',
      message: `${unreachableFrames} anchor frame(s) exceeded max limb reach (clamped, residual ${round(maxResidualErrorM * 100, 1)} cm).`,
    });
  }

  const footIntervals = intervals.filter((iv) => iv.limb.kind === 'foot').length;
  const handIntervals = intervals.filter((iv) => iv.limb.kind === 'hand').length;

  return {
    id: 'case2',
    order: 3,
    title: 'Planted Feet & Hands Anti-Skate',
    status: unreachableFrames > 0 ? 'unresolved' : 'fixed',
    algorithmSource: ALGORITHM,
    licenseNote: LICENSE,
    found: `${intervals.length} sliding contact window(s) (peak ${round(maxPreSpeed, 2)} m/s)`,
    fixed: `Locked ${footIntervals} foot and ${handIntervals} hand plant(s) via 2-bone IK`,
    unresolved:
      unreachableFrames > 0
        ? `${unreachableFrames} frame(s) exceeded max limb reach (residual ${round(maxResidualErrorM * 100, 1)} cm)`
        : 'None',
    metrics: {
      intervalsLocked: intervals.length,
      footIntervals,
      handIntervals,
      maxPreSlideSpeedMps: round(maxPreSpeed, 3),
      unreachableFrames,
      maxResidualErrorCm: round(maxResidualErrorM * 100, 2),
    },
    issues,
    caveat: CAVEAT,
  };
}
