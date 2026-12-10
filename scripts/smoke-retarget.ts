import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const USE_STDIO = process.argv.includes('--stdio');
const MCP_URL = process.env.VRM_BENCH_MCP_URL?.trim() || 'http://127.0.0.1:3000/mcp';
const SAVE_SHOT_DIR = process.env.SAVE_SCREENSHOT_DIR?.trim() || '';
const FIXTURE_FBX_SOURCE = path.resolve('fixtures/Sad_Idle_3bd88ec7.txt');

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

// ── Minimal Binary FBX v7400 writer for negative error-path tests ──────────────

type FbxProp =
  | { type: 'S'; value: string }
  | { type: 'L'; value: bigint }
  | { type: 'D'; value: number }
  | { type: 'l'; values: bigint[] }
  | { type: 'f'; values: number[] };

interface FbxNodeSpec {
  name: string;
  props?: FbxProp[];
  children?: FbxNodeSpec[];
}

function encodeProp(prop: FbxProp): Uint8Array {
  const enc = new TextEncoder();
  if (prop.type === 'S') {
    const str = enc.encode(prop.value);
    const out = new Uint8Array(1 + 4 + str.length);
    out[0] = 'S'.charCodeAt(0);
    new DataView(out.buffer).setUint32(1, str.length, true);
    out.set(str, 5);
    return out;
  }
  if (prop.type === 'L') {
    const out = new Uint8Array(1 + 8);
    out[0] = 'L'.charCodeAt(0);
    new DataView(out.buffer).setBigInt64(1, prop.value, true);
    return out;
  }
  if (prop.type === 'D') {
    const out = new Uint8Array(1 + 8);
    out[0] = 'D'.charCodeAt(0);
    new DataView(out.buffer).setFloat64(1, prop.value, true);
    return out;
  }
  if (prop.type === 'l') {
    const byteLen = prop.values.length * 8;
    const out = new Uint8Array(1 + 12 + byteLen);
    out[0] = 'l'.charCodeAt(0);
    const view = new DataView(out.buffer);
    view.setUint32(1, prop.values.length, true);
    view.setUint32(5, 0, true); // uncompressed
    view.setUint32(9, byteLen, true);
    for (let i = 0; i < prop.values.length; i++) {
      view.setBigInt64(13 + i * 8, prop.values[i], true);
    }
    return out;
  }
  // 'f'
  const byteLen = prop.values.length * 4;
  const out = new Uint8Array(1 + 12 + byteLen);
  out[0] = 'f'.charCodeAt(0);
  const view = new DataView(out.buffer);
  view.setUint32(1, prop.values.length, true);
  view.setUint32(5, 0, true);
  view.setUint32(9, byteLen, true);
  for (let i = 0; i < prop.values.length; i++) {
    view.setFloat32(13 + i * 4, prop.values[i], true);
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeFbxNode(node: FbxNodeSpec, startOffset: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(node.name);
  const propsEncoded = (node.props ?? []).map(encodeProp);
  const propBytes = concatBytes(propsEncoded);

  const headerSize = 13 + nameBytes.length;
  let childCursor = startOffset + headerSize + propBytes.length;
  const childChunks: Uint8Array[] = [];
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      const encoded = encodeFbxNode(child, childCursor);
      childChunks.push(encoded);
      childCursor += encoded.length;
    }
    // 13-byte null sentinel terminating nested children
    childChunks.push(new Uint8Array(13));
    childCursor += 13;
  }

  const endOffset = childCursor;
  const header = new Uint8Array(headerSize);
  const view = new DataView(header.buffer);
  view.setUint32(0, endOffset, true);
  view.setUint32(4, propsEncoded.length, true);
  view.setUint32(8, propBytes.length, true);
  header[12] = nameBytes.length;
  header.set(nameBytes, 13);

  return concatBytes([header, propBytes, ...childChunks]);
}

function buildMinimalBinaryFbx(topNodes: FbxNodeSpec[]): Uint8Array {
  const magic = new TextEncoder().encode('Kaydara FBX Binary  \0');
  const header = new Uint8Array(27);
  header.set(magic, 0);
  header[21] = 0x1a;
  header[22] = 0x00;
  new DataView(header.buffer).setUint32(23, 7400, true);

  let cursor = header.length;
  const chunks: Uint8Array[] = [header];
  for (const node of topNodes) {
    const encoded = encodeFbxNode(node, cursor);
    chunks.push(encoded);
    cursor += encoded.length;
  }
  // Top-level null sentinel
  chunks.push(new Uint8Array(13));
  return concatBytes(chunks);
}

async function main(): Promise<void> {
  const stamp = Date.now();
  const tmpFbxPath = path.join(os.tmpdir(), `Sad_Idle_smoke_${stamp}.fbx`);
  const tmpVrmaPath = path.join(os.tmpdir(), `Sad_Idle_exported_${stamp}.vrma`);
  const tmpAsciiFbxPath = path.join(os.tmpdir(), `ascii_test_${stamp}.fbx`);
  const tmpMeshOnlyFbxPath = path.join(os.tmpdir(), `mesh_only_${stamp}.fbx`);
  const tmpNoCoreBonesFbxPath = path.join(os.tmpdir(), `prop_only_${stamp}.fbx`);

  const client = new Client({
    name: 'vrm-playground-retarget-smoke',
    version: '1.0.0',
  });

  const transport = USE_STDIO
    ? new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'server/mcp-stdio.ts'],
        cwd: process.cwd(),
      })
    : new StreamableHTTPClientTransport(new URL(MCP_URL));

  const createdClipIds: string[] = [];

  try {
    await fs.copyFile(FIXTURE_FBX_SOURCE, tmpFbxPath);

    await client.connect(transport);
    record(
      'Connect MCP client',
      true,
      USE_STDIO ? 'Connected via stdio' : `Connected via Streamable HTTP (${MCP_URL})`,
    );

    // 1. Load sample avatar & reset view
    const loadModelRes = await client.callTool({
      name: 'model_load',
      arguments: { source: 'sample' },
    });
    const loadModelJson = parseToolJson(loadModelRes);
    const modelTitle = (loadModelJson.data as { model?: { title?: string } })?.model?.title;
    record('Load sample VRM', Boolean(loadModelJson.ok && modelTitle), modelTitle ?? 'failed');
    if (!loadModelJson.ok) throw new Error('Model load failed');

    await client.callTool({ name: 'scene_reset', arguments: {} });

    // 2. Load real Mixamo binary .fbx via animation_load
    const fbxLoadRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpFbxPath, autoPlay: true },
    });
    const fbxLoadJson = parseToolJson(fbxLoadRes);
    const fbxAnim = (
      fbxLoadJson.data as {
        animation?: {
          activeClipId: string | null;
          clips: Array<{
            id: string;
            name: string;
            format: string;
            boneCount: number;
            duration: number;
            retargetable?: boolean;
            rigProfile?: string | null;
          }>;
        };
      }
    )?.animation;
    const fbxClip = fbxAnim?.clips.find((c) => c.id === fbxAnim.activeClipId);
    if (fbxClip) createdClipIds.push(fbxClip.id);
    record(
      'Load Mixamo binary .fbx',
      Boolean(
        fbxLoadJson.ok &&
          fbxClip &&
          fbxClip.format === 'fbx' &&
          fbxClip.retargetable === true &&
          fbxClip.boneCount >= 20 &&
          fbxClip.duration > 1,
      ),
      fbxClip
        ? `${fbxClip.name} (format=${fbxClip.format}, profile=${fbxClip.rigProfile}, bones=${fbxClip.boneCount}, dur=${fbxClip.duration}s)`
        : JSON.stringify(fbxLoadJson),
    );
    if (!fbxClip) throw new Error('FBX load failed');

    // 3. Step deterministically & verify playback advances + capture screenshot
    const stepRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'step', frames: 20, dt: 1 / 60 },
    });
    const stepJson = parseToolJson(stepRes);
    const steppedTime =
      (stepJson.data as { animation?: { timeSec: number } })?.animation?.timeSec ?? -1;
    record(
      'Step retargeted .fbx deterministically (+20f)',
      Boolean(stepJson.ok && steppedTime > 0.25),
      `timeSec=${steppedTime.toFixed(3)}s`,
    );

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
        path.join(SAVE_SHOT_DIR, 'retarget-mcp-fbx.jpg'),
        Buffer.from(imgBlock.data, 'base64'),
      );
    }
    record(
      'Capture screenshot of retargeted .fbx pose',
      Boolean(imgBlock && shotBytes > 1000),
      imgBlock ? `${imgBlock.mimeType}, ${shotBytes} bytes` : 'missing image block',
    );

    // 4. Inspect retarget mapping report via animation_retarget(get)
    const getRetargetRes = await client.callTool({
      name: 'animation_retarget',
      arguments: { action: 'get', clipId: fbxClip.id },
    });
    const getRetargetJson = parseToolJson(getRetargetRes);
    const retargetInfo = getRetargetJson.data as
      | {
          clipId: string;
          mappingReport: {
            profileId: string;
            matchedCount: number;
            missingCore: string[];
          };
          config: { inPlace: boolean; floorClamp: boolean; hipsScaleMode: string };
        }
      | undefined;
    record(
      'Inspect retarget mapping report (get)',
      Boolean(
        getRetargetJson.ok &&
          retargetInfo?.mappingReport.profileId === 'mixamo' &&
          retargetInfo.mappingReport.matchedCount >= 20 &&
          retargetInfo.mappingReport.missingCore.length === 0,
      ),
      retargetInfo
        ? `profile=${retargetInfo.mappingReport.profileId}, matched=${retargetInfo.mappingReport.matchedCount}, missingCore=${retargetInfo.mappingReport.missingCore.length}`
        : JSON.stringify(getRetargetJson),
    );

    // 5. Mutate retarget settings live via animation_retarget(set)
    const setRetargetRes = await client.callTool({
      name: 'animation_retarget',
      arguments: {
        action: 'set',
        clipId: fbxClip.id,
        config: {
          inPlace: true,
          floorClamp: true,
          hipsScaleMode: 'manual',
          hipsScale: 1.15,
          limbRollOffsetsDeg: { leftLowerArm: 15 },
        },
      },
    });
    const setRetargetJson = parseToolJson(setRetargetRes);
    const updatedCfg = (
      setRetargetJson.data as {
        retarget?: {
          config: {
            inPlace: boolean;
            floorClamp: boolean;
            hipsScaleMode: string;
            hipsScale: number;
            limbRollOffsetsDeg: Record<string, number>;
          };
        };
      }
    )?.retarget?.config;

    const stateRes = await client.callTool({ name: 'scene_get_state', arguments: {} });
    const stateJson = parseToolJson(stateRes);
    const clipInState = (
      stateJson.data as {
        animation?: {
          clips: Array<{ id: string; retargetConfig?: { inPlace?: boolean; floorClamp?: boolean } }>;
        };
      }
    )?.animation?.clips.find((c) => c.id === fbxClip.id);

    record(
      'Mutate retarget config live & verify scene_get_state',
      Boolean(
        setRetargetJson.ok &&
          updatedCfg?.inPlace === true &&
          updatedCfg.floorClamp === true &&
          updatedCfg.hipsScaleMode === 'manual' &&
          Math.abs(updatedCfg.hipsScale - 1.15) < 1e-4 &&
          Math.abs((updatedCfg.limbRollOffsetsDeg.leftLowerArm ?? 0) - 15) < 1e-4 &&
          clipInState?.retargetConfig?.inPlace === true &&
          clipInState?.retargetConfig?.floorClamp === true,
      ),
      updatedCfg ? JSON.stringify(updatedCfg) : JSON.stringify(setRetargetJson),
    );

    // 6. Reset retarget config via animation_retarget(reset), then re-enable inPlace for export
    const resetRetargetRes = await client.callTool({
      name: 'animation_retarget',
      arguments: { action: 'reset', clipId: fbxClip.id },
    });
    const resetRetargetJson = parseToolJson(resetRetargetRes);
    const resetCfg = (
      resetRetargetJson.data as { retarget?: { config: { inPlace: boolean; hipsScaleMode: string } } }
    )?.retarget?.config;
    record(
      'Reset retarget config to defaults',
      Boolean(
        resetRetargetJson.ok &&
          resetCfg?.inPlace === false &&
          resetCfg.hipsScaleMode === 'auto',
      ),
      resetCfg ? JSON.stringify(resetCfg) : JSON.stringify(resetRetargetJson),
    );

    await client.callTool({
      name: 'animation_retarget',
      arguments: { action: 'set', clipId: fbxClip.id, config: { inPlace: true, floorClamp: true } },
    });

    // 7. Export retargeted animation to .vrma on disk and validate GLB + VRMC_vrm_animation
    const exportRes = await client.callTool({
      name: 'animation_export_vrma',
      arguments: { clipId: fbxClip.id, outPath: tmpVrmaPath },
    });
    const exportJson = parseToolJson(exportRes);
    const exportData = exportJson.data as
      | { outPath?: string; byteLength?: number; fileName?: string }
      | undefined;

    let vrmaHeaderOk = false;
    let vrmaExtOk = false;
    if (exportJson.ok) {
      const diskBytes = await fs.readFile(tmpVrmaPath);
      const magic = diskBytes.readUInt32LE(0);
      vrmaHeaderOk = magic === 0x46546c67 && diskBytes.byteLength > 1000;
      const jsonChunkLen = diskBytes.readUInt32LE(12);
      const jsonChunkStr = diskBytes.subarray(20, 20 + jsonChunkLen).toString('utf8');
      vrmaExtOk = jsonChunkStr.includes('VRMC_vrm_animation');
    }
    record(
      'Export retargeted clip to .vrma (GLB + VRMC_vrm_animation)',
      Boolean(exportJson.ok && vrmaHeaderOk && vrmaExtOk),
      exportData
        ? `${exportData.fileName} (${exportData.byteLength} bytes, saved=${exportData.outPath})`
        : JSON.stringify(exportJson),
    );

    // 8. Reload the exported .vrma and play/step cleanly
    const reloadRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpVrmaPath, autoPlay: true },
    });
    const reloadJson = parseToolJson(reloadRes);
    const reloadAnim = (
      reloadJson.data as {
        animation?: {
          activeClipId: string | null;
          clips: Array<{ id: string; name: string; format: string; boneCount: number }>;
        };
      }
    )?.animation;
    const reloadedClip = reloadAnim?.clips.find((c) => c.id === reloadAnim.activeClipId);
    if (reloadedClip) createdClipIds.push(reloadedClip.id);

    const stepReloadRes = await client.callTool({
      name: 'animation_control',
      arguments: { action: 'step', frames: 10, dt: 1 / 60 },
    });
    const stepReloadJson = parseToolJson(stepReloadRes);
    const reloadTime =
      (stepReloadJson.data as { animation?: { timeSec: number } })?.animation?.timeSec ?? -1;

    record(
      'Reload exported .vrma & step playback',
      Boolean(
        reloadJson.ok &&
          reloadedClip &&
          reloadedClip.format === 'vrma' &&
          reloadedClip.boneCount >= 20 &&
          stepReloadJson.ok &&
          reloadTime > 0.1,
      ),
      reloadedClip
        ? `${reloadedClip.name} (format=${reloadedClip.format}, bones=${reloadedClip.boneCount}, time=${reloadTime.toFixed(3)}s)`
        : JSON.stringify(reloadJson),
    );

    // 9. Negative test: ASCII FBX rejected with ASCII_FBX_UNSUPPORTED
    await fs.writeFile(
      tmpAsciiFbxPath,
      '; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n}\n',
      'utf8',
    );
    const asciiRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpAsciiFbxPath, autoPlay: false },
    });
    const asciiJson = parseToolJson(asciiRes);
    const asciiCode = (asciiJson.error as { code?: string } | undefined)?.code;
    record(
      'Reject ASCII FBX (ASCII_FBX_UNSUPPORTED)',
      Boolean(asciiJson.ok === false && asciiCode === 'ASCII_FBX_UNSUPPORTED'),
      `code=${asciiCode ?? 'none'}`,
    );

    // 10. Negative test: Mesh-only binary FBX (no animation curves) rejected with NO_ANIMATION_CURVES
    const meshOnlyBytes = buildMinimalBinaryFbx([
      {
        name: 'Objects',
        children: [
          {
            name: 'Model',
            props: [
              { type: 'L', value: 1001n },
              { type: 'S', value: 'mixamorig:Hips\u0000\u0001Model' },
              { type: 'S', value: 'LimbNode' },
            ],
          },
        ],
      },
      { name: 'Connections', children: [] },
    ]);
    await fs.writeFile(tmpMeshOnlyFbxPath, Buffer.from(meshOnlyBytes));
    const meshOnlyRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpMeshOnlyFbxPath, autoPlay: false },
    });
    const meshOnlyJson = parseToolJson(meshOnlyRes);
    const meshOnlyCode = (meshOnlyJson.error as { code?: string } | undefined)?.code;
    record(
      'Reject mesh-only binary FBX (NO_ANIMATION_CURVES)',
      Boolean(meshOnlyJson.ok === false && meshOnlyCode === 'NO_ANIMATION_CURVES'),
      `code=${meshOnlyCode ?? 'none'}`,
    );

    // 11. Negative test: Non-humanoid binary FBX (prop animation) rejected with MISSING_CORE_BONES
    const propAnimBytes = buildMinimalBinaryFbx([
      {
        name: 'Objects',
        children: [
          {
            name: 'Model',
            props: [
              { type: 'L', value: 2001n },
              { type: 'S', value: 'PropBox\u0000\u0001Model' },
              { type: 'S', value: 'LimbNode' },
            ],
          },
          {
            name: 'AnimationCurveNode',
            props: [
              { type: 'L', value: 2002n },
              { type: 'S', value: 'R\u0000\u0001AnimCurveNode' },
              { type: 'S', value: '' },
            ],
          },
          {
            name: 'AnimationCurve',
            props: [
              { type: 'L', value: 2003n },
              { type: 'S', value: '\u0000\u0001AnimCurve' },
              { type: 'S', value: '' },
            ],
            children: [
              { name: 'KeyTime', props: [{ type: 'l', values: [0n, 46186158000n] }] },
              { name: 'KeyValueFloat', props: [{ type: 'f', values: [0, 45] }] },
            ],
          },
        ],
      },
      {
        name: 'Connections',
        children: [
          {
            name: 'C',
            props: [
              { type: 'S', value: 'OP' },
              { type: 'L', value: 2002n },
              { type: 'L', value: 2001n },
              { type: 'S', value: 'Lcl Rotation' },
            ],
          },
          {
            name: 'C',
            props: [
              { type: 'S', value: 'OP' },
              { type: 'L', value: 2003n },
              { type: 'L', value: 2002n },
              { type: 'S', value: 'd|X' },
            ],
          },
        ],
      },
    ]);
    await fs.writeFile(tmpNoCoreBonesFbxPath, Buffer.from(propAnimBytes));
    const propRes = await client.callTool({
      name: 'animation_load',
      arguments: { source: 'file', path: tmpNoCoreBonesFbxPath, autoPlay: false },
    });
    const propJson = parseToolJson(propRes);
    const propCode = (propJson.error as { code?: string } | undefined)?.code;
    record(
      'Reject non-humanoid binary FBX (MISSING_CORE_BONES)',
      Boolean(propJson.ok === false && propCode === 'MISSING_CORE_BONES'),
      `code=${propCode ?? 'none'}`,
    );

    // Clean up clips created during smoke test
    for (const clipId of createdClipIds) {
      await client
        .callTool({ name: 'animation_unload', arguments: { clipId } })
        .catch(() => {});
    }
  } finally {
    await client.close();
    await Promise.all([
      fs.rm(tmpFbxPath, { force: true }).catch(() => {}),
      fs.rm(tmpVrmaPath, { force: true }).catch(() => {}),
      fs.rm(tmpAsciiFbxPath, { force: true }).catch(() => {}),
      fs.rm(tmpMeshOnlyFbxPath, { force: true }).catch(() => {}),
      fs.rm(tmpNoCoreBonesFbxPath, { force: true }).catch(() => {}),
    ]);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nRetarget smoke test summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[FAIL] Smoke test aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
