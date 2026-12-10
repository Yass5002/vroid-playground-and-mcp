import * as THREE from 'three';
import {
  encodeVrmaBinary,
  type VrmaBoneNodeInput,
  type VrmaBoneRotationTrackInput,
  type VrmaExpressionTrackInput,
} from '../vrmaEncoder';
import type { VrmaExportStats } from '../types';
import {
  decimateQuaternionTrack,
  decimateScalarTrack,
  decimateVec3Track,
  enforceQuaternionContinuity,
  sampleQuaternionTrackAt,
  sampleScalarTrackAt,
  sampleVec3TrackAt,
} from './postProcess';
import type { VrmHumanBoneName } from './types';

export interface NormalizedQuatTrack {
  times: Float32Array;
  values: Float32Array;
}

export interface NormalizedVec3Track {
  times: Float32Array;
  values: Float32Array;
}

export interface NormalizedScalarTrack {
  times: Float32Array;
  values: Float32Array;
}

/**
 * Canonical VRM 1.0 animation track bundle (independent of source format: .fbx, .vrma, .json).
 */
export interface NormalizedAnimationTracks {
  name: string;
  duration: number;
  restHipsHeight: number;
  boneNodes?: VrmaBoneNodeInput[];
  bones: Map<VrmHumanBoneName, NormalizedQuatTrack>;
  hipsPosition?: NormalizedVec3Track;
  expressions: Map<string, NormalizedScalarTrack>;
}

export interface MergedLayerInput {
  name: string;
  weight: number;
  additive: boolean;
  tracks: NormalizedAnimationTracks;
}

export interface MergedVrmaBakeOptions {
  name?: string;
  base: NormalizedAnimationTracks;
  layers?: MergedLayerInput[];
  /** Static Look expression weights (> 0) to bake when no animated track drives that expression. */
  lookExpressions?: Record<string, number>;
  /** Optional loop-seam crossfade duration applied after merging layers & expressions. */
  loopBlendSec?: number;
  /** Whether to run error-bounded keyframe decimation on all output tracks. */
  optimize?: boolean;
  decimateRotationDeg?: number;
  decimatePositionMm?: number;
  decimateExpression?: number;
}

export interface MergedVrmaBakeResult {
  bytes: Uint8Array;
  stats: VrmaExportStats;
}

const IDENTITY_QUAT = new THREE.Quaternion(0, 0, 0, 1);

function mapLayerTime(t: number, layerDuration: number): number {
  if (layerDuration <= 1e-4) return 0;
  if (t <= layerDuration + 1e-4) return Math.min(t, layerDuration);
  return t % layerDuration;
}

function buildMergedTimestamps(
  duration: number,
  trackLists: Array<{ times: Float32Array; loopDuration?: number }>,
  loopBlendSec: number,
): Float32Array {
  const raw: number[] = [0, duration];

  for (const item of trackLists) {
    const srcTimes = item.times;
    const loopD = item.loopDuration;
    if (loopD && loopD > 1e-4 && loopD < duration - 1e-3) {
      // Layer loops within base duration: emit keyframes across every loop cycle
      const cycles = Math.ceil(duration / loopD);
      for (let c = 0; c < cycles; c++) {
        const offset = c * loopD;
        for (let i = 0; i < srcTimes.length; i++) {
          const t = offset + srcTimes[i];
          if (t >= 0 && t <= duration + 1e-4) {
            raw.push(Math.min(duration, t));
          }
        }
      }
    } else {
      for (let i = 0; i < srcTimes.length; i++) {
        const t = srcTimes[i];
        if (t >= 0 && t <= duration + 1e-4) {
          raw.push(Math.min(duration, t));
        }
      }
    }
  }

  // Ensure smooth dense sampling inside loop-seam blend window if enabled
  if (loopBlendSec > 1e-4 && duration > 1e-3) {
    const appliedL = Math.min(loopBlendSec, duration * 0.49);
    const startBlend = duration - appliedL;
    const step = 1 / 30;
    for (let t = startBlend; t < duration; t += step) {
      raw.push(t);
    }
  }

  raw.sort((a, b) => a - b);

  // Deduplicate timestamps within 0.25 ms
  const deduped: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (deduped.length === 0 || t - deduped[deduped.length - 1] > 2.5e-4) {
      deduped.push(t);
    }
  }
  if (deduped.length > 0 && Math.abs(deduped[deduped.length - 1] - duration) > 1e-4) {
    deduped.push(duration);
  }
  return new Float32Array(deduped);
}

/**
 * Bakes a base animation together with active normal/additive layers, facial expression
 * tracks (from layers or static Look overrides), optional loop-seam crossfading, and
 * optional error-bounded keyframe decimation into a single spec-compliant `.vrma` binary.
 */
export function bakeMergedVrma(options: MergedVrmaBakeOptions): MergedVrmaBakeResult {
  const base = options.base;
  const clipName = options.name?.trim() || base.name || 'Merged Animation';
  const duration = Math.max(base.duration, 0.001);
  const activeLayers = (options.layers ?? []).filter((l) => l.weight > 1e-4);
  const loopBlendSec =
    typeof options.loopBlendSec === 'number' && options.loopBlendSec > 1e-4
      ? Math.min(options.loopBlendSec, duration * 0.49)
      : 0;
  const optimize = Boolean(options.optimize);
  const rotTolDeg = options.decimateRotationDeg ?? 0.35;
  const posTolM = (options.decimatePositionMm ?? 1.5) / 1000;
  const exprTol = options.decimateExpression ?? 0.005;

  // Collect union of all humanoid bones across base and active layers
  const allBones = new Set<VrmHumanBoneName>();
  for (const bone of base.bones.keys()) allBones.add(bone);
  for (const layer of activeLayers) {
    for (const bone of layer.tracks.bones.keys()) allBones.add(bone);
  }

  const finalBoneTracks: VrmaBoneRotationTrackInput[] = [];
  let rawKeyframes = 0;
  let optimizedKeyframes = 0;

  const qAcc = new THREE.Quaternion();
  const qLayer = new THREE.Quaternion();
  const qRef = new THREE.Quaternion();
  const qDelta = new THREE.Quaternion();
  const qStep = new THREE.Quaternion();
  const qFirst = new THREE.Quaternion();

  for (const bone of allBones) {
    const baseTrack = base.bones.get(bone);
    const touchingLayers = activeLayers.filter((l) => l.tracks.bones.has(bone));

    let mergedTimes: Float32Array;
    let mergedQuats: Float32Array;

    if (baseTrack && touchingLayers.length === 0 && loopBlendSec <= 1e-4) {
      mergedTimes = baseTrack.times.slice();
      mergedQuats = baseTrack.values.slice();
    } else {
      const timeSources: Array<{ times: Float32Array; loopDuration?: number }> = [];
      if (baseTrack) timeSources.push({ times: baseTrack.times });
      for (const layer of touchingLayers) {
        const lt = layer.tracks.bones.get(bone)!;
        timeSources.push({ times: lt.times, loopDuration: layer.tracks.duration });
      }
      mergedTimes = buildMergedTimestamps(duration, timeSources, loopBlendSec);
      const count = mergedTimes.length;
      mergedQuats = new Float32Array(count * 4);

      // Precompute additive reference frame 0 per touching additive layer
      const layerRefQuats = new Map<MergedLayerInput, THREE.Quaternion>();
      for (const layer of touchingLayers) {
        if (layer.additive) {
          const lt = layer.tracks.bones.get(bone)!;
          layerRefQuats.set(
            layer,
            sampleQuaternionTrackAt(lt.times, lt.values, 0, new THREE.Quaternion()).invert(),
          );
        }
      }

      for (let i = 0; i < count; i++) {
        const t = mergedTimes[i];
        if (baseTrack) {
          sampleQuaternionTrackAt(baseTrack.times, baseTrack.values, t, qAcc);
        } else {
          qAcc.identity();
        }

        for (const layer of touchingLayers) {
          const lt = layer.tracks.bones.get(bone)!;
          const tL = mapLayerTime(t, layer.tracks.duration);
          sampleQuaternionTrackAt(lt.times, lt.values, tL, qLayer);
          const w = Math.max(0, Math.min(1, layer.weight));

          if (layer.additive) {
            const refInv = layerRefQuats.get(layer)!;
            qDelta.copy(refInv).multiply(qLayer).normalize();
            if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
            qStep.copy(IDENTITY_QUAT).slerp(qDelta, w).normalize();
            qAcc.multiply(qStep).normalize();
          } else {
            if (qAcc.dot(qLayer) < 0) {
              qLayer.set(-qLayer.x, -qLayer.y, -qLayer.z, -qLayer.w);
            }
            qAcc.slerp(qLayer, w).normalize();
          }
        }

        const o = i * 4;
        mergedQuats[o] = qAcc.x;
        mergedQuats[o + 1] = qAcc.y;
        mergedQuats[o + 2] = qAcc.z;
        mergedQuats[o + 3] = qAcc.w;
      }

      if (loopBlendSec > 1e-4 && count >= 3) {
        const blendStart = duration - loopBlendSec;
        qFirst.set(mergedQuats[0], mergedQuats[1], mergedQuats[2], mergedQuats[3]).normalize();
        for (let i = 0; i < count; i++) {
          const t = mergedTimes[i];
          if (t < blendStart - 1e-6) continue;
          const u = Math.max(0, Math.min(1, (t - blendStart) / loopBlendSec));
          const w = u * u * (3 - 2 * u);
          const o = i * 4;
          qAcc.set(mergedQuats[o], mergedQuats[o + 1], mergedQuats[o + 2], mergedQuats[o + 3]).normalize();
          if (qAcc.dot(qFirst) < 0) {
            qAcc.set(-qAcc.x, -qAcc.y, -qAcc.z, -qAcc.w);
          }
          qAcc.slerp(qFirst, w).normalize();
          mergedQuats[o] = qAcc.x;
          mergedQuats[o + 1] = qAcc.y;
          mergedQuats[o + 2] = qAcc.z;
          mergedQuats[o + 3] = qAcc.w;
        }
      }

      enforceQuaternionContinuity(mergedQuats, count);
    }

    rawKeyframes += mergedTimes.length;
    if (optimize && mergedTimes.length > 2) {
      const dec = decimateQuaternionTrack(mergedTimes, mergedQuats, rotTolDeg);
      mergedTimes = dec.times;
      mergedQuats = dec.values;
    }
    optimizedKeyframes += mergedTimes.length;

    finalBoneTracks.push({
      bone,
      times: Array.from(mergedTimes),
      quaternions: Array.from(mergedQuats),
    });
  }

  // Merge hips translation
  const baseHips = base.hipsPosition;
  const hipsLayers = activeLayers.filter((l) => Boolean(l.tracks.hipsPosition));
  let finalHipsTranslation: { times: number[]; positions: number[] } | undefined;

  if (baseHips || hipsLayers.length > 0) {
    let hipsTimes: Float32Array;
    let hipsVals: Float32Array;

    if (baseHips && hipsLayers.length === 0 && loopBlendSec <= 1e-4) {
      hipsTimes = baseHips.times.slice();
      hipsVals = baseHips.values.slice();
    } else {
      const timeSources: Array<{ times: Float32Array; loopDuration?: number }> = [];
      if (baseHips) timeSources.push({ times: baseHips.times });
      for (const layer of hipsLayers) {
        timeSources.push({
          times: layer.tracks.hipsPosition!.times,
          loopDuration: layer.tracks.duration,
        });
      }
      hipsTimes = buildMergedTimestamps(duration, timeSources, loopBlendSec);
      const count = hipsTimes.length;
      hipsVals = new Float32Array(count * 3);

      const vAcc = new THREE.Vector3();
      const vLayer = new THREE.Vector3();
      const layerRefPos = new Map<MergedLayerInput, THREE.Vector3>();
      for (const layer of hipsLayers) {
        if (layer.additive) {
          const lh = layer.tracks.hipsPosition!;
          layerRefPos.set(
            layer,
            sampleVec3TrackAt(lh.times, lh.values, 0, new THREE.Vector3()),
          );
        }
      }

      for (let i = 0; i < count; i++) {
        const t = hipsTimes[i];
        if (baseHips) {
          sampleVec3TrackAt(baseHips.times, baseHips.values, t, vAcc);
        } else {
          vAcc.set(0, base.restHipsHeight, 0);
        }

        for (const layer of hipsLayers) {
          const lh = layer.tracks.hipsPosition!;
          const tL = mapLayerTime(t, layer.tracks.duration);
          sampleVec3TrackAt(lh.times, lh.values, tL, vLayer);
          const w = Math.max(0, Math.min(1, layer.weight));
          if (layer.additive) {
            const ref = layerRefPos.get(layer)!;
            vAcc.x += (vLayer.x - ref.x) * w;
            vAcc.y += (vLayer.y - ref.y) * w;
            vAcc.z += (vLayer.z - ref.z) * w;
          } else {
            const heightScale =
              layer.tracks.restHipsHeight > 0.05
                ? base.restHipsHeight / layer.tracks.restHipsHeight
                : 1;
            vAcc.x = vAcc.x + (vLayer.x * heightScale - vAcc.x) * w;
            vAcc.y = vAcc.y + (vLayer.y * heightScale - vAcc.y) * w;
            vAcc.z = vAcc.z + (vLayer.z * heightScale - vAcc.z) * w;
          }
        }

        const o = i * 3;
        hipsVals[o] = vAcc.x;
        hipsVals[o + 1] = vAcc.y;
        hipsVals[o + 2] = vAcc.z;
      }

      if (loopBlendSec > 1e-4 && count >= 3) {
        const blendStart = duration - loopBlendSec;
        const x0 = hipsVals[0];
        const y0 = hipsVals[1];
        const z0 = hipsVals[2];
        for (let i = 0; i < count; i++) {
          const t = hipsTimes[i];
          if (t < blendStart - 1e-6) continue;
          const u = Math.max(0, Math.min(1, (t - blendStart) / loopBlendSec));
          const w = u * u * (3 - 2 * u);
          const o = i * 3;
          hipsVals[o] = hipsVals[o] + (x0 - hipsVals[o]) * w;
          hipsVals[o + 1] = hipsVals[o + 1] + (y0 - hipsVals[o + 1]) * w;
          hipsVals[o + 2] = hipsVals[o + 2] + (z0 - hipsVals[o + 2]) * w;
        }
      }
    }

    rawKeyframes += hipsTimes.length;
    if (optimize && hipsTimes.length > 2) {
      const dec = decimateVec3Track(hipsTimes, hipsVals, posTolM);
      hipsTimes = dec.times;
      hipsVals = dec.values;
    }
    optimizedKeyframes += hipsTimes.length;

    finalHipsTranslation = {
      times: Array.from(hipsTimes),
      positions: Array.from(hipsVals),
    };
  }

  // Merge facial expressions (base expressions + active layer expressions + optional static Look expressions)
  const allExpressions = new Set<string>();
  for (const name of base.expressions.keys()) allExpressions.add(name);
  for (const layer of activeLayers) {
    for (const name of layer.tracks.expressions.keys()) allExpressions.add(name);
  }
  if (options.lookExpressions) {
    for (const [name, weight] of Object.entries(options.lookExpressions)) {
      if (typeof weight === 'number' && Number.isFinite(weight) && weight > 0.001) {
        allExpressions.add(name);
      }
    }
  }

  const finalExpressions: VrmaExpressionTrackInput[] = [];
  for (const exprName of allExpressions) {
    const baseExpr = base.expressions.get(exprName);
    const exprLayers = activeLayers.filter((l) => l.tracks.expressions.has(exprName));
    const staticLookWeight = options.lookExpressions?.[exprName];

    let exprTimes: Float32Array;
    let exprVals: Float32Array;

    if (!baseExpr && exprLayers.length === 0) {
      // Static Look expression only
      const w = Math.max(0, Math.min(1, staticLookWeight ?? 0));
      if (w <= 0.001) continue;
      exprTimes = new Float32Array([0, duration]);
      exprVals = new Float32Array([w, w]);
    } else if (baseExpr && exprLayers.length === 0 && loopBlendSec <= 1e-4) {
      exprTimes = baseExpr.times.slice();
      exprVals = baseExpr.values.slice();
    } else {
      const timeSources: Array<{ times: Float32Array; loopDuration?: number }> = [];
      if (baseExpr) timeSources.push({ times: baseExpr.times });
      for (const layer of exprLayers) {
        const le = layer.tracks.expressions.get(exprName)!;
        timeSources.push({ times: le.times, loopDuration: layer.tracks.duration });
      }
      exprTimes = buildMergedTimestamps(duration, timeSources, loopBlendSec);
      const count = exprTimes.length;
      exprVals = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const t = exprTimes[i];
        let acc = baseExpr ? sampleScalarTrackAt(baseExpr.times, baseExpr.values, t) : 0;
        let hasValue = Boolean(baseExpr);

        for (const layer of exprLayers) {
          const le = layer.tracks.expressions.get(exprName)!;
          const tL = mapLayerTime(t, layer.tracks.duration);
          const vLayer = sampleScalarTrackAt(le.times, le.values, tL);
          const w = Math.max(0, Math.min(1, layer.weight));
          if (layer.additive) {
            const v0 = sampleScalarTrackAt(le.times, le.values, 0);
            acc = Math.max(0, Math.min(1, acc + (vLayer - v0) * w));
            hasValue = true;
          } else if (!hasValue) {
            acc = Math.max(0, Math.min(1, vLayer * w));
            hasValue = true;
          } else {
            acc = Math.max(0, Math.min(1, acc * (1 - w) + vLayer * w));
          }
        }
        exprVals[i] = acc;
      }

      if (loopBlendSec > 1e-4 && count >= 3) {
        const blendStart = duration - loopBlendSec;
        const v0 = exprVals[0];
        for (let i = 0; i < count; i++) {
          const t = exprTimes[i];
          if (t < blendStart - 1e-6) continue;
          const u = Math.max(0, Math.min(1, (t - blendStart) / loopBlendSec));
          const w = u * u * (3 - 2 * u);
          exprVals[i] = exprVals[i] + (v0 - exprVals[i]) * w;
        }
      }
    }

    rawKeyframes += exprTimes.length;
    if (optimize && exprTimes.length > 2) {
      const dec = decimateScalarTrack(exprTimes, exprVals, exprTol);
      exprTimes = dec.times;
      exprVals = dec.values;
    }
    optimizedKeyframes += exprTimes.length;

    finalExpressions.push({
      name: exprName,
      times: Array.from(exprTimes),
      weights: Array.from(exprVals),
    });
  }

  // Silence unused variable lint check if qRef wasn't needed outside helper
  void qRef;

  const bytes = encodeVrmaBinary({
    name: clipName,
    restHipsHeight: base.restHipsHeight,
    boneNodes: base.boneNodes,
    boneRotations: finalBoneTracks,
    hipsTranslation: finalHipsTranslation,
    expressions: finalExpressions,
  });

  const reductionPercent =
    rawKeyframes > 0
      ? Math.round(((rawKeyframes - optimizedKeyframes) / rawKeyframes) * 1000) / 10
      : 0;

  const lookCount = options.lookExpressions
    ? Object.values(options.lookExpressions).filter((v) => typeof v === 'number' && v > 1e-4).length
    : 0;

  return {
    bytes,
    stats: {
      duration: Math.round(duration * 1000) / 1000,
      boneCount: finalBoneTracks.length,
      expressionCount: finalExpressions.length,
      mergedLayerCount: activeLayers.length,
      mergedLayerNames: activeLayers.map((l) => l.name),
      includedLookExpressions: lookCount,
      rawKeyframes,
      optimizedKeyframes,
      reductionPercent,
      decimated: optimize,
      loopBlendedSec: Math.round(loopBlendSec * 1000) / 1000,
      trimmed: false,
    },
  };
}
