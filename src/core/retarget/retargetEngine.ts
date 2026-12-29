import * as THREE from 'three';
import { VRMAnimation } from '@pixiv/three-vrm-animation';
import type { VRMExpressionPresetName, VRMHumanBoneName } from '@pixiv/three-vrm-core';
import { encodeVrmaBinary } from '../vrmaEncoder';
import { runAutoCleanupPipeline } from './autoCleanup/pipeline';
import {
  clampQuaternionSpikes,
  smoothQuaternionTrackZeroPhase,
  smoothVec3TrackZeroPhase,
} from './denoise';
import { applyAvatarGrounding } from './grounding';
import { applyHandSynthesisToTracks, synthesizeFaceExpressions } from './handFaceSynth';
import { applyIkConstraints } from './ikSolver';
import {
  applyLoopSeamBlendToTracks,
  applyPoseKeyframesToBones,
  applyPoseTweaksToBones,
  applyTrimToMotion,
  decimateQuaternionTrack,
  decimateScalarTrack,
  decimateVec3Track,
  enforceQuaternionContinuity,
  sampleQuaternionTrackAt,
  sampleScalarTrackAt,
  sampleVec3TrackAt,
} from './postProcess';
import { mapSourceSkeleton } from './rigProfiles';
import {
  CORE_HUMANOID_BONES,
  DEFAULT_AUTO_CLEANUP_CONFIG,
  DEFAULT_CLIP_CLEANUP_CONFIG,
  DEFAULT_DENOISE_CONFIG,
  DEFAULT_FACE_CONFIG,
  DEFAULT_GROUNDING_CONFIG,
  DEFAULT_HANDS_CONFIG,
  DEFAULT_POSE_SEQUENCE_OPTIONS,
  DEFAULT_RETARGET_CONFIG,
  normalizeRetargetConfig,
  OPTIONAL_HUMANOID_BONES,
  RetargetPipelineError,
  VRM_HUMAN_BONE_NAMES,
  VRM_PRESET_EXPRESSION_NAMES,
  type BoneMappingEntry,
  type LimbRollBoneKey,
  type RetargetConfig,
  type RetargetedBoneNode,
  type RetargetedExpressionTrack,
  type RetargetedMotion,
  type RigMappingReport,
  type RotationOrderCode,
  type SourceMotion,
  type SourceScalarCurve,
  type SourceVec3Track,
  type TargetVrmRetargetHints,
  type VrmHumanBoneName,
} from './types';
import { findPresentParentBone, getCanonicalRestTranslation } from './vrmaIngest';

const DEG2RAD = Math.PI / 180;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const VRM_BONE_SET = new Set<string>(VRM_HUMAN_BONE_NAMES);
const VRM_PRESET_EXPR_SET = new Set<string>(VRM_PRESET_EXPRESSION_NAMES);

const LIMB_ROLL_AXES: Record<LimbRollBoneKey, THREE.Vector3> = {
  leftUpperArm: new THREE.Vector3(1, 0, 0),
  leftLowerArm: new THREE.Vector3(1, 0, 0),
  leftHand: new THREE.Vector3(1, 0, 0),
  rightUpperArm: new THREE.Vector3(-1, 0, 0),
  rightLowerArm: new THREE.Vector3(-1, 0, 0),
  rightHand: new THREE.Vector3(-1, 0, 0),
  leftFoot: new THREE.Vector3(0, 0, 1),
  rightFoot: new THREE.Vector3(0, 0, -1),
};

const IDEAL_T_POSE_LIMB_DIRS: Array<{
  parent: VrmHumanBoneName;
  child: VrmHumanBoneName;
  ideal: THREE.Vector3;
}> = [
  { parent: 'leftUpperArm', child: 'leftLowerArm', ideal: new THREE.Vector3(1, 0, 0) },
  { parent: 'leftLowerArm', child: 'leftHand', ideal: new THREE.Vector3(1, 0, 0) },
  { parent: 'rightUpperArm', child: 'rightLowerArm', ideal: new THREE.Vector3(-1, 0, 0) },
  { parent: 'rightLowerArm', child: 'rightHand', ideal: new THREE.Vector3(-1, 0, 0) },
  { parent: 'leftUpperLeg', child: 'leftLowerLeg', ideal: new THREE.Vector3(0, -1, 0) },
  { parent: 'rightUpperLeg', child: 'rightLowerLeg', ideal: new THREE.Vector3(0, -1, 0) },
];

/**
 * Computes an FBX extrinsic Euler rotation quaternion from degrees `[rx, ry, rz]`.
 * FBX `eEulerXYZ` applies X first, then Y, then Z in the parent/extrinsic frame:
 *   R = R_third * R_second * R_first
 * which matches SciPy's lowercase `Rotation.from_euler("xyz", deg, degrees=True)`.
 */
export function fbxExtrinsicEulerDegToQuat(
  degX: number,
  degY: number,
  degZ: number,
  order: RotationOrderCode = 'XYZ',
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const qx = new THREE.Quaternion().setFromAxisAngle(AXIS_X, degX * DEG2RAD);
  const qy = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, degY * DEG2RAD);
  const qz = new THREE.Quaternion().setFromAxisAngle(AXIS_Z, degZ * DEG2RAD);

  const byAxis: Record<'X' | 'Y' | 'Z', THREE.Quaternion> = { X: qx, Y: qy, Z: qz };
  const a0 = order[0] as 'X' | 'Y' | 'Z';
  const a1 = order[1] as 'X' | 'Y' | 'Z';
  const a2 = order[2] as 'X' | 'Y' | 'Z';

  return out.copy(byAxis[a2]).multiply(byAxis[a1]).multiply(byAxis[a0]).normalize();
}

function rotationBetweenVectors(v1: THREE.Vector3, v2: THREE.Vector3): THREE.Quaternion {
  const a = v1.clone().normalize();
  const b = v2.clone().normalize();
  const dot = Math.max(-1, Math.min(1, a.dot(b)));
  if (dot > 0.999999) return new THREE.Quaternion();
  if (dot < -0.999999) {
    const ortho = Math.abs(a.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const axis = new THREE.Vector3().crossVectors(a, ortho).normalize();
    return new THREE.Quaternion().setFromAxisAngle(axis, Math.PI);
  }
  const axis = new THREE.Vector3().crossVectors(a, b).normalize();
  const angle = Math.acos(dot);
  return new THREE.Quaternion().setFromAxisAngle(axis, angle);
}

function sampleScalarCurve(curve: SourceScalarCurve, times: Float64Array): Float64Array {
  const out = new Float64Array(times.length);
  const ct = curve.times;
  const cv = curve.values;
  const n = ct.length;
  if (n === 0) return out;
  if (n === 1) {
    out.fill(cv[0]);
    return out;
  }

  let cursor = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t <= ct[0]) {
      out[i] = cv[0];
      continue;
    }
    if (t >= ct[n - 1]) {
      out[i] = cv[n - 1];
      continue;
    }
    while (cursor < n - 2 && ct[cursor + 1] < t) {
      cursor++;
    }
    while (cursor > 0 && ct[cursor] > t) {
      cursor--;
    }
    const t0 = ct[cursor];
    const t1 = ct[cursor + 1];
    const span = t1 - t0;
    const alpha = span > 1e-9 ? (t - t0) / span : 0;
    out[i] = cv[cursor] + (cv[cursor + 1] - cv[cursor]) * alpha;
  }
  return out;
}

function evaluateVec3Track(
  track: SourceVec3Track | undefined,
  fallback: [number, number, number],
  times: Float64Array,
): [Float64Array, Float64Array, Float64Array] {
  const count = times.length;
  const defs = track?.defaultValues ?? fallback;
  const xs = track?.x ? sampleScalarCurve(track.x, times) : new Float64Array(count).fill(defs[0]);
  const ys = track?.y ? sampleScalarCurve(track.y, times) : new Float64Array(count).fill(defs[1]);
  const zs = track?.z ? sampleScalarCurve(track.z, times) : new Float64Array(count).fill(defs[2]);
  return [xs, ys, zs];
}

function computeCoordBasisQuat(m: SourceMotion['coordBasisMatrix']): THREE.Quaternion {
  const mat = new THREE.Matrix4().set(
    m[0], m[1], m[2], 0,
    m[3], m[4], m[5], 0,
    m[6], m[7], m[8], 0,
    0, 0, 0, 1,
  );
  return new THREE.Quaternion().setFromRotationMatrix(mat).normalize();
}

function buildNativeVrmMapping(motion: SourceMotion): {
  nodeIdToVrm: Map<string, VrmHumanBoneName>;
  vrmToNodeId: Map<VrmHumanBoneName, string>;
  report: RigMappingReport;
} {
  const nodeIdToVrm = new Map<string, VrmHumanBoneName>();
  const vrmToNodeId = new Map<VrmHumanBoneName, string>();
  const matched: BoneMappingEntry[] = [];
  const unmapped: Array<{ sourceNodeId: string; sourceName: string }> = [];

  for (const nodeId of motion.orderedNodeIds) {
    const node = motion.nodes[nodeId];
    if (!node) continue;
    if (VRM_BONE_SET.has(node.name)) {
      const vrmBone = node.name as VrmHumanBoneName;
      nodeIdToVrm.set(nodeId, vrmBone);
      vrmToNodeId.set(vrmBone, nodeId);
      matched.push({
        sourceNodeId: nodeId,
        sourceName: node.name,
        vrmBone,
        source: 'profile',
      });
    } else {
      unmapped.push({ sourceNodeId: nodeId, sourceName: node.name });
    }
  }

  const missingCore = CORE_HUMANOID_BONES.filter((b) => !vrmToNodeId.has(b));
  const missingOptional = OPTIONAL_HUMANOID_BONES.filter((b) => !vrmToNodeId.has(b));

  return {
    nodeIdToVrm,
    vrmToNodeId,
    report: {
      profileId: 'vrma-native',
      profileName: 'Native VRM 1.0',
      sourceBoneCount: motion.orderedNodeIds.length,
      matchedCount: matched.length,
      unmappedCount: unmapped.length,
      matched,
      unmapped,
      missingCore,
      missingOptional,
      coreValid: true,
    },
  };
}

function buildBypassRawConfig(config: RetargetConfig): RetargetConfig {
  const isSequence = config.poseKeyframeMode === 'sequence' && config.poseKeyframes.length > 0;
  return {
    ...DEFAULT_RETARGET_CONFIG,
    bypassRaw: true,
    autoCleanup: {
      ...DEFAULT_AUTO_CLEANUP_CONFIG,
      enabled: false,
      cases: { ...DEFAULT_AUTO_CLEANUP_CONFIG.cases },
    },
    boneMapOverrides: { ...config.boneMapOverrides },
    autoTPoseAlign: config.autoTPoseAlign,
    spineFoldMode: config.spineFoldMode,
    hipsScaleMode: 'auto',
    hipsScale: 1,
    rootYawDeg: 0,
    centerOriginXZ: false,
    inPlace: false,
    floorClamp: false,
    grounding: { ...DEFAULT_GROUNDING_CONFIG },
    denoise: { ...DEFAULT_DENOISE_CONFIG },
    hands: { ...DEFAULT_HANDS_CONFIG, windows: [] },
    face: { ...DEFAULT_FACE_CONFIG, expressions: [] },
    limbRollOffsetsDeg: {},
    poseTweaks: [],
    // In sequence mode, poseKeyframes ARE the raw authored animation (not a polish overlay).
    poseKeyframes: isSequence ? config.poseKeyframes : [],
    poseKeyframeMode: isSequence ? 'sequence' : 'overlay',
    poseSequence: isSequence ? { ...config.poseSequence } : { ...DEFAULT_POSE_SEQUENCE_OPTIONS },
    footPins: [],
    handTargets: [],
    cleanup: { ...DEFAULT_CLIP_CLEANUP_CONFIG },
  };
}

/**
 * Non-destructively retargets and polishes any `SourceMotion` (`.fbx`, `.vrma`, `.json`)
 * through the canonical 8-stage evaluation stack using `RetargetConfig` and optional
 * active VRM hints (missing upperChest, rest hips height, sole baseline, rest bone offsets).
 */
export function retargetSourceMotion(
  motion: SourceMotion,
  rawConfig?: Partial<RetargetConfig> | null,
  targetVrmHints?: TargetVrmRetargetHints | null,
): RetargetedMotion {
  const storedConfig = normalizeRetargetConfig(rawConfig ?? DEFAULT_RETARGET_CONFIG);
  const evalConfig = storedConfig.bypassRaw ? buildBypassRawConfig(storedConfig) : storedConfig;
  const isNativeVrm = Boolean(motion.isNativeVrm);

  const frameCount = motion.times.length;
  if (frameCount === 0) {
    throw new RetargetPipelineError('NO_ANIMATION_CURVES', 'Animation has zero keyframes.');
  }

  const warnings: string[] = [];
  let mapping: {
    nodeIdToVrm: Map<string, VrmHumanBoneName>;
    vrmToNodeId: Map<VrmHumanBoneName, string>;
    report: RigMappingReport;
  };

  if (isNativeVrm) {
    mapping = buildNativeVrmMapping(motion);
  } else {
    mapping = mapSourceSkeleton(motion, evalConfig.boneMapOverrides);
    if (!mapping.report.coreValid) {
      throw new RetargetPipelineError(
        'MISSING_CORE_BONES',
        `Missing required humanoid bones: ${mapping.report.missingCore.join(', ')}.`,
        {
          profileId: mapping.report.profileId,
          missingCore: mapping.report.missingCore,
          matchedCount: mapping.report.matchedCount,
          sourceBoneCount: mapping.report.sourceBoneCount,
        },
        'Use a humanoid skeleton with hips, spine, head, arms, and legs, or remap bones in Polish / Retarget.',
      );
    }
  }

  const hipsNodeId = mapping.vrmToNodeId.get('hips');
  if (!hipsNodeId || !motion.nodes[hipsNodeId]) {
    throw new RetargetPipelineError(
      'MISSING_CORE_BONES',
      'Could not locate a hips bone in this animation.',
      { missingCore: ['hips'] },
    );
  }

  // Stage 1: Base track extraction (Native VRM zero-drift path vs foreign FBX retargeting path)
  const boneRotationsMap = new Map<VrmHumanBoneName, Float32Array>();
  const hipsPositions = new Float32Array(frameCount * 3);
  const aPoseAlignedBones: VrmHumanBoneName[] = [];

  let sourceHipsHeight = 0.9;
  let baseHipsScale = 1.0;
  let appliedHipsScale = 1.0;
  let restHipsHeight = 0.9;
  let foldedUpperChest = false;

  const restWorldPos = new Map<string, THREE.Vector3>();
  const tmpRoll = new THREE.Quaternion();
  const tmpVrma = new THREE.Quaternion();

  if (isNativeVrm) {
    sourceHipsHeight =
      motion.restHipsHeight && motion.restHipsHeight > 0.05 ? motion.restHipsHeight : 0.9;
    if (targetVrmHints?.restHipsY != null && targetVrmHints.restHipsY > 0.05) {
      baseHipsScale = targetVrmHints.restHipsY / sourceHipsHeight;
    }
    const manualMultiplier = evalConfig.hipsScaleMode === 'manual' ? evalConfig.hipsScale : 1.0;
    appliedHipsScale = baseHipsScale * manualMultiplier;
    restHipsHeight = sourceHipsHeight * baseHipsScale;

    const hasBothChestAndUpper =
      mapping.vrmToNodeId.has('upperChest') && mapping.vrmToNodeId.has('chest');
    foldedUpperChest =
      hasBothChestAndUpper &&
      (evalConfig.spineFoldMode === 'always' ||
        (evalConfig.spineFoldMode === 'auto' && targetVrmHints?.hasUpperChest === false));

    const tmpQ = new THREE.Quaternion();
    for (const [vrmBone, nodeId] of mapping.vrmToNodeId.entries()) {
      const node = motion.nodes[nodeId];
      const quats = new Float32Array(frameCount * 4);
      const rollDeg = evalConfig.limbRollOffsetsDeg[vrmBone as LimbRollBoneKey];
      const hasRoll = typeof rollDeg === 'number' && Math.abs(rollDeg) > 1e-4;
      if (hasRoll) {
        tmpRoll.setFromAxisAngle(LIMB_ROLL_AXES[vrmBone as LimbRollBoneKey], rollDeg * DEG2RAD);
      }

      if (node.nativeQuatTrack && node.nativeQuatTrack.times.length > 0) {
        const nt = node.nativeQuatTrack.times;
        const nv = node.nativeQuatTrack.values;
        for (let f = 0; f < frameCount; f++) {
          sampleQuaternionTrackAt(nt, nv, motion.times[f], tmpQ);
          if (hasRoll) tmpQ.multiply(tmpRoll).normalize();
          const o = f * 4;
          quats[o] = tmpQ.x;
          quats[o + 1] = tmpQ.y;
          quats[o + 2] = tmpQ.z;
          quats[o + 3] = tmpQ.w;
        }
      } else {
        for (let f = 0; f < frameCount; f++) {
          tmpQ.identity();
          if (hasRoll) tmpQ.multiply(tmpRoll).normalize();
          const o = f * 4;
          quats[o] = tmpQ.x;
          quats[o + 1] = tmpQ.y;
          quats[o + 2] = tmpQ.z;
          quats[o + 3] = tmpQ.w;
        }
      }
      enforceQuaternionContinuity(quats, frameCount);
      boneRotationsMap.set(vrmBone, quats);
    }

    const hipsNode = motion.nodes[hipsNodeId];
    const tmpPos = new THREE.Vector3();
    if (hipsNode.nativePosTrack && hipsNode.nativePosTrack.times.length > 0) {
      const nt = hipsNode.nativePosTrack.times;
      const nv = hipsNode.nativePosTrack.values;
      for (let f = 0; f < frameCount; f++) {
        sampleVec3TrackAt(nt, nv, motion.times[f], tmpPos);
        const o = f * 3;
        hipsPositions[o] = tmpPos.x * appliedHipsScale;
        hipsPositions[o + 1] = tmpPos.y * appliedHipsScale;
        hipsPositions[o + 2] = tmpPos.z * appliedHipsScale;
      }
    } else {
      for (let f = 0; f < frameCount; f++) {
        const o = f * 3;
        hipsPositions[o] = 0;
        hipsPositions[o + 1] = restHipsHeight;
        hipsPositions[o + 2] = 0;
      }
    }
  } else {
    // Foreign skeletal retargeting (.fbx / .bvh)
    const coordRot = computeCoordBasisQuat(motion.coordBasisMatrix);
    const unitScale = motion.unitScale;
    const restWorldRot = new Map<string, THREE.Quaternion>();
    const restParentRot = new Map<string, THREE.Quaternion>();

    const computeRest = (
      nodeId: string,
      parentPos: THREE.Vector3,
      parentRot: THREE.Quaternion,
    ) => {
      const node = motion.nodes[nodeId];
      if (!node) return;
      const localT = new THREE.Vector3(
        node.restLocalTranslation[0] * unitScale,
        node.restLocalTranslation[1] * unitScale,
        node.restLocalTranslation[2] * unitScale,
      );
      const rPre = fbxExtrinsicEulerDegToQuat(
        node.preRotationDeg[0],
        node.preRotationDeg[1],
        node.preRotationDeg[2],
        'XYZ',
      );
      const rLcl = fbxExtrinsicEulerDegToQuat(
        node.restLocalRotationDeg[0],
        node.restLocalRotationDeg[1],
        node.restLocalRotationDeg[2],
        node.rotationOrder,
      );
      const rPostInv = fbxExtrinsicEulerDegToQuat(
        node.postRotationDeg[0],
        node.postRotationDeg[1],
        node.postRotationDeg[2],
        'XYZ',
      ).invert();

      const pos = parentPos.clone().add(localT.clone().applyQuaternion(parentRot));
      const rot = parentRot
        .clone()
        .multiply(rPre)
        .multiply(rLcl)
        .multiply(rPostInv)
        .normalize();

      restWorldPos.set(nodeId, pos.clone().applyQuaternion(coordRot));
      restWorldRot.set(nodeId, coordRot.clone().multiply(rot).normalize());
      restParentRot.set(nodeId, coordRot.clone().multiply(parentRot).normalize());

      for (const cid of node.childrenIds) {
        computeRest(cid, pos, rot);
      }
    };

    computeRest(hipsNodeId, new THREE.Vector3(0, 0, 0), new THREE.Quaternion());
    for (const nodeId of mapping.vrmToNodeId.values()) {
      if (!restWorldPos.has(nodeId)) {
        computeRest(nodeId, new THREE.Vector3(0, 0, 0), new THREE.Quaternion());
      }
    }

    const alignOffsets = new Map<VrmHumanBoneName, THREE.Quaternion>();
    if (evalConfig.autoTPoseAlign) {
      for (const pair of IDEAL_T_POSE_LIMB_DIRS) {
        const pId = mapping.vrmToNodeId.get(pair.parent);
        const cId = mapping.vrmToNodeId.get(pair.child);
        if (!pId || !cId) continue;
        const pPos = restWorldPos.get(pId);
        const cPos = restWorldPos.get(cId);
        if (!pPos || !cPos) continue;
        const actual = cPos.clone().sub(pPos);
        if (actual.length() <= 1e-4) continue;
        actual.normalize();
        const dot = Math.max(-1, Math.min(1, actual.dot(pair.ideal)));
        const angleDeg = (Math.acos(dot) * 180) / Math.PI;
        if (angleDeg > 2.0 && angleDeg < 85.0) {
          alignOffsets.set(pair.parent, rotationBetweenVectors(actual, pair.ideal));
          aPoseAlignedBones.push(pair.parent);
        }
      }
    }

    const hasBothChestAndUpper =
      mapping.vrmToNodeId.has('upperChest') && mapping.vrmToNodeId.has('chest');
    foldedUpperChest =
      hasBothChestAndUpper &&
      (evalConfig.spineFoldMode === 'always' ||
        (evalConfig.spineFoldMode === 'auto' && targetVrmHints?.hasUpperChest === false));

    const hipsRestWorld = restWorldPos.get(hipsNodeId) ?? new THREE.Vector3(0, 1, 0);
    sourceHipsHeight = hipsRestWorld.y > 0.1 ? hipsRestWorld.y : 1.0;

    if (
      targetVrmHints?.restHipsY != null &&
      targetVrmHints.restHipsY > 0.1 &&
      hipsRestWorld.y > 0.1
    ) {
      baseHipsScale = targetVrmHints.restHipsY / hipsRestWorld.y;
    }

    const manualMultiplier = evalConfig.hipsScaleMode === 'manual' ? evalConfig.hipsScale : 1.0;
    appliedHipsScale = baseHipsScale * manualMultiplier;
    restHipsHeight = sourceHipsHeight * baseHipsScale;

    const tmpAnim = new THREE.Quaternion();
    for (const [vrmBone, nodeId] of mapping.vrmToNodeId.entries()) {
      const node = motion.nodes[nodeId];
      const quats = new Float32Array(frameCount * 4);
      const wP = restParentRot.get(nodeId) ?? new THREE.Quaternion();
      const wBInv = (restWorldRot.get(nodeId) ?? new THREE.Quaternion()).clone().invert();
      const rPre = fbxExtrinsicEulerDegToQuat(
        node.preRotationDeg[0],
        node.preRotationDeg[1],
        node.preRotationDeg[2],
        'XYZ',
      );
      const rPostInv = fbxExtrinsicEulerDegToQuat(
        node.postRotationDeg[0],
        node.postRotationDeg[1],
        node.postRotationDeg[2],
        'XYZ',
      ).invert();

      const alignQ = alignOffsets.get(vrmBone);
      const rollDeg = evalConfig.limbRollOffsetsDeg[vrmBone as LimbRollBoneKey];
      const hasRoll = typeof rollDeg === 'number' && Math.abs(rollDeg) > 1e-4;
      if (hasRoll) {
        tmpRoll.setFromAxisAngle(LIMB_ROLL_AXES[vrmBone as LimbRollBoneKey], rollDeg * DEG2RAD);
      }

      if (node.rotationTrack) {
        const [xs, ys, zs] = evaluateVec3Track(
          node.rotationTrack,
          node.restLocalRotationDeg,
          motion.times,
        );

        for (let f = 0; f < frameCount; f++) {
          fbxExtrinsicEulerDegToQuat(xs[f], ys[f], zs[f], node.rotationOrder, tmpAnim);
          tmpVrma
            .copy(wP)
            .multiply(rPre)
            .multiply(tmpAnim)
            .multiply(rPostInv)
            .multiply(wBInv)
            .normalize();

          if (alignQ) tmpVrma.premultiply(alignQ).normalize();
          if (hasRoll) tmpVrma.multiply(tmpRoll).normalize();

          const o = f * 4;
          quats[o] = tmpVrma.x;
          quats[o + 1] = tmpVrma.y;
          quats[o + 2] = tmpVrma.z;
          quats[o + 3] = tmpVrma.w;
        }
      } else {
        for (let f = 0; f < frameCount; f++) {
          tmpVrma.identity();
          if (alignQ) tmpVrma.premultiply(alignQ).normalize();
          if (hasRoll) tmpVrma.multiply(tmpRoll).normalize();
          const o = f * 4;
          quats[o] = tmpVrma.x;
          quats[o + 1] = tmpVrma.y;
          quats[o + 2] = tmpVrma.z;
          quats[o + 3] = tmpVrma.w;
        }
      }

      enforceQuaternionContinuity(quats, frameCount);
      boneRotationsMap.set(vrmBone, quats);
    }

    const hipsNode = motion.nodes[hipsNodeId];
    const tmpPos = new THREE.Vector3();
    if (hipsNode.translationTrack) {
      const [tx, ty, tz] = evaluateVec3Track(
        hipsNode.translationTrack,
        hipsNode.restLocalTranslation,
        motion.times,
      );
      for (let f = 0; f < frameCount; f++) {
        tmpPos
          .set(tx[f] * unitScale, ty[f] * unitScale, tz[f] * unitScale)
          .applyQuaternion(coordRot)
          .multiplyScalar(appliedHipsScale);
        const o = f * 3;
        hipsPositions[o] = tmpPos.x;
        hipsPositions[o + 1] = tmpPos.y;
        hipsPositions[o + 2] = tmpPos.z;
      }
    } else {
      for (let f = 0; f < frameCount; f++) {
        const o = f * 3;
        hipsPositions[o] = hipsRestWorld.x * appliedHipsScale;
        hipsPositions[o + 1] = hipsRestWorld.y * appliedHipsScale;
        hipsPositions[o + 2] = hipsRestWorld.z * appliedHipsScale;
      }
    }
  }

  // Fold upperChest -> chest if active
  if (foldedUpperChest) {
    const chestQ = boneRotationsMap.get('chest');
    const ucQ = boneRotationsMap.get('upperChest');
    if (chestQ && ucQ) {
      const qChest = new THREE.Quaternion();
      const qUc = new THREE.Quaternion();
      const folded = new Float32Array(frameCount * 4);
      for (let f = 0; f < frameCount; f++) {
        const o = f * 4;
        qChest.set(chestQ[o], chestQ[o + 1], chestQ[o + 2], chestQ[o + 3]);
        qUc.set(ucQ[o], ucQ[o + 1], ucQ[o + 2], ucQ[o + 3]);
        qChest.multiply(qUc).normalize();
        folded[o] = qChest.x;
        folded[o + 1] = qChest.y;
        folded[o + 2] = qChest.z;
        folded[o + 3] = qChest.w;
      }
      enforceQuaternionContinuity(folded, frameCount);
      boneRotationsMap.set('chest', folded);
      boneRotationsMap.delete('upperChest');
    }
  }

  // Stage 2: Root Origin Centering, Root Yaw Orientation, and In-Place Lock
  if (evalConfig.centerOriginXZ && frameCount > 0) {
    const x0 = hipsPositions[0];
    const z0 = hipsPositions[2];
    for (let f = 0; f < frameCount; f++) {
      hipsPositions[f * 3] -= x0;
      hipsPositions[f * 3 + 2] -= z0;
    }
  }

  const appliedRootYawDeg = Math.abs(evalConfig.rootYawDeg) > 1e-4 ? evalConfig.rootYawDeg : 0;
  if (appliedRootYawDeg !== 0 && frameCount > 0) {
    const rad = appliedRootYawDeg * DEG2RAD;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, rad);
    const cosY = Math.cos(rad);
    const sinY = Math.sin(rad);

    const hipsQuats = boneRotationsMap.get('hips');
    if (hipsQuats) {
      const qH = new THREE.Quaternion();
      for (let f = 0; f < frameCount; f++) {
        const o = f * 4;
        qH.set(hipsQuats[o], hipsQuats[o + 1], hipsQuats[o + 2], hipsQuats[o + 3]).normalize();
        qH.premultiply(qYaw).normalize();
        hipsQuats[o] = qH.x;
        hipsQuats[o + 1] = qH.y;
        hipsQuats[o + 2] = qH.z;
        hipsQuats[o + 3] = qH.w;
      }
      enforceQuaternionContinuity(hipsQuats, frameCount);
    }

    // Rotate X/Z translation around frame-0 anchor (right-hand Y rotation: x' = x*cos + z*sin, z' = -x*sin + z*cos)
    const px = hipsPositions[0];
    const pz = hipsPositions[2];
    for (let f = 0; f < frameCount; f++) {
      const o = f * 3;
      const dx = hipsPositions[o] - px;
      const dz = hipsPositions[o + 2] - pz;
      hipsPositions[o] = px + dx * cosY + dz * sinY;
      hipsPositions[o + 2] = pz - dx * sinY + dz * cosY;
    }
  }

  if (evalConfig.inPlace && frameCount > 0) {
    const x0 = hipsPositions[0];
    const z0 = hipsPositions[2];
    for (let f = 0; f < frameCount; f++) {
      const o = f * 3;
      hipsPositions[o] = x0;
      hipsPositions[o + 2] = z0;
    }
  }

  // Convert dense times to Float32Array for polish filters
  let workingTimes: Float32Array = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    workingTimes[i] = motion.times[i];
  }

  // Stage 3: Two-Stage Quaternion Spike Clamp & Zero-Phase Velocity-Adaptive Denoise
  // Skip duplicate legacy denoise when Auto Cleanup Case 6 is actively handling denoise
  const autoCleanupOwnsDenoise = Boolean(
    evalConfig.autoCleanup.enabled &&
      !storedConfig.bypassRaw &&
      evalConfig.autoCleanup.cases.case6Denoise,
  );
  let spikesRemoved = 0;
  const denoiseApplied = Boolean(evalConfig.denoise.enabled && !autoCleanupOwnsDenoise && frameCount >= 3);
  if (denoiseApplied) {
    for (const quats of boneRotationsMap.values()) {
      spikesRemoved += clampQuaternionSpikes(
        workingTimes,
        quats,
        evalConfig.denoise.spikeThresholdDeg,
      );
      if (evalConfig.denoise.smoothStrength > 1e-3) {
        smoothQuaternionTrackZeroPhase(workingTimes, quats, evalConfig.denoise.smoothStrength);
      }
    }
    if (evalConfig.denoise.hipsSmoothStrength > 1e-3) {
      smoothVec3TrackZeroPhase(workingTimes, hipsPositions, evalConfig.denoise.hipsSmoothStrength);
    }
  }

  // Build ordered hierarchical bone list (topological: parents always precede children)
  const orderedMappedNodeIds: string[] = [];
  const collectDfs = (nodeId: string) => {
    const vrmBone = mapping.nodeIdToVrm.get(nodeId);
    if (vrmBone && !(foldedUpperChest && vrmBone === 'upperChest')) {
      orderedMappedNodeIds.push(nodeId);
    }
    const node = motion.nodes[nodeId];
    if (!node) return;
    for (const cid of node.childrenIds) {
      collectDfs(cid);
    }
  };
  collectDfs(hipsNodeId);
  for (const nodeId of mapping.vrmToNodeId.values()) {
    const vrmBone = mapping.nodeIdToVrm.get(nodeId);
    if (
      vrmBone &&
      !(foldedUpperChest && vrmBone === 'upperChest') &&
      !orderedMappedNodeIds.includes(nodeId)
    ) {
      orderedMappedNodeIds.push(nodeId);
    }
  }

  const includedNodeSet = new Set(orderedMappedNodeIds);
  const findMappedParentNodeId = (nodeId: string): string | null => {
    if (nodeId === hipsNodeId) return null;
    let cur = motion.nodes[nodeId]?.parentId ?? null;
    while (cur) {
      if (includedNodeSet.has(cur)) return cur;
      cur = motion.nodes[cur]?.parentId ?? null;
    }
    return hipsNodeId;
  };

  const boneNodesMap = new Map<VrmHumanBoneName, RetargetedBoneNode>();
  const bones: RetargetedBoneNode[] = [];
  const hipsRestWorld = restWorldPos.get(hipsNodeId) ?? new THREE.Vector3(0, sourceHipsHeight, 0);

  for (const nodeId of orderedMappedNodeIds) {
    const vrmBone = mapping.nodeIdToVrm.get(nodeId)!;
    const parentNodeId = findMappedParentNodeId(nodeId);
    const parentVrmBone = parentNodeId ? (mapping.nodeIdToVrm.get(parentNodeId) ?? null) : null;

    let restTranslation: [number, number, number];
    if (isNativeVrm) {
      const node = motion.nodes[nodeId];
      if (vrmBone === 'hips' || !parentVrmBone) {
        restTranslation = [0, restHipsHeight, 0];
      } else {
        restTranslation = [
          node.restLocalTranslation[0],
          node.restLocalTranslation[1],
          node.restLocalTranslation[2],
        ];
      }
    } else if (vrmBone === 'hips' || !parentNodeId) {
      restTranslation = [
        hipsRestWorld.x * baseHipsScale,
        hipsRestWorld.y * baseHipsScale,
        hipsRestWorld.z * baseHipsScale,
      ];
    } else {
      const worldPos = restWorldPos.get(nodeId) ?? new THREE.Vector3();
      const parentWorld = restWorldPos.get(parentNodeId) ?? new THREE.Vector3();
      const diff = worldPos.clone().sub(parentWorld);
      restTranslation = [diff.x, diff.y, diff.z];
    }

    const retargetedBone: RetargetedBoneNode = {
      vrmBone,
      parentVrmBone,
      childrenVrmBones: [],
      restTranslation,
      rotations: boneRotationsMap.get(vrmBone) ?? new Float32Array(frameCount * 4),
    };
    bones.push(retargetedBone);
    boneNodesMap.set(vrmBone, retargetedBone);
  }

  for (const b of bones) {
    if (b.parentVrmBone) {
      const parent = boneNodesMap.get(b.parentVrmBone);
      if (parent) parent.childrenVrmBones.push(b.vrmBone);
    }
  }

  const registerCreatedBones = (
    created: readonly VrmHumanBoneName[],
    rotMap: Map<VrmHumanBoneName, Float32Array>,
  ) => {
    if (created.length === 0) return;
    const presentBones = new Set<VrmHumanBoneName>(boneNodesMap.keys());
    for (const kb of created) presentBones.add(kb);
    for (const kb of created) {
      if (boneNodesMap.has(kb)) continue;
      const parentVrmBone = findPresentParentBone(kb, presentBones);
      const hintTrans = targetVrmHints?.restBoneTranslations?.[kb];
      const restTranslation: [number, number, number] = hintTrans
        ? [hintTrans[0], hintTrans[1], hintTrans[2]]
        : getCanonicalRestTranslation(kb, parentVrmBone, restHipsHeight);
      const node: RetargetedBoneNode = {
        vrmBone: kb,
        parentVrmBone,
        childrenVrmBones: [],
        restTranslation,
        rotations: rotMap.get(kb)!,
      };
      bones.push(node);
      boneNodesMap.set(kb, node);
      if (parentVrmBone) {
        const parentNode = boneNodesMap.get(parentVrmBone);
        if (parentNode && !parentNode.childrenVrmBones.includes(kb)) {
          parentNode.childrenVrmBones.push(kb);
        }
      }
    }
    for (const b of bones) {
      const updated = rotMap.get(b.vrmBone);
      if (updated) b.rotations = updated;
    }
  };

  // Stage 3.5 (Sequence mode): When Sculpt Studio keyframes ARE the authored animation,
  // synthesize all 50+ full-body bone tracks & hips deltas BEFORE Grounding, Auto-Cleanup,
  // and Analytical 2-Bone Foot-Pin IK so floor contact & Auto-Polish see the real skeleton.
  let sequencePoseKfResult: { activeCount: number; createdBones: VrmHumanBoneName[] } | null = null;
  if (evalConfig.poseKeyframeMode === 'sequence' && evalConfig.poseKeyframes.length > 0) {
    sequencePoseKfResult = applyPoseKeyframesToBones(
      workingTimes,
      boneRotationsMap,
      evalConfig.poseKeyframes,
      hipsPositions,
      'sequence',
      evalConfig.poseSequence,
    );
    registerCreatedBones(sequencePoseKfResult.createdBones, boneRotationsMap);
  }

  // Stage 4: Avatar-Aware Floor Grounding, Linear Drift Removal & Anti-Skate
  // Skip duplicate legacy grounding/anti-skate when Auto Cleanup Case 1 is actively handling floor contact
  const autoCleanupOwnsGrounding = Boolean(
    evalConfig.autoCleanup.enabled &&
      !storedConfig.bypassRaw &&
      evalConfig.autoCleanup.cases.case1FloorContact,
  );
  const groundingResult = autoCleanupOwnsGrounding
    ? { maxLiftY: 0, groundingOffsetY: 0, driftRemovedY: 0 }
    : applyAvatarGrounding(
        workingTimes,
        bones,
        boneRotationsMap,
        hipsPositions,
        baseHipsScale,
        evalConfig.grounding,
        targetVrmHints,
      );

  // Sample preserved source expressions onto dense workingTimes
  let workingExpressions = new Map<string, Float32Array>();
  if (motion.sourceExpressions) {
    for (const [exprName, track] of Object.entries(motion.sourceExpressions)) {
      if (track.times.length === 0) continue;
      const dense = new Float32Array(frameCount);
      for (let f = 0; f < frameCount; f++) {
        dense[f] = Math.max(0, Math.min(1, sampleScalarTrackAt(track.times, track.values, workingTimes[f])));
      }
      workingExpressions.set(exprName, dense);
    }
  }

  if (mapping.report.unmappedCount > 0) {
    warnings.push(`${mapping.report.unmappedCount} unmapped source bone(s) skipped.`);
  }
  if (foldedUpperChest) {
    warnings.push('Folded upperChest rotation into chest for target avatar.');
  }

  let workingHipsPositions: Float32Array = hipsPositions;
  let workingBoneRotations = new Map<VrmHumanBoneName, Float32Array>();
  for (const b of bones) {
    workingBoneRotations.set(b.vrmBone, b.rotations);
  }

  // Stage 5: Non-destructive trim (rebased to t = 0 so tweaks/windows align with timeline)
  const trimmedResult = applyTrimToMotion(
    workingTimes,
    workingHipsPositions,
    workingBoneRotations,
    evalConfig.cleanup.trimStartSec,
    evalConfig.cleanup.trimEndSec,
    workingExpressions,
  );
  workingTimes = trimmedResult.times;
  workingHipsPositions = trimmedResult.hipsPositions;
  workingBoneRotations = trimmedResult.boneRotations;
  workingExpressions = trimmedResult.expressions;
  const finalDuration = trimmedResult.duration;
  const finalFrameCount = workingTimes.length;

  // Sync trimmed dense arrays onto bone nodes before auto-cleanup
  for (const b of bones) {
    const updated = workingBoneRotations.get(b.vrmBone);
    if (updated) b.rotations = updated;
  }

  // Stage 5a: Non-destructive Automatic Animation Cleanup Pipeline on imported motion
  // Order: Case 8 → Case 6 → Case 1 → Case 7 → Case 2 → Case 3 → Case 9 → Case 5 → Floor Recheck → Case 4
  // Runs BEFORE explicit user overrides (footPins, handTargets, poseTweaks, poseKeyframes) so manual edits always win.
  const autoCleanupLimbScale =
    sourceHipsHeight > 0.05 ? restHipsHeight / sourceHipsHeight : 1.0;
  const autoCleanupResult = runAutoCleanupPipeline({
    times: workingTimes,
    bones,
    boneRotations: workingBoneRotations,
    hipsPositions: workingHipsPositions,
    expressions: workingExpressions,
    limbScaleFactor: autoCleanupLimbScale,
    sourceHipsHeight,
    restHipsHeight,
    appliedHipsScale,
    aPoseAlignedBones,
    foldedUpperChest,
    mappingReport: mapping.report,
    alreadyAppliedRootYawDeg: appliedRootYawDeg,
    config: evalConfig.autoCleanup,
    bypassRaw: storedConfig.bypassRaw,
    targetVrmHints,
    targetFloorY: evalConfig.grounding.footOffsetMm / 1000,
  });

  // Sync bone rotations after auto-cleanup passes
  for (const b of bones) {
    const updated = workingBoneRotations.get(b.vrmBone);
    if (updated) b.rotations = updated;
  }

  // Stage 5b: Analytical 2-Bone IK (Foot contact pins, airborne gravity arcs, body-relative hand targets)
  const ikResult = applyIkConstraints(
    workingTimes,
    bones,
    workingBoneRotations,
    workingHipsPositions,
    baseHipsScale,
    evalConfig.footPins,
    evalConfig.handTargets,
    targetVrmHints,
  );

  // Stage 6: Hand/Finger Preset Synthesis & Windowed Hand Overrides (including IK target hand presets)
  const effectiveHandsConfig =
    ikResult.derivedHandWindows.length > 0
      ? {
          ...evalConfig.hands,
          windows: [...evalConfig.hands.windows, ...ikResult.derivedHandWindows],
        }
      : evalConfig.hands;
  const newlySynthesizedFingers = applyHandSynthesisToTracks(
    workingTimes,
    workingBoneRotations,
    effectiveHandsConfig,
  );
  if (newlySynthesizedFingers.length > 0) {
    const presentBones = new Set<VrmHumanBoneName>(boneNodesMap.keys());
    for (const fb of newlySynthesizedFingers) presentBones.add(fb);

    for (const fb of newlySynthesizedFingers) {
      const parentVrmBone = findPresentParentBone(fb, presentBones);
      const restTranslation = getCanonicalRestTranslation(fb, parentVrmBone, restHipsHeight);
      const node: RetargetedBoneNode = {
        vrmBone: fb,
        parentVrmBone,
        childrenVrmBones: [],
        restTranslation,
        rotations: workingBoneRotations.get(fb)!,
      };
      bones.push(node);
      boneNodesMap.set(fb, node);
      if (parentVrmBone) {
        const parentNode = boneNodesMap.get(parentVrmBone);
        if (parentNode && !parentNode.childrenVrmBones.includes(fb)) {
          parentNode.childrenVrmBones.push(fb);
        }
      }
    }
  }

  // Stage 6b: Time-windowed pose tweaks (applied after hand synthesis so finger bones can also be tweaked)
  const activePoseTweaks = applyPoseTweaksToBones(
    workingTimes,
    workingBoneRotations,
    evalConfig.poseTweaks,
  );

  // Stage 6c: Stamped absolute pose keyframes in overlay mode (sequence mode already ran at Stage 3.5)
  const poseKfResult =
    sequencePoseKfResult ??
    applyPoseKeyframesToBones(
      workingTimes,
      workingBoneRotations,
      evalConfig.poseKeyframes,
      workingHipsPositions,
      evalConfig.poseKeyframeMode,
      evalConfig.poseSequence,
    );
  if (!sequencePoseKfResult && poseKfResult.createdBones.length > 0) {
    registerCreatedBones(poseKfResult.createdBones, workingBoneRotations);
  }

  // Post-Stage-6c floor-clamp safety for overlay poseKeyframes when grounding/auto-cleanup floor contact is enabled
  let postOverlayClampLiftY = 0;
  if (
    !sequencePoseKfResult &&
    poseKfResult.activeCount > 0 &&
    (evalConfig.grounding.mode !== 'off' || autoCleanupOwnsGrounding)
  ) {
    const postClamp = applyAvatarGrounding(
      workingTimes,
      bones,
      workingBoneRotations,
      workingHipsPositions,
      baseHipsScale,
      {
        mode: 'clamp',
        removeDrift: false,
        footOffsetMm: evalConfig.grounding.footOffsetMm,
        antiSkate: 0,
      },
      targetVrmHints,
    );
    postOverlayClampLiftY = postClamp.maxLiftY;
  }

  // Stage 7: Auto-Blink & Windowed Facial Expression Tracks
  workingExpressions = synthesizeFaceExpressions(
    workingTimes,
    workingExpressions,
    evalConfig.face,
    `${motion.name}:${motion.fileName}`,
  );

  // Stage 8a: Loop-seam crossfade (smoothly blends bones, hips, and expressions back to frame 0)
  const appliedLoopBlendSec = applyLoopSeamBlendToTracks(
    workingTimes,
    workingHipsPositions,
    workingBoneRotations,
    workingExpressions,
    evalConfig.cleanup.loopBlendSec,
  );

  // Sync processed dense arrays back onto bone nodes
  for (const b of bones) {
    const updated = workingBoneRotations.get(b.vrmBone);
    if (updated) b.rotations = updated;
  }

  // Stage 8b: Optional error-bounded per-track keyframe decimation (bones, hips, and expressions)
  const rawKeyframes = finalFrameCount * (bones.length + 1 + workingExpressions.size);
  let optimizedKeyframes = rawKeyframes;
  let hipsTimes: Float32Array | undefined;
  let finalHipsPositions: Float32Array = workingHipsPositions;
  const finalExpressions: RetargetedExpressionTrack[] = [];

  if (evalConfig.cleanup.decimateEnabled && finalFrameCount > 2) {
    const decHips = decimateVec3Track(
      workingTimes,
      workingHipsPositions,
      evalConfig.cleanup.decimatePositionMm / 1000,
    );
    hipsTimes = decHips.times;
    finalHipsPositions = decHips.values;

    optimizedKeyframes = decHips.times.length;
    for (const b of bones) {
      const decBone = decimateQuaternionTrack(
        workingTimes,
        b.rotations,
        evalConfig.cleanup.decimateRotationDeg,
      );
      b.times = decBone.times;
      b.rotations = decBone.values;
      optimizedKeyframes += decBone.times.length;
    }

    for (const [exprName, vals] of workingExpressions.entries()) {
      const decExpr = decimateScalarTrack(workingTimes, vals, 0.005);
      finalExpressions.push({
        name: exprName,
        times: decExpr.times,
        values: decExpr.values,
      });
      optimizedKeyframes += decExpr.times.length;
    }
  } else {
    for (const [exprName, vals] of workingExpressions.entries()) {
      finalExpressions.push({
        name: exprName,
        values: vals,
      });
    }
  }

  const reductionPercent =
    rawKeyframes > 0
      ? Math.round(((rawKeyframes - optimizedKeyframes) / rawKeyframes) * 1000) / 10
      : 0;

  return {
    name: motion.name,
    times: workingTimes,
    hipsTimes,
    duration: finalDuration,
    sourceDuration: motion.duration,
    frameCount: finalFrameCount,
    sourceHipsHeight,
    restHipsHeight,
    appliedHipsScale: Math.round(appliedHipsScale * 10000) / 10000,
    appliedRootYawDeg: appliedRootYawDeg + autoCleanupResult.autoYawAppliedDeg,
    centerOriginApplied: evalConfig.centerOriginXZ,
    foldedUpperChest,
    aPoseAlignedBones,
    groundingMode: evalConfig.grounding.mode,
    floorClampOffsetY: Math.max(
      groundingResult.maxLiftY,
      autoCleanupResult.maxLiftM,
      postOverlayClampLiftY,
    ),
    groundingOffsetY: groundingResult.groundingOffsetY,
    groundingDriftRemovedY: Math.max(
      groundingResult.driftRemovedY,
      autoCleanupResult.groundingDriftRemovedM,
    ),
    inPlaceApplied: evalConfig.inPlace,
    denoiseApplied:
      denoiseApplied ||
      autoCleanupResult.report.cases.some((c) => c.id === 'case6' && c.status === 'fixed'),
    spikesRemoved: spikesRemoved + autoCleanupResult.spikesRemoved,
    synthesizedFingerBones: newlySynthesizedFingers.length,
    expressionCount: finalExpressions.length,
    bypassRaw: storedConfig.bypassRaw,
    trimmed: trimmedResult.trimmed,
    loopBlendSec: Math.max(appliedLoopBlendSec, autoCleanupResult.loopBlendSec),
    activePoseTweaks,
    activePoseKeyframes: poseKfResult.activeCount,
    activeFootPins: ikResult.activeFootPins,
    activeHandTargets: ikResult.activeHandTargets,
    compression: {
      rawKeyframes,
      optimizedKeyframes,
      reductionPercent,
      decimated: evalConfig.cleanup.decimateEnabled && finalFrameCount > 2,
    },
    hipsPositions: finalHipsPositions,
    bones,
    expressions: finalExpressions,
    mappingReport:
      sequencePoseKfResult && bones.length > mapping.report.matchedCount
        ? {
            ...mapping.report,
            sourceBoneCount: Math.max(mapping.report.sourceBoneCount, bones.length),
            matchedCount: bones.length,
            coreValid: true,
            missingCore: [],
          }
        : mapping.report,
    config: storedConfig,
    warnings,
    autoCleanupReport: autoCleanupResult.report,
  };
}

/**
 * Converts a `RetargetedMotion` into a live in-memory `@pixiv/three-vrm-animation` `VRMAnimation`.
 * Passing this to `createVRMAnimationClip(vrmAnim, vrm)` guarantees 100% parity across
 * VRM 0.x and VRM 1.0 models and identical behavior to an exported `.vrma` file.
 */
export function retargetedMotionToVrmAnimation(retargeted: RetargetedMotion): VRMAnimation {
  const vrmAnim = new VRMAnimation();
  vrmAnim.duration = retargeted.duration;
  vrmAnim.restHipsPosition = new THREE.Vector3(0, retargeted.restHipsHeight, 0);

  const hipsTimes = retargeted.hipsTimes ?? retargeted.times;
  if (retargeted.hipsPositions.length === hipsTimes.length * 3 && hipsTimes.length > 0) {
    const hipsTrack = new THREE.VectorKeyframeTrack(
      'hips.position',
      hipsTimes.slice(),
      retargeted.hipsPositions.slice(),
    );
    vrmAnim.humanoidTracks.translation.set('hips', hipsTrack);
  }

  for (const bone of retargeted.bones) {
    const boneTimes = bone.times ?? retargeted.times;
    if (bone.rotations.length !== boneTimes.length * 4 || boneTimes.length === 0) {
      continue;
    }
    const rotTrack = new THREE.QuaternionKeyframeTrack(
      `${bone.vrmBone}.quaternion`,
      boneTimes.slice(),
      bone.rotations.slice(),
    );
    vrmAnim.humanoidTracks.rotation.set(bone.vrmBone as VRMHumanBoneName, rotTrack);
  }

  for (const expr of retargeted.expressions) {
    const exprTimes = expr.times ?? retargeted.times;
    if (expr.values.length !== exprTimes.length || exprTimes.length === 0) {
      continue;
    }
    const numTrack = new THREE.NumberKeyframeTrack(
      expr.name,
      exprTimes.slice(),
      expr.values.slice(),
    );
    if (VRM_PRESET_EXPR_SET.has(expr.name)) {
      vrmAnim.expressionTracks.preset.set(expr.name as VRMExpressionPresetName, numTrack);
    } else {
      vrmAnim.expressionTracks.custom.set(expr.name, numTrack);
    }
  }

  return vrmAnim;
}

/**
 * Bakes a `RetargetedMotion` into a spec-compliant `VRMC_vrm_animation` 1.0 `.vrma` binary.
 */
export function buildVrmaFromRetargetedMotion(
  retargeted: RetargetedMotion,
  name?: string,
): Uint8Array {
  const fallbackTimes = Array.from(retargeted.times);
  const hipsTimes = retargeted.hipsTimes ? Array.from(retargeted.hipsTimes) : fallbackTimes;
  return encodeVrmaBinary({
    name: name || retargeted.name || 'Polished Clip',
    restHipsHeight: retargeted.restHipsHeight,
    boneNodes: retargeted.bones.map((bone) => ({
      bone: bone.vrmBone,
      parentBone: bone.parentVrmBone,
      restTranslation: bone.restTranslation,
    })),
    boneRotations: retargeted.bones.map((bone) => ({
      bone: bone.vrmBone,
      times: bone.times ? Array.from(bone.times) : fallbackTimes,
      quaternions: Array.from(bone.rotations),
    })),
    hipsTranslation: {
      times: hipsTimes,
      positions: Array.from(retargeted.hipsPositions),
    },
    expressions: retargeted.expressions.map((expr) => ({
      name: expr.name,
      times: expr.times ? Array.from(expr.times) : fallbackTimes,
      weights: Array.from(expr.values),
    })),
  });
}
