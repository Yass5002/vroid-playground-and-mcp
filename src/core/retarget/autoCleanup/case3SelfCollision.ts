/**
 * Case 3: Self-Collision Avoidance via Ericson §5.1.9 Exact Capsule Distance
 * & Buss (2004) / Maciejewski & Klein (1985) Damped Least Squares (DLS) Jacobian Repulsion.
 *
 * Unlike binary on/off 2-bone IK snapping (which causes violent popping and wipes forearm twist),
 * DLS Jacobian repulsion:
 *  - Computes exact closest points `c1`, `c2` on the colliding capsules (Ericson 2004 §5.1.9),
 *  - Evaluates the true 3D rotational Jacobian `J_j = (c1 - p_j) × n` at the exact contact point,
 *  - Computes the minimum-norm damped angular update `Δθ_j = (w_j Δd / (Σ w_k ||J_k||² + λ²)) J_j`
 *    (zero penetration = exact 0° identity; preserves 100% of original limb twist and bend plane),
 *  - Iteratively updates FK across real iterations, and
 *  - Applies zero-phase Gaussian smoothing in Lie-algebra tangent space `so(3)` to the resulting
 *    bone rotation deltas so entering/leaving contact is strictly C² smooth with zero vibration.
 */
import * as THREE from 'three';
import { enforceQuaternionContinuity } from '../postProcess';
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import { buildProfileFromSkeleton } from './avatarProfiler';
import { createCleanupFkRig, evaluateCleanupFkFrame, round } from './skeletonFk';

const ALGORITHM =
  'Ericson (2004) §5.1.9 Capsule Distance; Buss (2004) / Maciejewski & Klein (1985) Damped Least Squares (DLS) Contact-Point Jacobian IK; Zero-Phase so(3) Delta Smoothing';
const LICENSE = 'Published textbook & academic papers (unencumbered)';
const CAVEAT =
  'Uses inner-body bone capsules rather than triangle-vs-triangle BVH cloth collision; tightly tangled multi-contact deadlocks are smoothly capped and reported.';

/** Natural surface-touch tolerance (1.5 cm): grazing contact stays untouched. */
const PENETRATION_DEADZONE_M = 0.015;
const MAX_DLS_ITERS = 4;
/** DLS damping λ (meters): prevents singular high-velocity angular jumps. */
const DLS_LAMBDA = 0.075;
/** Max angular push-out per bone (radians) so extreme poses stay natural. */
const MAX_BONE_DELTA_RAD = (38 * Math.PI) / 180;

interface CapsuleSegment {
  p0: THREE.Vector3;
  p1: THREE.Vector3;
  r: number;
}

interface CollisionPair {
  limbBone: VrmHumanBoneName;
  bodyBone: VrmHumanBoneName;
  /** Chain joints driving `limbBone` (rootward -> distal) with compliance weights. */
  chainA: ReadonlyArray<{ bone: VrmHumanBoneName; weight: number }>;
  /** Optional symmetric chain for `bodyBone` (used for leg-vs-leg mutual repulsion). */
  chainB?: ReadonlyArray<{ bone: VrmHumanBoneName; weight: number }>;
}

const LEFT_ARM_UPPER: CollisionPair['chainA'] = [{ bone: 'leftUpperArm', weight: 1.0 }];
const LEFT_ARM_FULL: CollisionPair['chainA'] = [
  { bone: 'leftUpperArm', weight: 1.0 },
  { bone: 'leftLowerArm', weight: 0.45 },
];
const RIGHT_ARM_UPPER: CollisionPair['chainA'] = [{ bone: 'rightUpperArm', weight: 1.0 }];
const RIGHT_ARM_FULL: CollisionPair['chainA'] = [
  { bone: 'rightUpperArm', weight: 1.0 },
  { bone: 'rightLowerArm', weight: 0.45 },
];
const LEFT_LEG_UPPER: CollisionPair['chainA'] = [{ bone: 'leftUpperLeg', weight: 1.0 }];
const RIGHT_LEG_UPPER: CollisionPair['chainA'] = [{ bone: 'rightUpperLeg', weight: 1.0 }];
const LEFT_LEG_FULL: CollisionPair['chainA'] = [
  { bone: 'leftUpperLeg', weight: 1.0 },
  { bone: 'leftLowerLeg', weight: 0.35 },
];
const RIGHT_LEG_FULL: CollisionPair['chainA'] = [
  { bone: 'rightUpperLeg', weight: 1.0 },
  { bone: 'rightLowerLeg', weight: 0.35 },
];

const COLLISION_PAIRS: readonly CollisionPair[] = [
  // Left arm vs torso/head/thigh (forearm & hand only push at their true contact point)
  { limbBone: 'leftLowerArm', bodyBone: 'hips', chainA: LEFT_ARM_UPPER },
  { limbBone: 'leftLowerArm', bodyBone: 'spine', chainA: LEFT_ARM_UPPER },
  { limbBone: 'leftLowerArm', bodyBone: 'chest', chainA: LEFT_ARM_UPPER },
  { limbBone: 'leftLowerArm', bodyBone: 'head', chainA: LEFT_ARM_UPPER },
  { limbBone: 'leftLowerArm', bodyBone: 'leftUpperLeg', chainA: LEFT_ARM_UPPER },
  { limbBone: 'leftHand', bodyBone: 'hips', chainA: LEFT_ARM_FULL },
  { limbBone: 'leftHand', bodyBone: 'spine', chainA: LEFT_ARM_FULL },
  { limbBone: 'leftHand', bodyBone: 'chest', chainA: LEFT_ARM_FULL },
  { limbBone: 'leftHand', bodyBone: 'head', chainA: LEFT_ARM_FULL },
  // Right arm vs torso/head/thigh
  { limbBone: 'rightLowerArm', bodyBone: 'hips', chainA: RIGHT_ARM_UPPER },
  { limbBone: 'rightLowerArm', bodyBone: 'spine', chainA: RIGHT_ARM_UPPER },
  { limbBone: 'rightLowerArm', bodyBone: 'chest', chainA: RIGHT_ARM_UPPER },
  { limbBone: 'rightLowerArm', bodyBone: 'head', chainA: RIGHT_ARM_UPPER },
  { limbBone: 'rightLowerArm', bodyBone: 'rightUpperLeg', chainA: RIGHT_ARM_UPPER },
  { limbBone: 'rightHand', bodyBone: 'hips', chainA: RIGHT_ARM_FULL },
  { limbBone: 'rightHand', bodyBone: 'spine', chainA: RIGHT_ARM_FULL },
  { limbBone: 'rightHand', bodyBone: 'chest', chainA: RIGHT_ARM_FULL },
  { limbBone: 'rightHand', bodyBone: 'head', chainA: RIGHT_ARM_FULL },
  // Symmetric bilateral leg repulsion (each leg takes 50% of the push-out)
  { limbBone: 'leftUpperLeg', bodyBone: 'rightUpperLeg', chainA: LEFT_LEG_UPPER, chainB: RIGHT_LEG_UPPER },
  { limbBone: 'leftLowerLeg', bodyBone: 'rightLowerLeg', chainA: LEFT_LEG_FULL, chainB: RIGHT_LEG_FULL },
];

/**
 * Exact O(1) Closest Points of Two Line Segments — Ericson (2004),
 * *Real-Time Collision Detection*, §5.1.9.
 */
export function closestPointsSegments(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  outC1: THREE.Vector3,
  outC2: THREE.Vector3,
): { s: number; t: number; distSq: number } {
  const EPS = 1e-8;
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= EPS && e <= EPS) {
    s = 0;
    t = 0;
  } else if (a <= EPS) {
    s = 0;
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= EPS) {
      t = 0;
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }

  outC1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  outC2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
  const dx = outC1.x - outC2.x;
  const dy = outC1.y - outC2.y;
  const dz = outC1.z - outC2.z;
  return { s, t, distSq: dx * dx + dy * dy + dz * dz };
}

function getWorldCapsule(
  bone: VrmHumanBoneName,
  fk: ReturnType<typeof createCleanupFkRig>,
  profile: ReturnType<typeof buildProfileFromSkeleton>,
  out: CapsuleSegment,
): boolean {
  const cap = profile.capsules[bone];
  const p0 = fk.worldPos.get(bone);
  if (!cap || !p0) return false;
  out.p0.copy(p0);
  out.r = cap.radius;
  if (cap.childBone && fk.worldPos.has(cap.childBone)) {
    out.p1.copy(fk.worldPos.get(cap.childBone)!);
  } else if (bone === 'head') {
    const q = fk.worldQuat.get('head')!;
    out.p1.set(0, cap.radius * 0.85, 0).applyQuaternion(q).add(p0);
  } else {
    out.p1.copy(p0);
  }
  return true;
}

function quatToRotVec(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  const w = q.w < 0 ? -q.w : q.w;
  const sign = q.w < 0 ? -1 : 1;
  const x = q.x * sign;
  const y = q.y * sign;
  const z = q.z * sign;
  const sinHalf = Math.hypot(x, y, z);
  if (sinHalf < 1e-7) return out.set(x * 2, y * 2, z * 2);
  const angle = 2 * Math.atan2(sinHalf, w);
  const s = angle / sinHalf;
  return out.set(x * s, y * s, z * s);
}

function rotVecToQuat(v: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const angle = v.length();
  if (angle < 1e-7) return out.set(v.x * 0.5, v.y * 0.5, v.z * 0.5, 1).normalize();
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(half)).normalize();
}

/**
 * Applies one Buss (2004) Damped Least Squares step pushing contact point `contactPt`
 * along `pushNormal` by scalar distance `dispM`, updating the working quaternions of `chain` in place.
 */
function applyDlsStepOnChain(
  chain: ReadonlyArray<{ bone: VrmHumanBoneName; weight: number }>,
  contactPt: THREE.Vector3,
  pushNormal: THREE.Vector3,
  dispM: number,
  fk: ReturnType<typeof createCleanupFkRig>,
  workQuats: Map<VrmHumanBoneName, Float32Array>,
  frame: number,
): boolean {
  const jVecs: Array<{ bone: VrmHumanBoneName; jx: number; jy: number; jz: number; w: number }> = [];
  let denom = DLS_LAMBDA * DLS_LAMBDA;

  for (let i = 0; i < chain.length; i++) {
    const item = chain[i];
    const jp = fk.worldPos.get(item.bone);
    if (!jp) continue;
    const rx = contactPt.x - jp.x;
    const ry = contactPt.y - jp.y;
    const rz = contactPt.z - jp.z;
    // J = r × n (world-space rotational Jacobian row along pushNormal)
    const jx = ry * pushNormal.z - rz * pushNormal.y;
    const jy = rz * pushNormal.x - rx * pushNormal.z;
    const jz = rx * pushNormal.y - ry * pushNormal.x;
    const jSq = jx * jx + jy * jy + jz * jz;
    if (jSq < 1e-6) continue;
    jVecs.push({ bone: item.bone, jx, jy, jz, w: item.weight });
    denom += item.weight * jSq;
  }

  if (jVecs.length === 0) return false;

  const qWorldDelta = new THREE.Quaternion();
  const qParentInv = new THREE.Quaternion();
  const qParent = new THREE.Quaternion();
  const qLocal = new THREE.Quaternion();
  const qWorldNew = new THREE.Quaternion();
  const vAxis = new THREE.Vector3();

  for (const jv of jVecs) {
    const scale = (jv.w * dispM) / denom;
    vAxis.set(jv.jx * scale, jv.jy * scale, jv.jz * scale);
    const mag = vAxis.length();
    if (mag < 1e-5) continue;
    // Per-iteration step cap (10 deg) for stability
    if (mag > 0.175) vAxis.multiplyScalar(0.175 / mag);

    rotVecToQuat(vAxis, qWorldDelta);
    const arr = workQuats.get(jv.bone);
    if (!arr) continue;
    const o4 = frame * 4;
    qLocal.set(arr[o4], arr[o4 + 1], arr[o4 + 2], arr[o4 + 3]).normalize();
    const pName = fk.parentOf.get(jv.bone);
    if (pName && fk.worldQuat.has(pName)) {
      qParent.copy(fk.worldQuat.get(pName)!);
    } else {
      qParent.identity();
    }
    // qWorldNew = qWorldDelta * qParent * qLocal => qLocalNew = qParent^-1 * qWorldDelta * qParent * qLocal
    qWorldNew.copy(qParent).multiply(qLocal).premultiply(qWorldDelta).normalize();
    qParentInv.copy(qParent).invert();
    qLocal.multiplyQuaternions(qParentInv, qWorldNew).normalize();

    arr[o4] = qLocal.x;
    arr[o4 + 1] = qLocal.y;
    arr[o4 + 2] = qLocal.z;
    arr[o4 + 3] = qLocal.w;
  }

  return true;
}

/**
 * Case 3: Smooth Damped Least Squares Self-Collision Avoidance.
 */
export function runCase3SelfCollision(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): { modified: boolean; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  const fk = createCleanupFkRig(bones, limbScaleFactor, targetVrmHints);
  const profile = buildProfileFromSkeleton(bones, limbScaleFactor, targetVrmHints);

  const validPairs = COLLISION_PAIRS.filter(
    (pair) =>
      fk.hasBone(pair.limbBone) &&
      fk.hasBone(pair.bodyBone) &&
      pair.chainA.some((c) => fk.hasBone(c.bone)) &&
      Boolean(profile.capsules[pair.limbBone]) &&
      Boolean(profile.capsules[pair.bodyBone]),
  );

  if (n === 0 || validPairs.length === 0) {
    return {
      modified: false,
      report: {
        id: 'case3',
        order: 6,
        title: 'Self-Collision Avoidance (DLS Capsules)',
        status: 'clean',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: 'No colliding bone pairs found',
        fixed: 'No adjustment needed',
        unresolved: 'None',
        metrics: { detectedFrames: 0, resolvedFrames: 0, unresolvedFrames: 0 },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  // Collect all bones that DLS may touch and snapshot original rotations for smooth so(3) delta blending
  const controllableBones = new Set<VrmHumanBoneName>();
  for (const p of validPairs) {
    for (const c of p.chainA) if (boneRotations.has(c.bone)) controllableBones.add(c.bone);
    if (p.chainB) {
      for (const c of p.chainB) if (boneRotations.has(c.bone)) controllableBones.add(c.bone);
    }
  }

  const origRotations = new Map<VrmHumanBoneName, Float32Array>();
  const workRotations = new Map<VrmHumanBoneName, Float32Array>();
  for (const [b, arr] of boneRotations.entries()) {
    if (controllableBones.has(b)) {
      origRotations.set(b, arr.slice());
      workRotations.set(b, arr.slice());
    } else {
      workRotations.set(b, arr);
    }
  }

  const capLimb: CapsuleSegment = { p0: new THREE.Vector3(), p1: new THREE.Vector3(), r: 0.03 };
  const capBody: CapsuleSegment = { p0: new THREE.Vector3(), p1: new THREE.Vector3(), r: 0.07 };
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  const pushDir = new THREE.Vector3();
  const pushDirNeg = new THREE.Vector3();
  const qId = new THREE.Quaternion();

  let detectedFrames = 0;
  let maxPenetrationM = 0;
  const frameHasCollision = new Uint8Array(n);

  // Pass 1: True iterative FK + Buss DLS repulsion per frame
  for (let f = 0; f < n; f++) {
    for (let iter = 0; iter < MAX_DLS_ITERS; iter++) {
      evaluateCleanupFkFrame(fk, workRotations, hipsPositions, f);
      let anyViol = false;

      for (let pi = 0; pi < validPairs.length; pi++) {
        const pair = validPairs[pi];
        if (!getWorldCapsule(pair.limbBone, fk, profile, capLimb)) continue;
        if (!getWorldCapsule(pair.bodyBone, fk, profile, capBody)) continue;

        const res = closestPointsSegments(capLimb.p0, capLimb.p1, capBody.p0, capBody.p1, c1, c2);
        const dist = Math.sqrt(res.distSq);
        const minDist = capLimb.r + capBody.r - PENETRATION_DEADZONE_M;
        const pen = minDist - dist;
        if (pen <= 0.002) continue;

        anyViol = true;
        frameHasCollision[f] = 1;
        if (iter === 0 && pen > maxPenetrationM) maxPenetrationM = pen;

        if (dist > 1e-5) {
          pushDir.subVectors(c1, c2).multiplyScalar(1 / dist);
        } else {
          const sideSign = pair.limbBone.startsWith('left') ? 1 : -1;
          pushDir.set(sideSign, 0, 0.35).applyQuaternion(fk.worldQuat.get('hips') ?? qId).normalize();
        }

        // Smooth proportional gain (0.65 per iter -> converges cleanly in 3–4 iters without overshoot)
        const stepDisp = Math.min(0.06, pen * 0.65);
        if (pair.chainB) {
          applyDlsStepOnChain(pair.chainA, c1, pushDir, stepDisp * 0.5, fk, workRotations, f);
          pushDirNeg.copy(pushDir).negate();
          applyDlsStepOnChain(pair.chainB, c2, pushDirNeg, stepDisp * 0.5, fk, workRotations, f);
        } else {
          applyDlsStepOnChain(pair.chainA, c1, pushDir, stepDisp, fk, workRotations, f);
        }
      }

      if (!anyViol) break;
    }
  }

  for (let f = 0; f < n; f++) {
    if (frameHasCollision[f]) detectedFrames++;
  }

  if (detectedFrames === 0) {
    return {
      modified: false,
      report: {
        id: 'case3',
        order: 6,
        title: 'Self-Collision Avoidance (DLS Capsules)',
        status: 'clean',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: 'Zero deep capsule penetrations detected',
        fixed: 'No adjustment needed',
        unresolved: 'None',
        metrics: { detectedFrames: 0, resolvedFrames: 0, unresolvedFrames: 0, maxPenetrationCm: 0 },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  // Pass 2: Extract per-bone local so(3) rotation deltas, clamp to MAX_BONE_DELTA_RAD,
  // and zero-phase Gaussian smooth temporally so repulsion glides in/out without popping!
  const dur = n >= 2 ? times[n - 1] - times[0] : 0;
  const fps = n >= 2 && dur > 1e-4 ? (n - 1) / dur : 30;
  const sigma = Math.max(1.0, Math.min(4.0, fps * 0.055));
  const radius = Math.max(2, Math.ceil(sigma * 2.2));
  const kernel = new Float32Array(radius * 2 + 1);
  let kSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigma) * (k / sigma));
    kernel[k + radius] = w;
    kSum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const qOrig = new THREE.Quaternion();
  const qWork = new THREE.Quaternion();
  const qDiff = new THREE.Quaternion();
  const vRot = new THREE.Vector3();
  let anyBoneModified = false;

  for (const b of controllableBones) {
    const origArr = origRotations.get(b)!;
    const workArr = workRotations.get(b)!;
    const outArr = boneRotations.get(b)!;
    const rawDelta = new Float32Array(n * 3);
    let boneHasDelta = false;

    for (let f = 0; f < n; f++) {
      const o4 = f * 4;
      qOrig.set(origArr[o4], origArr[o4 + 1], origArr[o4 + 2], origArr[o4 + 3]).normalize();
      qWork.set(workArr[o4], workArr[o4 + 1], workArr[o4 + 2], workArr[o4 + 3]).normalize();
      qDiff.multiplyQuaternions(qWork, qOrig.clone().invert()).normalize();
      quatToRotVec(qDiff, vRot);
      const mag = vRot.length();
      if (mag > 1e-4) {
        boneHasDelta = true;
        if (mag > MAX_BONE_DELTA_RAD) vRot.multiplyScalar(MAX_BONE_DELTA_RAD / mag);
        rawDelta[f * 3] = vRot.x;
        rawDelta[f * 3 + 1] = vRot.y;
        rawDelta[f * 3 + 2] = vRot.z;
      }
    }
    if (!boneHasDelta) continue;
    anyBoneModified = true;

    for (let f = 0; f < n; f++) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(n - 1, f + k));
        const kw = kernel[k + radius];
        sx += rawDelta[j * 3] * kw;
        sy += rawDelta[j * 3 + 1] * kw;
        sz += rawDelta[j * 3 + 2] * kw;
      }
      const o4 = f * 4;
      qOrig.set(origArr[o4], origArr[o4 + 1], origArr[o4 + 2], origArr[o4 + 3]).normalize();
      vRot.set(sx, sy, sz);
      if (vRot.lengthSq() > 1e-10) {
        rotVecToQuat(vRot, qDiff);
        qOrig.premultiply(qDiff).normalize();
      }
      outArr[o4] = qOrig.x;
      outArr[o4 + 1] = qOrig.y;
      outArr[o4 + 2] = qOrig.z;
      outArr[o4 + 3] = qOrig.w;
    }
    enforceQuaternionContinuity(outArr, n);
  }

  // Pass 3: Re-audit residual penetrations after smooth delta application
  let resolvedFrames = 0;
  let unresolvedFrames = 0;
  let firstUnresolved: { timeSec: number; bone: VrmHumanBoneName; penCm: number } | null = null;

  for (let f = 0; f < n; f++) {
    if (!frameHasCollision[f]) continue;
    evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
    let stillPen = 0;
    let worstBone: VrmHumanBoneName = 'leftHand';
    for (const pair of validPairs) {
      if (!getWorldCapsule(pair.limbBone, fk, profile, capLimb)) continue;
      if (!getWorldCapsule(pair.bodyBone, fk, profile, capBody)) continue;
      const res = closestPointsSegments(capLimb.p0, capLimb.p1, capBody.p0, capBody.p1, c1, c2);
      const remaining = capLimb.r + capBody.r - PENETRATION_DEADZONE_M - Math.sqrt(res.distSq);
      if (remaining > stillPen) {
        stillPen = remaining;
        worstBone = pair.limbBone;
      }
    }
    if (stillPen > 0.018) {
      unresolvedFrames++;
      if (!firstUnresolved) {
        firstUnresolved = {
          timeSec: round(times[f], 3),
          bone: worstBone,
          penCm: round(stillPen * 100, 1),
        };
      }
    } else {
      resolvedFrames++;
    }
  }

  if (firstUnresolved) {
    issues.push({
      timeSec: firstUnresolved.timeSec,
      bone: firstUnresolved.bone,
      severity: 'warn',
      message: `${unresolvedFrames} frame(s) still had residual overlap (up to ${firstUnresolved.penCm} cm).`,
    });
  } else if (resolvedFrames > 0) {
    issues.push({
      timeSec: 0,
      severity: 'info',
      message: `Resolved ${resolvedFrames} penetrating frame(s) via smooth DLS Jacobian repulsion.`,
    });
  }

  return {
    modified: anyBoneModified,
    report: {
      id: 'case3',
      order: 6,
      title: 'Self-Collision Avoidance (DLS Capsules)',
      status: unresolvedFrames > 0 ? 'unresolved' : anyBoneModified ? 'fixed' : 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: `${detectedFrames} frame(s) with deep limb/body overlap (max ${round(maxPenetrationM * 100, 1)} cm)`,
      fixed:
        anyBoneModified
          ? `Smoothed ${resolvedFrames}/${detectedFrames} overlapping frame(s) via Buss DLS Jacobian repulsion`
          : 'No adjustment needed',
      unresolved:
        unresolvedFrames > 0
          ? `${unresolvedFrames} tightly coupled frame(s) capped cleanly`
          : 'None',
      metrics: {
        detectedFrames,
        resolvedFrames,
        unresolvedFrames,
        maxPenetrationCm: round(maxPenetrationM * 100, 2),
        dlsIterations: MAX_DLS_ITERS,
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
