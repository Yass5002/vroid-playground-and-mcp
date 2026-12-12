# AGENTS.md

Guide for AI agents working in this repo. Read `CONTEXT.md` (principles) and `TASKS.md` (phase log) first.

## What this is
VRM Playground: offline-first Three.js test bench for VRM 0.x/1.0. UI and MCP share one command layer. Single npm package (`package-lock.json`).

## Commands
- `npm run dev` - Vite on :3000 with the bridge middleware (prints pairing code and QR)
- `npm run build` / `npm run preview` / `npm run build:cli` (builds `npm-pkg/`)
- `npm run lint` - `tsc --noEmit`; run before finishing any change
- `npm run mcp` - stdio MCP proxy (needs dev server running; `VRM_BENCH_URL` overrides the URL)
- `npm run smoke:phase2|3|4|5` and `smoke:retarget` - need `npm run dev` running AND a browser tab open/paired
- `scripts/test-polish-math.ts`, `scripts/test-ik-and-reference.ts` - run with `npx tsx`

## Architecture
- `src/core/commands.ts` - versioned (`contractVersion: "1.0.0"`) Zod schemas; the single source of truth for commands.
- `src/core/commandExecutor.ts` - executes commands against the engine; used by UI and by bridge messages.
- `src/core/bridgeClient.ts` - browser WebSocket client to `/ws`.
- `src/engine/VrmBenchEngine.ts` - imperative Three.js/VRM engine (no React Three Fiber). Also `animationLoader.ts`, `lookParameters.ts`, `poseTelemetry.ts`.
- `src/core/retarget/` - FBX parser -> `SourceMotion` IR -> rig profiles -> retarget engine -> VRMA bake/export.
- `src/ui/` - React shell, state in Zustand (`src/core/store.ts`).
- `server/bridge.ts` (WS hub), `server/cli.ts` (standalone `vrm-playground-mcp` CLI with CORS for `vroid.wtf.mom`), `bridgePlugin.ts` (Vite middleware, `/mcp`, reference-media API), `mcpServer.ts` (tool registry), `security.ts` (loopback/origin/pairing/file allowlist), `mcp-stdio.ts`.

- `worker/` - hosted Cloudflare deployment: `index.ts` routing (`/ws`, `/mcp/<sessionId>`), `BridgeDO.ts` one Durable Object per anonymous session, bridge + stateless MCP. No pairing or secrets; the unguessable session id in the MCP URL is the credential. `src/ui/ConnectAiModal.tsx` builds the copy-paste agent prompt (keep its tool list in sync with `mcpServer.ts`). Deploy with `npm run deploy` (needs Cloudflare auth). It implements `BridgeDispatchClient`, so new MCP tools work in both bridges; file-path features must degrade gracefully on the Worker.

## Adding a feature (keep both doors equal)
1. Add/extend the schema in `src/core/commands.ts`.
2. Handle it in `commandExecutor.ts` (and engine if needed).
3. Expose it as an MCP tool in `server/mcpServer.ts` (sync `src/ui/ConnectAiModal.tsx` prompts too) and in the UI.
4. Add or extend a smoke/math test script; run `npm run lint`.

## Pose Sculpting & Retargeting
- `pose_sculpt` (`pose.sculptStart|Get|Set|Mirror|Reset|Stamp|Exit`) freezes any frame, edits canonical VRM 1.0 local bone rotations live (zero re-bake lag), mirrors L↔R, and stamps body-masked `poseKeyframes` into `RetargetConfig` (Stage 6c) with smooth SLERP fade-in/out and full `.vrma` export parity.

## Rules and gotchas
- Local-only bridge: MCP is bound to loopback and requires pairing; do not weaken `security.ts`. `VRM_BENCH_TOKEN` fixes the pairing code, `VRM_BENCH_MODELS_DIR` restricts server-side file loads.
- Offline-first: no CDN assets; bundle fonts/libs. Do not make runtime network calls except the optional sample download.
- VRM is treated as finished: no mesh editing or manual bone dragging.
- Design: light default, soft-charcoal dark, no gradients/glow/neon; 44px+ touch targets; phone first (see `CONTEXT.md`).
- `DISABLE_HMR=true` disables HMR and file watching in `vite.config.ts`.
- `dev-dist/` and `dist/` are build output and git-ignored. `fixtures/` holds motion data for smoke scripts.
- Phase 5 is in progress (see `TASKS.md`); do not mark slices done without verification.
