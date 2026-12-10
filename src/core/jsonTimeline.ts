import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import { z } from 'zod';
import { encodeVrmaBinary } from './vrmaEncoder';

export const VRM_HUMANOID_BONE_NAMES = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'jaw',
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
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
] as const;

export const VRM_HUMANOID_BONE_SET = new Set<string>(VRM_HUMANOID_BONE_NAMES);

export const TimelineEasingSchema = z.enum([
  'linear',
  'step',
  'easeIn',
  'easeOut',
  'easeInOut',
]);

export type TimelineEasing = z.infer<typeof TimelineEasingSchema>;

const Vec3TupleOrObjectSchema = z
  .union([
    z.tuple([
      z.number().finite().min(-1080).max(1080),
      z.number().finite().min(-1080).max(1080),
      z.number().finite().min(-1080).max(1080),
    ]),
    z.object({
      x: z.number().finite().min(-1080).max(1080),
      y: z.number().finite().min(-1080).max(1080),
      z: z.number().finite().min(-1080).max(1080),
    }),
  ])
  .transform((val): [number, number, number] =>
    Array.isArray(val) ? [val[0], val[1], val[2]] : [val.x, val.y, val.z],
  );

const BoneKeyframeSchema = z.object({
  t: z.number().finite().min(0).max(3600),
  rot: Vec3TupleOrObjectSchema,
  ease: TimelineEasingSchema.optional().default('linear'),
});

const HipsPositionKeyframeSchema = z.object({
  t: z.number().finite().min(0).max(3600),
  pos: Vec3TupleOrObjectSchema,
  ease: TimelineEasingSchema.optional().default('linear'),
});

const ExpressionKeyframeSchema = z.object({
  t: z.number().finite().min(0).max(3600),
  value: z.number().finite().min(0).max(1),
  ease: TimelineEasingSchema.optional().default('linear'),
});

export const JsonTimelineSchema = z
  .object({
    format: z.literal('vrm-playground-timeline').optional().default('vrm-playground-timeline'),
    version: z.literal('1.0').optional().default('1.0'),
    name: z.string().trim().min(1).max(120).optional().default('JSON Timeline'),
    duration: z.number().finite().min(0).max(3600).optional(),
    loop: z.boolean().optional().default(true),
    fps: z.number().finite().min(5).max(120).optional().default(30),
    bones: z.record(z.string(), z.array(BoneKeyframeSchema).min(1)).optional(),
    hipsPosition: z.array(HipsPositionKeyframeSchema).min(1).optional(),
    expressions: z.record(z.string(), z.array(ExpressionKeyframeSchema).min(1)).optional(),
  })
  .superRefine((data, ctx) => {
    const boneCount = data.bones ? Object.keys(data.bones).length : 0;
    const exprCount = data.expressions ? Object.keys(data.expressions).length : 0;
    const hasHipsPos = Boolean(data.hipsPosition && data.hipsPosition.length > 0);

    if (boneCount === 0 && exprCount === 0 && !hasHipsPos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Timeline must define at least one track in "bones", "hipsPosition", or "expressions".',
      });
    }

    if (data.bones) {
      for (const boneName of Object.keys(data.bones)) {
        if (!VRM_HUMANOID_BONE_SET.has(boneName)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['bones', boneName],
            message: `Unknown VRM humanoid bone "${boneName}". Use standard VRM humanoid names such as hips, spine, chest, head, leftUpperArm, rightUpperArm, leftLowerArm, rightLowerArm, etc.`,
          });
        }
      }
    }
  });

export type JsonTimeline = z.infer<typeof JsonTimelineSchema>;

function applyEasing(u: number, ease: TimelineEasing): number {
  const t = Math.max(0, Math.min(1, u));
  switch (ease) {
    case 'step':
      return 0;
    case 'easeIn':
      return t * t * t;
    case 'easeOut':
      return 1 - Math.pow(1 - t, 3);
    case 'easeInOut':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'linear':
    default:
      return t;
  }
}

function degToQuat(rot: [number, number, number]): THREE.Quaternion {
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(rot[0]),
    THREE.MathUtils.degToRad(rot[1]),
    THREE.MathUtils.degToRad(rot[2]),
    'XYZ',
  );
  return new THREE.Quaternion().setFromEuler(euler).normalize();
}

function sampleQuaternionTrack(
  keyframes: Array<{ t: number; rot: [number, number, number]; ease: TimelineEasing }>,
  fps: number,
): { times: number[]; quats: number[] } {
  const sorted = [...keyframes].sort((a, b) => a.t - b.t);
  const times: number[] = [];
  const quats: number[] = [];

  if (sorted.length === 1) {
    const q = degToQuat(sorted[0].rot);
    return { times: [sorted[0].t], quats: [q.x, q.y, q.z, q.w] };
  }

  const qStart = new THREE.Quaternion();
  const qEnd = new THREE.Quaternion();
  const qWork = new THREE.Quaternion();

  const pushSample = (t: number, q: THREE.Quaternion) => {
    // Avoid exact duplicate timestamps
    if (times.length > 0 && Math.abs(times[times.length - 1] - t) < 1e-6) {
      const base = (times.length - 1) * 4;
      quats[base] = q.x;
      quats[base + 1] = q.y;
      quats[base + 2] = q.z;
      quats[base + 3] = q.w;
      return;
    }
    times.push(t);
    quats.push(q.x, q.y, q.z, q.w);
  };

  for (let i = 0; i < sorted.length - 1; i++) {
    const kf0 = sorted[i];
    const kf1 = sorted[i + 1];
    qStart.copy(degToQuat(kf0.rot));
    qEnd.copy(degToQuat(kf1.rot));
    if (qStart.dot(qEnd) < 0) {
      qEnd.set(-qEnd.x, -qEnd.y, -qEnd.z, -qEnd.w);
    }

    const span = kf1.t - kf0.t;
    if (i === 0) {
      pushSample(kf0.t, qStart);
    }

    if (span <= 1e-5) {
      pushSample(kf1.t, qEnd);
      continue;
    }

    if (kf0.ease === 'linear') {
      pushSample(kf1.t, qEnd);
    } else if (kf0.ease === 'step') {
      const holdTime = Math.max(kf0.t + 1e-4, kf1.t - 1e-4);
      pushSample(holdTime, qStart);
      pushSample(kf1.t, qEnd);
    } else {
      const steps = Math.max(4, Math.min(240, Math.ceil(span * Math.max(fps, 30))));
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const eased = applyEasing(u, kf0.ease);
        qWork.copy(qStart).slerp(qEnd, eased).normalize();
        pushSample(kf0.t + span * u, qWork);
      }
    }
  }

  return { times, quats };
}

function sampleVec3Track(
  keyframes: Array<{ t: number; pos: [number, number, number]; ease: TimelineEasing }>,
  fps: number,
): { times: number[]; values: number[] } {
  const sorted = [...keyframes].sort((a, b) => a.t - b.t);
  const times: number[] = [];
  const values: number[] = [];

  if (sorted.length === 1) {
    return { times: [sorted[0].t], values: [...sorted[0].pos] };
  }

  const pushSample = (t: number, x: number, y: number, z: number) => {
    if (times.length > 0 && Math.abs(times[times.length - 1] - t) < 1e-6) {
      const base = (times.length - 1) * 3;
      values[base] = x;
      values[base + 1] = y;
      values[base + 2] = z;
      return;
    }
    times.push(t);
    values.push(x, y, z);
  };

  for (let i = 0; i < sorted.length - 1; i++) {
    const kf0 = sorted[i];
    const kf1 = sorted[i + 1];
    const span = kf1.t - kf0.t;
    if (i === 0) {
      pushSample(kf0.t, kf0.pos[0], kf0.pos[1], kf0.pos[2]);
    }
    if (span <= 1e-5 || kf0.ease === 'linear') {
      pushSample(kf1.t, kf1.pos[0], kf1.pos[1], kf1.pos[2]);
    } else if (kf0.ease === 'step') {
      const holdTime = Math.max(kf0.t + 1e-4, kf1.t - 1e-4);
      pushSample(holdTime, kf0.pos[0], kf0.pos[1], kf0.pos[2]);
      pushSample(kf1.t, kf1.pos[0], kf1.pos[1], kf1.pos[2]);
    } else {
      const steps = Math.max(4, Math.min(240, Math.ceil(span * Math.max(fps, 30))));
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const e = applyEasing(u, kf0.ease);
        pushSample(
          kf0.t + span * u,
          kf0.pos[0] + (kf1.pos[0] - kf0.pos[0]) * e,
          kf0.pos[1] + (kf1.pos[1] - kf0.pos[1]) * e,
          kf0.pos[2] + (kf1.pos[2] - kf0.pos[2]) * e,
        );
      }
    }
  }

  return { times, values };
}

function sampleScalarTrack(
  keyframes: Array<{ t: number; value: number; ease: TimelineEasing }>,
  fps: number,
): { times: number[]; values: number[] } {
  const sorted = [...keyframes].sort((a, b) => a.t - b.t);
  const times: number[] = [];
  const values: number[] = [];

  if (sorted.length === 1) {
    return { times: [sorted[0].t], values: [sorted[0].value] };
  }

  const pushSample = (t: number, v: number) => {
    if (times.length > 0 && Math.abs(times[times.length - 1] - t) < 1e-6) {
      values[times.length - 1] = v;
      return;
    }
    times.push(t);
    values.push(v);
  };

  for (let i = 0; i < sorted.length - 1; i++) {
    const kf0 = sorted[i];
    const kf1 = sorted[i + 1];
    const span = kf1.t - kf0.t;
    if (i === 0) {
      pushSample(kf0.t, kf0.value);
    }
    if (span <= 1e-5 || kf0.ease === 'linear') {
      pushSample(kf1.t, kf1.value);
    } else if (kf0.ease === 'step') {
      const holdTime = Math.max(kf0.t + 1e-4, kf1.t - 1e-4);
      pushSample(holdTime, kf0.value);
      pushSample(kf1.t, kf1.value);
    } else {
      const steps = Math.max(4, Math.min(240, Math.ceil(span * Math.max(fps, 30))));
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const e = applyEasing(u, kf0.ease);
        pushSample(kf0.t + span * u, kf0.value + (kf1.value - kf0.value) * e);
      }
    }
  }

  return { times, values };
}

export function parseJsonTimeline(
  raw: unknown,
): { ok: true; data: JsonTimeline } | { ok: false; message: string } {
  const parsed = JsonTimelineSchema.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => {
        const p = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${p}${issue.message}`;
      })
      .join('; ');
    return { ok: false, message };
  }
  return { ok: true, data: parsed.data };
}

export interface CompiledJsonTimelineResult {
  clip: THREE.AnimationClip;
  duration: number;
  boneCount: number;
  expressionCount: number;
  warnings: string[];
  defaultLoop: boolean;
}

/**
 * Compiles a validated JsonTimeline into a Three.js AnimationClip bound directly
 * to the open VRM avatar's normalized humanoid bones and expression manager.
 */
export function compileJsonTimelineForVrm(
  timeline: JsonTimeline,
  vrm: VRM,
): CompiledJsonTimelineResult {
  const tracks: THREE.KeyframeTrack[] = [];
  const warnings: string[] = [];
  const isVrm0 = vrm.meta?.metaVersion === '0';
  let maxTime = 0;
  let boneCount = 0;
  let expressionCount = 0;

  // 1. Humanoid bone rotation tracks
  if (timeline.bones) {
    for (const [boneName, keyframes] of Object.entries(timeline.bones)) {
      const node = vrm.humanoid?.getNormalizedBoneNode(boneName as VRMHumanBoneName);
      if (!node) {
        warnings.push(`Bone "${boneName}" is not present on this avatar and was skipped.`);
        continue;
      }

      const sampled = sampleQuaternionTrack(keyframes, timeline.fps);
      if (sampled.times.length === 0) continue;

      const lastT = sampled.times[sampled.times.length - 1];
      if (lastT > maxTime) maxTime = lastT;

      // Match three-vrm-animation convention for VRM 0.x normalized rig handedness
      const values = isVrm0
        ? sampled.quats.map((v, idx) => (idx % 2 === 0 ? -v : v))
        : sampled.quats;

      tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, sampled.times, values));
      boneCount += 1;
    }
  }

  // 2. Optional hips position offset track (relative to avatar's normalized rest hips)
  if (timeline.hipsPosition && timeline.hipsPosition.length > 0) {
    const hipsNode = vrm.humanoid?.getNormalizedBoneNode('hips');
    if (!hipsNode) {
      warnings.push('Avatar has no humanoid hips bone; hipsPosition track was skipped.');
    } else {
      const rest = vrm.humanoid?.normalizedRestPose?.hips?.position ?? [0, 1, 0];
      const sampled = sampleVec3Track(timeline.hipsPosition, timeline.fps);
      if (sampled.times.length > 0) {
        const lastT = sampled.times[sampled.times.length - 1];
        if (lastT > maxTime) maxTime = lastT;

        const worldValues = new Float32Array(sampled.values.length);
        for (let i = 0; i < sampled.values.length; i += 3) {
          const dx = isVrm0 ? -sampled.values[i] : sampled.values[i];
          const dy = sampled.values[i + 1];
          const dz = isVrm0 ? -sampled.values[i + 2] : sampled.values[i + 2];
          worldValues[i] = rest[0] + dx;
          worldValues[i + 1] = rest[1] + dy;
          worldValues[i + 2] = rest[2] + dz;
        }
        tracks.push(new THREE.VectorKeyframeTrack(`${hipsNode.name}.position`, sampled.times, worldValues));
      }
    }
  }

  // 3. Expression tracks (gracefully skip missing/custom expressions without failing)
  if (timeline.expressions) {
    const exprManager = vrm.expressionManager;
    for (const [exprName, keyframes] of Object.entries(timeline.expressions)) {
      const trackName = exprManager?.getExpressionTrackName(exprName) ?? null;
      if (!trackName) {
        warnings.push(`Expression "${exprName}" is not available on this avatar and was skipped.`);
        continue;
      }
      const sampled = sampleScalarTrack(keyframes, timeline.fps);
      if (sampled.times.length === 0) continue;
      const lastT = sampled.times[sampled.times.length - 1];
      if (lastT > maxTime) maxTime = lastT;
      tracks.push(new THREE.NumberKeyframeTrack(trackName, sampled.times, sampled.values));
      expressionCount += 1;
    }
  }

  if (tracks.length === 0) {
    throw new Error(
      warnings.length > 0
        ? `No tracks in "${timeline.name}" matched the open avatar. ${warnings.join(' ')}`
        : `Timeline "${timeline.name}" did not produce any playable tracks for the open avatar.`,
    );
  }

  const duration = Math.max(timeline.duration ?? maxTime, maxTime, 0.001);
  const clip = new THREE.AnimationClip(timeline.name, duration, tracks);

  return {
    clip,
    duration,
    boneCount,
    expressionCount,
    warnings,
    defaultLoop: timeline.loop,
  };
}

export interface CanonicalJsonTimelineTracks {
  name: string;
  duration: number;
  restHipsHeight: number;
  bones: Array<{ bone: string; times: number[]; quaternions: number[] }>;
  hipsTranslation?: { times: number[]; positions: number[] };
  expressions: Array<{ name: string; times: number[]; weights: number[] }>;
}

/**
 * Samples a validated JsonTimeline into canonical VRM 1.0 tracks (unit quaternions,
 * world-space hips positions in meters, scalar expression weights 0..1).
 */
export function sampleJsonTimelineToCanonicalTracks(
  timeline: JsonTimeline,
  restHipsHeight = 1.0,
): CanonicalJsonTimelineTracks {
  let maxTime = timeline.duration ?? 0;

  const bones = Object.entries(timeline.bones ?? {}).map(([bone, keyframes]) => {
    const sampled = sampleQuaternionTrack(keyframes, timeline.fps);
    if (sampled.times.length > 0) {
      maxTime = Math.max(maxTime, sampled.times[sampled.times.length - 1]);
    }
    return { bone, times: sampled.times, quaternions: sampled.quats };
  });

  const hipsTranslation = timeline.hipsPosition
    ? (() => {
        const sampled = sampleVec3Track(timeline.hipsPosition, timeline.fps);
        if (sampled.times.length > 0) {
          maxTime = Math.max(maxTime, sampled.times[sampled.times.length - 1]);
        }
        const positions: number[] = [];
        for (let i = 0; i < sampled.values.length; i += 3) {
          positions.push(
            sampled.values[i],
            restHipsHeight + sampled.values[i + 1],
            sampled.values[i + 2],
          );
        }
        return { times: sampled.times, positions };
      })()
    : undefined;

  const expressions = Object.entries(timeline.expressions ?? {}).map(([name, keyframes]) => {
    const sampled = sampleScalarTrack(keyframes, timeline.fps);
    if (sampled.times.length > 0) {
      maxTime = Math.max(maxTime, sampled.times[sampled.times.length - 1]);
    }
    return { name, times: sampled.times, weights: sampled.values };
  });

  return {
    name: timeline.name,
    duration: Math.max(maxTime, 0.001),
    restHipsHeight,
    bones,
    hipsTranslation,
    expressions,
  };
}

/**
 * Converts a validated JsonTimeline directly into a spec-compliant .vrma binary.
 */
export function encodeJsonTimelineToVrma(timeline: JsonTimeline, restHipsHeight = 1.0): Uint8Array {
  const canonical = sampleJsonTimelineToCanonicalTracks(timeline, restHipsHeight);
  return encodeVrmaBinary({
    name: canonical.name,
    restHipsHeight: canonical.restHipsHeight,
    boneRotations: canonical.bones,
    hipsTranslation: canonical.hipsTranslation,
    expressions: canonical.expressions,
  });
}
