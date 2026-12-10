import * as THREE from 'three';
import { VRMAnimation } from '@pixiv/three-vrm-animation';
import type { VRMExpressionPresetName } from '@pixiv/three-vrm';
import {
  sampleJsonTimelineToCanonicalTracks,
  type JsonTimeline,
} from '../jsonTimeline';
import {
  VRM_HUMAN_BONE_NAMES,
  type SourceBoneNode,
  type SourceMotion,
  type SourceMotionFormat,
  type SourceNativeScalarTrack,
  type VrmHumanBoneName,
} from './types';

/**
 * Canonical VRM 1.0 humanoid bone parent map (used when ingesting .vrma/.json clips
 * or attaching synthesized finger chains into a retargeted skeleton).
 */
export const CANONICAL_VRM_PARENT_MAP: Record<VrmHumanBoneName, VrmHumanBoneName | null> = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  upperChest: 'chest',
  neck: 'upperChest',
  head: 'neck',
  leftEye: 'head',
  rightEye: 'head',
  jaw: 'head',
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
  leftThumbMetacarpal: 'leftHand',
  leftThumbProximal: 'leftThumbMetacarpal',
  leftThumbDistal: 'leftThumbProximal',
  leftIndexProximal: 'leftHand',
  leftIndexIntermediate: 'leftIndexProximal',
  leftIndexDistal: 'leftIndexIntermediate',
  leftMiddleProximal: 'leftHand',
  leftMiddleIntermediate: 'leftMiddleProximal',
  leftMiddleDistal: 'leftMiddleIntermediate',
  leftRingProximal: 'leftHand',
  leftRingIntermediate: 'leftRingProximal',
  leftRingDistal: 'leftRingIntermediate',
  leftLittleProximal: 'leftHand',
  leftLittleIntermediate: 'leftLittleProximal',
  leftLittleDistal: 'leftLittleIntermediate',
  rightThumbMetacarpal: 'rightHand',
  rightThumbProximal: 'rightThumbMetacarpal',
  rightThumbDistal: 'rightThumbProximal',
  rightIndexProximal: 'rightHand',
  rightIndexIntermediate: 'rightIndexProximal',
  rightIndexDistal: 'rightIndexIntermediate',
  rightMiddleProximal: 'rightHand',
  rightMiddleIntermediate: 'rightMiddleProximal',
  rightMiddleDistal: 'rightMiddleIntermediate',
  rightRingProximal: 'rightHand',
  rightRingIntermediate: 'rightRingProximal',
  rightRingDistal: 'rightRingIntermediate',
  rightLittleProximal: 'rightHand',
  rightLittleIntermediate: 'rightLittleProximal',
  rightLittleDistal: 'rightLittleIntermediate',
};

/**
 * Standard T-pose local bone offsets (meters) calibrated for a 0.90 m rest hips height.
 * Used as fallback FK proportions for native `.vrma` clips (which only store restHipsPosition
 * at runtime) and scaled proportionally to `restHipsHeight` unless target VRM offsets are supplied.
 */
export const CANONICAL_VRM_REST_OFFSETS: Record<VrmHumanBoneName, [number, number, number]> = {
  hips: [0, 0.9, 0],
  spine: [0, 0.12, 0],
  chest: [0, 0.15, 0],
  upperChest: [0, 0.14, 0],
  neck: [0, 0.14, 0],
  head: [0, 0.08, 0],
  leftEye: [0.03, 0.06, 0.08],
  rightEye: [-0.03, 0.06, 0.08],
  jaw: [0, -0.03, 0.04],
  leftUpperLeg: [0.09, -0.05, 0],
  leftLowerLeg: [0, -0.4, 0],
  leftFoot: [0, -0.38, 0],
  leftToes: [0, -0.05, 0.12],
  rightUpperLeg: [-0.09, -0.05, 0],
  rightLowerLeg: [0, -0.4, 0],
  rightFoot: [0, -0.38, 0],
  rightToes: [0, -0.05, 0.12],
  leftShoulder: [0.06, 0.1, 0],
  leftUpperArm: [0.1, 0, 0],
  leftLowerArm: [0.26, 0, 0],
  leftHand: [0.24, 0, 0],
  rightShoulder: [-0.06, 0.1, 0],
  rightUpperArm: [-0.1, 0, 0],
  rightLowerArm: [-0.26, 0, 0],
  rightHand: [-0.24, 0, 0],
  leftThumbMetacarpal: [0.025, -0.01, 0.025],
  leftThumbProximal: [0.028, 0, 0.014],
  leftThumbDistal: [0.024, 0, 0.006],
  leftIndexProximal: [0.085, 0, 0.026],
  leftIndexIntermediate: [0.032, 0, 0],
  leftIndexDistal: [0.022, 0, 0],
  leftMiddleProximal: [0.09, 0, 0.006],
  leftMiddleIntermediate: [0.035, 0, 0],
  leftMiddleDistal: [0.024, 0, 0],
  leftRingProximal: [0.085, 0, -0.014],
  leftRingIntermediate: [0.032, 0, 0],
  leftRingDistal: [0.022, 0, 0],
  leftLittleProximal: [0.078, 0, -0.032],
  leftLittleIntermediate: [0.026, 0, 0],
  leftLittleDistal: [0.018, 0, 0],
  rightThumbMetacarpal: [-0.025, -0.01, 0.025],
  rightThumbProximal: [-0.028, 0, 0.014],
  rightThumbDistal: [-0.024, 0, 0.006],
  rightIndexProximal: [-0.085, 0, 0.026],
  rightIndexIntermediate: [-0.032, 0, 0],
  rightIndexDistal: [-0.022, 0, 0],
  rightMiddleProximal: [-0.09, 0, 0.006],
  rightMiddleIntermediate: [-0.035, 0, 0],
  rightMiddleDistal: [-0.024, 0, 0],
  rightRingProximal: [-0.085, 0, -0.014],
  rightRingIntermediate: [-0.032, 0, 0],
  rightRingDistal: [-0.022, 0, 0],
  rightLittleProximal: [-0.078, 0, -0.032],
  rightLittleIntermediate: [-0.026, 0, 0],
  rightLittleDistal: [-0.018, 0, 0],
};

export function findPresentParentBone(
  bone: VrmHumanBoneName,
  presentBones: ReadonlySet<VrmHumanBoneName>,
): VrmHumanBoneName | null {
  if (bone === 'hips') return null;
  let cur = CANONICAL_VRM_PARENT_MAP[bone];
  while (cur) {
    if (presentBones.has(cur)) return cur;
    cur = CANONICAL_VRM_PARENT_MAP[cur];
  }
  return presentBones.has('hips') ? 'hips' : null;
}

export function getCanonicalRestTranslation(
  bone: VrmHumanBoneName,
  parentBone: VrmHumanBoneName | null,
  restHipsHeight: number,
): [number, number, number] {
  const scale = restHipsHeight > 0.05 ? restHipsHeight / 0.9 : 1;
  if (bone === 'hips' || !parentBone) {
    return [0, restHipsHeight > 0.05 ? restHipsHeight : 0.9, 0];
  }
  // Sum skipped intermediate bone offsets up to parentBone so limb lengths remain accurate
  let x = 0;
  let y = 0;
  let z = 0;
  let cur: VrmHumanBoneName | null = bone;
  let guard = 0;
  while (cur && cur !== parentBone && guard < 16) {
    const off: [number, number, number] = CANONICAL_VRM_REST_OFFSETS[cur] ?? [0, 0, 0];
    x += off[0];
    y += off[1];
    z += off[2];
    cur = CANONICAL_VRM_PARENT_MAP[cur];
    guard++;
  }
  return [x * scale, y * scale, z * scale];
}

function buildUnifiedTimes(vrmAnim: VRMAnimation): {
  times: Float64Array;
  duration: number;
  fpsEstimate: number;
} {
  const raw: number[] = [];
  let maxTime = Number.isFinite(vrmAnim.duration) && vrmAnim.duration > 0 ? vrmAnim.duration : 0;

  // Prefer the densest rotation track or hips translation if all tracks share a grid,
  // while still capturing unique timestamps from sparse/decimated clips.
  for (const track of vrmAnim.humanoidTracks.rotation.values()) {
    const tArr = track.times;
    for (let i = 0; i < tArr.length; i++) {
      const t = tArr[i];
      if (Number.isFinite(t) && t >= 0) {
        raw.push(t);
        if (t > maxTime) maxTime = t;
      }
    }
  }
  const hipsTrack = vrmAnim.humanoidTracks.translation.get('hips');
  if (hipsTrack) {
    for (let i = 0; i < hipsTrack.times.length; i++) {
      const t = hipsTrack.times[i];
      if (Number.isFinite(t) && t >= 0) {
        raw.push(t);
        if (t > maxTime) maxTime = t;
      }
    }
  }
  for (const track of vrmAnim.expressionTracks.preset.values()) {
    for (let i = 0; i < track.times.length; i++) {
      const t = track.times[i];
      if (Number.isFinite(t) && t >= 0) {
        raw.push(t);
        if (t > maxTime) maxTime = t;
      }
    }
  }
  for (const track of vrmAnim.expressionTracks.custom.values()) {
    for (let i = 0; i < track.times.length; i++) {
      const t = track.times[i];
      if (Number.isFinite(t) && t >= 0) {
        raw.push(t);
        if (t > maxTime) maxTime = t;
      }
    }
  }

  if (raw.length === 0) {
    return {
      times: new Float64Array([0, Math.max(0.033, maxTime)]),
      duration: Math.max(0.033, maxTime),
      fpsEstimate: 30,
    };
  }

  raw.push(0);
  if (maxTime > 1e-4) raw.push(maxTime);
  raw.sort((a, b) => a - b);

  // Deduplicate timestamps within 0.5 ms
  const deduped: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (deduped.length === 0 || t - deduped[deduped.length - 1] > 5e-4) {
      deduped.push(t);
    }
  }

  // If the clip is very sparse (e.g. a 2-keyframe pose or heavily decimated JSON timeline)
  // but has duration > 0.15s, ensure at least ~30fps sampling points so smooth polish filters,
  // auto-blink, grounding, and pose tweaks have adequate temporal resolution.
  let finalTimes = deduped;
  if (maxTime > 0.15 && deduped.length < Math.min(24, Math.ceil(maxTime * 12))) {
    const step = 1 / 30;
    const dense: number[] = [...deduped];
    for (let t = 0; t < maxTime; t += step) {
      dense.push(t);
    }
    dense.push(maxTime);
    dense.sort((a, b) => a - b);
    finalTimes = [];
    for (let i = 0; i < dense.length; i++) {
      if (finalTimes.length === 0 || dense[i] - finalTimes[finalTimes.length - 1] > 5e-4) {
        finalTimes.push(dense[i]);
      }
    }
  }

  const times = new Float64Array(finalTimes);
  const duration = times.length > 0 ? Math.max(maxTime, times[times.length - 1]) : 0;

  let fpsEstimate = 30;
  if (times.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < Math.min(times.length, 120); i++) {
      const dt = times[i] - times[i - 1];
      if (dt > 1e-4) diffs.push(dt);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      const medianDt = diffs[Math.floor(diffs.length / 2)];
      if (medianDt > 1e-4) {
        fpsEstimate = Math.max(1, Math.min(240, Math.round(1 / medianDt)));
      }
    }
  }

  return { times, duration, fpsEstimate };
}

/**
 * Ingests a parsed `@pixiv/three-vrm-animation` `VRMAnimation` into the canonical
 * `SourceMotion` IR so `.vrma` clips flow through the exact same non-destructive
 * Polish Studio, Diagnostics, and `.vrma` export pipeline as `.fbx` clips.
 */
export function vrmaToSourceMotion(
  vrmAnim: VRMAnimation,
  options: {
    name: string;
    fileName: string;
    format?: SourceMotionFormat;
  },
): SourceMotion {
  const restHipsY =
    Number.isFinite(vrmAnim.restHipsPosition?.y) && Math.abs(vrmAnim.restHipsPosition.y) > 0.05
      ? Math.abs(vrmAnim.restHipsPosition.y)
      : 0.9;

  const { times, duration, fpsEstimate } = buildUnifiedTimes(vrmAnim);

  // Collect all present humanoid bones in canonical topological order
  const presentSet = new Set<VrmHumanBoneName>();
  presentSet.add('hips');
  for (const bone of vrmAnim.humanoidTracks.rotation.keys()) {
    if ((VRM_HUMAN_BONE_NAMES as readonly string[]).includes(bone)) {
      presentSet.add(bone as VrmHumanBoneName);
    }
  }
  // Ensure required structural chain bones exist if a raw VRMA omitted them (e.g. partial upper-body)
  // Note: we only mark bones actually present in the clip (plus hips) so missing-bone diagnostics stay accurate.
  const orderedBones = VRM_HUMAN_BONE_NAMES.filter((b) => presentSet.has(b));

  const nodes: Record<string, SourceBoneNode> = {};
  const orderedNodeIds: string[] = [];

  for (const bone of orderedBones) {
    const parentBone = findPresentParentBone(bone, presentSet);
    const rotTrack = vrmAnim.humanoidTracks.rotation.get(bone);
    const hipsTrack = bone === 'hips' ? vrmAnim.humanoidTracks.translation.get('hips') : undefined;

    const restLocalTranslation = getCanonicalRestTranslation(bone, parentBone, restHipsY);

    const node: SourceBoneNode = {
      id: bone,
      name: bone,
      parentId: parentBone,
      childrenIds: [],
      restLocalTranslation,
      restLocalRotationDeg: [0, 0, 0],
      preRotationDeg: [0, 0, 0],
      postRotationDeg: [0, 0, 0],
      rotationOrder: 'XYZ',
      ...(rotTrack
        ? {
            nativeQuatTrack: {
              times: Float32Array.from(rotTrack.times),
              values: Float32Array.from(rotTrack.values),
            },
          }
        : {}),
      ...(hipsTrack
        ? {
            nativePosTrack: {
              times: Float32Array.from(hipsTrack.times),
              values: Float32Array.from(hipsTrack.values),
            },
          }
        : {}),
    };

    nodes[bone] = node;
    orderedNodeIds.push(bone);
  }

  for (const bone of orderedBones) {
    const node = nodes[bone];
    if (node.parentId && nodes[node.parentId]) {
      nodes[node.parentId].childrenIds.push(bone);
    }
  }

  const sourceExpressions: Record<string, SourceNativeScalarTrack> = {};
  for (const [name, track] of vrmAnim.expressionTracks.preset.entries()) {
    sourceExpressions[name] = {
      times: Float32Array.from(track.times),
      values: Float32Array.from(track.values),
    };
  }
  for (const [name, track] of vrmAnim.expressionTracks.custom.entries()) {
    sourceExpressions[name] = {
      times: Float32Array.from(track.times),
      values: Float32Array.from(track.values),
    };
  }

  const curveCount =
    vrmAnim.humanoidTracks.rotation.size +
    (vrmAnim.humanoidTracks.translation.has('hips') ? 1 : 0) +
    Object.keys(sourceExpressions).length;

  return {
    format: options.format ?? 'vrma',
    name: options.name,
    fileName: options.fileName,
    isNativeVrm: true,
    restHipsHeight: restHipsY,
    unitScale: 1,
    coordBasisMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    times,
    duration,
    fpsEstimate,
    rootNodeIds: ['hips'],
    nodes,
    orderedNodeIds,
    hasAnimationCurves: curveCount > 0,
    curveCount,
    sourceExpressions,
    metadata: {
      sourceFormat: options.format ?? 'vrma',
      nativeVrm: true,
    },
  };
}

const VRM_EXPRESSION_PRESET_SET = new Set<string>([
  'happy',
  'angry',
  'sad',
  'relaxed',
  'surprised',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
  'blink',
  'blinkLeft',
  'blinkRight',
  'lookUp',
  'lookDown',
  'lookLeft',
  'lookRight',
  'neutral',
]);

/**
 * Ingests a `.json` timeline into the canonical `SourceMotion` IR via canonical sampled tracks.
 */
export function jsonTimelineToSourceMotion(
  timeline: JsonTimeline,
  options: { name: string; fileName: string },
): SourceMotion {
  const canonical = sampleJsonTimelineToCanonicalTracks(timeline, 0.93);
  const vrmAnim = new VRMAnimation();
  vrmAnim.duration = canonical.duration;

  for (const b of canonical.bones) {
    vrmAnim.humanoidTracks.rotation.set(
      b.bone as VrmHumanBoneName,
      new THREE.QuaternionKeyframeTrack(`${b.bone}.quaternion`, b.times, b.quaternions),
    );
  }

  if (canonical.hipsTranslation) {
    vrmAnim.humanoidTracks.translation.set(
      'hips',
      new THREE.VectorKeyframeTrack(
        'hips.position',
        canonical.hipsTranslation.times,
        canonical.hipsTranslation.positions,
      ),
    );
  }

  for (const expr of canonical.expressions) {
    const track = new THREE.NumberKeyframeTrack(expr.name, expr.times, expr.weights);
    if (VRM_EXPRESSION_PRESET_SET.has(expr.name)) {
      vrmAnim.expressionTracks.preset.set(expr.name as VRMExpressionPresetName, track);
    } else {
      vrmAnim.expressionTracks.custom.set(expr.name, track);
    }
  }

  return vrmaToSourceMotion(vrmAnim, {
    name: options.name,
    fileName: options.fileName,
    format: 'json',
  });
}
