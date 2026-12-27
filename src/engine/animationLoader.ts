import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import {
  createVRMAnimationClip,
  VRMAnimationLoaderPlugin,
  type VRMAnimation,
} from '@pixiv/three-vrm-animation';
import {
  bakeMergedVrma,
  compileJsonTimelineForVrm,
  DEFAULT_RETARGET_CONFIG,
  hasActivePolishEdits,
  isAsciiFbxBuffer,
  isBinaryFbxBuffer,
  jsonTimelineToSourceMotion,
  normalizeRetargetConfig,
  parseFbxToSourceMotion,
  parseJsonTimeline,
  retargetedMotionToVrmAnimation,
  RetargetPipelineError,
  retargetSourceMotion,
  sampleJsonTimelineToCanonicalTracks,
  VRM_HUMAN_BONE_NAMES,
  VRM_HUMANOID_BONE_NAMES,
  vrmaToSourceMotion,
  type AnimationFormat,
  type AvatarGeometryProfile,
  type JsonTimeline,
  type MergedLayerInput,
  type NormalizedAnimationTracks,
  type NormalizedQuatTrack,
  type NormalizedScalarTrack,
  type RetargetConfig,
  type RetargetedMotion,
  type RigMappingReport,
  type SourceMotion,
  type TargetVrmRetargetHints,
  type VrmHumanBoneName,
  type VrmaExportStats,
} from '../core';
import type { RestSoleBaseline } from './poseTelemetry';

export interface ParsedAnimationSource {
  format: AnimationFormat;
  name: string;
  fileName: string;
  sizeBytes: number;
  duration: number;
  boneCount: number;
  expressionCount: number;
  defaultLoop?: boolean;
  jsonTimeline?: JsonTimeline;
  vrmAnimation?: VRMAnimation;
  rawVrmaBytes?: Uint8Array;
  gltfClip?: THREE.AnimationClip;
  /** Format-agnostic motion IR kept in memory for live non-destructive retargeting. */
  sourceMotion?: SourceMotion;
  retargetConfig?: RetargetConfig;
  mappingReport?: RigMappingReport;
  lastRetargeted?: RetargetedMotion;
}

export interface BoundClipResult {
  clip: THREE.AnimationClip;
  duration: number;
  boneCount: number;
  expressionCount: number;
  warnings: string[];
  retargeted?: RetargetedMotion;
}

// Common bone naming aliases across Mixamo, VRoid, Unity, and standard humanoid rigs
const BONE_ALIAS_LOOKUP: Map<string, VRMHumanBoneName> = (() => {
  const map = new Map<string, VRMHumanBoneName>();
  const normalizeKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const name of VRM_HUMANOID_BONE_NAMES) {
    map.set(normalizeKey(name), name);
  }

  const extraAliases: Array<[string, VRMHumanBoneName]> = [
    ['hip', 'hips'],
    ['pelvis', 'hips'],
    ['jbipchips', 'hips'],
    ['jbipcspine', 'spine'],
    ['jbipcchest', 'chest'],
    ['jbipcupperchest', 'upperChest'],
    ['jbipcneck', 'neck'],
    ['jbipchead', 'head'],
    ['spine1', 'chest'],
    ['spine2', 'upperChest'],
    ['mixamorighips', 'hips'],
    ['mixamorigspine', 'spine'],
    ['mixamorigspine1', 'chest'],
    ['mixamorigspine2', 'upperChest'],
    ['mixamorigneck', 'neck'],
    ['mixamorighead', 'head'],
    ['mixamorigleftshoulder', 'leftShoulder'],
    ['mixamorigleftarm', 'leftUpperArm'],
    ['mixamorigleftforearm', 'leftLowerArm'],
    ['mixamoriglefthand', 'leftHand'],
    ['mixamorigrightshoulder', 'rightShoulder'],
    ['mixamorigrightarm', 'rightUpperArm'],
    ['mixamorigrightforearm', 'rightLowerArm'],
    ['mixamorigrighthand', 'rightHand'],
    ['mixamorigleftupleg', 'leftUpperLeg'],
    ['mixamorigleftleg', 'leftLowerLeg'],
    ['mixamorigleftfoot', 'leftFoot'],
    ['mixamoriglefttoebase', 'leftToes'],
    ['mixamorigrightupleg', 'rightUpperLeg'],
    ['mixamorigrightleg', 'rightLowerLeg'],
    ['mixamorigrightfoot', 'rightFoot'],
    ['mixamorigrighttoebase', 'rightToes'],
    ['jbiplshoulder', 'leftShoulder'],
    ['jbiplupperarm', 'leftUpperArm'],
    ['jbipllowerarm', 'leftLowerArm'],
    ['jbiplhand', 'leftHand'],
    ['jbiprupperarm', 'rightUpperArm'],
    ['jbiprshoulder', 'rightShoulder'],
    ['jbiprlowerarm', 'rightLowerArm'],
    ['jbiprhand', 'rightHand'],
    ['jbiplupperleg', 'leftUpperLeg'],
    ['jbipllowerleg', 'leftLowerLeg'],
    ['jbiplfoot', 'leftFoot'],
    ['jbipltoebase', 'leftToes'],
    ['jbiprupperleg', 'rightUpperLeg'],
    ['jbiprlowerleg', 'rightLowerLeg'],
    ['jbiprfoot', 'rightFoot'],
    ['jbiprtoebase', 'rightToes'],
    ['leftarm', 'leftUpperArm'],
    ['leftforearm', 'leftLowerArm'],
    ['rightarm', 'rightUpperArm'],
    ['rightforearm', 'rightLowerArm'],
  ];

  for (const [alias, bone] of extraAliases) {
    map.set(alias, bone);
  }
  return map;
})();

function matchHumanoidBoneName(rawNodeName: string): VRMHumanBoneName | null {
  const cleaned = rawNodeName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const exact = BONE_ALIAS_LOOKUP.get(cleaned);
  if (exact) return exact;
  const stripped = cleaned.replace(/^mixamorig/, '').replace(/^armature/, '');
  return BONE_ALIAS_LOOKUP.get(stripped) ?? null;
}

function isGlbMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === 0x46546c67; // "glTF"
}

function stripExt(fileName: string): string {
  return fileName.replace(/\.(vrma|glb|gltf|json|fbx)$/i, '').trim() || 'Animation';
}

function estimateJsonDuration(timeline: JsonTimeline): number {
  let maxT = timeline.duration ?? 0;
  if (timeline.bones) {
    for (const kfs of Object.values(timeline.bones)) {
      if (!kfs) continue;
      for (const kf of kfs) maxT = Math.max(maxT, kf.t);
    }
  }
  if (timeline.hipsPosition) {
    for (const kf of timeline.hipsPosition) maxT = Math.max(maxT, kf.t);
  }
  if (timeline.expressions) {
    for (const kfs of Object.values(timeline.expressions)) {
      for (const kf of kfs) maxT = Math.max(maxT, kf.t);
    }
  }
  return Math.max(maxT, 0.001);
}

export function extractTargetVrmRetargetHints(
  vrm: VRM,
  restSoleBaseline?: RestSoleBaseline | null,
  geometryProfile?: AvatarGeometryProfile | null,
): TargetVrmRetargetHints {
  const hasUpperChest = Boolean(vrm.humanoid?.getNormalizedBoneNode('upperChest'));
  const restHipsY = vrm.humanoid?.normalizedRestPose?.hips?.position?.[1] ?? null;

  const restBoneTranslations: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  const restPose = vrm.humanoid?.normalizedRestPose;
  // RetargetedMotion, grounding, and IK solvers operate in canonical VRM 1.0 space (+Z forward, +X left).
  // VRM 0.x normalizedRestPose faces -Z (-X left), so rotate by 180° around Y (negate X and Z).
  const isVrm0 = vrm.meta?.metaVersion === '0';
  const xzSign = isVrm0 ? -1 : 1;
  if (restPose) {
    for (const boneName of VRM_HUMAN_BONE_NAMES) {
      const entry = restPose[boneName as VRMHumanBoneName];
      const pos = entry?.position;
      if (
        pos &&
        pos.length >= 3 &&
        Number.isFinite(pos[0]) &&
        Number.isFinite(pos[1]) &&
        Number.isFinite(pos[2])
      ) {
        restBoneTranslations[boneName] = [pos[0] * xzSign, pos[1], pos[2] * xzSign];
      }
    }
  }

  return {
    hasUpperChest,
    restHipsY: typeof restHipsY === 'number' && Number.isFinite(restHipsY) ? restHipsY : null,
    restSoleBaseline: restSoleBaseline
      ? {
          leftFootOffset: restSoleBaseline.leftFootOffsetY ?? 0,
          rightFootOffset: restSoleBaseline.rightFootOffsetY ?? 0,
          leftToesOffset: restSoleBaseline.leftToesOffsetY ?? 0,
          rightToesOffset: restSoleBaseline.rightToesOffsetY ?? 0,
        }
      : null,
    ...(Object.keys(restBoneTranslations).length > 0 ? { restBoneTranslations } : {}),
    ...(geometryProfile ? { geometryProfile } : {}),
  };
}

/**
 * Stage 1 (model-independent): Validate and parse an animation source
 * (.vrma, .fbx binary, .glb/.gltf, .json) without requiring an open VRM avatar.
 */
export async function parseAnimationSource(input: {
  fileName: string;
  buffer?: ArrayBuffer;
  json?: unknown;
  displayName?: string;
  retargetConfig?: RetargetConfig;
}): Promise<ParsedAnimationSource> {
  // 1. Direct JSON timeline object (e.g. from MCP tool or persisted IndexedDB record)
  if (input.json !== undefined) {
    const parsed = parseJsonTimeline(input.json);
    if (!parsed.ok) {
      throw new Error(`Invalid JSON timeline: ${parsed.message}`);
    }
    const serializedBytes = new TextEncoder().encode(JSON.stringify(parsed.data)).byteLength;
    const boneCount = Object.keys(parsed.data.bones ?? {}).length;
    const expressionCount = Object.keys(parsed.data.expressions ?? {}).length;
    const name = input.displayName?.trim() || parsed.data.name || stripExt(input.fileName);
    const sourceMotion = jsonTimelineToSourceMotion(parsed.data, {
      name,
      fileName: input.fileName,
    });
    const retargetConfig = normalizeRetargetConfig(input.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    return {
      format: 'json',
      name,
      fileName: input.fileName,
      sizeBytes: serializedBytes,
      duration: estimateJsonDuration(parsed.data),
      boneCount,
      expressionCount,
      defaultLoop: parsed.data.loop,
      jsonTimeline: parsed.data,
      sourceMotion,
      retargetConfig,
    };
  }

  const buffer = input.buffer;
  if (!buffer || buffer.byteLength < 2) {
    throw new Error('Animation file is empty or unreadable.');
  }

  const lowerName = input.fileName.toLowerCase();

  // 2. Binary / ASCII FBX detection (magic-byte first, plus .fbx extension)
  if (isBinaryFbxBuffer(buffer)) {
    const sourceMotion = parseFbxToSourceMotion(buffer, input.fileName);
    const retargetConfig = normalizeRetargetConfig(input.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    // Validate core humanoid bones immediately so unrecoverable files fail cleanly on import
    const initialRetargeted = retargetSourceMotion(sourceMotion, retargetConfig, null);
    return {
      format: 'fbx',
      name: input.displayName?.trim() || sourceMotion.name || stripExt(input.fileName),
      fileName: input.fileName,
      sizeBytes: buffer.byteLength,
      duration: Math.max(initialRetargeted.duration, 0.001),
      boneCount: initialRetargeted.bones.length,
      expressionCount: 0,
      sourceMotion,
      retargetConfig,
      mappingReport: initialRetargeted.mappingReport,
      lastRetargeted: initialRetargeted,
    };
  }

  if (isAsciiFbxBuffer(buffer)) {
    throw new RetargetPipelineError(
      'ASCII_FBX_UNSUPPORTED',
      'ASCII FBX files are not supported. Export or save the animation as Binary FBX.',
      { fileName: input.fileName },
      'Re-export from Blender, Maya, or Mixamo as FBX Binary.',
    );
  }

  if (lowerName.endsWith('.fbx')) {
    throw new RetargetPipelineError(
      'INVALID_FBX',
      `"${input.fileName}" is not a valid binary FBX file.`,
      { fileName: input.fileName },
      'Choose a valid binary .fbx animation file.',
    );
  }

  const isGlb = isGlbMagic(buffer);

  // 3. Check for JSON timeline file (.json or non-glTF JSON text)
  if (!isGlb) {
    const text = new TextDecoder('utf-8').decode(buffer).trim();
    if (!text.startsWith('{')) {
      throw new Error(
        `Unsupported animation format for "${input.fileName}". Supported formats: .vrma, .fbx (binary), .glb, .gltf, and .json.`,
      );
    }

    let parsedObj: Record<string, unknown>;
    try {
      parsedObj = JSON.parse(text) as Record<string, unknown>;
    } catch (err) {
      throw new Error(
        `Invalid JSON in "${input.fileName}": ${err instanceof Error ? err.message : 'syntax error'}.`,
      );
    }

    const looksLikeGltf =
      typeof parsedObj.asset === 'object' &&
      parsedObj.asset !== null &&
      typeof (parsedObj.asset as { version?: unknown }).version === 'string' &&
      (Array.isArray(parsedObj.animations) || Array.isArray(parsedObj.nodes));

    if (!looksLikeGltf || lowerName.endsWith('.json')) {
      const validated = parseJsonTimeline(parsedObj);
      if (!validated.ok) {
        throw new Error(`Invalid JSON timeline "${input.fileName}": ${validated.message}`);
      }
      const boneCount = Object.keys(validated.data.bones ?? {}).length;
      const expressionCount = Object.keys(validated.data.expressions ?? {}).length;
      const name = input.displayName?.trim() || validated.data.name || stripExt(input.fileName);
      const sourceMotion = jsonTimelineToSourceMotion(validated.data, {
        name,
        fileName: input.fileName,
      });
      const retargetConfig = normalizeRetargetConfig(
        input.retargetConfig ?? DEFAULT_RETARGET_CONFIG,
      );
      return {
        format: 'json',
        name,
        fileName: input.fileName,
        sizeBytes: buffer.byteLength,
        duration: estimateJsonDuration(validated.data),
        boneCount,
        expressionCount,
        defaultLoop: validated.data.loop,
        jsonTimeline: validated.data,
        sourceMotion,
        retargetConfig,
      };
    }
  }

  // 4. Parse binary GLB / VRMA / glTF via GLTFLoader + VRMAnimationLoaderPlugin
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

  let gltf;
  try {
    gltf = await loader.parseAsync(buffer.slice(0), '');
  } catch (err) {
    throw new Error(
      `Could not parse "${input.fileName}": ${err instanceof Error ? err.message : 'invalid binary data'}.`,
    );
  }

  try {
    // 4a. VRMC_vrm_animation (.vrma)
    const vrmAnimations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined;
    if (vrmAnimations && vrmAnimations.length > 0) {
      const vrmAnim = vrmAnimations[0];
      const clipName = input.displayName?.trim() || gltf.animations[0]?.name?.trim() || stripExt(input.fileName);
      const boneCount = vrmAnim.humanoidTracks.rotation.size;
      const expressionCount =
        vrmAnim.expressionTracks.preset.size + vrmAnim.expressionTracks.custom.size;
      const duration = Math.max(vrmAnim.duration ?? gltf.animations[0]?.duration ?? 0.001, 0.001);
      const sourceMotion = vrmaToSourceMotion(vrmAnim, {
        name: clipName,
        fileName: input.fileName,
        format: 'vrma',
      });
      const retargetConfig = normalizeRetargetConfig(
        input.retargetConfig ?? DEFAULT_RETARGET_CONFIG,
      );

      return {
        format: 'vrma',
        name: clipName,
        fileName: input.fileName,
        sizeBytes: buffer.byteLength,
        duration,
        boneCount,
        expressionCount,
        vrmAnimation: vrmAnim,
        rawVrmaBytes: new Uint8Array(buffer.slice(0)),
        sourceMotion,
        retargetConfig,
      };
    }

    // 4b. Standard GLB / glTF animation clips
    if (!gltf.animations || gltf.animations.length === 0) {
      throw new Error(
        `No animations were found in "${input.fileName}". Choose a .vrma, .fbx, animated .glb/.gltf, or .json file.`,
      );
    }

    const sourceClip = gltf.animations[0].clone();
    const clipName = input.displayName?.trim() || sourceClip.name?.trim() || stripExt(input.fileName);
    const duration = Math.max(sourceClip.duration, 0.001);
    sourceClip.duration = duration;
    sourceClip.name = clipName;

    const boneNames = new Set<string>();
    for (const track of sourceClip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      if (dotIdx > 0) boneNames.add(track.name.slice(0, dotIdx));
    }

    return {
      format: 'glb',
      name: clipName,
      fileName: input.fileName,
      sizeBytes: buffer.byteLength,
      duration,
      boneCount: boneNames.size,
      expressionCount: 0,
      gltfClip: sourceClip,
    };
  } finally {
    // Release any scene meshes/textures immediately so only lightweight animation track data remains in RAM
    if (gltf.scene) {
      VRMUtils.deepDispose(gltf.scene);
    }
  }
}

/**
 * Stage 2: Compile/retarget a model-independent ParsedAnimationSource onto a specific active VRM.
 * Throws a clear message if the animation has zero tracks matching the target VRM.
 */
export function bindAnimationSourceToVrm(
  source: ParsedAnimationSource,
  vrm: VRM,
  displayName?: string,
  restSoleBaseline?: RestSoleBaseline | null,
  geometryProfile?: AvatarGeometryProfile | null,
): BoundClipResult {
  const clipName = displayName?.trim() || source.name;
  const cfg = normalizeRetargetConfig(source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
  const bypassRaw = Boolean(cfg.bypassRaw);
  const manualPolishActive =
    hasActivePolishEdits({ ...cfg, autoCleanup: { ...cfg.autoCleanup, enabled: false } }) && !bypassRaw;
  const autoCleanupEnabled = cfg.autoCleanup.enabled && !bypassRaw;

  // Evaluate sourceMotion through the non-destructive pipeline (incl. Auto Cleanup) once
  const hints = extractTargetVrmRetargetHints(vrm, restSoleBaseline, geometryProfile);
  let evaluatedRetargeted: RetargetedMotion | null = null;
  if (source.sourceMotion) {
    evaluatedRetargeted = retargetSourceMotion(source.sourceMotion, cfg, hints);
    source.mappingReport = evaluatedRetargeted.mappingReport;
    source.lastRetargeted = evaluatedRetargeted;
  }

  const autoCleanupModifiedClip = Boolean(
    autoCleanupEnabled &&
      (evaluatedRetargeted?.autoCleanupReport?.modified ||
        evaluatedRetargeted?.autoCleanupReport?.cases.some((c) => c.status === 'fixed')),
  );

  // Keep untouched & already-clean native .vrma clips zero-drift (and Raw bypass toggle exact)
  if (
    source.format === 'vrma' &&
    source.vrmAnimation &&
    !manualPolishActive &&
    !autoCleanupModifiedClip
  ) {
    const clip = createVRMAnimationClip(source.vrmAnimation, vrm);
    clip.name = clipName;
    if (clip.tracks.length === 0) {
      throw new Error(
        `Animation "${clipName}" has no tracks that match this avatar's bones.`,
      );
    }
    const duration = Math.max(clip.duration, 0.001);
    clip.duration = duration;
    const boneCount = source.vrmAnimation.humanoidTracks.rotation.size;
    const expressionCount =
      source.vrmAnimation.expressionTracks.preset.size +
      source.vrmAnimation.expressionTracks.custom.size;
    return {
      clip,
      duration,
      boneCount,
      expressionCount,
      warnings: [],
      retargeted: evaluatedRetargeted ?? undefined,
    };
  }

  // Keep untouched & already-clean .json timelines exact
  if (
    source.format === 'json' &&
    source.jsonTimeline &&
    !manualPolishActive &&
    !autoCleanupModifiedClip
  ) {
    const compiled = compileJsonTimelineForVrm(source.jsonTimeline, vrm);
    compiled.clip.name = clipName;
    return {
      clip: compiled.clip,
      duration: Math.max(compiled.duration, 0.001),
      boneCount: compiled.boneCount,
      expressionCount: compiled.expressionCount,
      warnings: compiled.warnings,
      retargeted: evaluatedRetargeted ?? undefined,
    };
  }

  if (evaluatedRetargeted) {
    const retargeted = evaluatedRetargeted;

    const vrmAnim = retargetedMotionToVrmAnimation(retargeted);
    const clip = createVRMAnimationClip(vrmAnim, vrm);
    clip.name = clipName;
    if (clip.tracks.length === 0) {
      throw new Error(
        `Animation "${clipName}" has no tracks that match this avatar's bones.`,
      );
    }
    const duration = Math.max(clip.duration, 0.001);
    clip.duration = duration;

    return {
      clip,
      duration,
      boneCount: retargeted.bones.length,
      expressionCount: retargeted.expressions.length,
      warnings: retargeted.warnings,
      retargeted,
    };
  }

  if (source.format === 'json' && source.jsonTimeline) {
    const compiled = compileJsonTimelineForVrm(source.jsonTimeline, vrm);
    compiled.clip.name = clipName;
    return {
      clip: compiled.clip,
      duration: Math.max(compiled.duration, 0.001),
      boneCount: compiled.boneCount,
      expressionCount: compiled.expressionCount,
      warnings: compiled.warnings,
    };
  }

  if (source.format === 'vrma' && source.vrmAnimation) {
    const clip = createVRMAnimationClip(source.vrmAnimation, vrm);
    clip.name = clipName;
    if (clip.tracks.length === 0) {
      throw new Error(
        `Animation "${clipName}" has no tracks that match this avatar's bones.`,
      );
    }
    const duration = Math.max(clip.duration, 0.001);
    clip.duration = duration;
    const boneCount = source.vrmAnimation.humanoidTracks.rotation.size;
    const expressionCount =
      source.vrmAnimation.expressionTracks.preset.size +
      source.vrmAnimation.expressionTracks.custom.size;
    return {
      clip,
      duration,
      boneCount,
      expressionCount,
      warnings: [],
    };
  }

  if (source.format === 'glb' && source.gltfClip) {
    const mappedTracks: THREE.KeyframeTrack[] = [];
    const warnings: string[] = [];
    const matchedBones = new Set<string>();
    let skippedCount = 0;

    for (const track of source.gltfClip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      if (dotIdx <= 0) {
        skippedCount += 1;
        continue;
      }

      const targetNodeName = track.name.slice(0, dotIdx);
      const property = track.name.slice(dotIdx + 1);

      const directObj = vrm.scene.getObjectByName(targetNodeName);
      if (directObj) {
        mappedTracks.push(track.clone());
        matchedBones.add(targetNodeName);
        continue;
      }

      const humanoidName = matchHumanoidBoneName(targetNodeName);
      if (
        humanoidName &&
        (property === 'quaternion' || (humanoidName === 'hips' && property === 'position'))
      ) {
        const normalizedNode = vrm.humanoid?.getNormalizedBoneNode(humanoidName);
        if (normalizedNode) {
          const cloned = track.clone();
          cloned.name = `${normalizedNode.name}.${property}`;
          mappedTracks.push(cloned);
          matchedBones.add(humanoidName);
          continue;
        }
      }

      skippedCount += 1;
    }

    if (mappedTracks.length === 0) {
      throw new Error(
        `Animation "${clipName}" does not match this avatar's skeleton or humanoid bones.`,
      );
    }

    if (skippedCount > 0) {
      warnings.push(
        `Skipped ${skippedCount} track${skippedCount === 1 ? '' : 's'} that did not match bones on this avatar.`,
      );
    }

    const duration = Math.max(source.gltfClip.duration, 0.001);
    const finalClip = new THREE.AnimationClip(clipName, duration, mappedTracks);
    return {
      clip: finalClip,
      duration,
      boneCount: matchedBones.size,
      expressionCount: 0,
      warnings,
    };
  }

  throw new Error(`Animation "${clipName}" source data is unavailable.`);
}

function sanitizeExportBaseName(name: string): string {
  const cleaned = name
    .replace(/\.(vrma|fbx|glb|gltf|json)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'animation';
}

/**
 * Extracts canonical VRM 1.0 normalized tracks from a parsed animation source
 * (.fbx via retarget engine, .vrma, or .json timeline) for merged baking.
 */
export function extractNormalizedTracksFromSource(
  source: ParsedAnimationSource,
  vrm?: VRM | null,
  options?: { skipDecimation?: boolean; restSoleBaseline?: RestSoleBaseline | null },
): NormalizedAnimationTracks {
  const defaultRestHipsY =
    vrm?.humanoid?.normalizedRestPose?.hips?.position?.[1] &&
    Number.isFinite(vrm.humanoid.normalizedRestPose.hips.position[1]) &&
    vrm.humanoid.normalizedRestPose.hips.position[1] > 0.1
      ? vrm.humanoid.normalizedRestPose.hips.position[1]
      : 1.0;

  const polishActive =
    hasActivePolishEdits(source.retargetConfig) && !source.retargetConfig?.bypassRaw;

  if (source.sourceMotion && (source.format === 'fbx' || polishActive || (!source.vrmAnimation && !source.jsonTimeline))) {
    const hints = vrm ? extractTargetVrmRetargetHints(vrm, options?.restSoleBaseline) : null;
    const baseCfg = normalizeRetargetConfig(source.retargetConfig ?? DEFAULT_RETARGET_CONFIG);
    const effectiveCfg = options?.skipDecimation
      ? {
          ...baseCfg,
          cleanup: {
            ...baseCfg.cleanup,
            decimateEnabled: false,
          },
        }
      : baseCfg;

    const retargeted = retargetSourceMotion(source.sourceMotion, effectiveCfg, hints);
    const bones = new Map<VrmHumanBoneName, NormalizedQuatTrack>();
    for (const b of retargeted.bones) {
      bones.set(b.vrmBone, {
        times: (b.times ?? retargeted.times).slice(),
        values: b.rotations.slice(),
      });
    }

    const expressions = new Map<string, NormalizedScalarTrack>();
    for (const expr of retargeted.expressions) {
      expressions.set(expr.name, {
        times: (expr.times ?? retargeted.times).slice(),
        values: expr.values.slice(),
      });
    }

    const hipsTimes = (retargeted.hipsTimes ?? retargeted.times).slice();
    return {
      name: source.name,
      duration: Math.max(retargeted.duration, 0.001),
      restHipsHeight: retargeted.restHipsHeight,
      boneNodes: retargeted.bones.map((b) => ({
        bone: b.vrmBone,
        parentBone: b.parentVrmBone,
        restTranslation: b.restTranslation,
      })),
      bones,
      hipsPosition:
        retargeted.hipsPositions.length === hipsTimes.length * 3 && hipsTimes.length > 0
          ? { times: hipsTimes, values: retargeted.hipsPositions.slice() }
          : undefined,
      expressions,
    };
  }

  if (source.format === 'json' && source.jsonTimeline) {
    const canonical = sampleJsonTimelineToCanonicalTracks(source.jsonTimeline, defaultRestHipsY);
    const bones = new Map<VrmHumanBoneName, NormalizedQuatTrack>();
    for (const b of canonical.bones) {
      bones.set(b.bone as VrmHumanBoneName, {
        times: new Float32Array(b.times),
        values: new Float32Array(b.quaternions),
      });
    }
    const expressions = new Map<string, NormalizedScalarTrack>();
    for (const expr of canonical.expressions) {
      expressions.set(expr.name, {
        times: new Float32Array(expr.times),
        values: new Float32Array(expr.weights),
      });
    }
    return {
      name: source.name,
      duration: canonical.duration,
      restHipsHeight: canonical.restHipsHeight,
      bones,
      hipsPosition: canonical.hipsTranslation
        ? {
            times: new Float32Array(canonical.hipsTranslation.times),
            values: new Float32Array(canonical.hipsTranslation.positions),
          }
        : undefined,
      expressions,
    };
  }

  if (source.format === 'vrma' && source.vrmAnimation) {
    const vrmAnim = source.vrmAnimation;
    const bones = new Map<VrmHumanBoneName, NormalizedQuatTrack>();
    for (const [bone, track] of vrmAnim.humanoidTracks.rotation.entries()) {
      bones.set(bone as VrmHumanBoneName, {
        times: new Float32Array(track.times),
        values: new Float32Array(track.values),
      });
    }

    const hipsTrack = vrmAnim.humanoidTracks.translation.get('hips');
    const expressions = new Map<string, NormalizedScalarTrack>();
    const allExprTracks = [
      ...Array.from(vrmAnim.expressionTracks.preset.entries()),
      ...Array.from(vrmAnim.expressionTracks.custom.entries()),
    ];
    for (const [exprName, track] of allExprTracks) {
      const times = new Float32Array(track.times);
      let vals: Float32Array;
      if (track.values.length === times.length * 3) {
        vals = new Float32Array(times.length);
        for (let i = 0; i < times.length; i++) {
          vals[i] = track.values[i * 3];
        }
      } else {
        vals = new Float32Array(track.values);
      }
      expressions.set(exprName, { times, values: vals });
    }

    return {
      name: source.name,
      duration: Math.max(vrmAnim.duration || source.duration, 0.001),
      restHipsHeight:
        vrmAnim.restHipsPosition.y > 0.05 ? vrmAnim.restHipsPosition.y : defaultRestHipsY,
      bones,
      hipsPosition: hipsTrack
        ? {
            times: new Float32Array(hipsTrack.times),
            values: new Float32Array(hipsTrack.values),
          }
        : undefined,
      expressions,
    };
  }

  throw new RetargetPipelineError(
    'RETARGET_UNSUPPORTED',
    `Cannot extract VRM animation tracks from "${source.name}" (${source.format}).`,
    { format: source.format },
    'Merged .vrma export supports retargeted .fbx, .json timelines, and .vrma clips.',
  );
}

export interface ExportVrmaSourceOptions {
  displayName?: string;
  vrm?: VRM | null;
  restSoleBaseline?: RestSoleBaseline | null;
  layers?: Array<{
    source: ParsedAnimationSource;
    name: string;
    weight: number;
    additive: boolean;
  }>;
  lookExpressions?: Record<string, number>;
  loopBlendSec?: number;
  optimize?: boolean;
  decimateRotationDeg?: number;
  decimatePositionMm?: number;
  decimateExpression?: number;
}

/**
 * Exports a parsed animation clip — optionally merged with active normal/additive layers,
 * facial expression tracks, static Look expressions, loop-seam crossfading, and
 * keyframe decimation — into a spec-compliant `VRMC_vrm_animation` 1.0 `.vrma` binary.
 */
export function exportAnimationSourceToVrmaBinary(
  source: ParsedAnimationSource,
  options: ExportVrmaSourceOptions = {},
): { bytes: Uint8Array; fileName: string; stats: VrmaExportStats } {
  const clipName = options.displayName?.trim() || source.name;
  const fileName = `${sanitizeExportBaseName(clipName)}.vrma`;
  const vrm = options.vrm ?? null;

  const activeLayers = (options.layers ?? []).filter((l) => l.weight > 1e-4);
  const nonZeroLookExprs: Record<string, number> = {};
  if (options.lookExpressions) {
    for (const [k, v] of Object.entries(options.lookExpressions)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0.001) {
        nonZeroLookExprs[k] = Math.max(0, Math.min(1, v));
      }
    }
  }
  const hasLookExprs = Object.keys(nonZeroLookExprs).length > 0;
  const explicitLoopBlend =
    typeof options.loopBlendSec === 'number' && options.loopBlendSec > 1e-4
      ? options.loopBlendSec
      : 0;
  const clipCleanup = source.retargetConfig?.cleanup;
  const shouldOptimize =
    options.optimize !== undefined ? Boolean(options.optimize) : Boolean(clipCleanup?.decimateEnabled);
  const hasPolishEdits =
    hasActivePolishEdits(source.retargetConfig) && !source.retargetConfig?.bypassRaw;

  // Fast-path: raw unmodified .vrma with no polish edits, layers, look expressions, loop blend, or optimization
  if (
    source.format === 'vrma' &&
    source.rawVrmaBytes &&
    source.rawVrmaBytes.byteLength >= 12 &&
    !hasPolishEdits &&
    activeLayers.length === 0 &&
    !hasLookExprs &&
    explicitLoopBlend <= 1e-4 &&
    !shouldOptimize
  ) {
    const vrmAnim = source.vrmAnimation;
    let rawKeyframes = 0;
    if (vrmAnim) {
      for (const track of vrmAnim.humanoidTracks.rotation.values()) {
        rawKeyframes += track.times.length;
      }
      const hipsTrack = vrmAnim.humanoidTracks.translation.get('hips');
      if (hipsTrack) rawKeyframes += hipsTrack.times.length;
      for (const track of vrmAnim.expressionTracks.preset.values()) {
        rawKeyframes += track.times.length;
      }
      for (const track of vrmAnim.expressionTracks.custom.values()) {
        rawKeyframes += track.times.length;
      }
    }
    return {
      bytes: source.rawVrmaBytes.slice(),
      fileName,
      stats: {
        duration: Math.round(source.duration * 1000) / 1000,
        boneCount: source.boneCount,
        expressionCount: source.expressionCount,
        mergedLayerCount: 0,
        mergedLayerNames: [],
        includedLookExpressions: 0,
        rawKeyframes,
        optimizedKeyframes: rawKeyframes,
        reductionPercent: 0,
        decimated: false,
        loopBlendedSec: 0,
        trimmed: false,
      },
    };
  }

  // Canonical merged bake path (supports .fbx/.vrma/.json + polish + tweaks + layers + expressions + loop seam + decimation)
  const baseTracks = extractNormalizedTracksFromSource(source, vrm, {
    skipDecimation: true,
    restSoleBaseline: options.restSoleBaseline,
  });

  const mergedLayers: MergedLayerInput[] = [];
  for (const layer of activeLayers) {
    try {
      const layerTracks = extractNormalizedTracksFromSource(layer.source, vrm, {
        skipDecimation: true,
        restSoleBaseline: options.restSoleBaseline,
      });
      mergedLayers.push({
        name: layer.name,
        weight: layer.weight,
        additive: layer.additive,
        tracks: layerTracks,
      });
    } catch {
      // Skip unsupported layer formats (e.g., raw non-humanoid GLB) gracefully
    }
  }

  // If the base .fbx already applied loopBlendSec in retargetSourceMotion, only apply post-merge
  // loop blend when explicitly passed OR when layers/expressions were merged on top of a loop-blended base.
  const postMergeLoopBlend =
    explicitLoopBlend > 1e-4
      ? explicitLoopBlend
      : mergedLayers.length > 0 && clipCleanup && clipCleanup.loopBlendSec > 1e-4
        ? clipCleanup.loopBlendSec
        : 0;

  const baked = bakeMergedVrma({
    name: clipName,
    base: baseTracks,
    layers: mergedLayers,
    lookExpressions: hasLookExprs ? nonZeroLookExprs : undefined,
    loopBlendSec: postMergeLoopBlend,
    optimize: shouldOptimize,
    decimateRotationDeg: options.decimateRotationDeg ?? clipCleanup?.decimateRotationDeg ?? 0.35,
    decimatePositionMm: options.decimatePositionMm ?? clipCleanup?.decimatePositionMm ?? 1.5,
    decimateExpression: options.decimateExpression ?? 0.005,
  });

  const isTrimmed = Boolean(
    clipCleanup && (clipCleanup.trimStartSec > 1e-4 || clipCleanup.trimEndSec !== null),
  );
  const totalLoopBlended = Math.max(
    baked.stats.loopBlendedSec,
    clipCleanup ? clipCleanup.loopBlendSec : 0,
  );

  return {
    bytes: baked.bytes,
    fileName,
    stats: {
      ...baked.stats,
      trimmed: isTrimmed,
      loopBlendedSec: Math.round(totalLoopBlended * 1000) / 1000,
    },
  };
}
