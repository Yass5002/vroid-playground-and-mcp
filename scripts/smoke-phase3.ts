import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { encodeVrmaBinary, eulerDegToQuatArray } from '../src/core/vrmaEncoder';

const USE_STDIO = process.argv.includes('--stdio');
const MCP_URL = process.env.VRM_BENCH_MCP_URL?.trim() || 'http://127.0.0.1:3000/mcp';
const SAVE_SHOT_DIR = process.env.SAVE_SCREENSHOT_DIR?.trim() || '';

interface StepResult {
  name: string;
  ok: boolean;
  detail: string;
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

async function main(): Promise<void> {
  const tmpVrmaPath = path.join(os.tmpdir(), `vrm-playground-spike-${Date.now()}.vrma`);
  const client = new Client({
    name: 'vrm-playground-phase3-smoke',
    version: '1.0.0',
  });

  const transport = USE_STDIO
    ? new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'server/mcp-stdio.ts'],
        cwd: process.cwd(),
      })
    : new StreamableHTTPClientTransport(new URL(MCP_URL));

  try {
    await client.connect(transport);
    record(
      'Connect MCP client',
      true,
      USE_STDIO ? 'Connected via stdio' : `Connected via Streamable HTTP (${MCP_URL})`,
    );

    // 1. Load sample avatar & frame front
    const loadModelRes = await client.callTool({
      name: 'model_load',
      arguments: { source: 'sample' },
    });
    const loadModelJson = parseToolJson(loadModelRes);
    const modelTitle = (loadModelJson.data as { model?: { title?: string } })?.model?.title;
    record('Load sample VRM', Boolean(loadModelJson.ok && modelTitle), modelTitle ?? 'failed');
    if (!loadModelJson.ok) throw new Error('Model load failed');

    await client.callTool({ name: 'scene_reset', arguments: {} });

    // 2. VRMA export & live round-trip playback spike (1 bone, 1 keyframe -> .vrma -> load -> play)
    const vrmaBytes = encodeVrmaBinary({
      name: 'SpikeRightArm55',
      boneRotations: [
        {
          bone: 'rightUpperArm',
          times: [0],
          quaternions: [...eulerDegToQuatArray(0, 0, 55)],
        },
      ],
    });
    await fs.writeFile(tmpVrmaPath, Buffer.from(vrmaBytes));

    const vrmaLoadRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpVrmaPath, autoPlay: true },
    });
    const vrmaLoadJson = parseToolJson(vrmaLoadRes);
    const vrmaAnim = (
      vrmaLoadJson.data as {
        animation?: {
          activeClipId: string | null;
          clips: Array<{ id: string; format: string; boneCount: number; name: string }>;
        };
      }
    )?.animation;
    const vrmaClip = vrmaAnim?.clips.find((c) => c.id === vrmaAnim.activeClipId);
    record(
      'VRMA export & live load round-trip',
      Boolean(vrmaLoadJson.ok && vrmaClip?.format === 'vrma' && vrmaClip.boneCount === 1),
      vrmaClip
        ? `${vrmaClip.name} (${vrmaBytes.byteLength} bytes, format=${vrmaClip.format}, bones=${vrmaClip.boneCount})`
        : JSON.stringify(vrmaLoadJson),
    );

    // 3. Load AI-authored JSON timeline (with easing + expression + missing expression graceful skip)
    const waveTimeline = {
      name: 'AIWaveGreeting',
      duration: 2.0,
      loop: true,
      bones: {
        rightUpperArm: [
          { t: 0, rot: [0, 0, -55], ease: 'easeInOut' },
          { t: 0.6, rot: [-15, 0, 48], ease: 'easeInOut' },
          { t: 1.4, rot: [-15, 0, 48], ease: 'easeInOut' },
          { t: 2.0, rot: [0, 0, -55] },
        ],
        rightLowerArm: [
          { t: 0, rot: [0, 0, 0], ease: 'easeInOut' },
          { t: 0.6, rot: [0, 0, 55], ease: 'easeInOut' },
          { t: 1.0, rot: [0, 0, 88], ease: 'easeInOut' },
          { t: 1.4, rot: [0, 0, 50], ease: 'easeInOut' },
          { t: 2.0, rot: [0, 0, 0] },
        ],
        head: [
          { t: 0, rot: [0, 0, 0], ease: 'easeOut' },
          { t: 0.8, rot: [-4, 10, 6], ease: 'easeInOut' },
          { t: 2.0, rot: [0, 0, 0] },
        ],
        leftUpperArm: [
          { t: 0, rot: [0, 0, 62] },
          { t: 2.0, rot: [0, 0, 62] },
        ],
      },
      expressions: {
        happy: [
          { t: 0, value: 0 },
          { t: 0.6, value: 0.85, ease: 'easeInOut' },
          { t: 1.6, value: 0.85 },
          { t: 2.0, value: 0 },
        ],
        nonExistentCustomExpr: [
          { t: 0, value: 0 },
          { t: 1.0, value: 1 },
        ],
      },
    };

    const jsonLoadRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'json', timeline: waveTimeline, autoPlay: true },
    });
    const jsonLoadParsed = parseToolJson(jsonLoadRes);
    const jsonAnim = (
      jsonLoadParsed.data as {
        animation?: {
          activeClipId: string | null;
          clips: Array<{
            id: string;
            name: string;
            format: string;
            boneCount: number;
            expressionCount: number;
            warnings: string[];
          }>;
        };
      }
    )?.animation;
    const waveClip = jsonAnim?.clips.find((c) => c.id === jsonAnim.activeClipId);
    const skippedWarningOk = Boolean(
      waveClip?.warnings.some((w) => w.includes('nonExistentCustomExpr')),
    );
    record(
      'Load AI JSON timeline + graceful missing expression',
      Boolean(
        jsonLoadParsed.ok &&
          waveClip?.format === 'json' &&
          waveClip.boneCount === 4 &&
          skippedWarningOk,
      ),
      waveClip
        ? `${waveClip.name} (bones=${waveClip.boneCount}, expr=${waveClip.expressionCount}, warnings=${waveClip.warnings.length})`
        : JSON.stringify(jsonLoadParsed),
    );

    // 4. Scrub, deterministic step forward & backward, and speed/loop configuration
    const scrubRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'scrub', timeSec: 0.75 },
    });
    const scrubJson = parseToolJson(scrubRes);
    const scrubbedTime = (scrubJson.data as { animation?: { timeSec: number } })?.animation?.timeSec ?? -1;

    const stepFwdRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'step', frames: 15, dt: 1 / 60 },
    });
    const stepFwdJson = parseToolJson(stepFwdRes);
    const afterFwdTime = (stepFwdJson.data as { animation?: { timeSec: number } })?.animation?.timeSec ?? -1;

    const stepBackRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'step', frames: -6, dt: 1 / 60 },
    });
    const stepBackJson = parseToolJson(stepBackRes);
    const afterBackTime = (stepBackJson.data as { animation?: { timeSec: number } })?.animation?.timeSec ?? -1;

    record(
      'Scrub & deterministic step (+15f / -6f)',
      Boolean(
        Math.abs(scrubbedTime - 0.75) < 0.02 &&
          Math.abs(afterFwdTime - 1.0) < 0.03 &&
          Math.abs(afterBackTime - 0.9) < 0.03,
      ),
      `scrub=${scrubbedTime}s -> +15f=${afterFwdTime}s -> -6f=${afterBackTime}s`,
    );

    // Capture live screenshot of the animated wave pose
    const shotRes = await client.callTool({
      name: 'viewport_screenshot',
      arguments: { maxWidth: 640, format: 'jpeg', quality: 0.88 },
    });
    const shotBlocks = Array.isArray(shotRes.content) ? shotRes.content : [];
    const imgBlock = shotBlocks.find(
      (c): c is { type: 'image'; data: string; mimeType: string } =>
        Boolean(c) && typeof c === 'object' && (c as { type?: unknown }).type === 'image',
    );
    const shotBytes = imgBlock ? Buffer.from(imgBlock.data, 'base64').byteLength : 0;
    if (imgBlock && SAVE_SHOT_DIR) {
      await fs.writeFile(
        path.join(SAVE_SHOT_DIR, 'phase3-mcp-animated.jpg'),
        Buffer.from(imgBlock.data, 'base64'),
      );
    }
    record(
      'Capture screenshot of animated avatar',
      Boolean(imgBlock && shotBytes > 1000),
      imgBlock ? `${imgBlock.mimeType}, ${shotBytes} bytes` : 'missing image block',
    );

    // 5. Layering & Crossfading with a second clip
    const nodTimeline = {
      name: 'SubtleHeadNod',
      duration: 1.2,
      loop: true,
      bones: {
        head: [
          { t: 0, rot: [0, 0, 0] },
          { t: 0.6, rot: [14, 0, 0], ease: 'easeInOut' },
          { t: 1.2, rot: [0, 0, 0] },
        ],
      },
    };
    const nodRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'json', timeline: nodTimeline, autoPlay: false },
    });
    const nodJson = parseToolJson(nodRes);
    const clipsAfterNod = (
      nodJson.data as { animation?: { clips: Array<{ id: string; name: string }> } }
    )?.animation?.clips ?? [];
    const nodClip = clipsAfterNod.find((c) => c.name === 'SubtleHeadNod');

    const layerRes = await client.callTool({
      name: 'animation_control',
      arguments: {
        action: 'layer',
        clipId: nodClip?.id,
        enabled: true,
        weight: 0.5,
        additive: true,
      },
    });
    const layerJson = parseToolJson(layerRes);
    const activeLayers = (
      layerJson.data as { animation?: { layers: Array<{ clipId: string; weight: number; additive: boolean }> } }
    )?.animation?.layers ?? [];
    record(
      'Additive clip layering',
      Boolean(
        layerJson.ok &&
          activeLayers.some((l) => l.clipId === nodClip?.id && l.additive === true && Math.abs(l.weight - 0.5) < 0.01),
      ),
      JSON.stringify(activeLayers),
    );

    const layerOffRes = await client.callTool({
      name: 'animation_control',
      arguments: {
        action: 'layer',
        clipId: nodClip?.id,
        enabled: false,
      },
    });
    const layerOffJson = parseToolJson(layerOffRes);
    const layerOffAnim = (
      layerOffJson.data as {
        animation?: {
          clips: Array<{ id: string }>;
          layers: Array<{ clipId: string }>;
          activeClipId: string | null;
        };
      }
    )?.animation;
    record(
      'Disable layer without removing clip',
      Boolean(
        layerOffJson.ok &&
          layerOffAnim &&
          layerOffAnim.layers.length === 0 &&
          layerOffAnim.clips.some((c) => c.id === nodClip?.id) &&
          layerOffAnim.activeClipId === waveClip?.id,
      ),
      layerOffAnim
        ? `layers=${layerOffAnim.layers.length}, clips=${layerOffAnim.clips.length}, active=${layerOffAnim.activeClipId}`
        : JSON.stringify(layerOffJson),
    );

    const fadeRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'crossfade', clipId: nodClip?.id, durationSec: 0.3 },
    });
    const fadeJson = parseToolJson(fadeRes);
    const fadeActiveId = (fadeJson.data as { animation?: { activeClipId: string | null } })?.animation?.activeClipId;
    record(
      'Crossfade to second clip',
      Boolean(fadeJson.ok && fadeActiveId === nodClip?.id),
      `activeClipId=${fadeActiveId}`,
    );

    // 6. Stop everything to return to rest pose WITHOUT removing clips, and verify scene_get_state
    const clipCountBeforeStop = clipsAfterNod.length;
    const stopRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'stop', clearLayers: true },
    });
    const stopJson = parseToolJson(stopRes);
    const stateAfterStopRes = await client.callTool({
      name: 'scene_get_state',
      arguments: {},
    });
    const stateAfterStopJson = parseToolJson(stateAfterStopRes);
    const restAnim = (
      stateAfterStopJson.data as {
        animation?: {
          activeClipId: string | null;
          activeClipName: string | null;
          isRestPose: boolean;
          playing: boolean;
          layers: Array<{ clipId: string }>;
          clips: Array<{ id: string }>;
        };
      }
    )?.animation;
    record(
      'Stop to rest pose without removing clips (scene_get_state)',
      Boolean(
        stopJson.ok &&
          stateAfterStopJson.ok &&
          restAnim &&
          restAnim.isRestPose === true &&
          restAnim.activeClipId === null &&
          restAnim.activeClipName === null &&
          restAnim.playing === false &&
          restAnim.layers.length === 0 &&
          restAnim.clips.length === clipCountBeforeStop,
      ),
      restAnim
        ? `isRestPose=${restAnim.isRestPose}, active=${restAnim.activeClipId}, clips=${restAnim.clips.length}/${clipCountBeforeStop}`
        : JSON.stringify(stateAfterStopJson),
    );

    // 7. Re-select wave clip after rest pose & separately remove SpikeRightArm55
    const reselectRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'scrub', clipId: waveClip?.id, timeSec: 0.9 },
    });
    const reselectJson = parseToolJson(reselectRes);
    const reselectAnim = (
      reselectJson.data as {
        animation?: {
          activeClipId: string | null;
          activeClipName: string | null;
          isRestPose: boolean;
        };
      }
    )?.animation;
    record(
      'Re-select clip after rest pose',
      Boolean(
        reselectJson.ok &&
          reselectAnim?.activeClipId === waveClip?.id &&
          reselectAnim?.activeClipName === 'AIWaveGreeting' &&
          reselectAnim?.isRestPose === false,
      ),
      reselectAnim
        ? `active=${reselectAnim.activeClipName}, isRestPose=${reselectAnim.isRestPose}`
        : JSON.stringify(reselectJson),
    );

    const unloadOneRes = await client.callTool({
      name: 'animation_unload',
      arguments: { clipId: vrmaClip?.id },
    });
    const unloadOneJson = parseToolJson(unloadOneRes);
    const unloadOneAnim = (
      unloadOneJson.data as {
        animation?: {
          activeClipId: string | null;
          clips: Array<{ id: string }>;
        };
      }
    )?.animation;
    record(
      'Remove single clip while keeping others',
      Boolean(
        unloadOneJson.ok &&
          unloadOneAnim &&
          unloadOneAnim.clips.length === clipCountBeforeStop - 1 &&
          !unloadOneAnim.clips.some((c) => c.id === vrmaClip?.id) &&
          unloadOneAnim.activeClipId === waveClip?.id,
      ),
      unloadOneAnim
        ? `clips=${unloadOneAnim.clips.length}, active=${unloadOneAnim.activeClipId}`
        : JSON.stringify(unloadOneJson),
    );

    // 8. Verify invalid bone name in JSON timeline returns a clean error
    const badRes = await client.callTool({
      name: 'animation_load',
      arguments: {
        source: 'json',
        timeline: {
          name: 'BadBoneTest',
          duration: 1,
          bones: {
            notARealHumanoidBone: [{ t: 0, rot: [0, 0, 0] }],
          },
        },
      },
    });
    const badIsError = Boolean((badRes as { isError?: boolean }).isError);
    record('Reject invalid JSON timeline bone name', badIsError, badIsError ? 'Returned validation error' : 'Unexpectedly accepted');
  } finally {
    await client.close();
    await fs.rm(tmpVrmaPath, { force: true }).catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nPhase 3 smoke test summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[FAIL] Smoke test aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
