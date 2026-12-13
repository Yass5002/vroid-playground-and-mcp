import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import {
  CANONICAL_BONE_MARKERS,
  getBoneMarkerId,
  VRM_HUMAN_BONE_NAMES,
  type FaceLandmarksTelemetry,
  type FootClearanceTelemetry,
  type HandPoseTelemetry,
  type HandToTargetMetric,
  type PoseBoneTelemetry,
  type PoseMarkerSummary,
  type PoseTelemetry,
  type Vec3,
} from '../core';

export interface RestSoleBaseline {
  leftFootOffsetY: number | null;
  rightFootOffsetY: number | null;
  leftToesOffsetY: number | null;
  rightToesOffsetY: number | null;
}

const KEY_TELEMETRY_BONES: readonly VRMHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'jaw',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'leftMiddleDistal',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'rightMiddleDistal',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
];

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _eulerA = new THREE.Euler(0, 0, 0, 'XYZ');
const _box = new THREE.Box3();

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function toVec3(v: THREE.Vector3): Vec3 {
  return { x: round4(v.x), y: round4(v.y), z: round4(v.z) };
}

function getBoneWorldPos(vrm: VRM, bone: VRMHumanBoneName, out: THREE.Vector3): boolean {
  const node =
    vrm.humanoid?.getRawBoneNode(bone) ?? vrm.humanoid?.getNormalizedBoneNode(bone) ?? null;
  if (!node) return false;
  node.getWorldPosition(out);
  return true;
}

function getNormalizedWorldQuat(vrm: VRM, bone: VRMHumanBoneName, out: THREE.Quaternion): boolean {
  const node =
    vrm.humanoid?.getNormalizedBoneNode(bone) ?? vrm.humanoid?.getRawBoneNode(bone) ?? null;
  if (!node) return false;
  node.getWorldQuaternion(out);
  return true;
}

/**
 * Measures the lowest world-space Y of mesh vertices around the avatar's feet/toes in rest pose
 * so auto-grounding and sole offsets are accurate even with heels or long trailing hair/capes.
 */
export function measureRestSoleMinY(vrm: VRM, avatarRoot: THREE.Object3D): number {
  avatarRoot.updateMatrixWorld(true);

  const footAnchors: THREE.Vector3[] = [];
  let minFootY = Infinity;
  let maxFootY = -Infinity;
  for (const bone of ['leftFoot', 'rightFoot', 'leftToes', 'rightToes'] as const) {
    const p = new THREE.Vector3();
    if (getBoneWorldPos(vrm, bone, p)) {
      footAnchors.push(p);
      minFootY = Math.min(minFootY, p.y);
      maxFootY = Math.max(maxFootY, p.y);
    }
  }

  let soleMinY = Infinity;
  if (footAnchors.length > 0) {
    const radiusSq = 0.22 * 0.22;
    const minBandY = minFootY - 0.25;
    const maxBandY = maxFootY + 0.04;

    avatarRoot.traverseVisible((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const posAttr = mesh.geometry?.getAttribute('position');
      if (!posAttr || posAttr.count === 0) return;

      for (let i = 0; i < posAttr.count; i++) {
        mesh.getVertexPosition(i, _vA);
        _vA.applyMatrix4(mesh.matrixWorld);
        if (_vA.y < minBandY || _vA.y > maxBandY || _vA.y >= soleMinY) continue;

        for (let k = 0; k < footAnchors.length; k++) {
          const a = footAnchors[k];
          const dx = _vA.x - a.x;
          const dz = _vA.z - a.z;
          if (dx * dx + dz * dz <= radiusSq) {
            soleMinY = _vA.y;
            break;
          }
        }
      }
    });
  }

  if (Number.isFinite(soleMinY)) {
    return soleMinY;
  }

  _box.setFromObject(avatarRoot);
  return Number.isFinite(_box.min.y) ? _box.min.y : 0;
}

/**
 * Captures the rest-pose vertical sole offsets (distance from ankle/toe bones down to the
 * avatar's lowest foot sole point) right after loading a VRM so foot-to-floor clearance
 * stays accurate across both barefoot and heeled models.
 */
export function measureRestSoleBaseline(
  vrm: VRM,
  avatarRoot: THREE.Object3D,
): RestSoleBaseline {
  avatarRoot.updateMatrixWorld(true);
  const minMeshY = measureRestSoleMinY(vrm, avatarRoot);

  const measureOffset = (bone: VRMHumanBoneName): number | null => {
    if (!getBoneWorldPos(vrm, bone, _vA)) return null;
    return Math.max(0, Math.min(0.25, _vA.y - minMeshY));
  };

  return {
    leftFootOffsetY: measureOffset('leftFoot'),
    rightFootOffsetY: measureOffset('rightFoot'),
    leftToesOffsetY: measureOffset('leftToes'),
    rightToesOffsetY: measureOffset('rightToes'),
  };
}

function computeFaceLandmarks(
  vrm: VRM,
  avatarHeight: number,
  isVrm0: boolean,
): FaceLandmarksTelemetry | null {
  const headBone = new THREE.Vector3();
  if (!getBoneWorldPos(vrm, 'head', headBone)) {
    return null;
  }

  const qHead = new THREE.Quaternion();
  if (!getNormalizedWorldQuat(vrm, 'head', qHead)) {
    qHead.identity();
  }

  // In VRM normalized space: VRM 1.0 faces +Z, VRM 0.x faces -Z locally (rotated 180 deg by rotateVRM0)
  const faceForward = new THREE.Vector3(0, 0, isVrm0 ? -1 : 1).applyQuaternion(qHead).normalize();
  const faceUp = new THREE.Vector3(0, 1, 0).applyQuaternion(qHead).normalize();
  // Avatar's anatomical right cheek (world -X when facing +Z)
  const faceRight = new THREE.Vector3(isVrm0 ? 1 : -1, 0, 0).applyQuaternion(qHead).normalize();

  const heightScale = Math.max(0.6, Math.min(1.5, avatarHeight / 1.6));
  const leftEye = new THREE.Vector3();
  const rightEye = new THREE.Vector3();
  const jawPos = new THREE.Vector3();
  const hasEyes =
    getBoneWorldPos(vrm, 'leftEye', leftEye) && getBoneWorldPos(vrm, 'rightEye', rightEye);
  const hasJaw = getBoneWorldPos(vrm, 'jaw', jawPos);

  let eyesCenter: THREE.Vector3;
  let mouth: THREE.Vector3;
  let chin: THREE.Vector3;
  let source: FaceLandmarksTelemetry['source'];

  if (hasEyes) {
    eyesCenter = leftEye.clone().add(rightEye).multiplyScalar(0.5);
    const eyeRel = eyesCenter.clone().sub(headBone);
    const eyeUp = eyeRel.dot(faceUp);
    const eyeFwd = eyeRel.dot(faceForward);
    const eyeRight = eyeRel.dot(faceRight);

    if (hasJaw) {
      mouth = jawPos
        .clone()
        .addScaledVector(faceForward, 0.048 * heightScale)
        .addScaledVector(faceUp, 0.012 * heightScale);
      chin = jawPos
        .clone()
        .addScaledVector(faceForward, 0.04 * heightScale)
        .addScaledVector(faceUp, -0.02 * heightScale);
      source = 'jaw-derived';
    } else {
      // Mouth sits ~55% of eye-to-head-pivot height below eyes and slightly proud of eye bone plane
      const mouthUp = Math.max(0.018 * heightScale, eyeUp * 0.44);
      const mouthFwd = Math.max(eyeFwd + 0.024 * heightScale, 0.085 * heightScale);
      mouth = headBone
        .clone()
        .addScaledVector(faceRight, eyeRight)
        .addScaledVector(faceUp, mouthUp)
        .addScaledVector(faceForward, mouthFwd);
      chin = headBone
        .clone()
        .addScaledVector(faceRight, eyeRight)
        .addScaledVector(faceUp, Math.max(0.004, eyeUp * 0.12))
        .addScaledVector(faceForward, Math.max(0.06 * heightScale, mouthFwd - 0.012 * heightScale));
      source = 'eyes-derived';
    }
  } else if (hasJaw) {
    eyesCenter = headBone
      .clone()
      .addScaledVector(faceUp, 0.095 * heightScale)
      .addScaledVector(faceForward, 0.068 * heightScale);
    mouth = jawPos
      .clone()
      .addScaledVector(faceForward, 0.048 * heightScale)
      .addScaledVector(faceUp, 0.012 * heightScale);
    chin = jawPos
      .clone()
      .addScaledVector(faceForward, 0.04 * heightScale)
      .addScaledVector(faceUp, -0.02 * heightScale);
    source = 'jaw-derived';
  } else {
    eyesCenter = headBone
      .clone()
      .addScaledVector(faceUp, 0.095 * heightScale)
      .addScaledVector(faceForward, 0.068 * heightScale);
    mouth = headBone
      .clone()
      .addScaledVector(faceUp, 0.042 * heightScale)
      .addScaledVector(faceForward, 0.09 * heightScale);
    chin = headBone
      .clone()
      .addScaledVector(faceUp, 0.012 * heightScale)
      .addScaledVector(faceForward, 0.078 * heightScale);
    source = 'head-estimated';
  }

  return {
    headBone: toVec3(headBone),
    eyesCenter: toVec3(eyesCenter),
    mouth: toVec3(mouth),
    chin: toVec3(chin),
    faceForward: toVec3(faceForward),
    faceUp: toVec3(faceUp),
    faceRight: toVec3(faceRight),
    source,
  };
}

function computeHandTelemetry(
  vrm: VRM,
  side: 'left' | 'right',
  isVrm0: boolean,
  face: FaceLandmarksTelemetry | null,
  cameraPosition: THREE.Vector3,
): HandPoseTelemetry | null {
  const handBone: VRMHumanBoneName = side === 'left' ? 'leftHand' : 'rightHand';
  const wrist = new THREE.Vector3();
  if (!getBoneWorldPos(vrm, handBone, wrist)) return null;

  const qHand = new THREE.Quaternion();
  if (!getNormalizedWorldQuat(vrm, handBone, qHand)) {
    qHand.identity();
  }

  // Canonical VRM normalized T-pose axes for hand bones:
  // - Palms face downward (-Y) for both hands
  // - Thumbs point forward (+Z in VRM 1.0, -Z locally in VRM 0.x before rotateVRM0)
  // - Fingers extend outward (+X for left, -X for right in VRM 1.0; negated locally in VRM 0.x)
  const sign = isVrm0 ? -1 : 1;
  const localFingerX = side === 'left' ? sign : -sign;

  const fingerDirection = new THREE.Vector3(localFingerX, 0, 0).applyQuaternion(qHand).normalize();
  const palmNormal = new THREE.Vector3(0, -1, 0).applyQuaternion(qHand).normalize();
  const thumbDirection = new THREE.Vector3(0, 0, sign).applyQuaternion(qHand).normalize();

  const midProx: VRMHumanBoneName =
    side === 'left' ? 'leftMiddleProximal' : 'rightMiddleProximal';
  const midInter: VRMHumanBoneName =
    side === 'left' ? 'leftMiddleIntermediate' : 'rightMiddleIntermediate';
  const midDist: VRMHumanBoneName =
    side === 'left' ? 'leftMiddleDistal' : 'rightMiddleDistal';

  let palmCenter: THREE.Vector3;
  if (getBoneWorldPos(vrm, midProx, _vA)) {
    palmCenter = wrist.clone().lerp(_vA, 0.55);
  } else {
    palmCenter = wrist.clone().addScaledVector(fingerDirection, 0.055);
  }

  let fingertips: THREE.Vector3;
  if (getBoneWorldPos(vrm, midDist, _vB)) {
    fingertips = _vB.clone().addScaledVector(fingerDirection, 0.022);
  } else if (getBoneWorldPos(vrm, midInter, _vB)) {
    fingertips = _vB.clone().addScaledVector(fingerDirection, 0.045);
  } else if (getBoneWorldPos(vrm, midProx, _vB)) {
    fingertips = _vB.clone().addScaledVector(fingerDirection, 0.075);
  } else {
    fingertips = wrist.clone().addScaledVector(fingerDirection, 0.14);
  }

  let toMouth: HandToTargetMetric | null = null;
  if (face) {
    const mouthVec = new THREE.Vector3(face.mouth.x, face.mouth.y, face.mouth.z);
    const fRight = new THREE.Vector3(face.faceRight.x, face.faceRight.y, face.faceRight.z);
    const fUp = new THREE.Vector3(face.faceUp.x, face.faceUp.y, face.faceUp.z);
    const fFwd = new THREE.Vector3(face.faceForward.x, face.faceForward.y, face.faceForward.z);

    const palmDelta = palmCenter.clone().sub(mouthVec);
    const tipDelta = fingertips.clone().sub(mouthVec);

    const palmToMouthDir = mouthVec.clone().sub(palmCenter);
    const palmDist = palmToMouthDir.length();
    if (palmDist > 1e-6) palmToMouthDir.divideScalar(palmDist);

    const palmFacingMouthDot = THREE.MathUtils.clamp(palmNormal.dot(palmToMouthDir), -1, 1);
    const palmFacingMouthAngleDeg = THREE.MathUtils.radToDeg(Math.acos(palmFacingMouthDot));

    const palmToCamDir = cameraPosition.clone().sub(palmCenter);
    if (palmToCamDir.lengthSq() > 1e-8) palmToCamDir.normalize();
    const palmFacingCameraDot = THREE.MathUtils.clamp(palmNormal.dot(palmToCamDir), -1, 1);
    const palmDotFaceForward = THREE.MathUtils.clamp(palmNormal.dot(fFwd), -1, 1);

    toMouth = {
      palmDistanceM: round4(palmDist),
      fingertipsDistanceM: round4(tipDelta.length()),
      palmOffsetInFaceFrame: {
        right: round4(palmDelta.dot(fRight)),
        up: round4(palmDelta.dot(fUp)),
        forward: round4(palmDelta.dot(fFwd)),
      },
      fingertipsOffsetInFaceFrame: {
        right: round4(tipDelta.dot(fRight)),
        up: round4(tipDelta.dot(fUp)),
        forward: round4(tipDelta.dot(fFwd)),
      },
      palmFacingMouthDot: round4(palmFacingMouthDot),
      palmFacingMouthAngleDeg: round2(palmFacingMouthAngleDeg),
      palmFacingCameraDot: round4(palmFacingCameraDot),
      palmDotFaceForward: round4(palmDotFaceForward),
    };
  }

  const torsoBones: readonly VRMHumanBoneName[] = ['upperChest', 'chest', 'spine'];
  const hipBones: readonly VRMHumanBoneName[] = ['hips', 'leftUpperLeg', 'rightUpperLeg'];

  let torsoClearance: number | null = null;
  let hipClearance: number | null = null;
  let nearestBone: string | null = null;
  let nearestDist = Infinity;

  for (const b of torsoBones) {
    if (!getBoneWorldPos(vrm, b, _vC)) continue;
    const d = Math.min(palmCenter.distanceTo(_vC), fingertips.distanceTo(_vC));
    if (torsoClearance === null || d < torsoClearance) torsoClearance = d;
    if (d < nearestDist) {
      nearestDist = d;
      nearestBone = b;
    }
  }
  for (const b of hipBones) {
    if (!getBoneWorldPos(vrm, b, _vC)) continue;
    const d = Math.min(palmCenter.distanceTo(_vC), fingertips.distanceTo(_vC));
    if (hipClearance === null || d < hipClearance) hipClearance = d;
    if (d < nearestDist) {
      nearestDist = d;
      nearestBone = b;
    }
  }

  return {
    wrist: toVec3(wrist),
    palmCenter: toVec3(palmCenter),
    fingertips: toVec3(fingertips),
    palmNormal: toVec3(palmNormal),
    fingerDirection: toVec3(fingerDirection),
    thumbDirection: toVec3(thumbDirection),
    toMouth,
    toBody: {
      torsoClearanceM: torsoClearance !== null ? round4(torsoClearance) : null,
      hipClearanceM: hipClearance !== null ? round4(hipClearance) : null,
      nearestBone,
      nearestDistanceM: Number.isFinite(nearestDist) ? round4(nearestDist) : null,
    },
  };
}

function computeFootClearance(vrm: VRM, baseline: RestSoleBaseline | null): FootClearanceTelemetry {
  const readY = (bone: VRMHumanBoneName): number | null =>
    getBoneWorldPos(vrm, bone, _vC) ? round4(_vC.y) : null;

  const leftFootY = readY('leftFoot');
  const rightFootY = readY('rightFoot');
  const leftToesY = readY('leftToes');
  const rightToesY = readY('rightToes');

  const rawYs = [leftFootY, rightFootY, leftToesY, rightToesY].filter(
    (v): v is number => v !== null,
  );
  const minJointY = rawYs.length > 0 ? round4(Math.min(...rawYs)) : null;

  const leftCandidates: number[] = [];
  if (leftFootY !== null) {
    leftCandidates.push(leftFootY - (baseline?.leftFootOffsetY ?? 0));
  }
  if (leftToesY !== null) {
    leftCandidates.push(leftToesY - (baseline?.leftToesOffsetY ?? 0));
  }
  const leftSoleClearanceM =
    leftCandidates.length > 0 ? round4(Math.min(...leftCandidates)) : null;

  const rightCandidates: number[] = [];
  if (rightFootY !== null) {
    rightCandidates.push(rightFootY - (baseline?.rightFootOffsetY ?? 0));
  }
  if (rightToesY !== null) {
    rightCandidates.push(rightToesY - (baseline?.rightToesOffsetY ?? 0));
  }
  const rightSoleClearanceM =
    rightCandidates.length > 0 ? round4(Math.min(...rightCandidates)) : null;

  const soleCandidates = [leftSoleClearanceM, rightSoleClearanceM].filter(
    (v): v is number => v !== null,
  );
  const minSoleClearanceM =
    soleCandidates.length > 0 ? round4(Math.min(...soleCandidates)) : null;

  return {
    leftFootY,
    rightFootY,
    leftToesY,
    rightToesY,
    minJointY,
    minSoleClearanceM,
    leftSoleClearanceM,
    rightSoleClearanceM,
  };
}

export function computePoseTelemetry(params: {
  vrm: VRM;
  modelId: string;
  modelName: string;
  vrmVersion: '0.x' | '1.0';
  avatarHeight: number;
  cameraPosition: THREE.Vector3;
  restSoleBaseline: RestSoleBaseline | null;
  activeClipId: string | null;
  activeClipName: string | null;
  timeSec: number;
  duration: number;
  includeAllBones?: boolean;
  includeRotations?: boolean;
}): PoseTelemetry {
  const { vrm, cameraPosition } = params;
  vrm.scene.updateMatrixWorld(true);

  const isVrm0 = vrm.meta?.metaVersion === '0';
  const face = computeFaceLandmarks(vrm, params.avatarHeight, isVrm0);
  const leftHand = computeHandTelemetry(vrm, 'left', isVrm0, face, cameraPosition);
  const rightHand = computeHandTelemetry(vrm, 'right', isVrm0, face, cameraPosition);
  const feet = computeFootClearance(vrm, params.restSoleBaseline);

  const targetBones: readonly string[] = params.includeAllBones
    ? VRM_HUMAN_BONE_NAMES
    : KEY_TELEMETRY_BONES;

  const bones: Record<string, PoseBoneTelemetry> = {};
  for (const name of targetBones) {
    const boneName = name as VRMHumanBoneName;
    if (!getBoneWorldPos(vrm, boneName, _vD)) continue;
    const markerId = getBoneMarkerId(boneName);
    const entry: PoseBoneTelemetry = {
      ...(markerId !== undefined ? { markerId } : {}),
      position: toVec3(_vD),
    };
    if (params.includeRotations && getNormalizedWorldQuat(vrm, boneName, _qA)) {
      _eulerA.setFromQuaternion(_qA, 'XYZ');
      entry.rotationDeg = {
        x: round2(THREE.MathUtils.radToDeg(_eulerA.x)),
        y: round2(THREE.MathUtils.radToDeg(_eulerA.y)),
        z: round2(THREE.MathUtils.radToDeg(_eulerA.z)),
      };
      const normNode = vrm.humanoid?.getNormalizedBoneNode(boneName);
      if (normNode) {
        _qA.copy(normNode.quaternion);
        if (isVrm0) {
          _qA.set(-_qA.x, _qA.y, -_qA.z, _qA.w);
        }
        _eulerA.setFromQuaternion(_qA, 'XYZ');
        entry.localRotationDeg = {
          x: round2(THREE.MathUtils.radToDeg(_eulerA.x)),
          y: round2(THREE.MathUtils.radToDeg(_eulerA.y)),
          z: round2(THREE.MathUtils.radToDeg(_eulerA.z)),
        };
      }
    }
    bones[boneName] = entry;
  }

  // Build ordered canonical marker summary matching screenshot/viewport markers 1-to-1
  const markers: PoseMarkerSummary[] = [];
  for (const def of CANONICAL_BONE_MARKERS) {
    const boneData = bones[def.bone];
    if (!boneData) continue;
    let floorClearanceM: number | undefined;
    if (def.bone === 'leftFoot' || def.bone === 'leftToes') {
      floorClearanceM = feet.leftSoleClearanceM ?? boneData.position.y;
    } else if (def.bone === 'rightFoot' || def.bone === 'rightToes') {
      floorClearanceM = feet.rightSoleClearanceM ?? boneData.position.y;
    } else if (def.bone === 'leftHand' && leftHand) {
      floorClearanceM = round4(
        Math.min(leftHand.wrist.y, leftHand.palmCenter.y, leftHand.fingertips.y),
      );
    } else if (def.bone === 'rightHand' && rightHand) {
      floorClearanceM = round4(
        Math.min(rightHand.wrist.y, rightHand.palmCenter.y, rightHand.fingertips.y),
      );
    } else {
      floorClearanceM = boneData.position.y;
    }
    const clipped = floorClearanceM < -0.002;
    markers.push({
      id: def.id,
      bone: def.bone,
      label: def.shortLabel,
      position: boneData.position,
      floorClearanceM,
      ...(clipped ? { clipped: true } : {}),
    });
  }

  const activeExpressions: Record<string, number> = {};
  const exprMgr = vrm.expressionManager;
  if (exprMgr) {
    for (const expr of exprMgr.expressions) {
      const val = exprMgr.getValue(expr.expressionName);
      if (typeof val === 'number' && val > 0.001) {
        activeExpressions[expr.expressionName] = round4(val);
      }
    }
  }

  return {
    modelId: params.modelId,
    modelName: params.modelName,
    vrmVersion: params.vrmVersion,
    activeClipId: params.activeClipId,
    activeClipName: params.activeClipName,
    timeSec: round4(params.timeSec),
    duration: round4(params.duration),
    face,
    hands: {
      left: leftHand,
      right: rightHand,
    },
    feet,
    bones,
    markers,
    activeExpressions,
  };
}
