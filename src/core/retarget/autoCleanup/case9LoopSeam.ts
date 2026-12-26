/**
 * Case 9: Seamless Looping via Exact Critically-Damped Quaternion & Vector Inertialization.
 *
 * Ports verbatim math from Daniel Holden's `orangeduck/Motion-Matching` (`spring.h`, `quat.h`),
 * MIT License — Copyright (c) 2021 Daniel Holden.
 *
 * Unlike naive SLERP crossfades or position-only quintic fades, Holden's exact inertializer
 * decays BOTH the orientation/position offset AND the angular/linear velocity offset smoothly
 * to zero using an analytical timestep-invariant critically damped spring.
 */
import * as THREE from 'three';
import { enforceQuaternionContinuity } from '../postProcess';
import {
  FINGER_BONE_NAMES,
  type AutoCleanupCaseIssue,
  type AutoCleanupCaseReport,
  type VrmHumanBoneName,
} from '../types';
import { round } from './skeletonFk';

const LN2 = Math.LN2;
const RAD2DEG = 180 / Math.PI;
const FINGER_SET = new Set<string>(FINGER_BONE_NAMES);

const ALGORITHM =
  'Daniel Holden orangeduck/Motion-Matching (spring.h, quat.h) exact critically-damped inertialization (pose + velocity); Kovar & Gleicher (2003) similarity check';
const LICENSE = 'MIT License (Copyright 2021 Daniel Holden) + published paper (unencumbered)';
const CAVEAT =
  'Cyclic auto-detection uses a pose-gap threshold (one-shot clips starting and ending in neutral pose should use Loop mode "Off"). Non-cyclic clips are skipped honestly rather than smeared.';

// --- Exact ports from orangeduck/Motion-Matching spring.h & quat.h (MIT License) ---

function halflifeToDamping(halflife: number, eps = 1e-5): number {
  return (4.0 * LN2) / (halflife + eps);
}

function fastNegExp(x: number): number {
  // Use exact Math.exp for offline CPU accuracy (zero approximation error)
  return Math.exp(-x);
}

function quatAbs(q: THREE.Quaternion): THREE.Quaternion {
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  return q;
}

function quatExp(v: THREE.Vector3, out: THREE.Quaternion, eps = 1e-8): THREE.Quaternion {
  const halfAngle = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (halfAngle < eps) {
    return out.set(v.x, v.y, v.z, 1.0).normalize();
  }
  const c = Math.cos(halfAngle);
  const s = Math.sin(halfAngle) / halfAngle;
  return out.set(s * v.x, s * v.y, s * v.z, c).normalize();
}

function quatLog(q: THREE.Quaternion, out: THREE.Vector3, eps = 1e-8): THREE.Vector3 {
  const len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z);
  if (len < eps) {
    return out.set(q.x, q.y, q.z);
  }
  const halfAngle = Math.acos(Math.max(-1, Math.min(1, q.w)));
  const s = halfAngle / len;
  return out.set(q.x * s, q.y * s, q.z * s);
}

function quatFromScaledAngleAxis(v: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  return quatExp(_vHalf.copy(v).multiplyScalar(0.5), out);
}

function quatToScaledAngleAxis(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  return quatLog(q, out).multiplyScalar(2.0);
}

const _vHalf = new THREE.Vector3();
const _vJ0 = new THREE.Vector3();
const _vJ1 = new THREE.Vector3();
const _qDiff = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();

/** Exact scalar/vector critically damped spring decay (Holden spring.h). */
export function decaySpringDamperExactVec3(
  x: THREE.Vector3,
  v: THREE.Vector3,
  halflife: number,
  dt: number,
): void {
  const y = halflifeToDamping(halflife) * 0.5;
  _vJ1.set(v.x + x.x * y, v.y + x.y * y, v.z + x.z * y);
  const eydt = fastNegExp(y * dt);

  x.set(eydt * (x.x + _vJ1.x * dt), eydt * (x.y + _vJ1.y * dt), eydt * (x.z + _vJ1.z * dt));
  v.set(eydt * (v.x - _vJ1.x * y * dt), eydt * (v.y - _vJ1.y * y * dt), eydt * (v.z - _vJ1.z * y * dt));
}

/** Exact quaternion critically damped spring decay (Holden spring.h). */
export function decaySpringDamperExactQuat(
  x: THREE.Quaternion,
  v: THREE.Vector3,
  halflife: number,
  dt: number,
): void {
  const y = halflifeToDamping(halflife) * 0.5;
  quatToScaledAngleAxis(quatAbs(x.normalize()), _vJ0);
  _vJ1.set(v.x + _vJ0.x * y, v.y + _vJ0.y * y, v.z + _vJ0.z * y);
  const eydt = fastNegExp(y * dt);

  _vJ0.set(
    eydt * (_vJ0.x + _vJ1.x * dt),
    eydt * (_vJ0.y + _vJ1.y * dt),
    eydt * (_vJ0.z + _vJ1.z * dt),
  );
  quatFromScaledAngleAxis(_vJ0, x);
  v.set(
    eydt * (v.x - _vJ1.x * y * dt),
    eydt * (v.y - _vJ1.y * y * dt),
    eydt * (v.z - _vJ1.z * y * dt),
  );
}

/** Exact quaternion angular velocity differentiation (Holden quat.h). */
function quatDiffAngularVelocity(
  next: THREE.Quaternion,
  curr: THREE.Quaternion,
  dt: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  _qInv.copy(curr).invert();
  _qDiff.multiplyQuaternions(next, _qInv).normalize();
  quatAbs(_qDiff);
  return quatToScaledAngleAxis(_qDiff, out).divideScalar(Math.max(1e-5, dt));
}

/** Exact vector inertialize transition (Holden spring.h). */
export function inertializeTransitionVec3(
  offX: THREE.Vector3,
  offV: THREE.Vector3,
  srcX: THREE.Vector3,
  srcV: THREE.Vector3,
  dstX: THREE.Vector3,
  dstV: THREE.Vector3,
): void {
  offX.set(srcX.x + offX.x - dstX.x, srcX.y + offX.y - dstX.y, srcX.z + offX.z - dstX.z);
  offV.set(srcV.x + offV.x - dstV.x, srcV.y + offV.y - dstV.y, srcV.z + offV.z - dstV.z);
}

/** Exact quaternion inertialize transition (Holden spring.h). */
export function inertializeTransitionQuat(
  offQ: THREE.Quaternion,
  offW: THREE.Vector3,
  srcQ: THREE.Quaternion,
  srcW: THREE.Vector3,
  dstQ: THREE.Quaternion,
  dstW: THREE.Vector3,
): void {
  _qInv.copy(dstQ).invert();
  offQ.multiply(srcQ).multiply(_qInv).normalize();
  quatAbs(offQ);
  offW.set(offW.x + srcW.x - dstW.x, offW.y + srcW.y - dstW.y, offW.z + srcW.z - dstW.z);
}

function measureSeamDiscontinuity(
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  n: number,
): { maxBoneDeg: number; meanBoneDeg: number; hipsGapM: number; worstBone: VrmHumanBoneName | null } {
  const q0 = new THREE.Quaternion();
  const qN = new THREE.Quaternion();
  let maxBoneDeg = 0;
  let sumDeg = 0;
  let count = 0;
  let worstBone: VrmHumanBoneName | null = null;
  const last = (n - 1) * 4;

  for (const [bone, quats] of boneRotations.entries()) {
    if (FINGER_SET.has(bone) || quats.length !== n * 4) continue;
    q0.set(quats[0], quats[1], quats[2], quats[3]).normalize();
    qN.set(quats[last], quats[last + 1], quats[last + 2], quats[last + 3]).normalize();
    const dot = Math.min(1, Math.abs(q0.dot(qN)));
    const deg = 2 * Math.acos(dot) * RAD2DEG;
    sumDeg += deg;
    count++;
    if (deg > maxBoneDeg) {
      maxBoneDeg = deg;
      worstBone = bone;
    }
  }

  const lo = (n - 1) * 3;
  const hipsGapM =
    hipsPositions.length >= n * 3
      ? Math.hypot(
          hipsPositions[lo] - hipsPositions[0],
          hipsPositions[lo + 1] - hipsPositions[1],
          hipsPositions[lo + 2] - hipsPositions[2],
        )
      : 0;

  return {
    maxBoneDeg,
    meanBoneDeg: count > 0 ? sumDeg / count : 0,
    hipsGapM,
    worstBone,
  };
}

/**
 * Case 9: Applies Holden's exact critically-damped pose+velocity inertializer backwards
 * across the tail window so frame `n - 1` matches frame `0` in BOTH orientation/position
 * AND angular/linear velocity — leaving mid-clip frames completely untouched.
 */
export function runCase9LoopSeam(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  expressions: Map<string, Float32Array>,
  loopMode: 'auto' | 'force' | 'off',
): { cyclicDetected: boolean; blendWindowSec: number; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  if (n < 6 || loopMode === 'off') {
    return {
      cyclicDetected: false,
      blendWindowSec: 0,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (Holden Exact Inertialization)',
        status: loopMode === 'off' ? 'disabled' : 'skipped',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: loopMode === 'off' ? 'Loop seam cleanup turned off' : 'Clip too short to loop',
        fixed: 'None',
        unresolved: 'None',
        metrics: { cyclicDetected: false, blendWindowSec: 0 },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  const duration = times[n - 1] - times[0];
  const pre = measureSeamDiscontinuity(boneRotations, hipsPositions, n);
  const cyclicDetected = pre.meanBoneDeg < 28 && pre.maxBoneDeg < 58 && pre.hipsGapM < 0.25;
  const shouldBlend = loopMode === 'force' || cyclicDetected;
  const alreadySeamless = pre.maxBoneDeg < 2.0 && pre.hipsGapM < 0.012;

  if (!shouldBlend) {
    return {
      cyclicDetected: false,
      blendWindowSec: 0,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (Holden Exact Inertialization)',
        status: 'skipped',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: `One-shot clip (end gap ${round(pre.maxBoneDeg, 1)}°, hips ${round(pre.hipsGapM * 100, 1)} cm)`,
        fixed: 'Not cyclic — skipped to avoid distorting one-shot motion',
        unresolved: 'None',
        metrics: {
          cyclicDetected: false,
          preMaxBoneDeg: round(pre.maxBoneDeg, 1),
          preMeanBoneDeg: round(pre.meanBoneDeg, 1),
          preHipsGapCm: round(pre.hipsGapM * 100, 1),
          blendWindowSec: 0,
        },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  if (alreadySeamless) {
    return {
      cyclicDetected,
      blendWindowSec: 0,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (Holden Exact Inertialization)',
        status: 'clean',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: `Already seamless (gap ${round(pre.maxBoneDeg, 1)}°, ${round(pre.hipsGapM * 100, 1)} cm)`,
        fixed: 'No blend needed',
        unresolved: 'None',
        metrics: {
          cyclicDetected,
          preMaxBoneDeg: round(pre.maxBoneDeg, 1),
          preHipsGapCm: round(pre.hipsGapM * 100, 1),
          blendWindowSec: 0,
        },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  // Exact Holden inertializer executed in reverse time starting from t = duration:
  // `src` = frame 0 (target loop pose & backward velocity), `dst` = frame n-1.
  // Offsets decay exponentially backwards into the clip with zero pose & velocity snap at seam.
  const halflife = Math.max(0.04, Math.min(0.10, duration * 0.045));
  const windowSec = Math.min(duration * 0.45, halflife * 6.5);
  const blendStart = times[n - 1] - windowSec;

  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const qEnd = new THREE.Quaternion();
  const qEndPrev = new THREE.Quaternion();
  const qOff = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const wSrc = new THREE.Vector3();
  const wDst = new THREE.Vector3();
  const wOff = new THREE.Vector3();

  for (const quats of boneRotations.values()) {
    if (quats.length !== n * 4) continue;
    const last = (n - 1) * 4;
    const prev = (n - 2) * 4;
    const dt0 = Math.max(1e-4, times[1] - times[0]);
    const dtEnd = Math.max(1e-4, times[n - 1] - times[n - 2]);

    q0.set(quats[0], quats[1], quats[2], quats[3]).normalize();
    q1.set(quats[4], quats[5], quats[6], quats[7]).normalize();
    qEnd.set(quats[last], quats[last + 1], quats[last + 2], quats[last + 3]).normalize();
    qEndPrev.set(quats[prev], quats[prev + 1], quats[prev + 2], quats[prev + 3]).normalize();

    // Reverse-time angular velocities (going backward from f -> f-1)
    quatDiffAngularVelocity(q0, q1, dt0, wSrc);
    quatDiffAngularVelocity(qEndPrev, qEnd, dtEnd, wDst);

    qOff.identity();
    wOff.set(0, 0, 0);
    inertializeTransitionQuat(qOff, wOff, q0, wSrc, qEnd, wDst);

    // Apply exact seam pose at f = n - 1
    qCur.copy(q0);
    quats[last] = qCur.x;
    quats[last + 1] = qCur.y;
    quats[last + 2] = qCur.z;
    quats[last + 3] = qCur.w;

    for (let f = n - 2; f >= 0 && times[f] >= blendStart; f--) {
      const dt = Math.max(1e-4, times[f + 1] - times[f]);
      decaySpringDamperExactQuat(qOff, wOff, halflife, dt);
      const o = f * 4;
      qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
      qCur.premultiply(qOff).normalize();
      quats[o] = qCur.x;
      quats[o + 1] = qCur.y;
      quats[o + 2] = qCur.z;
      quats[o + 3] = qCur.w;
    }
    enforceQuaternionContinuity(quats, n);
  }

  // Exact Holden vector inertializer for hips translation (position + velocity)
  const p0 = new THREE.Vector3(hipsPositions[0], hipsPositions[1], hipsPositions[2]);
  const p1 = new THREE.Vector3(hipsPositions[3], hipsPositions[4], hipsPositions[5]);
  const lo = (n - 1) * 3;
  const lp = (n - 2) * 3;
  const pEnd = new THREE.Vector3(hipsPositions[lo], hipsPositions[lo + 1], hipsPositions[lo + 2]);
  const pEndPrev = new THREE.Vector3(hipsPositions[lp], hipsPositions[lp + 1], hipsPositions[lp + 2]);
  const dt0 = Math.max(1e-4, times[1] - times[0]);
  const dtEnd = Math.max(1e-4, times[n - 1] - times[n - 2]);
  const vSrc = p0.clone().sub(p1).divideScalar(dt0);
  const vDst = pEndPrev.clone().sub(pEnd).divideScalar(dtEnd);
  const offP = new THREE.Vector3(0, 0, 0);
  const offV = new THREE.Vector3(0, 0, 0);
  inertializeTransitionVec3(offP, offV, p0, vSrc, pEnd, vDst);

  hipsPositions[lo] = p0.x;
  hipsPositions[lo + 1] = p0.y;
  hipsPositions[lo + 2] = p0.z;
  for (let f = n - 2; f >= 0 && times[f] >= blendStart; f--) {
    const dt = Math.max(1e-4, times[f + 1] - times[f]);
    decaySpringDamperExactVec3(offP, offV, halflife, dt);
    const o = f * 3;
    hipsPositions[o] += offP.x;
    hipsPositions[o + 1] += offP.y;
    hipsPositions[o + 2] += offP.z;
  }

  // Exact scalar critically-damped decay for expression tracks
  for (const vals of expressions.values()) {
    if (vals.length !== n) continue;
    const xSrc = vals[0];
    const vSrcS = (vals[0] - vals[1]) / dt0;
    const xDst = vals[n - 1];
    const vDstS = (vals[n - 2] - vals[n - 1]) / dtEnd;
    let ox = xSrc - xDst;
    let ov = vSrcS - vDstS;
    vals[n - 1] = Math.max(0, Math.min(1, xSrc));
    for (let f = n - 2; f >= 0 && times[f] >= blendStart; f--) {
      const dt = Math.max(1e-4, times[f + 1] - times[f]);
      const y = halflifeToDamping(halflife) * 0.5;
      const j1 = ov + ox * y;
      const eydt = fastNegExp(y * dt);
      ox = eydt * (ox + j1 * dt);
      ov = eydt * (ov - j1 * y * dt);
      vals[f] = Math.max(0, Math.min(1, vals[f] + ox));
    }
  }

  const post = measureSeamDiscontinuity(boneRotations, hipsPositions, n);
  issues.push({
    timeSec: round(blendStart, 3),
    endTimeSec: round(times[n - 1], 3),
    ...(pre.worstBone ? { bone: pre.worstBone } : {}),
    severity: 'info',
    message: `Inertialized loop seam (pose+velocity, halflife ${round(halflife, 3)}s): ${round(pre.maxBoneDeg, 1)}° → ${round(post.maxBoneDeg, 1)}°.`,
  });

  return {
    cyclicDetected,
    blendWindowSec: round(windowSec, 3),
    report: {
      id: 'case9',
      order: 7,
      title: 'Seamless Looping (Holden Exact Inertialization)',
      status: 'fixed',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: `Loop seam jump ${round(pre.maxBoneDeg, 1)}° (${round(pre.hipsGapM * 100, 1)} cm hips gap)`,
      fixed: `Holden pose+velocity inertializer (halflife ${round(halflife, 3)}s, residual ${round(post.maxBoneDeg, 1)}°)`,
      unresolved: 'None',
      metrics: {
        cyclicDetected,
        preMaxBoneDeg: round(pre.maxBoneDeg, 1),
        postMaxBoneDeg: round(post.maxBoneDeg, 1),
        preHipsGapCm: round(pre.hipsGapM * 100, 1),
        postHipsGapCm: round(post.hipsGapM * 100, 1),
        halflifeSec: round(halflife, 3),
        blendWindowSec: round(windowSec, 3),
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
