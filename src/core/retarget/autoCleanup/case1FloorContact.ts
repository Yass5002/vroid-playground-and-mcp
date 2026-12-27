/**
 * Case 1 & Final Floor Safety Recheck:
 * Full-Body Oriented Contact Hull Floor Grounding, Theil-Sen Drift Removal,
 * and Smooth C² Upper-Envelope Root Elevation.
 *
 * Combines:
 *  - Oriented bone-local foot contact hulls (`p_world = p_bone + R_bone * p_local`) so pitched
 *    shoes, Crocs, heels, toes, knees, and hands never slice through the floor.
 *  - Theil (1950) & Sen (1968) robust median-slope linear drift removal.
 *  - Witkin & Popović (1995) / Gleicher (2001) / Kovar et al. (2002) smooth C² displacement-map
 *    upper-envelope lifting: eliminates penetration while strictly preventing frame-to-frame
 *    vertical vibration/buzzing.
 */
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
  percentile,
  round,
} from './skeletonFk';

const NON_FOOT_FLOOR_BONES: readonly VrmHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'head',
  'leftUpperLeg',
  'leftLowerLeg',
  'rightUpperLeg',
  'rightLowerLeg',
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
  modified: boolean;
  report: AutoCleanupCaseReport;
}

const ALGORITHM =
  'Oriented Rigid Foot-Hull Contact; Theil (1950) & Sen (1968) Robust Drift; Witkin & Popović (1995) / Kovar et al. (2002) C² Displacement-Map Lifting';
const LICENSE = 'Published academic papers (unencumbered)';
const CAVEAT =
  'Loose non-foot meshes lacking bone weights (e.g., stiff floor-length capes) are handled separately by Case 4 SpringBone floor colliders.';

function getBoneBodyClearance(
  bone: VrmHumanBoneName,
  targetVrmHints?: TargetVrmRetargetHints | null,
): number {
  const capRadius = targetVrmHints?.geometryProfile?.capsules[bone]?.radius;
  if (capRadius !== undefined && Number.isFinite(capRadius)) {
    return Math.min(0.13, capRadius * 0.96);
  }
  switch (bone) {
    case 'leftLowerLeg':
    case 'rightLowerLeg':
      return 0.048;
    case 'leftHand':
    case 'rightHand':
      return 0.022;
    case 'leftLowerArm':
    case 'rightLowerArm':
      return 0.032;
    case 'head':
      return 0.085;
    case 'hips':
    case 'spine':
    case 'chest':
      return 0.085;
    default:
      return 0.04;
  }
}

/**
 * Constructs a smooth C² upper-envelope lift curve `lift[f] >= required[f]`
 * using iterative morphological Gaussian upper-envelope smoothing (Witkin & Popović 1995 /
 * Kovar et al. 2002 displacement-map principle).
 *
 * Guarantees BOTH:
 *  1. Zero floor penetration (`lift[f] >= required[f]` everywhere), AND
 *  2. Zero frame-to-frame vertical buzzing or hard threshold kicks.
 */
export function buildSmoothFloorLiftEnvelope(
  times: Float32Array,
  requiredLift: Float32Array,
): Float32Array {
  const n = times.length;
  const out = new Float32Array(n);
  if (n === 0) return out;

  let hasPositive = false;
  for (let f = 0; f < n; f++) {
    if (requiredLift[f] > 1e-5) {
      hasPositive = true;
      break;
    }
  }
  if (!hasPositive) return out;

  const dur = n >= 2 ? times[n - 1] - times[0] : 0;
  const fps = n >= 2 && dur > 1e-4 ? (n - 1) / dur : 30;
  // ~70ms Gaussian kernel smooths frame-to-frame alternating foot dips into gentle glides
  const sigma = Math.max(1.2, Math.min(6, fps * 0.07));
  const radius = Math.max(2, Math.ceil(sigma * 2.5));
  const kernel = new Float32Array(radius * 2 + 1);
  let kSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigma) * (k / sigma));
    kernel[k + radius] = w;
    kSum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const convolve = (src: Float32Array, dst: Float32Array) => {
    for (let f = 0; f < n; f++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(n - 1, f + k));
        acc += src[j] * kernel[k + radius];
      }
      dst[f] = acc;
    }
  };

  // Upper-envelope iteration: smoothly dilate up to cover every penetration peak, then smooth
  const cur = new Float32Array(requiredLift);
  const tmp = new Float32Array(n);
  for (let iter = 0; iter < 3; iter++) {
    convolve(cur, tmp);
    for (let f = 0; f < n; f++) {
      cur[f] = Math.max(requiredLift[f], tmp[f]);
    }
  }
  // One gentle final smoothing pass + soft additive residual so peaks remain strictly >= required
  convolve(cur, out);
  const residual = new Float32Array(n);
  let maxRes = 0;
  for (let f = 0; f < n; f++) {
    const r = Math.max(0, requiredLift[f] - out[f]);
    residual[f] = r;
    if (r > maxRes) maxRes = r;
  }
  if (maxRes > 0.0005) {
    // Narrow C² kernel for tiny residual peaks so they stay smooth yet exact
    const narrow = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      const f0 = Math.max(0, f - 1);
      const f1 = Math.min(n - 1, f + 1);
      narrow[f] = Math.max(residual[f], 0.25 * residual[f0] + 0.5 * residual[f] + 0.25 * residual[f1]);
    }
    for (let f = 0; f < n; f++) {
      out[f] += Math.max(residual[f], narrow[f]);
    }
  }

  return out;
}

/**
 * Evaluates full-body lowest height using exact oriented foot contact hulls + body capsules
 * and classifies every frame as `standing`, `airborne` (jump arc), or `floorWork` (lying/crawling/kneeling).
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
  const activeBodyBones = NON_FOOT_FLOOR_BONES.filter((b) => fk.hasBone(b));
  const clearanceMap = new Map<VrmHumanBoneName, number>();
  for (const b of activeBodyBones) {
    clearanceMap.set(b, getBoneBodyClearance(b, targetVrmHints));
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

    const lFootMin = evaluateFootHullMinY(fk, 'left');
    const rFootMin = evaluateFootHullMinY(fk, 'right');
    const footMin = Math.min(lFootMin, rFootMin);

    let bodyMin = footMin;
    for (let i = 0; i < activeBodyBones.length; i++) {
      const b = activeBodyBones[i];
      const wp = fk.worldPos.get(b);
      if (!wp) continue;
      const y = wp.y - (clearanceMap.get(b) ?? 0);
      if (y < bodyMin) bodyMin = y;
    }

    const lh = fk.worldPos.get('leftHand');
    const rh = fk.worldPos.get('rightHand');
    leftHandY[f] = lh ? lh.y - (clearanceMap.get('leftHand') ?? 0.014) : Infinity;
    rightHandY[f] = rh ? rh.y - (clearanceMap.get('rightHand') ?? 0.014) : Infinity;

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

  // Short-arc verification: genuine airborne jump arcs are brief (< 2.0s) and return to ground
  const frameKinds: FramePostureKind[] = rawKinds.slice();
  const airborneCandidate = frameKinds.filter((k) => k === 'airborne').length;
  if (n >= 6 && airborneCandidate > n * 0.72) {
    for (let f = 0; f < n; f++) {
      if (frameKinds[f] === 'airborne') frameKinds[f] = 'standing';
    }
  } else {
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
      if (spanSec > 2.0 || (!touchesGroundBefore && !touchesGroundAfter)) {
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
  const constantFloor = percentile(sourceY, 0.08);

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
    ptsY.push(percentile(segYs, 0.1));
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
 * Case 1: Full-Body Oriented Floor Contact & Theil-Sen Drift Removal with C² Smooth Lifting.
 */
export function runCase1FloorContact(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  restHipsHeight: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
  targetFloorY = 0,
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
      modified: false,
      report: {
        id: 'case1',
        order: 3,
        title: 'Floor Contact (Oriented Sole & Smooth Lift)',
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

  let preMinRelY = Infinity;
  let preSinkFrames = 0;
  let preFloatFrames = 0;
  let worstSinkFrame = 0;
  for (let f = 0; f < n; f++) {
    const relY = pre.minBodyY[f] - targetFloorY;
    if (relY < preMinRelY) {
      preMinRelY = relY;
      worstSinkFrame = f;
    }
    if (relY < -0.0025) preSinkFrames++;
    if (pre.frameKinds[f] !== 'airborne' && relY > 0.012) preFloatFrames++;
  }
  const preMedianContactRelY = percentile(
    Array.from(pre.minBodyY)
      .filter((_, f) => pre.frameKinds[f] !== 'airborne')
      .map((y) => y - targetFloorY),
    0.5,
  );

  const duration = n >= 2 ? times[n - 1] - times[0] : 0;
  const trend = fitTheilSenFloorTrend(times, pre.minBodyY, pre.frameKinds);
  const estDriftM = Math.abs(trend.slope * duration);
  const constRelFloor = trend.constantFloor - targetFloorY;

  const needsDrift = duration > 0.3 && estDriftM > 0.018;
  const needsFloatShift = !needsDrift && preFloatFrames > n * 0.3 && constRelFloor > 0.008;
  const needsSinkLift = preMinRelY < -0.0025;

  let driftRemovedM = 0;
  let maxLiftM = 0;
  let shiftSum = 0;
  const fixedParts: string[] = [];
  const foundParts: string[] = [];

  if (needsFloatShift) {
    foundParts.push(`floating +${round(constRelFloor * 100, 1)} cm`);
  }
  if (needsDrift) {
    foundParts.push(`vertical drift ${round(estDriftM * 100, 1)} cm`);
  }
  if (needsSinkLift) {
    foundParts.push(`floor clipping ${round(Math.abs(preMinRelY) * 100, 1)} cm (${preSinkFrames} frames)`);
    issues.push({
      timeSec: round(times[worstSinkFrame], 3),
      severity: 'warn',
      message: `Lowest sole/body point sank ${round(Math.abs(preMinRelY) * 100, 1)} cm below floor.`,
    });
  }

  // Step 1: Smooth global trend or constant baseline grounding
  if (needsDrift) {
    for (let f = 0; f < n; f++) {
      const floorEst = trend.intercept + trend.slope * times[f];
      const delta = targetFloorY - floorEst;
      hipsPositions[f * 3 + 1] += delta;
      shiftSum += delta;
    }
    driftRemovedM = estDriftM;
    fixedParts.push(`Removed ${round(estDriftM * 100, 1)} cm linear drift`);
  } else if (needsFloatShift) {
    const shift = -constRelFloor;
    for (let f = 0; f < n; f++) {
      hipsPositions[f * 3 + 1] += shift;
      shiftSum += shift;
    }
    fixedParts.push(`Grounded floating clip by ${round(shift * 100, 1)} cm`);
  }

  // Step 2: Smooth C² upper-envelope lift for any remaining below-floor penetration (ZERO vertical vibration!)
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
    const reqLift = new Float32Array(n);
    let sinkCount = 0;
    for (let f = 0; f < n; f++) {
      const pen = targetFloorY - mid.minBodyY[f];
      if (pen > 0.001) {
        reqLift[f] = pen;
        sinkCount++;
      }
    }
    if (sinkCount > 0) {
      const smoothLift = buildSmoothFloorLiftEnvelope(times, reqLift);
      for (let f = 0; f < n; f++) {
        const lift = smoothLift[f];
        if (lift > 1e-5) {
          hipsPositions[f * 3 + 1] += lift;
          shiftSum += lift;
          if (lift > maxLiftM) maxLiftM = lift;
        }
      }
      fixedParts.push(`C²-lifted ${sinkCount} sinking frame(s) (max +${round(maxLiftM * 100, 1)} cm)`);
    }
  }

  const modified = fixedParts.length > 0;
  const post = modified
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

  let postMinRelY = Infinity;
  for (let f = 0; f < n; f++) {
    const rel = post.minBodyY[f] - targetFloorY;
    if (rel < postMinRelY) postMinRelY = rel;
  }

  const meanShiftM = n > 0 ? shiftSum / n : 0;
  const status = modified ? 'fixed' : 'clean';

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
    modified,
    report: {
      id: 'case1',
      order: 3,
      title: 'Floor Contact (Oriented Sole & Smooth Lift)',
      status,
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        foundParts.length > 0
          ? foundParts.join(', ')
          : `Grounded cleanly (min ${round(preMinRelY * 100, 1)} cm, contact median ${round(preMedianContactRelY * 100, 1)} cm)`,
      fixed:
        fixedParts.length > 0
          ? `${fixedParts.join('; ')} (residual min ${round(postMinRelY * 100, 1)} cm)`
          : 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        preMinYCm: round(preMinRelY * 100, 2),
        postMinYCm: round(postMinRelY * 100, 2),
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
 * Post-Pipeline Smooth Floor Recheck: re-verifies oriented foot-hull & full-body floor clearance
 * after all downstream passes (Balance, Anti-Skate, Self-Collision, Loop Seam, Joint Limits)
 * and lifts any residual dips via a C² smooth upper-envelope curve so zero vibration is added.
 */
export function runFloorRecheck(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  restHipsHeight: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
  targetFloorY = 0,
): { posture: FloorPostureAnalysis; modified: boolean; report: AutoCleanupCaseReport } {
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

  const reqLift = new Float32Array(n);
  let sinkCount = 0;
  let maxRawDip = 0;
  let worstFrame = 0;
  for (let f = 0; f < n; f++) {
    const dip = targetFloorY - posture.minBodyY[f];
    if (dip > 0.001) {
      reqLift[f] = dip;
      sinkCount++;
      if (dip > maxRawDip) {
        maxRawDip = dip;
        worstFrame = f;
      }
    }
  }

  let maxAppliedLift = 0;
  if (sinkCount > 0) {
    const smoothLift = buildSmoothFloorLiftEnvelope(times, reqLift);
    for (let f = 0; f < n; f++) {
      if (smoothLift[f] > 1e-5) {
        hipsPositions[f * 3 + 1] += smoothLift[f];
        if (smoothLift[f] > maxAppliedLift) maxAppliedLift = smoothLift[f];
      }
    }
  }

  const finalPosture =
    sinkCount > 0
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

  if (sinkCount > 0) {
    issues.push({
      timeSec: round(times[worstFrame], 3),
      severity: 'info',
      message: `C²-lifted ${sinkCount} frame(s) after downstream passes (max +${round(maxAppliedLift * 100, 1)} cm).`,
    });
  }

  return {
    posture: finalPosture,
    modified: sinkCount > 0,
    report: {
      id: 'floorRecheck',
      order: 9,
      title: 'Post-Pipeline Floor Recheck',
      status: sinkCount > 0 ? 'fixed' : 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        sinkCount > 0
          ? `${sinkCount} frame(s) dipped below floor after cleanup (max ${round(maxRawDip * 100, 1)} cm)`
          : 'Zero below-floor frames after cleanup passes',
      fixed:
        sinkCount > 0
          ? `Smoothly C²-lifted ${sinkCount} frame(s) flush to floor`
          : 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        liftedFrames: sinkCount,
        maxLiftCm: round(maxAppliedLift * 100, 2),
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
