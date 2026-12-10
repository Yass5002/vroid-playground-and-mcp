import * as THREE from 'three';
import { evaluateFootSoleTrajectory } from './grounding';
import { sampleQuaternionTrackAt, sampleVec3TrackAt } from './postProcess';
import {
  FINGER_BONE_NAMES,
  type ClipDiagnosticIssue,
  type ClipDiagnosticsReport,
  type RetargetConfig,
  type RetargetedMotion,
  type TargetVrmRetargetHints,
  type VrmHumanBoneName,
} from './types';

const RAD2DEG = 180 / Math.PI;
const FINGER_SET = new Set<string>(FINGER_BONE_NAMES);

function roundTo(val: number, decimals = 3): number {
  const s = Math.pow(10, decimals);
  return Math.round(val * s) / s;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Evaluates comprehensive physical & animation quality diagnostics on a `RetargetedMotion`
 * (either raw or polished) and generates a ready-to-apply `recommendedPatch` for Auto-Polish.
 * Pure math, zero WebGL required; runs in < 20ms on typical 100–600 frame mocap clips.
 */
export function analyzeMotionClip(
  motion: RetargetedMotion,
  options?: {
    clipId?: string;
    format?: string;
    evaluatedAs?: 'raw' | 'polished';
    targetVrmHints?: TargetVrmRetargetHints | null;
  },
): ClipDiagnosticsReport {
  const times = motion.times;
  const frameCount = times.length;
  const duration = motion.duration;
  const evaluatedAs = options?.evaluatedAs ?? (motion.bypassRaw ? 'raw' : 'polished');

  // Reconstruct dense bone rotations & hips positions if tracks were decimated
  const denseBones = new Map<VrmHumanBoneName, Float32Array>();
  const tmpQ = new THREE.Quaternion();
  for (const b of motion.bones) {
    if (!b.times && b.rotations.length === frameCount * 4) {
      denseBones.set(b.vrmBone, b.rotations);
    } else {
      const bTimes = b.times ?? times;
      const dense = new Float32Array(frameCount * 4);
      for (let f = 0; f < frameCount; f++) {
        sampleQuaternionTrackAt(bTimes, b.rotations, times[f], tmpQ);
        const o = f * 4;
        dense[o] = tmpQ.x;
        dense[o + 1] = tmpQ.y;
        dense[o + 2] = tmpQ.z;
        dense[o + 3] = tmpQ.w;
      }
      denseBones.set(b.vrmBone, dense);
    }
  }

  let denseHips: Float32Array;
  if (!motion.hipsTimes && motion.hipsPositions.length === frameCount * 3) {
    denseHips = motion.hipsPositions;
  } else {
    const hTimes = motion.hipsTimes ?? times;
    denseHips = new Float32Array(frameCount * 3);
    const tmpV = new THREE.Vector3();
    for (let f = 0; f < frameCount; f++) {
      sampleVec3TrackAt(hTimes, motion.hipsPositions, times[f], tmpV);
      const o = f * 3;
      denseHips[o] = tmpV.x;
      denseHips[o + 1] = tmpV.y;
      denseHips[o + 2] = tmpV.z;
    }
  }

  let fpsEstimate = 30;
  if (frameCount >= 2 && duration > 1e-4) {
    fpsEstimate = Math.max(1, Math.min(240, Math.round((frameCount - 1) / duration)));
  }

  // 1. Facing direction (hips +Z forward in VRM 1.0 space)
  let sumFx = 0;
  let sumFz = 0;
  const hipsQuats = denseBones.get('hips');
  const fwd = new THREE.Vector3();
  if (hipsQuats && frameCount > 0) {
    for (let f = 0; f < frameCount; f++) {
      const o = f * 4;
      tmpQ.set(hipsQuats[o], hipsQuats[o + 1], hipsQuats[o + 2], hipsQuats[o + 3]).normalize();
      fwd.set(0, 0, 1).applyQuaternion(tmpQ);
      sumFx += fwd.x;
      sumFz += fwd.z;
    }
  }
  const facingAngleDeg =
    Math.hypot(sumFx, sumFz) > 1e-4 ? Math.atan2(sumFx, sumFz) * RAD2DEG : 0;
  const isBackwards = Math.abs(facingAngleDeg) > 110;

  // 2. Foot sole clearance, floating/sinking ratio, linear vertical drift, and foot skate
  const limbScale =
    motion.sourceHipsHeight > 0.05 ? motion.restHipsHeight / motion.sourceHipsHeight : 1;
  const fk = evaluateFootSoleTrajectory(
    motion.bones,
    denseBones,
    denseHips,
    frameCount,
    limbScale,
    options?.targetVrmHints,
  );

  let minSole = Infinity;
  let maxSole = -Infinity;
  let floatFrames = 0;
  let sinkFrames = 0;
  const soleValues: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    const s = fk.minSoleY[f];
    soleValues.push(s);
    if (s < minSole) minSole = s;
    if (s > maxSole) maxSole = s;
    if (s > 0.04) floatFrames++;
    if (s < -0.025) sinkFrames++;
  }
  if (!Number.isFinite(minSole)) minSole = 0;
  if (!Number.isFinite(maxSole)) maxSole = 0;

  const medianSole = percentile(soleValues, 0.5);
  const floatingFrameRatio = frameCount > 0 ? floatFrames / frameCount : 0;
  const sinkingFrameRatio = frameCount > 0 ? sinkFrames / frameCount : 0;

  // Estimate linear vertical drift between first quarter and last quarter stance soles
  let verticalDriftM = 0;
  if (frameCount >= 12) {
    const qLen = Math.max(3, Math.floor(frameCount * 0.25));
    const firstQ: number[] = [];
    const lastQ: number[] = [];
    for (let i = 0; i < qLen; i++) firstQ.push(fk.minSoleY[i]);
    for (let i = frameCount - qLen; i < frameCount; i++) lastQ.push(fk.minSoleY[i]);
    verticalDriftM = percentile(lastQ, 0.15) - percentile(firstQ, 0.15);
  }

  // Foot skate score: average horizontal displacement speed (m/s) while foot is planted (< 3.5cm above floor)
  let skateSpeedSum = 0;
  let skateSamples = 0;
  const accumulateSkate = (soleY: Float32Array, xz: Float32Array, available: boolean) => {
    if (!available || frameCount < 3) return;
    // Use relative height above clip's own stance floor so floating clips still measure skate accurately
    const stanceFloor = percentile(Array.from(soleY), 0.1);
    for (let f = 1; f < frameCount; f++) {
      if (soleY[f] - stanceFloor > 0.035 || soleY[f - 1] - stanceFloor > 0.035) continue;
      const dt = Math.max(1e-3, times[f] - times[f - 1]);
      const dist = Math.hypot(
        xz[f * 2] - xz[(f - 1) * 2],
        xz[f * 2 + 1] - xz[(f - 1) * 2 + 1],
      );
      const speed = dist / dt;
      if (speed < 0.8) {
        skateSpeedSum += speed;
        skateSamples++;
      }
    }
  };
  accumulateSkate(fk.leftSoleY, fk.leftFootXZ, fk.hasLeft);
  accumulateSkate(fk.rightSoleY, fk.rightFootXZ, fk.hasRight);
  const footSkateScore = skateSamples > 0 ? skateSpeedSum / skateSamples : 0;

  // 3. Angular velocity & isolated jitter spikes across all body bones
  let peakAngularSpeedDegPerFrame = 0;
  const allSpikes: Array<{ bone: VrmHumanBoneName; timeSec: number; degPerFrame: number }> = [];
  const spikeThreshold = 15; // degrees/frame isolated outlier detection

  const qPrev = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const qNext = new THREE.Quaternion();

  const quatDeg = (a: THREE.Quaternion, b: THREE.Quaternion) => {
    const dot = Math.min(1, Math.abs(a.dot(b)));
    return 2 * Math.acos(dot) * RAD2DEG;
  };

  for (const [bone, quats] of denseBones.entries()) {
    if (FINGER_SET.has(bone) || frameCount < 3) continue;
    for (let f = 1; f < frameCount; f++) {
      const op = (f - 1) * 4;
      const oc = f * 4;
      qPrev.set(quats[op], quats[op + 1], quats[op + 2], quats[op + 3]).normalize();
      qCur.set(quats[oc], quats[oc + 1], quats[oc + 2], quats[oc + 3]).normalize();
      const stepDeg = quatDeg(qPrev, qCur);
      if (stepDeg > peakAngularSpeedDegPerFrame) {
        peakAngularSpeedDegPerFrame = stepDeg;
      }

      if (f < frameCount - 1 && stepDeg > spikeThreshold) {
        const on = (f + 1) * 4;
        qNext.set(quats[on], quats[on + 1], quats[on + 2], quats[on + 3]).normalize();
        const nextDeg = quatDeg(qCur, qNext);
        const bridgeDeg = quatDeg(qPrev, qNext);
        if (
          nextDeg > spikeThreshold &&
          bridgeDeg < Math.max(spikeThreshold * 0.9, Math.min(stepDeg, nextDeg) * 0.72)
        ) {
          allSpikes.push({
            bone,
            timeSec: roundTo(times[f], 3),
            degPerFrame: roundTo(Math.max(stepDeg, nextDeg), 1),
          });
        }
      }
    }
  }

  allSpikes.sort((a, b) => b.degPerFrame - a.degPerFrame);

  // 4. Loop seam discontinuity (frame 0 vs last frame)
  let maxLoopBoneAngleDeg = 0;
  if (frameCount >= 2) {
    const lastIdx = (frameCount - 1) * 4;
    for (const [bone, quats] of denseBones.entries()) {
      if (FINGER_SET.has(bone)) continue;
      qPrev.set(quats[0], quats[1], quats[2], quats[3]).normalize();
      qCur.set(quats[lastIdx], quats[lastIdx + 1], quats[lastIdx + 2], quats[lastIdx + 3]).normalize();
      const deg = quatDeg(qPrev, qCur);
      if (deg > maxLoopBoneAngleDeg) maxLoopBoneAngleDeg = deg;
    }
  }

  let hipsGapM = 0;
  if (frameCount >= 2 && denseHips.length >= frameCount * 3) {
    const lo = (frameCount - 1) * 3;
    hipsGapM = Math.hypot(
      denseHips[lo] - denseHips[0],
      denseHips[lo + 1] - denseHips[1],
      denseHips[lo + 2] - denseHips[2],
    );
  }

  // 5. Finger & facial expression coverage
  let fingerBoneCount = 0;
  for (const b of motion.bones) {
    if (FINGER_SET.has(b.vrmBone)) fingerBoneCount++;
  }
  const hasFingers = fingerBoneCount >= 6;
  const expressionCount = motion.expressions.length;
  const hasExpressions = expressionCount > 0;

  // 6. Synthesize concise human-readable issues & Auto-Polish recommendedPatch
  const issues: ClipDiagnosticIssue[] = [];
  const recommendedPatch: Partial<RetargetConfig> = {};

  if (isBackwards) {
    // Snap recommended yaw to nearest clean 90° increment (180° for backwards)
    const snappedYaw = Math.round(-facingAngleDeg / 90) * 90;
    const normalizedYaw = snappedYaw <= -180 ? 180 : snappedYaw;
    recommendedPatch.rootYawDeg = normalizedYaw;
    issues.push({
      id: 'backwards',
      severity: 'error',
      label: `Backwards ${Math.round(facingAngleDeg)}°`,
      detail: `Root faces away from camera (${Math.round(facingAngleDeg)}°). Rotate root yaw by ${normalizedYaw}°.`,
    });
  } else if (Math.abs(facingAngleDeg) > 45) {
    const snappedYaw = Math.round(-facingAngleDeg / 45) * 45;
    issues.push({
      id: 'off-axis-facing',
      severity: 'info',
      label: `Facing ${Math.round(facingAngleDeg)}°`,
      detail: `Root is turned ${Math.round(facingAngleDeg)}° from front (+Z).`,
    });
    if (Math.abs(facingAngleDeg) > 75) {
      recommendedPatch.rootYawDeg = snappedYaw;
    }
  }

  const needsFloatFix = floatingFrameRatio > 0.35 && minSole > 0.03;
  const needsSinkFix = sinkingFrameRatio > 0.12 || minSole < -0.025;
  const needsDriftFix = Math.abs(verticalDriftM) > 0.02;
  const needsAntiSkate = footSkateScore > 0.14;

  if (needsFloatFix || needsSinkFix || needsDriftFix) {
    recommendedPatch.floorClamp = true;
    recommendedPatch.grounding = {
      mode: 'ground',
      removeDrift: needsDriftFix,
      footOffsetMm: 0,
      antiSkate: needsAntiSkate ? 0.55 : 0,
    };

    if (needsFloatFix) {
      issues.push({
        id: 'floating',
        severity: 'error',
        label: `Floating +${Math.round(medianSole * 100)} cm`,
        detail: `Feet hover above floor (min +${Math.round(minSole * 100)} cm, median +${Math.round(medianSole * 100)} cm).`,
      });
    }
    if (needsSinkFix) {
      issues.push({
        id: 'sinking',
        severity: 'error',
        label: `Floor clip ${Math.round(minSole * 100)} cm`,
        detail: `Feet sink ${Math.abs(Math.round(minSole * 100))} cm below Y = 0 on ${Math.round(sinkingFrameRatio * 100)}% of frames.`,
      });
    }
    if (needsDriftFix) {
      issues.push({
        id: 'vertical-drift',
        severity: 'warn',
        label: `Drift ${verticalDriftM >= 0 ? '+' : ''}${(verticalDriftM * 100).toFixed(1)} cm`,
        detail: `Vertical floor baseline drifts ${(verticalDriftM * 100).toFixed(1)} cm across the clip.`,
      });
    }
  } else if (needsAntiSkate) {
    recommendedPatch.floorClamp = true;
    recommendedPatch.grounding = {
      mode: 'ground',
      removeDrift: false,
      footOffsetMm: 0,
      antiSkate: 0.55,
    };
    issues.push({
      id: 'foot-skate',
      severity: 'warn',
      label: `Foot skate ${footSkateScore.toFixed(2)} m/s`,
      detail: `Planted feet drift horizontally during stance.`,
    });
  }

  if (allSpikes.length > 0 || peakAngularSpeedDegPerFrame > 28) {
    recommendedPatch.denoise = {
      enabled: true,
      spikeThresholdDeg: 16,
      smoothStrength: allSpikes.length >= 3 ? 0.4 : 0.3,
      hipsSmoothStrength: 0.25,
    };
    issues.push({
      id: 'jitter-spikes',
      severity: allSpikes.length >= 3 ? 'error' : 'warn',
      label:
        allSpikes.length > 0
          ? `${allSpikes.length} spike${allSpikes.length === 1 ? '' : 's'} (${Math.round(peakAngularSpeedDegPerFrame)}°/f)`
          : `Jitter ${Math.round(peakAngularSpeedDegPerFrame)}°/f`,
      detail:
        allSpikes.length > 0
          ? `Detected ${allSpikes.length} sudden angular jump(s); highest on ${allSpikes[0].bone} at ${allSpikes[0].timeSec}s.`
          : `High angular velocity (${Math.round(peakAngularSpeedDegPerFrame)}°/frame) indicates tracking noise.`,
    });
  }

  if (!hasFingers) {
    recommendedPatch.hands = {
      leftPreset: 'relaxed',
      rightPreset: 'relaxed',
      strength: 1,
      overrideExisting: false,
      windows: [],
    };
    issues.push({
      id: 'missing-fingers',
      severity: 'warn',
      label: 'No finger tracks',
      detail: 'Synthesize natural relaxed fingers so hands do not stay frozen flat.',
    });
  }

  if (!hasExpressions) {
    recommendedPatch.face = {
      autoBlink: true,
      blinkIntervalSec: 3.4,
      blinkDurationSec: 0.14,
      expressions: [],
    };
    issues.push({
      id: 'missing-face',
      severity: 'info',
      label: 'No expressions',
      detail: 'Add natural auto-blink or facial acting windows.',
    });
  }

  if (maxLoopBoneAngleDeg > 20 || hipsGapM > 0.12) {
    issues.push({
      id: 'loop-seam',
      severity: 'info',
      label: `Loop gap ${Math.round(maxLoopBoneAngleDeg)}°`,
      detail: `End pose differs from frame 0 by ${Math.round(maxLoopBoneAngleDeg)}° (${Math.round(hipsGapM * 100)} cm hips gap).`,
    });
  }

  const hasRecommendedFixes = Object.keys(recommendedPatch).length > 0;
  if (hasRecommendedFixes) {
    recommendedPatch.cleanup = {
      ...motion.config.cleanup,
      decimateEnabled: true,
    };
  }

  return {
    ...(options?.clipId ? { clipId: options.clipId } : {}),
    name: motion.name,
    format: options?.format ?? 'vrma',
    duration: roundTo(duration, 4),
    frameCount,
    fpsEstimate,
    evaluatedAs,
    facingAngleDeg: roundTo(facingAngleDeg, 1),
    isBackwards,
    minSoleClearanceM: roundTo(minSole, 4),
    medianSoleClearanceM: roundTo(medianSole, 4),
    maxSoleClearanceM: roundTo(maxSole, 4),
    floatingFrameRatio: roundTo(floatingFrameRatio, 3),
    sinkingFrameRatio: roundTo(sinkingFrameRatio, 3),
    verticalDriftM: roundTo(verticalDriftM, 4),
    footSkateScore: roundTo(footSkateScore, 3),
    peakAngularSpeedDegPerFrame: roundTo(peakAngularSpeedDegPerFrame, 1),
    spikeCount: allSpikes.length,
    spikes: allSpikes.slice(0, 12),
    loopSeam: {
      maxBoneAngleDeg: roundTo(maxLoopBoneAngleDeg, 1),
      hipsGapM: roundTo(hipsGapM, 4),
    },
    hasFingers,
    fingerBoneCount,
    hasExpressions,
    expressionCount,
    issues,
    recommendedPatch,
    hasRecommendedFixes,
  };
}
