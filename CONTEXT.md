# VRM Playground — Project Context

## What It Is
**VRM Playground** is an open-source, universal Three.js test bench and debugger for VRM avatars (VRM 0.x and VRM 1.0). Humans and AI agents are equal users through a single shared command layer. It is a precision tool, not a photo app, character showcase, or social viewer.

## Core Principles
1. **Universal** — Not tied to any single app or engine.
2. **Ships empty** — No built-in skeleton, poses, or animations. Users or AI bring their own VRM/animations; an optional "Try sample" action downloads and caches a configurable sample VRM locally in IndexedDB.
3. **Offline-first** — Three.js, `@pixiv/three-vrm`, UI components, and fonts (`IBM Plex Sans`, `IBM Plex Mono`) are bundled locally. No CDN dependencies. Files never leave the user's machine.
4. **One engine, two equal doors** — UI actions and MCP tools route through the same versioned command layer (`src/core/commands.ts` + `BenchCommandExecutor`).
5. **VRM is a finished product** — No mesh editing or manual bone dragging; users transform the whole avatar/camera and inspect behavior.
6. **AI-friendly I/O** — Structured JSON inputs/outputs (`contractVersion: "1.0.0"`), strict Zod validation, and structured error codes/hints.
7. **Precision studio design** — Light mode by default (`#EBECE9` canvas, `#F7F8F6` surfaces) with an optional soft-charcoal dark mode (`#242729` canvas, `#2C3033` surfaces, never pure black). Flat, calm, zero gradients/glow/neon/purple, one quiet slate-teal accent used sparingly.
8. **Mobile-first** — Works naturally on phones with one thumb (44px+ targets, safe areas, touch orbit/pinch-zoom/pan, swipeable bottom sheets collapsed by default on phone, slim collapsible side panel on desktop). Nothing depends on mouse, keyboard, or hover.

## Approved Stack
- **3D / VRM**: Imperative Three.js + `@pixiv/three-vrm` + `@pixiv/three-vrm-animation` (no React Three Fiber)
- **UI Shell**: React 19 + TypeScript + Vite + Tailwind CSS
- **State**: Zustand
- **Fonts**: Bundled `@fontsource/ibm-plex-sans` + `@fontsource/ibm-plex-mono`
- **Offline / Cache**: `vite-plugin-pwa` (Workbox Service Worker) + IndexedDB (`src/core/sampleCache.ts`)
- **AI / MCP Bridge**: `@modelcontextprotocol/sdk` (stdio + localhost Streamable HTTP), `ws`, `zod`
- **Repo Layout (Single Package)**:
  - `src/core/` — Shared types, versioned command schemas (`commands.ts`), JSON timeline schema & compiler (`jsonTimeline.ts`), VRMA binary encoder (`vrmaEncoder.ts`), modular foreign animation retargeting pipeline (`retarget/`: format-agnostic `SourceMotion` IR, pure-TS binary `.fbx` parser via `fflate`, pluggable rig profile registry, non-destructive retarget engine), unified command executor (`commandExecutor.ts`), browser WS bridge client (`bridgeClient.ts`), store, and IndexedDB offline library/sample storage
  - `src/engine/` — Imperative Three.js + VRM engine (`VrmBenchEngine`) with VRMA/FBX/GLB/JSON animation loader & `.vrma` exporter (`animationLoader.ts`), live look parameter & metadata controller (`lookParameters.ts`), deterministic time/mixer/spring-bone stepping, crossfading & additive layering, camera APIs, and synchronous WebGL screenshots
  - `src/ui/` — Phone-first React UI shell with 4-tab bottom sheet / resizable desktop sidebar (`Model`, `Look`, `Animation`, `Settings`), docked desktop timeline, command palette, shortcuts modal, read-only Model Information modal, and non-blocking Retarget panel (`RetargetModal.tsx`)
  - `server/` — Local WebSocket bridge (`bridge.ts`), pairing & local-file security (`security.ts`), grouped MCP tool registry (`mcpServer.ts`), Vite dev middleware (`bridgePlugin.ts`), and stdio MCP entrypoint (`mcp-stdio.ts`)

## Current Phase
- **Phase 1: Core viewer** — Complete and confirmed.
- **Phase 2: AI control & MCP bridge** — Complete, confirmed, and verified with `npm run smoke:phase2`.
- **Phase 3: Animation playback and timeline** — Complete, confirmed, and verified with `npm run smoke:phase3` (plus rest pose, faithful VRM lighting, translucent mobile sheet, independent libraries, wording cleanup, and desktop polish).
- **Phase 4: Live parameter inspection, look controls & presets** — Complete and verified with `npm run smoke:phase4` (Look tab with dynamic Expressions, Spring bones, Look-at, Materials, and Lighting; changed indicators & resets; offline JSON presets; VRM Information modal; expanded debug metrics; and grouped `model_info`, `look_parameters`, `look_presets` MCP tools).
- **Foreign Animation Import, Retargeting & `.vrma` Export** — Complete and verified with `npm run smoke:retarget` (pure-TS binary `.fbx` parser -> format-agnostic `SourceMotion` IR -> extensible rig profile registry -> non-destructive retarget engine -> `VRMC_vrm_animation` 1.0 `.vrma` exporter; row-menu Retarget panel & `.vrma` download; offline IndexedDB persistence; MCP `animation_load` `.fbx` support, `animation_retarget`, and `animation_export_vrma`).
- Do not start Phase 5 until confirmed.
