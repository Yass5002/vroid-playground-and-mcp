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
  percentile,
  round,
} from './skeletonFk';

const FULL_BODY_FLOOR_BONES: readonly VrmHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'head',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
  'leftLowerArm',
  'leftHand',
  'rightLowerArm',
  'rightHand',
] as const;

export type FramePostureKind = 'standing' | 'airborne' | 'floorWork';

export interface FloorPostureAnalysis {
  frameKinds: FramePostureKind[];
  minBodyY: Float32Array;
  minFootSoleY: Float32Array;
  leftFootSoleY: Float32Array;
  rightFootSoleY: Float32Array;
  leftHandY: Float32Array;
  rightHandY: Float32Array;
  standingFrames: number;
  airborneFrames: number;
  floorWorkFrames: number;
}

export interface Case1FloorResult {
  posture: FloorPostureAnalysis;
  driftRemovedM: number;
  maxLiftM: number;
  meanShiftM: number;
  report: AutoCleanupCaseReport;
}

const ALGORITHM =
  'Kovar, Gleicher & Schreiner (2002) SCA Footskate Cleanup; Theil (1950) & Sen (1968) Robust Linear Estimator';
const LICENSE = 'Published academic papers (unencumbered)';
const CAVEAT =
  'Mesh geometry extending far below rigged bones (e.g., exaggerated platform shoes or rigid robes without bone weights) may differ by a few millimeters.';

function getBoneBodyClearance(
  bone: VrmHumanBoneName,
  fk: ReturnType<typeof createCleanupFkRig>,
  targetVrmHints?: TargetVrmRetargetHints | null,
): number {
  const footClearance = fk.soleOffset.get(bone);
  if (footClearance !== undefined) return footClearance;

  const capRadius = targetVrmHints?.geometryProfile?.capsules[bone]?.radius;
  if (capRadius !== undefined && Number.isFinite(capRadius)) {
    return Math.min(0.14, capRadius * 0.65);
  }
  switch (bone) {
    case 'leftLowerLeg':
    case 'rightLowerLeg':
      return 0.03;
    case 'leftHand':
    case 'rightHand':
      return 0.015;
    case 'leftLowerArm':
    case 'rightLowerArm':
      return 0.022;
    case 'head':
      return 0.06;
    case 'hips':
    case 'spine':
    case 'chest':
      return 0.055;
    default:
      return 0.025;
  }
}

/**
 * Evaluates full-body lowest height and classifies every frame as
 * `standing`, `airborne` (jump arc), or `floorWork` (lying down, crawling, kneeling).
 */
export function evaluateFullBodyFloorPosture(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  restHipsHeight: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): FloorPostureAnalysis {
  const n = times.length;
  const fk = createCleanupFkRig(bones, limbScaleFactor, targetVrmHints);
  const activeBodyBones = FULL_BODY_FLOOR_BONES.filter((b) => fk.hasBone(b));
  const footBones = (['leftFoot', 'rightFoot', 'leftToes', 'rightToes'] as const).filter((b) =>
    fk.hasBone(b),
  );
  const clearanceMap = new Map<VrmHumanBoneName, number>();
  for (const b of activeBodyBones) {
    clearanceMap.set(b, getBoneBodyClearance(b, fk, targetVrmHints));
  }

  const minBodyY = new Float32Array(n);
  const minFootSoleY = new Float32Array(n);
  const leftFootSoleY = new Float32Array(n);
  const rightFootSoleY = new Float32Array(n);
  const leftHandY = new Float32Array(n);
  const rightHandY = new Float32Array(n);
  const hipsYArr = new Float32Array(n);

  for (let f = 0; f < n; f++) {
    evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
    let bodyMin = Infinity;
    let footMin = Infinity;
    let lFootMin = Infinity;
    let rFootMin = Infinity;

    for (let i = 0; i < activeBodyBones.length; i++) {
      const b = activeBodyBones[i];
      const wp = fk.worldPos.get(b);
      if (!wp) continue;
      const y = wp.y - (clearanceMap.get(b) ?? 0);
      if (y < bodyMin) bodyMin = y;
    }

    for (let i = 0; i < footBones.length; i++) {
      const fb = footBones[i];
      const wp = fk.worldPos.get(fb);
      if (!wp) continue;
      const y = wp.y - (fk.soleOffset.get(fb) ?? 0);
      if (y < footMin) footMin = y;
      if ((fb === 'leftFoot' || fb === 'leftToes') && y < lFootMin) lFootMin = y;
      if ((fb === 'rightFoot' || fb === 'rightToes') && y < rFootMin) rFootMin = y;
    }

    const lh = fk.worldPos.get('leftHand');
    const rh = fk.worldPos.get('rightHand');
    leftHandY[f] = lh ? lh.y - (clearanceMap.get('leftHand') ?? 0.015) : Infinity;
    rightHandY[f] = rh ? rh.y - (clearanceMap.get('rightHand') ?? 0.015) : Infinity;

    const hp = fk.worldPos.get('hips');
    hipsYArr[f] = hp ? hp.y : restHipsHeight;

    minBodyY[f] = Number.isFinite(bodyMin) ? bodyMin : 0;
    minFootSoleY[f] = Number.isFinite(footMin) ? footMin : minBodyY[f];
    leftFootSoleY[f] = Number.isFinite(lFootMin) ? lFootMin : minFootSoleY[f];
    rightFootSoleY[f] = Number.isFinite(rFootMin) ? rFootMin : minFootSoleY[f];
  }

  // Classify each frame relative to the clip's own stance baseline (low 12th percentile)
  const baseline = n > 0 ? percentile(Array.from(minBodyY), 0.12) : 0;
  const safeHipsRef = Math.max(0.4, restHipsHeight);
  const rawKinds: FramePostureKind[] = new Array(n);

  for (let f = 0; f < n; f++) {
    const lowHips = hipsYArr[f] - baseline < safeHipsRef * 0.62;
    const kneeOrHandLow =
      Math.min(leftHandY[f], rightHandY[f]) - baseline < 0.14 ||
      minBodyY[f] < minFootSoleY[f] - 0.035;
    if (lowHips && kneeOrHandLow) {
      rawKinds[f] = 'floorWork';
    } else if (minBodyY[f] - baseline > 0.055) {
      rawKinds[f] = 'airborne';
    } else {
      rawKinds[f] = 'standing';
    }
  }

  // Short-arc verification: genuine airborne jump arcs are brief (< 1.8s) or have clear vertical rise & drop.
  // If > 75% of frames are "airborne", that means the whole clip is floating, not jumping!
  const frameKinds: FramePostureKind[] = rawKinds.slice();
  const airborneCandidate = frameKinds.filter((k) => k === 'airborne').length;
  if (n >= 6 && airborneCandidate > n * 0.72) {
    for (let f = 0; f < n; f++) {
      if (frameKinds[f] === 'airborne') frameKinds[f] = 'standing';
    }
  } else {
    // Also reclassify airborne spans at very start/end that stay flat (floating start/end) vs parabolic rise
    let i = 0;
    while (i < n) {
      if (frameKinds[i] !== 'airborne') {
        i++;
        continue;
      }
      const start = i;
      while (i < n && frameKinds[i] === 'airborne') i++;
      const end = i - 1;
      const spanSec = times[end] - times[start];
      const touchesGroundBefore = start > 0 && frameKinds[start - 1] !== 'airborne';
      const touchesGroundAfter = end < n - 1 && frameKinds[end + 1] !== 'airborne';
      if (spanSec > 2.2 || (!touchesGroundBefore && !touchesGroundAfter)) {
        for (let k = start; k <= end; k++) frameKinds[k] = 'standing';
      }
    }
  }

  let standingFrames = 0;
  let airborneFrames = 0;
  let floorWorkFrames = 0;
  for (let f = 0; f < n; f++) {
    if (frameKinds[f] === 'airborne') airborneFrames++;
    else if (frameKinds[f] === 'floorWork') floorWorkFrames++;
    else standingFrames++;
  }

  return {
    frameKinds,
    minBodyY,
    minFootSoleY,
    leftFootSoleY,
    rightFootSoleY,
    leftHandY,
    rightHandY,
    standingFrames,
    airborneFrames,
    floorWorkFrames,
  };
}

function fitTheilSenFloorTrend(
  times: Float32Array,
  minY: Float32Array,
  frameKinds: readonly FramePostureKind[],
): { intercept: number; slope: number; constantFloor: number; usedCount: number } {
  const n = times.length;
  const contactTimes: number[] = [];
  const contactYs: number[] = [];
  for (let f = 0; f < n; f++) {
    if (frameKinds[f] !== 'airborne') {
      contactTimes.push(times[f]);
      contactYs.push(minY[f]);
    }
  }
  const sourceY = contactYs.length >= 4 ? contactYs : Array.from(minY);
  const sourceT = contactYs.length >= 4 ? contactTimes : Array.from(times);
  const constantFloor = percentile(sourceY, 0.1);

  if (sourceY.length < 12) {
    return { intercept: constantFloor, slope: 0, constantFloor, usedCount: sourceY.length };
  }

  const segCount = Math.max(3, Math.min(12, Math.floor(sourceY.length / 10)));
  const ptsT: number[] = [];
  const ptsY: number[] = [];
  for (let s = 0; s < segCount; s++) {
    const i0 = Math.floor((s * sourceY.length) / segCount);
    const i1 = Math.floor(((s + 1) * sourceY.length) / segCount);
    if (i1 - i0 < 2) continue;
    const segYs = sourceY.slice(i0, i1);
    ptsY.push(percentile(segYs, 0.12));
    ptsT.push(0.5 * (sourceT[i0] + sourceT[i1 - 1]));
  }

  if (ptsT.length < 3) {
    return { intercept: constantFloor, slope: 0, constantFloor, usedCount: sourceY.length };
  }

  const slopes: number[] = [];
  for (let i = 0; i < ptsT.length; i++) {
    for (let j = i + 1; j < ptsT.length; j++) {
      const dt = ptsT[j] - ptsT[i];
      if (dt > 1e-4) slopes.push((ptsY[j] - ptsY[i]) / dt);
    }
  }
  const slope = slopes.length > 0 ? percentile(slopes, 0.5) : 0;
  const intercepts = ptsT.map((t, idx) => ptsY[idx] - slope * t);
  const intercept = percentile(intercepts, 0.5);

  return { intercept, slope, constantFloor, usedCount: sourceY.length };
}

/**
 * Case 1: Full-Body Floor Contact & Theil-Sen Drift Removal.
 * Distinguishes standing, jumping (short airborne arcs preserved), and floor work
 * (lying down, crawling, kneeling checked across all body bones).
 */
export function runCase1FloorContact(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  restHipsHeight: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): Case1FloorResult {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];

  const pre = evaluateFullBodyFloorPosture(
    times,
    bones,
    boneRotations,
    hipsPositions,
    limbScaleFactor,
    restHipsHeight,
    targetVrmHints,
  );

  if (n === 0) {
    return {
      posture: pre,
      driftRemovedM: 0,
      maxLiftM: 0,
      meanShiftM: 0,
      report: {
        id: 'case1',
        order: 2,
        title: 'Floor Contact (No Clipping or Unintended Float)',
        status: 'clean',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: 'No frames',
        fixed: 'None',
        unresolved: 'None',
        metrics: {},
        issues,
        caveat: CAVEAT,
      },
    };
  }

  let preMinY = Infinity;
  let preSinkFrames = 0;
  let preFloatFrames = 0;
  let worstSinkFrame = 0;
  for (let f = 0; f < n; f++) {
    const y = pre.minBodyY[f];
    if (y < preMinY) {
      preMinY = y;
      worstSinkFrame = f;
    }
    if (y < -0.012) preSinkFrames++;
    if (pre.frameKinds[f] !== 'airborne' && y > 0.035) preFloatFrames++;
  }
  const preMedianContactY = percentile(
    Array.from(pre.minBodyY).filter((_, f) => pre.frameKinds[f] !== 'airborne'),
    0.5,
  );

  const duration = n >= 2 ? times[n - 1] - times[0] : 0;
  const trend = fitTheilSenFloorTrend(times, pre.minBodyY, pre.frameKinds);
  const estDriftM = Math.abs(trend.slope * duration);

  const needsDrift = duration > 0.3 && estDriftM > 0.022;
  const needsFloatShift = !needsDrift && preFloatFrames > n * 0.35 && trend.constantFloor > 0.028;
  const needsSinkLift = preMinY < -0.012;

  let driftRemovedM = 0;
  let maxLiftM = 0;
  let shiftSum = 0;
  const fixedParts: string[] = [];
  const foundParts: string[] = [];

  if (needsFloatShift) {
    foundParts.push(`floating +${round(trend.constantFloor * 100, 1)} cm`);
  }
  if (needsDrift) {
    foundParts.push(`vertical drift ${round(estDriftM * 100, 1)} cm`);
  }
  if (needsSinkLift) {
    foundParts.push(`floor clipping ${round(Math.abs(preMinY) * 100, 1)} cm (${preSinkFrames} frames)`);
    issues.push({
      timeSec: round(times[worstSinkFrame], 3),
      severity: 'warn',
      message: `Lowest body point sank ${round(Math.abs(preMinY) * 100, 1)} cm below floor.`,
    });
  }

  if (needsDrift) {
    for (let f = 0; f < n; f++) {
      const floorEst = trend.intercept + trend.slope * times[f];
      const delta = -floorEst;
      hipsPositions[f * 3 + 1] += delta;
      shiftSum += delta;
    }
    driftRemovedM = estDriftM;
    fixedParts.push(`Removed ${round(estDriftM * 100, 1)} cm linear drift`);
  } else if (needsFloatShift) {
    const shift = -trend.constantFloor;
    for (let f = 0; f < n; f++) {
      hipsPositions[f * 3 + 1] += shift;
      shiftSum += shift;
    }
    fixedParts.push(`Grounded floating clip by ${round(shift * 100, 1)} cm`);
  }

  // Per-frame safety lift for any remaining below-floor penetration across ALL body bones
  if (needsDrift || needsFloatShift || needsSinkLift) {
    const mid = evaluateFullBodyFloorPosture(
      times,
      bones,
      boneRotations,
      hipsPositions,
      limbScaleFactor,
      restHipsHeight,
      targetVrmHints,
    );
    let liftedFrames = 0;
    for (let f = 0; f < n; f++) {
      if (mid.minBodyY[f] < -0.002) {
        const lift = -mid.minBodyY[f];
        hipsPositions[f * 3 + 1] += lift;
        shiftSum += lift;
        liftedFrames++;
        if (lift > maxLiftM) maxLiftM = lift;
      }
    }
    if (liftedFrames > 0) {
      fixedParts.push(`Lifted ${liftedFrames} sinking frame(s) (max +${round(maxLiftM * 100, 1)} cm)`);
    }
  }

  const post =
    fixedParts.length > 0
      ? evaluateFullBodyFloorPosture(
          times,
          bones,
          boneRotations,
          hipsPositions,
          limbScaleFactor,
          restHipsHeight,
          targetVrmHints,
        )
      : pre;

  let postMinY = Infinity;
  for (let f = 0; f < n; f++) {
    if (post.minBodyY[f] < postMinY) postMinY = post.minBodyY[f];
  }

  const meanShiftM = n > 0 ? shiftSum / n : 0;
  const status = fixedParts.length > 0 ? 'fixed' : 'clean';

  if (post.airborneFrames > 0) {
    issues.push({
      timeSec: round(times[Math.max(0, post.frameKinds.indexOf('airborne'))], 3),
      severity: 'info',
      message: `Preserved ${post.airborneFrames} airborne jump frame(s).`,
    });
  }
  if (post.floorWorkFrames > 0) {
    issues.push({
      timeSec: round(times[Math.max(0, post.frameKinds.indexOf('floorWork'))], 3),
      severity: 'info',
      message: `Preserved ${post.floorWorkFrames} floor-work frame(s) (lying/crawling/kneeling).`,
    });
  }

  return {
    posture: post,
    driftRemovedM: round(driftRemovedM, 4),
    maxLiftM: round(maxLiftM, 4),
    meanShiftM: round(meanShiftM, 4),
    report: {
      id: 'case1',
      order: 2,
      title: 'Floor Contact (No Clipping or Unintended Float)',
      status,
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        foundParts.length > 0
          ? foundParts.join(', ')
          : `Grounded cleanly (min ${round(preMinY * 100, 1)} cm, contact median ${round(preMedianContactY * 100, 1)} cm)`,
      fixed:
        fixedParts.length > 0
          ? `${fixedParts.join('; ')} (residual min ${round(postMinY * 100, 1)} cm)`
          : 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        preMinYCm: round(preMinY * 100, 2),
        postMinYCm: round(postMinY * 100, 2),
        driftRemovedCm: round(driftRemovedM * 100, 2),
        maxLiftCm: round(maxLiftM * 100, 2),
        standingFrames: post.standingFrames,
        airborneFrames: post.airborneFrames,
        floorWorkFrames: post.floorWorkFrames,
      },
      issues,
      caveat: CAVEAT,
    },
  };
}

/**
 * Post-Pipeline Floor Recheck: re-verifies full-body floor penetration after
 * Cases 2, 5, 3, 6, and 9 so no downstream IK push-out, clamp, or seam blend
 * leaves any bone below y = 0.
 */
export function runFloorRecheck(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  restHipsHeight: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): { posture: FloorPostureAnalysis; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  const posture = evaluateFullBodyFloorPosture(
    times,
    bones,
    boneRotations,
    hipsPositions,
    limbScaleFactor,
    restHipsHeight,
    targetVrmHints,
  );

  let liftedFrames = 0;
  let maxLift = 0;
  let worstFrame = 0;
  for (let f = 0; f < n; f++) {
    const y = posture.minBodyY[f];
    if (y < -0.002) {
      const lift = -y;
      hipsPositions[f * 3 + 1] += lift;
      liftedFrames++;
      if (lift > maxLift) {
        maxLift = lift;
        worstFrame = f;
      }
    }
  }

  const finalPosture =
    liftedFrames > 0
      ? evaluateFullBodyFloorPosture(
          times,
          bones,
          boneRotations,
          hipsPositions,
          limbScaleFactor,
          restHipsHeight,
          targetVrmHints,
        )
      : posture;

  if (liftedFrames > 0) {
    issues.push({
      timeSec: round(times[worstFrame], 3),
      severity: 'info',
      message: `Lifted ${liftedFrames} frame(s) after downstream fixes (max +${round(maxLift * 100, 1)} cm).`,
    });
  }

  return {
    posture: finalPosture,
    report: {
      id: 'floorRecheck',
      order: 8,
      title: 'Post-Pipeline Floor Recheck',
      status: liftedFrames > 0 ? 'fixed' : 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        liftedFrames > 0
          ? `${liftedFrames} frame(s) dipped below floor after cleanup (max ${round(maxLift * 100, 1)} cm)`
          : 'Zero below-floor frames after cleanup passes',
      fixed:
        liftedFrames > 0
          ? `Lifted ${liftedFrames} frame(s) flush to y = 0`
          : 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        liftedFrames,
        maxLiftCm: round(maxLift * 100, 2),
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
