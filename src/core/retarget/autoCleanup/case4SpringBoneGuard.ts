import * as THREE from 'three';
import {
  VRMSpringBoneCollider,
  VRMSpringBoneColliderShapeCapsule,
  VRMSpringBoneColliderShapePlane,
  VRMSpringBoneColliderShapeSphere,
  type VRM,
  type VRMSpringBoneColliderGroup,
} from '@pixiv/three-vrm';
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  AvatarGeometryProfile,
  SpringBoneColliderAudit,
  VrmHumanBoneName,
} from '../types';
import { SPRING_BODY_COLLIDER_BONES } from './avatarProfiler';

const ALGORITHM =
  '@pixiv/three-vrm VRMC_springBone-1.0 & VRMC_springBone_extended_collider-1.0; Jakobsen (2001) GDC Verlet; Topology-Safe Rest-Clearance Collider Binding';
const LICENSE = '@pixiv/three-vrm MIT License; published algorithms (unencumbered)';
const CAVEAT =
  'No suitable CPU-only browser solver exists for rigid/static skinned clothing lacking SpringBones (e.g., skirts or dresses rigged directly to leg bones). Static cloth clipping is reported as unresolved rather than distorted.';

const GUARD_TAG = '__autoCleanupGuard';
const GUARD_GROUP_NAME = '__autoCleanupGuardGroup';

export interface SpringBoneGuardHandle {
  addedBodyColliders: VrmHumanBoneName[];
  addedFloorCollider: boolean;
  detach: () => void;
}

const activeGuards = new WeakMap<VRM, SpringBoneGuardHandle>();

function pointToSegmentDist(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq));
  }
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t), p.z - (a.z + abz * t));
}

function isDescendantOf(child: THREE.Object3D, possibleAncestor: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = child;
  while (cur) {
    if (cur === possibleAncestor) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Removes any previously attached non-destructive Case 4 SpringBone guard colliders
 * from the active VRM, restoring its exact original collider groups.
 */
export function detachSpringBoneGuard(vrm: VRM | null | undefined): void {
  if (!vrm) return;
  const existing = activeGuards.get(vrm);
  if (existing) {
    existing.detach();
    activeGuards.delete(vrm);
  }
}

interface GuardColliderEntry {
  collider: VRMSpringBoneCollider;
  parentNode: THREE.Object3D;
  kind: 'sphere' | 'capsule' | 'plane';
  worldA: THREE.Vector3;
  worldB: THREE.Vector3;
  radius: number;
}

/**
 * Non-destructively augments missing body capsule/sphere colliders and a `y = 0` world
 * floor plane collider onto `vrm.springBoneManager` using topology- and rest-clearance-safe
 * per-joint filtering so hair/bangs/ears/tails never explode or jitter against their own root bone.
 */
export function syncSpringBoneGuard(
  vrm: VRM | null | undefined,
  profile: AvatarGeometryProfile | null | undefined,
  enabled: boolean,
): { addedBodyColliders: VrmHumanBoneName[]; addedFloorCollider: boolean } {
  if (!vrm || !vrm.springBoneManager) {
    return { addedBodyColliders: [], addedFloorCollider: false };
  }

  detachSpringBoneGuard(vrm);
  if (!enabled || !profile || !profile.springAudit.hasSpringBones) {
    return { addedBodyColliders: [], addedFloorCollider: false };
  }

  const manager = vrm.springBoneManager;
  const humanoid = vrm.humanoid;
  const createdObjects: Array<{ parent: THREE.Object3D; child: THREE.Object3D }> = [];
  const addedBodyColliders: VrmHumanBoneName[] = [];
  const entries: GuardColliderEntry[] = [];

  vrm.scene.updateMatrixWorld(true);

  const missingSet = new Set<VrmHumanBoneName>(profile.springAudit.missingBodyBones);
  const invParentMat = new THREE.Matrix4();
  const vLocalTail = new THREE.Vector3();
  const vWorldA = new THREE.Vector3();
  const vWorldB = new THREE.Vector3();

  for (const boneName of SPRING_BODY_COLLIDER_BONES) {
    if (!missingSet.has(boneName)) continue;
    const cap = profile.capsules[boneName];
    if (!cap) continue;
    const node =
      humanoid?.getRawBoneNode(boneName) ?? humanoid?.getNormalizedBoneNode(boneName) ?? null;
    if (!node) continue;

    node.getWorldPosition(vWorldA);
    let collider: VRMSpringBoneCollider;
    let kind: 'sphere' | 'capsule' = 'sphere';
    let radius = Math.max(0.025, Math.min(0.14, cap.radius * 0.88));
    vWorldB.copy(vWorldA);

    if (cap.childBone) {
      const childNode =
        humanoid?.getRawBoneNode(cap.childBone) ??
        humanoid?.getNormalizedBoneNode(cap.childBone) ??
        null;
      if (childNode) {
        childNode.getWorldPosition(vWorldB);
        invParentMat.copy(node.matrixWorld).invert();
        vLocalTail.copy(vWorldB).applyMatrix4(invParentMat);
      } else {
        vLocalTail.set(0, 0, 0);
      }
      if (vLocalTail.lengthSq() > 1e-4) {
        kind = 'capsule';
        radius = Math.max(0.02, Math.min(0.14, cap.radius * 0.86));
        collider = new VRMSpringBoneCollider(
          new VRMSpringBoneColliderShapeCapsule({
            radius,
            offset: new THREE.Vector3(0, 0, 0),
            tail: vLocalTail.clone(),
          }),
        );
      } else {
        collider = new VRMSpringBoneCollider(
          new VRMSpringBoneColliderShapeSphere({
            radius,
            offset: new THREE.Vector3(0, 0, 0),
          }),
        );
      }
    } else {
      const offsetY = cap.radius * 0.25;
      vWorldA.y += offsetY;
      vWorldB.copy(vWorldA);
      radius = Math.max(0.03, Math.min(0.15, cap.radius * 0.88));
      collider = new VRMSpringBoneCollider(
        new VRMSpringBoneColliderShapeSphere({
          radius,
          offset: new THREE.Vector3(0, offsetY, 0),
        }),
      );
    }

    collider.name = `__autoCleanupCol_${boneName}`;
    collider.userData[GUARD_TAG] = true;
    node.add(collider);
    createdObjects.push({ parent: node, child: collider });
    entries.push({
      collider,
      parentNode: node,
      kind,
      worldA: vWorldA.clone(),
      worldB: vWorldB.clone(),
      radius,
    });
    addedBodyColliders.push(boneName);
  }

  let addedFloorCollider = false;
  if (!profile.springAudit.hasFloorCollider) {
    const floorParent = vrm.scene.parent ?? vrm.scene;
    const floorCollider = new VRMSpringBoneCollider(
      new VRMSpringBoneColliderShapePlane({
        offset: new THREE.Vector3(0, 0.005, 0),
        normal: new THREE.Vector3(0, 1, 0),
      }),
    );
    floorCollider.name = '__autoCleanupCol_floorPlane';
    floorCollider.userData[GUARD_TAG] = true;
    floorParent.add(floorCollider);
    createdObjects.push({ parent: floorParent, child: floorCollider });
    entries.push({
      collider: floorCollider,
      parentNode: floorParent,
      kind: 'plane',
      worldA: new THREE.Vector3(0, 0.005, 0),
      worldB: new THREE.Vector3(0, 0.005, 0),
      radius: 0,
    });
    addedFloorCollider = true;
  }

  if (entries.length === 0) {
    return { addedBodyColliders: [], addedFloorCollider: false };
  }

  // Topology- & rest-clearance-safe attachment: attach only colliders that do NOT intersect
  // the spring joint's rest position and are NOT an immediate host bone causing rest-pose pop.
  const attachedGroups: Array<{
    joint: { colliderGroups: VRMSpringBoneColliderGroup[] };
    group: VRMSpringBoneColliderGroup;
  }> = [];
  const jPos = new THREE.Vector3();

  for (const joint of manager.joints) {
    const targetNode = joint.child ?? joint.bone;
    targetNode.getWorldPosition(jPos);
    const hitRadius =
      typeof (joint as unknown as { settings?: { hitRadius?: number } }).settings?.hitRadius === 'number'
        ? (joint as unknown as { settings: { hitRadius: number } }).settings.hitRadius
        : 0.015;

    const safeColliders: VRMSpringBoneCollider[] = [];
    for (const entry of entries) {
      if (entry.kind === 'plane') {
        if (jPos.y > 0.015 + hitRadius) {
          safeColliders.push(entry.collider);
        }
        continue;
      }
      // Never attach a body collider to a spring chain rooted directly on a child of that collider bone
      // if the joint starts inside or touching its shell (prevents hair/bangs/tail jitter/explosion)
      const dist =
        entry.kind === 'capsule'
          ? pointToSegmentDist(jPos, entry.worldA, entry.worldB)
          : jPos.distanceTo(entry.worldA);
      const minSafeDist = entry.radius + hitRadius + 0.012;
      if (dist >= minSafeDist) {
        safeColliders.push(entry.collider);
      } else if (!isDescendantOf(joint.bone, entry.parentNode) && dist >= entry.radius + hitRadius) {
        safeColliders.push(entry.collider);
      }
    }

    if (safeColliders.length > 0) {
      const group: VRMSpringBoneColliderGroup = {
        name: GUARD_GROUP_NAME,
        colliders: safeColliders,
      };
      joint.colliderGroups.push(group);
      attachedGroups.push({ joint, group });
    }
  }

  const handle: SpringBoneGuardHandle = {
    addedBodyColliders,
    addedFloorCollider,
    detach: () => {
      for (const { joint, group } of attachedGroups) {
        const idx = joint.colliderGroups.indexOf(group);
        if (idx >= 0) joint.colliderGroups.splice(idx, 1);
      }
      for (const { parent, child } of createdObjects) {
        parent.remove(child);
      }
    },
  };
  activeGuards.set(vrm, handle);

  return { addedBodyColliders, addedFloorCollider };
}

/**
 * Generates the structured Case 4 report from the Avatar Geometry Profiler's SpringBone audit.
 */
export function buildCase4Report(
  audit: SpringBoneColliderAudit | null | undefined,
  enabled: boolean,
  runtimeAdded?: { addedBodyColliders: VrmHumanBoneName[]; addedFloorCollider: boolean } | null,
): AutoCleanupCaseReport {
  const issues: AutoCleanupCaseIssue[] = [];

  if (!enabled) {
    return {
      id: 'case4',
      order: 10,
      title: 'Hair, Tail & Clothing SpringBone Colliders',
      status: 'disabled',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: 'Case 4 turned off',
      fixed: 'None',
      unresolved: 'None',
      metrics: {},
      issues,
      caveat: CAVEAT,
    };
  }

  if (!audit) {
    return {
      id: 'case4',
      order: 10,
      title: 'Hair, Tail & Clothing SpringBone Colliders',
      status: 'skipped',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: 'No active VRM model loaded for SpringBone inspection',
      fixed: 'Applied automatically once a VRM avatar is open',
      unresolved: 'None',
      metrics: {},
      issues,
      caveat: CAVEAT,
    };
  }

  const staticMeshes = audit.staticClothingMeshNames;
  const addedBody = runtimeAdded?.addedBodyColliders ?? [];
  const addedFloor = Boolean(runtimeAdded?.addedFloorCollider);

  const foundParts: string[] = [];
  const fixedParts: string[] = [];
  const unresolvedParts: string[] = [];

  if (audit.hasSpringBones) {
    foundParts.push(
      `${audit.springChainCount} spring chain(s) (${audit.jointCount} joints, ${audit.existingColliderCount} existing collider(s))`,
    );
    if (audit.missingBodyBones.length > 0) {
      foundParts.push(
        `missing collider(s): ${audit.missingBodyBones.slice(0, 5).join(', ')}${audit.missingBodyBones.length > 5 ? '…' : ''}`,
      );
    }
    if (!audit.hasFloorCollider) {
      foundParts.push('no y=0 floor collider');
    }
  } else {
    foundParts.push('No VRM SpringBone chains present on this avatar');
  }

  if (addedBody.length > 0 || addedFloor) {
    const bits: string[] = [];
    if (addedBody.length > 0) bits.push(`${addedBody.length} body capsule/sphere collider(s)`);
    if (addedFloor) bits.push('1 y=0 floor plane collider');
    fixedParts.push(`Added topology-safe ${bits.join(' + ')} at runtime`);
    issues.push({
      timeSec: 0,
      severity: 'info',
      message: `Augmented SpringBone manager with ${bits.join(' and ')} (rest-clearance verified).`,
    });
  }

  if (staticMeshes.length > 0) {
    unresolvedParts.push(
      `Static skinned mesh(es) without SpringBones: ${staticMeshes.slice(0, 4).join(', ')}${staticMeshes.length > 4 ? ` (+${staticMeshes.length - 4})` : ''}`,
    );
    issues.push({
      timeSec: 0,
      severity: 'warn',
      message: `Static cloth/hair mesh(es) (${staticMeshes.slice(0, 3).join(', ')}) have no SpringBones — CPU browser simulation unavailable.`,
    });
  }

  const status =
    unresolvedParts.length > 0
      ? 'unresolved'
      : fixedParts.length > 0
        ? 'fixed'
        : audit.hasSpringBones
          ? 'clean'
          : 'skipped';

  return {
    id: 'case4',
    order: 10,
    title: 'Hair, Tail & Clothing SpringBone Colliders',
    status,
    algorithmSource: ALGORITHM,
    licenseNote: LICENSE,
    found: foundParts.join('; '),
    fixed: fixedParts.length > 0 ? fixedParts.join('; ') : 'No runtime colliders needed',
    unresolved: unresolvedParts.length > 0 ? unresolvedParts.join('; ') : 'None',
    metrics: {
      hasSpringBones: audit.hasSpringBones,
      springChainCount: audit.springChainCount,
      existingColliderCount: audit.existingColliderCount,
      addedBodyColliders: addedBody.length,
      addedFloorCollider: addedFloor,
      staticMeshCount: staticMeshes.length,
    },
    issues,
    caveat: CAVEAT,
  };
}
