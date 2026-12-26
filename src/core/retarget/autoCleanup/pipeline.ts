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
}

export interface AutoCleanupPipelineResult {
  report: AutoCleanupReport;
  autoYawAppliedDeg: number;
  groundingDriftRemovedM: number;
  maxLiftM: number;
  spikesRemoved: number;
  loopBlendSec: number;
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
 * Executes the non-destructive CPU-only Automatic Animation Cleanup Pipeline in exact requested order:
 * `Case 8 → Case 1 → Case 2 → Case 5 → Case 3 → Case 6 → Case 9 → Floor Recheck → Case 4 (audit) → Case 7`
 */
export function runAutoCleanupPipeline(
  input: AutoCleanupPipelineInput,
): AutoCleanupPipelineResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const n = input.times.length;
  const duration = n >= 2 ? input.times[n - 1] - input.times[0] : 0;
  const fpsEstimate =
    n >= 2 && duration > 1e-4 ? Math.max(1, Math.min(240, Math.round((n - 1) / duration))) : 30;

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
      report: {
        enabled: input.config.enabled,
        bypassRaw: input.bypassRaw,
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
    reports.push(r8.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case8',
        1,
        'Proportions, Scale, Facing & Rest Pose',
        'Gleicher (1998); VRM 1.0 Spec',
        'Published paper / MIT',
      ),
    );
  }

  // 2. Case 1: Full-Body Floor Contact & Theil-Sen Drift Removal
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
    );
    groundingDriftRemovedM = r1.driftRemovedM;
    maxLiftM = Math.max(maxLiftM, r1.maxLiftM);
    currentPosture = r1.posture;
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
        2,
        'Floor Contact (No Clipping or Unintended Float)',
        'Kovar et al. (2002); Theil-Sen',
        'Published papers',
      ),
    );
  }

  // 3. Case 2: Planted Feet & Hands Anti-Skate + Analytical 2-Bone IK
  if (toggles.case2AntiSkate) {
    reports.push(
      runCase2AntiSkate(
        input.times,
        input.bones,
        input.boneRotations,
        input.hipsPositions,
        input.limbScaleFactor,
        input.targetVrmHints,
      ),
    );
  } else {
    reports.push(
      makeDisabledReport(
        'case2',
        3,
        'Planted Feet & Hands Anti-Skate',
        'Kovar et al. (2002); Tolani et al. (2000)',
        'Published papers',
      ),
    );
  }

  // 4. Case 5: Anatomical Joint Limits (Swing-Twist + AAOS RoM)
  if (toggles.case5JointLimits) {
    reports.push(runCase5JointLimits(input.times, input.boneRotations));
  } else {
    reports.push(
      makeDisabledReport(
        'case5',
        4,
        'Anatomical Joint Limits (No Backward Bends or Flips)',
        'Baerlocher & Boulic (2001); Dobrowolski (2015); AAOS',
        'Published papers / clinical standards',
      ),
    );
  }

  // 5. Case 3: Capsule Self-Collision Avoidance
  if (toggles.case3SelfCollision) {
    reports.push(
      runCase3SelfCollision(
        input.times,
        input.bones,
        input.boneRotations,
        input.hipsPositions,
        input.limbScaleFactor,
        input.targetVrmHints,
      ),
    );
  } else {
    reports.push(
      makeDisabledReport(
        'case3',
        5,
        'Self-Collision Avoidance (Capsules)',
        'Ericson (2004); Müller et al. (2006/2007)',
        'Published textbook & papers',
      ),
    );
  }

  // 6. Case 6: Hampel Spike Removal + Zero-Phase 1€ Filter
  let spikesRemoved = 0;
  if (toggles.case6Denoise) {
    const r6 = runCase6Denoise(input.times, input.boneRotations, input.hipsPositions, fpsEstimate);
    spikesRemoved = Number(r6.metrics['spikesRemoved'] ?? 0);
    reports.push(r6);
  } else {
    reports.push(
      makeDisabledReport(
        'case6',
        6,
        'Jitter, Snapping & Popping Cleanup',
        'Hampel (1993); Casiez et al. (2012); Gustafsson (1996)',
        'Published papers',
      ),
    );
  }

  // 7. Case 9: Cyclic Detection & Inertialized Loop Seam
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
    reports.push(r9.report);
  } else {
    reports.push(
      makeDisabledReport(
        'case9',
        7,
        'Seamless Looping (Inertialized Seam)',
        'Kovar & Gleicher (2003); Bollo (2018)',
        'Published algorithms',
      ),
    );
  }

  // 8. Post-Pipeline Floor Recheck
  if (toggles.floorRecheck) {
    const rec = runFloorRecheck(
      input.times,
      input.bones,
      input.boneRotations,
      input.hipsPositions,
      input.limbScaleFactor,
      input.restHipsHeight,
      input.targetVrmHints,
    );
    currentPosture = rec.posture;
    maxLiftM = Math.max(maxLiftM, Number(rec.report.metrics['maxLiftCm'] ?? 0) / 100);
    reports.push(rec.report);
  } else {
    reports.push(
      makeDisabledReport(
        'floorRecheck',
        8,
        'Post-Pipeline Floor Recheck',
        'Kovar et al. (2002)',
        'Published paper',
      ),
    );
  }

  // 9. Case 4: SpringBone Body & Floor Colliders (audit slot; runtime attached by VrmBenchEngine)
  reports.push(
    buildCase4Report(
      input.targetVrmHints?.geometryProfile?.springAudit ?? null,
      toggles.case4SpringBones,
      null,
    ),
  );

  // 10. Case 7: CoM / ZMP Balance & Ballistic Jump Arcs
  if (toggles.case7Balance) {
    reports.push(
      runCase7Balance(
        input.times,
        input.bones,
        input.boneRotations,
        input.hipsPositions,
        input.limbScaleFactor,
        currentPosture,
        input.targetVrmHints,
      ),
    );
  } else {
    reports.push(
      makeDisabledReport(
        'case7',
        10,
        'Balance, Weight & Ballistic Jump Arcs',
        'Tak & Ko (2005); Winter (2009); Newtonian Ballistics',
        'Published papers',
      ),
    );
  }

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
    report: {
      enabled: true,
      bypassRaw: false,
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
