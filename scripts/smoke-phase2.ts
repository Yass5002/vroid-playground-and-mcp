import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const USE_STDIO = process.argv.includes('--stdio');
const MCP_URL = process.env.VRM_BENCH_MCP_URL?.trim() || 'http://127.0.0.1:3000/mcp';

interface StepResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: StepResult[] = [];

function record(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  const tag = ok ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${name}: ${detail}`);
}

function parseToolJson(callResult: unknown): Record<string, unknown> {
  const raw = callResult as { content?: unknown };
  const items = Array.isArray(raw?.content) ? raw.content : [];
  const textBlock = items.find(
    (c): c is { type: 'text'; text: string } =>
      Boolean(c) && typeof c === 'object' && (c as { type?: unknown }).type === 'text',
  );
  if (!textBlock) {
    throw new Error('Tool response did not include a text JSON block.');
  }
  return JSON.parse(textBlock.text) as Record<string, unknown>;
}

async function main(): Promise<void> {
  const client = new Client({
    name: 'vrm-playground-phase2-smoke',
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

    const listed = await client.listTools();
    const names = new Set(listed.tools.map((t) => t.name));
    const pick = (preferred: string, fallback: string) => (names.has(preferred) ? preferred : fallback);

    const T_STATE = pick('scene_get_state', 'get_scene_state');
    const T_LOAD = pick('model_load', 'load_model');
    const T_AVATAR = pick('avatar_transform', 'transform_avatar');
    const T_CAMERA = pick('camera_control', 'control_camera');
    const T_TIME = pick('time_control', 'control_time');
    const T_SHOT = pick('viewport_screenshot', 'take_screenshot');

    record('List MCP tools', listed.tools.length >= 8, `${listed.tools.length} tools available`);

    // 1. Load sample VRM
    const loadRes = await client.callTool({ name: T_LOAD, arguments: { source: 'sample' } });
    const loadJson = parseToolJson(loadRes);
    const loadedModel = (loadJson.data as { model?: { title?: string; vrmVersion?: string } })?.model;
    record(
      'Load sample model',
      Boolean(loadJson.ok && loadedModel?.title),
      loadedModel ? `${loadedModel.title} (VRM ${loadedModel.vrmVersion})` : JSON.stringify(loadJson),
    );
    if (!loadJson.ok) throw new Error('Sample model load failed.');

    // 2. Transform avatar
    const avatarRes = await client.callTool({
      name: T_AVATAR,
      arguments: { position: { x: 0.15, y: 0, z: 0 }, rotationDeg: { y: 35 }, scale: 1.05 },
    });
    const avatarJson = parseToolJson(avatarRes);
    const avatarState = (
      avatarJson.data as { avatar?: { position: { x: number }; rotationDeg: { y: number }; scale: number } }
    )?.avatar;
    const avatarOk = Boolean(
      avatarJson.ok &&
        avatarState &&
        Math.abs(avatarState.position.x - 0.15) < 0.01 &&
        Math.abs(avatarState.rotationDeg.y - 35) < 0.5 &&
        Math.abs(avatarState.scale - 1.05) < 0.01,
    );
    record('Transform avatar', avatarOk, JSON.stringify(avatarState));

    // 3. Move camera
    const camRes = await client.callTool({
      name: T_CAMERA,
      arguments: { preset: 'front', orbit: { deltaAzimuthDeg: -20 }, zoom: { factor: 0.9 } },
    });
    const camJson = parseToolJson(camRes);
    const camState = (camJson.data as { camera?: { position: { x: number; y: number; z: number }; distance: number } })?.camera;
    record(
      'Move camera',
      Boolean(camJson.ok && camState && camState.distance > 0),
      camState ? `pos=(${camState.position.x}, ${camState.position.y}, ${camState.position.z}), dist=${camState.distance}` : 'missing camera',
    );

    // 4. Pause time
    const pauseRes = await client.callTool({ name: T_TIME, arguments: { action: 'pause' } });
    const pauseJson = parseToolJson(pauseRes);
    const pausedTime = (pauseJson.data as { time?: { paused: boolean; frameCount: number } })?.time;
    record(
      'Pause simulation',
      Boolean(pauseJson.ok && pausedTime?.paused === true),
      pausedTime ? `paused=${pausedTime.paused}, frameCount=${pausedTime.frameCount}` : 'missing time',
    );

    // 5. Step exact frames (including spring bones)
    const stepCount = 24;
    const stepRes = await client.callTool({
      name: T_TIME,
      arguments: { action: 'step', frames: stepCount, dt: 1 / 60 },
    });
    const stepJson = parseToolJson(stepRes);
    const steppedTime = (
      stepJson.data as { time?: { paused: boolean; frameCount: number; simTimeSec: number; springBoneCount: number } }
    )?.time;
    const deltaFrames = steppedTime && pausedTime ? steppedTime.frameCount - pausedTime.frameCount : -1;
    record(
      'Step deterministic frames',
      Boolean(stepJson.ok && steppedTime?.paused === true && deltaFrames === stepCount),
      steppedTime
        ? `deltaFrames=${deltaFrames}/${stepCount}, simTime=${steppedTime.simTimeSec}s, springBones=${steppedTime.springBoneCount}`
        : 'missing time',
    );

    // 6. Take screenshot
    const shotRes = await client.callTool({
      name: T_SHOT,
      arguments: { maxWidth: 640, format: 'jpeg', quality: 0.85 },
    });
    const shotBlocks = Array.isArray(shotRes.content) ? shotRes.content : [];
    const imgBlock = shotBlocks.find(
      (c): c is { type: 'image'; data: string; mimeType: string } =>
        Boolean(c) && typeof c === 'object' && (c as { type?: unknown }).type === 'image',
    );
    const shotMeta = parseToolJson(shotRes);
    const shotBytes = imgBlock ? Buffer.from(imgBlock.data, 'base64').byteLength : 0;
    record(
      'Take screenshot',
      Boolean(imgBlock && shotBytes > 1000 && shotMeta.ok),
      imgBlock
        ? `${imgBlock.mimeType}, ${shotMeta.width}x${shotMeta.height}, ${shotBytes} bytes`
        : 'missing image block',
    );

    // 7. Read scene state & verify consistency
    const stateRes = await client.callTool({ name: T_STATE, arguments: {} });
    const stateJson = parseToolJson(stateRes);
    const finalData = stateJson.data as {
      contractVersion?: string;
      model?: { title?: string };
      time?: { paused?: boolean; frameCount?: number };
    };
    record(
      'Read scene state',
      Boolean(
        stateJson.ok &&
          finalData?.contractVersion &&
          finalData.model?.title === loadedModel?.title &&
          finalData.time?.paused === true &&
          finalData.time?.frameCount === steppedTime?.frameCount,
      ),
      `contract=${finalData?.contractVersion}, model=${finalData?.model?.title}, frame=${finalData?.time?.frameCount}`,
    );

    // Resume simulation cleanly before exit
    await client.callTool({ name: T_TIME, arguments: { action: 'resume' } });
  } finally {
    await client.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nPhase 2 smoke test summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[FAIL] Smoke test aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
