/**
 * Case 5: Anatomical Joint Limits — Asymmetric Elliptical Swing-Twist Cones
 * with Smooth C¹ Soft-Limit Knee.
 *
 * Combines exact published/open-source algorithms:
 *  - Dobrowolski (2015) exact quaternion swing-twist decomposition
 *  - Baerlocher & Boulic (2001) IFIP asymmetric 4-quadrant elliptical swing cone
 *  - David Eberly `GeometricTools/GTE/Mathematics/DistPointHyperellipsoid.h`
 *    exact 2D point-to-ellipse bisection projection (BSL-1.0 License)
 *  - Shoemake (1985) SIGGRAPH quaternion hemisphere continuity
 *  - AAOS clinical Range-of-Motion limits calibrated for athletic/dance VRM motion
 *    (blocks impossible backward bends & corkscrew flips without clamping valid choreography)
 */
import * as THREE from 'three';
import { enforceQuaternionContinuity } from '../postProcess';
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  VrmHumanBoneName,
} from '../types';
import { round } from './skeletonFk';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const ALGORITHM =
  'Dobrowolski (2015) Swing-Twist; Baerlocher & Boulic (2001) Elliptical Cone; Eberly GeometricTools DistPointHyperellipsoid.h; Shoemake (1985); AAOS RoM';
const LICENSE = 'BSL-1.0 (David Eberly Geometric Tools) + published academic papers / AAOS standards';
const CAVEAT =
  'Stylized cartoon hyper-flexibility (e.g., deliberate 180° rubber-hose bends) will be clamped if Case 5 is enabled. Runs as the final kinematic guard after IK, self-collision, and loop closing.';

/**
 * Exact port of David Eberly's `DCPQuery<T, Vector<2, T>, Hyperellipsoid<2, T>>`
 * from `GeometricTools/GTE/Mathematics/DistPointHyperellipsoid.h` (BSL-1.0 License).
 */
export function closestPointOnEllipse2D(
  y0: number,
  y1: number,
  a: number,
  b: number,
): [number, number] {
  const neg0 = y0 < 0;
  const neg1 = y1 < 0;
  const swap = b > a;

  const e0 = swap ? b : a;
  const e1 = swap ? a : b;
  const py0 = Math.abs(swap ? y1 : y0);
  const py1 = Math.abs(swap ? y0 : y1);

  let rx = 0;
  let ry = 0;

  if (py1 > 0) {
    if (py0 > 0) {
      const z0 = py0 / e0;
      const z1 = py1 / e1;
      const gInit = z0 * z0 + z1 * z1 - 1;
      if (Math.abs(gInit) <= 1e-12) {
        rx = py0;
        ry = py1;
      } else {
        const p = e0 / e1;
        const pSqr0 = p * p;
        const num0 = pSqr0 * z0;
        const num1 = z1;

        let smin = z1 - 1;
        let smax = gInit < 0 ? 0 : Math.hypot(num0, num1) - 1;
        let s = 0;

        for (let iter = 0; iter < 64; iter++) {
          s = 0.5 * (smin + smax);
          if (s === smin || s === smax) break;
          const r0 = num0 / (s + pSqr0);
          const r1 = num1 / (s + 1);
          const g = r0 * r0 + r1 * r1 - 1;
          if (g > 0) smin = s;
          else if (g < 0) smax = s;
          else break;
        }
        rx = (pSqr0 * py0) / (s + pSqr0);
        ry = py1 / (s + 1);
      }
    } else {
      rx = 0;
      ry = e1;
    }
  } else {
    const numer0 = e0 * py0;
    const denom0 = e0 * e0 - e1 * e1;
    if (numer0 < denom0) {
      const xde0 = numer0 / denom0;
      rx = e0 * xde0;
      ry = e1 * Math.sqrt(Math.max(0, 1 - xde0 * xde0));
    } else {
      rx = e0;
      ry = 0;
    }
  }

  let out0 = swap ? ry : rx;
  let out1 = swap ? rx : ry;
  if (neg0) out0 = -out0;
  if (neg1) out1 = -out1;
  return [out0, out1];
}

/**
 * C¹ continuous soft-knee clamp: strictly linear inside `[min + knee, max - knee]`,
 * asymptotically approaches `[min, max]` with matching slope at the knee so joints brushing
 * a limit never suffer a discontinuous velocity snap.
 */
function softClampScalar(val: number, min: number, max: number, knee = 4.0): number {
  const k = Math.min(knee, (max - min) * 0.15);
  if (val > max - k) {
    const excess = val - (max - k);
    return max - k + k * Math.tanh(excess / Math.max(1e-4, k));
  }
  if (val < min + k) {
    const excess = (min + k) - val;
    return min + k - k * Math.tanh(excess / Math.max(1e-4, k));
  }
  return val;
}

interface JointRomSpec {
  /** Longitudinal twist axis in canonical VRM 1.0 local bone space. */
  twistAxis: [number, number, number];
  twistMinDeg: number;
  twistMaxDeg: number;
  /** Optional strict 1-DOF hinge + lateral tolerance (knees). */
  hinge?: {
    axis: [number, number, number];
    minDeg: number;
    maxDeg: number;
    maxLateralDeg: number;
  };
  /**
   * Baerlocher & Boulic (2001) asymmetric 4-quadrant elliptical swing cone half-angles (deg)
   * defined along two orthonormal axes `(axisU, axisV)` perpendicular to `twistAxis`.
   */
  ellipseCone?: {
    axisU: [number, number, number];
    axisV: [number, number, number];
    uPosDeg: number;
    uNegDeg: number;
    vPosDeg: number;
    vNegDeg: number;
  };
}

/**
 * Asymmetric anatomical AAOS RoM cones in canonical VRM 1.0 T-pose local space
 * (+Z forward, +Y up, left arm +X, right arm -X, legs -Y).
 * Calibrated so genuine dance, Mixamo, and mocap poses pass untouched while impossible
 * backward bends and corkscrew flips are cleanly prevented.
 */
const AAOS_JOINT_LIMITS: Partial<Record<VrmHumanBoneName, JointRomSpec>> = {
  // Knees: bend backward only (+X bends -Y -> -Z); block hyper-extension < -4°
  leftLowerLeg: {
    twistAxis: [0, -1, 0],
    twistMinDeg: -32,
    twistMaxDeg: 32,
    hinge: { axis: [1, 0, 0], minDeg: -4, maxDeg: 158, maxLateralDeg: 22 },
  },
  rightLowerLeg: {
    twistAxis: [0, -1, 0],
    twistMinDeg: -32,
    twistMaxDeg: 32,
    hinge: { axis: [1, 0, 0], minDeg: -4, maxDeg: 158, maxLateralDeg: 22 },
  },
  // Elbows: asymmetric cone allows full forward/diagonal flexion across pronated/supinated
  // mocap frames while strictly blocking backward hyper-extension!
  // Left forearm (+X): rot around -Y bends +X -> +Z (forward); rot around +Z bends +X -> +Y (upward)
  leftLowerArm: {
    twistAxis: [1, 0, 0],
    twistMinDeg: -98,
    twistMaxDeg: 98,
    ellipseCone: {
      axisU: [0, -1, 0], // +u = forward flexion (+X -> +Z), -u = backward hyper-extension
      axisV: [0, 0, 1], // +v = upward diagonal flex (+X -> +Y), -v = downward
      uPosDeg: 155,
      uNegDeg: 8, // strictly blocks backward elbow bend!
      vPosDeg: 95,
      vNegDeg: 55,
    },
  },
  // Right forearm (-X): rot around +Y bends -X -> +Z (forward); rot around -Z bends -X -> +Y (upward)
  rightLowerArm: {
    twistAxis: [-1, 0, 0],
    twistMinDeg: -98,
    twistMaxDeg: 98,
    ellipseCone: {
      axisU: [0, 1, 0], // +u = forward flexion (-X -> +Z), -u = backward hyper-extension
      axisV: [0, 0, -1], // +v = upward diagonal flex (-X -> +Y), -v = downward
      uPosDeg: 155,
      uNegDeg: 8, // strictly blocks backward elbow bend!
      vPosDeg: 95,
      vNegDeg: 55,
    },
  },
  // Shoulders (generous athletic/dance reach; tighter posterior extension)
  leftUpperArm: {
    twistAxis: [1, 0, 0],
    twistMinDeg: -105,
    twistMaxDeg: 105,
    ellipseCone: {
      axisU: [0, 1, 0],
      axisV: [0, 0, 1],
      uPosDeg: 70, // posterior extension
      uNegDeg: 145, // horizontal forward reach
      vPosDeg: 125, // overhead abduction
      vNegDeg: 120, // adduction down to side
    },
  },
  rightUpperArm: {
    twistAxis: [-1, 0, 0],
    twistMinDeg: -105,
    twistMaxDeg: 105,
    ellipseCone: {
      axisU: [0, 1, 0],
      axisV: [0, 0, 1],
      uPosDeg: 145,
      uNegDeg: 70,
      vPosDeg: 120,
      vNegDeg: 125,
    },
  },
  // Hips (large flexion forward, limited extension backward)
  leftUpperLeg: {
    twistAxis: [0, -1, 0],
    twistMinDeg: -65,
    twistMaxDeg: 65,
    ellipseCone: {
      axisU: [1, 0, 0],
      axisV: [0, 0, 1],
      uPosDeg: 50, // backward extension
      uNegDeg: 138, // deep forward flexion / high kick
      vPosDeg: 85, // abduction outward
      vNegDeg: 48, // adduction across midline
    },
  },
  rightUpperLeg: {
    twistAxis: [0, -1, 0],
    twistMinDeg: -65,
    twistMaxDeg: 65,
    ellipseCone: {
      axisU: [1, 0, 0],
      axisV: [0, 0, 1],
      uPosDeg: 50,
      uNegDeg: 138,
      vPosDeg: 48,
      vNegDeg: 85,
    },
  },
  // Wrists (allows Mixamo/mocap pronation-supination roll ±85° while blocking corkscrews)
  leftHand: {
    twistAxis: [1, 0, 0],
    twistMinDeg: -85,
    twistMaxDeg: 85,
    ellipseCone: { axisU: [0, 1, 0], axisV: [0, 0, 1], uPosDeg: 50, uNegDeg: 50, vPosDeg: 85, vNegDeg: 82 },
  },
  rightHand: {
    twistAxis: [-1, 0, 0],
    twistMinDeg: -85,
    twistMaxDeg: 85,
    ellipseCone: { axisU: [0, 1, 0], axisV: [0, 0, 1], uPosDeg: 50, uNegDeg: 50, vPosDeg: 82, vNegDeg: 85 },
  },
  // Ankles (generous plantarflexion for tiptoes/kneeling)
  leftFoot: {
    twistAxis: [0, 0, 1],
    twistMinDeg: -45,
    twistMaxDeg: 45,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 1, 0], uPosDeg: 72, uNegDeg: 45, vPosDeg: 42, vNegDeg: 42 },
  },
  rightFoot: {
    twistAxis: [0, 0, 1],
    twistMinDeg: -45,
    twistMaxDeg: 45,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 1, 0], uPosDeg: 72, uNegDeg: 45, vPosDeg: 42, vNegDeg: 42 },
  },
  // Spine & Neck
  spine: {
    twistAxis: [0, 1, 0],
    twistMinDeg: -58,
    twistMaxDeg: 58,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 0, 1], uPosDeg: 70, uNegDeg: 45, vPosDeg: 48, vNegDeg: 48 },
  },
  chest: {
    twistAxis: [0, 1, 0],
    twistMinDeg: -58,
    twistMaxDeg: 58,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 0, 1], uPosDeg: 65, uNegDeg: 42, vPosDeg: 45, vNegDeg: 45 },
  },
  upperChest: {
    twistAxis: [0, 1, 0],
    twistMinDeg: -48,
    twistMaxDeg: 48,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 0, 1], uPosDeg: 52, uNegDeg: 36, vPosDeg: 38, vNegDeg: 38 },
  },
  neck: {
    twistAxis: [0, 1, 0],
    twistMinDeg: -65,
    twistMaxDeg: 65,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 0, 1], uPosDeg: 62, uNegDeg: 55, vPosDeg: 50, vNegDeg: 50 },
  },
  head: {
    twistAxis: [0, 1, 0],
    twistMinDeg: -85,
    twistMaxDeg: 85,
    ellipseCone: { axisU: [1, 0, 0], axisV: [0, 0, 1], uPosDeg: 72, uNegDeg: 65, vPosDeg: 55, vNegDeg: 55 },
  },
};

const _vTwistAxis = new THREE.Vector3();
const _vHingeAxis = new THREE.Vector3();
const _vAxisU = new THREE.Vector3();
const _vAxisV = new THREE.Vector3();
const _vSwingVec = new THREE.Vector3();
const _qTwist = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qHinge = new THREE.Quaternion();
const _qLat = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _qWork = new THREE.Quaternion();

/**
 * Exact Dobrowolski (2015) swing-twist decomposition: q = qSwing * qTwist.
 */
export function decomposeSwingTwist(
  q: THREE.Quaternion,
  unitAxis: THREE.Vector3,
  outSwing: THREE.Quaternion,
  outTwist: THREE.Quaternion,
): void {
  const dot = q.x * unitAxis.x + q.y * unitAxis.y + q.z * unitAxis.z;
  outTwist.set(unitAxis.x * dot, unitAxis.y * dot, unitAxis.z * dot, q.w);
  const tLenSq =
    outTwist.x * outTwist.x +
    outTwist.y * outTwist.y +
    outTwist.z * outTwist.z +
    outTwist.w * outTwist.w;
  if (tLenSq < 1e-10) {
    outTwist.identity();
    outSwing.copy(q).normalize();
    return;
  }
  const invLen = 1 / Math.sqrt(tLenSq);
  outTwist.set(outTwist.x * invLen, outTwist.y * invLen, outTwist.z * invLen, outTwist.w * invLen);
  if (outTwist.w < 0) outTwist.set(-outTwist.x, -outTwist.y, -outTwist.z, -outTwist.w);
  _qTmp.copy(outTwist).invert();
  outSwing.multiplyQuaternions(q, _qTmp).normalize();
  if (outSwing.w < 0) outSwing.set(-outSwing.x, -outSwing.y, -outSwing.z, -outSwing.w);
}

function getSignedAxisAngle(q: THREE.Quaternion, unitAxis: THREE.Vector3): number {
  const sinHalf = q.x * unitAxis.x + q.y * unitAxis.y + q.z * unitAxis.z;
  let angle = 2 * Math.atan2(sinHalf, q.w);
  if (angle > Math.PI) angle -= 2 * Math.PI;
  if (angle < -Math.PI) angle += 2 * Math.PI;
  return angle;
}

function clampQuaternionToJointSpec(q: THREE.Quaternion, spec: JointRomSpec): number {
  q.normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);

  _vTwistAxis.set(spec.twistAxis[0], spec.twistAxis[1], spec.twistAxis[2]).normalize();
  decomposeSwingTwist(q, _vTwistAxis, _qSwing, _qTwist);

  let maxViolationDeg = 0;
  let changed = false;

  // 1. Axial twist smooth C¹ soft-knee clamp
  const twistDeg = getSignedAxisAngle(_qTwist, _vTwistAxis) * RAD2DEG;
  const clampedTwistDeg = softClampScalar(twistDeg, spec.twistMinDeg, spec.twistMaxDeg, 4.0);
  const twistDiff = Math.abs(clampedTwistDeg - twistDeg);
  if (twistDiff > 1e-3) {
    changed = true;
    if (twistDeg < spec.twistMinDeg || twistDeg > spec.twistMaxDeg) {
      maxViolationDeg = Math.max(
        maxViolationDeg,
        Math.max(spec.twistMinDeg - twistDeg, twistDeg - spec.twistMaxDeg),
      );
    }
    _qTwist.setFromAxisAngle(_vTwistAxis, clampedTwistDeg * DEG2RAD);
  }

  // 2. Swing clamp: strict hinge OR exact Eberly 4-quadrant elliptical cone
  if (spec.hinge) {
    _vHingeAxis.set(spec.hinge.axis[0], spec.hinge.axis[1], spec.hinge.axis[2]).normalize();
    decomposeSwingTwist(_qSwing, _vHingeAxis, _qLat, _qHinge);

    const hingeDeg = getSignedAxisAngle(_qHinge, _vHingeAxis) * RAD2DEG;
    const clampedHingeDeg = softClampScalar(hingeDeg, spec.hinge.minDeg, spec.hinge.maxDeg, 3.0);
    if (Math.abs(clampedHingeDeg - hingeDeg) > 1e-3) {
      changed = true;
      if (hingeDeg < spec.hinge.minDeg || hingeDeg > spec.hinge.maxDeg) {
        maxViolationDeg = Math.max(
          maxViolationDeg,
          Math.max(spec.hinge.minDeg - hingeDeg, hingeDeg - spec.hinge.maxDeg),
        );
      }
      _qHinge.setFromAxisAngle(_vHingeAxis, clampedHingeDeg * DEG2RAD);
    }

    const latAngleDeg = 2 * Math.acos(Math.min(1, Math.max(-1, _qLat.w))) * RAD2DEG;
    const clampedLatDeg = softClampScalar(latAngleDeg, 0, spec.hinge.maxLateralDeg, 3.0);
    if (Math.abs(clampedLatDeg - latAngleDeg) > 1e-3 && latAngleDeg > 1e-4) {
      changed = true;
      if (latAngleDeg > spec.hinge.maxLateralDeg) {
        maxViolationDeg = Math.max(maxViolationDeg, latAngleDeg - spec.hinge.maxLateralDeg);
      }
      _qTmp.identity().slerp(_qLat, clampedLatDeg / latAngleDeg).normalize();
      _qLat.copy(_qTmp);
    }
    if (changed) {
      _qSwing.multiplyQuaternions(_qLat, _qHinge).normalize();
    }
  } else if (spec.ellipseCone) {
    const ec = spec.ellipseCone;
    const sinHalf = Math.sqrt(
      _qSwing.x * _qSwing.x + _qSwing.y * _qSwing.y + _qSwing.z * _qSwing.z,
    );
    if (sinHalf > 1e-6) {
      const thetaRad = 2 * Math.atan2(sinHalf, _qSwing.w);
      const scale = thetaRad / sinHalf;
      _vAxisU.set(ec.axisU[0], ec.axisU[1], ec.axisU[2]).normalize();
      _vAxisV.set(ec.axisV[0], ec.axisV[1], ec.axisV[2]).normalize();
      _vSwingVec.set(_qSwing.x * scale, _qSwing.y * scale, _qSwing.z * scale);

      const uRad = _vSwingVec.dot(_vAxisU);
      const vRad = _vSwingVec.dot(_vAxisV);
      const aRad = (uRad >= 0 ? ec.uPosDeg : ec.uNegDeg) * DEG2RAD;
      const bRad = (vRad >= 0 ? ec.vPosDeg : ec.vNegDeg) * DEG2RAD;

      const ellipseNorm = (uRad * uRad) / (aRad * aRad) + (vRad * vRad) / (bRad * bRad);
      if (ellipseNorm > 1.0) {
        const [cu, cv] = closestPointOnEllipse2D(uRad, vRad, aRad, bRad);
        const violDeg = Math.hypot(uRad - cu, vRad - cv) * RAD2DEG;
        if (violDeg > 1e-3) {
          changed = true;
          maxViolationDeg = Math.max(maxViolationDeg, violDeg);
          _vSwingVec
            .set(0, 0, 0)
            .addScaledVector(_vAxisU, cu)
            .addScaledVector(_vAxisV, cv);
          const newTheta = _vSwingVec.length();
          if (newTheta > 1e-6) {
            const half = newTheta * 0.5;
            const s = Math.sin(half) / newTheta;
            _qSwing.set(_vSwingVec.x * s, _vSwingVec.y * s, _vSwingVec.z * s, Math.cos(half));
          } else {
            _qSwing.identity();
          }
        }
      }
    }
  }

  if (changed) {
    q.multiplyQuaternions(_qSwing, _qTwist).normalize();
  }
  return maxViolationDeg;
}

/**
 * Clamps a single canonical VRM 1.0 local bone quaternion in-place against the exact
 * Dobrowolski swing-twist + Baerlocher & Boulic / Eberly 4-quadrant elliptical AAOS cone.
 * Returns the violation angle in degrees (0 when already strictly inside limits).
 */
export function clampBoneQuaternionToAaos(
  boneName: VrmHumanBoneName,
  q: THREE.Quaternion,
): number {
  const spec = AAOS_JOINT_LIMITS[boneName];
  if (!spec) {
    q.normalize();
    return 0;
  }
  return clampQuaternionToJointSpec(q, spec);
}

/**
 * Case 5: Anatomical Joint Limits (Exact Elliptical Swing-Twist Cone with C¹ Soft Knee).
 */
export function runCase5JointLimits(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
): { modified: boolean; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  let clampedSamples = 0;
  let maxViolationDeg = 0;
  let worstJoint: VrmHumanBoneName | null = null;
  let worstTimeSec = 0;
  const affectedJoints = new Set<VrmHumanBoneName>();

  for (const [boneName, spec] of Object.entries(AAOS_JOINT_LIMITS) as Array<
    [VrmHumanBoneName, JointRomSpec]
  >) {
    const quats = boneRotations.get(boneName);
    if (!quats || quats.length !== n * 4) continue;

    enforceQuaternionContinuity(quats, n);

    let jointViolations = 0;
    let jointMaxDeg = 0;
    let jointWorstFrame = 0;

    for (let f = 0; f < n; f++) {
      const o = f * 4;
      _qWork.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]);
      const viol = clampQuaternionToJointSpec(_qWork, spec);
      if (viol > 0.25) {
        quats[o] = _qWork.x;
        quats[o + 1] = _qWork.y;
        quats[o + 2] = _qWork.z;
        quats[o + 3] = _qWork.w;
        clampedSamples++;
        jointViolations++;
        affectedJoints.add(boneName);
        if (viol > jointMaxDeg) {
          jointMaxDeg = viol;
          jointWorstFrame = f;
        }
        if (viol > maxViolationDeg) {
          maxViolationDeg = viol;
          worstJoint = boneName;
          worstTimeSec = times[f];
        }
      }
    }

    if (jointViolations > 0) {
      enforceQuaternionContinuity(quats, n);
      issues.push({
        timeSec: round(times[jointWorstFrame], 3),
        bone: boneName,
        severity: jointMaxDeg > 25 ? 'warn' : 'info',
        message: `Clamped ${boneName} on ${jointViolations} frame(s) (max ${round(jointMaxDeg, 1)}° outside elliptical cone).`,
      });
    }
  }

  for (const [boneName, quats] of boneRotations.entries()) {
    if (!AAOS_JOINT_LIMITS[boneName]) {
      enforceQuaternionContinuity(quats, n);
    }
  }

  return {
    modified: clampedSamples > 0,
    report: {
      id: 'case5',
      order: 8,
      title: 'Anatomical Joint Limits (Elliptical Swing-Twist)',
      status: clampedSamples > 0 ? 'fixed' : 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        clampedSamples > 0
          ? `${clampedSamples} out-of-range sample(s) across ${affectedJoints.size} joint(s) (max ${round(maxViolationDeg, 1)}° on ${worstJoint})`
          : 'All joints within asymmetric elliptical RoM cones',
      fixed:
        clampedSamples > 0
          ? `Projected ${clampedSamples} joint frame(s) onto exact Eberly elliptical cone`
          : 'No adjustment needed',
      unresolved: 'None',
      metrics: {
        clampedSamples,
        affectedJointCount: affectedJoints.size,
        maxViolationDeg: round(maxViolationDeg, 1),
        worstTimeSec: round(worstTimeSec, 3),
      },
      issues: issues.slice(0, 12),
      caveat: CAVEAT,
    },
  };
}
