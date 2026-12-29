import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import {
  getHandPresetCanonicalEulers,
  getMirroredBoneName,
  mirrorCanonicalEulerDeg,
  type PoseSculptPresetId,
  type VrmHumanBoneName,
} from '../core';

type BoneEulerMap = Partial<Record<VrmHumanBoneName, [number, number, number]>>;

export interface HeartRigDims {
  /** Local X offset from upperChest to leftShoulder (meters, >= 0) */
  shX: number;
  /** Local X offset from leftShoulder to leftUpperArm (meters, > 0) */
  uaX: number;
  /** Upper arm bone length leftUpperArm -> leftLowerArm (meters, > 0) */
  laX: number;
  /** Forearm bone length leftLowerArm -> leftHand (meters, > 0) */
  hdX: number;
  /** Approximate wrist-to-index-tip hand length (meters, > 0) */
  handLen: number;
}

const DEFAULT_VROID_HEART_DIMS: HeartRigDims = {
  shX: 0.04,
  uaX: 0.1,
  laX: 0.24,
  hdX: 0.24,
  handLen: 0.155,
};

function withMirroredRightArm(leftSide: BoneEulerMap): BoneEulerMap {
  const out: BoneEulerMap = {};
  for (const [bone, deg] of Object.entries(leftSide) as Array<
    [VrmHumanBoneName, [number, number, number]]
  >) {
    out[bone] = deg;
    if (bone.startsWith('left')) {
      const mirrored = getMirroredBoneName(bone);
      out[mirrored] = mirrorCanonicalEulerDeg(deg);
    }
  }
  return out;
}

/**
 * Extracts shoulder/arm/hand rest proportions from a loaded VRM's normalized humanoid rig
 * (independent of VRM 0.x vs VRM 1.0 sign conventions and independent of current pose).
 */
export function extractHeartRigDimsFromVrm(vrm?: VRM | null): HeartRigDims {
  const humanoid = vrm?.humanoid;
  if (!humanoid) return { ...DEFAULT_VROID_HEART_DIMS };

  const shNode = humanoid.getNormalizedBoneNode('leftShoulder');
  const uaNode = humanoid.getNormalizedBoneNode('leftUpperArm');
  const laNode = humanoid.getNormalizedBoneNode('leftLowerArm');
  const hdNode = humanoid.getNormalizedBoneNode('leftHand');

  const shX = shNode ? Math.min(0.12, Math.max(0, Math.abs(shNode.position.x))) : 0;
  const uaXRaw = uaNode ? Math.abs(uaNode.position.x) : DEFAULT_VROID_HEART_DIMS.uaX;
  const uaX = Math.min(0.24, Math.max(0.04, uaXRaw));
  const laX = laNode
    ? Math.min(0.45, Math.max(0.1, laNode.position.length()))
    : DEFAULT_VROID_HEART_DIMS.laX;
  const hdX = hdNode
    ? Math.min(0.42, Math.max(0.1, hdNode.position.length()))
    : DEFAULT_VROID_HEART_DIMS.hdX;

  const idxProx = humanoid.getNormalizedBoneNode('leftIndexProximal');
  const idxInt = humanoid.getNormalizedBoneNode('leftIndexIntermediate');
  const idxDist = humanoid.getNormalizedBoneNode('leftIndexDistal');
  let handLen = DEFAULT_VROID_HEART_DIMS.handLen;
  if (idxProx) {
    const palmLen = idxProx.position.length();
    const seg1 = idxInt ? idxInt.position.length() : palmLen * 0.42;
    const seg2 = idxDist ? idxDist.position.length() : seg1 * 0.68;
    const estTip = seg2 * 0.85;
    const measured = palmLen + seg1 + seg2 + estTip;
    if (Number.isFinite(measured) && measured > 0.05 && measured < 0.3) {
      handLen = measured;
    }
  }

  return { shX, uaX, laX, hdX, handLen };
}

/**
 * Solves proportion-adapted canonical VRM 1.0 arm & wrist angles for a clean,
 * non-overlapping two-hand chest heart on any VRM rig (VRoid, chibi, or realistic).
 */
export function solveAdaptiveHeartHands(dims: HeartRigDims): BoneEulerMap {
  const s = THREE.MathUtils.clamp(dims.handLen / 0.16, 0.45, 1.5);
  const fingers = getHandPresetCanonicalEulers('both', 'heart', 1);

  const deg2rad = Math.PI / 180;
  const qOf = (d: readonly [number, number, number]) =>
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(d[0] * deg2rad, d[1] * deg2rad, d[2] * deg2rad, 'XYZ'),
    );

  const shDeg: [number, number, number] = [0, -6, -4];
  const hdDeg: [number, number, number] = [10, -14, 24];

  const qSh = qOf(shDeg);
  const qHd = qOf(hdDeg);
  const qIdxP = qOf(fingers.leftIndexProximal ?? [0, -2, -20]);
  const qIdxI = qOf(fingers.leftIndexIntermediate ?? [0, 0, -46]);
  const qIdxD = qOf(fingers.leftIndexDistal ?? [0, 0, -44]);
  const qThM = qOf(fingers.leftThumbMetacarpal ?? [10, 2, -46]);
  const qThP = qOf(fingers.leftThumbProximal ?? [0, 4, -22]);
  const qThD = qOf(fingers.leftThumbDistal ?? [0, 0, -14]);

  // Precompute index tip & thumb tip offsets in leftHand's local frame (after qHd)
  const vTmp = new THREE.Vector3();
  const idxTipInHand = new THREE.Vector3(0.082 * s, 0.01 * s, 0.022 * s);
  const qAcc = new THREE.Quaternion().copy(qHd);
  idxTipInHand.applyQuaternion(qAcc);
  qAcc.multiply(qIdxP);
  idxTipInHand.add(vTmp.set(0.036 * s, 0, 0).applyQuaternion(qAcc));
  qAcc.multiply(qIdxI);
  idxTipInHand.add(vTmp.set(0.024 * s, 0, 0).applyQuaternion(qAcc));
  qAcc.multiply(qIdxD);
  idxTipInHand.add(vTmp.set(0.02 * s, 0, 0).applyQuaternion(qAcc));

  const thumbTipInHand = new THREE.Vector3(0.026 * s, -0.014 * s, 0.024 * s);
  qAcc.copy(qHd);
  thumbTipInHand.applyQuaternion(qAcc);
  qAcc.multiply(qThM);
  thumbTipInHand.add(vTmp.set(0.032 * s, 0, 0.008 * s).applyQuaternion(qAcc));
  qAcc.multiply(qThP);
  thumbTipInHand.add(vTmp.set(0.028 * s, 0, 0).applyQuaternion(qAcc));
  qAcc.multiply(qThD);
  thumbTipInHand.add(vTmp.set(0.024 * s, 0, 0).applyQuaternion(qAcc));

  const chestPos = new THREE.Vector3(0, 1.16, 0);
  const shPos = new THREE.Vector3(dims.shX, 1.37, 0);
  const uaPos = new THREE.Vector3(dims.uaX, -0.02, 0).applyQuaternion(qSh).add(shPos);

  const qUa = new THREE.Quaternion();
  const qLa = new THREE.Quaternion();
  const qForearm = new THREE.Quaternion();
  const elbowPos = new THREE.Vector3();
  const wristPos = new THREE.Vector3();
  const idxTip = new THREE.Vector3();
  const thumbTip = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  let bestErr = Infinity;
  let bestUaY = -28;
  let bestUaZ = -48;
  let bestLaY = -96;

  for (let uaY = -36; uaY <= -16; uaY += 2) {
    for (let uaZ = -60; uaZ <= -48; uaZ += 2) {
      euler.set(-6 * deg2rad, uaY * deg2rad, uaZ * deg2rad, 'XYZ');
      qUa.copy(qSh).multiply(qAcc.setFromEuler(euler));
      elbowPos.set(dims.laX, 0, 0).applyQuaternion(qUa).add(uaPos);

      for (let laY = -114; laY <= -70; laY += 2) {
        euler.set(0, laY * deg2rad, 0, 'XYZ');
        qLa.setFromEuler(euler);
        qForearm.copy(qUa).multiply(qLa);

        wristPos.set(dims.hdX, 0, 0).applyQuaternion(qForearm).add(elbowPos);
        idxTip.copy(idxTipInHand).applyQuaternion(qForearm).add(wristPos);
        thumbTip.copy(thumbTipInHand).applyQuaternion(qForearm).add(wristPos);

        // Strictly prevent hands/fingertips from crossing past centerline (x < 0)
        const crossPenalty = (idxTip.x < 0.002 ? 120 : 0) + (thumbTip.x < 0.002 ? 120 : 0);
        const targetTipX = 0.006 * s;
        const targetZ = 0.27 * s;
        const targetY = 0.05 * s;
        const err =
          crossPenalty +
          Math.pow((idxTip.x - targetTipX) * 100, 2) * 4 +
          Math.pow((thumbTip.x - targetTipX) * 100, 2) * 4 +
          Math.pow((wristPos.z - chestPos.z - targetZ) * 100, 2) * 0.4 +
          Math.pow((wristPos.y - chestPos.y - targetY) * 100, 2) * 0.5;

        if (err < bestErr) {
          bestErr = err;
          bestUaY = uaY;
          bestUaZ = uaZ;
          bestLaY = laY;
        }
      }
    }
  }

  const arms = withMirroredRightArm({
    leftShoulder: shDeg,
    leftUpperArm: [-6, bestUaY, bestUaZ],
    leftLowerArm: [0, bestLaY, 0],
    leftHand: hdDeg,
  });

  return { ...arms, ...fingers };
}

/**
 * Returns canonical VRM 1.0 normalized local bone Euler XYZ angles (degrees)
 * for built-in Pose Sculpt quick-starter poses. When a loaded `VRM` (or explicit
 * `HeartRigDims`) is supplied, `heartHands` adapts to the avatar's real shoulder
 * width, arm lengths, and hand length so fingertips meet cleanly without crossing.
 */
export interface PoseSculptFullBodyStarter {
  /** Desired hips offset relative to rest hips position as a fraction of rest hips height `[dx, dy, dz]`. */
  hipsOffsetRatio: [number, number, number];
  /** Optional subtle bone posture seed applied before PBIK settles feet onto floor. */
  seedBones: BoneEulerMap;
  /** Whether feet should stay floor-pinned while PBIK solves this starter. */
  pinFeet: boolean;
}

/**
 * Returns full-body PBIK starter geometry for physical studio stances (`stand`, `sit`,
 * `crouch`, `kneel`). Returns null for upper-body-only presets (`heartHands`, `waveRight`, etc.).
 */
export function getPoseSculptFullBodyStarter(
  preset: PoseSculptPresetId,
): PoseSculptFullBodyStarter | null {
  switch (preset) {
    case 'stand':
      return {
        hipsOffsetRatio: [0, 0, 0],
        pinFeet: true,
        seedBones: {
          hips: [0, 0, 0],
          spine: [1, 0, 0],
          chest: [-1, 0, 0],
          upperChest: [0, 0, 0],
          neck: [0, 0, 0],
          head: [0, 0, 0],
          ...withMirroredRightArm({
            leftShoulder: [0, 0, -4],
            leftUpperArm: [2, 2, -72],
            leftLowerArm: [0, -10, 0],
            leftHand: [0, 0, -4],
          }),
          ...getHandPresetCanonicalEulers('both', 'relaxed', 0.8),
        },
      };
    case 'sit':
      return {
        hipsOffsetRatio: [0, -0.42, -0.06],
        pinFeet: true,
        seedBones: {
          hips: [4, 0, 0],
          spine: [5, 0, 0],
          chest: [-3, 0, 0],
          upperChest: [-2, 0, 0],
          neck: [2, 0, 0],
          head: [-2, 0, 0],
          ...withMirroredRightArm({
            leftShoulder: [0, -2, -4],
            leftUpperArm: [10, -18, -64],
            leftLowerArm: [0, -56, 0],
            leftHand: [-12, 6, -8],
          }),
          ...getHandPresetCanonicalEulers('both', 'relaxed', 0.85),
        },
      };
    case 'crouch':
      return {
        hipsOffsetRatio: [0, -0.34, -0.03],
        pinFeet: true,
        seedBones: {
          hips: [10, 0, 0],
          spine: [12, 0, 0],
          chest: [6, 0, 0],
          upperChest: [-4, 0, 0],
          neck: [-10, 0, 0],
          head: [-8, 0, 0],
          ...withMirroredRightArm({
            leftShoulder: [0, -4, -4],
            leftUpperArm: [8, -22, -56],
            leftLowerArm: [0, -68, 0],
            leftHand: [0, 0, -6],
          }),
          ...getHandPresetCanonicalEulers('both', 'relaxed', 0.9),
        },
      };
    case 'kneel':
      return {
        hipsOffsetRatio: [0, -0.46, 0.02],
        pinFeet: true,
        seedBones: {
          hips: [3, 0, 0],
          spine: [4, 0, 0],
          chest: [-2, 0, 0],
          upperChest: [-2, 0, 0],
          neck: [0, 0, 0],
          head: [-2, 0, 0],
          ...withMirroredRightArm({
            leftShoulder: [0, -2, -4],
            leftUpperArm: [4, -10, -68],
            leftLowerArm: [0, -34, 0],
            leftHand: [-6, 4, -6],
          }),
          ...getHandPresetCanonicalEulers('both', 'relaxed', 0.75),
        },
      };
    default:
      return null;
  }
}

export function buildPoseSculptPresetBones(
  preset: PoseSculptPresetId,
  vrmOrDims?: VRM | HeartRigDims | null,
): BoneEulerMap {
  const fullBody = getPoseSculptFullBodyStarter(preset);
  if (fullBody) {
    return fullBody.seedBones;
  }

  switch (preset) {
    case 'heartHands': {
      const dims: HeartRigDims =
        vrmOrDims && 'shX' in vrmOrDims
          ? vrmOrDims
          : extractHeartRigDimsFromVrm(vrmOrDims as VRM | null | undefined);
      return solveAdaptiveHeartHands(dims);
    }
    case 'prayerHands': {
      const arms = withMirroredRightArm({
        leftShoulder: [0, -8, -4],
        leftUpperArm: [-10, -28, -56],
        leftLowerArm: [0, -104, 0],
        leftHand: [62, 12, -8],
      });
      const fingers = getHandPresetCanonicalEulers('both', 'open', 0.85);
      return { ...arms, ...fingers };
    }
    case 'talkingOpen': {
      const arms = withMirroredRightArm({
        leftShoulder: [0, -4, -3],
        leftUpperArm: [-6, -18, -58],
        leftLowerArm: [-14, -76, 12],
        leftHand: [-52, 8, -10],
      });
      const fingers = getHandPresetCanonicalEulers('both', 'open', 0.7);
      return { ...arms, ...fingers };
    }
    case 'waveRight': {
      return {
        rightShoulder: [0, 6, 8],
        rightUpperArm: [-10, 14, -22],
        rightLowerArm: [-18, 92, -36],
        rightHand: [-18, 6, 14],
        ...getHandPresetCanonicalEulers('right', 'open', 0.9),
      };
    }
    case 'tPose':
    default: {
      return {
        hips: [0, 0, 0],
        spine: [0, 0, 0],
        chest: [0, 0, 0],
        upperChest: [0, 0, 0],
        neck: [0, 0, 0],
        head: [0, 0, 0],
        leftUpperLeg: [0, 0, 0],
        leftLowerLeg: [0, 0, 0],
        leftFoot: [0, 0, 0],
        rightUpperLeg: [0, 0, 0],
        rightLowerLeg: [0, 0, 0],
        rightFoot: [0, 0, 0],
        leftShoulder: [0, 0, 0],
        leftUpperArm: [0, 0, 0],
        leftLowerArm: [0, 0, 0],
        leftHand: [0, 0, 0],
        rightShoulder: [0, 0, 0],
        rightUpperArm: [0, 0, 0],
        rightLowerArm: [0, 0, 0],
        rightHand: [0, 0, 0],
        ...getHandPresetCanonicalEulers('both', 'open', 0),
      };
    }
  }
}

