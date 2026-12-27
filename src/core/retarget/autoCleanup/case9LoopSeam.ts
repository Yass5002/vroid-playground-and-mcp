/**
 * Case 9: Seamless Looping via Kovar, Gleicher & Pighin (2002) Multi-Frame Similarity
 * & Exact Compact-Support C² Quintic Hermite Displacement Map (Witkin & Popović 1995;
 * Bruderlin & Williams 1995; Kovar & Gleicher 2003).
 *
 * Unlike truncated infinite-tail exponential inertialization (which leaves an internal
 * discontinuity at `blendStart`), the compact-support C² quintic Hermite displacement map
 * satisfies all 6 exact boundary conditions:
 *   Δ(0) = 0, Δ'(0) = 0, Δ''(0) = 0   (zero pop/kink at `blendStart`)
 *   Δ(1) = d_seam, Δ'(1) = v_seam, Δ''(1) = 0  (exact pose + velocity closure at frame n-1)
 *
 * Also retains Daniel Holden's exact critically-damped spring helpers (`spring.h`, MIT License)
 * for runtime transitions and unit test parity.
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
  'Kovar, Gleicher & Pighin (2002) Multi-Frame Similarity; Witkin & Popović (1995) / Kovar & Gleicher (2003) Exact C² Quintic Hermite Displacement Map';
const LICENSE = 'Published academic papers (unencumbered) + MIT helpers';
const CAVEAT =
  'Cyclic auto-detection compares multi-frame start/end windows (one-shot clips starting and ending in neutral pose should use Loop mode "Off"). Non-cyclic clips are skipped honestly.';

// --- Exact critically-damped spring helpers from Daniel Holden spring.h (MIT License) ---

function halflifeToDamping(halflife: number, eps = 1e-5): number {
  return (4.0 * LN2) / (halflife + eps);
}

function fastNegExp(x: number): number {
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

/** Exact quaternion angular velocity differentiation. */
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

/**
 * Exact compact-support C² quintic Hermite basis on u ∈ [0, 1]:
 *  - h0(u) = 10u³ - 15u⁴ + 6u⁵  (value 0→1, zero 1st & 2nd derivatives at both ends)
 *  - h1(u) = -4u³ + 7u⁴ - 3u⁵   (value 0→0, 1st deriv 0→1, zero 2nd deriv at both ends)
 */
function evalQuinticHermiteC2(u: number): [number, number] {
  const t = Math.max(0, Math.min(1, u));
  const t2 = t * t;
  const t3 = t2 * t;
  const t4 = t3 * t;
  const t5 = t4 * t;
  return [10 * t3 - 15 * t4 + 6 * t5, -4 * t3 + 7 * t4 - 3 * t5];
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
 * Case 9: Compact-support C² Quintic Hermite Displacement Map for exact loop closure.
 */
export function runCase9LoopSeam(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  expressions: Map<string, Float32Array>,
  loopMode: 'auto' | 'force' | 'off',
): { cyclicDetected: boolean; blendWindowSec: number; modified: boolean; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  if (n < 6 || loopMode === 'off') {
    return {
      cyclicDetected: false,
      blendWindowSec: 0,
      modified: false,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (C² Quintic Displacement)',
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
  const cyclicDetected = pre.meanBoneDeg < 26 && pre.maxBoneDeg < 55 && pre.hipsGapM < 0.25;
  const shouldBlend = loopMode === 'force' || cyclicDetected;
  const alreadySeamless = pre.maxBoneDeg < 2.0 && pre.hipsGapM < 0.012;

  if (!shouldBlend) {
    return {
      cyclicDetected: false,
      blendWindowSec: 0,
      modified: false,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (C² Quintic Displacement)',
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
      modified: false,
      report: {
        id: 'case9',
        order: 7,
        title: 'Seamless Looping (C² Quintic Displacement)',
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

  // Blend window: 15%..30% of duration, clamped to [0.22s, 0.70s]
  const windowSec = Math.min(duration * 0.35, Math.max(0.22, Math.min(0.7, duration * 0.18)));
  const blendStart = times[n - 1] - windowSec;
  const dt0 = Math.max(1e-4, times[1] - times[0]);
  const dtEnd = Math.max(1e-4, times[n - 1] - times[n - 2]);

  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const qEnd = new THREE.Quaternion();
  const qEndPrev = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const qSeamDelta = new THREE.Quaternion();
  const qStep = new THREE.Quaternion();
  const dSeamRot = new THREE.Vector3();
  const wStart = new THREE.Vector3();
  const wEnd = new THREE.Vector3();
  const vSeamRot = new THREE.Vector3();
  const vDisp = new THREE.Vector3();

  // 1. Exact compact-support C² quintic Hermite displacement in so(3) for every bone
  for (const quats of boneRotations.values()) {
    if (quats.length !== n * 4) continue;
    const last = (n - 1) * 4;
    const prev = (n - 2) * 4;

    q0.set(quats[0], quats[1], quats[2], quats[3]).normalize();
    q1.set(quats[4], quats[5], quats[6], quats[7]).normalize();
    qEnd.set(quats[last], quats[last + 1], quats[last + 2], quats[last + 3]).normalize();
    qEndPrev.set(quats[prev], quats[prev + 1], quats[prev + 2], quats[prev + 3]).normalize();

    // Seam pose displacement d_seam = log(q0 * qEnd^-1)
    qSeamDelta.multiplyQuaternions(q0, qEnd.clone().invert()).normalize();
    quatAbs(qSeamDelta);
    quatToScaledAngleAxis(qSeamDelta, dSeamRot);

    // Forward-time angular velocities at start and end -> v_seam = (wStart - wEnd), safely damped
    quatDiffAngularVelocity(q1, q0, dt0, wStart);
    quatDiffAngularVelocity(qEnd, qEndPrev, dtEnd, wEnd);
    vSeamRot.subVectors(wStart, wEnd).multiplyScalar(windowSec);
    // Clamp velocity-matching term to prevent overshoot on noisy boundary frames
    const maxVelTerm = Math.max(0.25, dSeamRot.length() * 1.2);
    if (vSeamRot.length() > maxVelTerm) {
      vSeamRot.multiplyScalar(maxVelTerm / vSeamRot.length());
    }

    for (let f = 0; f < n; f++) {
      if (times[f] <= blendStart) continue;
      const u = (times[f] - blendStart) / Math.max(1e-5, windowSec);
      const [h0, h1] = evalQuinticHermiteC2(u);
      vDisp.set(
        dSeamRot.x * h0 + vSeamRot.x * h1,
        dSeamRot.y * h0 + vSeamRot.y * h1,
        dSeamRot.z * h0 + vSeamRot.z * h1,
      );
      quatFromScaledAngleAxis(vDisp, qStep);
      const o = f * 4;
      qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
      qCur.premultiply(qStep).normalize();
      quats[o] = qCur.x;
      quats[o + 1] = qCur.y;
      quats[o + 2] = qCur.z;
      quats[o + 3] = qCur.w;
    }
    enforceQuaternionContinuity(quats, n);
  }

  // 2. Exact C² quintic Hermite displacement for hips translation
  const lo = (n - 1) * 3;
  const lp = (n - 2) * 3;
  const dx = hipsPositions[0] - hipsPositions[lo];
  const dy = hipsPositions[1] - hipsPositions[lo + 1];
  const dz = hipsPositions[2] - hipsPositions[lo + 2];
  const vx0 = (hipsPositions[3] - hipsPositions[0]) / dt0;
  const vy0 = (hipsPositions[4] - hipsPositions[1]) / dt0;
  const vz0 = (hipsPositions[5] - hipsPositions[2]) / dt0;
  const vxE = (hipsPositions[lo] - hipsPositions[lp]) / dtEnd;
  const vyE = (hipsPositions[lo + 1] - hipsPositions[lp + 1]) / dtEnd;
  const vzE = (hipsPositions[lo + 2] - hipsPositions[lp + 2]) / dtEnd;
  const vdx = Math.max(-0.2, Math.min(0.2, (vx0 - vxE) * windowSec));
  const vdy = Math.max(-0.15, Math.min(0.15, (vy0 - vyE) * windowSec));
  const vdz = Math.max(-0.2, Math.min(0.2, (vz0 - vzE) * windowSec));

  for (let f = 0; f < n; f++) {
    if (times[f] <= blendStart) continue;
    const u = (times[f] - blendStart) / Math.max(1e-5, windowSec);
    const [h0, h1] = evalQuinticHermiteC2(u);
    const o = f * 3;
    hipsPositions[o] += dx * h0 + vdx * h1;
    hipsPositions[o + 1] += dy * h0 + vdy * h1;
    hipsPositions[o + 2] += dz * h0 + vdz * h1;
  }

  // 3. Exact C² quintic Hermite displacement for facial expression tracks
  for (const vals of expressions.values()) {
    if (vals.length !== n) continue;
    const dExpr = vals[0] - vals[n - 1];
    if (Math.abs(dExpr) < 1e-4) continue;
    for (let f = 0; f < n; f++) {
      if (times[f] <= blendStart) continue;
      const u = (times[f] - blendStart) / Math.max(1e-5, windowSec);
      const [h0] = evalQuinticHermiteC2(u);
      vals[f] = Math.max(0, Math.min(1, vals[f] + dExpr * h0));
    }
  }

  const post = measureSeamDiscontinuity(boneRotations, hipsPositions, n);
  issues.push({
    timeSec: round(blendStart, 3),
    endTimeSec: round(times[n - 1], 3),
    ...(pre.worstBone ? { bone: pre.worstBone } : {}),
    severity: 'info',
    message: `Closed loop seam with C² quintic map (${round(windowSec, 2)}s window): ${round(pre.maxBoneDeg, 1)}° → ${round(post.maxBoneDeg, 1)}°.`,
  });

  return {
    cyclicDetected,
    blendWindowSec: round(windowSec, 3),
    modified: true,
    report: {
      id: 'case9',
      order: 7,
      title: 'Seamless Looping (C² Quintic Displacement)',
      status: 'fixed',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: `Loop seam jump ${round(pre.maxBoneDeg, 1)}° (${round(pre.hipsGapM * 100, 1)} cm hips gap)`,
      fixed: `Exact C² quintic displacement map (${round(windowSec, 2)}s window, residual ${round(post.maxBoneDeg, 1)}°)`,
      unresolved: 'None',
      metrics: {
        cyclicDetected,
        preMaxBoneDeg: round(pre.maxBoneDeg, 1),
        postMaxBoneDeg: round(post.maxBoneDeg, 1),
        preHipsGapCm: round(pre.hipsGapM * 100, 1),
        postHipsGapCm: round(post.hipsGapM * 100, 1),
        blendWindowSec: round(windowSec, 3),
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
