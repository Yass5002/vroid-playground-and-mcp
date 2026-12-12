import * as THREE from 'three';
import {
  getBonesForPoseMask,
  type PoseKeyframe,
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

/**
 * Applies absolute stamped pose keyframes onto dense per-bone quaternion arrays via
 * smooth shortest-arc SLERP blending. Missing bone tracks (e.g. sculpted finger poses on
 * clips without finger tracks) are created automatically and returned in `createdBones`.
 */
export function applyPoseKeyframesToBones(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  keyframes: readonly PoseKeyframe[],
): { activeCount: number; createdBones: VrmHumanBoneName[] } {
  const frameCount = times.length;
  if (frameCount === 0 || keyframes.length === 0) {
    return { activeCount: 0, createdBones: [] };
  }

  const createdBones: VrmHumanBoneName[] = [];
  const modifiedBones = new Set<VrmHumanBoneName>();
  const qTarget = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  let activeCount = 0;

  for (const kf of keyframes) {
    if (!kf.enabled || kf.strength <= 1e-4) continue;
    const entries = Object.entries(kf.bones) as Array<
      [VrmHumanBoneName, [number, number, number] | undefined]
    >;
    if (entries.length === 0) continue;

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
