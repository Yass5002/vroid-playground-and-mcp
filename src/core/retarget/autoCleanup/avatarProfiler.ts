import * as THREE from 'three';
import type {
  AvatarBoneCapsule,
  AvatarGeometryProfile,
  RetargetedBoneNode,
  SpringBoneColliderAudit,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';

/**
 * Bone-capsule pairs used by both the Avatar Geometry Profiler (Case 4 SpringBone
 * collider audit) and Self-Collision Avoidance (Case 3).
 */
export const BODY_CAPSULE_SPECS: ReadonlyArray<{
  bone: VrmHumanBoneName;
  childBone: VrmHumanBoneName | null;
  /** Default capsule radius as a fraction of avatar height (when skinned vertex fitting is unavailable). */
  radiusRatio: number;
  minRadiusM: number;
  maxRadiusM: number;
}> = [
  { bone: 'hips', childBone: 'spine', radiusRatio: 0.088, minRadiusM: 0.06, maxRadiusM: 0.22 },
  { bone: 'spine', childBone: 'chest', radiusRatio: 0.082, minRadiusM: 0.055, maxRadiusM: 0.20 },
  { bone: 'chest', childBone: 'neck', radiusRatio: 0.084, minRadiusM: 0.055, maxRadiusM: 0.22 },
  { bone: 'upperChest', childBone: 'neck', radiusRatio: 0.080, minRadiusM: 0.05, maxRadiusM: 0.21 },
  { bone: 'head', childBone: null, radiusRatio: 0.072, minRadiusM: 0.055, maxRadiusM: 0.18 },
  { bone: 'leftUpperArm', childBone: 'leftLowerArm', radiusRatio: 0.032, minRadiusM: 0.024, maxRadiusM: 0.08 },
  { bone: 'leftLowerArm', childBone: 'leftHand', radiusRatio: 0.026, minRadiusM: 0.020, maxRadiusM: 0.065 },
  { bone: 'leftHand', childBone: null, radiusRatio: 0.024, minRadiusM: 0.018, maxRadiusM: 0.055 },
  { bone: 'rightUpperArm', childBone: 'rightLowerArm', radiusRatio: 0.032, minRadiusM: 0.024, maxRadiusM: 0.08 },
  { bone: 'rightLowerArm', childBone: 'rightHand', radiusRatio: 0.026, minRadiusM: 0.020, maxRadiusM: 0.065 },
  { bone: 'rightHand', childBone: null, radiusRatio: 0.024, minRadiusM: 0.018, maxRadiusM: 0.055 },
  { bone: 'leftUpperLeg', childBone: 'leftLowerLeg', radiusRatio: 0.050, minRadiusM: 0.036, maxRadiusM: 0.12 },
  { bone: 'leftLowerLeg', childBone: 'leftFoot', radiusRatio: 0.036, minRadiusM: 0.026, maxRadiusM: 0.09 },
  { bone: 'leftFoot', childBone: 'leftToes', radiusRatio: 0.030, minRadiusM: 0.022, maxRadiusM: 0.07 },
  { bone: 'rightUpperLeg', childBone: 'rightLowerLeg', radiusRatio: 0.050, minRadiusM: 0.036, maxRadiusM: 0.12 },
  { bone: 'rightLowerLeg', childBone: 'rightFoot', radiusRatio: 0.036, minRadiusM: 0.026, maxRadiusM: 0.09 },
  { bone: 'rightFoot', childBone: 'rightToes', radiusRatio: 0.030, minRadiusM: 0.022, maxRadiusM: 0.07 },
];

export const SPRING_BODY_COLLIDER_BONES: readonly VrmHumanBoneName[] = [
  'head',
  'chest',
  'hips',
  'leftUpperArm',
  'rightUpperArm',
  'leftUpperLeg',
  'rightUpperLeg',
  'leftLowerLeg',
  'rightLowerLeg',
] as const;

const CLOTH_MESH_PATTERN = /(skirt|dress|coat|cape|ribbon|scarf|cloth|mantle|robe|apron|frill|sleeve|hair|bangs|twintail|ponytail|tail)/i;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function pointToSegmentDistSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq, 0, 1);
  }
  const dx = px - (ax + abx * t);
  const dy = py - (ay + aby * t);
  const dz = pz - (az + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Pure skeleton-based capsule profiler used in headless tests or when a clip is
 * evaluated without an active VRM mesh.
 */
export function buildProfileFromSkeleton(
  bones: readonly RetargetedBoneNode[],
  limbScaleFactor: number,
  targetVrmHints?: TargetVrmRetargetHints | null,
): AvatarGeometryProfile {
  if (targetVrmHints?.geometryProfile) {
    return targetVrmHints.geometryProfile;
  }

  const boneMap = new Map<VrmHumanBoneName, RetargetedBoneNode>();
  for (const b of bones) boneMap.set(b.vrmBone, b);

  const restPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  for (const b of bones) {
    const hint = targetVrmHints?.restBoneTranslations?.[b.vrmBone];
    const ox = hint ? hint[0] : b.vrmBone === 'hips' ? b.restTranslation[0] : b.restTranslation[0] * limbScaleFactor;
    const oy = hint ? hint[1] : b.vrmBone === 'hips' ? b.restTranslation[1] : b.restTranslation[1] * limbScaleFactor;
    const oz = hint ? hint[2] : b.vrmBone === 'hips' ? b.restTranslation[2] : b.restTranslation[2] * limbScaleFactor;
    if (b.vrmBone === 'hips' || !b.parentVrmBone) {
      restPos.set(b.vrmBone, new THREE.Vector3(ox, oy, oz));
    } else {
      const pp = restPos.get(b.parentVrmBone) ?? new THREE.Vector3();
      restPos.set(b.vrmBone, new THREE.Vector3(pp.x + ox, pp.y + oy, pp.z + oz));
    }
  }

  const hipsPos = restPos.get('hips');
  const headPos = restPos.get('head');
  const restHipsY = hipsPos && hipsPos.y > 0.1 ? hipsPos.y : 0.9;
  const avatarHeightM = headPos && headPos.y > 0.3 ? headPos.y + restHipsY * 0.2 : restHipsY * 1.82;

  const capsules: Partial<Record<VrmHumanBoneName, AvatarBoneCapsule>> = {};
  for (const spec of BODY_CAPSULE_SPECS) {
    const pStart = restPos.get(spec.bone);
    if (!pStart) continue;
    const pChild = spec.childBone ? restPos.get(spec.childBone) : undefined;
    const r = clamp(avatarHeightM * spec.radiusRatio, spec.minRadiusM, spec.maxRadiusM);

    let endX = pStart.x;
    let endY = pStart.y;
    let endZ = pStart.z;
    if (pChild) {
      endX = pChild.x;
      endY = pChild.y;
      endZ = pChild.z;
    } else if (spec.bone === 'head') {
      endY = pStart.y + r * 0.85;
    }

    capsules[spec.bone] = {
      bone: spec.bone,
      childBone: pChild ? spec.childBone : null,
      radius: Math.round(r * 10000) / 10000,
      restStart: [pStart.x, pStart.y, pStart.z],
      restEnd: [endX, endY, endZ],
    };
  }

  const springAudit: SpringBoneColliderAudit = {
    hasSpringBones: false,
    springChainCount: 0,
    jointCount: 0,
    existingColliderCount: 0,
    hasFloorCollider: false,
    coveredBodyBones: [],
    missingBodyBones: SPRING_BODY_COLLIDER_BONES.filter((b) => Boolean(capsules[b])),
    staticClothingMeshNames: [],
  };

  return {
    restHipsY: Math.round(restHipsY * 10000) / 10000,
    avatarHeightM: Math.round(avatarHeightM * 10000) / 10000,
    capsules,
    springAudit,
  };
}

/**
 * Minimal duck-typed VRM interface so avatarProfiler stays decoupled from browser-only imports.
 */
interface ProfileableVrm {
  scene: THREE.Object3D;
  humanoid?: {
    getRawBoneNode(name: VrmHumanBoneName): THREE.Object3D | null;
    getNormalizedBoneNode(name: VrmHumanBoneName): THREE.Object3D | null;
  };
  springBoneManager?: {
    joints: Set<{
      bone: THREE.Object3D;
      child: THREE.Object3D | null;
      colliderGroups?: Array<{
        colliders: Array<{
          parent: THREE.Object3D | null;
          shape?: { constructor?: { name?: string }; normal?: THREE.Vector3; offset?: THREE.Vector3 };
        }>;
      }>;
    }>;
    colliders: Array<{
      parent: THREE.Object3D | null;
      userData?: Record<string, unknown>;
      shape?: { constructor?: { name?: string }; normal?: THREE.Vector3; offset?: THREE.Vector3 };
    }>;
  } | null;
}

/**
 * CPU-only Avatar Geometry Profiler (~3–8 ms once per VRM load).
 * Fits per-bone body capsule radii from actual skinned vertex bounds and audits
 * VRM SpringBone colliders + un-rigged static clothing meshes.
 */
export function profileVrmAvatar(vrm: ProfileableVrm): AvatarGeometryProfile {
  vrm.scene.updateMatrixWorld(true);
  const humanoid = vrm.humanoid;

  const getBoneNode = (name: VrmHumanBoneName): THREE.Object3D | null => {
    if (!humanoid) return null;
    return humanoid.getRawBoneNode(name) ?? humanoid.getNormalizedBoneNode(name) ?? null;
  };

  const boneWorldPos = new Map<VrmHumanBoneName, THREE.Vector3>();
  const boneNodeToName = new Map<THREE.Object3D, VrmHumanBoneName>();
  const tmpV = new THREE.Vector3();

  for (const spec of BODY_CAPSULE_SPECS) {
    const node = getBoneNode(spec.bone);
    if (!node) continue;
    node.getWorldPosition(tmpV);
    boneWorldPos.set(spec.bone, tmpV.clone());
    boneNodeToName.set(node, spec.bone);
  }

  const hipsPos = boneWorldPos.get('hips');
  const headPos = boneWorldPos.get('head');
  const restHipsY = hipsPos && hipsPos.y > 0.1 ? hipsPos.y : 0.9;
  const avatarHeightM =
    headPos && headPos.y > 0.3 ? headPos.y + restHipsY * 0.2 : restHipsY * 1.82;

  // Build baseline anthropometric capsules first
  const capsules: Partial<Record<VrmHumanBoneName, AvatarBoneCapsule>> = {};
  for (const spec of BODY_CAPSULE_SPECS) {
    const pStart = boneWorldPos.get(spec.bone);
    if (!pStart) continue;
    const pChild = spec.childBone ? boneWorldPos.get(spec.childBone) : undefined;
    const fallbackR = clamp(avatarHeightM * spec.radiusRatio, spec.minRadiusM, spec.maxRadiusM);
    let endX = pStart.x;
    let endY = pStart.y;
    let endZ = pStart.z;
    if (pChild) {
      endX = pChild.x;
      endY = pChild.y;
      endZ = pChild.z;
    } else if (spec.bone === 'head') {
      endY = pStart.y + fallbackR * 0.85;
    }
    capsules[spec.bone] = {
      bone: spec.bone,
      childBone: pChild ? spec.childBone : null,
      radius: Math.round(fallbackR * 10000) / 10000,
      restStart: [pStart.x, pStart.y, pStart.z],
      restEnd: [endX, endY, endZ],
    };
  }

  // Fit capsule radii from actual skinned vertex distances (sampled for < 5ms CPU budget)
  const sampleDists = new Map<VrmHumanBoneName, number[]>();
  const springBoneObjects = new Set<THREE.Object3D>();
  if (vrm.springBoneManager) {
    for (const j of vrm.springBoneManager.joints) {
      springBoneObjects.add(j.bone);
      if (j.child) springBoneObjects.add(j.child);
    }
  }

  const staticClothingSet = new Set<string>();
  const vVertex = new THREE.Vector3();

  vrm.scene.traverse((obj) => {
    const skinned = obj as THREE.SkinnedMesh;
    if (!skinned.isSkinnedMesh || !skinned.geometry || !skinned.skeleton) return;

    const meshName = skinned.name || obj.parent?.name || '';
    const skeletonBones = skinned.skeleton.bones;
    let meshHasSpringBone = false;
    for (let bi = 0; bi < skeletonBones.length; bi++) {
      if (springBoneObjects.has(skeletonBones[bi])) {
        meshHasSpringBone = true;
        break;
      }
    }
    if (!meshHasSpringBone && CLOTH_MESH_PATTERN.test(meshName)) {
      staticClothingSet.add(meshName);
    }

    const posAttr = skinned.geometry.getAttribute('position');
    const skinIdxAttr = skinned.geometry.getAttribute('skinIndex');
    const skinWtAttr = skinned.geometry.getAttribute('skinWeight');
    if (!posAttr || !skinIdxAttr || !skinWtAttr) return;

    // Map each skeleton bone index to its humanoid capsule bone (if any)
    const idxToHuman = new Array<VrmHumanBoneName | null>(skeletonBones.length).fill(null);
    for (let bi = 0; bi < skeletonBones.length; bi++) {
      const hName = boneNodeToName.get(skeletonBones[bi]);
      if (hName && capsules[hName]) idxToHuman[bi] = hName;
    }

    // Stride to inspect up to ~900 vertices per mesh
    const stride = Math.max(1, Math.floor(posAttr.count / 900));
    for (let i = 0; i < posAttr.count; i += stride) {
      const w0 = skinWtAttr.getX(i);
      const w1 = skinWtAttr.getY(i);
      const w2 = skinWtAttr.getZ(i);
      const w3 = skinWtAttr.getW(i);
      let bestSlot = 0;
      let bestW = w0;
      if (w1 > bestW) { bestW = w1; bestSlot = 1; }
      if (w2 > bestW) { bestW = w2; bestSlot = 2; }
      if (w3 > bestW) { bestW = w3; bestSlot = 3; }
      if (bestW < 0.45) continue;

      const boneIdx =
        bestSlot === 0
          ? skinIdxAttr.getX(i)
          : bestSlot === 1
            ? skinIdxAttr.getY(i)
            : bestSlot === 2
              ? skinIdxAttr.getZ(i)
              : skinIdxAttr.getW(i);
      const hName = idxToHuman[boneIdx];
      if (!hName) continue;
      const cap = capsules[hName];
      if (!cap) continue;

      vVertex.fromBufferAttribute(posAttr, i).applyMatrix4(skinned.matrixWorld);
      const dist = Math.sqrt(
        pointToSegmentDistSq(
          vVertex.x, vVertex.y, vVertex.z,
          cap.restStart[0], cap.restStart[1], cap.restStart[2],
          cap.restEnd[0], cap.restEnd[1], cap.restEnd[2],
        ),
      );
      if (dist > 0.005 && dist < avatarHeightM * 0.22) {
        let arr = sampleDists.get(hName);
        if (!arr) {
          arr = [];
          sampleDists.set(hName, arr);
        }
        arr.push(dist);
      }
    }
  });

  // Use 70th-percentile radial distance so loose coats/hair don't inflate body capsules
  for (const spec of BODY_CAPSULE_SPECS) {
    const cap = capsules[spec.bone];
    const samples = sampleDists.get(spec.bone);
    if (!cap || !samples || samples.length < 12) continue;
    samples.sort((a, b) => a - b);
    const p70 = samples[Math.floor((samples.length - 1) * 0.7)];
    const clampedR = clamp(p70 * 0.96, spec.minRadiusM, spec.maxRadiusM);
    cap.radius = Math.round(clampedR * 10000) / 10000;
  }

  // Audit existing SpringBone colliders (excluding any runtime-injected guard colliders)
  const coveredSet = new Set<VrmHumanBoneName>();
  let existingColliderCount = 0;
  let hasFloorCollider = false;
  let jointCount = 0;
  const rootBones = new Set<THREE.Object3D>();

  if (vrm.springBoneManager) {
    const joints = vrm.springBoneManager.joints;
    jointCount = joints.size;
    for (const j of joints) {
      if (!j.bone.parent || !springBoneObjects.has(j.bone.parent)) {
        rootBones.add(j.bone);
      }
    }

    for (const col of vrm.springBoneManager.colliders) {
      if (col.userData?.['__autoCleanupGuard']) continue;
      existingColliderCount++;
      const shapeName = col.shape?.constructor?.name ?? '';
      if (shapeName.includes('Plane')) {
        hasFloorCollider = true;
      }
      if (col.parent) {
        const boneName = boneNodeToName.get(col.parent);
        if (boneName) coveredSet.add(boneName);
      }
    }
  }

  const coveredBodyBones = SPRING_BODY_COLLIDER_BONES.filter((b) => coveredSet.has(b));
  const missingBodyBones = SPRING_BODY_COLLIDER_BONES.filter(
    (b) => Boolean(capsules[b]) && !coveredSet.has(b),
  );

  return {
    restHipsY: Math.round(restHipsY * 10000) / 10000,
    avatarHeightM: Math.round(avatarHeightM * 10000) / 10000,
    capsules,
    springAudit: {
      hasSpringBones: jointCount > 0,
      springChainCount: rootBones.size,
      jointCount,
      existingColliderCount,
      hasFloorCollider,
      coveredBodyBones,
      missingBodyBones,
      staticClothingMeshNames: Array.from(staticClothingSet).slice(0, 12),
    },
  };
}
