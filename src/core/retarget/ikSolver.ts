import * as THREE from 'three';
import { enforceQuaternionContinuity } from './postProcess';
import type {
  FootPinConstraint,
  HandGestureTemplateId,
  HandPalmMode,
  HandPoseWindow,
  HandTargetConstraint,
  HandTargetSpace,
  PoseTweakEase,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from './types';

const DEG2RAD = Math.PI / 180;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_FWD = new THREE.Vector3(0, 0, 1);
const WORLD_RIGHT = new THREE.Vector3(-1, 0, 0);
const KNEE_LOCAL_POLE = new THREE.Vector3(0, 0, 1);
const ELBOW_LOCAL_POLE = new THREE.Vector3(0, 0, -1);

// Scratch objects reused inside solver functions to keep per-frame allocations near zero.
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vE = new THREE.Vector3();
const _vF = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vBodyRight = new THREE.Vector3();
const _vBodyUp = new THREE.Vector3();
const _vBodyFwd = new THREE.Vector3();
const _vAnchorPos = new THREE.Vector3();
const _vXAxis = new THREE.Vector3();
const _vYAxis = new THREE.Vector3();
const _vZAxis = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qUpperNew = new THREE.Quaternion();
const _qLowerNew = new THREE.Quaternion();
const _qAnchor = new THREE.Quaternion();
const _mBasis = new THREE.Matrix4();

export interface IkApplySummary {
  activeFootPins: number;
  activeHandTargets: number;
  derivedHandWindows: HandPoseWindow[];
}

export interface TwoBoneIkInput {
  parentWorldQuat: THREE.Quaternion;
  upperWorldPos: THREE.Vector3;
  midWorldPos: THREE.Vector3;
  endWorldPos: THREE.Vector3;
  upperWorldQuat: THREE.Quaternion;
  lowerWorldQuat: THREE.Quaternion;
  upperLocalQuatFk: THREE.Quaternion;
  lowerLocalQuatFk: THREE.Quaternion;
  /** Local rest offset of mid joint relative to upper joint. */
  midLocalRestOffset: THREE.Vector3;
  /** Local rest offset of end joint relative to mid joint. */
  endLocalRestOffset: THREE.Vector3;
  /** Target world position for the end joint. */
  targetWorldPos: THREE.Vector3;
  /** Desired world-space pole direction from chord toward mid joint (e.g. knee forward, elbow back-down). */
  poleHintWorldDir: THREE.Vector3;
  /** Anatomical bone-local pole axis aligned with pole direction (+Z for knee front, -Z for elbow back). */
  boneLocalPoleAxis: THREE.Vector3;
  /** Soft max reach ratio in (0.95..0.999] to prevent singular hyper-extension snaps. */
  maxReachRatio?: number;
  /**
   * When true, uses Kallmann (2008) / Tolani et al. (2000) swivel- and twist-preserving
   * analytical 2-bone IK: preserves the animation's existing FK bend plane and axial twist
   * (exact identity when target == endPos), blending toward poleHintWorldDir only near straight-limb singularity.
   */
  preserveFkPose?: boolean;
}

export interface TwoBoneIkOutput {
  upperLocalQuat: THREE.Quaternion;
  lowerLocalQuat: THREE.Quaternion;
  upperWorldQuat: THREE.Quaternion;
  lowerWorldQuat: THREE.Quaternion;
  solvedMidPos: THREE.Vector3;
  solvedEndPos: THREE.Vector3;
  reachable: boolean;
}

function applyEase(u: number, ease: PoseTweakEase): number {
  const c = Math.max(0, Math.min(1, u));
  if (ease === 'linear') return c;
  if (ease === 'easeInOut') return 0.5 - 0.5 * Math.cos(Math.PI * c);
  return c * c * (3 - 2 * c);
}

export function evaluateEnvelopeWeight(
  t: number,
  startSec: number,
  endSec: number,
  fadeInSec: number,
  fadeOutSec: number,
  ease: PoseTweakEase,
): number {
  const start = Math.min(startSec, endSec);
  const end = Math.max(startSec, endSec);
  const span = end - start;
  if (span <= 1e-6) return 0;
  if (t < start - 1e-6 || t > end + 1e-6) return 0;

  let fi = Math.max(0, fadeInSec);
  let fo = Math.max(0, fadeOutSec);
  if (fi + fo > span) {
    const scale = span / (fi + fo);
    fi *= scale;
    fo *= scale;
  }

  let wIn = 1;
  if (fi > 1e-6) {
    if (t <= start) return 0;
    if (t < start + fi) wIn = applyEase((t - start) / fi, ease);
  }
  let wOut = 1;
  if (fo > 1e-6) {
    if (t >= end) return 0;
    if (t > end - fo) wOut = applyEase((end - t) / fo, ease);
  }
  return Math.max(0, Math.min(1, Math.min(wIn, wOut)));
}

function getEffectiveBoneOffset(
  bone: RetargetedBoneNode,
  scaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): THREE.Vector3 {
  const hint = targetVrmHints?.restBoneTranslations?.[bone.vrmBone];
  if (hint) {
    return new THREE.Vector3(hint[0], hint[1], hint[2]);
  }
  if (bone.vrmBone === 'hips') {
    return new THREE.Vector3(
      bone.restTranslation[0],
      bone.restTranslation[1],
      bone.restTranslation[2],
    );
  }
  return new THREE.Vector3(
    bone.restTranslation[0] * scaleFactor,
    bone.restTranslation[1] * scaleFactor,
    bone.restTranslation[2] * scaleFactor,
  );
}

function shortestArcQuat(fromUnit: THREE.Vector3, toUnit: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const dot = Math.max(-1, Math.min(1, fromUnit.dot(toUnit)));
  if (dot > 0.999999) {
    return out.identity();
  }
  if (dot < -0.999999) {
    // Pick a stable perpendicular axis
    _vF.set(1, 0, 0);
    if (Math.abs(fromUnit.x) > 0.9) _vF.set(0, 1, 0);
    _vF.crossVectors(fromUnit, _vF).normalize();
    return out.setFromAxisAngle(_vF, Math.PI);
  }
  return out.setFromUnitVectors(fromUnit, toUnit).normalize();
}

/**
 * Analytical 2-bone IK solver using exact law-of-cosines + pole-plane twist alignment.
 * Guarantees end-effector convergence to the clamped target within floating-point precision
 * while keeping knee/elbow bend orientation clean and free of twist flips.
 */
export function solveTwoBoneIkWorld(
  input: TwoBoneIkInput,
  out: TwoBoneIkOutput,
): boolean {
  const l1 = input.midLocalRestOffset.length();
  const l2 = input.endLocalRestOffset.length();
  if (l1 < 1e-4 || l2 < 1e-4) return false;

  const maxReachRatio = input.maxReachRatio ?? 0.996;
  const minDist = Math.abs(l1 - l2) + 1e-3;
  const maxDist = (l1 + l2) * maxReachRatio;

  _vD.subVectors(input.targetWorldPos, input.upperWorldPos);
  const rawDist = _vD.length();
  if (rawDist < 1e-6) {
    _vD.subVectors(input.endWorldPos, input.upperWorldPos);
    if (_vD.lengthSq() < 1e-8) _vD.set(0, -1, 0);
  }
  _vD.normalize();

  const reachable = rawDist <= maxDist && rawDist >= minDist;
  const d = Math.max(minDist, Math.min(maxDist, rawDist));

  // Law of cosines for angle at upper joint between chord and upper bone
  const cosAlpha = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // Project pole hint orthogonal to chord direction _vD
  _vPole.copy(input.poleHintWorldDir);
  _vPole.addScaledVector(_vD, -_vPole.dot(_vD));
  if (_vPole.lengthSq() < 1e-6) {
    // Fallback to current bend plane
    _vPole.subVectors(input.midWorldPos, input.upperWorldPos);
    _vPole.addScaledVector(_vD, -_vPole.dot(_vD));
  }
  if (_vPole.lengthSq() < 1e-6) {
    _vPole.set(0, 0, 1);
    _vPole.addScaledVector(_vD, -_vPole.dot(_vD));
    if (_vPole.lengthSq() < 1e-6) {
      _vPole.set(0, 1, 0);
      _vPole.addScaledVector(_vD, -_vPole.dot(_vD));
    }
  }
  _vPole.normalize();

  if (input.preserveFkPose) {
    // Extract existing FK bend plane normal and rotate with the chord so swivel angle is preserved
    _vC.subVectors(input.endWorldPos, input.upperWorldPos);
    const fkChordLen = _vC.length();
    if (fkChordLen > 1e-5) {
      _vC.multiplyScalar(1 / fkChordLen);
      _vE.subVectors(input.midWorldPos, input.upperWorldPos);
      _vE.addScaledVector(_vC, -_vE.dot(_vC));
      const fkSinBend = _vE.length() / l1;
      if (fkSinBend > 1e-4) {
        _vE.normalize();
        shortestArcQuat(_vC, _vD, _qA);
        _vE.applyQuaternion(_qA);
        _vE.addScaledVector(_vD, -_vE.dot(_vD));
        if (_vE.lengthSq() > 1e-6) {
          _vE.normalize();
          const u = Math.min(1, Math.max(0, fkSinBend / 0.12));
          const fkWeight = u * u * (3 - 2 * u);
          if (fkWeight >= 0.999) {
            _vPole.copy(_vE);
          } else {
            // Avoid canceling antiparallel pole vectors near straight-limb singularity
            if (_vE.dot(_vPole) < -0.3) {
              // Keep anatomical pole when leg/arm was slightly hyper-extended
            } else {
              _vPole.lerp(_vE, fkWeight);
              if (_vPole.lengthSq() > 1e-6) _vPole.normalize();
            }
          }
        }
      }
    }
  }

  // Solved mid joint position B' and clamped end position T'
  out.solvedMidPos
    .copy(input.upperWorldPos)
    .addScaledVector(_vD, l1 * cosAlpha)
    .addScaledVector(_vPole, l1 * sinAlpha);
  out.solvedEndPos.copy(input.upperWorldPos).addScaledVector(_vD, d);

  // Desired unit directions for upper (u1New) and lower (u2New) segments
  _vA.subVectors(out.solvedMidPos, input.upperWorldPos).normalize(); // u1New
  _vB.subVectors(out.solvedEndPos, out.solvedMidPos).normalize(); // u2New

  // Current upper bone direction from upperWorldQuat * restDir1
  _vC.copy(input.midLocalRestOffset).normalize().applyQuaternion(input.upperWorldQuat).normalize();
  shortestArcQuat(_vC, _vA, _qA);
  _qUpperNew.multiplyQuaternions(_qA, input.upperWorldQuat).normalize();

  if (input.preserveFkPose) {
    // Minimal world-space shortest-arc update on lower bone: preserves exact forearm/shin axial twist
    _vE.copy(input.endLocalRestOffset).normalize().applyQuaternion(input.lowerWorldQuat).normalize();
    shortestArcQuat(_vE, _vB, _qB);
    _qLowerNew.multiplyQuaternions(_qB, input.lowerWorldQuat).normalize();
    _qC.copy(_qUpperNew).invert();
    out.lowerLocalQuat.multiplyQuaternions(_qC, _qLowerNew).normalize();
  } else {
    // Twist-align upper bone around u1New so anatomical pole axis faces the bend plane _vPole
    _vC.copy(input.boneLocalPoleAxis).applyQuaternion(_qUpperNew);
    _vC.addScaledVector(_vA, -_vC.dot(_vA));
    _vE.copy(_vPole).addScaledVector(_vA, -_vPole.dot(_vA));
    if (_vC.lengthSq() > 1e-6 && _vE.lengthSq() > 1e-6) {
      _vC.normalize();
      _vE.normalize();
      const dotTwist = Math.max(-1, Math.min(1, _vC.dot(_vE)));
      _vF.crossVectors(_vC, _vE);
      const sinTwist = _vF.dot(_vA);
      const twistAngle = Math.atan2(sinTwist, dotTwist);
      if (Math.abs(twistAngle) > 1e-5) {
        _qB.setFromAxisAngle(_vA, twistAngle);
        _qUpperNew.premultiply(_qB).normalize();
      }
    }

    // Pure anatomical hinge for lower bone (zero FK holonomy twist, zero lateral elbow/knee break):
    // Transform u2New into _qUpperNew local space and rotate restDir2 -> localU2New from identity.
    _qC.copy(_qUpperNew).invert();
    _vC.copy(_vB).applyQuaternion(_qC).normalize(); // localU2New
    _vE.copy(input.endLocalRestOffset).normalize(); // restDir2
    shortestArcQuat(_vE, _vC, out.lowerLocalQuat);
    _qLowerNew.multiplyQuaternions(_qUpperNew, out.lowerLocalQuat).normalize();
  }

  // Convert solved upper world rotation back into parent-local bone space
  _qParentInv.copy(input.parentWorldQuat).invert();
  out.upperWorldQuat.copy(_qUpperNew);
  out.lowerWorldQuat.copy(_qLowerNew);
  out.upperLocalQuat.multiplyQuaternions(_qParentInv, _qUpperNew).normalize();
  out.reachable = reachable;
  return true;
}

/**
 * Extracts signed axial twist angle in radians ([-pi, pi]) of quaternion `q` around `unitAxis`
 * using canonical swing-twist decomposition.
 */
function extractAxialTwistRad(q: THREE.Quaternion, unitAxis: THREE.Vector3): number {
  const dot = q.x * unitAxis.x + q.y * unitAxis.y + q.z * unitAxis.z;
  const px = unitAxis.x * dot;
  const py = unitAxis.y * dot;
  const pz = unitAxis.z * dot;
  const len = Math.sqrt(px * px + py * py + pz * pz + q.w * q.w);
  if (len < 1e-7) return 0;
  let w = q.w / len;
  let sinHalf = dot / len;
  if (w < 0) {
    w = -w;
    sinHalf = -sinHalf;
  }
  return 2 * Math.atan2(sinHalf, w);
}

/**
 * Clamps a quaternion's total rotation angle to `maxAngleRad` while keeping its rotation axis.
 */
function clampQuatAngle(q: THREE.Quaternion, maxAngleRad: number): THREE.Quaternion {
  q.normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const angle = 2 * Math.acos(Math.min(1, Math.max(-1, q.w)));
  if (angle <= maxAngleRad || angle < 1e-6) return q;
  const t = maxAngleRad / angle;
  _qB.identity().slerp(q, t).normalize();
  return q.copy(_qB);
}

interface SkeletonFkCache {
  order: VrmHumanBoneName[];
  parentOf: Map<VrmHumanBoneName, VrmHumanBoneName | null>;
  localOffset: Map<VrmHumanBoneName, THREE.Vector3>;
  worldPos: Map<VrmHumanBoneName, THREE.Vector3>;
  worldQuat: Map<VrmHumanBoneName, THREE.Quaternion>;
  soleOffset: Map<VrmHumanBoneName, number>;
}

function buildSkeletonFkCache(
  bones: readonly RetargetedBoneNode[],
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): SkeletonFkCache {
  const boneMap = new Map<VrmHumanBoneName, RetargetedBoneNode>();
  for (const b of bones) boneMap.set(b.vrmBone, b);

  // Topological sort (parents before children)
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

  for (const name of order) {
    const b = boneMap.get(name)!;
    parentOf.set(name, b.parentVrmBone && boneMap.has(b.parentVrmBone) ? b.parentVrmBone : null);
    localOffset.set(name, getEffectiveBoneOffset(b, limbScaleFactor, targetVrmHints));
    worldPos.set(name, new THREE.Vector3());
    worldQuat.set(name, new THREE.Quaternion());
  }

  // Compute rest-pose sole clearances (distance from ankle/toe bone down to floor y = 0)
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

  return { order, parentOf, localOffset, worldPos, worldQuat, soleOffset };
}

function evaluateSkeletonFkFrame(
  fk: SkeletonFkCache,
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
    const rotArr = boneRotations.get(name);
    if (rotArr && o4 + 3 < rotArr.length) {
      _qA.set(rotArr[o4], rotArr[o4 + 1], rotArr[o4 + 2], rotArr[o4 + 3]).normalize();
    } else {
      _qA.identity();
    }

    if (name === 'hips' || !parent) {
      pos.set(hipsPositions[o3], hipsPositions[o3 + 1], hipsPositions[o3 + 2]);
      quat.copy(_qA);
    } else {
      const pPos = fk.worldPos.get(parent)!;
      const pQuat = fk.worldQuat.get(parent)!;
      pos.copy(fk.localOffset.get(name)!).applyQuaternion(pQuat).add(pPos);
      quat.multiplyQuaternions(pQuat, _qA).normalize();
    }
  }
}

function readLocalQuat(
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  frame: number,
  out: THREE.Quaternion,
): THREE.Quaternion {
  const arr = boneRotations.get(bone);
  if (!arr) return out.identity();
  const o = frame * 4;
  return out.set(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]).normalize();
}

function blendWriteLocalQuat(
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  frame: number,
  targetQuat: THREE.Quaternion,
  weight: number,
): void {
  const arr = boneRotations.get(bone);
  if (!arr || weight <= 1e-5) return;
  const o = frame * 4;
  _qA.set(arr[o], arr[o + 1], arr[o + 2], arr[o + 3]).normalize();
  _qB.copy(targetQuat).normalize();
  if (_qA.dot(_qB) < 0) {
    _qB.set(-_qB.x, -_qB.y, -_qB.z, -_qB.w);
  }
  if (weight >= 0.9999) {
    _qA.copy(_qB);
  } else {
    _qA.slerp(_qB, weight).normalize();
  }
  arr[o] = _qA.x;
  arr[o + 1] = _qA.y;
  arr[o + 2] = _qA.z;
  arr[o + 3] = _qA.w;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function findNearestFrame(times: Float32Array, targetSec: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i] - targetSec);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Applies airborne parabolic gravity arcs and planted 2-bone Leg IK foot contact pins.
 */
export function applyFootPinConstraints(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  footPins: readonly FootPinConstraint[],
  targetVrmHints?: TargetVrmRetargetHints | null,
): number {
  const frameCount = times.length;
  if (frameCount === 0 || footPins.length === 0) return 0;

  const enabledPins = footPins.filter((p) => p.enabled && p.endSec > p.startSec + 1e-4);
  if (enabledPins.length === 0) return 0;

  const fk = buildSkeletonFkCache(bones, limbScaleFactor, targetVrmHints);
  if (!fk.worldPos.has('hips')) return 0;

  let appliedCount = 0;
  const modifiedBones = new Set<VrmHumanBoneName>();

  // Pass 1: Airborne parabolic gravity arcs on hips.y
  for (const pin of enabledPins) {
    if (pin.mode !== 'airborne') continue;
    const fStart = findNearestFrame(times, pin.startSec);
    const fEnd = findNearestFrame(times, pin.endSec);
    if (fEnd <= fStart + 1) continue;

    const t0 = times[fStart];
    const t1 = times[fEnd];
    const T = Math.max(0.05, t1 - t0);
    const y0 = hipsPositions[fStart * 3 + 1];
    const y1 = hipsPositions[fEnd * 3 + 1];
    const g = Math.max(1, Math.min(30, pin.gravityMps2 ?? 9.81));

    // Exact ballistic vertical trajectory passing through (t0, y0) and (t1, y1) under gravity g:
    // y(tau) = y0 + v0 * tau - 0.5 * g * tau^2, with v0 = (y1 - y0)/T + 0.5 * g * T
    const v0 = (y1 - y0) / T + 0.5 * g * T;
    let touched = false;
    for (let f = fStart; f <= fEnd; f++) {
      const tau = times[f] - t0;
      const yParabola = y0 + v0 * tau - 0.5 * g * tau * tau;
      const w = evaluateEnvelopeWeight(
        times[f],
        pin.startSec,
        pin.endSec,
        pin.fadeInSec,
        pin.fadeOutSec,
        pin.ease,
      );
      if (w <= 1e-5) continue;
      const curY = hipsPositions[f * 3 + 1];
      hipsPositions[f * 3 + 1] = curY + (yParabola - curY) * w;
      touched = true;
    }
    if (touched) appliedCount++;
  }

  // Pass 2: Planted 2-bone Leg IK foot pins
  const plantPins = enabledPins.filter((p) => p.mode === 'plant');
  if (plantPins.length === 0) return appliedCount;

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
  const qFootFk = new THREE.Quaternion();
  const qFootWorldCur = new THREE.Quaternion();
  const qFootLevel = new THREE.Quaternion();
  const qFootLocalLevel = new THREE.Quaternion();
  const qLowerInv = new THREE.Quaternion();

  const sides: Array<{
    side: 'left' | 'right';
    upper: VrmHumanBoneName;
    lower: VrmHumanBoneName;
    foot: VrmHumanBoneName;
  }> = [
    { side: 'left', upper: 'leftUpperLeg', lower: 'leftLowerLeg', foot: 'leftFoot' },
    { side: 'right', upper: 'rightUpperLeg', lower: 'rightLowerLeg', foot: 'rightFoot' },
  ];

  // Pre-compute planted XZ anchor per pin + side using median foot XZ across the core plant window
  const pinAnchors = new Map<string, { x: number; z: number }>();
  for (const pin of plantPins) {
    const targetSides = pin.foot === 'both' ? (['left', 'right'] as const) : ([pin.foot] as const);
    for (const side of targetSides) {
      const footBone: VrmHumanBoneName = side === 'left' ? 'leftFoot' : 'rightFoot';
      if (!fk.worldPos.has(footBone)) continue;
      const xs: number[] = [];
      const zs: number[] = [];
      for (let f = 0; f < frameCount; f++) {
        const w = evaluateEnvelopeWeight(
          times[f],
          pin.startSec,
          pin.endSec,
          pin.fadeInSec,
          pin.fadeOutSec,
          pin.ease,
        );
        if (w < 0.5) continue;
        evaluateSkeletonFkFrame(fk, boneRotations, hipsPositions, f);
        const fp = fk.worldPos.get(footBone)!;
        xs.push(fp.x);
        zs.push(fp.z);
      }
      if (xs.length === 0) {
        const fMid = findNearestFrame(times, 0.5 * (pin.startSec + pin.endSec));
        evaluateSkeletonFkFrame(fk, boneRotations, hipsPositions, fMid);
        const fp = fk.worldPos.get(footBone)!;
        xs.push(fp.x);
        zs.push(fp.z);
      }
      pinAnchors.set(`${pin.id}:${side}`, { x: median(xs), z: median(zs) });
    }
  }

  const touchedPinIds = new Set<string>();

  for (let f = 0; f < frameCount; f++) {
    const t = times[f];

    // Check which plant pins are active at frame f
    const activeForFrame: Array<{ pin: FootPinConstraint; weight: number }> = [];
    for (const pin of plantPins) {
      const w = evaluateEnvelopeWeight(
        t,
        pin.startSec,
        pin.endSec,
        pin.fadeInSec,
        pin.fadeOutSec,
        pin.ease,
      );
      if (w > 1e-4) {
        activeForFrame.push({ pin, weight: w });
      }
    }
    if (activeForFrame.length === 0) continue;

    evaluateSkeletonFkFrame(fk, boneRotations, hipsPositions, f);

    // Gentle hips.y reach assist: if a pinned foot target lies below maximum leg reach,
    // lower hips just enough so the planted foot touches the floor cleanly without hyper-extending.
    let requiredHipsDrop = 0;
    for (const { side, upper, lower, foot } of sides) {
      if (!fk.worldPos.has(upper) || !fk.worldPos.has(lower) || !fk.worldPos.has(foot)) continue;
      let maxW = 0;
      let targetY = 0;
      let targetX = 0;
      let targetZ = 0;
      const footCur = fk.worldPos.get(foot)!;
      const soleOff = fk.soleOffset.get(foot) ?? 0;

      for (const { pin, weight } of activeForFrame) {
        if (pin.foot !== 'both' && pin.foot !== side) continue;
        if (weight > maxW) {
          maxW = weight;
          const anchor = pinAnchors.get(`${pin.id}:${side}`);
          targetX = pin.lockXZ && anchor ? anchor.x : footCur.x;
          targetZ = pin.lockXZ && anchor ? anchor.z : footCur.z;
          targetY = pin.floorYMm / 1000 + soleOff;
        }
      }
      if (maxW <= 1e-4) continue;

      const hipPos = fk.worldPos.get(upper)!;
      const l1 = fk.localOffset.get(lower)!.length();
      const l2 = fk.localOffset.get(foot)!.length();
      const safeReach = (l1 + l2) * 0.985;
      const dx = targetX - hipPos.x;
      const dz = targetZ - hipPos.z;
      const horizSq = dx * dx + dz * dz;
      const dy = hipPos.y - targetY;
      const dist = Math.sqrt(horizSq + dy * dy);
      if (dist > safeReach && dy > 0) {
        const maxVert = Math.sqrt(Math.max(0.01, safeReach * safeReach - Math.min(horizSq, safeReach * safeReach * 0.92)));
        const drop = Math.max(0, dy - maxVert) * maxW;
        if (drop > requiredHipsDrop) requiredHipsDrop = Math.min(0.28, drop);
      }
    }

    if (requiredHipsDrop > 1e-4) {
      hipsPositions[f * 3 + 1] -= requiredHipsDrop;
      evaluateSkeletonFkFrame(fk, boneRotations, hipsPositions, f);
    }

    const hipsWorldQuat = fk.worldQuat.get('hips')!;

    // Solve 2-bone Leg IK for each active pinned foot
    for (const { side, upper, lower, foot } of sides) {
      if (!fk.worldPos.has(upper) || !fk.worldPos.has(lower) || !fk.worldPos.has(foot)) continue;
      const parentBone = fk.parentOf.get(upper) ?? 'hips';
      const parentWorldQuat = fk.worldQuat.get(parentBone) ?? hipsWorldQuat;

      let chosenPin: FootPinConstraint | null = null;
      let chosenWeight = 0;
      for (const { pin, weight } of activeForFrame) {
        if (pin.foot !== 'both' && pin.foot !== side) continue;
        if (weight > chosenWeight) {
          chosenWeight = weight;
          chosenPin = pin;
        }
      }
      if (!chosenPin || chosenWeight <= 1e-4) continue;

      const footCur = fk.worldPos.get(foot)!;
      const soleOff = fk.soleOffset.get(foot) ?? 0;
      const anchor = pinAnchors.get(`${chosenPin.id}:${side}`);

      _vTarget.set(
        chosenPin.lockXZ && anchor ? anchor.x : footCur.x,
        chosenPin.floorYMm / 1000 + soleOff,
        chosenPin.lockXZ && anchor ? anchor.z : footCur.z,
      );

      // Knee forward pole: hips +Z projected slightly outward for natural stance
      _vPole.copy(WORLD_FWD).applyQuaternion(hipsWorldQuat);
      _vPole.y = Math.max(-0.2, Math.min(0.2, _vPole.y));
      if (_vPole.lengthSq() < 1e-5) _vPole.set(0, 0, 1);
      _vPole.normalize();

      readLocalQuat(boneRotations, upper, f, qUpperFk);
      readLocalQuat(boneRotations, lower, f, qLowerFk);

      const solved = solveTwoBoneIkWorld(
        {
          parentWorldQuat,
          upperWorldPos: fk.worldPos.get(upper)!,
          midWorldPos: fk.worldPos.get(lower)!,
          endWorldPos: footCur,
          upperWorldQuat: fk.worldQuat.get(upper)!,
          lowerWorldQuat: fk.worldQuat.get(lower)!,
          upperLocalQuatFk: qUpperFk,
          lowerLocalQuatFk: qLowerFk,
          midLocalRestOffset: fk.localOffset.get(lower)!,
          endLocalRestOffset: fk.localOffset.get(foot)!,
          targetWorldPos: _vTarget,
          poleHintWorldDir: _vPole,
          boneLocalPoleAxis: KNEE_LOCAL_POLE,
        },
        ikOut,
      );

      if (!solved) continue;

      blendWriteLocalQuat(boneRotations, upper, f, ikOut.upperLocalQuat, chosenWeight);
      blendWriteLocalQuat(boneRotations, lower, f, ikOut.lowerLocalQuat, chosenWeight);
      modifiedBones.add(upper);
      modifiedBones.add(lower);

      // Level the foot sole parallel to floor while preserving foot yaw heading
      if (chosenPin.ankleLevel && boneRotations.has(foot)) {
        readLocalQuat(boneRotations, foot, f, qFootFk);
        qFootWorldCur.multiplyQuaternions(ikOut.lowerWorldQuat, qFootFk).normalize();
        _vA.copy(WORLD_UP).applyQuaternion(qFootWorldCur).normalize();
        shortestArcQuat(_vA, WORLD_UP, qFootLevel);
        qFootLevel.multiply(qFootWorldCur).normalize();
        qLowerInv.copy(ikOut.lowerWorldQuat).invert();
        qFootLocalLevel.multiplyQuaternions(qLowerInv, qFootLevel).normalize();
        blendWriteLocalQuat(boneRotations, foot, f, qFootLocalLevel, chosenWeight);
        modifiedBones.add(foot);
      }

      touchedPinIds.add(chosenPin.id);
    }
  }

  for (const boneName of modifiedBones) {
    const arr = boneRotations.get(boneName);
    if (arr) enforceQuaternionContinuity(arr, frameCount);
  }

  return appliedCount + touchedPinIds.size;
}

function resolveAnchorSpace(
  fk: SkeletonFkCache,
  space: HandTargetSpace,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
): boolean {
  if (space === 'world') {
    outPos.set(0, 0, 0);
    outQuat.identity();
    return true;
  }

  if (space === 'mouth') {
    const headPos = fk.worldPos.get('head');
    const headQuat = fk.worldQuat.get('head');
    if (!headPos || !headQuat) return false;
    outQuat.copy(headQuat);
    // Estimate mouth ~5cm above head pivot and ~9cm forward in head frame
    outPos.copy(headPos);
    _vA.set(0, 0.045, 0.095).applyQuaternion(headQuat);
    outPos.add(_vA);
    return true;
  }

  const fallbackOrder: Record<Exclude<HandTargetSpace, 'world' | 'mouth'>, VrmHumanBoneName[]> = {
    chest: ['chest', 'upperChest', 'spine', 'hips'],
    upperChest: ['upperChest', 'chest', 'spine', 'hips'],
    head: ['head', 'neck', 'upperChest', 'chest', 'hips'],
    hips: ['hips'],
  };

  for (const candidate of fallbackOrder[space]) {
    const p = fk.worldPos.get(candidate);
    const q = fk.worldQuat.get(candidate);
    if (p && q) {
      outPos.copy(p);
      outQuat.copy(q);
      return true;
    }
  }
  return false;
}

function computeHandPalmWorldQuat(
  side: 'left' | 'right',
  palmMode: HandPalmMode,
  forearmDir: THREE.Vector3,
  bodyRight: THREE.Vector3,
  bodyUp: THREE.Vector3,
  bodyFwd: THREE.Vector3,
  out: THREE.Quaternion,
): boolean {
  if (palmMode === 'auto') return false;

  // Determine desired palm normal in world space
  if (palmMode === 'inward') {
    _vE.copy(bodyRight).multiplyScalar(side === 'left' ? 1 : -1);
  } else if (palmMode === 'forward') {
    _vE.copy(bodyFwd);
  } else if (palmMode === 'towardBody') {
    _vE.copy(bodyFwd).negate();
  } else if (palmMode === 'up') {
    _vE.copy(bodyUp);
  } else {
    _vE.copy(bodyUp).negate();
  }

  // Keep fingers aligned smoothly along solved forearm direction (zero unnatural wrist kink)
  _vF.copy(forearmDir).normalize();
  // Project palm normal orthogonal to fingers direction
  _vE.addScaledVector(_vF, -_vE.dot(_vF));
  if (_vE.lengthSq() < 1e-5) {
    _vE.copy(bodyUp).addScaledVector(_vF, -bodyUp.dot(_vF));
    if (_vE.lengthSq() < 1e-5) {
      _vE.copy(bodyFwd).addScaledVector(_vF, -bodyFwd.dot(_vF));
    }
  }
  _vE.normalize();

  // Build VRM 1.0 normalized hand basis:
  // leftHand:  +X = fingers, -Y = palmNormal, +Z = thumb = x × y
  // rightHand: -X = fingers, -Y = palmNormal, +Z = thumb = x × y
  if (side === 'left') {
    _vXAxis.copy(_vF);
  } else {
    _vXAxis.copy(_vF).negate();
  }
  _vYAxis.copy(_vE).negate();
  _vZAxis.crossVectors(_vXAxis, _vYAxis).normalize();
  _vYAxis.crossVectors(_vZAxis, _vXAxis).normalize();

  _mBasis.makeBasis(_vXAxis, _vYAxis, _vZAxis);
  out.setFromRotationMatrix(_mBasis).normalize();
  return true;
}

/**
 * Applies body-relative 2-bone Arm IK hand targets (e.g., two-handed chest heart,
 * talking open palms, chin-think, wave, prayer) across exact timestamp windows.
 * Also returns derived HandPoseWindow entries for any target that specifies a `handPreset`.
 */
export function applyHandTargetConstraints(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  handTargets: readonly HandTargetConstraint[],
  targetVrmHints?: TargetVrmRetargetHints | null,
): { activeCount: number; derivedHandWindows: HandPoseWindow[] } {
  const frameCount = times.length;
  const derivedHandWindows: HandPoseWindow[] = [];
  if (frameCount === 0 || handTargets.length === 0) {
    return { activeCount: 0, derivedHandWindows };
  }

  const enabledTargets = handTargets.filter(
    (ht) => ht.enabled && ht.strength > 1e-3 && ht.endSec > ht.startSec + 1e-4,
  );
  if (enabledTargets.length === 0) {
    return { activeCount: 0, derivedHandWindows };
  }

  const fk = buildSkeletonFkCache(bones, limbScaleFactor, targetVrmHints);
  if (!fk.worldPos.has('hips')) {
    return { activeCount: 0, derivedHandWindows };
  }

  for (const ht of enabledTargets) {
    if (ht.handPreset) {
      derivedHandWindows.push({
        id: `ik-preset-${ht.id}`,
        hand: ht.hand,
        preset: ht.handPreset,
        strength: ht.strength,
        startSec: ht.startSec,
        endSec: ht.endSec,
        fadeInSec: ht.fadeInSec,
        fadeOutSec: ht.fadeOutSec,
        ease: ht.ease,
        enabled: true,
        label: ht.label,
      });
    }
  }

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
  const qHandWorldTarget = new THREE.Quaternion();
  const qHandLocalTarget = new THREE.Quaternion();
  const qLowerInv = new THREE.Quaternion();
  const qChestInv = new THREE.Quaternion();
  const vBlendedTarget = new THREE.Vector3();
  const vFkElbowPole = new THREE.Vector3();
  const vDesiredPole = new THREE.Vector3();
  const vForearmAxis = new THREE.Vector3();
  const vChestLocalPole = new THREE.Vector3();
  const qHingeInv = new THREE.Quaternion();

  const armChains: Array<{
    side: 'left' | 'right';
    upper: VrmHumanBoneName;
    lower: VrmHumanBoneName;
    hand: VrmHumanBoneName;
  }> = [
    { side: 'left', upper: 'leftUpperArm', lower: 'leftLowerArm', hand: 'leftHand' },
    { side: 'right', upper: 'rightUpperArm', lower: 'rightLowerArm', hand: 'rightHand' },
  ];

  const modifiedBones = new Set<VrmHumanBoneName>();
  const touchedTargetIds = new Set<string>();

  for (let f = 0; f < frameCount; f++) {
    const t = times[f];

    // Gather active hand targets for this frame
    const activeForFrame: Array<{ target: HandTargetConstraint; weight: number }> = [];
    for (const ht of enabledTargets) {
      const env = evaluateEnvelopeWeight(
        t,
        ht.startSec,
        ht.endSec,
        ht.fadeInSec,
        ht.fadeOutSec,
        ht.ease,
      );
      const w = env * ht.strength;
      if (w > 1e-4) {
        activeForFrame.push({ target: ht, weight: w });
      }
    }
    if (activeForFrame.length === 0) continue;

    evaluateSkeletonFkFrame(fk, boneRotations, hipsPositions, f);

    // Reference chest orientation for natural downward-back-outward elbow pole
    const chestQuat =
      fk.worldQuat.get('upperChest') ??
      fk.worldQuat.get('chest') ??
      fk.worldQuat.get('spine') ??
      fk.worldQuat.get('hips')!;

    qChestInv.copy(chestQuat).invert();

    for (const { side, upper, lower, hand } of armChains) {
      if (!fk.worldPos.has(upper) || !fk.worldPos.has(lower) || !fk.worldPos.has(hand)) continue;

      // Pick highest-weight target governing this arm on frame f
      let chosen: HandTargetConstraint | null = null;
      let chosenWeight = 0;
      for (const item of activeForFrame) {
        if (item.target.hand !== 'both' && item.target.hand !== side) continue;
        if (item.weight > chosenWeight) {
          chosenWeight = item.weight;
          chosen = item.target;
        }
      }
      if (!chosen || chosenWeight <= 1e-4) continue;

      if (!resolveAnchorSpace(fk, chosen.space, _vAnchorPos, _qAnchor)) continue;

      if (chosen.space === 'world') {
        _vBodyRight.copy(WORLD_RIGHT);
        _vBodyUp.copy(WORLD_UP);
        _vBodyFwd.copy(WORLD_FWD);
        _vTarget.set(chosen.offsetM[0], chosen.offsetM[1], chosen.offsetM[2]);
        if (chosen.hand === 'both') {
          const halfSpread = chosen.spreadM * 0.5;
          _vTarget.addScaledVector(_vBodyRight, side === 'right' ? halfSpread : -halfSpread);
        }
      } else {
        _vBodyRight.copy(WORLD_RIGHT).applyQuaternion(_qAnchor).normalize();
        _vBodyUp.copy(WORLD_UP).applyQuaternion(_qAnchor).normalize();
        _vBodyFwd.copy(WORLD_FWD).applyQuaternion(_qAnchor).normalize();

        const halfSpread = chosen.hand === 'both' ? chosen.spreadM * 0.5 : 0;
        const rightOffset =
          chosen.offsetM[0] + (chosen.hand === 'both' ? (side === 'right' ? halfSpread : -halfSpread) : 0);

        _vTarget
          .copy(_vAnchorPos)
          .addScaledVector(_vBodyRight, rightOffset)
          .addScaledVector(_vBodyUp, chosen.offsetM[1])
          .addScaledVector(_vBodyFwd, chosen.offsetM[2]);
      }

      const upperWorldPos = fk.worldPos.get(upper)!;
      const midWorldPos = fk.worldPos.get(lower)!;
      const endWorldPos = fk.worldPos.get(hand)!;
      const upperWorldQuatFk = fk.worldQuat.get(upper)!;
      const lowerWorldQuatFk = fk.worldQuat.get(lower)!;

      // 1. TARGET-SPACE BLENDING: interpolate the hand world target linearly from FK hand
      //    to desired target by chosenWeight so the hand moves smoothly along a direct human
      //    path (zero mid-blend joint-SLERP detour or backward arm whip!).
      vBlendedTarget.copy(endWorldPos).lerp(_vTarget, chosenWeight);

      // 2. ANATOMICAL OUTWARD ELBOW POLE WITH TORSO-CLEARANCE GUARD:
      //    Natural outward-down-back default keeps elbows cleanly outside the ribcage.
      const sideSign = side === 'left' ? 1 : -1; // +X is left in VRM normalized space
      vDesiredPole.set(0.76 * sideSign, -0.48, -0.44).applyQuaternion(chestQuat).normalize();
      if (Math.abs(chosen.elbowSwivelDeg) > 1e-3) {
        _vD.subVectors(_vTarget, upperWorldPos);
        if (_vD.lengthSq() > 1e-6) {
          _vD.normalize();
          _qA.setFromAxisAngle(_vD, chosen.elbowSwivelDeg * sideSign * DEG2RAD);
          vDesiredPole.applyQuaternion(_qA).normalize();
        }
      }
      // Enforce torso clearance in chest-local frame so elbows never plunge inside the torso
      vChestLocalPole.copy(vDesiredPole).applyQuaternion(qChestInv);
      if (vChestLocalPole.x * sideSign < 0.25) {
        vChestLocalPole.x = 0.25 * sideSign;
        vChestLocalPole.normalize();
        vDesiredPole.copy(vChestLocalPole).applyQuaternion(chestQuat).normalize();
      }

      // 3. POLE-SPACE BLENDING: extract current FK elbow bend direction and smoothly blend
      //    to vDesiredPole by chosenWeight so elbows glide naturally without flipping or snapping.
      _vZAxis.subVectors(endWorldPos, upperWorldPos);
      const fkChordLenSq = _vZAxis.lengthSq();
      if (fkChordLenSq > 1e-6) {
        _vZAxis.multiplyScalar(1 / Math.sqrt(fkChordLenSq));
        vFkElbowPole.subVectors(midWorldPos, upperWorldPos);
        vFkElbowPole.addScaledVector(_vZAxis, -vFkElbowPole.dot(_vZAxis));
      } else {
        vFkElbowPole.set(0, 0, 0);
      }
      if (vFkElbowPole.lengthSq() < 1e-5) {
        vFkElbowPole.copy(ELBOW_LOCAL_POLE).applyQuaternion(upperWorldQuatFk);
      }
      vFkElbowPole.normalize();

      if (chosenWeight >= 0.999) {
        _vPole.copy(vDesiredPole);
      } else if (vFkElbowPole.dot(vDesiredPole) < -0.85) {
        // Avoid antiparallel zero-vector cancellation via smooth outward arc
        _vF.set(0.55 * sideSign, -0.15, -0.35).applyQuaternion(chestQuat).normalize();
        _vPole.copy(vFkElbowPole).lerp(_vF, chosenWeight).normalize();
        _vPole.lerp(vDesiredPole, chosenWeight).normalize();
      } else {
        _vPole.copy(vFkElbowPole).lerp(vDesiredPole, chosenWeight).normalize();
      }

      const parentBone = fk.parentOf.get(upper) ?? 'upperChest';
      const parentWorldQuat = fk.worldQuat.get(parentBone) ?? chestQuat;

      readLocalQuat(boneRotations, upper, f, qUpperFk);
      readLocalQuat(boneRotations, lower, f, qLowerFk);

      const midRestOff = fk.localOffset.get(lower)!;
      const endRestOff = fk.localOffset.get(hand)!;

      const solved = solveTwoBoneIkWorld(
        {
          parentWorldQuat,
          upperWorldPos,
          midWorldPos,
          endWorldPos,
          upperWorldQuat: upperWorldQuatFk,
          lowerWorldQuat: lowerWorldQuatFk,
          upperLocalQuatFk: qUpperFk,
          lowerLocalQuatFk: qLowerFk,
          midLocalRestOffset: midRestOff,
          endLocalRestOffset: endRestOff,
          targetWorldPos: vBlendedTarget,
          poleHintWorldDir: _vPole,
          boneLocalPoleAxis: ELBOW_LOCAL_POLE,
        },
        ikOut,
      );

      if (!solved) continue;

      // 4. FOREARM PRONATION/SUPINATION & ANATOMICAL WRIST ORIENTATION:
      //    Keep pure elbow hinge from solveTwoBoneIkWorld, then share forearm axial twist
      //    (~80% in lowerArm, clamped to human ±85°; remaining ≤55° swing in wrist) so
      //    wrists NEVER corkscrew backward!
      vForearmAxis.copy(endRestOff).normalize();
      // Measure residual FK forearm twist relative to the solved pure hinge (never mixes hinge Y into X!)
      qHingeInv.copy(ikOut.lowerLocalQuat).invert();
      _qB.multiplyQuaternions(qHingeInv, qLowerFk).normalize();
      const fkForearmTwist = Math.max(
        -85 * DEG2RAD,
        Math.min(85 * DEG2RAD, extractAxialTwistRad(_qB, vForearmAxis)),
      );

      if (chosen.palmMode !== 'auto' && boneRotations.has(hand)) {
        _vD.subVectors(ikOut.solvedEndPos, ikOut.solvedMidPos);
        if (_vD.lengthSq() > 1e-6) {
          _vD.normalize();
          const okPalm = computeHandPalmWorldQuat(
            side,
            chosen.palmMode,
            _vD,
            _vBodyRight,
            _vBodyUp,
            _vBodyFwd,
            qHandWorldTarget,
          );
          if (okPalm) {
            // Compute delta from hinge-solved forearm to desired hand world rotation
            qLowerInv.copy(ikOut.lowerWorldQuat).invert();
            _qC.multiplyQuaternions(qLowerInv, qHandWorldTarget).normalize();

            // Extract axial twist around forearm bone axis and clamp to anatomical pronation/supination (±85°)
            const rawTwistRad = extractAxialTwistRad(_qC, vForearmAxis);
            const maxForearmTwist = 85 * DEG2RAD;
            const clampedTwistRad = Math.max(-maxForearmTwist, Math.min(maxForearmTwist, rawTwistRad));
            const forearmTwistRad =
              fkForearmTwist * (1 - chosenWeight) + clampedTwistRad * 0.8 * chosenWeight;

            if (Math.abs(forearmTwistRad) > 1e-5) {
              _qA.setFromAxisAngle(vForearmAxis, forearmTwistRad);
              ikOut.lowerLocalQuat.multiply(_qA).normalize();
              ikOut.lowerWorldQuat.multiplyQuaternions(ikOut.upperWorldQuat, ikOut.lowerLocalQuat).normalize();
            }

            // Compute remaining local wrist rotation and clamp to human anatomical wrist range (≤55°)
            qLowerInv.copy(ikOut.lowerWorldQuat).invert();
            qHandLocalTarget.multiplyQuaternions(qLowerInv, qHandWorldTarget).normalize();
            // Cap residual axial twist inside the wrist joint itself to ±22° (humans cannot twist the wrist joint)
            const wristTwist = extractAxialTwistRad(qHandLocalTarget, vForearmAxis);
            const maxWristTwist = 22 * DEG2RAD;
            if (Math.abs(wristTwist) > maxWristTwist) {
              const excess = wristTwist - Math.sign(wristTwist) * maxWristTwist;
              _qA.setFromAxisAngle(vForearmAxis, -excess);
              qHandLocalTarget.premultiply(_qA).normalize();
            }
            clampQuatAngle(qHandLocalTarget, 55 * DEG2RAD);

            blendWriteLocalQuat(boneRotations, hand, f, qHandLocalTarget, chosenWeight);
            modifiedBones.add(hand);
          }
        }
      } else {
        // palmMode === 'auto': preserve relative FK forearm axial twist so wrists stay natural
        if (Math.abs(fkForearmTwist) > 1e-5) {
          _qA.setFromAxisAngle(vForearmAxis, fkForearmTwist);
          ikOut.lowerLocalQuat.multiply(_qA).normalize();
          ikOut.lowerWorldQuat.multiplyQuaternions(ikOut.upperWorldQuat, ikOut.lowerLocalQuat).normalize();
        }
      }

      // Write solved target-blended IK smoothly (fade out any non-anatomical FK elbow Z-break over 0..0.45)
      const uRamp = Math.min(1, chosenWeight / 0.45);
      const writeAlpha = uRamp * uRamp * (3 - 2 * uRamp);
      blendWriteLocalQuat(boneRotations, upper, f, ikOut.upperLocalQuat, writeAlpha);
      blendWriteLocalQuat(boneRotations, lower, f, ikOut.lowerLocalQuat, writeAlpha);
      modifiedBones.add(upper);
      modifiedBones.add(lower);

      touchedTargetIds.add(chosen.id);
    }
  }

  for (const boneName of modifiedBones) {
    const arr = boneRotations.get(boneName);
    if (arr) enforceQuaternionContinuity(arr, frameCount);
  }

  return {
    activeCount: touchedTargetIds.size,
    derivedHandWindows,
  };
}

export interface HandTargetTemplateOptions {
  startSec: number;
  endSec: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  id?: string;
}

/**
 * Convenience factory creating ready-to-use body-relative hand gesture IK targets
 * (e.g., two-handed chest heart, talking open palms, chin think, prayer, wave, hip rest).
 */
export function createHandTargetFromTemplate(
  template: HandGestureTemplateId,
  opts: HandTargetTemplateOptions,
): HandTargetConstraint {
  const s = Math.max(0, Math.round(opts.startSec * 1000) / 1000);
  const e = Math.max(s + 0.2, Math.round(opts.endSec * 1000) / 1000);
  const baseId = opts.id || `ik-${template}-${Math.round(s * 100)}`;

  let base: HandTargetConstraint;
  switch (template) {
    case 'heart':
      base = {
        id: baseId,
        hand: 'both',
        space: 'chest',
        offsetM: [0, 0.04, 0.25],
        spreadM: 0.175,
        elbowSwivelDeg: -12,
        palmMode: 'inward',
        handPreset: 'heart',
        strength: 1,
        startSec: s,
        endSec: e,
        fadeInSec: 0.22,
        fadeOutSec: 0.22,
        ease: 'smoothstep',
        enabled: true,
        label: 'Two-hand heart',
      };
      break;
    case 'prayer':
      base = {
        id: baseId,
        hand: 'both',
        space: 'chest',
        offsetM: [0, 0.03, 0.2],
        spreadM: 0.03,
        elbowSwivelDeg: -10,
        palmMode: 'inward',
        handPreset: 'open',
        strength: 1,
        startSec: s,
        endSec: e,
        fadeInSec: 0.2,
        fadeOutSec: 0.2,
        ease: 'smoothstep',
        enabled: true,
        label: 'Prayer hands',
      };
      break;
    case 'chinThink':
      base = {
        id: baseId,
        hand: 'right',
        space: 'mouth',
        offsetM: [0.05, -0.05, 0.08],
        spreadM: 0,
        elbowSwivelDeg: 0,
        palmMode: 'towardBody',
        handPreset: 'pinch',
        strength: 1,
        startSec: s,
        endSec: e,
        fadeInSec: 0.22,
        fadeOutSec: 0.22,
        ease: 'smoothstep',
        enabled: true,
        label: 'Chin think',
      };
      break;
    case 'wave':
      base = {
        id: baseId,
        hand: 'right',
        space: 'head',
        offsetM: [0.28, 0.14, 0.16],
        spreadM: 0,
        elbowSwivelDeg: 10,
        palmMode: 'forward',
        handPreset: 'open',
        strength: 1,
        startSec: s,
        endSec: e,
        fadeInSec: 0.2,
        fadeOutSec: 0.22,
        ease: 'smoothstep',
        enabled: true,
        label: 'Wave',
      };
      break;
    case 'explainOpen':
      base = {
        id: baseId,
        hand: 'both',
        space: 'chest',
        offsetM: [0, -0.06, 0.28],
        spreadM: 0.34,
        elbowSwivelDeg: 8,
        palmMode: 'up',
        handPreset: 'open',
        strength: 0.92,
        startSec: s,
        endSec: e,
        fadeInSec: 0.22,
        fadeOutSec: 0.24,
        ease: 'smoothstep',
        enabled: true,
        label: 'Talking open',
      };
      break;
    case 'hipRest':
      base = {
        id: baseId,
        hand: 'both',
        space: 'hips',
        offsetM: [0, 0.02, 0.08],
        spreadM: 0.34,
        elbowSwivelDeg: -28,
        palmMode: 'inward',
        handPreset: 'relaxed',
        strength: 0.9,
        startSec: s,
        endSec: e,
        fadeInSec: 0.22,
        fadeOutSec: 0.22,
        ease: 'smoothstep',
        enabled: true,
        label: 'Hands on hips',
      };
      break;
  }

  return {
    ...base,
    ...(typeof opts.fadeInSec === 'number' ? { fadeInSec: opts.fadeInSec } : {}),
    ...(typeof opts.fadeOutSec === 'number' ? { fadeOutSec: opts.fadeOutSec } : {}),
  };
}

export function applyIkConstraints(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  footPins: readonly FootPinConstraint[],
  handTargets: readonly HandTargetConstraint[],
  targetVrmHints?: TargetVrmRetargetHints | null,
): IkApplySummary {
  const activeFootPins = applyFootPinConstraints(
    times,
    bones,
    boneRotations,
    hipsPositions,
    limbScaleFactor,
    footPins,
    targetVrmHints,
  );

  const handRes = applyHandTargetConstraints(
    times,
    bones,
    boneRotations,
    hipsPositions,
    limbScaleFactor,
    handTargets,
    targetVrmHints,
  );

  return {
    activeFootPins,
    activeHandTargets: handRes.activeCount,
    derivedHandWindows: handRes.derivedHandWindows,
  };
}
