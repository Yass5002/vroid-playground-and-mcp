import * as THREE from 'three';
import { enforceQuaternionContinuity } from '../postProcess';
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  RetargetedBoneNode,
  RigMappingReport,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import { round } from './skeletonFk';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const AXIS_Y = new THREE.Vector3(0, 1, 0);

export interface Case8Input {
  times: Float32Array;
  boneRotations: Map<VrmHumanBoneName, Float32Array>;
  hipsPositions: Float32Array;
  bones: readonly RetargetedBoneNode[];
  sourceHipsHeight: number;
  restHipsHeight: number;
  appliedHipsScale: number;
  aPoseAlignedBones: readonly VrmHumanBoneName[];
  foldedUpperChest: boolean;
  mappingReport: RigMappingReport;
  alreadyAppliedRootYawDeg: number;
  targetVrmHints?: TargetVrmRetargetHints | null;
}

export interface Case8Result {
  report: AutoCleanupCaseReport;
  autoYawAppliedDeg: number;
}

const ALGORITHM =
  'Gleicher (1998) SIGGRAPH Retargeting; VRM Consortium VRMC_vrm_animation-1.0 (@pixiv/three-vrm)';
const LICENSE = 'Published paper (unencumbered); @pixiv/three-vrm* MIT License';
const CAVEAT =
  'Extreme non-human proportions (e.g., chibi 1:2 heads or missing-spine rigs) can still exhibit reach mismatches on arm-to-body gestures even after proportional hips scaling.';

/**
 * Case 8: Proportions, Scale, Height, Facing & Rest Pose.
 * Rotates facing only when median forward azimuth is genuinely backwards (> 110° from +Z)
 * so intentional turns, spins, or side glances are preserved untouched.
 */
export function runCase8Proportions(input: Case8Input): Case8Result {
  const frameCount = input.times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  const hipsQuats = input.boneRotations.get('hips');

  // Measure median facing direction from hips forward (+Z in VRM 1.0)
  let sumFx = 0;
  let sumFz = 0;
  let turnsSpread = 0;
  const tmpQ = new THREE.Quaternion();
  const fwd = new THREE.Vector3();
  const dirsX: number[] = [];
  const dirsZ: number[] = [];

  if (hipsQuats && frameCount > 0) {
    for (let f = 0; f < frameCount; f++) {
      const o = f * 4;
      tmpQ.set(hipsQuats[o], hipsQuats[o + 1], hipsQuats[o + 2], hipsQuats[o + 3]).normalize();
      fwd.set(0, 0, 1).applyQuaternion(tmpQ);
      sumFx += fwd.x;
      sumFz += fwd.z;
      dirsX.push(fwd.x);
      dirsZ.push(fwd.z);
    }
    const meanLen = Math.hypot(sumFx, sumFz) / Math.max(1, frameCount);
    // Low resultant length (< 0.45) indicates a full 360° spin/turn clip — do NOT rotate facing
    turnsSpread = 1 - Math.min(1, meanLen);
  }

  const facingAngleDeg =
    Math.hypot(sumFx, sumFz) > 1e-4 ? Math.atan2(sumFx, sumFz) * RAD2DEG : 0;
  const isConsistentHeading = turnsSpread < 0.55;
  const isBackwards =
    isConsistentHeading &&
    Math.abs(facingAngleDeg) > 110 &&
    Math.abs(input.alreadyAppliedRootYawDeg) < 1;

  let autoYawAppliedDeg = 0;
  const fixedParts: string[] = [];
  const foundParts: string[] = [];
  const unresolvedParts: string[] = [];

  if (input.aPoseAlignedBones.length > 0) {
    foundParts.push(`${input.aPoseAlignedBones.length} A-pose limb offset(s)`);
    fixedParts.push(`Aligned ${input.aPoseAlignedBones.length} limb(s) to T-pose`);
  }

  if (input.foldedUpperChest) {
    foundParts.push('extra upperChest track');
    fixedParts.push('Folded upperChest into chest');
  }

  const scaleRatio = input.appliedHipsScale;
  if (Math.abs(scaleRatio - 1) > 0.03) {
    foundParts.push(`hips height scale ×${round(scaleRatio, 2)}`);
    fixedParts.push(`Scaled root motion by ×${round(scaleRatio, 2)}`);
  }

  if (isBackwards && hipsQuats) {
    const snapped = Math.round(-facingAngleDeg / 90) * 90;
    autoYawAppliedDeg = snapped <= -180 ? 180 : snapped;
    const rad = autoYawAppliedDeg * DEG2RAD;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, rad);
    const cosY = Math.cos(rad);
    const sinY = Math.sin(rad);

    for (let f = 0; f < frameCount; f++) {
      const o = f * 4;
      tmpQ.set(hipsQuats[o], hipsQuats[o + 1], hipsQuats[o + 2], hipsQuats[o + 3]).normalize();
      tmpQ.premultiply(qYaw).normalize();
      hipsQuats[o] = tmpQ.x;
      hipsQuats[o + 1] = tmpQ.y;
      hipsQuats[o + 2] = tmpQ.z;
      hipsQuats[o + 3] = tmpQ.w;
    }
    enforceQuaternionContinuity(hipsQuats, frameCount);

    const px = input.hipsPositions[0];
    const pz = input.hipsPositions[2];
    for (let f = 0; f < frameCount; f++) {
      const o = f * 3;
      const dx = input.hipsPositions[o] - px;
      const dz = input.hipsPositions[o + 2] - pz;
      input.hipsPositions[o] = px + dx * cosY + dz * sinY;
      input.hipsPositions[o + 2] = pz - dx * sinY + dz * cosY;
    }

    foundParts.push(`facing backwards (${round(facingAngleDeg, 0)}° from +Z)`);
    fixedParts.push(`Rotated root facing ${autoYawAppliedDeg > 0 ? '+' : ''}${autoYawAppliedDeg}° toward +Z`);
    issues.push({
      timeSec: 0,
      bone: 'hips',
      severity: 'info',
      message: `Median facing was ${round(facingAngleDeg, 0)}°; auto-rotated ${autoYawAppliedDeg}° forward.`,
    });
  }

  // Check for extreme non-human proportions (e.g., chibi 1:2 head-to-body or missing spine)
  const avatarH = input.targetVrmHints?.geometryProfile?.avatarHeightM;
  const hipsY = input.restHipsHeight;
  let extremeProportions = false;
  if (avatarH && avatarH > 0.2 && hipsY > 0.05) {
    const legRatio = hipsY / avatarH;
    if (legRatio < 0.34 || legRatio > 0.68) {
      extremeProportions = true;
      unresolvedParts.push(`Unusual leg-to-height ratio (${round(legRatio, 2)})`);
      issues.push({
        timeSec: 0,
        severity: 'warn',
        message: `Unusual avatar proportions (hips/height = ${round(legRatio, 2)}); arm-to-body gestures may vary.`,
      });
    }
  }
  if (input.mappingReport.missingCore.length > 0) {
    unresolvedParts.push(`Missing core bone(s): ${input.mappingReport.missingCore.join(', ')}`);
    issues.push({
      timeSec: 0,
      severity: 'warn',
      message: `Missing core bone(s): ${input.mappingReport.missingCore.join(', ')}.`,
    });
  }
  if (scaleRatio < 0.45 || scaleRatio > 2.2) {
    unresolvedParts.push(`Large height mismatch (×${round(scaleRatio, 2)})`);
    issues.push({
      timeSec: 0,
      severity: 'warn',
      message: `Large avatar scale difference (×${round(scaleRatio, 2)}); check stride reach.`,
    });
  }

  const status =
    unresolvedParts.length > 0
      ? 'unresolved'
      : fixedParts.length > 0
        ? 'fixed'
        : 'clean';

  return {
    autoYawAppliedDeg,
    report: {
      id: 'case8',
      order: 1,
      title: 'Proportions, Scale, Facing & Rest Pose',
      status,
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found:
        foundParts.length > 0
          ? foundParts.join(', ')
          : `Aligned (facing ${round(facingAngleDeg, 0)}°, scale ×${round(scaleRatio, 2)})`,
      fixed: fixedParts.length > 0 ? fixedParts.join('; ') : 'No adjustment needed',
      unresolved: unresolvedParts.length > 0 ? unresolvedParts.join('; ') : 'None',
      metrics: {
        facingAngleDeg: round(facingAngleDeg, 1),
        autoYawAppliedDeg,
        hipsScale: round(scaleRatio, 3),
        sourceHipsHeightM: round(input.sourceHipsHeight, 3),
        targetHipsHeightM: round(input.restHipsHeight, 3),
        aPoseAlignedCount: input.aPoseAlignedBones.length,
        foldedUpperChest: input.foldedUpperChest,
        extremeProportions,
      },
      issues,
      caveat: CAVEAT,
    },
  };
}
