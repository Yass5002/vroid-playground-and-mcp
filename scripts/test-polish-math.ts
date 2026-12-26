/**
 * Pure-Node verification suite for the Phase 5 & Motion Polish Studio pipeline.
 * Runs completely headless without WebGL or uploaded sample files:
 *   npx tsx scripts/test-polish-math.ts
 */
import * as THREE from 'three';
import { VRMAnimation } from '@pixiv/three-vrm-animation';
import {
  FINGER_BONE_NAMES,
  analyzeMotionClip,
  bakeMergedVrma,
  buildVrmaFromRetargetedMotion,
  normalizeRetargetConfig,
  retargetSourceMotion,
  retargetedMotionToVrmAnimation,
  vrmaToSourceMotion,
  type RetargetConfig,
  type SourceMotion,
  type VrmHumanBoneName,
} from '../src/core/retarget';

interface TestResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: TestResult[] = [];

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
}

/**
 * Builds a realistic synthetic GVHMR-style raw VRMAnimation:
 * - 22 body bones (no fingers, no expressions)
 * - Facing 180° backwards (-Z instead of +Z)
 * - Floating +0.24m above the floor with +0.06m linear upward vertical drift
 * - 6 isolated single-frame >25° jitter spikes across limbs & spine
 * - Subtle horizontal foot skate during stance
 * - Open loop seam between t=0 and t=end
 */
function buildSyntheticRawGvhmrVrma(): VRMAnimation {
  const fps = 30;
  const duration = 4.0;
  const frameCount = Math.round(duration * fps) + 1; // 121 frames
  const times = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    times[f] = f / fps;
  }

  const vrma = new VRMAnimation();
  vrma.duration = duration;

  const bodyBones: VrmHumanBoneName[] = [
    'hips',
    'spine',
    'chest',
    'neck',
    'head',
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
  ];

  const qBase = new THREE.Quaternion();
  const qTmp = new THREE.Quaternion();
  const eTmp = new THREE.Euler(0, 0, 0, 'XYZ');

  // Hips position: rest hips Y is ~0.93m; add +0.24m float + 0.06m upward drift + gentle horizontal drift
  const hipsPos = new Float32Array(frameCount * 3);
  for (let f = 0; f < frameCount; f++) {
    const u = f / (frameCount - 1);
    const t = times[f];
    const floatOffset = 0.24 + 0.06 * u;
    const bounce = 0.012 * Math.sin(t * Math.PI * 1.5);
    const swayX = 0.35 + 0.04 * Math.sin(t * 2.0) + 0.05 * u;
    const swayZ = -0.22 + 0.03 * Math.cos(t * 1.5) + 0.04 * u;
    hipsPos[f * 3] = swayX;
    hipsPos[f * 3 + 1] = 0.93 + floatOffset + bounce;
    hipsPos[f * 3 + 2] = swayZ;
  }
  vrma.humanoidTracks.translation.set(
    'hips',
    new THREE.VectorKeyframeTrack('hips.position', times, hipsPos),
  );

  const spikeFrames: Array<{ bone: VrmHumanBoneName; frame: number; deg: number }> = [
    { bone: 'leftUpperArm', frame: 18, deg: 34 },
    { bone: 'leftLowerArm', frame: 39, deg: 42 },
    { bone: 'rightUpperArm', frame: 55, deg: -36 },
    { bone: 'head', frame: 72, deg: 28 },
    { bone: 'spine', frame: 88, deg: 31 },
    { bone: 'rightLowerLeg', frame: 103, deg: -38 },
  ];

  for (const bone of bodyBones) {
    const values = new Float32Array(frameCount * 4);
    for (let f = 0; f < frameCount; f++) {
      const t = times[f];
      const u = f / (frameCount - 1);
      if (bone === 'hips') {
        // Backwards ~180° yaw + gentle sway + open end pose
        const yaw = Math.PI + 0.08 * Math.sin(t * 1.2) + 0.25 * u;
        eTmp.set(0.03 * Math.sin(t), yaw, 0.02 * Math.cos(t), 'YXZ');
        qBase.setFromEuler(eTmp);
      } else if (bone === 'leftUpperArm') {
        eTmp.set(0.1 * Math.sin(t * 1.8), 0.15 * u, -0.95 + 0.12 * Math.sin(t * 1.3), 'XYZ');
        qBase.setFromEuler(eTmp);
      } else if (bone === 'rightUpperArm') {
        eTmp.set(0.08 * Math.cos(t * 1.6), -0.1 * u, 0.95 + 0.1 * Math.cos(t * 1.4), 'XYZ');
        qBase.setFromEuler(eTmp);
      } else if (bone === 'spine') {
        eTmp.set(0.04 * Math.sin(t * 1.5), 0.08 * u, 0.03 * Math.cos(t), 'XYZ');
        qBase.setFromEuler(eTmp);
      } else if (bone === 'leftUpperLeg' || bone === 'rightUpperLeg') {
        const phase = bone === 'leftUpperLeg' ? 0 : Math.PI;
        eTmp.set(0.05 * Math.sin(t * 2.0 + phase), 0, 0, 'XYZ');
        qBase.setFromEuler(eTmp);
      } else {
        eTmp.set(0.02 * Math.sin(t * 1.1), 0.02 * Math.cos(t * 0.9), 0, 'XYZ');
        qBase.setFromEuler(eTmp);
      }

      // Inject isolated 1-frame spike
      const hit = spikeFrames.find((s) => s.bone === bone && s.frame === f);
      if (hit) {
        qTmp.setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(hit.deg));
        qBase.multiply(qTmp).normalize();
      }

      values[f * 4] = qBase.x;
      values[f * 4 + 1] = qBase.y;
      values[f * 4 + 2] = qBase.z;
      values[f * 4 + 3] = qBase.w;
    }

    vrma.humanoidTracks.rotation.set(
      bone,
      new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values),
    );
  }

  return vrma;
}

/**
 * Builds a minimal foreign Mixamo-style SourceMotion to verify FBX retargeting + poseTweaks + trim.
 */
function buildSyntheticForeignSource(): SourceMotion {
  const frameCount = 61;
  const times = new Float64Array(frameCount);
  const rotZeros = new Float64Array(frameCount);
  const armSwing = new Float64Array(frameCount);
  const hipsY = new Float64Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const t = f / 30;
    times[f] = t;
    armSwing[f] = 25 * Math.sin(t * Math.PI);
    hipsY[f] = 95 + 2 * Math.sin(t * Math.PI * 2); // cm
  }

  const makeNode = (
    id: string,
    name: string,
    parentId: string | null,
    childrenIds: string[],
    restLocalTranslation: [number, number, number],
    rotZ?: Float64Array,
    posY?: Float64Array,
  ) => ({
    id,
    name,
    parentId,
    childrenIds,
    restLocalTranslation,
    restLocalRotationDeg: [0, 0, 0] as [number, number, number],
    preRotationDeg: [0, 0, 0] as [number, number, number],
    postRotationDeg: [0, 0, 0] as [number, number, number],
    rotationOrder: 'XYZ' as const,
    rotationTrack: {
      x: { times, values: rotZeros },
      y: { times, values: rotZeros },
      z: { times, values: rotZ ?? rotZeros },
      defaultValues: [0, 0, 0] as [number, number, number],
    },
    ...(posY
      ? {
          translationTrack: {
            x: { times, values: rotZeros },
            y: { times, values: posY },
            z: { times, values: rotZeros },
            defaultValues: restLocalTranslation,
          },
        }
      : {}),
  });

  const nodes = {
    hips: makeNode('hips', 'mixamorig:Hips', null, ['spine', 'lULeg', 'rULeg'], [0, 95, 0], undefined, hipsY),
    spine: makeNode('spine', 'mixamorig:Spine', 'hips', ['head', 'lUArm', 'rUArm'], [0, 20, 0]),
    head: makeNode('head', 'mixamorig:Head', 'spine', [], [0, 45, 0]),
    lUArm: makeNode('lUArm', 'mixamorig:LeftArm', 'spine', ['lLArm'], [18, 35, 0], armSwing),
    lLArm: makeNode('lLArm', 'mixamorig:LeftForeArm', 'lUArm', ['lHand'], [28, 0, 0]),
    lHand: makeNode('lHand', 'mixamorig:LeftHand', 'lLArm', [], [25, 0, 0]),
    rUArm: makeNode('rUArm', 'mixamorig:RightArm', 'spine', ['rLArm'], [-18, 35, 0]),
    rLArm: makeNode('rLArm', 'mixamorig:RightForeArm', 'rUArm', ['rHand'], [-28, 0, 0]),
    rHand: makeNode('rHand', 'mixamorig:RightHand', 'rLArm', [], [-25, 0, 0]),
    lULeg: makeNode('lULeg', 'mixamorig:LeftUpLeg', 'hips', ['lLLeg'], [10, -5, 0]),
    lLLeg: makeNode('lLLeg', 'mixamorig:LeftLeg', 'lULeg', ['lFoot'], [0, -42, 0]),
    lFoot: makeNode('lFoot', 'mixamorig:LeftFoot', 'lLLeg', [], [0, -40, 0]),
    rULeg: makeNode('rULeg', 'mixamorig:RightUpLeg', 'hips', ['rLLeg'], [-10, -5, 0]),
    rLLeg: makeNode('rLLeg', 'mixamorig:RightLeg', 'rULeg', ['rFoot'], [0, -42, 0]),
    rFoot: makeNode('rFoot', 'mixamorig:RightFoot', 'rLLeg', [], [0, -40, 0]),
  };

  return {
    format: 'fbx',
    name: 'SyntheticMixamo',
    fileName: 'SyntheticMixamo.fbx',
    unitScale: 0.01,
    coordBasisMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    times,
    duration: 2.0,
    fpsEstimate: 30,
    rootNodeIds: ['hips'],
    nodes,
    orderedNodeIds: Object.keys(nodes),
    hasAnimationCurves: true,
    curveCount: 45,
  };
}

function parseGlbJsonChunk(bytes: Uint8Array): Record<string, unknown> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'glTF') {
    throw new Error(`Invalid GLB magic: ${magic}`);
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Unexpected GLB version: ${version}`);
  }
  const jsonChunkLen = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  if (jsonChunkType !== 0x4e4f534a) {
    throw new Error(`Expected JSON chunk first, got 0x${jsonChunkType.toString(16)}`);
  }
  const jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jsonChunkLen));
  return JSON.parse(jsonText) as Record<string, unknown>;
}

function main() {
  // 1. Ingest raw GVHMR-style .vrma
  const rawVrma = buildSyntheticRawGvhmrVrma();
  const sourceMotion = vrmaToSourceMotion(rawVrma, {
    name: 'GVHMR_Test',
    fileName: 'GVHMR_Test.vrma',
  });
  check(
    'vrma.ingest',
    Boolean(sourceMotion.isNativeVrm) &&
      sourceMotion.orderedNodeIds.length === 21 &&
      Math.abs(sourceMotion.duration - 4.0) < 1e-3,
    `nodes=${sourceMotion.orderedNodeIds.length}, frames=${sourceMotion.times.length}, duration=${sourceMotion.duration.toFixed(2)}s`,
  );

  // 2. Analyze raw clip (zero-drift untouched state via bypassRaw: true)
  const rawConfig = normalizeRetargetConfig({ bypassRaw: true });
  const rawMotion = retargetSourceMotion(sourceMotion, rawConfig, {
    hasUpperChest: true,
    restHipsY: 0.93,
  });
  const rawDiag = analyzeMotionClip(rawMotion, {
    format: 'vrma',
    evaluatedAs: 'raw',
  });

  check(
    'diagnostics.rawDetectsIssues',
    rawDiag.isBackwards &&
      rawDiag.floatingFrameRatio > 0.5 &&
      Math.abs(rawDiag.verticalDriftM) > 0.03 &&
      rawDiag.spikeCount >= 6 &&
      !rawDiag.hasFingers &&
      !rawDiag.hasExpressions &&
      rawDiag.hasRecommendedFixes,
    `facing=${rawDiag.facingAngleDeg}°, floor=${(rawDiag.medianSoleClearanceM * 100).toFixed(1)}cm, drift=${(rawDiag.verticalDriftM * 100).toFixed(1)}cm, spikes=${rawDiag.spikeCount}, issues=${rawDiag.issues.map((i) => i.id).join(',')}`,
  );

  // 3. Apply Auto-Polish recommendedPatch + windowed hand peace sign + happy expression + loop blend + decimation
  const rec = rawDiag.recommendedPatch;
  const polishConfig: RetargetConfig = normalizeRetargetConfig({
    ...rec,
    hands: {
      ...(rec.hands ?? {
        leftPreset: 'relaxed',
        rightPreset: 'relaxed',
        strength: 0.9,
        overrideExisting: false,
        windows: [],
      }),
      windows: [
        {
          id: 'win-peace',
          hand: 'right',
          preset: 'peace',
          strength: 1,
          startSec: 1.5,
          endSec: 2.5,
          fadeInSec: 0.2,
          fadeOutSec: 0.2,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
    },
    face: {
      ...(rec.face ?? {
        autoBlink: true,
        blinkIntervalSec: 3.4,
        blinkDurationSec: 0.14,
        expressions: [],
      }),
      autoBlink: true,
      blinkIntervalSec: 2.0,
      blinkDurationSec: 0.14,
      expressions: [
        {
          id: 'expr-happy',
          expression: 'happy',
          peakWeight: 0.85,
          startSec: 1.0,
          endSec: 3.0,
          fadeInSec: 0.25,
          fadeOutSec: 0.25,
          ease: 'smoothstep',
          enabled: true,
        },
      ],
    },
    cleanup: {
      trimStartSec: 0,
      trimEndSec: null,
      loopBlendSec: 0.35,
      decimateEnabled: true,
      decimateRotationDeg: 0.35,
      decimatePositionMm: 1.5,
    },
  });

  const polishedMotion = retargetSourceMotion(sourceMotion, polishConfig, {
    hasUpperChest: true,
    restHipsY: 0.93,
  });
  const polishedDiag = analyzeMotionClip(polishedMotion, {
    format: 'vrma',
    evaluatedAs: 'polished',
  });

  check(
    'polish.orientationFixed',
    !polishedDiag.isBackwards && Math.abs(polishedDiag.facingAngleDeg) < 20,
    `facing=${polishedDiag.facingAngleDeg}° (was ${rawDiag.facingAngleDeg}°), rootYaw=${polishedMotion.appliedRootYawDeg}°`,
  );

  check(
    'polish.groundingAndDriftFixed',
    Math.abs(polishedDiag.medianSoleClearanceM) < 0.025 &&
      Math.abs(polishedDiag.verticalDriftM) < 0.015,
    `floor=${(polishedDiag.medianSoleClearanceM * 100).toFixed(2)}cm (was ${(rawDiag.medianSoleClearanceM * 100).toFixed(1)}cm), drift=${(polishedDiag.verticalDriftM * 100).toFixed(2)}cm (was ${(rawDiag.verticalDriftM * 100).toFixed(1)}cm)`,
  );

  check(
    'polish.denoiseRemovedSpikes',
    polishedDiag.spikeCount === 0 && polishedMotion.spikesRemoved >= 6,
    `remainingSpikes=${polishedDiag.spikeCount}, spikesRemoved=${polishedMotion.spikesRemoved}`,
  );

  // Verify 30 fingers synthesized and peace sign window differentiates right index vs ring curl
  const fingerSet = new Set<string>(FINGER_BONE_NAMES);
  const synthesizedFingers = polishedMotion.bones.filter((b) => fingerSet.has(b.vrmBone));
  const rIndex = polishedMotion.bones.find((b) => b.vrmBone === 'rightIndexProximal');
  const rRing = polishedMotion.bones.find((b) => b.vrmBone === 'rightRingProximal');
  const sampleAngleAt = (bone: typeof rIndex, targetTime: number): number => {
    if (!bone) return 0;
    const tArr = bone.times ?? polishedMotion.times;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < tArr.length; i++) {
      const d = Math.abs(tArr[i] - targetTime);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const q = new THREE.Quaternion(
      bone.rotations[bestIdx * 4],
      bone.rotations[bestIdx * 4 + 1],
      bone.rotations[bestIdx * 4 + 2],
      bone.rotations[bestIdx * 4 + 3],
    );
    return 2 * Math.acos(Math.min(1, Math.abs(q.w))) * (180 / Math.PI);
  };
  const indexPeaceDeg = sampleAngleAt(rIndex, 2.0);
  const ringPeaceDeg = sampleAngleAt(rRing, 2.0);
  check(
    'polish.handsAndPeaceWindow',
    synthesizedFingers.length === 30 && ringPeaceDeg > indexPeaceDeg + 35,
    `fingers=${synthesizedFingers.length}, t=2.0s rightIndex=${indexPeaceDeg.toFixed(1)}° vs rightRing=${ringPeaceDeg.toFixed(1)}°`,
  );

  // Verify expressions (autoBlink + happy window)
  const blinkTrack = polishedMotion.expressions.find((e) => e.name === 'blink');
  const happyTrack = polishedMotion.expressions.find((e) => e.name === 'happy');
  const maxVal = (arr?: Float32Array) =>
    arr ? arr.reduce((m, v) => (v > m ? v : m), 0) : 0;
  check(
    'polish.faceExpressions',
    Boolean(blinkTrack) &&
      Boolean(happyTrack) &&
      maxVal(blinkTrack?.values) >= 0.7 &&
      maxVal(happyTrack?.values) >= 0.8,
    `tracks=${polishedMotion.expressions.map((e) => e.name).join(',')}, blinkPeak=${maxVal(blinkTrack?.values).toFixed(2)}, happyPeak=${maxVal(happyTrack?.values).toFixed(2)}`,
  );

  // Verify loop seam and keyframe compression
  check(
    'polish.loopSeamAndDecimation',
    polishedDiag.loopSeam.maxBoneAngleDeg < 2.0 &&
      polishedMotion.compression.decimated &&
      polishedMotion.compression.reductionPercent >= 20,
    `loopGap=${polishedDiag.loopSeam.maxBoneAngleDeg.toFixed(2)}°, compression=${polishedMotion.compression.rawKeyframes}->${polishedMotion.compression.optimizedKeyframes} (-${polishedMotion.compression.reductionPercent}%)`,
  );

  // 4. Verify bypassRaw restores exact raw metrics without discarding polishConfig
  const bypassMotion = retargetSourceMotion(
    sourceMotion,
    { ...polishConfig, bypassRaw: true },
    { hasUpperChest: true, restHipsY: 0.93 },
  );
  const bypassDiag = analyzeMotionClip(bypassMotion, {
    format: 'vrma',
    evaluatedAs: 'raw',
  });
  check(
    'polish.bypassRawExactParity',
    bypassMotion.bypassRaw &&
      Math.abs(bypassDiag.facingAngleDeg - rawDiag.facingAngleDeg) < 0.2 &&
      Math.abs(bypassDiag.medianSoleClearanceM - rawDiag.medianSoleClearanceM) < 0.002 &&
      bypassDiag.fingerBoneCount === 0 &&
      bypassDiag.expressionCount === 0,
    `rawFacing=${bypassDiag.facingAngleDeg}°, floor=${(bypassDiag.medianSoleClearanceM * 100).toFixed(1)}cm, fingers=${bypassDiag.fingerBoneCount}`,
  );

  // 5. Verify live VRMAnimation conversion preserves expressions + binary GLB export (direct + merged baker)
  const liveVrma = retargetedMotionToVrmAnimation(polishedMotion);
  const glbBytes = buildVrmaFromRetargetedMotion(polishedMotion);
  const glbJson = parseGlbJsonChunk(glbBytes);
  const ext = (glbJson.extensions as Record<string, unknown>)?.VRMC_vrm_animation as
    | {
        humanoid?: { humanBones?: Record<string, unknown> };
        expressions?: { preset?: Record<string, unknown> };
      }
    | undefined;
  const exportedBoneCount = Object.keys(ext?.humanoid?.humanBones ?? {}).length;
  const exportedPresetExprs = Object.keys(ext?.expressions?.preset ?? {});

  check(
    'export.vrmaBinaryWithHandsAndFace',
    liveVrma.expressionTracks.preset.has('blink') &&
      liveVrma.expressionTracks.preset.has('happy') &&
      exportedBoneCount === 51 &&
      exportedPresetExprs.includes('blink') &&
      exportedPresetExprs.includes('happy'),
    `bytes=${glbBytes.byteLength}, bones=${exportedBoneCount}, presetExprs=[${exportedPresetExprs.join(',')}]`,
  );

  // Also test bakeMergedVrma with an extra Look expression override
  const baseBoneMap = new Map<VrmHumanBoneName, { times: Float32Array; values: Float32Array }>();
  for (const b of polishedMotion.bones) {
    baseBoneMap.set(b.vrmBone, {
      times: b.times ?? polishedMotion.times,
      values: b.rotations,
    });
  }
  const baseExprMap = new Map<string, { times: Float32Array; values: Float32Array }>();
  for (const e of polishedMotion.expressions) {
    baseExprMap.set(e.name, {
      times: e.times ?? polishedMotion.times,
      values: e.values,
    });
  }
  const mergedBake = bakeMergedVrma({
    name: 'GVHMR_Merged',
    base: {
      name: 'GVHMR_Merged',
      duration: polishedMotion.duration,
      restHipsHeight: polishedMotion.restHipsHeight,
      bones: baseBoneMap,
      hipsPosition: {
        times: polishedMotion.hipsTimes ?? polishedMotion.times,
        values: polishedMotion.hipsPositions,
      },
      expressions: baseExprMap,
    },
    layers: [],
    lookExpressions: { relaxed: 0.4 },
    optimize: true,
    decimateRotationDeg: 0.35,
    decimatePositionMm: 1.5,
  });
  const mergedJson = parseGlbJsonChunk(mergedBake.bytes);
  const mergedExt = (mergedJson.extensions as Record<string, unknown>)?.VRMC_vrm_animation as
    | { expressions?: { preset?: Record<string, unknown> } }
    | undefined;
  const mergedExprs = Object.keys(mergedExt?.expressions?.preset ?? {});
  check(
    'export.mergedVrmaPreservesExpressions',
    mergedExprs.includes('blink') &&
      mergedExprs.includes('happy') &&
      mergedExprs.includes('relaxed') &&
      mergedBake.stats.optimizedKeyframes <= mergedBake.stats.rawKeyframes,
    `bytes=${mergedBake.bytes.byteLength}, exprs=[${mergedExprs.join(',')}], reduction=-${mergedBake.stats.reductionPercent}%`,
  );

  // 6. Verify foreign Mixamo FBX-like source still retargets cleanly with poseTweak + trim + hands
  const foreignSource = buildSyntheticForeignSource();
  const foreignMotion = retargetSourceMotion(
    foreignSource,
    normalizeRetargetConfig({
      grounding: { mode: 'clamp', removeDrift: false, footOffsetMm: 0, antiSkate: 0 },
      hands: {
        leftPreset: 'relaxed',
        rightPreset: 'relaxed',
        strength: 0.8,
        overrideExisting: false,
        windows: [],
      },
      poseTweaks: [
        {
          id: 'arm-lift',
          bone: 'leftLowerArm',
          startSec: 0.4,
          endSec: 1.2,
          fadeInSec: 0.2,
          fadeOutSec: 0.2,
          rotationDeg: [0, 35, 0],
          space: 'local',
          ease: 'smoothstep',
          enabled: true,
        },
      ],
      cleanup: {
        trimStartSec: 0.2,
        trimEndSec: 1.6,
        loopBlendSec: 0,
        decimateEnabled: true,
        decimateRotationDeg: 0.35,
        decimatePositionMm: 1.5,
      },
    }),
    { hasUpperChest: false, restHipsY: 0.95 },
  );
  check(
    'foreignFbx.retargetTrimTweakHands',
    foreignMotion.trimmed &&
      Math.abs(foreignMotion.duration - 1.4) < 0.05 &&
      foreignMotion.activePoseTweaks === 1 &&
      foreignMotion.synthesizedFingerBones === 30,
    `duration=${foreignMotion.duration.toFixed(2)}s, tweaks=${foreignMotion.activePoseTweaks}, fingers=${foreignMotion.synthesizedFingerBones}`,
  );

  const passed = results.filter((r) => r.ok).length;
  console.log(`\nPolish math suite summary: ${passed}/${results.length} passed`);
  if (passed !== results.length) {
    process.exitCode = 1;
  }
}

main();
