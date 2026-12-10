import * as THREE from 'three';
import { enforceQuaternionContinuity } from './postProcess';

const RAD2DEG = 180 / Math.PI;

function quatAngleDeg(
  quats: Float32Array,
  i0: number,
  i1: number,
): number {
  const o0 = i0 * 4;
  const o1 = i1 * 4;
  const dot = Math.abs(
    quats[o0] * quats[o1] +
      quats[o0 + 1] * quats[o1 + 1] +
      quats[o0 + 2] * quats[o1 + 2] +
      quats[o0 + 3] * quats[o1 + 3],
  );
  const clamped = Math.min(1, dot);
  return 2 * Math.acos(clamped) * RAD2DEG;
}

/**
 * Stage A: Detects isolated single-frame (and 2-frame) angular velocity spikes
 * exceeding `thresholdDeg` per frame and replaces them via time-weighted neighbor SLERP.
 * Operates in-place on dense `[x, y, z, w, ...]` quaternion tracks.
 */
export function clampQuaternionSpikes(
  times: Float32Array,
  quats: Float32Array,
  thresholdDeg: number,
): number {
  const n = times.length;
  if (n < 3 || thresholdDeg <= 0 || quats.length !== n * 4) return 0;

  enforceQuaternionContinuity(quats, n);

  const flagged = new Uint8Array(n);
  let spikeCount = 0;

  // Pass 1: Detect isolated 1-frame spikes where frame f jumps away from both f-1 and f+1
  // while neighbors f-1 and f+1 remain mutually consistent.
  for (let f = 1; f < n - 1; f++) {
    const prevDeg = quatAngleDeg(quats, f - 1, f);
    const nextDeg = quatAngleDeg(quats, f, f + 1);
    const bridgeDeg = quatAngleDeg(quats, f - 1, f + 1);

    if (
      prevDeg > thresholdDeg &&
      nextDeg > thresholdDeg &&
      bridgeDeg < Math.max(thresholdDeg * 0.9, Math.min(prevDeg, nextDeg) * 0.72)
    ) {
      flagged[f] = 1;
      spikeCount++;
    }
  }

  // Pass 2: Detect 2-frame paired glitches (f, f+1 jumped out together and returned at f+2)
  for (let f = 1; f < n - 2; f++) {
    if (flagged[f] || flagged[f + 1]) continue;
    const enterDeg = quatAngleDeg(quats, f - 1, f);
    const exitDeg = quatAngleDeg(quats, f + 1, f + 2);
    const bridgeDeg = quatAngleDeg(quats, f - 1, f + 2);
    if (
      enterDeg > thresholdDeg &&
      exitDeg > thresholdDeg &&
      bridgeDeg < Math.max(thresholdDeg * 1.15, Math.min(enterDeg, exitDeg) * 0.75)
    ) {
      flagged[f] = 1;
      flagged[f + 1] = 1;
      spikeCount += 2;
    }
  }

  if (spikeCount === 0) return 0;

  const qL = new THREE.Quaternion();
  const qR = new THREE.Quaternion();
  const qOut = new THREE.Quaternion();

  let f = 1;
  while (f < n - 1) {
    if (!flagged[f]) {
      f++;
      continue;
    }
    const leftAnchor = f - 1;
    let rightAnchor = f + 1;
    while (rightAnchor < n - 1 && flagged[rightAnchor]) {
      rightAnchor++;
    }

    const tL = times[leftAnchor];
    const tR = times[rightAnchor];
    const span = tR - tL;

    const oL = leftAnchor * 4;
    const oR = rightAnchor * 4;
    qL.set(quats[oL], quats[oL + 1], quats[oL + 2], quats[oL + 3]).normalize();
    qR.set(quats[oR], quats[oR + 1], quats[oR + 2], quats[oR + 3]).normalize();
    if (qL.dot(qR) < 0) {
      qR.set(-qR.x, -qR.y, -qR.z, -qR.w);
    }

    for (let k = leftAnchor + 1; k < rightAnchor; k++) {
      const alpha = span > 1e-9 ? Math.max(0, Math.min(1, (times[k] - tL) / span)) : 0.5;
      qOut.copy(qL).slerp(qR, alpha).normalize();
      const ok = k * 4;
      quats[ok] = qOut.x;
      quats[ok + 1] = qOut.y;
      quats[ok + 2] = qOut.z;
      quats[ok + 3] = qOut.w;
    }

    f = rightAnchor + 1;
  }

  enforceQuaternionContinuity(quats, n);
  return spikeCount;
}

function oneEuroAlpha(cutoffHz: number, dt: number): number {
  const safeDt = Math.max(1e-4, dt);
  const tau = 1 / (2 * Math.PI * Math.max(0.05, cutoffHz));
  return 1 / (1 + tau / safeDt);
}

/**
 * Stage B: Zero-phase (forward-backward) velocity-adaptive One-Euro SLERP filter
 * in quaternion space. Suppresses micro-jitter while preserving fast deliberate swings
 * and introducing zero phase lag.
 */
export function smoothQuaternionTrackZeroPhase(
  times: Float32Array,
  quats: Float32Array,
  strength: number,
): void {
  const n = times.length;
  if (n < 3 || strength <= 1e-3 || quats.length !== n * 4) return;

  const s = Math.max(0, Math.min(1, strength));
  // Map strength [0..1] to One-Euro cutoff parameters:
  // Low strength (0.2) -> high cutoff (~7.5 Hz), gentle de-jitter
  // Medium strength (0.35) -> ~4.4 Hz, cleans GVHMR tremor while keeping accents crisp
  // High strength (1.0) -> ~1.1 Hz, strong smoothing
  const minCutoff = 1.1 + (1 - s) * (1 - s) * 9.5;
  const beta = 0.04 + (1 - s) * 0.14;
  const dCutoff = 1.5;

  enforceQuaternionContinuity(quats, n);

  const forward = new Float32Array(n * 4);
  const qPrev = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const qFilt = new THREE.Quaternion();

  // Forward pass
  forward[0] = quats[0];
  forward[1] = quats[1];
  forward[2] = quats[2];
  forward[3] = quats[3];
  qFilt.set(quats[0], quats[1], quats[2], quats[3]).normalize();
  let smoothedSpeed = 0;

  for (let f = 1; f < n; f++) {
    const dt = Math.max(1e-4, times[f] - times[f - 1]);
    const o = f * 4;
    qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
    if (qFilt.dot(qCur) < 0) {
      qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
    }

    const dot = Math.min(1, Math.abs(qFilt.dot(qCur)));
    const angSpeedRad = (2 * Math.acos(dot)) / dt;
    const alphaD = oneEuroAlpha(dCutoff, dt);
    smoothedSpeed = smoothedSpeed + (angSpeedRad - smoothedSpeed) * alphaD;

    const cutoff = minCutoff + beta * smoothedSpeed * RAD2DEG * 0.05;
    const alpha = oneEuroAlpha(cutoff, dt);

    qFilt.slerp(qCur, alpha).normalize();
    forward[o] = qFilt.x;
    forward[o + 1] = qFilt.y;
    forward[o + 2] = qFilt.z;
    forward[o + 3] = qFilt.w;
  }

  // Backward pass on `forward` -> write back into `quats` (zero phase lag)
  const last = (n - 1) * 4;
  quats[last] = forward[last];
  quats[last + 1] = forward[last + 1];
  quats[last + 2] = forward[last + 2];
  quats[last + 3] = forward[last + 3];
  qFilt.set(forward[last], forward[last + 1], forward[last + 2], forward[last + 3]).normalize();
  smoothedSpeed = 0;

  for (let f = n - 2; f >= 0; f--) {
    const dt = Math.max(1e-4, times[f + 1] - times[f]);
    const o = f * 4;
    qCur.set(forward[o], forward[o + 1], forward[o + 2], forward[o + 3]).normalize();
    if (qFilt.dot(qCur) < 0) {
      qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
    }

    const dot = Math.min(1, Math.abs(qFilt.dot(qCur)));
    const angSpeedRad = (2 * Math.acos(dot)) / dt;
    const alphaD = oneEuroAlpha(dCutoff, dt);
    smoothedSpeed = smoothedSpeed + (angSpeedRad - smoothedSpeed) * alphaD;

    const cutoff = minCutoff + beta * smoothedSpeed * RAD2DEG * 0.05;
    const alpha = oneEuroAlpha(cutoff, dt);

    qFilt.slerp(qCur, alpha).normalize();
    quats[o] = qFilt.x;
    quats[o + 1] = qFilt.y;
    quats[o + 2] = qFilt.z;
    quats[o + 3] = qFilt.w;
  }

  void qPrev;
  enforceQuaternionContinuity(quats, n);
}

/**
 * Zero-phase velocity-adaptive One-Euro filter for 3D hips translation tracks `[x, y, z, ...]`.
 */
export function smoothVec3TrackZeroPhase(
  times: Float32Array,
  positions: Float32Array,
  strength: number,
): void {
  const n = times.length;
  if (n < 3 || strength <= 1e-3 || positions.length !== n * 3) return;

  const s = Math.max(0, Math.min(1, strength));
  const minCutoff = 1.0 + (1 - s) * (1 - s) * 8.5;
  const beta = 0.25 + (1 - s) * 0.75;
  const dCutoff = 1.5;

  const forward = new Float32Array(n * 3);
  forward[0] = positions[0];
  forward[1] = positions[1];
  forward[2] = positions[2];

  let fx = positions[0];
  let fy = positions[1];
  let fz = positions[2];
  let speed = 0;

  for (let f = 1; f < n; f++) {
    const dt = Math.max(1e-4, times[f] - times[f - 1]);
    const o = f * 3;
    const dx = positions[o] - fx;
    const dy = positions[o + 1] - fy;
    const dz = positions[o + 2] - fz;
    const vel = Math.sqrt(dx * dx + dy * dy + dz * dz) / dt;
    const alphaD = oneEuroAlpha(dCutoff, dt);
    speed = speed + (vel - speed) * alphaD;

    const alpha = oneEuroAlpha(minCutoff + beta * speed, dt);
    fx += dx * alpha;
    fy += dy * alpha;
    fz += dz * alpha;
    forward[o] = fx;
    forward[o + 1] = fy;
    forward[o + 2] = fz;
  }

  const last = (n - 1) * 3;
  fx = forward[last];
  fy = forward[last + 1];
  fz = forward[last + 2];
  positions[last] = fx;
  positions[last + 1] = fy;
  positions[last + 2] = fz;
  speed = 0;

  for (let f = n - 2; f >= 0; f--) {
    const dt = Math.max(1e-4, times[f + 1] - times[f]);
    const o = f * 3;
    const dx = forward[o] - fx;
    const dy = forward[o + 1] - fy;
    const dz = forward[o + 2] - fz;
    const vel = Math.sqrt(dx * dx + dy * dy + dz * dz) / dt;
    const alphaD = oneEuroAlpha(dCutoff, dt);
    speed = speed + (vel - speed) * alphaD;

    const alpha = oneEuroAlpha(minCutoff + beta * speed, dt);
    fx += dx * alpha;
    fy += dy * alpha;
    fz += dz * alpha;
    positions[o] = fx;
    positions[o + 1] = fy;
    positions[o + 2] = fz;
  }
}
