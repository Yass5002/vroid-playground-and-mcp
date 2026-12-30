import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ActiveHandPresetSchema,
  BoneEulerRecordSchema,
  CameraPresetSchema,
  CameraProjectionSchema,
  COMMAND_CONTRACT_VERSION,
  errorResult,
  ExternalPresetSchema,
  HandPresetInputSchema,
  LookParameterSectionSchema,
  LookParameterValueSchema,
  okResult,
  PartialVec3Schema,
  PbikEffectorIdSchema,
  PbikEffectorsMapSchema,
  PbikHandleIdSchema,
  PbikPinPatchSchema,
  PoseKeyframeMaskSchema,
  PoseSculptAidsPatchSchema,
  PoseSculptPresetSchema,
  RetargetConfigPatchSchema,
  SceneObjectAnchorInputSchema,
  SceneObjectMaterialModeSchema,
  SceneObjectOwnershipKeyframeSchema,
  SceneObjectParentBindingSchema,
  SceneObjectReverseIkBindingSchema,
  SceneObjectRoleSchema,
  SceneObjectTransformKeyframeSchema,
  SceneObjectVec3TupleSchema,
  ScreenshotPassSchema,
  Vec3InputSchema,
  Vec3Schema,
  VrmHumanBoneNameSchema,
  WardrobeCategorySchema,
  type CommandResult,
} from '../src/core/commands';
import { JsonTimelineSchema } from '../src/core/jsonTimeline';
import type { ScreenshotResult } from '../src/core/types';
import type { BridgeDispatchClient } from './bridge';
import { writeLocalVrmaFile, writeLocalWardrobeFile } from './security';

function formatJsonToolResult(result: CommandResult) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(result, null, 2),
      },
    ],
    ...(result.ok ? {} : { isError: true }),
  };
}

const MCP_POLE_VEC3_SCHEMA = z.tuple([
  z.number().finite().min(-10).max(10),
  z.number().finite().min(-5).max(10),
  z.number().finite().min(-10).max(10),
]);

const MCP_POLE_TARGETS_MAP_SCHEMA = z
  .object({
    leftKneePole: MCP_POLE_VEC3_SCHEMA,
    rightKneePole: MCP_POLE_VEC3_SCHEMA,
    leftElbowPole: MCP_POLE_VEC3_SCHEMA,
    rightElbowPole: MCP_POLE_VEC3_SCHEMA,
    leftKnee: MCP_POLE_VEC3_SCHEMA,
    rightKnee: MCP_POLE_VEC3_SCHEMA,
    leftElbow: MCP_POLE_VEC3_SCHEMA,
    rightElbow: MCP_POLE_VEC3_SCHEMA,
  })
  .partial();

function normalizeMcpPoleTargets(
  raw?: Record<string, [number, number, number]>,
): Record<'leftKneePole' | 'rightKneePole' | 'leftElbowPole' | 'rightElbowPole', [number, number, number]> | undefined {
  if (!raw) return undefined;
  const aliasMap: Record<string, 'leftKneePole' | 'rightKneePole' | 'leftElbowPole' | 'rightElbowPole'> = {
    leftKneePole: 'leftKneePole',
    rightKneePole: 'rightKneePole',
    leftElbowPole: 'leftElbowPole',
    rightElbowPole: 'rightElbowPole',
    leftKnee: 'leftKneePole',
    rightKnee: 'rightKneePole',
    leftElbow: 'leftElbowPole',
    rightElbow: 'rightElbowPole',
  };
  const out: Partial<
    Record<'leftKneePole' | 'rightKneePole' | 'leftElbowPole' | 'rightElbowPole', [number, number, number]>
  > = {};
  for (const [k, v] of Object.entries(raw)) {
    const canonical = aliasMap[k];
    if (canonical && v) out[canonical] = v;
  }
  return Object.keys(out).length > 0
    ? (out as Record<
        'leftKneePole' | 'rightKneePole' | 'leftElbowPole' | 'rightElbowPole',
        [number, number, number]
      >)
    : undefined;
}

const McpSequenceKeyframeSchema = z.object({
  timeSec: z.number().finite().min(0).max(60).describe('Timestamp in seconds for this keyframe.'),
  holdSec: z
    .number()
    .finite()
    .min(0)
    .max(10)
    .optional()
    .describe('Optional hold plateau duration in seconds around timeSec (default 0 = smooth C1 spline flow without dead stops; set >0 only for deliberate pauses).'),
  label: z.string().trim().max(60).optional().describe('Human-readable label (e.g. "Sit down", "Wave").'),
  fromPrevious: z
    .boolean()
    .optional()
    .describe(
      'When true (or when no sculptPreset is given on keyframe > 0), builds incrementally from the previous keyframe pose; set false to start from neutral.',
    ),
  sculptPreset: PoseSculptPresetSchema.optional().describe(
    'Optional starter pose ("stand", "sit", "crouch", "kneel", "heartHands", "prayerHands", "talkingOpen", "waveRight", "tPose").',
  ),
  effectors: PbikEffectorsMapSchema.optional().describe(
    'PBIK effector targets keyed by "hips"|"chest"|"head"|"leftHand"|"rightHand"|"leftFoot"|"rightFoot". Each supports relative `offset: [dx,dy,dz]` (meters, +X avatar left, +Y up, +Z forward; optional `offsetFrom: "current"|"rest"`), absolute `position: [x,y,z]`, semantic object anchor `anchor: "<objectId>:<anchorId>"` (e.g. "chair-1:seat" or "mug-1:grip", optional `matchRotation: true`), optional `rotationEulerDeg: [rx,ry,rz]` or quaternion `rotation`, and `weight`.',
  ),
  activeEffector: PbikEffectorIdSchema.nullable().optional(),
  poleTargets: MCP_POLE_TARGETS_MAP_SCHEMA.optional().describe(
    'Optional pole vector hints ("leftKneePole"|"rightKneePole"|"leftElbowPole"|"rightElbowPole", short aliases like "leftKnee" also accepted).',
  ),
  pins: PbikPinPatchSchema.optional(),
  aids: PoseSculptAidsPatchSchema.optional(),
  handPreset: HandPresetInputSchema.optional().describe(
    'Optional finger preset: shorthand string ("relaxed"|"open"|"fist"|"point"|"peace"|"pinch"|"heart") or { hand?: "left"|"right"|"both", preset, strength?: 0..1 }.',
  ),
  bones: BoneEulerRecordSchema.optional().describe('Optional canonical VRM 1.0 Euler XYZ degree bone overrides applied after PBIK.'),
  relativeBones: z.boolean().optional().describe('When true, composes `bones` as local deltas onto PBIK pose.'),
  mirror: z.enum(['leftToRight', 'rightToLeft']).optional(),
  expressions: z
    .record(z.string().min(1).max(40), z.number().finite().min(0).max(1))
    .optional()
    .describe('Optional facial expression weights active around this keyframe (e.g. { happy: 0.85 } or { surprised: 0.6 }).'),
  ease: z.enum(['smoothstep', 'linear', 'easeInOut']).optional().describe('Transition easing into this keyframe (default "smoothstep").'),
  mask: PoseKeyframeMaskSchema.optional().describe('Body mask (default "fullBody").'),
});

export function createBenchMcpServer(bridge: BridgeDispatchClient): McpServer {
  const server = new McpServer({
    name: 'vrm-playground',
    version: COMMAND_CONTRACT_VERSION,
  });

  // ---------------------------------------------------------------------------
  // SCENE tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'scene_list_clients',
    {
      title: 'List Connected Viewports',
      description:
        'List paired VRM Playground browser pages currently connected (desktop or phone) so you can inspect active devices or target a specific clientId.',
      inputSchema: {},
    },
    async () => {
      try {
        const clients = await bridge.listClients();
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  ok: true,
                  contractVersion: COMMAND_CONTRACT_VERSION,
                  clientCount: clients.length,
                  clients,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return formatJsonToolResult(
          errorResult(
            'scene_list_clients',
            'BRIDGE_UNAVAILABLE',
            err instanceof Error ? err.message : 'Unable to reach VRM Playground bridge.',
            { hint: 'Start VRM Playground with "npm run dev" and open the page in a browser.' },
          ),
        );
      }
    },
  );

  server.registerTool(
    'scene_get_state',
    {
      title: 'Get Scene State',
      description:
        'Read the full structured state of the live VRM Playground viewport: active model info & debug metrics (triangles, bones, spring bones, materials, draw calls, texture memory), saved model library and storage sizes, avatar transform, camera state, deterministic simulation time, independent animation library/playback/layers, live Look parameters (expressions, spring bones, look-at, materials, lighting), saved presets, viewport size, theme, and loading/error status.',
      inputSchema: {
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ clientId }) => {
      const result = await bridge.dispatch('scene.getState', {}, { clientId });
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'scene_get_pose',
    {
      title: 'Inspect Spatial Pose Telemetry',
      description:
        'Measure the active avatar’s exact world-space pose at the current time, a requested scrub time, or a batch of timestamps (`timesSec[]`): derived face landmarks (mouth, eyes, chin, face forward/right/up vectors), left/right hand palm & fingertip positions, palm normals, palm-to-mouth distance/offset/angle, hand-to-body torso/hip clearance, foot-to-floor sole clearance, world-space bone positions (and optional rotations), and active expression weights.',
      inputSchema: {
        timeSec: z
          .number()
          .finite()
          .min(0)
          .max(3600)
          .optional()
          .describe('Optional clip scrub timestamp in seconds to jump to before measuring.'),
        timesSec: z
          .array(z.number().finite().min(0).max(3600))
          .min(1)
          .max(32)
          .optional()
          .describe('Optional batch of timestamps in seconds (up to 32) to sample in one call without losing playback state.'),
        includeAllBones: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, includes all humanoid bones (including every finger joint); default false returns core limbs + wrists + fingertips.'),
        includeRotations: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, includes normalized world-space Euler rotationDeg per bone.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ timeSec, timesSec, includeAllBones, includeRotations, clientId }) => {
      const result = await bridge.dispatch(
        'scene.getPose',
        {
          ...(timeSec !== undefined ? { timeSec } : {}),
          ...(timesSec !== undefined ? { timesSec } : {}),
          includeAllBones,
          includeRotations,
        },
        { clientId },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'scene_reset',
    {
      title: 'Reset Scene',
      description: 'Reset the whole avatar transform to origin/identity and re-frame the camera cleanly.',
      inputSchema: {
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ clientId }) => {
      const result = await bridge.dispatch('scene.reset', { instant: true }, { clientId });
      return formatJsonToolResult(result);
    },
  );

  // ---------------------------------------------------------------------------
  // MODEL tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'model_load',
    {
      title: 'Load VRM Model',
      description:
        'Load a VRM 0.x or 1.0 model into the live playground from a local .vrm file path ("file"), an http(s) URL ("url"), or the built-in cached sample ("sample"). Returns the loaded model info and updated scene state.',
      inputSchema: {
        source: z
          .enum(['file', 'url', 'sample'])
          .describe('Where to load the VRM model from: "file", "url", or "sample".'),
        path: z
          .string()
          .min(1)
          .optional()
          .describe('Local filesystem path to a .vrm file (required when source is "file").'),
        url: z
          .string()
          .url()
          .optional()
          .describe('HTTP(S) URL to a .vrm file (required when source is "url"; optional override for "sample").'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ source, path, url, clientId }) => {
      if (source === 'file') {
        if (!path || path.trim().length === 0) {
          return formatJsonToolResult(
            errorResult(
              'model.load',
              'VALIDATION_ERROR',
              'Argument "path" is required when source is "file".',
              { hint: 'Pass the local path to a .vrm file, e.g. { "source": "file", "path": "./avatar.vrm" }.' },
            ),
          );
        }
        const result = await bridge.loadLocalFile(path, { clientId });
        return formatJsonToolResult(result);
      }

      if (source === 'url') {
        if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
          return formatJsonToolResult(
            errorResult(
              'model.load',
              'VALIDATION_ERROR',
              'A valid http:// or https:// "url" is required when source is "url".',
            ),
          );
        }
        const result = await bridge.dispatch(
          'model.load',
          { source: 'url', url },
          { clientId, timeoutMs: 60_000 },
        );
        return formatJsonToolResult(result);
      }

      const result = await bridge.dispatch(
        'model.load',
        { source: 'sample', ...(url ? { url } : {}) },
        { clientId, timeoutMs: 60_000 },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'model_unload',
    {
      title: 'Unload Active VRM Model',
      description:
        'Clear the active VRM avatar from the viewport while keeping it in the local model library and preserving all loaded animations. Use model_library with action="remove" to permanently delete a model.',
      inputSchema: {
        resetView: z.boolean().optional().default(true).describe('Whether to reset the camera to default framing.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ resetView, clientId }) => {
      const result = await bridge.dispatch('model.unload', { resetView }, { clientId });
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'model_library',
    {
      title: 'Manage VRM Model Library',
      description:
        'List saved models in the local library ("list"), switch the active model while carrying over active animations ("select"), permanently remove a model from the library ("remove"), rename a model ("rename"), or clear offline library storage ("clear").',
      inputSchema: {
        action: z
          .enum(['list', 'select', 'remove', 'rename', 'clear'])
          .describe('Library operation: "list", "select", "remove", "rename", or "clear".'),
        modelId: z
          .string()
          .min(1)
          .optional()
          .describe('Target modelId (required for "select" and "rename"; optional for "remove").'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .optional()
          .describe('New display name for the model (required for "rename").'),
        all: z
          .boolean()
          .optional()
          .default(false)
          .describe('For action="remove", remove all models from the library.'),
        target: z
          .enum(['models', 'animations', 'presets', 'all'])
          .optional()
          .default('all')
          .describe('For action="clear", choose what to clear: "models", "animations", "presets", or "all".'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, modelId, name, all, target, clientId }) => {
      switch (action) {
        case 'list':
          return formatJsonToolResult(await bridge.dispatch('model.list', {}, { clientId }));
        case 'select':
          if (!modelId) {
            return formatJsonToolResult(
              errorResult('model.select', 'VALIDATION_ERROR', 'Argument "modelId" is required for select.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('model.select', { modelId, instant: true }, { clientId, timeoutMs: 60_000 }),
          );
        case 'remove':
          return formatJsonToolResult(
            await bridge.dispatch('model.remove', { ...(modelId ? { modelId } : {}), all }, { clientId }),
          );
        case 'rename':
          if (!modelId || !name) {
            return formatJsonToolResult(
              errorResult(
                'model.rename',
                'VALIDATION_ERROR',
                'Both "modelId" and "name" are required for rename.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('model.rename', { modelId, name }, { clientId }),
          );
        case 'clear':
          return formatJsonToolResult(
            await bridge.dispatch('library.clear', { target }, { clientId }),
          );
      }
    },
  );

  server.registerTool(
    'model_info',
    {
      title: 'Get VRM Model Information',
      description:
        'Read the embedded VRM metadata (title, version, authors, copyright, license, usage permissions, contact, references) and debug metrics (triangles, bones, spring bones, materials, draw calls, texture memory) for the active model or a specified saved modelId.',
      inputSchema: {
        modelId: z
          .string()
          .min(1)
          .optional()
          .describe('Optional modelId from the library. Omit to inspect the currently open model.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ modelId, clientId }) => {
      const result = await bridge.dispatch(
        'model.getInfo',
        { ...(modelId ? { modelId } : {}) },
        { clientId },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'model_health',
    {
      title: 'Diagnose & Repair VRM Model',
      description:
        'Inspect ground-truth rest-pose health of the active VRM file ("diagnose": floor contact offset in meters/mm, horizontal origin offset, unit scale, missing humanoid bones, metadata), explicitly preview an unsaved geometry fix ("preview"), clear preview back to raw file ("clearPreview"), export a genuinely patched .vrm binary ("export"), or save & reload a patched copy in the library ("saveCopy"). Never mutates the original file silently.',
      inputSchema: {
        action: z
          .enum(['diagnose', 'preview', 'clearPreview', 'export', 'saveCopy'])
          .describe('Operation: "diagnose", "preview", "clearPreview", "export", or "saveCopy".'),
        offsetX: z.number().finite().min(-10).max(10).optional().describe('World X shift in meters (default 0).'),
        offsetY: z.number().finite().min(-10).max(10).optional().describe('World Y floor shift in meters (default 0).'),
        offsetZ: z.number().finite().min(-10).max(10).optional().describe('World Z shift in meters (default 0).'),
        scale: z.number().finite().min(0.005).max(200).optional().describe('Uniform scale multiplier (default 1).'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .optional()
          .describe('Optional display name for action="saveCopy".'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, offsetX, offsetY, offsetZ, scale, name, clientId }) => {
      if (action === 'diagnose') {
        const result = await bridge.dispatch('model.diagnose', {}, { clientId });
        return formatJsonToolResult(result);
      }
      const result = await bridge.dispatch(
        'model.repair',
        {
          action,
          ...(offsetX !== undefined ? { offsetX } : {}),
          ...(offsetY !== undefined ? { offsetY } : {}),
          ...(offsetZ !== undefined ? { offsetZ } : {}),
          ...(scale !== undefined ? { scale } : {}),
          ...(name ? { name } : {}),
        },
        { clientId, timeoutMs: 60_000 },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'model_wardrobe',
    {
      title: 'Inspect, Isolate, Strip & Extract VRM Wardrobe',
      description:
        'Inspect real mesh object groups and material primitives on the active VRM ("list"), show/hide mesh groups, materials, or fine pieces ("set"), isolate one or multiple targets ("solo"), undo the last visibility change ("undo"), focus camera on target(s) ("focus"), reset all wardrobe visibility ("reset"), surgically strip hidden meshes/pieces into a smaller .vrm ("stripVrm": mode "export" or "saveCopy"), or extract selected target(s) or all visible meshes as a clean .glb preserving rigging/skeleton/morphs whenever skinned ("extractGlb").',
      inputSchema: {
        action: z
          .enum(['list', 'set', 'solo', 'undo', 'split', 'focus', 'reset', 'stripVrm', 'extractGlb'])
          .describe('Wardrobe operation.'),
        itemId: z
          .string()
          .min(1)
          .nullable()
          .optional()
          .describe('Target mesh group ID (group_mesh_*), primitive ID (mesh_*_prim_*), or piece ID (*::piece_*), or null for solo exit.'),
        itemIds: z
          .array(z.string().min(1))
          .min(1)
          .max(256)
          .optional()
          .describe('Multiple target IDs for batch set, multi-solo, focus, or multi-piece extractGlb.'),
        visible: z
          .boolean()
          .optional()
          .describe('Visibility boolean for action="set" with itemId, itemIds, or category.'),
        category: WardrobeCategorySchema.optional().describe(
          'Optional category filter for "list" or batch toggle for "set".',
        ),
        items: z
          .array(z.object({ itemId: z.string().min(1), visible: z.boolean() }))
          .min(1)
          .max(256)
          .optional()
          .describe('Batch visibility updates for action="set".'),
        split: z
          .boolean()
          .optional()
          .default(true)
          .describe('Legacy action="split": true to split disconnected 3D shells, false to rejoin.'),
        mode: z
          .enum(['export', 'saveCopy'])
          .optional()
          .default('export')
          .describe('For action="stripVrm": "export" returns/writes .vrm bytes; "saveCopy" saves & opens a stripped copy in the library.'),
        pruneOrphanSpringBones: z
          .boolean()
          .optional()
          .default(true)
          .describe('For action="stripVrm": prune spring-bone chains that have no remaining skinned geometry (humanoid skeleton is always kept).'),
        scope: z
          .enum(['item', 'selection', 'visible'])
          .optional()
          .default('visible')
          .describe('For action="extractGlb": "item"/"selection" extracts itemId/itemIds; "visible" extracts all currently visible meshes together.'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .optional()
          .describe('Optional display/file name for stripVrm or extractGlb.'),
        outPath: z
          .string()
          .min(1)
          .optional()
          .describe('Optional local file path (.vrm for stripVrm export, .glb for extractGlb) when running on the local bridge.'),
        includeBase64: z
          .boolean()
          .optional()
          .describe('Include base64 binary payload in the tool response (defaults true when outPath is omitted, false when outPath is supplied).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      action,
      itemId,
      itemIds,
      visible,
      category,
      items,
      split,
      mode,
      pruneOrphanSpringBones,
      scope,
      name,
      outPath,
      includeBase64,
      clientId,
    }) => {
      switch (action) {
        case 'list':
          return formatJsonToolResult(
            await bridge.dispatch('wardrobe.list', { ...(category ? { category } : {}) }, { clientId }),
          );
        case 'set':
          return formatJsonToolResult(
            await bridge.dispatch(
              'wardrobe.set',
              {
                ...(itemId ? { itemId } : {}),
                ...(itemIds ? { itemIds } : {}),
                ...(visible !== undefined ? { visible } : {}),
                ...(category ? { category } : {}),
                ...(items ? { items } : {}),
              },
              { clientId },
            ),
          );
        case 'solo':
          return formatJsonToolResult(
            await bridge.dispatch(
              'wardrobe.solo',
              itemIds ? { itemIds } : { itemId: itemId ?? null },
              { clientId },
            ),
          );
        case 'undo':
          return formatJsonToolResult(await bridge.dispatch('wardrobe.undo', {}, { clientId }));
        case 'split':
          if (!itemId) {
            return formatJsonToolResult(
              errorResult('wardrobe.split', 'VALIDATION_ERROR', 'Argument "itemId" is required for split.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('wardrobe.split', { itemId, split }, { clientId }),
          );
        case 'focus':
          if (!itemId && (!itemIds || itemIds.length === 0)) {
            return formatJsonToolResult(
              errorResult('wardrobe.focus', 'VALIDATION_ERROR', 'Argument "itemId" or "itemIds" is required for focus.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'wardrobe.focus',
              { ...(itemId ? { itemId } : {}), ...(itemIds ? { itemIds } : {}), instant: true },
              { clientId },
            ),
          );
        case 'reset':
          return formatJsonToolResult(await bridge.dispatch('wardrobe.reset', {}, { clientId }));
        case 'stripVrm': {
          const result = await bridge.dispatch(
            'wardrobe.stripVrm',
            { mode, ...(name ? { name } : {}), pruneOrphanSpringBones },
            { clientId, timeoutMs: 60_000 },
          );
          if (!result.ok || mode !== 'export') {
            return formatJsonToolResult(result);
          }
          const exported = result.data as {
            mode: 'export';
            fileName: string;
            byteLength: number;
            summary: unknown;
            base64: string;
          };
          let writtenPath: string | undefined;
          if (outPath) {
            const bytes = Buffer.from(exported.base64, 'base64');
            const writeRes = await writeLocalWardrobeFile(outPath, bytes, '.vrm');
            if (!writeRes.ok) {
              return formatJsonToolResult(
                errorResult('wardrobe.stripVrm', 'FILE_ERROR', writeRes.message, { hint: writeRes.hint }),
              );
            }
            writtenPath = writeRes.resolvedPath;
          }
          return formatJsonToolResult(
            okResult('wardrobe.stripVrm', {
              mode: 'export',
              fileName: exported.fileName,
              byteLength: exported.byteLength,
              summary: exported.summary,
              ...(writtenPath ? { outPath: writtenPath } : {}),
              ...(includeBase64 || !outPath ? { base64: exported.base64 } : {}),
            }),
          );
        }
        case 'extractGlb': {
          const result = await bridge.dispatch(
            'wardrobe.extractGlb',
            {
              scope,
              ...(itemId ? { itemId } : {}),
              ...(itemIds ? { itemIds } : {}),
              ...(name ? { name } : {}),
            },
            { clientId, timeoutMs: 60_000 },
          );
          if (!result.ok) {
            return formatJsonToolResult(result);
          }
          const exported = result.data as {
            scope: 'item' | 'selection' | 'visible';
            fileName: string;
            byteLength: number;
            summary: unknown;
            base64: string;
          };
          let writtenPath: string | undefined;
          if (outPath) {
            const bytes = Buffer.from(exported.base64, 'base64');
            const writeRes = await writeLocalWardrobeFile(outPath, bytes, '.glb');
            if (!writeRes.ok) {
              return formatJsonToolResult(
                errorResult('wardrobe.extractGlb', 'FILE_ERROR', writeRes.message, { hint: writeRes.hint }),
              );
            }
            writtenPath = writeRes.resolvedPath;
          }
          return formatJsonToolResult(
            okResult('wardrobe.extractGlb', {
              scope: exported.scope,
              fileName: exported.fileName,
              byteLength: exported.byteLength,
              summary: exported.summary,
              ...(writtenPath ? { outPath: writtenPath } : {}),
              ...(includeBase64 || !outPath ? { base64: exported.base64 } : {}),
            }),
          );
        }
      }
    },
  );

  // ---------------------------------------------------------------------------
  // LOOK PARAMETERS & PRESETS tools (Phase 4)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'look_parameters',
    {
      title: 'Inspect, Set & Reset Model Parameters',
      description:
        'Read every live adjustable parameter on the open VRM model and scene ("list": wardrobe visibility, expressions, spring bone groups, look-at, materials, and lighting with exact ranges and default values), set one or several parameters at once ("set": validates names and bounds strictly), or reset specific parameters, an entire section, or all parameters back to original ("reset").',
      inputSchema: {
        action: z
          .enum(['list', 'set', 'reset'])
          .describe('Parameter action: "list", "set", or "reset".'),
        section: LookParameterSectionSchema.optional().describe(
          'Optional section filter for "list" or "reset": "wardrobe", "expressions", "springBones", "lookAt", "materials", or "lighting".',
        ),
        values: z
          .record(z.string().min(1), LookParameterValueSchema)
          .optional()
          .describe(
            'For action="set", map of parameter ID -> numeric or boolean value (e.g. { "expression.happy": 0.7, "spring.hair.stiffness": 1.8 }).',
          ),
        ids: z
          .array(z.string().min(1))
          .optional()
          .describe('For action="reset", optional list of specific parameter IDs to reset.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, section, values, ids, clientId }) => {
      switch (action) {
        case 'list':
          return formatJsonToolResult(
            await bridge.dispatch('parameters.list', { ...(section ? { section } : {}) }, { clientId }),
          );
        case 'set':
          if (!values || Object.keys(values).length === 0) {
            return formatJsonToolResult(
              errorResult(
                'parameters.set',
                'VALIDATION_ERROR',
                'Argument "values" with at least one parameter key is required for action="set".',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('parameters.set', { values }, { clientId }),
          );
        case 'reset':
          return formatJsonToolResult(
            await bridge.dispatch(
              'parameters.reset',
              { ...(section ? { section } : {}), ...(ids && ids.length > 0 ? { ids } : {}) },
              { clientId },
            ),
          );
      }
    },
  );

  server.registerTool(
    'look_presets',
    {
      title: 'Manage Offline Look Presets',
      description:
        'List saved offline presets ("list"), save the current parameter tweaks as a model-independent preset ("save"), apply a saved preset or inline JSON preset with exact applied/skipped parameter reporting ("apply"), rename ("rename"), delete ("delete"), or import a JSON preset ("import").',
      inputSchema: {
        action: z
          .enum(['list', 'save', 'apply', 'rename', 'delete', 'import'])
          .describe('Preset action: "list", "save", "apply", "rename", "delete", or "import".'),
        presetId: z
          .string()
          .min(1)
          .optional()
          .describe('Saved preset ID (for "apply", "rename", "delete", or overwriting in "save").'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .optional()
          .describe('Preset name (required for "save" and "rename").'),
        onlyChanged: z
          .boolean()
          .optional()
          .default(true)
          .describe('For action="save", store only parameters that differ from defaults (default true; falls back to all if none changed).'),
        preset: ExternalPresetSchema.optional().describe(
          'JSON preset object { name, values } (for "import" or applying directly via "apply").',
        ),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, presetId, name, onlyChanged, preset, clientId }) => {
      switch (action) {
        case 'list':
          return formatJsonToolResult(await bridge.dispatch('preset.list', {}, { clientId }));
        case 'save':
          if (!name) {
            return formatJsonToolResult(
              errorResult('preset.save', 'VALIDATION_ERROR', 'Argument "name" is required for save.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'preset.save',
              { name, ...(presetId ? { presetId } : {}), onlyChanged },
              { clientId },
            ),
          );
        case 'apply':
          if (!presetId && !preset) {
            return formatJsonToolResult(
              errorResult(
                'preset.apply',
                'VALIDATION_ERROR',
                'Provide either "presetId" or an inline "preset" object for apply.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'preset.apply',
              { ...(presetId ? { presetId } : {}), ...(preset ? { preset } : {}) },
              { clientId },
            ),
          );
        case 'rename':
          if (!presetId || !name) {
            return formatJsonToolResult(
              errorResult(
                'preset.rename',
                'VALIDATION_ERROR',
                'Both "presetId" and "name" are required for rename.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('preset.rename', { presetId, name }, { clientId }),
          );
        case 'delete':
          if (!presetId) {
            return formatJsonToolResult(
              errorResult('preset.delete', 'VALIDATION_ERROR', 'Argument "presetId" is required for delete.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('preset.delete', { presetId }, { clientId }),
          );
        case 'import':
          if (!preset) {
            return formatJsonToolResult(
              errorResult('preset.import', 'VALIDATION_ERROR', 'Argument "preset" is required for import.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('preset.import', { preset }, { clientId }),
          );
      }
    },
  );

  // ---------------------------------------------------------------------------
  // CAMERA & AVATAR tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'camera_control',
    {
      title: 'Control Camera',
      description:
        'Control the 3D viewport camera: jump to a preset ("front", "side", "top", "perspective", "face" — front/side/top default to orthographic projection), switch projection ("perspective" or "orthographic"), frame the avatar, set exact position/target/fov, or apply orbit (degrees), zoom (factor or deltaDistance), and screen-space pan (meters). Returns updated scene state.',
      inputSchema: {
        preset: CameraPresetSchema.optional().describe(
          'Jump to a framing preset: "front" (ortho), "side" (ortho), "top" (ortho), "perspective", or "face".',
        ),
        projection: CameraProjectionSchema.optional().describe(
          'Optional camera projection override: "orthographic" or "perspective".',
        ),
        frame: z.boolean().optional().describe('Frame the loaded avatar centered in the visible viewport.'),
        position: Vec3InputSchema.optional().describe('Exact camera world position {x, y, z} or [x, y, z].'),
        target: Vec3InputSchema.optional().describe('Exact camera look-at target {x, y, z} or [x, y, z].'),
        fov: z.number().finite().min(10).max(120).optional().describe('Vertical field of view in degrees (10..120).'),
        orbit: z
          .object({
            deltaAzimuthDeg: z.number().finite().min(-360).max(360).optional().default(0),
            deltaPolarDeg: z.number().finite().min(-179).max(179).optional().default(0),
          })
          .optional()
          .describe('Orbit camera around target by azimuth/polar angle deltas in degrees.'),
        zoom: z
          .object({
            factor: z.number().finite().min(0.1).max(10).optional(),
            deltaDistance: z.number().finite().min(-50).max(50).optional(),
          })
          .optional()
          .describe('Zoom camera by multiplicative factor (<1 closer, >1 farther) or deltaDistance in meters.'),
        pan: z
          .object({
            deltaX: z.number().finite().min(-50).max(50).optional().default(0),
            deltaY: z.number().finite().min(-50).max(50).optional().default(0),
          })
          .optional()
          .describe('Pan camera and target in screen-space meters (deltaX right, deltaY up).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ preset, projection, frame, position, target, fov, orbit, zoom, pan, clientId }) => {
      const hasAction =
        Boolean(preset) ||
        Boolean(projection) ||
        Boolean(frame) ||
        position !== undefined ||
        target !== undefined ||
        fov !== undefined ||
        orbit !== undefined ||
        zoom !== undefined ||
        pan !== undefined;

      if (!hasAction) {
        return formatJsonToolResult(
          errorResult(
            'camera.set',
            'VALIDATION_ERROR',
            'Provide at least one camera action: preset, projection, frame, position/target/fov, orbit, zoom, or pan.',
          ),
        );
      }

      let lastResult: CommandResult | null = null;

      if (frame) {
        lastResult = await bridge.dispatch('camera.frame', { instant: true }, { clientId });
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      if (preset) {
        lastResult = await bridge.dispatch(
          'camera.preset',
          { preset, ...(projection ? { projection } : {}), instant: true },
          { clientId },
        );
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      if (
        position !== undefined ||
        target !== undefined ||
        fov !== undefined ||
        (projection !== undefined && !preset)
      ) {
        lastResult = await bridge.dispatch(
          'camera.set',
          {
            ...(position ? { position } : {}),
            ...(target ? { target } : {}),
            ...(fov !== undefined ? { fov } : {}),
            ...(projection && !preset ? { projection } : {}),
            instant: true,
          },
          { clientId },
        );
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      if (orbit) {
        lastResult = await bridge.dispatch('camera.orbit', orbit, { clientId });
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      if (zoom) {
        lastResult = await bridge.dispatch('camera.zoom', zoom, { clientId });
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      if (pan) {
        lastResult = await bridge.dispatch('camera.pan', pan, { clientId });
        if (!lastResult.ok) return formatJsonToolResult(lastResult);
      }

      return formatJsonToolResult(
        lastResult ?? errorResult('camera.set', 'INTERNAL_ERROR', 'No camera command was executed.'),
      );
    },
  );

  server.registerTool(
    'avatar_transform',
    {
      title: 'Transform Avatar',
      description:
        'Move, rotate (degrees), uniformly scale (0.1..5), or reset the whole VRM avatar root. Set relative=true to apply deltas on top of the current transform. Returns updated scene state.',
      inputSchema: {
        position: PartialVec3Schema.optional().describe('Target world position {x?, y?, z?} in meters.'),
        rotationDeg: PartialVec3Schema.optional().describe('Target Euler rotation {x?, y?, z?} in degrees.'),
        scale: z.number().finite().min(0.1).max(5).optional().describe('Uniform avatar scale (0.1..5).'),
        relative: z.boolean().optional().default(false).describe('If true, adds position/rotation deltas and multiplies scale.'),
        reset: z.boolean().optional().default(false).describe('If true, resets avatar transform to origin/identity.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ position, rotationDeg, scale, relative, reset, clientId }) => {
      if (
        !reset &&
        position === undefined &&
        rotationDeg === undefined &&
        scale === undefined
      ) {
        return formatJsonToolResult(
          errorResult(
            'avatar.transform',
            'VALIDATION_ERROR',
            'Provide at least one of position, rotationDeg, scale, or reset=true.',
          ),
        );
      }

      const result = await bridge.dispatch(
        'avatar.transform',
        {
          ...(position ? { position } : {}),
          ...(rotationDeg ? { rotationDeg } : {}),
          ...(scale !== undefined ? { scale } : {}),
          relative,
          reset,
        },
        { clientId },
      );
      return formatJsonToolResult(result);
    },
  );

  // ---------------------------------------------------------------------------
  // ANIMATION tools (Phase 3)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'animation_load',
    {
      title: 'Load Animation',
      description:
        'Load an animation into the independent animation library (works with or without a loaded model; plays immediately only when a model is open, otherwise stays saved with None selected) from a local file ("file": .vrma, binary .fbx, .glb, .gltf, .json), an http(s) URL ("url"), or an inline JSON timeline object ("json"). Duplicate content is detected automatically.',
      inputSchema: {
        source: z
          .enum(['file', 'url', 'json'])
          .describe('Animation source: "file", "url", or "json".'),
        path: z
          .string()
          .min(1)
          .optional()
          .describe('Local filesystem path to a .vrma, binary .fbx, .glb, .gltf, or .json animation (when source="file").'),
        url: z
          .string()
          .url()
          .optional()
          .describe('HTTP(S) URL to an animation file (when source="url").'),
        timeline: JsonTimelineSchema.optional().describe(
          'Inline JSON timeline object (when source="json"). Uses VRM humanoid bone names and Euler angles in degrees.',
        ),
        autoPlay: z
          .boolean()
          .optional()
          .default(true)
          .describe('Activate and start playing the clip immediately (set false to preload for crossfade/layering).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ source, path, url, timeline, autoPlay, clientId }) => {
      if (source === 'file') {
        if (!path || path.trim().length === 0) {
          return formatJsonToolResult(
            errorResult(
              'animation.load',
              'VALIDATION_ERROR',
              'Argument "path" is required when source is "file".',
              { hint: 'Pass the local path to a .vrma, binary .fbx, .glb, .gltf, or .json animation file.' },
            ),
          );
        }
        return formatJsonToolResult(
          await bridge.loadLocalAnimationFile(path, { clientId, autoPlay }),
        );
      }

      if (source === 'url') {
        if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
          return formatJsonToolResult(
            errorResult(
              'animation.load',
              'VALIDATION_ERROR',
              'A valid http:// or https:// "url" is required when source is "url".',
            ),
          );
        }
        return formatJsonToolResult(
          await bridge.dispatch(
            'animation.load',
            { source: 'url', url, autoPlay },
            { clientId, timeoutMs: 60_000 },
          ),
        );
      }

      if (!timeline) {
        return formatJsonToolResult(
          errorResult(
            'animation.load',
            'VALIDATION_ERROR',
            'Argument "timeline" is required when source is "json".',
          ),
        );
      }

      return formatJsonToolResult(
        await bridge.dispatch(
          'animation.load',
          { source: 'json', timeline, autoPlay },
          { clientId, timeoutMs: 30_000 },
        ),
      );
    },
  );

  server.registerTool(
    'animation_unload',
    {
      title: 'Unload Animation',
      description:
        'Remove one loaded animation clip by clipId (or the active clip) or clear all loaded animation clips and reset the avatar pose.',
      inputSchema: {
        clipId: z.string().min(1).optional().describe('Optional clipId to remove.'),
        all: z.boolean().optional().default(false).describe('If true, unloads all clips and resets pose.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ clipId, all, clientId }) => {
      const result = await bridge.dispatch(
        'animation.unload',
        { ...(clipId ? { clipId } : {}), all },
        { clientId },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'animation_list',
    {
      title: 'List Animations',
      description:
        'List all animations stored in the independent animation library along with active selection, layers, compatibility status, and storage size — works even when no VRM model is open.',
      inputSchema: {
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ clientId }) => {
      const result = await bridge.dispatch('animation.list', {}, { clientId });
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'animation_analyze',
    {
      title: 'Analyze Animation Quality & Diagnostics',
      description:
        'Run fast pure-math diagnostics on any loaded animation (.vrma, .fbx, or .json): reports facing azimuth & backwards detection, foot sole float/sink ratios, linear vertical drift, foot skate score, isolated jitter spikes (bone, time, deg/frame), loop-seam gap, missing finger/expression coverage, concise issues, and a ready-to-apply `recommendedPatch` for Auto-Polish.',
      inputSchema: {
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe('Optional target clipId (defaults to the active clip).'),
        evaluateRaw: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, analyzes the raw untouched source clip even if Polish settings are currently applied.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ clipId, evaluateRaw, clientId }) => {
      const result = await bridge.dispatch(
        'animation.analyze',
        { ...(clipId ? { clipId } : {}), evaluateRaw },
        { clientId },
      );
      return formatJsonToolResult(result);
    },
  );

  server.registerTool(
    'animation_retarget',
    {
      title: 'Polish & Retarget Animation',
      description:
        'Inspect config & mapping ("get"), live-adjust non-destructive Automatic Cleanup Pipeline & Motion Polish Studio settings ("set": bypassRaw, autoCleanup { enabled, loopMode: auto|force|off, cases { case8Proportions, case1FloorContact, case2AntiSkate, case5JointLimits, case3SelfCollision, case6Denoise, case9LoopSeam, floorRecheck, case4SpringBones, case7Balance } }, rootYawDeg, centerOriginXZ, inPlace, grounding { mode, removeDrift, footOffsetMm, antiSkate }, denoise { enabled, spikeThresholdDeg, smoothStrength, hipsSmoothStrength }, hands { leftPreset, rightPreset, strength, overrideExisting, windows; presets include relaxed/open/fist/point/peace/pinch/heart }, face { autoBlink, blinkIntervalSec, blinkDurationSec, expressions }, footPins [{ foot, mode: plant|airborne, startSec, endSec, lockXZ, floorYMm, ankleLevel, gravityMps2 }], handTargets [{ hand, space: chest|upperChest|head|mouth|hips|world, offsetM: [right,up,forward], spreadM, elbowSwivelDeg, palmMode, handPreset, strength, startSec, endSec }], autoTPoseAlign, hipsScaleMode/hipsScale, spineFoldMode, limbRollOffsetsDeg, boneMapOverrides, poseTweaks, poseKeyframes [{ startSec, endSec, fadeInSec, fadeOutSec, mask, strength, bones }], and cleanup { trimStartSec, trimEndSec, loopBlendSec, decimateEnabled, decimateRotationDeg, decimatePositionMm }), run one-click diagnostic Auto-Polish ("autoPolish"), or reset to raw defaults ("reset") for .vrma, .fbx, and .json clips.',
      inputSchema: {
        action: z
          .enum(['get', 'set', 'autoPolish', 'reset'])
          .describe(
            'Polish/Retarget action: "get" (inspect config & stats), "set" (apply live overrides), "autoPolish" (apply recommended diagnostic fixes), or "reset" (restore raw defaults).',
          ),
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe('Optional target clipId (defaults to the active clip).'),
        config: RetargetConfigPatchSchema.optional().describe(
          'Partial RetargetConfig patch to apply live when action="set".',
        ),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, clipId, config, clientId }) => {
      if (action === 'get') {
        return formatJsonToolResult(
          await bridge.dispatch(
            'animation.retargetGet',
            { ...(clipId ? { clipId } : {}) },
            { clientId },
          ),
        );
      }

      if (action === 'autoPolish') {
        return formatJsonToolResult(
          await bridge.dispatch(
            'animation.retargetSet',
            { ...(clipId ? { clipId } : {}), autoPolish: true, reset: false },
            { clientId },
          ),
        );
      }

      if (action === 'reset') {
        return formatJsonToolResult(
          await bridge.dispatch(
            'animation.retargetSet',
            { ...(clipId ? { clipId } : {}), reset: true, autoPolish: false },
            { clientId },
          ),
        );
      }

      if (!config || Object.keys(config).length === 0) {
        return formatJsonToolResult(
          errorResult(
            'animation.retargetSet',
            'VALIDATION_ERROR',
            'Argument "config" with at least one polish/retarget field is required for action="set".',
          ),
        );
      }

      return formatJsonToolResult(
        await bridge.dispatch(
          'animation.retargetSet',
          { ...(clipId ? { clipId } : {}), config, reset: false, autoPolish: false },
          { clientId },
        ),
      );
    },
  );

  server.registerTool(
    'animation_export_vrma',
    {
      title: 'Export Merged Animation as VRMA',
      description:
        'Bake an animation clip — together with retargeting, time-windowed pose tweaks, trimming, loop-seam crossfade, active normal/additive layers (such as facial expressions or upper-body overrides), optional static Look expressions, and optional keyframe decimation — into a single spec-compliant VRMC_vrm_animation 1.0 (.vrma) binary. Optionally write directly to disk via outPath and/or return base64.',
      inputSchema: {
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe('Optional clipId to export (defaults to active clip).'),
        includeLayers: z
          .boolean()
          .optional()
          .default(true)
          .describe('Bake currently active animation layers (normal & additive, including facial expression tracks) into the exported .vrma (default true).'),
        includeLookExpressions: z
          .boolean()
          .optional()
          .default(false)
          .describe('Also bake non-zero manual Look expression weights when no animated expression track drives them (default false).'),
        optimize: z
          .boolean()
          .optional()
          .describe('Decimate redundant keyframes (such as static fingers) in the exported .vrma. Defaults to the clip’s cleanup.decimateEnabled setting.'),
        loopBlendSec: z
          .number()
          .finite()
          .min(0)
          .max(10)
          .optional()
          .describe('Optional loop-seam crossfade duration in seconds applied to the merged output.'),
        decimateRotationDeg: z
          .number()
          .finite()
          .min(0.01)
          .max(5)
          .optional()
          .describe('Quaternion decimation tolerance in degrees when optimize=true (default 0.35).'),
        decimatePositionMm: z
          .number()
          .finite()
          .min(0.05)
          .max(25)
          .optional()
          .describe('Hips position decimation tolerance in millimeters when optimize=true (default 1.5).'),
        decimateExpression: z
          .number()
          .finite()
          .min(0.0005)
          .max(0.1)
          .optional()
          .describe('Expression weight decimation tolerance when optimize=true (default 0.005).'),
        outPath: z
          .string()
          .min(1)
          .optional()
          .describe('Optional local filesystem path ending in .vrma to write the exported binary directly on disk.'),
        includeBase64: z
          .boolean()
          .optional()
          .default(false)
          .describe('Include the base64-encoded .vrma payload in the tool response (default false when outPath is supplied).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      clipId,
      includeLayers,
      includeLookExpressions,
      optimize,
      loopBlendSec,
      decimateRotationDeg,
      decimatePositionMm,
      decimateExpression,
      outPath,
      includeBase64,
      clientId,
    }) => {
      const result = await bridge.dispatch(
        'animation.exportVrma',
        {
          ...(clipId ? { clipId } : {}),
          includeLayers,
          includeLookExpressions,
          ...(optimize !== undefined ? { optimize } : {}),
          ...(loopBlendSec !== undefined ? { loopBlendSec } : {}),
          ...(decimateRotationDeg !== undefined ? { decimateRotationDeg } : {}),
          ...(decimatePositionMm !== undefined ? { decimatePositionMm } : {}),
          ...(decimateExpression !== undefined ? { decimateExpression } : {}),
        },
        { clientId, timeoutMs: 60_000 },
      );

      if (!result.ok) {
        return formatJsonToolResult(result);
      }

      const exported = result.data as {
        clipId: string;
        name: string;
        fileName: string;
        byteLength: number;
        stats?: unknown;
        base64: string;
      };
      let writtenPath: string | undefined;

      if (outPath) {
        const bytes = Buffer.from(exported.base64, 'base64');
        const writeRes = await writeLocalVrmaFile(outPath, bytes);
        if (!writeRes.ok) {
          return formatJsonToolResult(
            errorResult('animation.exportVrma', 'FILE_ERROR', writeRes.message, {
              hint: writeRes.hint,
            }),
          );
        }
        writtenPath = writeRes.resolvedPath;
      }

      return formatJsonToolResult(
        okResult('animation.exportVrma', {
          clipId: exported.clipId,
          name: exported.name,
          fileName: exported.fileName,
          byteLength: exported.byteLength,
          ...(exported.stats ? { stats: exported.stats } : {}),
          ...(writtenPath ? { outPath: writtenPath } : {}),
          ...(includeBase64 || !outPath ? { base64: exported.base64 } : {}),
        }),
      );
    },
  );

  server.registerTool(
    'animation_control',
    {
      title: 'Control Animation Playback & Blending',
      description:
        'Control animation playback, rest-pose deselect ("stop", keeps loaded clips), timeline scrubbing, deterministic stepping, speed/loop, crossfade between clips, turning normal or additive layers on/off without removing clips, and renaming saved clips ("rename"). Playback, scrubbing, stepping, crossfading, and enabling layers require an open VRM model (returns NO_MODEL_LOADED otherwise).',
      inputSchema: {
        action: z
          .enum(['play', 'pause', 'stop', 'scrub', 'step', 'configure', 'crossfade', 'layer', 'rename'])
          .describe(
            'Playback or library action: "play", "pause", "stop" (deselect animation and return to rest pose without removing clips), "scrub", "step", "configure", "crossfade", "layer", or "rename".',
          ),
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .optional()
          .describe('New display name for the animation clip (required for action="rename").'),
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Target clipId (required for crossfade and enabling a layer; optional for play, scrub, and disabling all layers when enabled=false).',
          ),
        clearLayers: z
          .boolean()
          .optional()
          .default(true)
          .describe('For action="stop", also turn off all active layers so the avatar returns fully to rest pose (default true).'),
        restart: z
          .boolean()
          .optional()
          .default(false)
          .describe('For action="play", restart clip from t=0.'),
        timeSec: z
          .number()
          .finite()
          .min(0)
          .max(3600)
          .optional()
          .describe('For action="scrub", target playback time in seconds.'),
        frames: z
          .number()
          .int()
          .min(-600)
          .max(600)
          .optional()
          .describe('For action="step", signed frame count (positive steps forward with spring bones; negative steps backward).'),
        dt: z
          .number()
          .finite()
          .min(0.001)
          .max(0.1)
          .optional()
          .describe('For action="step", fixed timestep in seconds per frame (default 1/60s).'),
        speed: z
          .number()
          .finite()
          .min(0.1)
          .max(4)
          .optional()
          .describe('For action="configure", playback speed multiplier (0.1..4).'),
        loop: z
          .boolean()
          .optional()
          .describe('For action="configure", whether playback loops.'),
        durationSec: z
          .number()
          .finite()
          .min(0.05)
          .max(5)
          .optional()
          .default(0.35)
          .describe('For action="crossfade", crossfade duration in seconds (0.05..5).'),
        enabled: z
          .boolean()
          .optional()
          .describe('For action="layer", enable or turn off layering this clip without deleting it.'),
        weight: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .default(1)
          .describe('For action="layer", blend weight (0..1).'),
        additive: z
          .boolean()
          .optional()
          .default(false)
          .describe('For action="layer", apply clip as an additive layer instead of normal blend.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      action,
      name,
      clipId,
      clearLayers,
      restart,
      timeSec,
      frames,
      dt,
      speed,
      loop,
      durationSec,
      enabled,
      weight,
      additive,
      clientId,
    }) => {
      switch (action) {
        case 'play':
          return formatJsonToolResult(
            await bridge.dispatch(
              'animation.play',
              { ...(clipId ? { clipId } : {}), restart },
              { clientId },
            ),
          );
        case 'pause':
          return formatJsonToolResult(await bridge.dispatch('animation.pause', {}, { clientId }));
        case 'stop':
          return formatJsonToolResult(
            await bridge.dispatch('animation.stop', { clearLayers }, { clientId }),
          );
        case 'scrub':
          if (timeSec === undefined) {
            return formatJsonToolResult(
              errorResult('animation.scrub', 'VALIDATION_ERROR', 'Argument "timeSec" is required for scrub.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'animation.scrub',
              { timeSec, ...(clipId ? { clipId } : {}) },
              { clientId },
            ),
          );
        case 'step':
          if (frames === undefined || frames === 0) {
            return formatJsonToolResult(
              errorResult(
                'animation.step',
                'VALIDATION_ERROR',
                'Non-zero integer "frames" is required for step.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'animation.step',
              { frames, ...(dt !== undefined ? { dt } : {}) },
              { clientId },
            ),
          );
        case 'configure':
          if (speed === undefined && loop === undefined) {
            return formatJsonToolResult(
              errorResult(
                'animation.configure',
                'VALIDATION_ERROR',
                'Provide "speed" and/or "loop" for configure.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'animation.configure',
              { ...(speed !== undefined ? { speed } : {}), ...(loop !== undefined ? { loop } : {}) },
              { clientId },
            ),
          );
        case 'crossfade':
          if (!clipId) {
            return formatJsonToolResult(
              errorResult('animation.crossfade', 'VALIDATION_ERROR', 'Argument "clipId" is required for crossfade.'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('animation.crossfade', { clipId, durationSec }, { clientId }),
          );
        case 'layer':
          if (enabled === undefined) {
            return formatJsonToolResult(
              errorResult(
                'animation.layer',
                'VALIDATION_ERROR',
                'Argument "enabled" is required for layer.',
              ),
            );
          }
          if (enabled && !clipId) {
            return formatJsonToolResult(
              errorResult(
                'animation.layer',
                'VALIDATION_ERROR',
                'Argument "clipId" is required when enabling a layer.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'animation.layer',
              { ...(clipId ? { clipId } : {}), enabled, weight, additive },
              { clientId },
            ),
          );
        case 'rename':
          if (!clipId || !name) {
            return formatJsonToolResult(
              errorResult(
                'animation.rename',
                'VALIDATION_ERROR',
                'Both "clipId" and "name" are required for rename.',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('animation.rename', { clipId, name }, { clientId }),
          );
      }
    },
  );

  // ---------------------------------------------------------------------------
  // TIME & VIEWPORT tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'time_control',
    {
      title: 'Control Simulation Time',
      description:
        'Pause, resume, or deterministically step an exact number of simulation frames with a fixed timestep dt (default 1/60s). Stepping advances active animations and VRM spring bones (hair and cloth) deterministically and holds the resulting frame.',
      inputSchema: {
        action: z.enum(['pause', 'resume', 'step']).describe('"pause", "resume", or "step".'),
        frames: z
          .number()
          .int()
          .min(1)
          .max(600)
          .optional()
          .default(1)
          .describe('Number of fixed-timestep frames to advance when action is "step" (1..600).'),
        dt: z
          .number()
          .finite()
          .min(0.001)
          .max(0.1)
          .optional()
          .describe('Fixed timestep in seconds per frame when action is "step" (default 0.016667 = 1/60s).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({ action, frames, dt, clientId }) => {
      if (action === 'pause') {
        return formatJsonToolResult(await bridge.dispatch('time.pause', {}, { clientId }));
      }
      if (action === 'resume') {
        return formatJsonToolResult(await bridge.dispatch('time.resume', {}, { clientId }));
      }
      return formatJsonToolResult(
        await bridge.dispatch(
          'time.step',
          { frames, ...(dt !== undefined ? { dt } : {}) },
          { clientId },
        ),
      );
    },
  );

  server.registerTool(
    'reference_media',
    {
      title: 'Reference Video / Pose Overlay',
      description:
        'Attach, configure, inspect, or clear a timeline-synced reference video (.mp4/.webm/.mov) or pose image (.png/.jpg/.webp) in the viewport. Supports Split (side-by-side), PiP (corner), and Ghost (translucent overlay) modes. When visible, viewport_screenshot automatically composites the reference frame alongside the 3D avatar for single-image visual comparison.',
      inputSchema: {
        action: z
          .enum(['load', 'configure', 'clear', 'get'])
          .describe('"load" a local file or URL, "configure" overlay layout/sync, "clear" to remove, or "get" current state.'),
        source: z
          .enum(['file', 'url'])
          .optional()
          .describe('For action="load": "file" (local video/image path on this machine) or "url" (http/https URL).'),
        path: z
          .string()
          .min(1)
          .optional()
          .describe('Local filesystem path when action="load" and source="file".'),
        url: z
          .string()
          .url()
          .optional()
          .describe('HTTP(S) media URL when action="load" and source="url".'),
        kind: z
          .enum(['video', 'image'])
          .optional()
          .describe('Required when action="load" and source="url" ("video" or "image").'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(255)
          .optional()
          .describe('Optional display label for the reference media.'),
        visible: z.boolean().optional().describe('Show or hide the loaded reference overlay.'),
        mode: z
          .enum(['split', 'pip', 'ghost'])
          .optional()
          .describe('Display mode: "split" (side-by-side), "pip" (corner card), or "ghost" (translucent overlay).'),
        opacity: z
          .number()
          .finite()
          .min(0.1)
          .max(1)
          .optional()
          .describe('Opacity in ghost mode (0.1..1, default 0.45).'),
        pipCorner: z
          .enum(['top-left', 'top-right', 'bottom-left', 'bottom-right'])
          .optional()
          .describe('Corner placement for PiP mode.'),
        pipScale: z
          .number()
          .finite()
          .min(0.16)
          .max(0.85)
          .optional()
          .describe('Width ratio of PiP window (0.16..0.85, default 0.32).'),
        pipHeightRatio: z
          .number()
          .finite()
          .min(0.16)
          .max(0.85)
          .nullable()
          .optional()
          .describe('Optional explicit height ratio of PiP window (0.16..0.85), or null for auto aspect ratio.'),
        pipX: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .nullable()
          .optional()
          .describe('Normalized horizontal position (0..1) of the floating PiP window, or null to snap to pipCorner.'),
        pipY: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .nullable()
          .optional()
          .describe('Normalized vertical position (0..1) of the floating PiP window, or null to snap to pipCorner.'),
        pipOpacity: z
          .number()
          .finite()
          .min(0.2)
          .max(1)
          .optional()
          .describe('Opacity of the floating PiP window (0.2..1, default 1).'),
        zoom: z
          .number()
          .finite()
          .min(1)
          .max(4)
          .optional()
          .describe('Media zoom factor inside the reference window (1..4, default 1).'),
        panX: z
          .number()
          .finite()
          .min(-1)
          .max(1)
          .optional()
          .describe('Horizontal pan offset (-1..1) when zoomed in.'),
        panY: z
          .number()
          .finite()
          .min(-1)
          .max(1)
          .optional()
          .describe('Vertical pan offset (-1..1) when zoomed in.'),
        mirror: z.boolean().optional().describe('Horizontally flip the reference media.'),
        syncEnabled: z
          .boolean()
          .optional()
          .describe('Lock reference video playback & scrubbing to the animation timeline (default true).'),
        offsetSec: z
          .number()
          .finite()
          .min(-3600)
          .max(3600)
          .optional()
          .describe('Video timing offset in seconds: videoTime = animationTime + offsetSec.'),
        muted: z.boolean().optional().describe('Mute reference video audio (default true).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      action,
      source,
      path: filePath,
      url,
      kind,
      name,
      visible,
      mode,
      opacity,
      pipCorner,
      pipScale,
      pipHeightRatio,
      pipX,
      pipY,
      pipOpacity,
      zoom,
      panX,
      panY,
      mirror,
      syncEnabled,
      offsetSec,
      muted,
      clientId,
    }) => {
      if (action === 'get') {
        return formatJsonToolResult(await bridge.dispatch('reference.getState', {}, { clientId }));
      }
      if (action === 'clear') {
        return formatJsonToolResult(await bridge.dispatch('reference.clear', {}, { clientId }));
      }
      if (action === 'configure') {
        const patch: Record<string, unknown> = {
          ...(visible !== undefined ? { visible } : {}),
          ...(mode !== undefined ? { mode } : {}),
          ...(opacity !== undefined ? { opacity } : {}),
          ...(pipCorner !== undefined ? { pipCorner } : {}),
          ...(pipScale !== undefined ? { pipScale } : {}),
          ...(pipHeightRatio !== undefined ? { pipHeightRatio } : {}),
          ...(pipX !== undefined ? { pipX } : {}),
          ...(pipY !== undefined ? { pipY } : {}),
          ...(pipOpacity !== undefined ? { pipOpacity } : {}),
          ...(zoom !== undefined ? { zoom } : {}),
          ...(panX !== undefined ? { panX } : {}),
          ...(panY !== undefined ? { panY } : {}),
          ...(mirror !== undefined ? { mirror } : {}),
          ...(syncEnabled !== undefined ? { syncEnabled } : {}),
          ...(offsetSec !== undefined ? { offsetSec } : {}),
          ...(muted !== undefined ? { muted } : {}),
        };
        if (Object.keys(patch).length === 0) {
          return formatJsonToolResult(
            errorResult(
              'reference.configure',
              'VALIDATION_ERROR',
              'Provide at least one setting (mode, visible, opacity, offsetSec, syncEnabled, mirror, muted, pipCorner, pipScale, pipHeightRatio, pipX, pipY, pipOpacity, zoom, panX, panY).',
            ),
          );
        }
        return formatJsonToolResult(
          await bridge.dispatch('reference.configure', patch, { clientId }),
        );
      }

      // action === 'load'
      const resolvedSource = source ?? (filePath ? 'file' : url ? 'url' : undefined);
      if (resolvedSource === 'file') {
        if (!filePath) {
          return formatJsonToolResult(
            errorResult('reference.load', 'VALIDATION_ERROR', 'Argument "path" is required when source="file".'),
          );
        }
        return formatJsonToolResult(
          await bridge.loadLocalReferenceMediaFile(filePath, {
            clientId,
            mode,
            opacity,
            pipCorner,
            pipScale,
            pipHeightRatio,
            pipX,
            pipY,
            pipOpacity,
            zoom,
            panX,
            panY,
            mirror,
            syncEnabled,
            offsetSec,
            muted,
          }),
        );
      }
      if (resolvedSource === 'url') {
        if (!url) {
          return formatJsonToolResult(
            errorResult('reference.load', 'VALIDATION_ERROR', 'Argument "url" is required when source="url".'),
          );
        }
        const inferredKind =
          kind ??
          (/\.(mp4|webm|mov|ogv)(\?.*)?$/i.test(url) ? 'video' : 'image');
        const displayName =
          name ||
          (() => {
            try {
              const pathname = new URL(url).pathname;
              return pathname.split('/').filter(Boolean).pop() || 'Reference';
            } catch {
              return 'Reference';
            }
          })();
        return formatJsonToolResult(
          await bridge.dispatch(
            'reference.load',
            {
              url,
              kind: inferredKind,
              name: displayName,
              isObjectUrl: false,
              ...(visible !== undefined ? { visible } : {}),
              ...(mode !== undefined ? { mode } : {}),
              ...(opacity !== undefined ? { opacity } : {}),
              ...(pipCorner !== undefined ? { pipCorner } : {}),
              ...(pipScale !== undefined ? { pipScale } : {}),
              ...(pipHeightRatio !== undefined ? { pipHeightRatio } : {}),
              ...(pipX !== undefined ? { pipX } : {}),
              ...(pipY !== undefined ? { pipY } : {}),
              ...(pipOpacity !== undefined ? { pipOpacity } : {}),
              ...(zoom !== undefined ? { zoom } : {}),
              ...(panX !== undefined ? { panX } : {}),
              ...(panY !== undefined ? { panY } : {}),
              ...(mirror !== undefined ? { mirror } : {}),
              ...(syncEnabled !== undefined ? { syncEnabled } : {}),
              ...(offsetSec !== undefined ? { offsetSec } : {}),
              ...(muted !== undefined ? { muted } : {}),
            },
            { clientId },
          ),
        );
      }

      return formatJsonToolResult(
        errorResult(
          'reference.load',
          'VALIDATION_ERROR',
          'Provide "path" (local video/image) or "url" when action="load".',
        ),
      );
    },
  );

  // ---------------------------------------------------------------------------
  // POSE SCULPT STUDIO tool (Full-Body PBIK + Live FK Sculpt -> Stamp Keyframe)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'pose_sculpt',
    {
      title: 'PBIK Sculpt Studio & Animation Composer',
      description:
        'Create fluid, natural full-body animations from scratch or pose-sculpt any frame using Full-Body PBIK (Position-Based Inverse Kinematics) with C1 cubic quaternion splines, hierarchical kinematic follow-through, living breathing, auto-pinned stance feet, CoM balance, floor lock, and facial expressions. EASIEST & MOST PORTABLE WORKFLOW: call action="sequence" with space="rig" (avatar-proportional coordinates: x/z scale to half-wingspan where +1=left/+1=forward, y scales to standing height where foot y=0 sits flush on the floor), interpolation="spline" (default), overlapSec=0.06 (natural spine->arm->wrist follow-through), breathing=0.35, and autoFootPins=true (locks planted feet with analytical 2-bone IK). Check `rigMetrics` from `scene_get_state` or `pose_sculpt({ action: "get" })` for exact avatar proportions.',
      inputSchema: {
        action: z
          .enum([
            'sequence',
            'start',
            'get',
            'set',
            'ikSolve',
            'config',
            'undo',
            'redo',
            'createClip',
            'deleteKeyframe',
            'mirror',
            'reset',
            'stamp',
            'exit',
          ])
          .describe(
            '"sequence" (RECOMMENDED ONE-SHOT ANIMATION COMPOSER: build a fluid, C1-spline, physically grounded multi-keyframe animation with PBIK, hierarchical follow-through, breathing, autoFootPins, expressions, auto-blink, playback & diagnostics in ONE call), "start" (enter Sculpt Studio), "get" (read current pose, rigMetrics, live effectorPositions, polePositions, soleOffsets, pins, CoM balance, and keyframes), "set" (FK bone rotations, handPreset, or sculptPreset), "ikSolve" (solve full-body PBIK in "world" or "rig" space), "config", "undo"/"redo", "createClip", "deleteKeyframe", "mirror", "reset", "stamp", or "exit".',
          ),
        keyframes: z
          .array(McpSequenceKeyframeSchema)
          .min(1)
          .max(48)
          .optional()
          .describe(
            'Ordered keyframe specs for action="sequence" (each with timeSec, optional holdSec [default 0 for smooth C1 flow], sculptPreset, effectors with offset/position/anchor "<objectId>:<anchorId>", pins, handPreset, bones, expressions, ease).',
          ),
        space: z
          .enum(['world', 'rig'])
          .optional()
          .default('world')
          .describe(
            'Coordinate space for effector positions/offsets & poleTargets on action="sequence" or "ikSolve". "world" = meters (+X left, +Y up, +Z forward). "rig" = avatar-proportional normalized units (x/z in half-wingspan fractions, y in height fractions, and foot y=0 sits flush on Y=0 floor automatically!).',
          ),
        interpolation: z
          .enum(['spline', 'smoothstep', 'linear'])
          .optional()
          .default('spline')
          .describe(
            'On action="sequence", curve interpolation mode: "spline" (default: C1 cumulative cubic quaternion spline + monotone Hermite hips, zero overshoot, continuous momentum through keys), "smoothstep" (stop-at-each-key), or "linear".',
          ),
        overlapSec: z
          .number()
          .finite()
          .min(0)
          .max(0.25)
          .optional()
          .default(0.06)
          .describe(
            'On action="sequence", deterministic hierarchical kinematic follow-through lag in seconds (0 = rigid/none, 0.06 = natural organic spine->upperArm->forearm->wrist->head lag, up to 0.25 for dramatic flowing dance/cloth-like arms). Lower body stays at 0 lag so planted feet stay locked.',
          ),
        breathing: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .default(0.35)
          .describe(
            'On action="sequence", subtle deterministic loop-seamless ribcage/shoulder breathing amplitude (0 = off, 0.35 = natural alive breath, 1.0 = deep expressive breath).',
          ),
        autoFootPins: z
          .boolean()
          .optional()
          .default(true)
          .describe(
            'On action="sequence", automatically emit Analytical 2-Bone IK FootPinConstraints across consecutive grounded pinned-foot keyframes to eliminate foot skate and floor dip (default true).',
          ),
        loop: z
          .boolean()
          .optional()
          .default(true)
          .describe('On action="sequence", loop playback seamlessly (default true; enables periodic C1 spline wrap when interpolation="spline").'),
        loopBlendSec: z
          .number()
          .finite()
          .min(0)
          .max(10)
          .optional()
          .describe(
            'On action="sequence", optional tail crossfade seconds into frame 0 (0 by default with C1 periodic spline; auto-computed for smoothstep/linear).',
          ),
        autoBlink: z
          .boolean()
          .optional()
          .default(true)
          .describe('On action="sequence", add natural blinking automatically (default true).'),
        floorLock: z
          .boolean()
          .optional()
          .default(true)
          .describe('On action="sequence", keep feet/pelvis cleanly above y=0 (default true).'),
        autoBalance: z
          .boolean()
          .optional()
          .default(false)
          .describe(
            'On action="sequence", enable Cascadeur-style CoM auto-balance over planted feet (default false).',
          ),
        chainStiffness: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .describe(
            'On action="sequence", spine pull-chain stiffness in [0,1] (0 = full-body Cascadeur follow, 1 = isolated limbs; default 0.28).',
          ),
        play: z
          .boolean()
          .optional()
          .default(true)
          .describe(
            'On action="sequence", immediately start playing the built clip (default true; set false to freeze at t=0).',
          ),
        exitAfter: z
          .boolean()
          .optional()
          .default(false)
          .describe(
            'On action="sequence", exit Sculpt Studio overlay after baking so viewport shows the clean playing animation (default false).',
          ),
        analyze: z
          .boolean()
          .optional()
          .default(true)
          .describe(
            'On action="sequence", run diagnostics and include foot clearance & quality score in the response (default true).',
          ),
        timeSec: z
          .number()
          .finite()
          .min(0)
          .max(3600)
          .optional()
          .describe(
            'Timestamp in seconds to freeze on action="start", scrub on action="config", or stamp at on action="stamp".',
          ),
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe('Optional target clipId for action="start", "stamp", or "deleteKeyframe".'),
        createIfMissing: z
          .boolean()
          .optional()
          .default(true)
          .describe('On action="start", auto-create a blank Studio Clip if no animation is loaded (default true).'),
        mask: PoseKeyframeMaskSchema.optional().describe(
          'Body mask for stamping: "armsAndHands", "handsOnly", "upperBody", "leftArm", "rightArm", "head", "legs", "fullBody", or "custom" (only modified bones).',
        ),
        bones: BoneEulerRecordSchema.optional().describe(
          'Map of VRM bone name -> [rx, ry, rz] degrees in canonical VRM 1.0 XYZ Euler space (used with action="set").',
        ),
        relative: z
          .boolean()
          .optional()
          .default(false)
          .describe('When true on action="set", composes bones as local deltas onto current sculpted rotations.'),
        handPreset: HandPresetInputSchema.optional().describe(
          'Apply a finger pose preset during action="set": shorthand string ("relaxed"|"open"|"fist"|"point"|"peace"|"pinch"|"heart") or { hand?: "left"|"right"|"both", preset, strength?: 0..1 }.',
        ),
        sculptPreset: PoseSculptPresetSchema.optional().describe(
          'Apply a starter pose ("stand", "sit", "crouch", "kneel", "heartHands", "prayerHands", "talkingOpen", "waveRight", "tPose") during action="set". Can be combined with handPreset and bones in the same call.',
        ),
        effectors: PbikEffectorsMapSchema.optional().describe(
          'PBIK effector targets for action="ikSolve", keyed by "hips" | "chest" | "head" | "leftHand" | "rightHand" | "leftFoot" | "rightFoot". Each supports relative `offset: [dx,dy,dz]` (meters, +X avatar left, +Y up, +Z forward; optional `offsetFrom: "current"|"rest"`), absolute `position: [x,y,z]`, optional `rotationEulerDeg: [rx,ry,rz]` or quaternion `rotation`, and `weight`.',
        ),
        activeEffector: PbikEffectorIdSchema.nullable()
          .optional()
          .describe('Primary dragged effector for action="ikSolve" (enables Cascadeur pull-chain & live symmetry).'),
        poleTargets: MCP_POLE_TARGETS_MAP_SCHEMA.optional().describe(
          'Optional pole vector hints for action="ikSolve" ("leftKneePole" | "rightKneePole" | "leftElbowPole" | "rightElbowPole"; short aliases "leftKnee"|"rightKnee"|"leftElbow"|"rightElbow" also accepted).',
        ),
        pins: PbikPinPatchSchema.optional().describe(
          'Pin/unpin effectors in world space (e.g. { leftFoot: true, rightFoot: true }) for action="ikSolve" or "config".',
        ),
        aids: PoseSculptAidsPatchSchema.optional().describe(
          'Studio aids patch ({ floorLock, showCom, autoBalance, symmetry, showTrail, showGhost, chainStiffness }) for action="ikSolve" or "config".',
        ),
        pushUndo: z
          .boolean()
          .optional()
          .default(true)
          .describe('Record an undo snapshot before action="ikSolve" (default true).'),
        mode: z
          .enum(['ik', 'fk'])
          .optional()
          .describe('Switch between Full-Body IK ("ik") and FK Bone Rotate ("fk") on action="config".'),
        gizmoMode: z
          .enum(['translate', 'rotate'])
          .optional()
          .describe('Switch transform gizmo between "translate" and "rotate" on action="config".'),
        gizmoSpace: z
          .enum(['world', 'local'])
          .optional()
          .describe('Switch transform gizmo space between "world" and "local" on action="config".'),
        selectedHandle: PbikHandleIdSchema.nullable()
          .optional()
          .describe('Select or clear an IK handle or pole vector on action="config".'),
        selectedBone: VrmHumanBoneNameSchema.nullable()
          .optional()
          .describe('Select or clear an FK bone on action="config".'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe('Clip name for action="createClip" (default "Studio Clip").'),
        durationSec: z
          .number()
          .finite()
          .min(0.4)
          .max(60)
          .optional()
          .describe('Clip duration in seconds for action="createClip" (default 2.0).'),
        fps: z
          .number()
          .finite()
          .min(12)
          .max(60)
          .optional()
          .describe('Clip FPS for action="createClip" (default 30).'),
        keyframeId: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe('Target poseKeyframe ID to delete on action="deleteKeyframe".'),
        mirrorDirection: z
          .enum(['leftToRight', 'rightToLeft'])
          .optional()
          .describe('Mirror direction for action="mirror" (or optional auto-mirror right after action="set").'),
        boneFilter: z
          .array(VrmHumanBoneNameSchema)
          .max(64)
          .optional()
          .describe('Optional explicit bone list to mirror, reset, or stamp.'),
        id: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe('Optional poseKeyframe ID to upsert on action="stamp".'),
        hipsPositionDelta: z
          .tuple([
            z.number().finite().min(-3).max(3),
            z.number().finite().min(-3).max(3),
            z.number().finite().min(-3).max(3),
          ])
          .optional()
          .describe('Optional explicit hips position offset [dx, dy, dz] in meters on action="stamp" (auto-captured from PBIK hips displacement if omitted).'),
        startSec: z
          .number()
          .finite()
          .min(0)
          .max(3600)
          .optional()
          .describe('Blend window start in seconds on action="stamp" (defaults to frozenTime - 0.35s).'),
        endSec: z
          .number()
          .finite()
          .min(0)
          .max(3600)
          .optional()
          .describe('Blend window end in seconds on action="stamp" (defaults to frozenTime + 0.35s).'),
        fadeInSec: z
          .number()
          .finite()
          .min(0)
          .max(30)
          .optional()
          .describe('Smooth ramp-in seconds inside [startSec, endSec] on action="stamp" (default 0.18).'),
        fadeOutSec: z
          .number()
          .finite()
          .min(0)
          .max(30)
          .optional()
          .describe('Smooth ramp-out seconds inside [startSec, endSec] on action="stamp" (default 0.18).'),
        strength: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .describe('Peak blend weight in [0, 1] on action="stamp" (default 1.0).'),
        ease: z
          .enum(['smoothstep', 'linear', 'easeInOut'])
          .optional()
          .describe('Blend easing curve on action="stamp" (default "smoothstep").'),
        label: z
          .string()
          .trim()
          .max(60)
          .optional()
          .describe('Human-readable label for the stamped keyframe (e.g. "Sitting crouch").'),
        exitAfterStamp: z
          .boolean()
          .optional()
          .default(true)
          .describe('Exit sculpt mode after stamping (default true; set false to keep authoring keyframes).'),
        restoreFrame: z
          .boolean()
          .optional()
          .default(true)
          .describe('Restore the underlying animation frame when exiting without stamping (default true).'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      action,
      keyframes,
      space,
      interpolation,
      overlapSec,
      breathing,
      autoFootPins,
      loop,
      loopBlendSec,
      autoBlink,
      floorLock,
      autoBalance,
      chainStiffness,
      play,
      exitAfter,
      analyze,
      timeSec,
      clipId,
      createIfMissing,
      mask,
      bones,
      relative,
      handPreset,
      sculptPreset,
      effectors,
      activeEffector,
      poleTargets,
      pins,
      aids,
      pushUndo,
      mode,
      gizmoMode,
      gizmoSpace,
      selectedHandle,
      selectedBone,
      name,
      durationSec,
      fps,
      keyframeId,
      mirrorDirection,
      boneFilter,
      id,
      hipsPositionDelta,
      startSec,
      endSec,
      fadeInSec,
      fadeOutSec,
      strength,
      ease,
      label,
      exitAfterStamp,
      restoreFrame,
      clientId,
    }) => {
      switch (action) {
        case 'sequence': {
          if (!keyframes || keyframes.length === 0) {
            return formatJsonToolResult(
              errorResult(
                'pose.sculptSequence',
                'VALIDATION_ERROR',
                'keyframes array with at least one keyframe is required for action="sequence".',
                {
                  hint: 'Pass keyframes: [{ timeSec: 0, sculptPreset: "stand" }, { timeSec: 1.0, sculptPreset: "sit", effectors: { rightHand: { offset: [0, 0.25, 0.3] } }, expressions: { happy: 0.8 } }] with space="rig".',
                },
              ),
            );
          }
          const normalizedKeyframes = keyframes.map((kf) => ({
            ...kf,
            ...(kf.poleTargets ? { poleTargets: normalizeMcpPoleTargets(kf.poleTargets) } : {}),
          }));
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptSequence',
              {
                ...(name ? { name } : {}),
                ...(durationSec !== undefined ? { durationSec } : {}),
                ...(fps !== undefined ? { fps } : {}),
                space,
                interpolation,
                overlapSec,
                breathing,
                autoFootPins,
                loop,
                ...(loopBlendSec !== undefined ? { loopBlendSec } : {}),
                autoBlink,
                floorLock,
                autoBalance,
                ...(chainStiffness !== undefined ? { chainStiffness } : {}),
                play,
                exitAfter,
                analyze,
                keyframes: normalizedKeyframes,
              },
              { clientId },
            ),
          );
        }
        case 'start':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptStart',
              {
                ...(timeSec !== undefined ? { timeSec } : {}),
                ...(clipId ? { clipId } : {}),
                ...(mask ? { mask } : {}),
                createIfMissing,
              },
              { clientId },
            ),
          );
        case 'get':
          return formatJsonToolResult(
            await bridge.dispatch('pose.sculptGet', {}, { clientId }),
          );
        case 'set':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptSet',
              {
                ...(bones ? { bones } : {}),
                relative,
                ...(handPreset ? { handPreset } : {}),
                ...(sculptPreset ? { sculptPreset } : {}),
                ...(mirrorDirection ? { mirror: mirrorDirection } : {}),
                ...(mask ? { mask } : {}),
              },
              { clientId },
            ),
          );
        case 'ikSolve': {
          const normPoles = normalizeMcpPoleTargets(poleTargets);
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptIkSolve',
              {
                space,
                ...(effectors ? { effectors } : {}),
                ...(activeEffector !== undefined ? { activeEffector } : {}),
                ...(normPoles ? { poleTargets: normPoles } : {}),
                ...(pins ? { pins } : {}),
                ...(aids ? { aids } : {}),
                pushUndo,
              },
              { clientId },
            ),
          );
        }
        case 'config':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptConfig',
              {
                ...(mode ? { mode } : {}),
                ...(gizmoMode ? { gizmoMode } : {}),
                ...(gizmoSpace ? { gizmoSpace } : {}),
                ...(selectedHandle !== undefined ? { selectedHandle } : {}),
                ...(selectedBone !== undefined ? { selectedBone } : {}),
                ...(mask ? { mask } : {}),
                ...(pins ? { pins } : {}),
                ...(aids ? { aids } : {}),
                ...(timeSec !== undefined ? { timeSec } : {}),
              },
              { clientId },
            ),
          );
        case 'undo':
          return formatJsonToolResult(
            await bridge.dispatch('pose.sculptUndo', {}, { clientId }),
          );
        case 'redo':
          return formatJsonToolResult(
            await bridge.dispatch('pose.sculptRedo', {}, { clientId }),
          );
        case 'createClip':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptCreateClip',
              {
                ...(name ? { name } : {}),
                ...(durationSec !== undefined ? { durationSec } : {}),
                ...(fps !== undefined ? { fps } : {}),
              },
              { clientId },
            ),
          );
        case 'deleteKeyframe':
          if (!keyframeId) {
            return formatJsonToolResult(
              errorResult(
                'pose.sculptDeleteKeyframe',
                'VALIDATION_ERROR',
                'keyframeId is required for action="deleteKeyframe".',
                {
                  hint: 'Call pose_sculpt({ action: "get" }) to list active keyframe IDs.',
                },
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptDeleteKeyframe',
              {
                ...(clipId ? { clipId } : {}),
                keyframeId,
              },
              { clientId },
            ),
          );
        case 'mirror':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptMirror',
              {
                direction: mirrorDirection ?? 'leftToRight',
                ...(boneFilter ? { bones: boneFilter } : {}),
              },
              { clientId },
            ),
          );
        case 'reset':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptReset',
              { ...(boneFilter ? { bones: boneFilter } : {}) },
              { clientId },
            ),
          );
        case 'stamp':
          return formatJsonToolResult(
            await bridge.dispatch(
              'pose.sculptStamp',
              {
                ...(clipId ? { clipId } : {}),
                ...(id ? { id } : {}),
                ...(timeSec !== undefined ? { timeSec } : {}),
                ...(startSec !== undefined ? { startSec } : {}),
                ...(endSec !== undefined ? { endSec } : {}),
                ...(fadeInSec !== undefined ? { fadeInSec } : {}),
                ...(fadeOutSec !== undefined ? { fadeOutSec } : {}),
                ...(mask ? { mask } : {}),
                ...(boneFilter ? { bones: boneFilter } : {}),
                ...(hipsPositionDelta ? { hipsPositionDelta } : {}),
                ...(strength !== undefined ? { strength } : {}),
                ...(ease ? { ease } : {}),
                ...(label ? { label } : {}),
                exitAfterStamp,
              },
              { clientId },
            ),
          );
        case 'exit':
          return formatJsonToolResult(
            await bridge.dispatch('pose.sculptExit', { restoreFrame }, { clientId }),
          );
      }
    },
  );

  // ---------------------------------------------------------------------------
  // SCENE OBJECTS & INTERACTIVE PROPS tool
  // ---------------------------------------------------------------------------

  server.registerTool(
    'scene_object',
    {
      title: 'Manage Scene Objects & Interactive Props',
      description:
        'Add, inspect, transform, place, attach, animate, replace, and remove 3D scene objects (studio proxies: chair/table/platform/stairs/mug/mic/sword/crate/screen; imported .glb/.gltf/.obj/.fbx/.stl/.ply; 2D stage image/video screens) and export/import .vrmscene.json projects. Supports semantic roles ("prop"|"surface"|"environment"|"media"), matrix-preserving dynamic ownership handoffs (world <-> avatar bone <-> object surface), Reverse-IK hand/limb bindings, and named anchors referenced in pose_sculpt via effectors.<part>.anchor = "<objectId>:<anchorId>".',
      inputSchema: {
        action: z
          .enum([
            'add',
            'list',
            'get',
            'select',
            'update',
            'ground',
            'placeOn',
            'attach',
            'detach',
            'setAnchor',
            'animate',
            'replaceMesh',
            'remove',
            'exportProject',
            'importProject',
          ])
          .describe(
            'Action to perform: "add" (import local filePath, URL, base64, or 2D media), "list", "get", "select", "update" (transform/role/visibility/lock/materialMode/hideStudioFloor/embeddedClip), "ground", "placeOn", "attach" (to avatar bone/object with optional recordAtTimeSec handoff), "detach" (to world), "setAnchor", "animate" (transformKeyframes, ownershipKeyframes, reverseIkBindings, or stampTransformAtTimeSec), "replaceMesh", "remove", "exportProject", or "importProject".',
          ),
        objectId: z.string().min(1).optional().describe('Target scene object ID.'),
        source: z
          .enum(['file', 'url', 'buffer', 'media'])
          .optional()
          .describe('Source kind on action="add" (auto-inferred from filePath, url, base64, or mediaKind).'),
        filePath: z
          .string()
          .min(1)
          .optional()
          .describe('Local filesystem path on action="add" (source="file") or action="replaceMesh".'),
        url: z.string().min(1).optional().describe('HTTP(S) URL for 3D asset or 2D media.'),
        mediaKind: z.enum(['image', 'video']).optional().describe('2D stage media kind when source="media".'),
        fileName: z.string().min(1).optional().describe('File name when source="buffer" or action="replaceMesh".'),
        base64: z.string().min(8).optional().describe('Base64 file bytes when source="buffer" or action="replaceMesh".'),
        mtlText: z.string().optional().describe('Optional .mtl material text for .obj files.'),
        id: z.string().min(1).optional().describe('Optional custom ID when adding an object.'),
        name: z.string().min(1).optional().describe('Display name for object or exported project.'),
        role: SceneObjectRoleSchema.optional().describe('Semantic role: "prop"|"surface"|"environment"|"media".'),
        position: SceneObjectVec3TupleSchema.optional().describe('[x, y, z] position in meters.'),
        rotationDeg: SceneObjectVec3TupleSchema.optional().describe('[rx, ry, rz] Euler rotation in degrees.'),
        scale: z
          .union([z.number().finite().min(0.0005).max(1000), SceneObjectVec3TupleSchema])
          .optional()
          .describe('Uniform scale number or [sx, sy, sz] scale tuple.'),
        visible: z.boolean().optional(),
        locked: z.boolean().optional(),
        materialMode: SceneObjectMaterialModeSchema.optional().describe('"original" (PBR) or "studioToon".'),
        castShadow: z.boolean().optional(),
        receiveShadow: z.boolean().optional(),
        hideStudioFloor: z.boolean().optional().describe('For role="environment", hide the default studio floor.'),
        colorTint: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        select: z.boolean().optional().describe('Select object after adding (default true).'),
        transformMode: z.enum(['translate', 'rotate', 'scale']).optional().describe('Gizmo mode on action="select".'),
        targetY: z.number().finite().optional().describe('Floor target Y on action="ground" (default 0).'),
        targetObjectId: z.string().min(1).optional().describe('Target surface object ID on action="placeOn".'),
        surfaceId: z.string().min(1).optional().describe('Optional named surface ID on action="placeOn".'),
        offset: SceneObjectVec3TupleSchema.optional().describe('Optional [dx, dy, dz] offset on action="placeOn".'),
        parentToTarget: z.boolean().optional().describe('Parent object to target surface on action="placeOn".'),
        parent: SceneObjectParentBindingSchema.optional().describe(
          'Parent binding on action="attach": { kind: "world" } | { kind: "bone", bone: "rightHand" | ... } | { kind: "object", objectId: "..." }.',
        ),
        bone: VrmHumanBoneNameSchema.optional().describe(
          'Shorthand avatar bone name on action="attach" (e.g. "rightHand", "leftHand", "head").',
        ),
        preserveWorldPose: z.boolean().optional().default(true),
        snapGripToBone: z.boolean().optional().default(false),
        localPosition: SceneObjectVec3TupleSchema.optional(),
        localRotationDeg: SceneObjectVec3TupleSchema.optional(),
        localScale: SceneObjectVec3TupleSchema.optional(),
        recordAtTimeSec: z.number().finite().min(0).max(3600).optional().describe(
          'Timestamp to record a matrix-preserving ownership handoff keyframe on action="attach" or "detach".',
        ),
        inertiaLagSec: z.number().finite().min(0).max(0.4).optional(),
        label: z.string().max(60).optional(),
        anchor: SceneObjectAnchorInputSchema.optional().describe('Anchor definition on action="setAnchor".'),
        transformKeyframes: z.array(SceneObjectTransformKeyframeSchema).max(64).optional(),
        ownershipKeyframes: z.array(SceneObjectOwnershipKeyframeSchema).max(64).optional(),
        reverseIkBindings: z.array(SceneObjectReverseIkBindingSchema).max(32).optional(),
        stampTransformAtTimeSec: z.number().finite().min(0).max(3600).optional(),
        clearTrack: z.boolean().optional(),
        activeEmbeddedClip: z.string().nullable().optional(),
        embeddedClipSpeed: z.number().finite().min(0.1).max(4).optional(),
        embeddedClipLoop: z.boolean().optional(),
        all: z.boolean().optional().describe('Remove all scene objects on action="remove".'),
        project: z.record(z.string(), z.unknown()).optional().describe('SceneProjectDocument JSON on action="importProject".'),
        clearExisting: z.boolean().optional().default(true),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async (args) => {
      const { action, clientId } = args;
      switch (action) {
        case 'list':
          return formatJsonToolResult(await bridge.dispatch('sceneObject.list', {}, { clientId }));
        case 'get':
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.get', 'VALIDATION_ERROR', '"objectId" is required for action="get".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch('sceneObject.get', { objectId: args.objectId }, { clientId }),
          );
        case 'select':
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.select',
              {
                objectId: args.objectId ?? null,
                ...(args.transformMode ? { transformMode: args.transformMode } : {}),
              },
              { clientId },
            ),
          );
        case 'add': {
          const common: Record<string, unknown> = {
            ...(args.id ? { id: args.id } : {}),
            ...(args.name ? { name: args.name } : {}),
            ...(args.role ? { role: args.role } : {}),
            ...(args.position ? { position: args.position } : {}),
            ...(args.rotationDeg ? { rotationDeg: args.rotationDeg } : {}),
            ...(args.scale !== undefined ? { scale: args.scale } : {}),
            ...(args.parent ? { parent: args.parent } : {}),
            ...(args.locked !== undefined ? { locked: args.locked } : {}),
            ...(args.visible !== undefined ? { visible: args.visible } : {}),
            ...(args.materialMode ? { materialMode: args.materialMode } : {}),
            ...(args.hideStudioFloor !== undefined ? { hideStudioFloor: args.hideStudioFloor } : {}),
            ...(args.colorTint ? { colorTint: args.colorTint } : {}),
            ...(args.select !== undefined ? { select: args.select } : {}),
          };
          const inferredSource =
            args.source ??
            (args.filePath
              ? 'file'
              : args.base64
                ? 'buffer'
                : args.mediaKind
                  ? 'media'
                  : args.url
                    ? 'url'
                    : undefined);

          if (inferredSource === 'file') {
            if (!args.filePath) {
              return formatJsonToolResult(
                errorResult('sceneObject.add', 'VALIDATION_ERROR', '"filePath" is required when source="file".'),
              );
            }
            return formatJsonToolResult(
              await bridge.loadLocalSceneObjectFile(args.filePath, {
                clientId,
                extraInput: common,
              }),
            );
          }
          if (inferredSource === 'buffer') {
            if (!args.fileName || !args.base64) {
              return formatJsonToolResult(
                errorResult('sceneObject.add', 'VALIDATION_ERROR', '"fileName" and "base64" are required when source="buffer".'),
              );
            }
            return formatJsonToolResult(
              await bridge.dispatch(
                'sceneObject.add',
                {
                  source: 'buffer',
                  fileName: args.fileName,
                  base64: args.base64,
                  ...(args.mtlText ? { mtlText: args.mtlText } : {}),
                  ...common,
                },
                { clientId, timeoutMs: 60_000 },
              ),
            );
          }
          if (inferredSource === 'media') {
            if (!args.mediaKind || !args.url) {
              return formatJsonToolResult(
                errorResult('sceneObject.add', 'VALIDATION_ERROR', '"mediaKind" and "url" are required when source="media".'),
              );
            }
            return formatJsonToolResult(
              await bridge.dispatch(
                'sceneObject.add',
                { source: 'media', mediaKind: args.mediaKind, url: args.url, ...common },
                { clientId, timeoutMs: 60_000 },
              ),
            );
          }
          if (inferredSource === 'url' && args.url) {
            return formatJsonToolResult(
              await bridge.dispatch(
                'sceneObject.add',
                {
                  source: 'url',
                  url: args.url,
                  ...(args.fileName ? { fileName: args.fileName } : {}),
                  ...common,
                },
                { clientId, timeoutMs: 60_000 },
              ),
            );
          }
          return formatJsonToolResult(
            errorResult(
              'sceneObject.add',
              'VALIDATION_ERROR',
              'Provide filePath, url, mediaKind+url, or fileName+base64 for action="add".',
            ),
          );
        }
        case 'update':
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.update', 'VALIDATION_ERROR', '"objectId" is required for action="update".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.update',
              {
                objectId: args.objectId,
                ...(args.name !== undefined ? { name: args.name } : {}),
                ...(args.role !== undefined ? { role: args.role } : {}),
                ...(args.visible !== undefined ? { visible: args.visible } : {}),
                ...(args.locked !== undefined ? { locked: args.locked } : {}),
                ...(args.materialMode !== undefined ? { materialMode: args.materialMode } : {}),
                ...(args.castShadow !== undefined ? { castShadow: args.castShadow } : {}),
                ...(args.receiveShadow !== undefined ? { receiveShadow: args.receiveShadow } : {}),
                ...(args.hideStudioFloor !== undefined ? { hideStudioFloor: args.hideStudioFloor } : {}),
                ...(args.position !== undefined ? { position: args.position } : {}),
                ...(args.rotationDeg !== undefined ? { rotationDeg: args.rotationDeg } : {}),
                ...(args.scale !== undefined ? { scale: args.scale } : {}),
                ...(args.activeEmbeddedClip !== undefined ? { activeEmbeddedClip: args.activeEmbeddedClip } : {}),
                ...(args.embeddedClipSpeed !== undefined ? { embeddedClipSpeed: args.embeddedClipSpeed } : {}),
                ...(args.embeddedClipLoop !== undefined ? { embeddedClipLoop: args.embeddedClipLoop } : {}),
              },
              { clientId },
            ),
          );
        case 'ground':
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.ground', 'VALIDATION_ERROR', '"objectId" is required for action="ground".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.ground',
              { objectId: args.objectId, targetY: args.targetY ?? 0 },
              { clientId },
            ),
          );
        case 'placeOn':
          if (!args.objectId || !args.targetObjectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.placeOn', 'VALIDATION_ERROR', '"objectId" and "targetObjectId" are required for action="placeOn".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.placeOn',
              {
                objectId: args.objectId,
                targetObjectId: args.targetObjectId,
                ...(args.surfaceId ? { surfaceId: args.surfaceId } : {}),
                ...(args.offset ? { offset: args.offset } : {}),
                parentToTarget: args.parentToTarget ?? false,
              },
              { clientId },
            ),
          );
        case 'attach':
        case 'detach': {
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.attach', 'VALIDATION_ERROR', `"objectId" is required for action="${action}".`),
            );
          }
          const parent =
            action === 'detach'
              ? { type: 'world' as const }
              : args.parent ?? (args.bone ? { type: 'bone' as const, bone: args.bone } : undefined);
          if (!parent) {
            return formatJsonToolResult(
              errorResult('sceneObject.attach', 'VALIDATION_ERROR', 'Provide "parent" or shorthand "bone" for action="attach".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.attach',
              {
                objectId: args.objectId,
                parent,
                preserveWorldPose: args.preserveWorldPose ?? true,
                snapGripToBone: args.snapGripToBone ?? false,
                ...(args.localPosition ? { localPosition: args.localPosition } : {}),
                ...(args.localRotationDeg ? { localRotationDeg: args.localRotationDeg } : {}),
                ...(args.localScale ? { localScale: args.localScale } : {}),
                ...(args.recordAtTimeSec !== undefined ? { recordAtTimeSec: args.recordAtTimeSec } : {}),
                ...(args.inertiaLagSec !== undefined ? { inertiaLagSec: args.inertiaLagSec } : {}),
                ...(args.label ? { label: args.label } : {}),
              },
              { clientId },
            ),
          );
        }
        case 'setAnchor':
          if (!args.objectId || !args.anchor) {
            return formatJsonToolResult(
              errorResult('sceneObject.setAnchor', 'VALIDATION_ERROR', '"objectId" and "anchor" are required for action="setAnchor".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.setAnchor',
              { objectId: args.objectId, anchor: args.anchor },
              { clientId },
            ),
          );
        case 'animate':
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.animate', 'VALIDATION_ERROR', '"objectId" is required for action="animate".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.animate',
              {
                objectId: args.objectId,
                ...(args.transformKeyframes ? { transformKeyframes: args.transformKeyframes } : {}),
                ...(args.ownershipKeyframes ? { ownershipKeyframes: args.ownershipKeyframes } : {}),
                ...(args.reverseIkBindings ? { reverseIkBindings: args.reverseIkBindings } : {}),
                ...(args.stampTransformAtTimeSec !== undefined
                  ? { stampTransformAtTimeSec: args.stampTransformAtTimeSec }
                  : {}),
                ...(args.clearTrack !== undefined ? { clearTrack: args.clearTrack } : {}),
              },
              { clientId },
            ),
          );
        case 'replaceMesh':
          if (!args.objectId) {
            return formatJsonToolResult(
              errorResult('sceneObject.replaceMesh', 'VALIDATION_ERROR', '"objectId" is required for action="replaceMesh".'),
            );
          }
          if (args.filePath) {
            return formatJsonToolResult(
              await bridge.loadLocalSceneObjectFile(args.filePath, {
                clientId,
                replaceObjectId: args.objectId,
              }),
            );
          }
          if (!args.fileName || !args.base64) {
            return formatJsonToolResult(
              errorResult(
                'sceneObject.replaceMesh',
                'VALIDATION_ERROR',
                'Provide "filePath" or "fileName"+"base64" for action="replaceMesh".',
              ),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.replaceMesh',
              {
                objectId: args.objectId,
                fileName: args.fileName,
                base64: args.base64,
                ...(args.mtlText ? { mtlText: args.mtlText } : {}),
              },
              { clientId, timeoutMs: 60_000 },
            ),
          );
        case 'remove':
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.remove',
              { ...(args.objectId ? { objectId: args.objectId } : {}), all: args.all ?? false },
              { clientId },
            ),
          );
        case 'exportProject':
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.exportProject',
              { ...(args.name ? { name: args.name } : {}) },
              { clientId },
            ),
          );
        case 'importProject':
          if (!args.project) {
            return formatJsonToolResult(
              errorResult('sceneObject.importProject', 'VALIDATION_ERROR', '"project" JSON object is required for action="importProject".'),
            );
          }
          return formatJsonToolResult(
            await bridge.dispatch(
              'sceneObject.importProject',
              { project: args.project, clearExisting: args.clearExisting ?? true },
              { clientId, timeoutMs: 60_000 },
            ),
          );
      }
    },
  );

  server.registerTool(
    'viewport_screenshot',
    {
      title: 'Take Viewport Screenshot',
      description:
        'Capture a self-describing live screenshot from the VRM Playground viewport with baked corner HUD (camera preset, units, scale bar, model, frame/time), numbered key-bone markers matching scene_get_pose IDs, and in-viewport measurements. Supports diagnostic render passes ("beauty", "wireframe", "normals", "skeleton", "clearance") framed identically so passes can be compared pixel-for-pixel.',
      inputSchema: {
        pass: ScreenshotPassSchema.optional()
          .default('beauty')
          .describe(
            'Diagnostic render pass: "beauty" (default), "wireframe", "normals", "skeleton", or "clearance" (red glow where clipping or below floor).',
          ),
        maxWidth: z
          .number()
          .int()
          .min(128)
          .max(2048)
          .optional()
          .default(1024)
          .describe('Maximum output image width in pixels (128..2048, default 1024).'),
        format: z
          .enum(['jpeg', 'png', 'webp'])
          .optional()
          .default('jpeg')
          .describe('Output image format (default "jpeg").'),
        quality: z
          .number()
          .finite()
          .min(0.1)
          .max(1)
          .optional()
          .default(0.85)
          .describe('Compression quality for jpeg/webp (0.1..1, default 0.85).'),
        includeReference: z
          .boolean()
          .optional()
          .default(true)
          .describe('Composite the active visible reference video/image with the 3D viewport (default true).'),
        includeHud: z
          .boolean()
          .optional()
          .default(true)
          .describe('Bake high-contrast corner HUD (preset, pass, model, frame/time, scale bar) into screenshot (default true).'),
        includeMarkers: z
          .boolean()
          .optional()
          .describe('Override whether numbered bone markers (matching scene_get_pose markerId) are drawn.'),
        includeMeasurements: z
          .boolean()
          .optional()
          .describe('Override whether palm-to-mouth distances and negative floor-clearance highlights are drawn.'),
        includeHeightRuler: z
          .boolean()
          .optional()
          .describe('Override whether the vertical height ruler with eye/mouth marks is shown.'),
        clientId: z.string().min(1).optional().describe('Optional target browser clientId.'),
      },
    },
    async ({
      pass,
      maxWidth,
      format,
      quality,
      includeReference,
      includeHud,
      includeMarkers,
      includeMeasurements,
      includeHeightRuler,
      clientId,
    }) => {
      const result = await bridge.dispatch(
        'viewport.screenshot',
        {
          pass,
          maxWidth,
          format,
          quality,
          includeReference,
          includeHud,
          ...(includeMarkers !== undefined ? { includeMarkers } : {}),
          ...(includeMeasurements !== undefined ? { includeMeasurements } : {}),
          ...(includeHeightRuler !== undefined ? { includeHeightRuler } : {}),
        },
        { clientId },
      );

      if (!result.ok) {
        return formatJsonToolResult(result);
      }

      const shot = result.data as ScreenshotResult;
      return {
        content: [
          {
            type: 'image' as const,
            data: shot.base64,
            mimeType: shot.mimeType,
          },
          {
            type: 'text' as const,
            text: JSON.stringify(
              {
                ok: true,
                contractVersion: COMMAND_CONTRACT_VERSION,
                pass: shot.pass ?? pass,
                mimeType: shot.mimeType,
                width: shot.width,
                height: shot.height,
                byteLength: shot.byteLength,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}
