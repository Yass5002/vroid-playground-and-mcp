import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const USE_STDIO = process.argv.includes('--stdio');
const MCP_URL = process.env.VRM_BENCH_MCP_URL?.trim() || 'http://127.0.0.1:3000/mcp';
const SAVE_SHOT_DIR = process.env.SAVE_SCREENSHOT_DIR?.trim() || '';
const BLOW_A_KISS_SOURCE = path.resolve('fixtures/Blow_A_Kiss_09d28cea.txt');

interface StepResult {
  name: string;
  ok: boolean;
  detail: string;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface PoseData {
  activeClipId: string | null;
  activeClipName: string | null;
  timeSec: number;
  duration: number;
  face: {
    headBone: Vec3;
    eyesCenter: Vec3;
    mouthCenter: Vec3;
    chin: Vec3;
    forward: Vec3;
    right: Vec3;
    up: Vec3;
  } | null;
  hands: {
    left: {
      wristPosition: Vec3;
      palmCenter: Vec3;
      fingertipsPosition: Vec3;
      palmNormal: Vec3;
      palmFacingCameraDot: number;
      toMouth: {
        palmDistanceM: number;
        fingertipsDistanceM: number;
        palmOffsetInFaceFrame: { right: number; up: number; forward: number };
        fingertipsOffsetInFaceFrame: { right: number; up: number; forward: number };
        palmFacingMouthAngleDeg: number;
      } | null;
    } | null;
    right: {
      wristPosition: Vec3;
      palmCenter: Vec3;
      fingertipsPosition: Vec3;
      toMouth: {
        palmDistanceM: number;
        fingertipsDistanceM: number;
        palmFacingMouthAngleDeg: number;
      } | null;
    } | null;
  };
  feet: {
    minSoleClearanceM: number | null;
    leftSoleClearanceM: number | null;
    rightSoleClearanceM: number | null;
  };
  bones: Record<string, { position: Vec3 }>;
  activeExpressions: Record<string, number>;
}

const results: StepResult[] = [];

function record(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
}

function parseToolJson(callResult: unknown): Record<string, unknown> {
  const raw = callResult as { content?: unknown; isError?: boolean };
  const items = Array.isArray(raw?.content) ? raw.content : [];
  const textBlock = items.find(
    (c): c is { type: 'text'; text: string } =>
      Boolean(c) && typeof c === 'object' && (c as { type?: unknown }).type === 'text',
  );
  if (!textBlock) {
    throw new Error('Tool response did not include a text block.');
  }
  try {
    return JSON.parse(textBlock.text) as Record<string, unknown>;
  } catch {
    return { ok: false, rawError: textBlock.text, isError: Boolean(raw?.isError) };
  }
}

function dist3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

async function saveScreenshot(client: Client, fileName: string): Promise<void> {
  if (!SAVE_SHOT_DIR) return;
  await fs.mkdir(SAVE_SHOT_DIR, { recursive: true });
  const res = await client.callTool({
    name: 'viewport_screenshot',
    arguments: { maxWidth: 960, format: 'jpeg', quality: 0.9 },
  });
  const items = Array.isArray((res as { content?: unknown }).content)
    ? ((res as { content: Array<{ type: string; data?: string }> }).content)
    : [];
  const img = items.find((c) => c.type === 'image' && typeof c.data === 'string');
  if (img?.data) {
    await fs.writeFile(path.join(SAVE_SHOT_DIR, fileName), Buffer.from(img.data, 'base64'));
  }
}

async function main() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vrm-phase5-'));
  const fbxPath = path.join(tempDir, 'Blow_A_Kiss.fbx');
  const mergedVrmaPath = path.join(tempDir, 'Blow_A_Kiss_Merged.vrma');

  const client = new Client({ name: 'vrm-playground-phase5-smoke', version: '1.0.0' });
  const transport = USE_STDIO
    ? new StdioClientTransport({
        command: 'npx',
        args: ['tsx', 'server/mcp-stdio.ts'],
        env: process.env as Record<string, string>,
      })
    : new StreamableHTTPClientTransport(new URL(MCP_URL));

  try {
    await fs.copyFile(BLOW_A_KISS_SOURCE, fbxPath);

    await client.connect(transport);
    const listRes = await client.listTools();
    const toolNames = listRes.tools.map((t) => t.name);
    record(
      'mcp.tools',
      toolNames.includes('scene_get_pose') &&
        toolNames.includes('animation_analyze') &&
        toolNames.includes('animation_retarget') &&
        toolNames.includes('animation_export_vrma'),
      `${toolNames.length} tools available (scene_get_pose + animation_analyze present)`,
    );

    const clientsRes = parseToolJson(
      await client.callTool({ name: 'scene_list_clients', arguments: {} }),
    );
    const clientCount = Number(clientsRes.clientCount ?? 0);
    record('bridge.clients', clientCount >= 1, `${clientCount} browser client(s) connected`);
    if (clientCount < 1) {
      throw new Error('No browser client connected. Open http://127.0.0.1:3000 first.');
    }

    // 1. Clean animations & load Seed-san sample avatar
    await client.callTool({
      name: 'model_library',
      arguments: { action: 'clear', target: 'animations' },
    });
    const loadModelRes = parseToolJson(
      await client.callTool({ name: 'model_load', arguments: { source: 'sample' } }),
    );
    const modelOk = Boolean(loadModelRes.ok);
    const modelData = loadModelRes.data as { model?: { title?: string; height?: number } };
    record(
      'model.loadSample',
      modelOk,
      modelOk
        ? `loaded "${modelData?.model?.title}" (${modelData?.model?.height}m)`
        : JSON.stringify(loadModelRes.error),
    );

    // 2. Load real Blow A Kiss binary FBX
    const loadFbxRes = parseToolJson(
      await client.callTool({
        name: 'animation_load',
        arguments: { source: 'file', path: fbxPath, autoPlay: true },
      }),
    );
    const fbxState = loadFbxRes.data as {
      animation?: { activeClipId?: string; duration?: number; clips?: Array<{ id: string }> };
    };
    const blowClipId = fbxState?.animation?.activeClipId ?? '';
    const baseDuration = fbxState?.animation?.duration ?? 0;
    record(
      'fbx.loadBlowAKiss',
      Boolean(loadFbxRes.ok) && Boolean(blowClipId) && baseDuration > 2.5,
      `clipId=${blowClipId}, duration=${baseDuration.toFixed(2)}s`,
    );

    // Frame close-up on upper body / face for visual verification
    await client.callTool({
      name: 'camera_control',
      arguments: {
        position: { x: 0.35, y: 1.32, z: 1.15 },
        target: { x: 0, y: 1.24, z: 0 },
      },
    });

    // 3. Measure baseline pose at t=0.0s (idle) and t=2.0s (kiss peak)
    const getPose = async (timeSec: number, includeAllBones = false): Promise<PoseData> => {
      const res = parseToolJson(
        await client.callTool({
          name: 'scene_get_pose',
          arguments: { timeSec, includeAllBones },
        }),
      );
      if (!res.ok) {
        throw new Error(`scene_get_pose(${timeSec}) failed: ${JSON.stringify(res.error)}`);
      }
      return res.data as PoseData;
    };

    const baselineIdle = await getPose(0);
    const baselineKiss = await getPose(2.0);
    await saveScreenshot(client, 'phase5-blow-before.jpg');

    // Verify batch scene_get_pose with timesSec[] and animation_analyze
    const batchRes = parseToolJson(
      await client.callTool({
        name: 'scene_get_pose',
        arguments: { timesSec: [0, 1.0, 2.0] },
      }),
    );
    const batchFrames = (batchRes.data as { frames?: unknown[] })?.frames ?? [];
    record(
      'telemetry.batchTimesSec',
      Boolean(batchRes.ok) && batchFrames.length === 3,
      `sampled ${batchFrames.length} frames in 1 call`,
    );

    const analyzeRes = parseToolJson(
      await client.callTool({
        name: 'animation_analyze',
        arguments: { clipId: blowClipId, evaluateRaw: true },
      }),
    );
    const diagData = analyzeRes.data as {
      facingAngleDeg?: number;
      spikeCount?: number;
      issues?: Array<{ id: string }>;
    };
    record(
      'polish.analyzeClip',
      Boolean(analyzeRes.ok) && typeof diagData?.facingAngleDeg === 'number',
      `facing=${diagData?.facingAngleDeg}deg, spikes=${diagData?.spikeCount}, issues=${(diagData?.issues ?? []).map((i) => i.id).join(',') || 'none'}`,
    );

    const baseMouth = baselineKiss.face?.mouthCenter;
    const baseLeftMouth = baselineKiss.hands.left?.toMouth;
    const mouthValid =
      Boolean(baselineKiss.face) &&
      Boolean(baseLeftMouth) &&
      baseMouth!.z > baselineKiss.face!.headBone.z + 0.03;
    record(
      'telemetry.baselineKiss',
      mouthValid,
      `mouth=(${baseMouth?.x.toFixed(3)},${baseMouth?.y.toFixed(3)},${baseMouth?.z.toFixed(3)}), ` +
        `leftPalmDist=${((baseLeftMouth?.palmDistanceM ?? 0) * 100).toFixed(1)}cm, ` +
        `leftTipsDist=${((baseLeftMouth?.fingertipsDistanceM ?? 0) * 100).toFixed(1)}cm, ` +
        `palmAngle=${baseLeftMouth?.palmFacingMouthAngleDeg.toFixed(1)}deg, ` +
        `footClearance=${((baselineKiss.feet.minSoleClearanceM ?? 0) * 1000).toFixed(1)}mm`,
    );

    // 4. Closed-loop optimization of time-windowed pose tweaks around t=2.0s
    // Start with neutral tweaks on leftUpperArm, leftLowerArm, and leftHand in [1.15s, 2.75s]
    type TweakVec = [number, number, number];
    const params: {
      upper: TweakVec;
      lower: TweakVec;
      hand: TweakVec;
    } = {
      upper: [0, 0, 0],
      lower: [0, 0, 0],
      hand: [0, 0, 0],
    };

    const applyAndScore = async (): Promise<{ score: number; pose: PoseData }> => {
      const poseTweaks = [
        {
          id: 'kiss-upper',
          bone: 'leftUpperArm',
          startSec: 1.1,
          endSec: 2.8,
          fadeInSec: 0.45,
          fadeOutSec: 0.5,
          rotationDeg: params.upper,
          space: 'local',
          ease: 'smoothstep',
          enabled: true,
          label: 'Lift arm to mouth',
        },
        {
          id: 'kiss-lower',
          bone: 'leftLowerArm',
          startSec: 1.1,
          endSec: 2.8,
          fadeInSec: 0.45,
          fadeOutSec: 0.5,
          rotationDeg: params.lower,
          space: 'local',
          ease: 'smoothstep',
          enabled: true,
          label: 'Bend forearm to mouth',
        },
        {
          id: 'kiss-hand',
          bone: 'leftHand',
          startSec: 1.2,
          endSec: 2.75,
          fadeInSec: 0.4,
          fadeOutSec: 0.45,
          rotationDeg: params.hand,
          space: 'local',
          ease: 'smoothstep',
          enabled: true,
          label: 'Angle palm to mouth',
        },
      ];

      const setRes = parseToolJson(
        await client.callTool({
          name: 'animation_retarget',
          arguments: {
            action: 'set',
            clipId: blowClipId,
            config: {
              floorClamp: true,
              poseTweaks,
            },
          },
        }),
      );
      if (!setRes.ok) {
        throw new Error(`animation_retarget failed: ${JSON.stringify(setRes.error)}`);
      }
      const pose = await getPose(2.0);
      const m = pose.hands.left?.toMouth;
      if (!m) return { score: 999, pose };

      // Target: fingertips ~6cm in front of mouth (forward ~ +0.06m, right ~ 0, up ~ -0.01m),
      // palm facing mouth (angle -> 0..25 deg), mild regularization to avoid awkward over-twisting
      const off = m.fingertipsOffsetInFaceFrame;
      const posErr = Math.sqrt(
        off.right * off.right +
          (off.up + 0.01) * (off.up + 0.01) +
          (off.forward - 0.06) * (off.forward - 0.06),
      );
      const angleErr = m.palmFacingMouthAngleDeg / 180;
      const reg =
        0.0004 *
        (Math.abs(params.upper[0]) +
          Math.abs(params.upper[1]) +
          Math.abs(params.upper[2]) +
          Math.abs(params.lower[0]) +
          Math.abs(params.lower[1]) +
          Math.abs(params.lower[2]) +
          Math.abs(params.hand[0]) +
          Math.abs(params.hand[1]) +
          Math.abs(params.hand[2]));
      return { score: posErr * 3.0 + angleErr * 0.75 + reg, pose };
    };

    let best = await applyAndScore();
    const axes: Array<['upper' | 'lower' | 'hand', 0 | 1 | 2]> = [
      ['upper', 0],
      ['upper', 1],
      ['upper', 2],
      ['lower', 0],
      ['lower', 1],
      ['lower', 2],
      ['hand', 0],
      ['hand', 1],
      ['hand', 2],
    ];

    for (const step of [24, 10, 4]) {
      for (const [part, idx] of axes) {
        const orig = params[part][idx];
        let improved = false;
        for (const dir of [1, -1]) {
          const candidate = Math.max(-120, Math.min(120, orig + dir * step));
          if (candidate === orig) continue;
          params[part][idx] = candidate;
          const res = await applyAndScore();
          if (res.score < best.score - 1e-4) {
            best = res;
            improved = true;
            break;
          }
        }
        if (!improved) {
          params[part][idx] = orig;
        }
      }
    }

    // Re-apply best exact parameters
    best = await applyAndScore();
    const fixedKiss = best.pose;
    const fixedMouth = fixedKiss.hands.left?.toMouth!;
    const fixedIdle = await getPose(0);

    const idleDriftM = dist3(
      baselineIdle.hands.left!.wristPosition,
      fixedIdle.hands.left!.wristPosition,
    );
    const handImproved =
      fixedMouth.fingertipsDistanceM < baseLeftMouth!.fingertipsDistanceM - 0.03 &&
      fixedMouth.fingertipsDistanceM < 0.14 &&
      fixedMouth.palmFacingMouthAngleDeg < Math.max(55, baseLeftMouth!.palmFacingMouthAngleDeg - 10);

    record(
      'poseTweaks.kissConverged',
      handImproved,
      `upper=${JSON.stringify(params.upper)} lower=${JSON.stringify(params.lower)} hand=${JSON.stringify(params.hand)} -> ` +
        `tipsDist=${(fixedMouth.fingertipsDistanceM * 100).toFixed(1)}cm (was ${(baseLeftMouth!.fingertipsDistanceM * 100).toFixed(1)}cm), ` +
        `palmAngle=${fixedMouth.palmFacingMouthAngleDeg.toFixed(1)}deg (was ${baseLeftMouth!.palmFacingMouthAngleDeg.toFixed(1)}deg)`,
    );
    record(
      'poseTweaks.idleUntouched',
      idleDriftM < 0.005,
      `t=0.0s left wrist drift=${(idleDriftM * 1000).toFixed(2)}mm (time-windowed isolation)`,
    );

    // 5. Add synced facial expressions layer (warm smile -> kiss pucker + soft blink -> smile)
    const faceTimeline = {
      name: 'Blow A Kiss Face',
      duration: Number(baseDuration.toFixed(3)),
      loop: true,
      fps: 30,
      expressions: {
        happy: [
          { t: 0.0, value: 0.25, ease: 'easeInOut' },
          { t: 1.2, value: 0.45, ease: 'easeInOut' },
          { t: 1.8, value: 0.25, ease: 'easeInOut' },
          { t: 2.35, value: 0.8, ease: 'easeInOut' },
          { t: 3.2, value: 0.55, ease: 'easeInOut' },
          { t: Number(baseDuration.toFixed(3)), value: 0.25, ease: 'easeInOut' },
        ],
        ou: [
          { t: 0.0, value: 0.0, ease: 'linear' },
          { t: 1.45, value: 0.0, ease: 'easeInOut' },
          { t: 1.85, value: 0.9, ease: 'easeInOut' },
          { t: 2.2, value: 0.85, ease: 'easeInOut' },
          { t: 2.6, value: 0.0, ease: 'easeInOut' },
          { t: Number(baseDuration.toFixed(3)), value: 0.0, ease: 'linear' },
        ],
        blinkLeft: [
          { t: 0.0, value: 0.0, ease: 'linear' },
          { t: 1.65, value: 0.0, ease: 'easeInOut' },
          { t: 1.95, value: 0.85, ease: 'easeInOut' },
          { t: 2.2, value: 0.0, ease: 'easeInOut' },
          { t: Number(baseDuration.toFixed(3)), value: 0.0, ease: 'linear' },
        ],
      },
    };

    const loadFaceRes = parseToolJson(
      await client.callTool({
        name: 'animation_load',
        arguments: { source: 'json', timeline: faceTimeline, autoPlay: false },
      }),
    );
    const faceClips = (
      loadFaceRes.data as { animation?: { clips?: Array<{ id: string; name: string }> } }
    )?.animation?.clips ?? [];
    const faceClipId = faceClips.find((c) => c.name === 'Blow A Kiss Face')?.id ?? '';
    const layerRes = parseToolJson(
      await client.callTool({
        name: 'animation_control',
        arguments: {
          action: 'layer',
          clipId: faceClipId,
          enabled: true,
          weight: 1.0,
          additive: false,
        },
      }),
    );
    const poseWithFace = await getPose(2.0);
    record(
      'faceLayer.synced',
      Boolean(layerRes.ok) &&
        (poseWithFace.activeExpressions.ou ?? 0) >= 0.7 &&
        (poseWithFace.activeExpressions.blinkLeft ?? 0) >= 0.4,
      `ou=${poseWithFace.activeExpressions.ou ?? 0}, happy=${poseWithFace.activeExpressions.happy ?? 0}, blinkLeft=${poseWithFace.activeExpressions.blinkLeft ?? 0}`,
    );

    // 6. Enable loop-seam blend & keyframe decimation (plus verify non-destructive trim toggle)
    const trimTestRes = parseToolJson(
      await client.callTool({
        name: 'animation_retarget',
        arguments: {
          action: 'set',
          clipId: blowClipId,
          config: {
            cleanup: {
              trimStartSec: 0.2,
              trimEndSec: 3.4,
            },
          },
        },
      }),
    );
    const trimmedApplied = (
      trimTestRes.data as { retarget?: { applied?: { duration?: number; trimmed?: boolean } } }
    )?.retarget?.applied;
    record(
      'cleanup.trimNonDestructive',
      Boolean(trimTestRes.ok) &&
        Boolean(trimmedApplied?.trimmed) &&
        Math.abs((trimmedApplied?.duration ?? 0) - 3.2) < 0.08,
      `trimmed duration=${trimmedApplied?.duration}s`,
    );

    // Restore full span, enable loop-seam crossfade (0.35s) + keyframe decimation
    const cleanupRes = parseToolJson(
      await client.callTool({
        name: 'animation_retarget',
        arguments: {
          action: 'set',
          clipId: blowClipId,
          config: {
            cleanup: {
              trimStartSec: 0,
              trimEndSec: null,
              loopBlendSec: 0.35,
              decimateEnabled: true,
              decimateRotationDeg: 0.35,
              decimatePositionMm: 1.5,
            },
          },
        },
      }),
    );
    const cleanupApplied = (
      cleanupRes.data as {
        retarget?: {
          applied?: {
            duration: number;
            loopBlendSec: number;
            compression: {
              rawKeyframes: number;
              optimizedKeyframes: number;
              reductionPercent: number;
              decimated: boolean;
            };
          };
        };
      }
    )?.retarget?.applied;

    const loopStartPose = await getPose(0);
    const loopEndPose = await getPose(cleanupApplied?.duration ?? baseDuration);
    const seamDiffM = dist3(
      loopStartPose.hands.left!.wristPosition,
      loopEndPose.hands.left!.wristPosition,
    );
    record(
      'cleanup.loopSeam',
      seamDiffM < 0.012,
      `t=0 vs t=end left wrist diff=${(seamDiffM * 1000).toFixed(2)}mm (loopBlend=${cleanupApplied?.loopBlendSec}s)`,
    );
    record(
      'cleanup.decimation',
      Boolean(cleanupApplied?.compression.decimated) &&
        (cleanupApplied?.compression.reductionPercent ?? 0) >= 20,
      `${cleanupApplied?.compression.rawKeyframes} -> ${cleanupApplied?.compression.optimizedKeyframes} keyframes (-${cleanupApplied?.compression.reductionPercent}%)`,
    );

    // Scrub back to t=2.0s and capture fixed live screenshot
    await getPose(2.0);
    await saveScreenshot(client, 'phase5-blow-fixed-live.jpg');

    // 7. Export merged .vrma (body + pose tweaks + loop seam + facial expression layer + decimation)
    const exportRes = parseToolJson(
      await client.callTool({
        name: 'animation_export_vrma',
        arguments: {
          clipId: blowClipId,
          includeLayers: true,
          optimize: true,
          outPath: mergedVrmaPath,
        },
      }),
    );
    const exportData = exportRes.data as {
      byteLength?: number;
      outPath?: string;
      stats?: {
        boneCount: number;
        expressionCount: number;
        mergedLayerCount: number;
        rawKeyframes: number;
        optimizedKeyframes: number;
        reductionPercent: number;
        optimized: boolean;
      };
    };
    const fileBuf = await fs.readFile(mergedVrmaPath);
    const glbMagic = fileBuf.subarray(0, 4).toString('ascii');
    record(
      'export.mergedVrma',
      Boolean(exportRes.ok) &&
        glbMagic === 'glTF' &&
        (exportData.stats?.mergedLayerCount ?? 0) >= 1 &&
        (exportData.stats?.expressionCount ?? 0) >= 3 &&
        Boolean(exportData.stats?.optimized) &&
        (exportData.stats?.reductionPercent ?? 0) >= 20,
      `${exportData.byteLength} bytes, ${exportData.stats?.boneCount} bones, ${exportData.stats?.expressionCount} exprs, ` +
        `${exportData.stats?.mergedLayerCount} layer(s), -${exportData.stats?.reductionPercent}% keyframes`,
    );

    // 8. Clear all layers, reload standalone merged .vrma, and verify body + face parity
    await client.callTool({
      name: 'animation_control',
      arguments: { action: 'stop', clearLayers: true },
    });
    const reloadRes = parseToolJson(
      await client.callTool({
        name: 'animation_load',
        arguments: { source: 'file', path: mergedVrmaPath, autoPlay: true },
      }),
    );
    const reloadedPose = await getPose(2.0);
    await saveScreenshot(client, 'phase5-blow-reloaded-vrma.jpg');

    const reloadedMouth = reloadedPose.hands.left?.toMouth;
    const poseParityM = dist3(
      fixedKiss.hands.left!.fingertipsPosition,
      reloadedPose.hands.left!.fingertipsPosition,
    );
    const angleParityDeg = Math.abs(
      fixedMouth.palmFacingMouthAngleDeg - (reloadedMouth?.palmFacingMouthAngleDeg ?? 180),
    );
    const exprsIntact =
      (reloadedPose.activeExpressions.ou ?? 0) >= 0.7 &&
      (reloadedPose.activeExpressions.happy ?? 0) >= 0.15 &&
      (reloadedPose.activeExpressions.blinkLeft ?? 0) >= 0.4;

    record(
      'roundtrip.reloadedBodyAndFace',
      Boolean(reloadRes.ok) && poseParityM < 0.02 && angleParityDeg < 10 && exprsIntact,
      `fingertipDelta=${(poseParityM * 1000).toFixed(1)}mm, angleDelta=${angleParityDeg.toFixed(1)}deg, ` +
        `ou=${reloadedPose.activeExpressions.ou ?? 0}, happy=${reloadedPose.activeExpressions.happy ?? 0}, blinkLeft=${reloadedPose.activeExpressions.blinkLeft ?? 0}`,
    );

    // 9. Verify Polish Studio works natively on the reloaded .vrma clip (analyze + autoPolish + bypassRaw)
    const reloadedClipId =
      (reloadRes.data as { animation?: { activeClipId?: string } })?.animation?.activeClipId ?? '';
    const vrmaAnalyzeRes = parseToolJson(
      await client.callTool({
        name: 'animation_analyze',
        arguments: { clipId: reloadedClipId },
      }),
    );
    const vrmaPolishRes = parseToolJson(
      await client.callTool({
        name: 'animation_retarget',
        arguments: {
          action: 'set',
          clipId: reloadedClipId,
          config: {
            rootYawDeg: 180,
            face: { autoBlink: true },
          },
        },
      }),
    );
    record(
      'vrma.nativePolishSupport',
      Boolean(vrmaAnalyzeRes.ok) && Boolean(vrmaPolishRes.ok),
      `native .vrma analyzed and polished (clipId=${reloadedClipId})`,
    );

    const passed = results.filter((r) => r.ok).length;
    console.log(`\nPhase 5 smoke summary: ${passed}/${results.length} passed`);
    if (passed !== results.length) {
      process.exitCode = 1;
    }
  } finally {
    await client.close().catch(() => {});
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
