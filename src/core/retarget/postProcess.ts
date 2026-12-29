import * as THREE from 'three';
import {
  DEFAULT_POSE_SEQUENCE_OPTIONS,
  getBonesForPoseMask,
  type PoseKeyframe,
  type PoseSequenceOptions,
  type PoseTweak,
  type PoseTweakEase,
  type VrmHumanBoneName,
} from './types';

const DEG2RAD = Math.PI / 180;
const IDENTITY_QUAT = new THREE.Quaternion(0, 0, 0, 1);

/**
 * Ensures adjacent quaternions stay in the same hemisphere so SLERP never takes
 * the long way around (double-cover flip).
 */
export function enforceQuaternionContinuity(quats: Float32Array, frameCount: number): void {
  for (let f = 1; f < frameCount; f++) {
    const prev = (f - 1) * 4;
    const cur = f * 4;
    const dot =
      quats[prev] * quats[cur] +
      quats[prev + 1] * quats[cur + 1] +
      quats[prev + 2] * quats[cur + 2] +
      quats[prev + 3] * quats[cur + 3];
    if (dot < 0) {
      quats[cur] = -quats[cur];
      quats[cur + 1] = -quats[cur + 1];
      quats[cur + 2] = -quats[cur + 2];
      quats[cur + 3] = -quats[cur + 3];
    }
  }
}

function applyEase(u: number, ease: PoseTweakEase): number {
  const c = Math.max(0, Math.min(1, u));
  if (ease === 'linear') return c;
  if (ease === 'easeInOut') return 0.5 - 0.5 * Math.cos(Math.PI * c);
  // smoothstep
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates a time-windowed pose tweak's smooth envelope weight in [0, 1] at time `t`.
 * Automatically scales overlapping fadeIn/fadeOut proportionally so there is never a snap.
 */
export function evaluatePoseTweakWeight(t: number, tweak: PoseTweak): number {
  if (!tweak.enabled) return 0;
  const start = Math.min(tweak.startSec, tweak.endSec);
  const end = Math.max(tweak.startSec, tweak.endSec);
  const span = end - start;
  if (span <= 1e-6) return 0;
  if (t < start - 1e-6 || t > end + 1e-6) return 0;

  let fadeIn = Math.max(0, tweak.fadeInSec);
  let fadeOut = Math.max(0, tweak.fadeOutSec);
  if (fadeIn + fadeOut > span) {
    const scale = span / (fadeIn + fadeOut);
    fadeIn *= scale;
    fadeOut *= scale;
  }

  let wIn = 1;
  if (fadeIn > 1e-6) {
    if (t <= start) return 0;
    if (t < start + fadeIn) {
      wIn = applyEase((t - start) / fadeIn, tweak.ease);
    }
  }

  let wOut = 1;
  if (fadeOut > 1e-6) {
    if (t >= end) return 0;
    if (t > end - fadeOut) {
      wOut = applyEase((end - t) / fadeOut, tweak.ease);
    }
  }

  return Math.max(0, Math.min(1, Math.min(wIn, wOut)));
}

function findBracketIndex(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= t) {
      if (t <= times[mid + 1]) return mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(0, Math.min(times.length - 2, lo));
}

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();

export function sampleQuaternionTrackAt(
  times: ArrayLike<number>,
  quats: ArrayLike<number>,
  t: number,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const n = times.length;
  if (n === 0) return out.identity();
  if (n === 1 || t <= times[0]) {
    return out.set(quats[0], quats[1], quats[2], quats[3]).normalize();
  }
  if (t >= times[n - 1]) {
    const o = (n - 1) * 4;
    return out.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
  }

  const idx = findBracketIndex(times, t);
  const t0 = times[idx];
  const t1 = times[idx + 1];
  const span = t1 - t0;
  const alpha = span > 1e-9 ? Math.max(0, Math.min(1, (t - t0) / span)) : 0;

  const o0 = idx * 4;
  const o1 = (idx + 1) * 4;
  _qA.set(quats[o0], quats[o0 + 1], quats[o0 + 2], quats[o0 + 3]);
  _qB.set(quats[o1], quats[o1 + 1], quats[o1 + 2], quats[o1 + 3]);
  if (_qA.dot(_qB) < 0) {
    _qB.set(-_qB.x, -_qB.y, -_qB.z, -_qB.w);
  }
  return out.copy(_qA).slerp(_qB, alpha).normalize();
}

export function sampleVec3TrackAt(
  times: ArrayLike<number>,
  positions: ArrayLike<number>,
  t: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const n = times.length;
  if (n === 0) return out.set(0, 0, 0);
  if (n === 1 || t <= times[0]) {
    return out.set(positions[0], positions[1], positions[2]);
  }
  if (t >= times[n - 1]) {
    const o = (n - 1) * 3;
    return out.set(positions[o], positions[o + 1], positions[o + 2]);
  }

  const idx = findBracketIndex(times, t);
  const t0 = times[idx];
  const t1 = times[idx + 1];
  const span = t1 - t0;
  const alpha = span > 1e-9 ? Math.max(0, Math.min(1, (t - t0) / span)) : 0;

  const o0 = idx * 3;
  const o1 = (idx + 1) * 3;
  return out.set(
    positions[o0] + (positions[o1] - positions[o0]) * alpha,
    positions[o0 + 1] + (positions[o1 + 1] - positions[o0 + 1]) * alpha,
    positions[o0 + 2] + (positions[o1 + 2] - positions[o0 + 2]) * alpha,
  );
}

export function sampleScalarTrackAt(
  times: ArrayLike<number>,
  values: ArrayLike<number>,
  t: number,
): number {
  const n = times.length;
  if (n === 0) return 0;
  if (n === 1 || t <= times[0]) return values[0];
  if (t >= times[n - 1]) return values[n - 1];

  const idx = findBracketIndex(times, t);
  const t0 = times[idx];
  const t1 = times[idx + 1];
  const span = t1 - t0;
  const alpha = span > 1e-9 ? Math.max(0, Math.min(1, (t - t0) / span)) : 0;
  return values[idx] + (values[idx + 1] - values[idx]) * alpha;
}

export interface TrimmedMotionResult {
  times: Float32Array;
  hipsPositions: Float32Array;
  boneRotations: Map<VrmHumanBoneName, Float32Array>;
  expressions: Map<string, Float32Array>;
  duration: number;
  trimmed: boolean;
}

/**
 * Non-destructively trims a dense motion timeline to [trimStartSec, trimEndSec] and
 * rebases timestamps to start at t = 0 with exact boundary SLERP/LERP resampling.
 */
export function applyTrimToMotion(
  times: Float32Array,
  hipsPositions: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  trimStartSec: number,
  trimEndSec: number | null,
  expressions?: Map<string, Float32Array>,
): TrimmedMotionResult {
  const srcExpressions = expressions ?? new Map<string, Float32Array>();
  const n = times.length;
  if (n < 2) {
    return {
      times,
      hipsPositions,
      boneRotations,
      expressions: srcExpressions,
      duration: n > 0 ? times[n - 1] : 0,
      trimmed: false,
    };
  }

  const maxT = times[n - 1];
  const minSpan = Math.min(0.05, maxT * 0.5);
  const start = Math.max(0, Math.min(maxT - minSpan, trimStartSec));
  const rawEnd = trimEndSec === null ? maxT : trimEndSec;
  const end = Math.max(start + minSpan, Math.min(maxT, rawEnd));

  if (start <= 1e-4 && end >= maxT - 1e-4) {
    return {
      times,
      hipsPositions,
      boneRotations,
      expressions: srcExpressions,
      duration: maxT,
      trimmed: false,
    };
  }

  const sampleTimes: number[] = [start];
  for (let i = 0; i < n; i++) {
    const ti = times[i];
    if (ti > start + 1e-4 && ti < end - 1e-4) {
      sampleTimes.push(ti);
    }
  }
  sampleTimes.push(end);

  const outCount = sampleTimes.length;
  const outTimes = new Float32Array(outCount);
  for (let i = 0; i < outCount; i++) {
    outTimes[i] = Math.max(0, sampleTimes[i] - start);
  }

  const outHips = new Float32Array(outCount * 3);
  const tmpV = new THREE.Vector3();
  for (let i = 0; i < outCount; i++) {
    sampleVec3TrackAt(times, hipsPositions, sampleTimes[i], tmpV);
    const o = i * 3;
    outHips[o] = tmpV.x;
    outHips[o + 1] = tmpV.y;
    outHips[o + 2] = tmpV.z;
  }

  const outBones = new Map<VrmHumanBoneName, Float32Array>();
  const tmpQ = new THREE.Quaternion();
  for (const [bone, quats] of boneRotations.entries()) {
    const resampled = new Float32Array(outCount * 4);
    for (let i = 0; i < outCount; i++) {
      sampleQuaternionTrackAt(times, quats, sampleTimes[i], tmpQ);
      const o = i * 4;
      resampled[o] = tmpQ.x;
      resampled[o + 1] = tmpQ.y;
      resampled[o + 2] = tmpQ.z;
      resampled[o + 3] = tmpQ.w;
    }
    enforceQuaternionContinuity(resampled, outCount);
    outBones.set(bone, resampled);
  }

  const outExpressions = new Map<string, Float32Array>();
  for (const [exprName, vals] of srcExpressions.entries()) {
    if (vals.length !== n) continue;
    const resampled = new Float32Array(outCount);
    for (let i = 0; i < outCount; i++) {
      resampled[i] = Math.max(0, Math.min(1, sampleScalarTrackAt(times, vals, sampleTimes[i])));
    }
    outExpressions.set(exprName, resampled);
  }

  return {
    times: outTimes,
    hipsPositions: outHips,
    boneRotations: outBones,
    expressions: outExpressions,
    duration: outTimes[outCount - 1],
    trimmed: true,
  };
}

/**
 * Applies time-windowed bone Euler tweaks in-place onto dense per-bone quaternion arrays.
 * Returns the number of enabled tweaks that actually affected at least one bone track.
 */
export function applyPoseTweaksToBones(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  tweaks: readonly PoseTweak[],
): number {
  const frameCount = times.length;
  if (frameCount === 0 || tweaks.length === 0) return 0;

  const qBase = new THREE.Quaternion();
  const qStep = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const modifiedBones = new Set<VrmHumanBoneName>();
  let appliedCount = 0;

  for (const tweak of tweaks) {
    if (!tweak.enabled) continue;
    const [rx, ry, rz] = tweak.rotationDeg;
    if (Math.abs(rx) < 1e-4 && Math.abs(ry) < 1e-4 && Math.abs(rz) < 1e-4) continue;
    const quats = boneRotations.get(tweak.bone);
    if (!quats || quats.length !== frameCount * 4) continue;

    euler.set(rx * DEG2RAD, ry * DEG2RAD, rz * DEG2RAD, 'XYZ');
    const qDelta = new THREE.Quaternion().setFromEuler(euler).normalize();
    if (qDelta.w < 0) {
      qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
    }

    let touched = false;
    for (let f = 0; f < frameCount; f++) {
      const w = evaluatePoseTweakWeight(times[f], tweak);
      if (w <= 1e-5) continue;
      touched = true;
      qStep.copy(IDENTITY_QUAT).slerp(qDelta, w).normalize();

      const o = f * 4;
      qBase.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]);
      if (tweak.space === 'parent') {
        qBase.premultiply(qStep).normalize();
      } else {
        qBase.multiply(qStep).normalize();
      }
      quats[o] = qBase.x;
      quats[o + 1] = qBase.y;
      quats[o + 2] = qBase.z;
      quats[o + 3] = qBase.w;
    }

    if (touched) {
      appliedCount++;
      modifiedBones.add(tweak.bone);
    }
  }

  for (const bone of modifiedBones) {
    const quats = boneRotations.get(bone);
    if (quats) enforceQuaternionContinuity(quats, frameCount);
  }

  return appliedCount;
}

function evalTransitionEase(uRaw: number, ease: PoseKeyframe['ease']): number {
  const u = Math.max(0, Math.min(1, uRaw));
  if (ease === 'linear') return u;
  if (ease === 'easeInOut') {
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }
  return u * u * (3 - 2 * u);
}

/** Exact SO(3) quaternion logarithm: returns axis * (angle / 2) in R^3. */
function quatLog(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  let x = q.x;
  let y = q.y;
  let z = q.z;
  let w = q.w;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const sinHalf = Math.hypot(x, y, z);
  if (sinHalf < 1e-7) {
    return out.set(x, y, z);
  }
  const halfAngle = Math.atan2(sinHalf, Math.min(1, w));
  const scale = halfAngle / sinHalf;
  return out.set(x * scale, y * scale, z * scale);
}

/** Exact SO(3) quaternion exponential: maps axis * (angle / 2) -> unit Quaternion. */
function quatExp(v: THREE.Vector3, out = new THREE.Quaternion()): THREE.Quaternion {
  const halfAngle = v.length();
  if (halfAngle < 1e-7) {
    return out.set(v.x, v.y, v.z, 1).normalize();
  }
  const s = Math.sin(halfAngle) / halfAngle;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(halfAngle)).normalize();
}

/**
 * Hierarchical kinematic follow-through lag factor in [0, 1].
 * Lower body (hips/legs/feet) stays at 0 so stance contacts remain rock-solid;
 * spine -> chest -> shoulders -> upperArm -> lowerArm -> hand -> fingers and neck -> head
 * cascade smoothly so elbows lead wrists and torso leads head (zero mechanical twinning).
 */
function getBoneOverlapFactor(bone: VrmHumanBoneName): number {
  switch (bone) {
    case 'hips':
    case 'leftUpperLeg':
    case 'rightUpperLeg':
    case 'leftLowerLeg':
    case 'rightLowerLeg':
    case 'leftFoot':
    case 'rightFoot':
    case 'leftToes':
    case 'rightToes':
      return 0;
    case 'spine':
      return 0.18;
    case 'chest':
    case 'upperChest':
      return 0.34;
    case 'leftShoulder':
    case 'rightShoulder':
      return 0.44;
    case 'neck':
      return 0.50;
    case 'leftUpperArm':
    case 'rightUpperArm':
      return 0.54;
    case 'head':
      return 0.72;
    case 'leftLowerArm':
    case 'rightLowerArm':
      return 0.74;
    case 'leftHand':
    case 'rightHand':
      return 0.94;
    default:
      // Fingers trail just behind wrists
      return 1.0;
  }
}

/**
 * Computes monotone-clamped Catmull-Rom tangent vector in R^3 for smooth C1 flow
 * without overshoot on direction reversals or uneven keyframe spacing.
 */
function computeClampedTangentVec3(
  vIn: THREE.Vector3,
  vOut: THREE.Vector3,
  dtIn: number,
  dtOut: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const lenIn = vIn.length();
  const lenOut = vOut.length();
  if (lenIn < 1e-6 || lenOut < 1e-6) {
    return out.set(0, 0, 0);
  }
  const cosAngle = vIn.dot(vOut) / (lenIn * lenOut);
  // Dampen cleanly when reversing direction so limbs never overshoot past a pose
  if (cosAngle <= -0.15) {
    return out.set(0, 0, 0);
  }
  const denom = Math.max(1e-5, dtIn + dtOut);
  out.set(
    (dtOut * vIn.x + dtIn * vOut.x) / denom,
    (dtOut * vIn.y + dtIn * vOut.y) / denom,
    (dtOut * vIn.z + dtIn * vOut.z) / denom,
  );
  // Soft direction-alignment attenuation when turning sharply (>75 deg)
  if (cosAngle < 0.25) {
    const alignScale = Math.max(0, (cosAngle + 0.15) / 0.4);
    out.multiplyScalar(alignScale);
  }
  // Cap magnitude to prevent overshoot across disparate segment speeds
  const maxSpeed = 1.25 * Math.min(lenIn, lenOut);
  const mag = out.length();
  if (mag > maxSpeed && mag > 1e-6) {
    out.multiplyScalar(maxSpeed / mag);
  }
  return out;
}

/**
 * Applies absolute stamped pose keyframes onto dense per-bone quaternion arrays.
 * Missing bone tracks (e.g. sculpted finger poses on clips without finger tracks)
 * are created automatically and returned in `createdBones`.
 *
 * - `mode === 'overlay'` (default): each keyframe blends over the underlying base animation
 *   only inside its `[startSec, endSec]` window (ideal for patching FBX/VRMA mocap clips).
 * - `mode === 'sequence'`: interpolates continuously pose-to-pose across the entire timeline
 *   with zero T-pose dips. Uses Kim-Kim-Shin C1 cumulative cubic Bezier quaternion splines,
 *   monotone-clamped cubic Hermite hips splines, optional hierarchical follow-through
 *   (`overlapSec`), and deterministic loop-seamless living breath (`breathing`).
 */
export function applyPoseKeyframesToBones(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  keyframes: readonly PoseKeyframe[],
  hipsPositions?: Float32Array,
  mode: 'overlay' | 'sequence' = 'overlay',
  sequenceOptions?: Partial<PoseSequenceOptions>,
): { activeCount: number; createdBones: VrmHumanBoneName[] } {
  const frameCount = times.length;
  if (frameCount === 0 || keyframes.length === 0) {
    return { activeCount: 0, createdBones: [] };
  }

  const seqOpts: PoseSequenceOptions = {
    interpolation:
      sequenceOptions?.interpolation ?? DEFAULT_POSE_SEQUENCE_OPTIONS.interpolation,
    overlapSec:
      sequenceOptions?.overlapSec !== undefined
        ? Math.max(0, Math.min(0.25, sequenceOptions.overlapSec))
        : DEFAULT_POSE_SEQUENCE_OPTIONS.overlapSec,
    breathing:
      sequenceOptions?.breathing !== undefined
        ? Math.max(0, Math.min(1, sequenceOptions.breathing))
        : DEFAULT_POSE_SEQUENCE_OPTIONS.breathing,
    loopWrap: Boolean(sequenceOptions?.loopWrap),
  };

  const createdBones: VrmHumanBoneName[] = [];
  const modifiedBones = new Set<VrmHumanBoneName>();
  const qTarget = new THREE.Quaternion();
  const qTargetB = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  // Snapshot base hips positions so overlapping keyframes interpolate cleanly instead of double-adding deltas
  const hipsBase =
    hipsPositions && hipsPositions.length === frameCount * 3
      ? new Float32Array(hipsPositions)
      : null;

  if (mode === 'sequence') {
    interface SeqKeyframe {
      kf: PoseKeyframe;
      midSec: number;
      holdStart: number;
      holdEnd: number;
      hasExplicitHold: boolean;
      quats: Map<VrmHumanBoneName, THREE.Quaternion>;
      hipsDelta: [number, number, number] | null;
      touchesHips: boolean;
    }

    const seqKeys: SeqKeyframe[] = [];
    const allBones = new Set<VrmHumanBoneName>();

    for (const kf of keyframes) {
      if (!kf.enabled || kf.strength <= 1e-4) continue;
      const allowedMaskBones =
        kf.mask && kf.mask !== 'custom' ? new Set(getBonesForPoseMask(kf.mask)) : null;
      const quats = new Map<VrmHumanBoneName, THREE.Quaternion>();
      for (const [bone, rotDeg] of Object.entries(kf.bones) as Array<
        [VrmHumanBoneName, [number, number, number] | undefined]
      >) {
        if (!rotDeg) continue;
        if (allowedMaskBones && !allowedMaskBones.has(bone)) continue;
        euler.set(rotDeg[0] * DEG2RAD, rotDeg[1] * DEG2RAD, rotDeg[2] * DEG2RAD, 'XYZ');
        const q = new THREE.Quaternion().setFromEuler(euler).normalize();
        if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        quats.set(bone, q);
        allBones.add(bone);
      }

      const touchesHips =
        kf.mask === 'fullBody' ||
        kf.mask === 'legs' ||
        kf.mask === 'custom' ||
        kf.hipsPositionDelta !== undefined;
      const hipsDelta: [number, number, number] | null = touchesHips
        ? kf.hipsPositionDelta
          ? [kf.hipsPositionDelta[0], kf.hipsPositionDelta[1], kf.hipsPositionDelta[2]]
          : [0, 0, 0]
        : null;

      if (quats.size === 0 && !hipsDelta) continue;

      const holdStart = kf.startSec;
      const holdEnd = Math.max(kf.startSec, kf.endSec);
      const midSec = (holdStart + holdEnd) * 0.5;
      const hasExplicitHold = holdEnd - holdStart > 0.015;
      seqKeys.push({
        kf,
        midSec,
        holdStart,
        holdEnd,
        hasExplicitHold,
        quats,
        hipsDelta,
        touchesHips,
      });
    }

    if (seqKeys.length === 0) {
      return { activeCount: 0, createdBones: [] };
    }

    seqKeys.sort((a, b) => a.midSec - b.midSec);

    const clipStart = times[0];
    const clipEnd = times[frameCount - 1];
    const clipDuration = Math.max(1e-4, clipEnd - clipStart);
    const useSpline = seqOpts.interpolation === 'spline';

    const sampleTimeForBone = (t: number, lagSec: number): number => {
      if (lagSec <= 1e-5) return t;
      if (seqOpts.loopWrap && clipDuration > 0.1) {
        const rel = t - clipStart - lagSec;
        const wrapped = ((rel % clipDuration) + clipDuration) % clipDuration;
        return clipStart + wrapped;
      }
      // Smoothly taper lag to 0 at clip boundaries so frame 0 and final frame hit exact sculpted poses
      const phase = Math.max(0, Math.min(1, (t - clipStart) / clipDuration));
      const envelope = Math.sin(Math.PI * phase);
      return Math.max(clipStart, Math.min(clipEnd, t - lagSec * envelope));
    };

    // Scratch math objects for Kim-Kim-Shin SO(3) cubic spline evaluation
    const qInv = new THREE.Quaternion();
    const qRel = new THREE.Quaternion();
    const qExp1 = new THREE.Quaternion();
    const qExp2 = new THREE.Quaternion();
    const qExp3 = new THREE.Quaternion();
    const qNegW1 = new THREE.Quaternion();
    const qNegW3 = new THREE.Quaternion();
    const vIn = new THREE.Vector3();
    const vOut = new THREE.Vector3();
    const w1 = new THREE.Vector3();
    const w2 = new THREE.Vector3();
    const w3 = new THREE.Vector3();
    const vTmp = new THREE.Vector3();

    // Per-bone pose-to-pose interpolation (supports mixed fullBody + partial armsAndHands keys)
    for (const bone of allBones) {
      const boneKeys = seqKeys.filter((sk) => sk.quats.has(bone));
      if (boneKeys.length === 0) continue;

      let quats = boneRotations.get(bone);
      if (!quats) {
        quats = new Float32Array(frameCount * 4);
        for (let f = 0; f < frameCount; f++) {
          quats[f * 4 + 3] = 1;
        }
        boneRotations.set(bone, quats);
        createdBones.push(bone);
      }
      if (quats.length !== frameCount * 4) continue;

      // Hemisphere-aligned keyframe quaternions for this bone
      const keyQuats: THREE.Quaternion[] = boneKeys.map((sk) => sk.quats.get(bone)!.clone());
      for (let i = 1; i < keyQuats.length; i++) {
        if (keyQuats[i - 1].dot(keyQuats[i]) < 0) {
          keyQuats[i].set(-keyQuats[i].x, -keyQuats[i].y, -keyQuats[i].z, -keyQuats[i].w);
        }
      }

      // Precompute monotone-clamped C1 angular velocity tangents in SO(3) tangent space
      const tangents: THREE.Vector3[] = keyQuats.map(() => new THREE.Vector3());
      if (useSpline && keyQuats.length >= 3) {
        for (let i = 1; i < keyQuats.length - 1; i++) {
          const cur = boneKeys[i];
          // Explicit holds or explicit easeInOut beats pause smoothly at zero tangent velocity
          if (cur.hasExplicitHold || cur.kf.ease === 'easeInOut') continue;
          const prev = boneKeys[i - 1];
          const next = boneKeys[i + 1];
          const dtIn = Math.max(1e-4, cur.holdStart - prev.holdEnd);
          const dtOut = Math.max(1e-4, next.holdStart - cur.holdEnd);

          qInv.copy(keyQuats[i - 1]).invert();
          qRel.copy(qInv).multiply(keyQuats[i]).normalize();
          quatLog(qRel, vIn).divideScalar(dtIn);

          qInv.copy(keyQuats[i]).invert();
          qRel.copy(qInv).multiply(keyQuats[i + 1]).normalize();
          quatLog(qRel, vOut).divideScalar(dtOut);

          computeClampedTangentVec3(vIn, vOut, dtIn, dtOut, tangents[i]);
        }
      }

      const boneLagSec = seqOpts.overlapSec * getBoneOverlapFactor(bone);

      for (let f = 0; f < frameCount; f++) {
        const t = sampleTimeForBone(times[f], boneLagSec);
        let strength = 1;

        if (boneKeys.length === 1 || t <= boneKeys[0].holdEnd) {
          qTarget.copy(keyQuats[0]);
          strength = boneKeys[0].kf.strength;
        } else if (t >= boneKeys[boneKeys.length - 1].holdStart) {
          const lastIdx = boneKeys.length - 1;
          qTarget.copy(keyQuats[lastIdx]);
          strength = boneKeys[lastIdx].kf.strength;
        } else {
          // Find segment [A, B] bracketing t
          let segIdx = 0;
          for (let i = 0; i < boneKeys.length - 1; i++) {
            if (t >= boneKeys[i].holdStart && t <= boneKeys[i + 1].holdEnd) {
              segIdx = i;
              break;
            }
            if (t > boneKeys[i].holdEnd) {
              segIdx = i;
            }
          }
          const nextIdx = Math.min(boneKeys.length - 1, segIdx + 1);
          const a = boneKeys[segIdx];
          const b = boneKeys[nextIdx];
          if (t <= a.holdEnd || segIdx === nextIdx) {
            qTarget.copy(keyQuats[segIdx]);
            strength = a.kf.strength;
          } else if (t >= b.holdStart) {
            qTarget.copy(keyQuats[nextIdx]);
            strength = b.kf.strength;
          } else {
            const span = Math.max(1e-5, b.holdStart - a.holdEnd);
            const u = Math.max(0, Math.min(1, (t - a.holdEnd) / span));
            const segEase =
              seqOpts.interpolation === 'linear'
                ? 'linear'
                : seqOpts.interpolation === 'smoothstep'
                  ? b.kf.ease
                  : b.kf.ease === 'linear'
                    ? 'linear'
                    : null;

            if (useSpline && segEase === null) {
              // Kim-Kim-Shin C1 cumulative cubic Bezier quaternion curve:
              // q(u) = q0 * exp(B1(u)*w1) * exp(B2(u)*w2) * exp(B3(u)*w3)
              const q0 = keyQuats[segIdx];
              const q1 = keyQuats[nextIdx];
              w1.copy(tangents[segIdx]).multiplyScalar(span / 3);
              w3.copy(tangents[nextIdx]).multiplyScalar(span / 3);

              qInv.copy(q0).invert();
              qRel.copy(qInv).multiply(q1).normalize();
              quatExp(vTmp.copy(w1).negate(), qNegW1);
              quatExp(vTmp.copy(w3).negate(), qNegW3);
              qTargetB.copy(qNegW1).multiply(qRel).multiply(qNegW3).normalize();
              quatLog(qTargetB, w2);

              const om = 1 - u;
              const b1 = 1 - om * om * om;
              const b2 = u * u * (3 - 2 * u);
              const b3 = u * u * u;

              quatExp(vTmp.copy(w1).multiplyScalar(b1), qExp1);
              quatExp(vTmp.copy(w2).multiplyScalar(b2), qExp2);
              quatExp(vTmp.copy(w3).multiplyScalar(b3), qExp3);
              qTarget.copy(q0).multiply(qExp1).multiply(qExp2).multiply(qExp3).normalize();
              strength = a.kf.strength + (b.kf.strength - a.kf.strength) * b2;
            } else {
              const alpha = evalTransitionEase(u, segEase ?? b.kf.ease);
              qTarget.copy(keyQuats[segIdx]);
              qTargetB.copy(keyQuats[nextIdx]);
              if (qTarget.dot(qTargetB) < 0) {
                qTargetB.set(-qTargetB.x, -qTargetB.y, -qTargetB.z, -qTargetB.w);
              }
              qTarget.slerp(qTargetB, alpha).normalize();
              strength = a.kf.strength + (b.kf.strength - a.kf.strength) * alpha;
            }
          }
        }

        const o = f * 4;
        if (strength >= 0.9999) {
          quats[o] = qTarget.x;
          quats[o + 1] = qTarget.y;
          quats[o + 2] = qTarget.z;
          quats[o + 3] = qTarget.w;
        } else if (strength > 1e-5) {
          qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
          if (qCur.dot(qTarget) < 0) {
            qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
          }
          qCur.slerp(qTarget, strength).normalize();
          quats[o] = qCur.x;
          quats[o + 1] = qCur.y;
          quats[o + 2] = qCur.z;
          quats[o + 3] = qCur.w;
        }
      }

      modifiedBones.add(bone);
    }

    // Subtle deterministic loop-seamless breathing & micro-life on torso/shoulders
    if (seqOpts.breathing > 1e-3 && clipDuration > 0.25) {
      const amp = seqOpts.breathing;
      const targetPeriod = 3.8;
      const cycles = seqOpts.loopWrap
        ? Math.max(1, Math.round(clipDuration / targetPeriod))
        : clipDuration / targetPeriod;
      const omega = (2 * Math.PI * cycles) / clipDuration;
      const breathTargets: Array<{
        bone: VrmHumanBoneName;
        rxDeg: number;
        ryDeg: number;
        rzDeg: number;
        phase: number;
      }> = [
        { bone: 'spine', rxDeg: -0.65 * amp, ryDeg: 0, rzDeg: 0.35 * amp, phase: 0 },
        { bone: 'chest', rxDeg: -1.45 * amp, ryDeg: 0, rzDeg: -0.25 * amp, phase: 0.25 },
        { bone: 'leftShoulder', rxDeg: 0, ryDeg: 0, rzDeg: 0.85 * amp, phase: 0.45 },
        { bone: 'rightShoulder', rxDeg: 0, ryDeg: 0, rzDeg: -0.85 * amp, phase: 0.45 },
        { bone: 'head', rxDeg: 0.55 * amp, ryDeg: 0, rzDeg: 0.35 * amp, phase: 0.7 },
      ];
      const qBreath = new THREE.Quaternion();
      for (const bt of breathTargets) {
        const quats = boneRotations.get(bt.bone);
        if (!quats || quats.length !== frameCount * 4) continue;
        for (let f = 0; f < frameCount; f++) {
          const tRel = times[f] - clipStart;
          const env = seqOpts.loopWrap
            ? 1
            : Math.sin(Math.PI * Math.max(0, Math.min(1, tRel / clipDuration)));
          const s = Math.sin(omega * tRel - bt.phase) * env;
          euler.set(
            bt.rxDeg * s * DEG2RAD,
            bt.ryDeg * s * DEG2RAD,
            bt.rzDeg * s * DEG2RAD,
            'XYZ',
          );
          qBreath.setFromEuler(euler);
          const o = f * 4;
          qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
          qCur.multiply(qBreath).normalize();
          quats[o] = qCur.x;
          quats[o + 1] = qCur.y;
          quats[o + 2] = qCur.z;
          quats[o + 3] = qCur.w;
        }
        modifiedBones.add(bt.bone);
      }
    }

    // Smooth C1 cubic Hermite hips translation interpolation
    if (hipsPositions && hipsBase) {
      const hipsKeys = seqKeys.filter((sk) => sk.hipsDelta !== null);
      const anyNonZeroHips = hipsKeys.some(
        (sk) =>
          sk.hipsDelta &&
          (Math.abs(sk.hipsDelta[0]) > 1e-5 ||
            Math.abs(sk.hipsDelta[1]) > 1e-5 ||
            Math.abs(sk.hipsDelta[2]) > 1e-5),
      );
      if (anyNonZeroHips && hipsKeys.length > 0) {
        const hipsTangents: THREE.Vector3[] = hipsKeys.map(() => new THREE.Vector3());
        if (useSpline && hipsKeys.length >= 3) {
          for (let i = 1; i < hipsKeys.length - 1; i++) {
            const cur = hipsKeys[i];
            if (cur.hasExplicitHold || cur.kf.ease === 'easeInOut') continue;
            const prev = hipsKeys[i - 1];
            const next = hipsKeys[i + 1];
            const dtIn = Math.max(1e-4, cur.holdStart - prev.holdEnd);
            const dtOut = Math.max(1e-4, next.holdStart - cur.holdEnd);
            const dPrev = prev.hipsDelta!;
            const dCur = cur.hipsDelta!;
            const dNext = next.hipsDelta!;
            vIn.set(
              (dCur[0] - dPrev[0]) / dtIn,
              (dCur[1] - dPrev[1]) / dtIn,
              (dCur[2] - dPrev[2]) / dtIn,
            );
            vOut.set(
              (dNext[0] - dCur[0]) / dtOut,
              (dNext[1] - dCur[1]) / dtOut,
              (dNext[2] - dCur[2]) / dtOut,
            );
            computeClampedTangentVec3(vIn, vOut, dtIn, dtOut, hipsTangents[i]);
          }
        }

        for (let f = 0; f < frameCount; f++) {
          const t = times[f];
          let dx = 0;
          let dy = 0;
          let dz = 0;
          let strength = 1;

          if (hipsKeys.length === 1 || t <= hipsKeys[0].holdEnd) {
            const d = hipsKeys[0].hipsDelta!;
            dx = d[0];
            dy = d[1];
            dz = d[2];
            strength = hipsKeys[0].kf.strength;
          } else if (t >= hipsKeys[hipsKeys.length - 1].holdStart) {
            const last = hipsKeys[hipsKeys.length - 1];
            const d = last.hipsDelta!;
            dx = d[0];
            dy = d[1];
            dz = d[2];
            strength = last.kf.strength;
          } else {
            let segIdx = 0;
            for (let i = 0; i < hipsKeys.length - 1; i++) {
              if (t >= hipsKeys[i].holdStart && t <= hipsKeys[i + 1].holdEnd) {
                segIdx = i;
                break;
              }
              if (t > hipsKeys[i].holdEnd) {
                segIdx = i;
              }
            }
            const nextIdx = Math.min(hipsKeys.length - 1, segIdx + 1);
            const a = hipsKeys[segIdx];
            const b = hipsKeys[nextIdx];
            const dA = a.hipsDelta!;
            const dB = b.hipsDelta!;
            if (t <= a.holdEnd || segIdx === nextIdx) {
              dx = dA[0];
              dy = dA[1];
              dz = dA[2];
              strength = a.kf.strength;
            } else if (t >= b.holdStart) {
              dx = dB[0];
              dy = dB[1];
              dz = dB[2];
              strength = b.kf.strength;
            } else {
              const span = Math.max(1e-5, b.holdStart - a.holdEnd);
              const u = Math.max(0, Math.min(1, (t - a.holdEnd) / span));
              const segEase =
                seqOpts.interpolation === 'linear'
                  ? 'linear'
                  : seqOpts.interpolation === 'smoothstep'
                    ? b.kf.ease
                    : b.kf.ease === 'linear'
                      ? 'linear'
                      : null;

              if (useSpline && segEase === null) {
                const u2 = u * u;
                const u3 = u2 * u;
                const h00 = 2 * u3 - 3 * u2 + 1;
                const h10 = u3 - 2 * u2 + u;
                const h01 = -2 * u3 + 3 * u2;
                const h11 = u3 - u2;
                const mA = hipsTangents[segIdx];
                const mB = hipsTangents[nextIdx];
                dx = h00 * dA[0] + h10 * span * mA.x + h01 * dB[0] + h11 * span * mB.x;
                dy = h00 * dA[1] + h10 * span * mA.y + h01 * dB[1] + h11 * span * mB.y;
                dz = h00 * dA[2] + h10 * span * mA.z + h01 * dB[2] + h11 * span * mB.z;
                strength = a.kf.strength + (b.kf.strength - a.kf.strength) * h01;
              } else {
                const alpha = evalTransitionEase(u, segEase ?? b.kf.ease);
                dx = dA[0] + (dB[0] - dA[0]) * alpha;
                dy = dA[1] + (dB[1] - dA[1]) * alpha;
                dz = dA[2] + (dB[2] - dA[2]) * alpha;
                strength = a.kf.strength + (b.kf.strength - a.kf.strength) * alpha;
              }
            }
          }

          const o = f * 3;
          hipsPositions[o] = hipsBase[o] + dx * strength;
          hipsPositions[o + 1] = hipsBase[o + 1] + dy * strength;
          hipsPositions[o + 2] = hipsBase[o + 2] + dz * strength;
        }
      }
    }

    for (const bone of modifiedBones) {
      const quats = boneRotations.get(bone);
      if (quats) enforceQuaternionContinuity(quats, frameCount);
    }

    return { activeCount: seqKeys.length, createdBones };
  }

  let activeCount = 0;

  for (const kf of keyframes) {
    if (!kf.enabled || kf.strength <= 1e-4) continue;
    const entries = Object.entries(kf.bones) as Array<
      [VrmHumanBoneName, [number, number, number] | undefined]
    >;
    const hipsDelta = kf.hipsPositionDelta;
    const hasHipsDelta =
      Boolean(hipsPositions && hipsBase && hipsPositions.length === frameCount * 3) &&
      Boolean(
        hipsDelta &&
          (Math.abs(hipsDelta[0]) > 1e-5 ||
            Math.abs(hipsDelta[1]) > 1e-5 ||
            Math.abs(hipsDelta[2]) > 1e-5),
      );
    if (entries.length === 0 && !hasHipsDelta) continue;

    // Pre-compute per-frame weights once per keyframe
    let anyActiveFrame = false;
    const weights = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      const env = evaluatePoseTweakWeight(times[f], {
        id: kf.id,
        bone: 'hips',
        startSec: kf.startSec,
        endSec: kf.endSec,
        fadeInSec: kf.fadeInSec,
        fadeOutSec: kf.fadeOutSec,
        rotationDeg: [0, 0, 0],
        space: 'local',
        ease: kf.ease,
        enabled: kf.enabled,
      });
      const w = Math.max(0, Math.min(1, env * kf.strength));
      weights[f] = w;
      if (w > 1e-5) anyActiveFrame = true;
    }
    if (!anyActiveFrame) continue;

    const allowedMaskBones =
      kf.mask && kf.mask !== 'custom' ? new Set(getBonesForPoseMask(kf.mask)) : null;

    let touched = false;
    for (const [bone, rotDeg] of entries) {
      if (!rotDeg) continue;
      if (allowedMaskBones && !allowedMaskBones.has(bone)) continue;
      let quats = boneRotations.get(bone);
      if (!quats) {
        quats = new Float32Array(frameCount * 4);
        for (let f = 0; f < frameCount; f++) {
          quats[f * 4 + 3] = 1;
        }
        boneRotations.set(bone, quats);
        createdBones.push(bone);
      }
      if (quats.length !== frameCount * 4) continue;

      euler.set(rotDeg[0] * DEG2RAD, rotDeg[1] * DEG2RAD, rotDeg[2] * DEG2RAD, 'XYZ');
      qTarget.setFromEuler(euler).normalize();
      if (qTarget.w < 0) {
        qTarget.set(-qTarget.x, -qTarget.y, -qTarget.z, -qTarget.w);
      }

      for (let f = 0; f < frameCount; f++) {
        const w = weights[f];
        if (w <= 1e-5) continue;
        const o = f * 4;
        if (w >= 0.9999) {
          quats[o] = qTarget.x;
          quats[o + 1] = qTarget.y;
          quats[o + 2] = qTarget.z;
          quats[o + 3] = qTarget.w;
        } else {
          qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
          if (qCur.dot(qTarget) < 0) {
            qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
          }
          qCur.slerp(qTarget, w).normalize();
          quats[o] = qCur.x;
          quats[o + 1] = qCur.y;
          quats[o + 2] = qCur.z;
          quats[o + 3] = qCur.w;
        }
      }

      touched = true;
      modifiedBones.add(bone);
    }

    if (hasHipsDelta && hipsPositions && hipsBase && hipsDelta) {
      for (let f = 0; f < frameCount; f++) {
        const w = weights[f];
        if (w <= 1e-5) continue;
        const o = f * 3;
        const inv = 1 - w;
        hipsPositions[o] = hipsPositions[o] * inv + (hipsBase[o] + hipsDelta[0]) * w;
        hipsPositions[o + 1] = hipsPositions[o + 1] * inv + (hipsBase[o + 1] + hipsDelta[1]) * w;
        hipsPositions[o + 2] = hipsPositions[o + 2] * inv + (hipsBase[o + 2] + hipsDelta[2]) * w;
      }
      touched = true;
    }

    if (touched) activeCount++;
  }

  for (const bone of modifiedBones) {
    const quats = boneRotations.get(bone);
    if (quats) enforceQuaternionContinuity(quats, frameCount);
  }

  return { activeCount, createdBones };
}

/**
 * Smoothly crossfades the tail `[duration - loopBlendSec, duration]` of bone rotations,
 * hips positions, and optional scalar expression tracks back into frame 0 so the clip
 * loops seamlessly with zero visual pop.
 */
export function applyLoopSeamBlendToTracks(
  times: Float32Array,
  hipsPositions: Float32Array | null,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  expressions: Map<string, Float32Array> | null,
  loopBlendSec: number,
): number {
  const frameCount = times.length;
  if (frameCount < 3 || loopBlendSec <= 1e-4) return 0;

  const duration = times[frameCount - 1];
  if (duration <= 1e-4) return 0;

  const appliedBlend = Math.min(loopBlendSec, duration * 0.49);
  const blendStart = duration - appliedBlend;

  const qFirst = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();

  for (const quats of boneRotations.values()) {
    if (quats.length !== frameCount * 4) continue;
    qFirst.set(quats[0], quats[1], quats[2], quats[3]).normalize();

    for (let f = 0; f < frameCount; f++) {
      const t = times[f];
      if (t < blendStart - 1e-6) continue;
      const u = appliedBlend > 1e-6 ? Math.max(0, Math.min(1, (t - blendStart) / appliedBlend)) : 1;
      const w = u * u * (3 - 2 * u);

      const o = f * 4;
      qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
      if (qCur.dot(qFirst) < 0) {
        qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
      }
      qCur.slerp(qFirst, w).normalize();
      quats[o] = qCur.x;
      quats[o + 1] = qCur.y;
      quats[o + 2] = qCur.z;
      quats[o + 3] = qCur.w;
    }

    enforceQuaternionContinuity(quats, frameCount);
  }

  if (hipsPositions && hipsPositions.length === frameCount * 3) {
    const x0 = hipsPositions[0];
    const y0 = hipsPositions[1];
    const z0 = hipsPositions[2];
    for (let f = 0; f < frameCount; f++) {
      const t = times[f];
      if (t < blendStart - 1e-6) continue;
      const u = appliedBlend > 1e-6 ? Math.max(0, Math.min(1, (t - blendStart) / appliedBlend)) : 1;
      const w = u * u * (3 - 2 * u);
      const o = f * 3;
      hipsPositions[o] = hipsPositions[o] + (x0 - hipsPositions[o]) * w;
      hipsPositions[o + 1] = hipsPositions[o + 1] + (y0 - hipsPositions[o + 1]) * w;
      hipsPositions[o + 2] = hipsPositions[o + 2] + (z0 - hipsPositions[o + 2]) * w;
    }
  }

  if (expressions) {
    for (const values of expressions.values()) {
      if (values.length !== frameCount) continue;
      const v0 = values[0];
      for (let f = 0; f < frameCount; f++) {
        const t = times[f];
        if (t < blendStart - 1e-6) continue;
        const u =
          appliedBlend > 1e-6 ? Math.max(0, Math.min(1, (t - blendStart) / appliedBlend)) : 1;
        const w = u * u * (3 - 2 * u);
        values[f] = values[f] + (v0 - values[f]) * w;
      }
    }
  }

  return Math.round(appliedBlend * 1000) / 1000;
}

/**
 * Error-bounded Douglas-Peucker decimation for quaternion tracks.
 * Static bones (e.g., locked fingers) collapse all the way down to 2 keyframes `[t0, tEnd]`.
 */
export function decimateQuaternionTrack(
  times: Float32Array,
  quats: Float32Array,
  toleranceDeg: number,
): { times: Float32Array; values: Float32Array } {
  const n = times.length;
  if (n <= 2 || toleranceDeg <= 0 || quats.length !== n * 4) {
    return { times: times.slice(), values: quats.slice() };
  }

  const tolRad = toleranceDeg * DEG2RAD;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const qInterp = new THREE.Quaternion();
  const qActual = new THREE.Quaternion();

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;

    const t0 = times[i0];
    const t1 = times[i1];
    const span = t1 - t0;

    const o0 = i0 * 4;
    const o1 = i1 * 4;
    q0.set(quats[o0], quats[o0 + 1], quats[o0 + 2], quats[o0 + 3]).normalize();
    q1.set(quats[o1], quats[o1 + 1], quats[o1 + 2], quats[o1 + 3]).normalize();
    if (q0.dot(q1) < 0) {
      q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
    }

    let maxErr = -1;
    let maxIdx = -1;

    for (let k = i0 + 1; k < i1; k++) {
      const alpha = span > 1e-9 ? (times[k] - t0) / span : 0;
      qInterp.copy(q0).slerp(q1, alpha).normalize();
      const ok = k * 4;
      qActual.set(quats[ok], quats[ok + 1], quats[ok + 2], quats[ok + 3]).normalize();
      const dot = Math.min(1, Math.abs(qActual.dot(qInterp)));
      const errRad = 2 * Math.acos(dot);
      if (errRad > maxErr) {
        maxErr = errRad;
        maxIdx = k;
      }
    }

    if (maxIdx !== -1 && maxErr > tolRad) {
      keep[maxIdx] = 1;
      stack.push([i0, maxIdx]);
      stack.push([maxIdx, i1]);
    }
  }

  let keptCount = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) keptCount++;
  }

  const outTimes = new Float32Array(keptCount);
  const outQuats = new Float32Array(keptCount * 4);
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    outTimes[w] = times[i];
    const si = i * 4;
    const di = w * 4;
    outQuats[di] = quats[si];
    outQuats[di + 1] = quats[si + 1];
    outQuats[di + 2] = quats[si + 2];
    outQuats[di + 3] = quats[si + 3];
    w++;
  }

  enforceQuaternionContinuity(outQuats, keptCount);
  return { times: outTimes, values: outQuats };
}

/**
 * Error-bounded Douglas-Peucker decimation for 3D position tracks (tolerance in meters).
 */
export function decimateVec3Track(
  times: Float32Array,
  positions: Float32Array,
  toleranceMeters: number,
): { times: Float32Array; values: Float32Array } {
  const n = times.length;
  if (n <= 2 || toleranceMeters <= 0 || positions.length !== n * 3) {
    return { times: times.slice(), values: positions.slice() };
  }

  const tolSq = toleranceMeters * toleranceMeters;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;

    const t0 = times[i0];
    const t1 = times[i1];
    const span = t1 - t0;

    const o0 = i0 * 3;
    const o1 = i1 * 3;
    const x0 = positions[o0];
    const y0 = positions[o0 + 1];
    const z0 = positions[o0 + 2];
    const dx = positions[o1] - x0;
    const dy = positions[o1 + 1] - y0;
    const dz = positions[o1 + 2] - z0;

    let maxErrSq = -1;
    let maxIdx = -1;

    for (let k = i0 + 1; k < i1; k++) {
      const alpha = span > 1e-9 ? (times[k] - t0) / span : 0;
      const ok = k * 3;
      const ex = positions[ok] - (x0 + dx * alpha);
      const ey = positions[ok + 1] - (y0 + dy * alpha);
      const ez = positions[ok + 2] - (z0 + dz * alpha);
      const errSq = ex * ex + ey * ey + ez * ez;
      if (errSq > maxErrSq) {
        maxErrSq = errSq;
        maxIdx = k;
      }
    }

    if (maxIdx !== -1 && maxErrSq > tolSq) {
      keep[maxIdx] = 1;
      stack.push([i0, maxIdx]);
      stack.push([maxIdx, i1]);
    }
  }

  let keptCount = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) keptCount++;
  }

  const outTimes = new Float32Array(keptCount);
  const outVals = new Float32Array(keptCount * 3);
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    outTimes[w] = times[i];
    const si = i * 3;
    const di = w * 3;
    outVals[di] = positions[si];
    outVals[di + 1] = positions[si + 1];
    outVals[di + 2] = positions[si + 2];
    w++;
  }

  return { times: outTimes, values: outVals };
}

/**
 * Error-bounded Douglas-Peucker decimation for scalar tracks (e.g. expression weights).
 */
export function decimateScalarTrack(
  times: Float32Array,
  values: Float32Array,
  tolerance: number,
): { times: Float32Array; values: Float32Array } {
  const n = times.length;
  if (n <= 2 || tolerance <= 0 || values.length !== n) {
    return { times: times.slice(), values: values.slice() };
  }

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;

    const t0 = times[i0];
    const t1 = times[i1];
    const span = t1 - t0;
    const v0 = values[i0];
    const dv = values[i1] - v0;

    let maxErr = -1;
    let maxIdx = -1;

    for (let k = i0 + 1; k < i1; k++) {
      const alpha = span > 1e-9 ? (times[k] - t0) / span : 0;
      const err = Math.abs(values[k] - (v0 + dv * alpha));
      if (err > maxErr) {
        maxErr = err;
        maxIdx = k;
      }
    }

    if (maxIdx !== -1 && maxErr > tolerance) {
      keep[maxIdx] = 1;
      stack.push([i0, maxIdx]);
      stack.push([maxIdx, i1]);
    }
  }

  let keptCount = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) keptCount++;
  }

  const outTimes = new Float32Array(keptCount);
  const outVals = new Float32Array(keptCount);
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    outTimes[w] = times[i];
    outVals[w] = values[i];
    w++;
  }

  return { times: outTimes, values: outVals };
}
