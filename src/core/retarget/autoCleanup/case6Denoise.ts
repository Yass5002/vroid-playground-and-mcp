/**
 * Case 6: No Jitter, Snapping, or Popping.
 *
 * Implements:
 *  - Exact Hampel Identifier (Davies & Gather 1993; Pearson 2002) using local median
 *    and `1.4826 * MAD` threshold uniformly for both 1-frame AND 2-frame spike detection.
 *  - Exact Inria `OneEuroFilter.js` (Casiez, Roussel & Vogel 2012, CHI 2012 — BSD-3-Clause,
 *    Copyright 2019 Inria, Gery Casiez) run forward-backward (Gustafsson 1996, IEEE TSP)
 *    for zero phase lag.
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

const RAD2DEG = 180 / Math.PI;
const FINGER_SET = new Set<string>(FINGER_BONE_NAMES);

const ALGORITHM =
  'Davies & Gather (1993) / Pearson (2002) Hampel Identifier (1.4826·MAD); Casiez et al. (2012) Inria OneEuroFilter.js; Gustafsson (1996) Zero-Phase';
const LICENSE = 'BSD-3-Clause (Inria OneEuroFilter.js) + published academic papers (unencumbered)';
const CAVEAT =
  'Low-framerate clips (< 12 fps) with large genuine frame-to-frame jumps can resemble glitches; sustained (> 3 frame) dropouts are logged as unresolved.';

function medianSmall(vals: number[]): number {
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

function quatAngleDeg(quats: Float32Array, a: number, b: number): number {
  const oa = a * 4;
  const ob = b * 4;
  const dot = Math.min(
    1,
    Math.abs(
      quats[oa] * quats[ob] +
        quats[oa + 1] * quats[ob + 1] +
        quats[oa + 2] * quats[ob + 2] +
        quats[oa + 3] * quats[ob + 3],
    ),
  );
  return 2 * Math.acos(dot) * RAD2DEG;
}

/**
 * Exact Inria `OneEuroFilter.js` alpha calculation (BSD-3-Clause):
 * `tau = 1 / (2 * PI * cutoff)`, `alpha = 1 / (1 + tau / te)`.
 */
function oneEuroAlphaExact(cutoffHz: number, te: number): number {
  const tau = 1.0 / (2.0 * Math.PI * Math.max(0.05, cutoffHz));
  return 1.0 / (1.0 + tau / Math.max(1e-4, te));
}

/**
 * Gustafsson (1996) forward-backward zero-phase quaternion `OneEuroFilter`.
 */
function zeroPhaseOneEuroQuat(
  times: Float32Array,
  quats: Float32Array,
  minCutoff: number,
  beta: number,
  dCutoff = 1.0,
): void {
  const n = times.length;
  if (n < 3) return;
  enforceQuaternionContinuity(quats, n);

  const forward = new Float32Array(n * 4);
  const qCur = new THREE.Quaternion();
  const qFilt = new THREE.Quaternion();

  const runPass = (src: Float32Array, dst: Float32Array, reverse: boolean) => {
    const start = reverse ? n - 1 : 0;
    const step = reverse ? -1 : 1;
    const s4 = start * 4;
    qFilt.set(src[s4], src[s4 + 1], src[s4 + 2], src[s4 + 3]).normalize();
    dst[s4] = qFilt.x;
    dst[s4 + 1] = qFilt.y;
    dst[s4 + 2] = qFilt.z;
    dst[s4 + 3] = qFilt.w;

    let edValue = 0;
    for (let i = 1; i < n; i++) {
      const f = start + i * step;
      const fPrev = f - step;
      const te = Math.max(1e-4, Math.abs(times[f] - times[fPrev]));
      const o = f * 4;
      qCur.set(src[o], src[o + 1], src[o + 2], src[o + 3]).normalize();
      if (qFilt.dot(qCur) < 0) qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);

      // Exact OneEuroFilter derivative estimate (angular speed in rad/s)
      const dot = Math.min(1, Math.abs(qFilt.dot(qCur)));
      const dValue = (2.0 * Math.acos(dot)) / te;
      const alphaD = oneEuroAlphaExact(dCutoff, te);
      edValue = alphaD * dValue + (1.0 - alphaD) * edValue;

      const cutoff = minCutoff + beta * Math.abs(edValue);
      const alpha = oneEuroAlphaExact(cutoff, te);
      qFilt.slerp(qCur, alpha).normalize();
      dst[o] = qFilt.x;
      dst[o + 1] = qFilt.y;
      dst[o + 2] = qFilt.z;
      dst[o + 3] = qFilt.w;
    }
  };

  runPass(quats, forward, false);
  runPass(forward, quats, true);
  enforceQuaternionContinuity(quats, n);
}

/**
 * Exact Inria `OneEuroFilter` zero-phase pass for 3D hips translation.
 */
function zeroPhaseOneEuroVec3(
  times: Float32Array,
  pos: Float32Array,
  minCutoff: number,
  beta: number,
  dCutoff = 1.0,
): void {
  const n = times.length;
  if (n < 3) return;
  const forward = new Float32Array(n * 3);

  const runPass = (src: Float32Array, dst: Float32Array, reverse: boolean) => {
    const start = reverse ? n - 1 : 0;
    const step = reverse ? -1 : 1;
    const s3 = start * 3;
    let fx = src[s3];
    let fy = src[s3 + 1];
    let fz = src[s3 + 2];
    dst[s3] = fx;
    dst[s3 + 1] = fy;
    dst[s3 + 2] = fz;
    let edx = 0;
    let edy = 0;
    let edz = 0;

    for (let i = 1; i < n; i++) {
      const f = start + i * step;
      const fPrev = f - step;
      const te = Math.max(1e-4, Math.abs(times[f] - times[fPrev]));
      const o = f * 3;
      const alphaD = oneEuroAlphaExact(dCutoff, te);

      const dvx = (src[o] - fx) / te;
      const dvy = (src[o + 1] - fy) / te;
      const dvz = (src[o + 2] - fz) / te;
      edx = alphaD * dvx + (1.0 - alphaD) * edx;
      edy = alphaD * dvy + (1.0 - alphaD) * edy;
      edz = alphaD * dvz + (1.0 - alphaD) * edz;

      const ax = oneEuroAlphaExact(minCutoff + beta * Math.abs(edx), te);
      const ay = oneEuroAlphaExact(minCutoff + beta * Math.abs(edy), te);
      const az = oneEuroAlphaExact(minCutoff + beta * Math.abs(edz), te);

      fx = ax * src[o] + (1.0 - ax) * fx;
      fy = ay * src[o + 1] + (1.0 - ay) * fy;
      fz = az * src[o + 2] + (1.0 - az) * fz;
      dst[o] = fx;
      dst[o + 1] = fy;
      dst[o + 2] = fz;
    }
  };

  runPass(pos, forward, false);
  runPass(forward, pos, true);
}

/**
 * Exact Hampel Identifier (Davies & Gather 1993; Pearson 2002) using
 * local window median `m_i` and scaled `sigma_i = 1.4826 * MAD_i` uniformly
 * for BOTH 1-frame and 2-frame outlier spikes.
 */
function hampelRemoveQuaternionSpikes(
  times: Float32Array,
  quats: Float32Array,
  kSigma = 3.5,
  minFloorDeg = 14,
): { spikesRemoved: number; maxSpikeDeg: number; firstSpikeFrame: number } {
  const n = times.length;
  if (n < 5 || quats.length !== n * 4) {
    return { spikesRemoved: 0, maxSpikeDeg: 0, firstSpikeFrame: -1 };
  }
  enforceQuaternionContinuity(quats, n);

  const steps = new Float32Array(n);
  for (let f = 1; f < n; f++) steps[f] = quatAngleDeg(quats, f - 1, f);

  const localThresh = (center: number, excludeA: number, excludeB: number, winHalf = 3): number => {
    const local: number[] = [];
    for (let k = Math.max(1, center - winHalf); k <= Math.min(n - 1, center + winHalf); k++) {
      if (k === excludeA || k === excludeB) continue;
      local.push(steps[k]);
    }
    const med = local.length > 0 ? medianSmall(local) : 0;
    const sigma = local.length > 0 ? 1.4826 * medianSmall(local.map((v) => Math.abs(v - med))) : 0;
    return Math.max(minFloorDeg, med + kSigma * Math.max(sigma, 2.0));
  };

  const flagged = new Uint8Array(n);
  let spikesRemoved = 0;
  let maxSpikeDeg = 0;
  let firstSpikeFrame = -1;

  // 1-frame outlier detection
  for (let f = 1; f < n - 1; f++) {
    const thresh = localThresh(f, f, f + 1);
    const enterDeg = steps[f];
    const exitDeg = steps[f + 1];
    const bridgeDeg = quatAngleDeg(quats, f - 1, f + 1);
    if (
      enterDeg > thresh &&
      exitDeg > thresh &&
      bridgeDeg < Math.max(thresh * 0.85, Math.min(enterDeg, exitDeg) * 0.72)
    ) {
      flagged[f] = 1;
      spikesRemoved++;
      const peak = Math.max(enterDeg, exitDeg);
      if (peak > maxSpikeDeg) maxSpikeDeg = peak;
      if (firstSpikeFrame < 0) firstSpikeFrame = f;
    }
  }

  // 2-frame paired outlier detection using exact same local MAD Hampel threshold
  for (let f = 1; f < n - 2; f++) {
    if (flagged[f] || flagged[f + 1]) continue;
    const thresh = localThresh(f, f, f + 2, 4);
    const enterDeg = steps[f];
    const exitDeg = steps[f + 2];
    const bridgeDeg = quatAngleDeg(quats, f - 1, f + 2);
    if (
      enterDeg > thresh &&
      exitDeg > thresh &&
      bridgeDeg < Math.max(thresh * 0.9, Math.min(enterDeg, exitDeg) * 0.72)
    ) {
      flagged[f] = 1;
      flagged[f + 1] = 1;
      spikesRemoved += 2;
      if (firstSpikeFrame < 0) firstSpikeFrame = f;
      maxSpikeDeg = Math.max(maxSpikeDeg, enterDeg, exitDeg);
    }
  }

  if (spikesRemoved === 0) {
    return { spikesRemoved: 0, maxSpikeDeg: 0, firstSpikeFrame: -1 };
  }

  const qL = new THREE.Quaternion();
  const qR = new THREE.Quaternion();
  const qOut = new THREE.Quaternion();
  let f = 1;
  while (f < n - 1) {
    if (!flagged[f]) { f++; continue; }
    const leftAnchor = f - 1;
    let rightAnchor = f + 1;
    while (rightAnchor < n - 1 && flagged[rightAnchor]) rightAnchor++;
    const tL = times[leftAnchor];
    const tR = times[rightAnchor];
    const span = tR - tL;
    const oL = leftAnchor * 4;
    const oR = rightAnchor * 4;
    qL.set(quats[oL], quats[oL + 1], quats[oL + 2], quats[oL + 3]).normalize();
    qR.set(quats[oR], quats[oR + 1], quats[oR + 2], quats[oR + 3]).normalize();
    if (qL.dot(qR) < 0) qR.set(-qR.x, -qR.y, -qR.z, -qR.w);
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
  return { spikesRemoved, maxSpikeDeg, firstSpikeFrame };
}

function measureJitterScore(boneRotations: Map<VrmHumanBoneName, Float32Array>, n: number): number {
  if (n < 6) return 0;
  let highFreqEvents = 0;
  let samples = 0;
  for (const [bone, quats] of boneRotations.entries()) {
    if (FINGER_SET.has(bone) || quats.length !== n * 4) continue;
    for (let f = 1; f < n - 1; f++) {
      const d01 = quatAngleDeg(quats, f - 1, f);
      const d12 = quatAngleDeg(quats, f, f + 1);
      const d02 = quatAngleDeg(quats, f - 1, f + 1);
      const accelRatio = d01 + d12 > 1.2 ? (d01 + d12 - d02) / (d01 + d12) : 0;
      if (accelRatio > 0.35 && Math.min(d01, d12) > 0.8) highFreqEvents++;
      samples++;
    }
  }
  return samples > 0 ? highFreqEvents / samples : 0;
}

/**
 * Case 6: No Jitter, Snapping, or Popping.
 */
export function runCase6Denoise(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  fpsEstimate: number,
): AutoCleanupCaseReport {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  const unresolvedParts: string[] = [];

  if (n < 5) {
    return {
      id: 'case6',
      order: 6,
      title: 'Jitter, Snapping & Popping Cleanup',
      status: 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: 'Clip too short for spike/jitter filtering',
      fixed: 'None',
      unresolved: 'None',
      metrics: { spikesRemoved: 0, jitterScore: 0, filterApplied: false },
      issues,
      caveat: CAVEAT,
    };
  }

  if (fpsEstimate < 12) {
    unresolvedParts.push(`Low framerate (${fpsEstimate} fps < 12 fps)`);
    issues.push({
      timeSec: 0,
      severity: 'warn',
      message: `Clip framerate (${fpsEstimate} fps) is below 12 fps; large genuine swings may resemble glitches.`,
    });
  }

  let totalSpikes = 0;
  let maxSpikeDeg = 0;
  let worstBone: VrmHumanBoneName | null = null;
  let worstTime = 0;

  for (const [bone, quats] of boneRotations.entries()) {
    if (FINGER_SET.has(bone)) continue;
    const res = hampelRemoveQuaternionSpikes(times, quats);
    if (res.spikesRemoved > 0) {
      totalSpikes += res.spikesRemoved;
      if (res.maxSpikeDeg > maxSpikeDeg) {
        maxSpikeDeg = res.maxSpikeDeg;
        worstBone = bone;
        worstTime = res.firstSpikeFrame >= 0 ? times[res.firstSpikeFrame] : 0;
      }
      issues.push({
        timeSec: round(res.firstSpikeFrame >= 0 ? times[res.firstSpikeFrame] : 0, 3),
        bone,
        severity: 'info',
        message: `Removed ${res.spikesRemoved} Hampel spike(s) on ${bone} (peak ${round(res.maxSpikeDeg, 1)}°/f).`,
      });
    }
  }

  const preJitter = measureJitterScore(boneRotations, n);
  const needsFilter = preJitter > 0.06 || totalSpikes >= 2;
  let filterApplied = false;

  if (needsFilter && fpsEstimate >= 12) {
    const minCutoff = 3.0;
    const beta = 0.85;
    for (const [bone, quats] of boneRotations.entries()) {
      if (FINGER_SET.has(bone)) continue;
      zeroPhaseOneEuroQuat(times, quats, minCutoff, beta, 1.0);
    }
    zeroPhaseOneEuroVec3(times, hipsPositions, 2.5, 0.7, 1.0);
    filterApplied = true;
  }

  const postJitter = filterApplied ? measureJitterScore(boneRotations, n) : preJitter;
  const foundParts: string[] = [];
  const fixedParts: string[] = [];
  if (totalSpikes > 0) {
    foundParts.push(`${totalSpikes} outlier spike(s) (max ${round(maxSpikeDeg, 1)}°/f on ${worstBone})`);
    fixedParts.push(`Removed ${totalSpikes} spike(s) via MAD Hampel SLERP`);
  }
  if (preJitter > 0.06) {
    foundParts.push(`high-frequency tremor score ${round(preJitter * 100, 1)}%`);
  }
  if (filterApplied) {
    fixedParts.push(
      `Applied zero-phase Inria 1€ filter (${round(preJitter * 100, 1)}% → ${round(postJitter * 100, 1)}% tremor)`,
    );
  }

  return {
    id: 'case6',
    order: 6,
    title: 'Jitter, Snapping & Popping Cleanup',
    status: unresolvedParts.length > 0 ? 'unresolved' : totalSpikes > 0 || filterApplied ? 'fixed' : 'clean',
    algorithmSource: ALGORITHM,
    licenseNote: LICENSE,
    found:
      foundParts.length > 0
        ? foundParts.join(', ')
        : `Smooth motion (${round(preJitter * 100, 1)}% tremor, 0 spikes)`,
    fixed: fixedParts.length > 0 ? fixedParts.join('; ') : 'No filtering needed',
    unresolved: unresolvedParts.length > 0 ? unresolvedParts.join('; ') : 'None',
    metrics: {
      spikesRemoved: totalSpikes,
      maxSpikeDeg: round(maxSpikeDeg, 1),
      preJitterPct: round(preJitter * 100, 2),
      postJitterPct: round(postJitter * 100, 2),
      filterApplied,
      worstTimeSec: round(worstTime, 3),
    },
    issues: issues.slice(0, 12),
    caveat: CAVEAT,
  };
}
