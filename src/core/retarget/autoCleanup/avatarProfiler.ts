import * as THREE from 'three';
import type {
  AvatarBoneCapsule,
  AvatarFootHullPoint,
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
  /** Default anatomical inner-body capsule radius as a fraction of avatar height. */
  radiusRatio: number;
  minRadiusM: number;
  maxRadiusM: number;
}> = [
  { bone: 'hips', childBone: 'spine', radiusRatio: 0.068, minRadiusM: 0.048, maxRadiusM: 0.14 },
  { bone: 'spine', childBone: 'chest', radiusRatio: 0.064, minRadiusM: 0.045, maxRadiusM: 0.135 },
  { bone: 'chest', childBone: 'neck', radiusRatio: 0.068, minRadiusM: 0.048, maxRadiusM: 0.145 },
  { bone: 'upperChest', childBone: 'neck', radiusRatio: 0.066, minRadiusM: 0.045, maxRadiusM: 0.14 },
  { bone: 'head', childBone: null, radiusRatio: 0.065, minRadiusM: 0.05, maxRadiusM: 0.14 },
  { bone: 'leftUpperArm', childBone: 'leftLowerArm', radiusRatio: 0.028, minRadiusM: 0.02, maxRadiusM: 0.055 },
  { bone: 'leftLowerArm', childBone: 'leftHand', radiusRatio: 0.023, minRadiusM: 0.017, maxRadiusM: 0.045 },
  { bone: 'leftHand', childBone: null, radiusRatio: 0.022, minRadiusM: 0.016, maxRadiusM: 0.042 },
  { bone: 'rightUpperArm', childBone: 'rightLowerArm', radiusRatio: 0.028, minRadiusM: 0.02, maxRadiusM: 0.055 },
  { bone: 'rightLowerArm', childBone: 'rightHand', radiusRatio: 0.023, minRadiusM: 0.017, maxRadiusM: 0.045 },
  { bone: 'rightHand', childBone: null, radiusRatio: 0.022, minRadiusM: 0.016, maxRadiusM: 0.042 },
  { bone: 'leftUpperLeg', childBone: 'leftLowerLeg', radiusRatio: 0.040, minRadiusM: 0.028, maxRadiusM: 0.085 },
  { bone: 'leftLowerLeg', childBone: 'leftFoot', radiusRatio: 0.030, minRadiusM: 0.022, maxRadiusM: 0.065 },
  { bone: 'leftFoot', childBone: 'leftToes', radiusRatio: 0.026, minRadiusM: 0.018, maxRadiusM: 0.055 },
  { bone: 'rightUpperLeg', childBone: 'rightLowerLeg', radiusRatio: 0.040, minRadiusM: 0.028, maxRadiusM: 0.085 },
  { bone: 'rightLowerLeg', childBone: 'rightFoot', radiusRatio: 0.030, minRadiusM: 0.022, maxRadiusM: 0.065 },
  { bone: 'rightFoot', childBone: 'rightToes', radiusRatio: 0.026, minRadiusM: 0.018, maxRadiusM: 0.055 },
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

function tokenizeMeshName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .toLowerCase();
}

const CLOTH_MESH_PATTERN =
  /\b(skirt|dress|coat|cape|ribbon|scarf|cloth|mantle|robe|apron|frill|sleeve|hair|bangs|twintail|ponytail|tail)\b/i;

/** Loose garments, footwear, and accessories excluded from anatomical inner-body capsule fitting. */
const LOOSE_GARMENT_PATTERN =
  /\b(skirt|dress|coat|cape|ribbon|scarf|cloth|mantle|robe|apron|frill|sleeve|hair|bangs|twintail|ponytail|tail|pants?|trousers?|pajamas?|lounge|loungepants|hoodie|jacket|shirt|tee|top|sweater|gown|garment|shoes?|clogs?|crocs?|boots?|sneakers?|footwear|ears?|catears|wings?|hat|accessory|bag)\b/i;

/** Non-foot meshes excluded from sole contact hull extraction (never excludes Footwear/Shoes/Crocs/Body!). */
const NON_FOOT_MESH_PATTERN =
  /\b(hair|head|ears?|catears|tail|cattail|pants?|trousers?|pajamas?|lounge|loungepants|skirt|dress|coat|cape|shirt|top|hoodie|underwear)\b/i;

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
 * Ensures paired bilateral body capsules (thighs, shins) can never exceed 42% of their
 * rest-pose inter-bone separation so standing/idle poses never falsely self-collide.
 */
function enforceBilateralRestClearance(
  capsules: Partial<Record<VrmHumanBoneName, AvatarBoneCapsule>>,
): void {
  const pairs: Array<[VrmHumanBoneName, VrmHumanBoneName]> = [
    ['leftUpperLeg', 'rightUpperLeg'],
    ['leftLowerLeg', 'rightLowerLeg'],
  ];
  for (const [aName, bName] of pairs) {
    const a = capsules[aName];
    const b = capsules[bName];
    if (!a || !b) continue;
    const midAx = 0.5 * (a.restStart[0] + a.restEnd[0]);
    const midAz = 0.5 * (a.restStart[2] + a.restEnd[2]);
    const midBx = 0.5 * (b.restStart[0] + b.restEnd[0]);
    const midBz = 0.5 * (b.restStart[2] + b.restEnd[2]);
    const sep = Math.hypot(midAx - midBx, midAz - midBz);
    if (sep > 0.03) {
      const maxR = Math.max(0.02, sep * 0.42);
      if (a.radius > maxR) a.radius = Math.round(maxR * 10000) / 10000;
      if (b.radius > maxR) b.radius = Math.round(maxR * 10000) / 10000;
    }
  }
}

/**
 * Builds a default anthropometric 5-point foot contact hull in canonical VRM 1.0 bone-local space
 * when actual skinned foot mesh geometry is unavailable (e.g. headless mode).
 */
export function buildFallbackFootHull(
  side: 'left' | 'right',
  soleOffsetFoot: number,
  soleOffsetToes: number | null,
  hasToes: boolean,
  restHipsY: number,
): AvatarFootHullPoint[] {
  const scale = clamp(restHipsY / 0.9, 0.55, 1.45);
  const footBone = side === 'left' ? 'leftFoot' : 'rightFoot';
  const toesBone = side === 'left' ? 'leftToes' : 'rightToes';
  const sOff = Math.max(0.02, Math.min(0.18, soleOffsetFoot));
  const halfW = 0.038 * scale;
  const heelBack = -0.055 * scale;
  const ballFwd = 0.105 * scale;
  const toeFwd = 0.155 * scale;

  const pts: AvatarFootHullPoint[] = [
    { bone: footBone, localPos: [0, -sOff, heelBack] },
    { bone: footBone, localPos: [-halfW, -sOff, 0] },
    { bone: footBone, localPos: [halfW, -sOff, 0] },
  ];
  if (hasToes && soleOffsetToes !== null) {
    const tOff = Math.max(0.005, Math.min(0.12, soleOffsetToes));
    pts.push(
      { bone: toesBone, localPos: [-halfW * 0.9, -tOff, 0] },
      { bone: toesBone, localPos: [halfW * 0.9, -tOff, 0] },
      { bone: toesBone, localPos: [0, -tOff, 0.05 * scale] },
    );
  } else {
    pts.push(
      { bone: footBone, localPos: [-halfW * 0.9, -sOff, ballFwd] },
      { bone: footBone, localPos: [halfW * 0.9, -sOff, ballFwd] },
      { bone: footBone, localPos: [0, -sOff, toeFwd] },
    );
  }
  return pts;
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
  enforceBilateralRestClearance(capsules);

  const lFootOff = targetVrmHints?.restSoleBaseline?.leftFootOffset ?? Math.max(0.02, restPos.get('leftFoot')?.y ?? 0.08);
  const rFootOff = targetVrmHints?.restSoleBaseline?.rightFootOffset ?? Math.max(0.02, restPos.get('rightFoot')?.y ?? 0.08);
  const lToesOff = boneMap.has('leftToes')
    ? (targetVrmHints?.restSoleBaseline?.leftToesOffset ?? Math.max(0.01, restPos.get('leftToes')?.y ?? 0.02))
    : null;
  const rToesOff = boneMap.has('rightToes')
    ? (targetVrmHints?.restSoleBaseline?.rightToesOffset ?? Math.max(0.01, restPos.get('rightToes')?.y ?? 0.02))
    : null;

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
    footHull: {
      left: buildFallbackFootHull('left', lFootOff, lToesOff, boneMap.has('leftToes'), restHipsY),
      right: buildFallbackFootHull('right', rFootOff, rToesOff, boneMap.has('rightToes'), restHipsY),
    },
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

interface FootVertCand {
  bone: 'leftFoot' | 'leftToes' | 'rightFoot' | 'rightToes';
  wx: number;
  wy: number;
  wz: number;
  lx: number;
  ly: number;
  lz: number;
}

/**
 * Selects compact, extreme oriented foot sole hull points (4×4 XZ bottom grid + extreme heel/toe/rim)
 * so rigid-body rotation of pitched shoes/Crocs/heels/bare-feet is exact to ~1 mm in offline FK.
 */
function selectOrientedFootHull(cands: FootVertCand[], gridN = 4): AvatarFootHullPoint[] {
  if (cands.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (c.wx < minX) minX = c.wx;
    if (c.wx > maxX) maxX = c.wx;
    if (c.wz < minZ) minZ = c.wz;
    if (c.wz > maxZ) maxZ = c.wz;
    if (c.wy < minY) minY = c.wy;
  }

  // Keep vertices within 5.5 cm of the shoe/foot bottom so ankle cuffs & pant hems are excluded
  const yCutoff = minY + 0.055;
  const spanX = Math.max(1e-4, maxX - minX);
  const spanZ = Math.max(1e-4, maxZ - minZ);
  const best = new Map<number, FootVertCand>();
  let frontMost: FootVertCand | null = null;
  let backMost: FootVertCand | null = null;
  let lowest: FootVertCand | null = null;

  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (c.wy > yCutoff) continue;
    if (!lowest || c.wy < lowest.wy) lowest = c;
    if (!frontMost || c.wz > frontMost.wz) frontMost = c;
    if (!backMost || c.wz < backMost.wz) backMost = c;

    const gx = Math.min(gridN - 1, Math.max(0, Math.floor(((c.wx - minX) / spanX) * gridN)));
    const gz = Math.min(gridN - 1, Math.max(0, Math.floor(((c.wz - minZ) / spanZ) * gridN)));
    const key = gx * gridN + gz;
    const cur = best.get(key);
    if (!cur || c.wy < cur.wy) best.set(key, c);
  }

  const chosen = new Set<FootVertCand>(best.values());
  if (lowest) chosen.add(lowest);
  if (frontMost) chosen.add(frontMost);
  if (backMost) chosen.add(backMost);

  const out: AvatarFootHullPoint[] = [];
  for (const c of chosen) {
    out.push({
      bone: c.bone,
      localPos: [
        Math.round(c.lx * 10000) / 10000,
        Math.round(c.ly * 10000) / 10000,
        Math.round(c.lz * 10000) / 10000,
      ],
    });
  }
  return out;
}

/**
 * CPU-only Avatar Geometry Profiler (~5–10 ms once per VRM load).
 * Fits anatomical inner-body capsule radii (excluding baggy garments), extracts exact
 * bone-local oriented foot sole contact hulls (Crocs, heels, boots, bare feet), and audits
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

  const allProfileBones: VrmHumanBoneName[] = [
    ...BODY_CAPSULE_SPECS.map((s) => s.bone),
    'leftToes',
    'rightToes',
  ];
  for (const bName of allProfileBones) {
    const node = getBoneNode(bName);
    if (!node) continue;
    node.getWorldPosition(tmpV);
    boneWorldPos.set(bName, tmpV.clone());
    boneNodeToName.set(node, bName);
  }

  const hipsPos = boneWorldPos.get('hips');
  const headPos = boneWorldPos.get('head');
  const restHipsY = hipsPos && hipsPos.y > 0.1 ? hipsPos.y : 0.9;
  const avatarHeightM =
    headPos && headPos.y > 0.3 ? headPos.y + restHipsY * 0.2 : restHipsY * 1.82;

  // Build baseline anthropometric inner-body capsules first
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

  const bodySampleDists = new Map<VrmHumanBoneName, number[]>();
  const allSampleDists = new Map<VrmHumanBoneName, number[]>();
  const leftFootCands: FootVertCand[] = [];
  const rightFootCands: FootVertCand[] = [];
  const leftFootSpatialFallback: FootVertCand[] = [];
  const rightFootSpatialFallback: FootVertCand[] = [];

  const lFootPos = boneWorldPos.get('leftFoot') ?? null;
  const lToesPos = boneWorldPos.get('leftToes') ?? null;
  const rFootPos = boneWorldPos.get('rightFoot') ?? null;
  const rToesPos = boneWorldPos.get('rightToes') ?? null;
  const maxFootY = Math.max(
    lFootPos?.y ?? 0,
    lToesPos?.y ?? 0,
    rFootPos?.y ?? 0,
    rToesPos?.y ?? 0,
  );
  const footBandY = maxFootY > 0.01 ? maxFootY + 0.03 : 0.16;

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
    const meshTokens = tokenizeMeshName(meshName);
    const isLooseGarment = LOOSE_GARMENT_PATTERN.test(meshTokens);
    const skeletonBones = skinned.skeleton.bones;
    let meshHasSpringBone = false;
    for (let bi = 0; bi < skeletonBones.length; bi++) {
      if (springBoneObjects.has(skeletonBones[bi])) {
        meshHasSpringBone = true;
        break;
      }
    }
    if (!meshHasSpringBone && CLOTH_MESH_PATTERN.test(meshTokens)) {
      staticClothingSet.add(meshName);
    }

    const posAttr = skinned.geometry.getAttribute('position');
    const skinIdxAttr = skinned.geometry.getAttribute('skinIndex');
    const skinWtAttr = skinned.geometry.getAttribute('skinWeight');
    if (!posAttr || !skinIdxAttr || !skinWtAttr) return;

    const idxToHuman = new Array<VrmHumanBoneName | null>(skeletonBones.length).fill(null);
    for (let bi = 0; bi < skeletonBones.length; bi++) {
      const hName = boneNodeToName.get(skeletonBones[bi]);
      if (hName) idxToHuman[bi] = hName;
    }

    // 1. Sample vertices for anatomical inner-body capsule fitting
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

      vVertex.fromBufferAttribute(posAttr, i);
      skinned.applyBoneTransform(i, vVertex);
      vVertex.applyMatrix4(skinned.matrixWorld);

      const dist = Math.sqrt(
        pointToSegmentDistSq(
          vVertex.x, vVertex.y, vVertex.z,
          cap.restStart[0], cap.restStart[1], cap.restStart[2],
          cap.restEnd[0], cap.restEnd[1], cap.restEnd[2],
        ),
      );
      if (dist > 0.005 && dist < avatarHeightM * 0.16) {
        let allArr = allSampleDists.get(hName);
        if (!allArr) {
          allArr = [];
          allSampleDists.set(hName, allArr);
        }
        allArr.push(dist);

        if (!isLooseGarment) {
          let bArr = bodySampleDists.get(hName);
          if (!bArr) {
            bArr = [];
            bodySampleDists.set(hName, bArr);
          }
          bArr.push(dist);
        }
      }
    }

    // 2. Extract exact rest-pose foot sole vertices (including shoes/Crocs/heels/bare feet)
    // Uses word-tokenized matching so "Footwear_Clogs" is NEVER mistaken for "ear"
    const isFootMeshCandidate = !NON_FOOT_MESH_PATTERN.test(meshTokens);
    if (!isFootMeshCandidate) return;

    const footStride = Math.max(1, Math.floor(posAttr.count / 6000));
    for (let i = 0; i < posAttr.count; i += footStride) {
      let lFootW = 0;
      let lToesW = 0;
      let rFootW = 0;
      let rToesW = 0;
      for (let slot = 0; slot < 4; slot++) {
        const w =
          slot === 0
            ? skinWtAttr.getX(i)
            : slot === 1
              ? skinWtAttr.getY(i)
              : slot === 2
                ? skinWtAttr.getZ(i)
                : skinWtAttr.getW(i);
        if (w <= 0.001) continue;
        const bi =
          slot === 0
            ? skinIdxAttr.getX(i)
            : slot === 1
              ? skinIdxAttr.getY(i)
              : slot === 2
                ? skinIdxAttr.getZ(i)
                : skinIdxAttr.getW(i);
        const hName = idxToHuman[bi];
        if (hName === 'leftFoot') lFootW += w;
        else if (hName === 'leftToes') lToesW += w;
        else if (hName === 'rightFoot') rFootW += w;
        else if (hName === 'rightToes') rToesW += w;
      }

      const lSum = lFootW + lToesW;
      const rSum = rFootW + rToesW;
      vVertex.fromBufferAttribute(posAttr, i);
      skinned.applyBoneTransform(i, vVertex);
      vVertex.applyMatrix4(skinned.matrixWorld);
      if (vVertex.y > footBandY) continue;

      if (lSum >= 0.25 || rSum >= 0.25) {
        if (lSum >= rSum) {
          const bone: 'leftFoot' | 'leftToes' =
            lToesPos && lToesW > lFootW ? 'leftToes' : 'leftFoot';
          const origin = bone === 'leftToes' ? lToesPos! : lFootPos;
          if (!origin) continue;
          leftFootCands.push({
            bone,
            wx: vVertex.x,
            wy: vVertex.y,
            wz: vVertex.z,
            lx: vVertex.x - origin.x,
            ly: vVertex.y - origin.y,
            lz: vVertex.z - origin.z,
          });
        } else {
          const bone: 'rightFoot' | 'rightToes' =
            rToesPos && rToesW > rFootW ? 'rightToes' : 'rightFoot';
          const origin = bone === 'rightToes' ? rToesPos! : rFootPos;
          if (!origin) continue;
          rightFootCands.push({
            bone,
            wx: vVertex.x,
            wy: vVertex.y,
            wz: vVertex.z,
            lx: vVertex.x - origin.x,
            ly: vVertex.y - origin.y,
            lz: vVertex.z - origin.z,
          });
        }
      } else if (lFootPos && rFootPos && vVertex.y <= footBandY * 0.85) {
        // Spatial fallback for VRMs whose feet are bound to non-humanoid/neutral bones
        const dl = Math.hypot(vVertex.x - lFootPos.x, vVertex.z - lFootPos.z);
        const dr = Math.hypot(vVertex.x - rFootPos.x, vVertex.z - rFootPos.z);
        if (Math.min(dl, dr) < 0.22) {
          if (dl <= dr) {
            const useToes = Boolean(lToesPos && vVertex.z > lToesPos.z - 0.015);
            const bone: 'leftFoot' | 'leftToes' = useToes ? 'leftToes' : 'leftFoot';
            const origin = useToes ? lToesPos! : lFootPos;
            leftFootSpatialFallback.push({
              bone,
              wx: vVertex.x,
              wy: vVertex.y,
              wz: vVertex.z,
              lx: vVertex.x - origin.x,
              ly: vVertex.y - origin.y,
              lz: vVertex.z - origin.z,
            });
          } else {
            const useToes = Boolean(rToesPos && vVertex.z > rToesPos.z - 0.015);
            const bone: 'rightFoot' | 'rightToes' = useToes ? 'rightToes' : 'rightFoot';
            const origin = useToes ? rToesPos! : rFootPos;
            rightFootSpatialFallback.push({
              bone,
              wx: vVertex.x,
              wy: vVertex.y,
              wz: vVertex.z,
              lx: vVertex.x - origin.x,
              ly: vVertex.y - origin.y,
              lz: vVertex.z - origin.z,
            });
          }
        }
      }
    }
  });

  // Fit inner-body capsule radii using body-only meshes (or conservative 45th percentile fallback)
  for (const spec of BODY_CAPSULE_SPECS) {
    const cap = capsules[spec.bone];
    if (!cap) continue;
    const bodySamples = bodySampleDists.get(spec.bone);
    const fallbackSamples = allSampleDists.get(spec.bone);
    const samples =
      bodySamples && bodySamples.length >= 12
        ? bodySamples
        : fallbackSamples && fallbackSamples.length >= 12
          ? fallbackSamples
          : null;
    if (!samples) continue;
    samples.sort((a, b) => a - b);
    const qFrac = bodySamples && bodySamples.length >= 12 ? 0.55 : 0.42;
    const radial = samples[Math.floor((samples.length - 1) * qFrac)];
    const clampedR = clamp(radial * 0.92, spec.minRadiusM, spec.maxRadiusM);
    cap.radius = Math.round(clampedR * 10000) / 10000;
  }
  enforceBilateralRestClearance(capsules);

  const leftHull = selectOrientedFootHull(
    leftFootCands.length >= 4 ? leftFootCands : leftFootSpatialFallback,
  );
  const rightHull = selectOrientedFootHull(
    rightFootCands.length >= 4 ? rightFootCands : rightFootSpatialFallback,
  );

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
    ...(leftHull.length > 0 || rightHull.length > 0
      ? {
          footHull: {
            left:
              leftHull.length > 0
                ? leftHull
                : buildFallbackFootHull('left', lFootPos?.y ?? 0.08, lToesPos?.y ?? null, Boolean(lToesPos), restHipsY),
            right:
              rightHull.length > 0
                ? rightHull
                : buildFallbackFootHull('right', rFootPos?.y ?? 0.08, rToesPos?.y ?? null, Boolean(rToesPos), restHipsY),
          },
        }
      : {}),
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
