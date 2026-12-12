/**
 * Pure-Node mathematical & schema verification suite for Phase 6:
 *  - Analytical 2-bone Leg IK foot pinning (floor lock + XZ anti-skate + knee forward pole)
 *  - Ballistic parabolic gravity arc for airborne jump windows
 *  - Body-relative 2-bone Arm IK targets ('heart' & talking poses + soft out-of-reach clamping)
 *  - Full VRMA binary export round-trip preserving IK-solved limbs & 'heart' fingers
 *  - Reference media Zod command validation & local-file security confinement checks
 *
 * Run: npx tsx scripts/test-ik-and-reference.ts
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { VRMAnimation } from '@pixiv/three-vrm-animation';
import {
  FINGER_BONE_NAMES,
  buildVrmaFromRetargetedMotion,
  createHandTargetFromTemplate,
  getMirroredBoneName,
  mirrorCanonicalEulerDeg,
  normalizeRetargetConfig,
  retargetSourceMotion,
  retargetedMotionToVrmAnimation,
  vrmaToSourceMotion,
  type RetargetedMotion,
  type VrmHumanBoneName,
} from '../src/core/retarget';
import { buildPoseSculptPresetBones } from '../src/engine/poseSculptPresets';
import { COMMAND_SCHEMAS } from '../src/core/commands';
import { validateLocalReferenceMediaFile } from '../server/security';

interface TestResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: TestResult[] = [];

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
}

const DEFAULT_OFFSETS: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {
  spine: [0, 0.1, 0],
  chest: [0, 0.14, 0],
  upperChest: [0, 0.14, 0],
  neck: [0, 0.12, 0],
  head: [0, 0.09, 0],
  leftUpperLeg: [0.09, -0.04, 0],
  leftLowerLeg: [0, -0.4, 0],
  leftFoot: [0, -0.41, 0],
  leftToes: [0, -0.05, 0.11],
  rightUpperLeg: [-0.09, -0.04, 0],
  rightLowerLeg: [0, -0.4, 0],
  rightFoot: [0, -0.41, 0],
  rightToes: [0, -0.05, 0.11],
  leftShoulder: [0.06, 0.08, 0],
  leftUpperArm: [0.11, 0, 0],
  leftLowerArm: [0.27, 0, 0],
  leftHand: [0.25, 0, 0],
  rightShoulder: [-0.06, 0.08, 0],
  rightUpperArm: [-0.11, 0, 0],
  rightLowerArm: [-0.27, 0, 0],
  rightHand: [-0.25, 0, 0],
};

const PARENT_MAP: Partial<Record<VrmHumanBoneName, VrmHumanBoneName>> = {
  spine: 'hips',
  chest: 'spine',
  upperChest: 'chest',
  neck: 'upperChest',
  head: 'neck',
  leftUpperLeg: 'hips',
  leftLowerLeg: 'leftUpperLeg',
  leftFoot: 'leftLowerLeg',
  leftToes: 'leftFoot',
  rightUpperLeg: 'hips',
  rightLowerLeg: 'rightUpperLeg',
  rightFoot: 'rightLowerLeg',
  rightToes: 'rightFoot',
  leftShoulder: 'upperChest',
  leftUpperArm: 'leftShoulder',
  leftLowerArm: 'leftUpperArm',
  leftHand: 'leftLowerArm',
  rightShoulder: 'upperChest',
  rightUpperArm: 'rightShoulder',
  rightLowerArm: 'rightUpperArm',
  rightHand: 'rightLowerArm',
};

const FK_ORDER: VrmHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
];

const REST_SOLE_BASELINE = 0.07; // matches ikSolver default ankle-to-sole height

function evaluateFkFrame(
  motion: RetargetedMotion,
  frameIdx: number,
): Map<VrmHumanBoneName, { pos: THREE.Vector3; quat: THREE.Quaternion }> {
  const boneMap = new Map<VrmHumanBoneName, Float32Array>();
  for (const b of motion.bones) {
    boneMap.set(b.vrmBone, b.rotations);
  }
  const world = new Map<VrmHumanBoneName, { pos: THREE.Vector3; quat: THREE.Quaternion }>();
  const hipsPos = new THREE.Vector3(
    motion.hipsPositions[frameIdx * 3] ?? 0,
    motion.hipsPositions[frameIdx * 3 + 1] ?? 0.92,
    motion.hipsPositions[frameIdx * 3 + 2] ?? 0,
  );
  const hipsArr = boneMap.get('hips');
  const hipsQuat = hipsArr
    ? new THREE.Quaternion(
        hipsArr[frameIdx * 4],
        hipsArr[frameIdx * 4 + 1],
        hipsArr[frameIdx * 4 + 2],
        hipsArr[frameIdx * 4 + 3],
      ).normalize()
    : new THREE.Quaternion();
  world.set('hips', { pos: hipsPos, quat: hipsQuat });

  for (const bone of FK_ORDER) {
    if (bone === 'hips') continue;
    const parentName = PARENT_MAP[bone]!;
    const parent = world.get(parentName)!;
    const off = DEFAULT_OFFSETS[bone] ?? [0, 0, 0];
    const localPos = new THREE.Vector3(off[0], off[1], off[2]);
    const pos = localPos.clone().applyQuaternion(parent.quat).add(parent.pos);
    const arr = boneMap.get(bone);
    const localQuat = arr
      ? new THREE.Quaternion(
          arr[frameIdx * 4],
          arr[frameIdx * 4 + 1],
          arr[frameIdx * 4 + 2],
          arr[frameIdx * 4 + 3],
        ).normalize()
      : new THREE.Quaternion();
    const quat = parent.quat.clone().multiply(localQuat).normalize();
    world.set(bone, { pos, quat });
  }
  return world;
}

function buildSyntheticTestClip(): VRMAnimation {
  const fps = 30;
  const duration = 2.0;
  const frameCount = Math.round(duration * fps) + 1; // 61 frames
  const times = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    times[f] = f / fps;
  }

  const vrma = new VRMAnimation();
  vrma.duration = duration;

  const hipsPos = new Float32Array(frameCount * 3);
  for (let f = 0; f < frameCount; f++) {
    const t = times[f];
    // Hips float +0.06m above default standing (0.92m -> 0.98m) and skate laterally in X by +0.18m over the clip
    hipsPos[f * 3] = 0.09 * t; // +0.18m total lateral drift
    hipsPos[f * 3 + 1] = 0.98;
    hipsPos[f * 3 + 2] = 0.0;
  }
  vrma.humanoidTracks.translation.set(
    'hips',
    new THREE.VectorKeyframeTrack('hips.position', times, hipsPos),
  );

  const eTmp = new THREE.Euler(0, 0, 0, 'XYZ');
  const qTmp = new THREE.Quaternion();

  for (const bone of FK_ORDER) {
    const values = new Float32Array(frameCount * 4);
    for (let f = 0; f < frameCount; f++) {
      const t = times[f];
      if (bone === 'leftUpperLeg') {
        // Lift thigh slightly so left foot floats ~15cm above floor and drifts in X
        eTmp.set(-0.35, 0, 0.04 * Math.sin(t * 2), 'XYZ');
        qTmp.setFromEuler(eTmp);
      } else if (bone === 'leftLowerLeg') {
        eTmp.set(0.55, 0, 0, 'XYZ');
        qTmp.setFromEuler(eTmp);
      } else if (bone === 'leftFoot') {
        // Pointed toe angle so we can verify ankleLevel flattens the sole
        eTmp.set(0.45, 0, 0.15, 'XYZ');
        qTmp.setFromEuler(eTmp);
      } else {
        qTmp.identity();
      }
      values[f * 4] = qTmp.x;
      values[f * 4 + 1] = qTmp.y;
      values[f * 4 + 2] = qTmp.z;
      values[f * 4 + 3] = qTmp.w;
    }
    vrma.humanoidTracks.rotation.set(
      bone,
      new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values),
    );
  }
  return vrma;
}

function parseGlbJsonChunk(glb: Uint8Array): Record<string, unknown> {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error('Invalid GLB magic');
  const jsonLen = view.getUint32(12, true);
  const jsonBytes = glb.subarray(20, 20 + jsonLen);
  return JSON.parse(new TextDecoder().decode(jsonBytes)) as Record<string, unknown>;
}

function assertNoNaN(motion: RetargetedMotion): boolean {
  for (let i = 0; i < motion.hipsPositions.length; i++) {
    if (!Number.isFinite(motion.hipsPositions[i])) return false;
  }
  for (const b of motion.bones) {
    for (let i = 0; i < b.rotations.length; i++) {
      if (!Number.isFinite(b.rotations[i])) return false;
    }
  }
  return true;
}

async function main(): Promise<void> {
  const rawVrma = buildSyntheticTestClip();
  const source = vrmaToSourceMotion(rawVrma, {
    name: 'IK_Synthetic_Test',
    fileName: 'ik_synthetic_test.vrma',
  });
  const targetHints = {
    hasUpperChest: true,
    restHipsY: 0.92,
    restSoleBaseline: {
      leftFootOffset: REST_SOLE_BASELINE,
      rightFootOffset: REST_SOLE_BASELINE,
      leftToesOffset: 0.02,
      rightToesOffset: 0.02,
      floorY: 0,
      restHipsY: 0.92,
    },
    restBoneTranslations: DEFAULT_OFFSETS,
  };

  // -------------------------------------------------------------------------
  // TEST 1: Analytical 2-bone Leg IK foot pin (floor lock + XZ anti-skate + knee forward)
  // -------------------------------------------------------------------------
  const noDecimateCleanup = {
    trimStartSec: 0,
    trimEndSec: null,
    loopBlendSec: 0,
    decimateEnabled: false,
    decimateRotationDeg: 0.35,
    decimatePositionMm: 1.5,
  };

  const baselineMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: noDecimateCleanup,
    }),
    targetHints,
  );

  // Measure raw left foot sole Y and XZ skate over [0.4s..1.4s] (frames 12..42)
  let rawMinSoleY = Infinity;
  let rawMaxSoleY = -Infinity;
  const rawStartFoot = evaluateFkFrame(baselineMotion, 12).get('leftFoot')!.pos;
  const rawEndFoot = evaluateFkFrame(baselineMotion, 42).get('leftFoot')!.pos;
  const rawXzDriftM = Math.hypot(
    rawEndFoot.x - rawStartFoot.x,
    rawEndFoot.z - rawStartFoot.z,
  );
  for (let f = 12; f <= 42; f++) {
    const footY = evaluateFkFrame(baselineMotion, f).get('leftFoot')!.pos.y - REST_SOLE_BASELINE;
    rawMinSoleY = Math.min(rawMinSoleY, footY);
    rawMaxSoleY = Math.max(rawMaxSoleY, footY);
  }

  const pinnedMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: noDecimateCleanup,
      footPins: [
        {
          id: 'pin-left',
          foot: 'left',
          mode: 'plant',
          startSec: 0.3,
          endSec: 1.5,
          fadeInSec: 0.1,
          fadeOutSec: 0.1,
          floorYMm: 0,
          lockXZ: true,
          ankleLevel: true,
          gravityMps2: 9.81,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
    }),
    targetHints,
  );

  // Evaluate interior plateau [0.45s..1.35s] (frames 14..40) where envelope weight === 1
  let maxSoleErrMm = 0;
  let maxXzDriftMm = 0;
  let kneeAlwaysForward = true;
  let maxAnkleTiltDeg = 0;
  const anchorFoot = evaluateFkFrame(pinnedMotion, 14).get('leftFoot')!.pos;
  for (let f = 14; f <= 40; f++) {
    const fk = evaluateFkFrame(pinnedMotion, f);
    const hipPos = fk.get('leftUpperLeg')!.pos;
    const kneePos = fk.get('leftLowerLeg')!.pos;
    const footNode = fk.get('leftFoot')!;
    const soleY = footNode.pos.y - REST_SOLE_BASELINE;
    maxSoleErrMm = Math.max(maxSoleErrMm, Math.abs(soleY) * 1000);
    const xzDrift = Math.hypot(footNode.pos.x - anchorFoot.x, footNode.pos.z - anchorFoot.z) * 1000;
    maxXzDriftMm = Math.max(maxXzDriftMm, xzDrift);

    // Knee must sit in front (+Z) of the hip-to-ankle midpoint (no backwards knee inversion)
    const chordMidZ = 0.5 * (hipPos.z + footNode.pos.z);
    if (kneePos.z < chordMidZ - 0.005) {
      kneeAlwaysForward = false;
    }

    // Check ankle sole leveling: foot's world +Y should stay close to world +Y
    const footUp = new THREE.Vector3(0, 1, 0).applyQuaternion(footNode.quat);
    const tiltDeg = (Math.acos(Math.max(-1, Math.min(1, footUp.y))) * 180) / Math.PI;
    maxAnkleTiltDeg = Math.max(maxAnkleTiltDeg, tiltDeg);
  }

  check(
    'legIK.footPinFloorAndAntiSkate',
    pinnedMotion.activeFootPins === 1 &&
      assertNoNaN(pinnedMotion) &&
      maxSoleErrMm < 2.0 &&
      maxXzDriftMm < 2.0 &&
      kneeAlwaysForward &&
      maxAnkleTiltDeg < 5.0,
    `rawSoleY=[${(rawMinSoleY * 1000).toFixed(1)}..${(rawMaxSoleY * 1000).toFixed(1)}]mm, rawXZ=${(rawXzDriftM * 1000).toFixed(1)}mm -> pinnedMaxSoleErr=${maxSoleErrMm.toFixed(2)}mm, maxXZDrift=${maxXzDriftMm.toFixed(2)}mm, kneeFwd=${kneeAlwaysForward}, ankleTilt=${maxAnkleTiltDeg.toFixed(2)}°`,
  );

  // -------------------------------------------------------------------------
  // TEST 2: Airborne ballistic parabolic gravity arc on hips.y
  // -------------------------------------------------------------------------
  const gravity = 9.81;
  const jumpStart = 0.5;
  const jumpEnd = 1.1; // span = 0.6s -> apex delta = 0.5 * g * (0.3)^2 = 0.44145m
  const jumpMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: noDecimateCleanup,
      footPins: [
        {
          id: 'jump-1',
          foot: 'both',
          mode: 'airborne',
          startSec: jumpStart,
          endSec: jumpEnd,
          fadeInSec: 0,
          fadeOutSec: 0,
          floorYMm: 0,
          lockXZ: false,
          ankleLevel: false,
          gravityMps2: gravity,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
    }),
    targetHints,
  );

  const fStart = Math.round(jumpStart * 30); // 15
  const fEnd = Math.round(jumpEnd * 30); // 33
  const y0 = baselineMotion.hipsPositions[fStart * 3 + 1];
  const y1 = baselineMotion.hipsPositions[fEnd * 3 + 1];
  const span = jumpEnd - jumpStart;
  const v0 = (y1 - y0) / span + 0.5 * gravity * span;
  let maxArcErrMm = 0;
  let apexLiftMm = 0;
  for (let f = fStart; f <= fEnd; f++) {
    const tau = jumpMotion.times[f] - jumpStart;
    const expectedY = y0 + v0 * tau - 0.5 * gravity * tau * tau;
    const actualY = jumpMotion.hipsPositions[f * 3 + 1];
    maxArcErrMm = Math.max(maxArcErrMm, Math.abs(actualY - expectedY) * 1000);
    apexLiftMm = Math.max(apexLiftMm, (actualY - y0) * 1000);
  }

  check(
    'legIK.airborneGravityParabola',
    jumpMotion.activeFootPins === 1 &&
      assertNoNaN(jumpMotion) &&
      maxArcErrMm < 1.0 &&
      Math.abs(apexLiftMm - 441.45) < 2.0,
    `apexLift=${apexLiftMm.toFixed(1)}mm (expected ~441.5mm), maxParabolaErr=${maxArcErrMm.toFixed(3)}mm`,
  );

  // -------------------------------------------------------------------------
  // TEST 3: Body-relative 2-bone Arm IK ('heart' template) + automatic 'heart' fingers
  // -------------------------------------------------------------------------
  const heartTarget = createHandTargetFromTemplate('heart', {
    id: 'heart-1',
    startSec: 0.4,
    endSec: 1.6,
    fadeInSec: 0.15,
    fadeOutSec: 0.15,
  });

  const heartMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: noDecimateCleanup,
      handTargets: [heartTarget],
    }),
    targetHints,
  );

  // Evaluate midpoint frame (t = 1.0s, frame 30, weight === 1)
  const midFk = evaluateFkFrame(heartMotion, 30);
  const chestNode = midFk.get('chest')!;
  const leftHandPos = midFk.get('leftHand')!.pos;
  const rightHandPos = midFk.get('rightHand')!.pos;

  // Body axes at chest: right = (-1,0,0), up = (0,1,0), forward = (0,0,1) rotated by chest quat
  const bodyRight = new THREE.Vector3(-1, 0, 0).applyQuaternion(chestNode.quat);
  const bodyUp = new THREE.Vector3(0, 1, 0).applyQuaternion(chestNode.quat);
  const bodyFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(chestNode.quat);

  const halfSpread = heartTarget.spreadM * 0.5;
  const expectedLeft = chestNode.pos
    .clone()
    .addScaledVector(bodyRight, heartTarget.offsetM[0] - halfSpread)
    .addScaledVector(bodyUp, heartTarget.offsetM[1])
    .addScaledVector(bodyFwd, heartTarget.offsetM[2]);
  const expectedRight = chestNode.pos
    .clone()
    .addScaledVector(bodyRight, heartTarget.offsetM[0] + halfSpread)
    .addScaledVector(bodyUp, heartTarget.offsetM[1])
    .addScaledVector(bodyFwd, heartTarget.offsetM[2]);

  const leftErrMm = leftHandPos.distanceTo(expectedLeft) * 1000;
  const rightErrMm = rightHandPos.distanceTo(expectedRight) * 1000;
  const handGapMm = leftHandPos.distanceTo(rightHandPos) * 1000;

  // Verify 'heart' finger bones were synthesized automatically from the handTarget's handPreset
  const fingerBoneCount = heartMotion.bones.filter((b) =>
    (FINGER_BONE_NAMES as readonly string[]).includes(b.vrmBone),
  ).length;
  const leftIndex = heartMotion.bones.find((b) => b.vrmBone === 'leftIndexProximal');
  const fingerCurlRad = leftIndex
    ? 2 *
      Math.acos(
        Math.min(
          1,
          Math.abs(leftIndex.rotations[30 * 4 + 3]),
        ),
      )
    : 0;

  check(
    'armIK.bodyRelativeHeartGesture',
    heartMotion.activeHandTargets === 1 &&
      assertNoNaN(heartMotion) &&
      leftErrMm < 5.0 &&
      rightErrMm < 5.0 &&
      Math.abs(handGapMm - heartTarget.spreadM * 1000) < 5.0 &&
      fingerBoneCount === 30 &&
      fingerCurlRad > 0.35,
    `leftErr=${leftErrMm.toFixed(2)}mm, rightErr=${rightErrMm.toFixed(2)}mm, gap=${handGapMm.toFixed(1)}mm (target ${(heartTarget.spreadM * 1000).toFixed(0)}mm), fingers=${fingerBoneCount}, indexCurl=${((fingerCurlRad * 180) / Math.PI).toFixed(1)}°`,
  );

  // -------------------------------------------------------------------------
  // TEST 4: Out-of-reach Arm IK soft clamp (zero NaNs, no hyper-extension singularities)
  // -------------------------------------------------------------------------
  const overreachMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: noDecimateCleanup,
      handTargets: [
        {
          id: 'far-reach',
          hand: 'right',
          space: 'chest',
          offsetM: [0, 0, 1.4], // 1.4m forward — far beyond ~0.52m arm length
          spreadM: 0,
          elbowSwivelDeg: 0,
          palmMode: 'forward',
          strength: 1,
          startSec: 0.2,
          endSec: 1.8,
          fadeInSec: 0.1,
          fadeOutSec: 0.1,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
    }),
    targetHints,
  );

  const farFk = evaluateFkFrame(overreachMotion, 30);
  const shoulderPos = farFk.get('rightUpperArm')!.pos;
  const handPos = farFk.get('rightHand')!.pos;
  const maxArmReach = 0.27 + 0.25; // 0.52m
  const actualDist = shoulderPos.distanceTo(handPos);

  check(
    'armIK.outOfReachSoftClamp',
    assertNoNaN(overreachMotion) &&
      actualDist <= maxArmReach * 1.001 &&
      actualDist > maxArmReach * 0.96 &&
      handPos.z > shoulderPos.z + 0.45,
    `dist=${actualDist.toFixed(4)}m / maxReach=${maxArmReach.toFixed(2)}m, handZ=${handPos.z.toFixed(3)}m`,
  );

  // -------------------------------------------------------------------------
  // TEST 5: Combined FootPin + HandTarget VRMA binary export & live VRMAnimation round-trip
  // -------------------------------------------------------------------------
  const combinedMotion = retargetSourceMotion(
    source,
    normalizeRetargetConfig({
      grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      cleanup: {
        trimStartSec: 0,
        trimEndSec: null,
        loopBlendSec: 0,
        decimateEnabled: true,
        decimateRotationDeg: 0.35,
        decimatePositionMm: 1.5,
      },
      footPins: [
        {
          id: 'pin-both',
          foot: 'both',
          mode: 'plant',
          startSec: 0.3,
          endSec: 1.6,
          fadeInSec: 0.1,
          fadeOutSec: 0.1,
          floorYMm: 0,
          lockXZ: true,
          ankleLevel: true,
          gravityMps2: 9.81,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
      handTargets: [heartTarget],
    }),
    targetHints,
  );

  const liveVrma = retargetedMotionToVrmAnimation(combinedMotion);
  const glbBytes = buildVrmaFromRetargetedMotion(combinedMotion);
  const glbJson = parseGlbJsonChunk(glbBytes);
  const ext = (glbJson.extensions as Record<string, unknown>)?.VRMC_vrm_animation as
    | { humanoid?: { humanBones?: Record<string, unknown> } }
    | undefined;
  const exportedBones = Object.keys(ext?.humanoid?.humanBones ?? {});

  check(
    'export.combinedIkVrmaRoundTrip',
    assertNoNaN(combinedMotion) &&
      liveVrma.humanoidTracks.rotation.has('leftUpperLeg') &&
      liveVrma.humanoidTracks.rotation.has('leftLowerArm') &&
      liveVrma.humanoidTracks.rotation.has('leftIndexProximal') &&
      exportedBones.length === 52 &&
      glbBytes.byteLength > 1000,
    `bytes=${glbBytes.byteLength}, exportedBones=${exportedBones.length}, footPins=${combinedMotion.activeFootPins}, handTargets=${combinedMotion.activeHandTargets}`,
  );

  // -------------------------------------------------------------------------
  // TEST 6: Reference Media Zod Schemas & Server File Security Validation
  // -------------------------------------------------------------------------
  const validRefLoad = COMMAND_SCHEMAS['reference.load'].safeParse({
    url: '/api/bridge/reference-media/abcdef0123456789abcdef0123456789',
    kind: 'video',
    name: 'dance_ref.webm',
    mode: 'split',
    opacity: 0.5,
  });
  const badSchemeRefLoad = COMMAND_SCHEMAS['reference.load'].safeParse({
    url: 'javascript:alert(1)',
    kind: 'image',
  });
  const validRefConfig = COMMAND_SCHEMAS['reference.configure'].safeParse({
    mode: 'pip',
    opacity: 0.45,
    offsetSec: -0.15,
    mirror: true,
    pipScale: 0.65,
    pipHeightRatio: 0.5,
    pipX: 0.4,
    pipY: 0.3,
    pipOpacity: 0.75,
    zoom: 2.2,
    panX: -0.25,
    panY: 0.15,
  });
  const badPipScale = COMMAND_SCHEMAS['reference.configure'].safeParse({
    pipScale: 0.95,
  });
  const badZoom = COMMAND_SCHEMAS['reference.configure'].safeParse({
    zoom: 6,
  });
  const validScreenshot = COMMAND_SCHEMAS['viewport.screenshot'].safeParse({
    includeReference: true,
    maxWidth: 1024,
  });
  const validRetargetSet = COMMAND_SCHEMAS['animation.retargetSet'].safeParse({
    clipId: 'clip-1',
    config: {
      hands: { leftPreset: 'heart', rightPreset: 'heart' },
      footPins: [
        {
          id: 'p1',
          foot: 'left',
          mode: 'plant',
          startSec: 0.2,
          endSec: 0.9,
        },
      ],
      handTargets: [heartTarget],
    },
  });

  check(
    'schemas.referenceAndIkCommands',
    validRefLoad.success &&
      !badSchemeRefLoad.success &&
      validRefConfig.success &&
      !badPipScale.success &&
      !badZoom.success &&
      validScreenshot.success &&
      validRetargetSet.success,
    `refLoad=${validRefLoad.success}, rejectJsUrl=${!badSchemeRefLoad.success}, refCfg=${validRefConfig.success}, rejectPipBounds=${!badPipScale.success && !badZoom.success}, shot=${validScreenshot.success}, retargetIK=${validRetargetSet.success}`,
  );

  // Test validateLocalReferenceMediaFile with real temp directory + confinement
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vrm-ref-sec-'));
  const prevModelsDir = process.env.VRM_BENCH_MODELS_DIR;
  try {
    const validPng = path.join(tmpDir, 'pose.png');
    const validMp4 = path.join(tmpDir, 'clip.mp4');
    const badExe = path.join(tmpDir, 'evil.exe');
    await fs.writeFile(validPng, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]));
    await fs.writeFile(validMp4, new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70]));
    await fs.writeFile(badExe, new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]));

    process.env.VRM_BENCH_MODELS_DIR = tmpDir;
    const pngRes = await validateLocalReferenceMediaFile(validPng);
    const mp4Res = await validateLocalReferenceMediaFile(validMp4);
    const exeRes = await validateLocalReferenceMediaFile(badExe);
    const traversalRes = await validateLocalReferenceMediaFile(
      path.join(tmpDir, '..', 'etc', 'passwd'),
    );

    check(
      'security.localReferenceMediaValidation',
      pngRes.ok &&
        pngRes.data.kind === 'image' &&
        pngRes.data.mimeType === 'image/png' &&
        mp4Res.ok &&
        mp4Res.data.kind === 'video' &&
        mp4Res.data.mimeType === 'video/mp4' &&
        !exeRes.ok &&
        !traversalRes.ok,
      `png=${pngRes.ok ? pngRes.data.mimeType : pngRes.message}, mp4=${mp4Res.ok ? mp4Res.data.mimeType : mp4Res.message}, rejectExe=${!exeRes.ok}, rejectTraversal=${!traversalRes.ok}`,
    );
  } finally {
    if (prevModelsDir === undefined) {
      delete process.env.VRM_BENCH_MODELS_DIR;
    } else {
      process.env.VRM_BENCH_MODELS_DIR = prevModelsDir;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // -------------------------------------------------------------------------
  // TEST 8: Smooth target-space blend & anatomical arm/wrist bounds
  // -------------------------------------------------------------------------
  {
    const midBlendFrame = Math.round((0.4 + 0.075) * 30); // t=14/30=0.4667s
    const u50 = Math.max(0, Math.min(1, (heartMotion.times[midBlendFrame] - 0.4) / 0.15));
    const w50 = u50 * u50 * (3 - 2 * u50);
    const fkBase50 = evaluateFkFrame(baselineMotion, midBlendFrame);
    const fkHeart50 = evaluateFkFrame(heartMotion, midBlendFrame);
    const chest50 = fkBase50.get('chest')!;
    const br50 = new THREE.Vector3(-1, 0, 0).applyQuaternion(chest50.quat);
    const bu50 = new THREE.Vector3(0, 1, 0).applyQuaternion(chest50.quat);
    const bf50 = new THREE.Vector3(0, 0, 1).applyQuaternion(chest50.quat);
    const fullTargetL = chest50.pos
      .clone()
      .addScaledVector(br50, heartTarget.offsetM[0] - heartTarget.spreadM * 0.5)
      .addScaledVector(bu50, heartTarget.offsetM[1])
      .addScaledVector(bf50, heartTarget.offsetM[2]);
    const expectedMidL = fkBase50.get('leftHand')!.pos.clone().lerp(fullTargetL, w50);
    const detourMm = fkHeart50.get('leftHand')!.pos.distanceTo(expectedMidL) * 1000;

    // Inspect anatomical joint angles at w=1 (frame 30)
    const getLocalEuler = (boneName: VrmHumanBoneName, frame: number) => {
      const b = heartMotion.bones.find((x) => x.vrmBone === boneName)!;
      const q = new THREE.Quaternion(
        b.rotations[frame * 4],
        b.rotations[frame * 4 + 1],
        b.rotations[frame * 4 + 2],
        b.rotations[frame * 4 + 3],
      ).normalize();
      return { q, e: new THREE.Euler().setFromQuaternion(q, 'YXZ') };
    };
    const lLower = getLocalEuler('leftLowerArm', 30);
    const lHand = getLocalEuler('leftHand', 30);
    const lElbowBreakDeg = Math.abs((lLower.e.z * 180) / Math.PI);
    const lWristTwistDeg = Math.abs((lHand.e.x * 180) / Math.PI);
    const lWristTotalDeg =
      (2 * Math.acos(Math.min(1, Math.abs(lHand.q.w))) * 180) / Math.PI;
    // Left elbow must stay strictly outside (+X) left of chest center (no ribcage plunge)
    const lElbowX = midFk.get('leftLowerArm')!.pos.x - chestNode.pos.x;

    check(
      'armIK.smoothBlendAndAnatomicalLimits',
      detourMm < 15.0 &&
        lElbowBreakDeg < 2.0 &&
        lWristTwistDeg <= 25.0 &&
        lWristTotalDeg <= 56.0 &&
        lElbowX > 0.12,
      `midDetour=${detourMm.toFixed(1)}mm, elbowBreakZ=${lElbowBreakDeg.toFixed(2)}°, wristTwistX=${lWristTwistDeg.toFixed(1)}°, wristTotal=${lWristTotalDeg.toFixed(1)}°, lElbowOutX=${(lElbowX * 100).toFixed(1)}cm`,
    );
  }

  // -------------------------------------------------------------------------
  // TEST 9: Masked Pose Keyframe Stamping + Smooth SLERP + VRMA Round-Trip
  // -------------------------------------------------------------------------
  {
    const heartPreset = buildPoseSculptPresetBones('heartHands');
    const stampedMotion = retargetSourceMotion(
      source,
      normalizeRetargetConfig({
        grounding: { mode: 'off', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
        cleanup: noDecimateCleanup,
        poseKeyframes: [
          {
            id: 'pk-heart-1',
            label: 'Two-hand heart',
            mask: 'armsAndHands',
            startSec: 0.4,
            endSec: 1.4,
            fadeInSec: 0.2,
            fadeOutSec: 0.2,
            strength: 1,
            ease: 'smoothstep',
            bones: {
              ...heartPreset,
              // Include a leg bone to verify 'armsAndHands' mask strictly ignores legs
              leftUpperLeg: [60, 20, -15],
            },
            enabled: true,
          },
        ],
      }),
      targetHints,
    );

    const plateauFrame = 27; // t = 0.9s (inside [0.6s..1.2s] plateau)
    const outsideFrame = 3; // t = 0.1s (outside window)
    const blendFrame = 15; // t = 0.5s (halfway through fadeIn [0.4..0.6])

    const getBoneQuat = (m: RetargetedMotion, bone: VrmHumanBoneName, frame: number) => {
      const b = m.bones.find((x) => x.vrmBone === bone);
      if (!b) return null;
      return new THREE.Quaternion(
        b.rotations[frame * 4],
        b.rotations[frame * 4 + 1],
        b.rotations[frame * 4 + 2],
        b.rotations[frame * 4 + 3],
      ).normalize();
    };

    const targetLeftArmQ = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        (heartPreset.leftUpperArm![0] * Math.PI) / 180,
        (heartPreset.leftUpperArm![1] * Math.PI) / 180,
        (heartPreset.leftUpperArm![2] * Math.PI) / 180,
        'XYZ',
      ),
    );
    const actualLeftArmPlateau = getBoneQuat(stampedMotion, 'leftUpperArm', plateauFrame)!;
    const plateauErrDeg = (actualLeftArmPlateau.angleTo(targetLeftArmQ) * 180) / Math.PI;

    const baseLeftArmOut = getBoneQuat(baselineMotion, 'leftUpperArm', outsideFrame)!;
    const actualLeftArmOut = getBoneQuat(stampedMotion, 'leftUpperArm', outsideFrame)!;
    const outsideErrDeg = (actualLeftArmOut.angleTo(baseLeftArmOut) * 180) / Math.PI;

    const baseLeftLegPlateau = getBoneQuat(baselineMotion, 'leftUpperLeg', plateauFrame)!;
    const actualLeftLegPlateau = getBoneQuat(stampedMotion, 'leftUpperLeg', plateauFrame)!;
    const legLeakDeg = (actualLeftLegPlateau.angleTo(baseLeftLegPlateau) * 180) / Math.PI;

    const baseLeftArmMid = getBoneQuat(baselineMotion, 'leftUpperArm', blendFrame)!;
    const expectedMid = baseLeftArmMid.clone().slerp(targetLeftArmQ, 0.5);
    const actualMid = getBoneQuat(stampedMotion, 'leftUpperArm', blendFrame)!;
    const blendMidErrDeg = (actualMid.angleTo(expectedMid) * 180) / Math.PI;

    const hasCreatedFingers =
      stampedMotion.bones.some((b) => b.vrmBone === 'leftIndexProximal') &&
      stampedMotion.bones.some((b) => b.vrmBone === 'rightThumbDistal');
    const stampedGlb = buildVrmaFromRetargetedMotion(stampedMotion);

    check(
      'poseKeyframe.maskedStampAndSmoothBlend',
      stampedMotion.activePoseKeyframes === 1 &&
        assertNoNaN(stampedMotion) &&
        plateauErrDeg < 0.1 &&
        outsideErrDeg < 0.01 &&
        legLeakDeg < 0.01 &&
        blendMidErrDeg < 0.5 &&
        hasCreatedFingers &&
        stampedGlb.byteLength > 1000,
      `plateauErr=${plateauErrDeg.toFixed(3)}°, outsideErr=${outsideErrDeg.toFixed(3)}°, legLeak=${legLeakDeg.toFixed(3)}°, midBlendErr=${blendMidErrDeg.toFixed(3)}°, fingers=${hasCreatedFingers}, glb=${stampedGlb.byteLength}B`,
    );
  }

  // -------------------------------------------------------------------------
  // TEST 10: Pose Sculpt Command Schemas & Mirror Symmetry Math
  // -------------------------------------------------------------------------
  {
    const sStart = COMMAND_SCHEMAS['pose.sculptStart'].safeParse({
      timeSec: 10.94,
      mask: 'armsAndHands',
    });
    const sGet = COMMAND_SCHEMAS['pose.sculptGet'].safeParse({});
    const sSet = COMMAND_SCHEMAS['pose.sculptSet'].safeParse({
      bones: { leftUpperArm: [-8, -32, -50], leftHand: [22, -14, 26] },
      mirror: 'leftToRight',
      handPreset: { hand: 'both', preset: 'heart', strength: 1 },
      sculptPreset: 'heartHands',
    });
    const sMirror = COMMAND_SCHEMAS['pose.sculptMirror'].safeParse({ direction: 'leftToRight' });
    const sReset = COMMAND_SCHEMAS['pose.sculptReset'].safeParse({
      bones: ['leftUpperArm'],
    });
    const sStamp = COMMAND_SCHEMAS['pose.sculptStamp'].safeParse({
      startSec: 10.6,
      endSec: 11.45,
      fadeInSec: 0.22,
      fadeOutSec: 0.22,
      mask: 'armsAndHands',
      label: 'Two-hand heart',
    });
    const sExit = COMMAND_SCHEMAS['pose.sculptExit'].safeParse({});
    const badSet = COMMAND_SCHEMAS['pose.sculptSet'].safeParse({
      bones: { leftUpperArm: [400, 0, 0] },
    });

    const sampleDeg: [number, number, number] = [-14, -32, -58];
    const mirroredDeg = mirrorCanonicalEulerDeg(sampleDeg);
    const roundTripDeg = mirrorCanonicalEulerDeg(mirroredDeg);
    const mirrorRoundTripOk =
      roundTripDeg[0] === sampleDeg[0] &&
      roundTripDeg[1] === sampleDeg[1] &&
      roundTripDeg[2] === sampleDeg[2] &&
      mirroredDeg[0] === sampleDeg[0] &&
      mirroredDeg[1] === -sampleDeg[1] &&
      mirroredDeg[2] === -sampleDeg[2] &&
      getMirroredBoneName('leftIndexProximal') === 'rightIndexProximal' &&
      getMirroredBoneName('rightHand') === 'leftHand';

    check(
      'poseSculpt.schemasAndMirrorSymmetry',
      sStart.success &&
        sGet.success &&
        sSet.success &&
        sMirror.success &&
        sReset.success &&
        sStamp.success &&
        sExit.success &&
        !badSet.success &&
        mirrorRoundTripOk,
      `all7Schemas=${sStart.success && sGet.success && sSet.success && sMirror.success && sReset.success && sStamp.success && sExit.success}, rejectOutOfRange=${!badSet.success}, mirrorSymmetry=${mirrorRoundTripOk}`,
    );
  }

  // -------------------------------------------------------------------------
  // TEST 11: 3D Forward Kinematics Geometry Check for rig-adaptive 'heartHands'
  // -------------------------------------------------------------------------
  {
    const stdDims = { shX: 0.06, uaX: 0.11, laX: 0.27, hdX: 0.25, handLen: 0.16 };
    const heartBones = buildPoseSculptPresetBones('heartHands', stdDims);
    const fkPos = new Map<string, { pos: THREE.Vector3; quat: THREE.Quaternion }>();
    const chain: Array<{ name: string; parent: string | null; off: [number, number, number] }> = [
      { name: 'hips', parent: null, off: [0, 0.92, 0] },
      { name: 'spine', parent: 'hips', off: [0, 0.1, 0] },
      { name: 'chest', parent: 'spine', off: [0, 0.14, 0] },
      { name: 'upperChest', parent: 'chest', off: [0, 0.14, 0] },
      { name: 'leftShoulder', parent: 'upperChest', off: [0.06, 0.08, 0] },
      { name: 'leftUpperArm', parent: 'leftShoulder', off: [0.11, 0, 0] },
      { name: 'leftLowerArm', parent: 'leftUpperArm', off: [0.27, 0, 0] },
      { name: 'leftHand', parent: 'leftLowerArm', off: [0.25, 0, 0] },
      { name: 'leftIndexProximal', parent: 'leftHand', off: [0.082, 0.01, 0.022] },
      { name: 'leftIndexIntermediate', parent: 'leftIndexProximal', off: [0.036, 0, 0] },
      { name: 'leftIndexDistal', parent: 'leftIndexIntermediate', off: [0.024, 0, 0] },
      { name: 'leftIndexTip', parent: 'leftIndexDistal', off: [0.02, 0, 0] },
      { name: 'leftThumbMetacarpal', parent: 'leftHand', off: [0.026, -0.014, 0.024] },
      { name: 'leftThumbProximal', parent: 'leftThumbMetacarpal', off: [0.032, 0, 0.008] },
      { name: 'leftThumbDistal', parent: 'leftThumbProximal', off: [0.028, 0, 0] },
      { name: 'leftThumbTip', parent: 'leftThumbDistal', off: [0.024, 0, 0] },
      { name: 'rightShoulder', parent: 'upperChest', off: [-0.06, 0.08, 0] },
      { name: 'rightUpperArm', parent: 'rightShoulder', off: [-0.11, 0, 0] },
      { name: 'rightLowerArm', parent: 'rightUpperArm', off: [-0.27, 0, 0] },
      { name: 'rightHand', parent: 'rightLowerArm', off: [-0.25, 0, 0] },
      { name: 'rightIndexProximal', parent: 'rightHand', off: [-0.082, 0.01, 0.022] },
      { name: 'rightIndexIntermediate', parent: 'rightIndexProximal', off: [-0.036, 0, 0] },
      { name: 'rightIndexDistal', parent: 'rightIndexIntermediate', off: [-0.024, 0, 0] },
      { name: 'rightIndexTip', parent: 'rightIndexDistal', off: [-0.02, 0, 0] },
      { name: 'rightThumbMetacarpal', parent: 'rightHand', off: [-0.026, -0.014, 0.024] },
      { name: 'rightThumbProximal', parent: 'rightThumbMetacarpal', off: [-0.032, 0, 0.008] },
      { name: 'rightThumbDistal', parent: 'rightThumbProximal', off: [-0.028, 0, 0] },
      { name: 'rightThumbTip', parent: 'rightThumbDistal', off: [-0.024, 0, 0] },
    ];

    for (const node of chain) {
      const deg = heartBones[node.name as VrmHumanBoneName];
      const localQ = deg
        ? new THREE.Quaternion().setFromEuler(
            new THREE.Euler(
              (deg[0] * Math.PI) / 180,
              (deg[1] * Math.PI) / 180,
              (deg[2] * Math.PI) / 180,
              'XYZ',
            ),
          )
        : new THREE.Quaternion();
      if (!node.parent) {
        fkPos.set(node.name, { pos: new THREE.Vector3(...node.off), quat: localQ });
      } else {
        const p = fkPos.get(node.parent)!;
        const pos = new THREE.Vector3(...node.off).applyQuaternion(p.quat).add(p.pos);
        const quat = p.quat.clone().multiply(localQ).normalize();
        fkPos.set(node.name, { pos, quat });
      }
    }

    const chest = fkPos.get('chest')!.pos;
    const lWrist = fkPos.get('leftHand')!.pos;
    const rWrist = fkPos.get('rightHand')!.pos;
    const lElbow = fkPos.get('leftLowerArm')!.pos;
    const lIdxTip = fkPos.get('leftIndexTip')!.pos;
    const rIdxTip = fkPos.get('rightIndexTip')!.pos;
    const lThumbTip = fkPos.get('leftThumbTip')!.pos;
    const rThumbTip = fkPos.get('rightThumbTip')!.pos;

    const wristSpreadCm = lWrist.distanceTo(rWrist) * 100;
    const chestClearanceCm = (0.5 * (lWrist.z + rWrist.z) - chest.z) * 100;
    const wristHeightRelChestCm = (0.5 * (lWrist.y + rWrist.y) - chest.y) * 100;
    const symErrCm = Math.abs(lWrist.y - rWrist.y) * 100;
    const idxGapCm = lIdxTip.distanceTo(rIdxTip) * 100;
    const thumbGapCm = lThumbTip.distanceTo(rThumbTip) * 100;
    const idxAboveThumbCm = (0.5 * (lIdxTip.y + rIdxTip.y) - 0.5 * (lThumbTip.y + rThumbTip.y)) * 100;
    const nonCrossing = lIdxTip.x > 0 && rIdxTip.x < 0 && lThumbTip.x > 0 && rThumbTip.x < 0;

    check(
      'poseSculpt.heartHandsFkGeometry',
      nonCrossing &&
        wristSpreadCm >= 16 &&
        wristSpreadCm <= 25 &&
        chestClearanceCm >= 18 &&
        wristHeightRelChestCm >= -4 &&
        wristHeightRelChestCm <= 15 &&
        symErrCm < 0.5 &&
        lElbow.x > chest.x + 0.12 &&
        idxGapCm < 6 &&
        thumbGapCm < 6 &&
        idxAboveThumbCm > 4,
      `nonCross=${nonCrossing}, wristSpread=${wristSpreadCm.toFixed(1)}cm, chestClearZ=${chestClearanceCm.toFixed(1)}cm, wristRelY=${wristHeightRelChestCm.toFixed(1)}cm, idxTipGap=${idxGapCm.toFixed(1)}cm, thumbTipGap=${thumbGapCm.toFixed(1)}cm, idxAboveThumb=${idxAboveThumbCm.toFixed(1)}cm`,
    );
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\nPhase 6 IK & Reference suite summary: ${passed}/${results.length} passed`);
  if (passed !== results.length) {
    process.exitCode = 1;
  }
}

void main();
