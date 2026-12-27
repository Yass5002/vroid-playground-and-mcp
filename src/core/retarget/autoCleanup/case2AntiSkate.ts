/**
 * Case 2: Planted Feet & Hands Anti-Skate (Footskate Cleanup).
 *
 * Implements:
 *  - Ikemoto, Arikan & Forsyth (2006) dual-threshold hysteresis contact segmentation
 *    using the exact oriented foot contact hull (with 1-frame gap bridging & short-blip pruning).
 *  - Kovar, Gleicher & Schreiner (2002) SCA *Footskate Cleanup for Motion Capture Editing*:
 *    root reachability sphere projection (§4.3), world-space ankle orientation preservation (§4.2),
 *    and outside-window cubic Hermite displacement blend-off `α(t) = 2t³ - 3t² + 1` (§4.4–4.5).
 *  - Tolani, Goswami & Badler (2000) / Kallmann (2008) swivel- and twist-preserving 2-bone IK
 *    (exact identity at zero displacement, zero pole flips or shin/forearm twist wipes).
 */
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
import {
  createCleanupFkRig,
  evaluateCleanupFkFrame,
  evaluateFootHullMinY,
  round,
} from './skeletonFk';

const KNEE_POLE = new THREE.Vector3(0, 0, 1);
const ELBOW_POLE = new THREE.Vector3(0, 0, -1);
const WORLD_FWD = new THREE.Vector3(0, 0, 1);

// Ikemoto et al. (2006) dual hysteresis thresholds
const ENTER_HEIGHT_M = 0.025;
const EXIT_HEIGHT_M = 0.048;
const ENTER_SPEED_MPS = 0.28;
const EXIT_SPEED_MPS = 0.45;
const MIN_SKATE_SPEED_MPS = 0.035;
const MIN_CONTACT_FRAMES = 4;

const ALGORITHM =
  'Ikemoto et al. (2006) Hysteresis Contact; Kovar, Gleicher & Schreiner (2002) SCA Footskate Cleanup (Root Reach + Cubic Blend-Off); Tolani (2000) / Kallmann (2008) Swivel-Preserving 2-Bone IK';
const LICENSE = 'Published academic papers (unencumbered)';
const CAVEAT =
  'Simultaneous multi-limb locking beyond leg reach is mitigated by smooth Kovar root-reach lowering; extreme over-stretched anchors are clamped softly and logged.';

interface LimbSpec {
  label: string;
  kind: 'foot' | 'hand';
  side: 'left' | 'right';
  upper: VrmHumanBoneName;
  lower: VrmHumanBoneName;
  end: VrmHumanBoneName;
  poleLocal: THREE.Vector3;
}

const LIMB_SPECS: readonly LimbSpec[] = [
  { label: 'leftFoot', kind: 'foot', side: 'left', upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', poleLocal: KNEE_POLE },
  { label: 'rightFoot', kind: 'foot', side: 'right', upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', poleLocal: KNEE_POLE },
  { label: 'leftHand', kind: 'hand', side: 'left', upper: 'leftUpperArm', lower: 'leftLowerArm', end: 'leftHand', poleLocal: ELBOW_POLE },
  { label: 'rightHand', kind: 'hand', side: 'right', upper: 'rightUpperArm', lower: 'rightLowerArm', end: 'rightHand', poleLocal: ELBOW_POLE },
];

interface ContactInterval {
  limb: LimbSpec;
  start: number;
  end: number;
  anchorX: number;
  anchorZ: number;
  preSlideSpeedMps: number;
}

/** Kovar et al. (2002) Eq. 3 C¹ cubic Hermite blend-off: 1 at u=0, 0 at u=1, zero slope at both ends. */
function kovarBlendOff(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return 2 * t * t * t - 3 * t * t + 1;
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

function setLocalQ(
  rotMap: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  f: number,
  q: THREE.Quaternion,
): void {
  const arr = rotMap.get(bone);
  if (!arr) return;
  const o = f * 4;
  arr[o] = q.x;
  arr[o + 1] = q.y;
  arr[o + 2] = q.z;
  arr[o + 3] = q.w;
}

/**
 * Applies a quaternion displacement `qDelta` blended by `weight` onto frame `f` of `bone`:
 * `q_out = slerp(I, qDelta, weight) * q_orig`.
 */
function applyQuatDisplacement(
  rotMap: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  f: number,
  qDelta: THREE.Quaternion,
  weight: number,
  qOrig: THREE.Quaternion,
  qStep: THREE.Quaternion,
): void {
  if (weight <= 1e-4) return;
  const arr = rotMap.get(bone);
  if (!arr) return;
  const o = f * 4;
  qOrig.set(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]).normalize();
  qStep.identity();
  if (qDelta.w < 0) {
    qStep.slerp(new THREE.Quaternion(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w), weight).normalize();
  } else {
    qStep.slerp(qDelta, weight).normalize();
  }
  qOrig.premultiply(qStep).normalize();
  arr[o] = qOrig.x;
  arr[o + 1] = qOrig.y;
  arr[o + 2] = qOrig.z;
  arr[o + 3] = qOrig.w;
}

/**
 * Case 2: Planted Feet & Hands Do Not Slide (Kovar et al. 2002 + Ikemoto et al. 2006).
 */
export function runCase2AntiSkate(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
  targetFloorY = 0,
): { modified: boolean; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];

  if (n < MIN_CONTACT_FRAMES) {
    return {
      modified: false,
      report: {
        id: 'case2',
        order: 5,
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
      },
    };
  }

  const fk = createCleanupFkRig(bones, limbScaleFactor, targetVrmHints);
  const activeLimbs = LIMB_SPECS.filter(
    (s) => fk.hasBone(s.upper) && fk.hasBone(s.lower) && fk.hasBone(s.end),
  );

  // Sample limb end-effector world trajectories + exact oriented sole clearance once
  const limbPos = new Map<string, Float32Array>();
  const limbClearance = new Map<string, Float32Array>();
  for (const limb of activeLimbs) {
    limbPos.set(limb.label, new Float32Array(n * 3));
    limbClearance.set(limb.label, new Float32Array(n));
  }

  for (let f = 0; f < n; f++) {
    evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
    for (const limb of activeLimbs) {
      const wp = fk.worldPos.get(limb.end)!;
      const arr = limbPos.get(limb.label)!;
      arr[f * 3] = wp.x;
      arr[f * 3 + 1] = wp.y;
      arr[f * 3 + 2] = wp.z;

      const clr = limbClearance.get(limb.label)!;
      if (limb.kind === 'foot') {
        clr[f] = evaluateFootHullMinY(fk, limb.side) - targetFloorY;
      } else {
        const handR = (targetVrmHints?.geometryProfile?.capsules[limb.end]?.radius ?? 0.02) * 0.65;
        clr[f] = wp.y - handR - targetFloorY;
      }
    }
  }

  // Ikemoto et al. (2006) dual-threshold hysteresis contact segmentation
  const intervals: ContactInterval[] = [];
  let maxPreSpeed = 0;

  for (const limb of activeLimbs) {
    const arr = limbPos.get(limb.label)!;
    const clr = limbClearance.get(limb.label)!;
    const speedArr = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      const f0 = Math.max(0, f - 1);
      const f1 = Math.min(n - 1, f + 1);
      const dt = Math.max(1e-3, times[f1] - times[f0]);
      speedArr[f] =
        Math.hypot(arr[f1 * 3] - arr[f0 * 3], arr[f1 * 3 + 2] - arr[f0 * 3 + 2]) / dt;
    }

    // Hysteresis state machine
    const contact = new Uint8Array(n);
    let inContact = false;
    for (let f = 0; f < n; f++) {
      const h = clr[f];
      const v = speedArr[f];
      if (!inContact) {
        if (h >= -0.05 && h <= ENTER_HEIGHT_M && v <= ENTER_SPEED_MPS) {
          inContact = true;
          contact[f] = 1;
        }
      } else {
        if (h >= -0.06 && h <= EXIT_HEIGHT_M && v <= EXIT_SPEED_MPS) {
          contact[f] = 1;
        } else {
          inContact = false;
        }
      }
    }

    // Morphological 1-2 frame gap bridging so brief sensor flickers don't split a plant
    for (let f = 1; f < n - 1; f++) {
      if (!contact[f] && contact[f - 1] && contact[f + 1]) {
        contact[f] = 1;
      }
    }

    let f = 0;
    while (f < n) {
      if (!contact[f]) {
        f++;
        continue;
      }
      const start = f;
      while (f < n && contact[f]) f++;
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
          const spd =
            Math.hypot(arr[k * 3] - arr[(k - 1) * 3], arr[k * 3 + 2] - arr[(k - 1) * 3 + 2]) / dt;
          speedSum += spd;
          speedCount++;
        }
      }
      const meanSpeed = speedCount > 0 ? speedSum / speedCount : 0;
      if (meanSpeed > maxPreSpeed) maxPreSpeed = meanSpeed;
      if (meanSpeed < MIN_SKATE_SPEED_MPS) continue;

      intervals.push({
        limb,
        start,
        end,
        anchorX: sumX / len,
        anchorZ: sumZ / len,
        preSlideSpeedMps: meanSpeed,
      });
    }
  }

  if (intervals.length === 0) {
    return {
      modified: false,
      report: {
        id: 'case2',
        order: 5,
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
      },
    };
  }

  // Kovar et al. (2002) §4.3: Smooth root reachability lowering if anchored feet slightly exceed leg reach
  const rawRootDrop = new Float32Array(n);
  let anyRootDrop = false;
  for (const iv of intervals) {
    if (iv.limb.kind !== 'foot') continue;
    const l1 = fk.localOffset.get(iv.limb.lower)!.length();
    const l2 = fk.localOffset.get(iv.limb.end)!.length();
    const safeReach = (l1 + l2) * 0.985;

    for (let f = iv.start; f <= iv.end; f++) {
      evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
      const hipPos = fk.worldPos.get(iv.limb.upper)!;
      const endPos = fk.worldPos.get(iv.limb.end)!;
      const dx = iv.anchorX - hipPos.x;
      const dz = iv.anchorZ - hipPos.z;
      const horizSq = dx * dx + dz * dz;
      const dy = hipPos.y - endPos.y;
      const dist = Math.sqrt(horizSq + dy * dy);
      if (dist > safeReach && dy > 0.05) {
        const maxVert = Math.sqrt(
          Math.max(0.01, safeReach * safeReach - Math.min(horizSq, safeReach * safeReach * 0.9)),
        );
        const drop = Math.min(0.08, Math.max(0, dy - maxVert));
        if (drop > rawRootDrop[f]) {
          rawRootDrop[f] = drop;
          anyRootDrop = true;
        }
      }
    }
  }
  if (anyRootDrop) {
    // Smooth root drop with zero-phase 3-pass binomial filter so hips.y never jerks
    const smoothDrop = new Float32Array(rawRootDrop);
    const tmp = new Float32Array(n);
    for (let p = 0; p < 3; p++) {
      for (let f = 0; f < n; f++) {
        const f0 = Math.max(0, f - 1);
        const f1 = Math.min(n - 1, f + 1);
        tmp[f] = 0.25 * smoothDrop[f0] + 0.5 * smoothDrop[f] + 0.25 * smoothDrop[f1];
      }
      smoothDrop.set(tmp);
    }
    for (let f = 0; f < n; f++) {
      hipsPositions[f * 3 + 1] -= smoothDrop[f];
    }
  }

  // Solve swivel-preserving 2-bone IK + ankle world orientation lock + Kovar outside-window cubic blend-off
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
  const qEndWorldFk = new THREE.Quaternion();
  const qLowerInv = new THREE.Quaternion();
  const qEndNewLocal = new THREE.Quaternion();
  const qDeltaStartUpper = new THREE.Quaternion();
  const qDeltaStartLower = new THREE.Quaternion();
  const qDeltaStartEnd = new THREE.Quaternion();
  const qDeltaEndUpper = new THREE.Quaternion();
  const qDeltaEndLower = new THREE.Quaternion();
  const qDeltaEndEnd = new THREE.Quaternion();
  const qScratch1 = new THREE.Quaternion();
  const qScratch2 = new THREE.Quaternion();
  const vTarget = new THREE.Vector3();
  const vPole = new THREE.Vector3();
  const qId = new THREE.Quaternion();
  const modifiedBones = new Set<VrmHumanBoneName>();

  const dur = n >= 2 ? times[n - 1] - times[0] : 0;
  const fps = n >= 2 && dur > 1e-4 ? (n - 1) / dur : 30;
  const blendOutFrames = Math.max(3, Math.min(8, Math.round(fps * 0.14)));

  let unreachableFrames = 0;
  let firstUnreachable: { timeSec: number; limb: VrmHumanBoneName } | null = null;
  let maxResidualErrorM = 0;

  for (const iv of intervals) {
    const len = iv.end - iv.start + 1;
    let hasStartDelta = false;
    let hasEndDelta = false;

    for (let f = iv.start; f <= iv.end; f++) {
      evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
      const upperPos = fk.worldPos.get(iv.limb.upper)!;
      const midPos = fk.worldPos.get(iv.limb.lower)!;
      const endPos = fk.worldPos.get(iv.limb.end)!;
      const parentName = fk.parentOf.get(iv.limb.upper);
      const parentWorldQuat = parentName ? fk.worldQuat.get(parentName)! : qId;
      const hipsWorldQuat = fk.worldQuat.get('hips') ?? qId;
      qEndWorldFk.copy(fk.worldQuat.get(iv.limb.end)!);

      // Compute target Y: lift slightly if oriented sole hull dips below targetFloorY, otherwise preserve height
      let targetY = endPos.y;
      if (iv.limb.kind === 'foot') {
        const hullMinY = evaluateFootHullMinY(fk, iv.limb.side);
        if (hullMinY < targetFloorY) {
          targetY += targetFloorY - hullMinY;
        }
      }

      vTarget.set(iv.anchorX, targetY, iv.anchorZ);
      // Cap target XZ pull to 8 cm so intentional drag steps never hyper-stretch
      const pullDist = Math.hypot(vTarget.x - endPos.x, vTarget.z - endPos.z);
      if (pullDist > 0.08) {
        const s = 0.08 / pullDist;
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
          preserveFkPose: true,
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

      // Kovar §4.2: Counter-rotate ankle/wrist to preserve original world-space foot/hand orientation
      const qEndOrigLocal = readLocalQ(boneRotations, iv.limb.end, f, qScratch1);
      qLowerInv.copy(ikOut.lowerWorldQuat).invert();
      qEndNewLocal.multiplyQuaternions(qLowerInv, qEndWorldFk).normalize();

      // Record exact boundary displacements for Kovar outside-window cubic Hermite blend-off
      if (f === iv.start) {
        qDeltaStartUpper.multiplyQuaternions(ikOut.upperLocalQuat, qUpperFk.clone().invert()).normalize();
        qDeltaStartLower.multiplyQuaternions(ikOut.lowerLocalQuat, qLowerFk.clone().invert()).normalize();
        qDeltaStartEnd.multiplyQuaternions(qEndNewLocal, qEndOrigLocal.clone().invert()).normalize();
        hasStartDelta = true;
      }
      if (f === iv.end) {
        qDeltaEndUpper.multiplyQuaternions(ikOut.upperLocalQuat, qUpperFk.clone().invert()).normalize();
        qDeltaEndLower.multiplyQuaternions(ikOut.lowerLocalQuat, qLowerFk.clone().invert()).normalize();
        qDeltaEndEnd.multiplyQuaternions(qEndNewLocal, qEndOrigLocal.clone().invert()).normalize();
        hasEndDelta = true;
      }

      setLocalQ(boneRotations, iv.limb.upper, f, ikOut.upperLocalQuat);
      setLocalQ(boneRotations, iv.limb.lower, f, ikOut.lowerLocalQuat);
      setLocalQ(boneRotations, iv.limb.end, f, qEndNewLocal);
      modifiedBones.add(iv.limb.upper);
      modifiedBones.add(iv.limb.lower);
      modifiedBones.add(iv.limb.end);
    }

    // Kovar et al. (2002) §4.4–4.5: Cubic Hermite blend-off OUTSIDE [start, end]
    if (hasStartDelta && iv.start > 0) {
      for (let k = 1; k <= blendOutFrames && iv.start - k >= 0; k++) {
        const w = kovarBlendOff(k / (blendOutFrames + 1));
        const f = iv.start - k;
        applyQuatDisplacement(boneRotations, iv.limb.upper, f, qDeltaStartUpper, w, qScratch1, qScratch2);
        applyQuatDisplacement(boneRotations, iv.limb.lower, f, qDeltaStartLower, w, qScratch1, qScratch2);
        applyQuatDisplacement(boneRotations, iv.limb.end, f, qDeltaStartEnd, w, qScratch1, qScratch2);
      }
    }
    if (hasEndDelta && iv.end < n - 1) {
      for (let k = 1; k <= blendOutFrames && iv.end + k < n; k++) {
        const w = kovarBlendOff(k / (blendOutFrames + 1));
        const f = iv.end + k;
        applyQuatDisplacement(boneRotations, iv.limb.upper, f, qDeltaEndUpper, w, qScratch1, qScratch2);
        applyQuatDisplacement(boneRotations, iv.limb.lower, f, qDeltaEndLower, w, qScratch1, qScratch2);
        applyQuatDisplacement(boneRotations, iv.limb.end, f, qDeltaEndEnd, w, qScratch1, qScratch2);
      }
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
    modified: modifiedBones.size > 0 || anyRootDrop,
    report: {
      id: 'case2',
      order: 5,
      title: 'Planted Feet & Hands Anti-Skate',
      status: unreachableFrames > 0 ? 'unresolved' : 'fixed',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: `${intervals.length} sliding contact window(s) (peak ${round(maxPreSpeed, 2)} m/s)`,
      fixed: `Locked ${footIntervals} foot and ${handIntervals} hand plant(s) via swivel-preserving IK + ankle lock`,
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
    },
  };
}
