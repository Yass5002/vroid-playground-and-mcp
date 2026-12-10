import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const USE_STDIO = process.argv.includes('--stdio');
const MCP_URL = process.env.VRM_BENCH_MCP_URL?.trim() || 'http://127.0.0.1:3000/mcp';
const SAVE_SHOT_DIR = process.env.SAVE_SCREENSHOT_DIR?.trim() || '';
const TEST_MODEL_URL =
  process.env.PHASE4_TEST_MODEL_URL?.trim() ||
  'https://github.com/madjin/vrm-samples/blob/master/vroid/stable/AvatarSample_B.vrm';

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

interface LookParamDescriptor {
  id: string;
  section: string;
  label: string;
  kind: 'number' | 'boolean';
  value: number | boolean;
  defaultValue: number | boolean;
  min?: number;
  max?: number;
  changed: boolean;
}

interface LookStateData {
  sections: string[];
  changedCount: number;
  parameters: LookParamDescriptor[];
  springBoneMotion?: {
    tipChecksum: number;
    avgDisplacement: number;
    jointCount: number;
  } | null;
}

async function main(): Promise<void> {
  const client = new Client({
    name: 'vrm-playground-phase4-smoke',
    version: '1.0.0',
  });

  const transport = USE_STDIO
    ? new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'server/mcp-stdio.ts'],
        cwd: process.cwd(),
      })
    : new StreamableHTTPClientTransport(new URL(MCP_URL));

  let createdPresetId: string | null = null;

  try {
    await client.connect(transport);
    record(
      'Connect MCP client',
      true,
      USE_STDIO ? 'Connected via stdio' : `Connected via Streamable HTTP (${MCP_URL})`,
    );

    // 1. Load AvatarSample_B.vrm (fallback to sample if offline)
    let loadRes = await client.callTool({
      name: 'model_load',
      arguments: { source: 'url', url: TEST_MODEL_URL },
    });
    let loadJson = parseToolJson(loadRes);
    if (!loadJson.ok) {
      loadRes = await client.callTool({
        name: 'model_load',
        arguments: { source: 'sample' },
      });
      loadJson = parseToolJson(loadRes);
    }
    const loadedModel = (loadJson.data as { model?: { title?: string; springBoneCount?: number } })?.model;
    record(
      'Load multi-spring-bone VRM model',
      Boolean(loadJson.ok && loadedModel?.title),
      loadedModel ? `${loadedModel.title} (springs=${loadedModel.springBoneCount ?? 0})` : JSON.stringify(loadJson),
    );
    if (!loadJson.ok) throw new Error('Failed to load model');

    await client.callTool({ name: 'scene_reset', arguments: {} });

    // 2. Read model_info (embedded VRM metadata + debug metrics)
    const infoRes = await client.callTool({ name: 'model_info', arguments: {} });
    const infoJson = parseToolJson(infoRes);
    const infoData = infoJson.data as {
      name?: string;
      vrmVersion?: string;
      triangleCount?: number;
      boneCount?: number;
      springBoneCount?: number;
      materialCount?: number;
      drawCalls?: number;
      textureMemoryBytes?: number;
      meta?: { name?: string; authors?: string[]; licenseName?: string };
    };
    const infoOk = Boolean(
      infoJson.ok &&
        infoData &&
        (infoData.triangleCount ?? 0) > 0 &&
        (infoData.boneCount ?? 0) > 0 &&
        (infoData.springBoneCount ?? 0) > 0 &&
        (infoData.materialCount ?? 0) > 0 &&
        (infoData.drawCalls ?? 0) > 0 &&
        (infoData.textureMemoryBytes ?? 0) > 0 &&
        infoData.meta,
    );
    record(
      'Read model_info (metadata + debug metrics)',
      infoOk,
      infoData
        ? `${infoData.name} (${infoData.vrmVersion}, springs=${infoData.springBoneCount}, mats=${infoData.materialCount}, draws=${infoData.drawCalls}, tex=${infoData.textureMemoryBytes}B, authors=${infoData.meta?.authors?.join(', ') || 'none'})`
        : JSON.stringify(infoJson),
    );

    // 3. List look parameters and verify all sections are present
    const listRes = await client.callTool({
      name: 'look_parameters',
      arguments: { action: 'list' },
    });
    const listJson = parseToolJson(listRes);
    const look = listJson.data as LookStateData | undefined;
    const expectedSections = ['expressions', 'springBones', 'lookAt', 'materials', 'lighting'];
    const sectionsPresent = expectedSections.every((s) => look?.sections?.includes(s));
    record(
      'List look parameters (all 5 sections)',
      Boolean(listJson.ok && look && sectionsPresent && look.parameters.length > 10),
      look ? `sections=[${look.sections.join(', ')}], count=${look.parameters.length}` : JSON.stringify(listJson),
    );
    if (!look) throw new Error('Missing look state');

    const exprParam =
      look.parameters.find((p) => p.id === 'expression.happy') ??
      look.parameters.find((p) => p.section === 'expressions' && p.id !== 'expression.neutral') ??
      look.parameters.find((p) => p.section === 'expressions');
    const springStiffParam = look.parameters.find(
      (p) => p.section === 'springBones' && p.id.endsWith('.stiffness'),
    );
    const springGravityParam = look.parameters.find(
      (p) => p.section === 'springBones' && p.id.endsWith('.gravityPower'),
    );
    const exposureParam = look.parameters.find((p) => p.id === 'lighting.exposure');
    const lookAtEnableParam = look.parameters.find((p) => p.id === 'lookAt.enabled');

    // 4. Verify strict validation errors (UNKNOWN_PARAMETER & OUT_OF_RANGE)
    const unknownRes = await client.callTool({
      name: 'look_parameters',
      arguments: {
        action: 'set',
        values: { 'expression.doesNotExistSmokeXYZ': 0.5 },
      },
    });
    const unknownJson = parseToolJson(unknownRes);
    const unknownCode = (unknownJson.error as { code?: string })?.code;

    const rangeRes = await client.callTool({
      name: 'look_parameters',
      arguments: {
        action: 'set',
        values: { [exprParam?.id ?? 'lighting.exposure']: 999 },
      },
    });
    const rangeJson = parseToolJson(rangeRes);
    const rangeCode = (rangeJson.error as { code?: string })?.code;

    record(
      'Reject unknown & out-of-range parameters cleanly',
      Boolean(
        unknownJson.ok === false &&
          unknownCode === 'UNKNOWN_PARAMETER' &&
          rangeJson.ok === false &&
          rangeCode === 'OUT_OF_RANGE',
      ),
      `unknown=${unknownCode}, range=${rangeCode}`,
    );

    // 5. Set expression + spring bone + look-at + lighting parameters
    const setValues: Record<string, number | boolean> = {};
    if (exprParam) setValues[exprParam.id] = 0.8;
    if (springStiffParam) {
      setValues[springStiffParam.id] = Math.min(springStiffParam.max ?? 4, Number(springStiffParam.defaultValue) * 0.35 + 0.1);
    }
    if (springGravityParam) {
      setValues[springGravityParam.id] = Math.min(springGravityParam.max ?? 4, Number(springGravityParam.defaultValue) + 0.8);
    }
    if (exposureParam) setValues[exposureParam.id] = 1.18;
    if (lookAtEnableParam) setValues[lookAtEnableParam.id] = true;

    const setRes = await client.callTool({
      name: 'look_parameters',
      arguments: { action: 'set', values: setValues },
    });
    const setJson = parseToolJson(setRes);
    const stateAfterSet = parseToolJson(await client.callTool({ name: 'scene_get_state', arguments: {} }));
    const lookAfterSet = (stateAfterSet.data as { look?: LookStateData })?.look;
    record(
      'Set expression, spring bones, look-at & lighting',
      Boolean(setJson.ok && lookAfterSet && lookAfterSet.changedCount >= 4),
      lookAfterSet
        ? `changedCount=${lookAfterSet.changedCount}, keys=[${Object.keys(setValues).join(', ')}]`
        : JSON.stringify(setJson),
    );

    // 6. Pause, nudge avatar, step 20 frames, and verify spring bones physically move
    await client.callTool({ name: 'time_control', arguments: { action: 'pause' } });
    const beforeStepState = parseToolJson(await client.callTool({ name: 'scene_get_state', arguments: {} }));
    const beforeMotion = (beforeStepState.data as { look?: LookStateData })?.look?.springBoneMotion;

    await client.callTool({
      name: 'avatar_transform',
      arguments: { position: { x: 0.35 }, rotationDeg: { y: 24 }, relative: true },
    });
    await client.callTool({
      name: 'time_control',
      arguments: { action: 'step', frames: 20, dt: 1 / 60 },
    });
    const afterStepState = parseToolJson(await client.callTool({ name: 'scene_get_state', arguments: {} }));
    const afterMotion = (afterStepState.data as { look?: LookStateData })?.look?.springBoneMotion;

    const springMoved = Boolean(
      beforeMotion &&
        afterMotion &&
        afterMotion.jointCount > 0 &&
        Math.abs(afterMotion.tipChecksum - beforeMotion.tipChecksum) > 1e-4,
    );
    record(
      'Spring bones respond to stepped motion',
      springMoved,
      beforeMotion && afterMotion
        ? `joints=${afterMotion.jointCount}, checksum ${beforeMotion.tipChecksum} -> ${afterMotion.tipChecksum}, avgDisp=${afterMotion.avgDisplacement}`
        : 'missing springBoneMotion telemetry',
    );

    // Reset avatar transform & resume simulation for clean screenshot
    await client.callTool({ name: 'avatar_transform', arguments: { reset: true } });
    await client.callTool({ name: 'time_control', arguments: { action: 'resume' } });
    await client.callTool({ name: 'camera_control', arguments: { preset: 'face' } });

    // 7. Capture screenshot showing live parameter tweaks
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
        path.join(SAVE_SHOT_DIR, 'phase4-mcp-look.jpg'),
        Buffer.from(imgBlock.data, 'base64'),
      );
    }
    record(
      'Capture screenshot with active parameter edits',
      Boolean(imgBlock && shotBytes > 1000),
      imgBlock ? `${imgBlock.mimeType}, ${shotBytes} bytes` : 'missing image block',
    );

    // 8. Save preset -> reset all -> apply preset -> verify values restored
    const saveRes = await client.callTool({
      name: 'look_presets',
      arguments: { action: 'save', name: 'Phase4 Smoke Preset', onlyChanged: true },
    });
    const saveJson = parseToolJson(saveRes);
    const savedPreset = (saveJson.data as { preset?: { id: string; name: string; values: Record<string, unknown> } })
      ?.preset;
    createdPresetId = savedPreset?.id ?? null;

    const resetRes = await client.callTool({
      name: 'look_parameters',
      arguments: { action: 'reset' },
    });
    const resetJson = parseToolJson(resetRes);
    const changedAfterReset = (resetJson.data as { look?: LookStateData })?.look?.changedCount ?? -1;

    const applySavedRes = await client.callTool({
      name: 'look_presets',
      arguments: { action: 'apply', presetId: createdPresetId ?? undefined },
    });
    const applySavedJson = parseToolJson(applySavedRes);
    const applySavedData = applySavedJson.data as {
      applied?: string[];
      skipped?: string[];
      look?: LookStateData;
    };
    record(
      'Save preset, reset all to 0, re-apply saved preset',
      Boolean(
        saveJson.ok &&
          savedPreset &&
          resetJson.ok &&
          changedAfterReset === 0 &&
          applySavedJson.ok &&
          (applySavedData?.applied?.length ?? 0) >= 4 &&
          (applySavedData?.look?.changedCount ?? 0) >= 4,
      ),
      `saved=${savedPreset?.name}, afterReset=${changedAfterReset}, reapplied=${applySavedData?.applied?.length ?? 0}`,
    );

    // 9. Apply inline cross-model preset with a nonexistent parameter -> verify applied + skipped report
    const partialApplyRes = await client.callTool({
      name: 'look_presets',
      arguments: {
        action: 'apply',
        preset: {
          name: 'CrossModelTest',
          values: {
            'lighting.exposure': 1.24,
            'expression.nonexistent_cross_model_expr': 0.65,
          },
        },
      },
    });
    const partialApplyJson = parseToolJson(partialApplyRes);
    const partialData = partialApplyJson.data as { applied?: string[]; skipped?: string[] };
    record(
      'Apply partial preset & report skipped parameters',
      Boolean(
        partialApplyJson.ok &&
          partialData?.applied?.includes('lighting.exposure') &&
          partialData?.skipped?.includes('expression.nonexistent_cross_model_expr'),
      ),
      partialData
        ? `applied=[${(partialData.applied ?? []).join(', ')}], skipped=[${(partialData.skipped ?? []).join(', ')}]`
        : JSON.stringify(partialApplyJson),
    );

    // 10. Clean up: reset parameters and delete test preset
    const finalResetRes = await client.callTool({
      name: 'look_parameters',
      arguments: { action: 'reset' },
    });
    const finalResetJson = parseToolJson(finalResetRes);
    let deleteOk = true;
    if (createdPresetId) {
      const delRes = await client.callTool({
        name: 'look_presets',
        arguments: { action: 'delete', presetId: createdPresetId },
      });
      deleteOk = Boolean(parseToolJson(delRes).ok);
      createdPresetId = null;
    }
    const finalChanged = (finalResetJson.data as { look?: LookStateData })?.look?.changedCount ?? -1;
    record(
      'Reset to original values & delete test preset',
      Boolean(finalResetJson.ok && finalChanged === 0 && deleteOk),
      `changedCount=${finalChanged}, presetDeleted=${deleteOk}`,
    );
  } finally {
    if (createdPresetId) {
      await client
        .callTool({ name: 'look_presets', arguments: { action: 'delete', presetId: createdPresetId } })
        .catch(() => {});
    }
    await client.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nPhase 4 smoke test summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[FAIL] Smoke test aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
