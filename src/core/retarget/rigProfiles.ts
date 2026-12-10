import {
  CORE_HUMANOID_BONES,
  OPTIONAL_HUMANOID_BONES,
  VRM_HUMAN_BONE_NAMES,
  type BoneMappingEntry,
  type RigMappingReport,
  type RigProfile,
  type SourceMotion,
  type VrmHumanBoneName,
} from './types';

const MIXAMO_SUFFIX_TO_VRM: Record<string, VrmHumanBoneName> = {
  hips: 'hips',
  spine: 'spine',
  spine1: 'chest',
  spine2: 'upperChest',
  neck: 'neck',
  head: 'head',
  leftshoulder: 'leftShoulder',
  leftarm: 'leftUpperArm',
  leftforearm: 'leftLowerArm',
  lefthand: 'leftHand',
  rightshoulder: 'rightShoulder',
  rightarm: 'rightUpperArm',
  rightforearm: 'rightLowerArm',
  righthand: 'rightHand',
  leftupleg: 'leftUpperLeg',
  leftleg: 'leftLowerLeg',
  leftfoot: 'leftFoot',
  lefttoebase: 'leftToes',
  rightupleg: 'rightUpperLeg',
  rightleg: 'rightLowerLeg',
  rightfoot: 'rightFoot',
  righttoebase: 'rightToes',
  lefthandthumb1: 'leftThumbMetacarpal',
  lefthandthumb2: 'leftThumbProximal',
  lefthandthumb3: 'leftThumbDistal',
  lefthandindex1: 'leftIndexProximal',
  lefthandindex2: 'leftIndexIntermediate',
  lefthandindex3: 'leftIndexDistal',
  lefthandmiddle1: 'leftMiddleProximal',
  lefthandmiddle2: 'leftMiddleIntermediate',
  lefthandmiddle3: 'leftMiddleDistal',
  lefthandring1: 'leftRingProximal',
  lefthandring2: 'leftRingIntermediate',
  lefthandring3: 'leftRingDistal',
  lefthandpinky1: 'leftLittleProximal',
  lefthandpinky2: 'leftLittleIntermediate',
  lefthandpinky3: 'leftLittleDistal',
  righthandthumb1: 'rightThumbMetacarpal',
  righthandthumb2: 'rightThumbProximal',
  righthandthumb3: 'rightThumbDistal',
  righthandindex1: 'rightIndexProximal',
  righthandindex2: 'rightIndexIntermediate',
  righthandindex3: 'rightIndexDistal',
  righthandmiddle1: 'rightMiddleProximal',
  righthandmiddle2: 'rightMiddleIntermediate',
  righthandmiddle3: 'rightMiddleDistal',
  righthandring1: 'rightRingProximal',
  righthandring2: 'rightRingIntermediate',
  righthandring3: 'rightRingDistal',
  righthandpinky1: 'rightLittleProximal',
  righthandpinky2: 'rightLittleIntermediate',
  righthandpinky3: 'rightLittleDistal',
};

const VRM_LOWERCASE_MAP: Record<string, VrmHumanBoneName> = Object.fromEntries(
  VRM_HUMAN_BONE_NAMES.map((bone) => [bone.toLowerCase(), bone]),
) as Record<string, VrmHumanBoneName>;

const VRM_COMMON_ALIASES: Record<string, VrmHumanBoneName> = {
  ...VRM_LOWERCASE_MAP,
  j_bip_c_hips: 'hips',
  j_bip_c_spine: 'spine',
  j_bip_c_chest: 'chest',
  j_bip_c_upperchest: 'upperChest',
  j_bip_c_neck: 'neck',
  j_bip_c_head: 'head',
  j_bip_l_shoulder: 'leftShoulder',
  j_bip_l_upperarm: 'leftUpperArm',
  j_bip_l_lowerarm: 'leftLowerArm',
  j_bip_l_hand: 'leftHand',
  j_bip_r_shoulder: 'rightShoulder',
  j_bip_r_upperarm: 'rightUpperArm',
  j_bip_r_lowerarm: 'rightLowerArm',
  j_bip_r_hand: 'rightHand',
  j_bip_l_upperleg: 'leftUpperLeg',
  j_bip_l_lowerleg: 'leftLowerLeg',
  j_bip_l_foot: 'leftFoot',
  j_bip_l_toebase: 'leftToes',
  j_bip_r_upperleg: 'rightUpperLeg',
  j_bip_r_lowerleg: 'rightLowerLeg',
  j_bip_r_foot: 'rightFoot',
  j_bip_r_toebase: 'rightToes',
};

export const MIXAMO_RIG_PROFILE: RigProfile = {
  id: 'mixamo',
  name: 'Mixamo',
  priority: 100,
  matchBone(rawName: string): VrmHumanBoneName | null {
    const trimmed = rawName.trim();
    if (!trimmed) return null;

    const lower = trimmed.toLowerCase();
    // Accept mixamorig:Hips, mixamorig6:Hips, mixamorigHips, or bare Mixamo names like LeftUpLeg / LeftForeArm
    if (lower.includes('mixamorig')) {
      const afterColon = lower.includes(':') ? lower.slice(lower.lastIndexOf(':') + 1) : lower;
      const stripped = afterColon.replace(/^mixamorig\d*_?/, '');
      return MIXAMO_SUFFIX_TO_VRM[stripped] ?? null;
    }

    // Namespace prefix fallback (e.g. Character:LeftUpLeg)
    const afterColon = lower.includes(':') ? lower.slice(lower.lastIndexOf(':') + 1) : lower;
    return MIXAMO_SUFFIX_TO_VRM[afterColon] ?? null;
  },
};

export const VRM_NAMED_RIG_PROFILE: RigProfile = {
  id: 'vrm',
  name: 'VRM Humanoid',
  priority: 80,
  matchBone(rawName: string): VrmHumanBoneName | null {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const afterColon = trimmed.includes(':')
      ? trimmed.slice(trimmed.lastIndexOf(':') + 1)
      : trimmed;
    const lower = afterColon.toLowerCase();
    if (VRM_COMMON_ALIASES[lower]) return VRM_COMMON_ALIASES[lower];
    const compact = lower.replace(/[\s_-]+/g, '');
    return VRM_LOWERCASE_MAP[compact] ?? null;
  },
};

class RigProfileRegistry {
  private readonly profiles = new Map<string, RigProfile>();

  constructor(initialProfiles: RigProfile[]) {
    for (const profile of initialProfiles) {
      this.register(profile);
    }
  }

  register(profile: RigProfile): void {
    this.profiles.set(profile.id, profile);
  }

  unregister(profileId: string): void {
    this.profiles.delete(profileId);
  }

  get(profileId: string): RigProfile | undefined {
    return this.profiles.get(profileId);
  }

  list(): RigProfile[] {
    return Array.from(this.profiles.values()).sort((a, b) => b.priority - a.priority);
  }

  detectBestProfile(boneNames: string[]): RigProfile {
    const profiles = this.list();
    let bestProfile = profiles[0];
    let bestScore = -1;

    for (const profile of profiles) {
      const matched = new Set<VrmHumanBoneName>();
      for (const rawName of boneNames) {
        const hit = profile.matchBone(rawName);
        if (hit) matched.add(hit);
      }

      let coreHits = 0;
      for (const coreBone of CORE_HUMANOID_BONES) {
        if (matched.has(coreBone)) coreHits++;
      }

      // Weight core humanoid coverage heavily, then total matched bones, then explicit mixamo prefix bonus
      let prefixBonus = 0;
      if (profile.id === 'mixamo') {
        prefixBonus = boneNames.some((n) => n.toLowerCase().includes('mixamorig')) ? 50 : 0;
      }

      const score = coreHits * 100 + matched.size * 5 + prefixBonus;
      if (score > bestScore) {
        bestScore = score;
        bestProfile = profile;
      }
    }

    return bestProfile;
  }
}

export const rigProfileRegistry = new RigProfileRegistry([
  MIXAMO_RIG_PROFILE,
  VRM_NAMED_RIG_PROFILE,
]);

export function registerRigProfile(profile: RigProfile): void {
  rigProfileRegistry.register(profile);
}

export function listRigProfiles(): RigProfile[] {
  return rigProfileRegistry.list();
}

export interface SkeletonMappingResult {
  profile: RigProfile;
  report: RigMappingReport;
  vrmToNodeId: Map<VrmHumanBoneName, string>;
  nodeIdToVrm: Map<string, VrmHumanBoneName>;
}

/**
 * Maps a format-agnostic `SourceMotion` skeleton to VRM humanoid bones using the
 * best matching registered RigProfile plus any user-supplied `boneMapOverrides`.
 */
export function mapSourceSkeleton(
  motion: SourceMotion,
  boneMapOverrides?: Record<string, VrmHumanBoneName | null>,
): SkeletonMappingResult {
  const orderedNodes = motion.orderedNodeIds
    .map((id) => motion.nodes[id])
    .filter((n): n is NonNullable<typeof n> => Boolean(n));

  const profile = rigProfileRegistry.detectBestProfile(orderedNodes.map((n) => n.name));
  const overrides = boneMapOverrides ?? {};

  const vrmToNodeId = new Map<VrmHumanBoneName, string>();
  const nodeIdToVrm = new Map<string, VrmHumanBoneName>();
  const matched: BoneMappingEntry[] = [];
  const unmapped: Array<{ sourceNodeId: string; sourceName: string }> = [];

  // Pass 1: apply explicit user overrides first so they take precedence over profile matches
  const overriddenNodeIds = new Set<string>();
  for (const node of orderedNodes) {
    if (!(node.name in overrides)) continue;
    overriddenNodeIds.add(node.id);
    const targetBone = overrides[node.name];
    if (targetBone === null) {
      unmapped.push({ sourceNodeId: node.id, sourceName: node.name });
      continue;
    }
    if (!vrmToNodeId.has(targetBone)) {
      vrmToNodeId.set(targetBone, node.id);
      nodeIdToVrm.set(node.id, targetBone);
      matched.push({
        sourceNodeId: node.id,
        sourceName: node.name,
        vrmBone: targetBone,
        source: 'override',
      });
    } else {
      unmapped.push({ sourceNodeId: node.id, sourceName: node.name });
    }
  }

  // Pass 2: match remaining bones using detected profile (with VRM fallback)
  for (const node of orderedNodes) {
    if (overriddenNodeIds.has(node.id)) continue;
    let candidate = profile.matchBone(node.name);
    if (!candidate && profile.id !== VRM_NAMED_RIG_PROFILE.id) {
      candidate = VRM_NAMED_RIG_PROFILE.matchBone(node.name);
    }
    if (candidate && !vrmToNodeId.has(candidate)) {
      vrmToNodeId.set(candidate, node.id);
      nodeIdToVrm.set(node.id, candidate);
      matched.push({
        sourceNodeId: node.id,
        sourceName: node.name,
        vrmBone: candidate,
        source: 'profile',
      });
    } else {
      unmapped.push({ sourceNodeId: node.id, sourceName: node.name });
    }
  }

  const missingCore = CORE_HUMANOID_BONES.filter((bone) => !vrmToNodeId.has(bone));
  const missingOptional = OPTIONAL_HUMANOID_BONES.filter((bone) => !vrmToNodeId.has(bone));

  const report: RigMappingReport = {
    profileId: profile.id,
    profileName: profile.name,
    sourceBoneCount: orderedNodes.length,
    matchedCount: matched.length,
    unmappedCount: unmapped.length,
    matched,
    unmapped,
    missingCore,
    missingOptional,
    coreValid: missingCore.length === 0,
  };

  return {
    profile,
    report,
    vrmToNodeId,
    nodeIdToVrm,
  };
}
