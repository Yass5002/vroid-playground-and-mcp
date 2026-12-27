import type {
  AutoCleanupCaseReport,
  AutoCleanupConfig,
  AutoCleanupReport,
  RetargetedBoneNode,
  RigMappingReport,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import {
  evaluateFullBodyFloorPosture,
  runCase1FloorContact,
  runFloorRecheck,
} from './case1FloorContact';
import { runCase2AntiSkate } from './case2AntiSkate';
import { runCase3SelfCollision } from './case3SelfCollision';
import { buildCase4Report } from './case4SpringBoneGuard';
import { runCase5JointLimits } from './case5JointLimits';
import { runCase6Denoise } from './case6Denoise';
import { runCase7Balance } from './case7Balance';
import { runCase8Proportions } from './case8Proportions';
import { runCase9LoopSeam } from './case9LoopSeam';
import { round } from './skeletonFk';

export interface AutoCleanupPipelineInput {
  times: Float32Array;
  bones: readonly RetargetedBoneNode[];
  boneRotations: Map<VrmHumanBoneName, Float32Array>;
  hipsPositions: Float32Array;
  expressions: Map<string, Float32Array>;
  limbScaleFactor: number;
  sourceHipsHeight: number;
  restHipsHeight: number;
  appliedHipsScale: number;
  aPoseAlignedBones: readonly VrmHumanBoneName[];
  foldedUpperChest: boolean;
  mappingReport: RigMappingReport;
  alreadyAppliedRootYawDeg: number;
  config: AutoCleanupConfig;
  bypassRaw: boolean;
  targetVrmHints?: TargetVrmRetargetHints | null;
  /** Optional manual floor height offset in meters (e.g., from `grounding.footOffsetMm / 1000`). */
  targetFloorY?: number;
}

export interface AutoCleanupPipelineResult {
  report: AutoCleanupReport;
  autoYawAppliedDeg: number;
  groundingDriftRemovedM: number;
  maxLiftM: number;
  spikesRemoved: number;
  loopBlendSec: number;
  modified: boolean;
}

function makeDisabledReport(
  id: AutoCleanupCaseReport['id'],
  order: number,
  title: string,
  algorithmSource: string,
  licenseNote: string,
): AutoCleanupCaseReport {
  return {
    id,
    order,
    title,
    status: 'disabled',
    algorithmSource,
    licenseNote,
    found: 'Disabled by user toggle',
    fixed: 'None',
    unresolved: 'None',
    metrics: {},
    issues: [],
  };
}

/**
 * Executes the non-destructive CPU-only Automatic Animation Cleanup Pipeline in true
 * mathematical dependency order so no downstream pass invalidates an upstream constraint:
 *
 *   1. Case 8 — Proportions, Scale, Facing & Rest Pose (global coordinate alignment)
 *   2. Case 6 — Hampel MAD Spike Removal + Zero-Phase 1€ Filter (denoise before contacts/IK)
 *   3. Case 1 — Oriented Foot-Hull Floor Contact + Theil-Sen Drift + C² Smooth Lift
 *   4. Case 7 — Savitzky-Golay Dynamic ZMP Balance & Ballistic Jump Arcs (before foot locking)
 *   5. Case 2 — Ikemoto Hysteresis + Kovar Footskate Cleanup + Swivel-Preserving 2-Bone IK
 *   6. Case 3 — Ericson + Buss DLS Contact-Point Jacobian Self-Collision Avoidance
 *   7. Case 9 — Kovar-Gleicher Cyclic Detection + Exact C² Quintic Hermite Loop Seam
 *   8. Case 5 — Dobrowolski + Baerlocher-Boulic + Eberly Anatomical Joint Limits (final guard)
 *   9. Floor Recheck — Post-Pipeline Smooth C² Floor Safety Verification
 *  10. Case 4 — Topology-Safe SpringBone Body & Floor Colliders (runtime audit slot)
 */
export function runAutoCleanupPipeline(
  input: AutoCleanupPipelineInput,
): AutoCleanupPipelineResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const n = input.times.length;
  const duration = n >= 2 ? input.times[n - 1] - input.times[0] : 0;
  const fpsEstimate =
    n >= 2 && duration > 1e-4 ? Math.max(1, Math.min(240, Math.round((n - 1) / duration))) : 30;
  const targetFloorY = input.targetFloorY ?? 0;

  if (!input.config.enabled || input.bypassRaw || n === 0) {
    const posture = evaluateFullBodyFloorPosture(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.restHipsHeight,
      input.targetVrmHints,
    );
    const computeMs = round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart, 2);
    return {
      autoYawAppliedDeg: 0,
      groundingDriftRemovedM: 0,
      maxLiftM: 0,
      spikesRemoved: 0,
      loopBlendSec: 0,
      modified: false,
      report: {
        enabled: input.config.enabled,
        bypassRaw: input.bypassRaw,
        modified: false,
        evaluatedAtMs: Date.now(),
        computeMs,
        frameCount: n,
        fpsEstimate,
        postureSummary: {
          standingFrames: posture.standingFrames,
          airborneFrames: posture.airborneFrames,
          floorWorkFrames: posture.floorWorkFrames,
          cyclicDetected: false,
        },
        overallStatus: 'disabled',
        fixedCount: 0,
        unresolvedCount: 0,
        cleanCount: 0,
        skippedCount: 0,
        cases: [],
      },
    };
  }

  const toggles = input.config.cases;
  const reports: AutoCleanupCaseReport[] = [];
  let anyModified = false;

  // 1. Case 8: Proportions, Scale, Height, Facing & Rest Pose
  let autoYawAppliedDeg = 0;
  if (toggles.case8Proportions) {
    const r8 = runCase8Proportions({
      times: input.times,
      boneRotations: input.boneRotations,
      hipsPositions: input.hipsPositions,
      bones: input.bones,
      sourceHipsHeight: input.sourceHipsHeight,
      restHipsHeight: input.restHipsHeight,
      appliedHipsScale: input.appliedHipsScale,
      aPoseAlignedBones: input.aPoseAlignedBones,
      foldedUpperChest: input.foldedUpperChest,
      mappingReport: input.mappingReport,
      alreadyAppliedRootYawDeg: input.alreadyAppliedRootYawDeg,
      targetVrmHints: input.targetVrmHints,
    });
    autoYawAppliedDeg = r8.autoYawAppliedDeg;
    if (Math.abs(autoYawAppliedDeg) > 1e-3) anyModified = true;
    reports.push(r8.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case8',
        1,
        'Proportions, Scale, Facing & Rest Pose',
        'VRM 1.0 Spec; Monzani et al. (2000)',
        'Published paper / MIT',
      ),
    );
  }

  // 2. Case 6: Hampel MAD Spike Removal + Zero-Phase Inria 1€ Filter (clean noise BEFORE contacts/IK)
  let spikesRemoved = 0;
  if (toggles.case6Denoise) {
    const r6 = runCase6Denoise(input.times, input.boneRotations, input.hipsPositions, fpsEstimate);
    spikesRemoved = Number(r6.metrics['spikesRemoved'] ?? 0);
    if (spikesRemoved > 0 || Boolean(r6.metrics['filterApplied'])) anyModified = true;
    reports.push(r6);
  } else {
    reports.push(
      makeDisabledReport(
        'case6',
        2,
        'Jitter, Snapping & Popping Cleanup',
        'Hampel (1993); Casiez et al. (2012); Gustafsson (1996)',
        'Published papers',
      ),
    );
  }

  // 3. Case 1: Full-Body Oriented Floor Contact & Theil-Sen Drift Removal + C² Smooth Lift
  let groundingDriftRemovedM = 0;
  let maxLiftM = 0;
  let currentPosture;
  if (toggles.case1FloorContact) {
    const r1 = runCase1FloorContact(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.restHipsHeight,
      input.targetVrmHints,
      targetFloorY,
    );
    groundingDriftRemovedM = r1.driftRemovedM;
    maxLiftM = Math.max(maxLiftM, r1.maxLiftM);
    currentPosture = r1.posture;
    if (r1.modified) anyModified = true;
    reports.push(r1.report);
  } else {
    currentPosture = evaluateFullBodyFloorPosture(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.restHipsHeight,
      input.targetVrmHints,
    );
    reports.push(
      makeDisabledReport(
        'case1',
        3,
        'Floor Contact (Oriented Sole & Smooth Lift)',
        'Oriented Foot-Hull; Theil-Sen; Witkin & Popović (1995)',
        'Published papers',
      ),
    );
  }

  // 4. Case 7: Savitzky-Golay Dynamic ZMP Balance & Ballistic Jump Arcs (runs BEFORE foot locking!)
  if (toggles.case7Balance) {
    const r7 = runCase7Balance(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      currentPosture,
      input.targetVrmHints,
      targetFloorY,
    );
    if (r7.modified) anyModified = true;
    reports.push(r7.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case7',
        4,
        'Dynamic ZMP Balance & Ballistic Jump Arcs',
        'Savitzky-Golay (1964); Tak & Ko (2005); Winter (2009)',
        'Published papers',
      ),
    );
  }

  // 5. Case 2: Planted Feet & Hands Anti-Skate (Ikemoto Hysteresis + Kovar + Swivel-Preserving IK)
  if (toggles.case2AntiSkate) {
    const r2 = runCase2AntiSkate(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.targetVrmHints,
      targetFloorY,
    );
    if (r2.modified) anyModified = true;
    reports.push(r2.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case2',
        5,
        'Planted Feet & Hands Anti-Skate',
        'Ikemoto et al. (2006); Kovar et al. (2002); Tolani (2000)',
        'Published papers',
      ),
    );
  }

  // 6. Case 3: Smooth Buss DLS Contact-Point Jacobian Self-Collision Avoidance
  if (toggles.case3SelfCollision) {
    const r3 = runCase3SelfCollision(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.targetVrmHints,
    );
    if (r3.modified) anyModified = true;
    reports.push(r3.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case3',
        6,
        'Self-Collision Avoidance (DLS Capsules)',
        'Ericson (2004); Buss (2004) DLS Jacobian IK',
        'Published textbook & papers',
      ),
    );
  }

  // 7. Case 9: Cyclic Detection & Exact Compact-Support C² Quintic Hermite Loop Seam
  let cyclicDetected = false;
  let loopBlendSec = 0;
  if (toggles.case9LoopSeam) {
    const r9 = runCase9LoopSeam(
      input.times,
      input.boneRotations,
      input.hipsPositions,
      input.expressions,
      input.config.loopMode,
    );
    cyclicDetected = r9.cyclicDetected;
    loopBlendSec = r9.blendWindowSec;
    if (r9.modified) anyModified = true;
    reports.push(r9.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case9',
        7,
        'Seamless Looping (C² Quintic Displacement)',
        'Kovar & Gleicher (2002/2003); Witkin & Popović (1995)',
        'Published algorithms',
      ),
    );
  }

  // 8. Case 5: Anatomical Joint Limits (final kinematic guard AFTER IK, collision & loop seam)
  if (toggles.case5JointLimits) {
    const r5 = runCase5JointLimits(input.times, input.boneRotations);
    if (r5.modified) anyModified = true;
    reports.push(r5.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case5',
        8,
        'Anatomical Joint Limits (Elliptical Swing-Twist)',
        'Baerlocher & Boulic (2001); Dobrowolski (2015); Eberly GTE',
        'Published papers / clinical standards',
      ),
    );
  }

  // 9. Post-Pipeline Smooth C² Floor Recheck
  if (toggles.floorRecheck) {
    const rec = runFloorRecheck(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.restHipsHeight,
      input.targetVrmHints,
      targetFloorY,
    );
    currentPosture = rec.posture;
    maxLiftM = Math.max(maxLiftM, Number(rec.report.metrics['maxLiftCm'] ?? 0) / 100);
    if (rec.modified) anyModified = true;
    reports.push(rec.report);
  } else {
    reports.push(
      makeDisabledReport(
        'floorRecheck',
        9,
        'Post-Pipeline Floor Recheck',
        'Oriented Foot-Hull; Witkin & Popović (1995)',
        'Published paper',
      ),
    );
  }

  // 10. Case 4: SpringBone Body & Floor Colliders (audit slot; runtime attached by VrmBenchEngine)
  reports.push(
    buildCase4Report(
      input.targetVrmHints?.geometryProfile?.springAudit ?? null,
      toggles.case4SpringBones,
      null,
    ),
  );

  let fixedCount = 0;
  let unresolvedCount = 0;
  let cleanCount = 0;
  let skippedCount = 0;
  for (const r of reports) {
    if (r.status === 'fixed') fixedCount++;
    else if (r.status === 'unresolved') unresolvedCount++;
    else if (r.status === 'clean') cleanCount++;
    else if (r.status === 'skipped') skippedCount++;
  }

  const overallStatus: AutoCleanupReport['overallStatus'] =
    unresolvedCount > 0 ? 'unresolved' : fixedCount > 0 ? 'fixed' : 'clean';

  const computeMs = round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart, 2);

  return {
    autoYawAppliedDeg,
    groundingDriftRemovedM,
    maxLiftM,
    spikesRemoved,
    loopBlendSec,
    modified: anyModified,
    report: {
      enabled: true,
      bypassRaw: false,
      modified: anyModified,
      evaluatedAtMs: Date.now(),
      computeMs,
      frameCount: n,
      fpsEstimate,
      postureSummary: {
        standingFrames: currentPosture.standingFrames,
        airborneFrames: currentPosture.airborneFrames,
        floorWorkFrames: currentPosture.floorWorkFrames,
        cyclicDetected,
      },
      overallStatus,
      fixedCount,
      unresolvedCount,
      cleanCount,
      skippedCount,
      cases: reports,
    },
  };
}
