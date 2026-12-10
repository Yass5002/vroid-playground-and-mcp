# VRM Playground — Tasks

Single source of truth for slices. Only ONE slice may be `doing` at a time.

## Phase 1: Core viewer
*Testable when done: on phone and PC, load a VRM and move around it offline.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 1 | Scaffold the repo, reachable from a phone | done | `npm run dev` opens an empty app shell on PC, exposes the dev server on the local network, and prints the LAN URL + QR code in the terminal. |
| 2 | Responsive viewport | done | A lit scene with a grid fills the screen on phone and desktop, handles resize and rotation, respects safe areas, uses proper mobile viewport meta, and canvas never scrolls or zooms the page by accident. |
| 3 | Load a VRM | done | On phone, a big "Open model" button uses the file picker and the avatar appears; on desktop, drag and drop works too. Both VRM 0.x and 1.0 face the right way, with visible loading and clear error states. |
| 4 | Camera with touch and mouse | done | One finger orbits, two fingers pinch-zoom toward the pinch point and pan, double-tap frames the avatar; desktop mouse/wheel match; smooth damping; camera preset commands kept in engine layer. |
| 5 | Avatar transform | done | Whole-avatar move/rotate/scale and reset commands live in the engine layer for Phase 2 MCP tools; always-visible floating Reset button resets view and avatar cleanly. |
| 6 | Phone-first UI shell | done | Collapsed-by-default swipeable bottom sheet on phone, slim collapsible side panel on desktop, all controls >= 44px, single top-bar theme switch, flat light-first theme with soft-charcoal dark mode. |
| 7 | Performance on phones | done | Pixel ratio is capped (configurable under Advanced), no jank orbiting a loaded avatar on a mid-range phone, and a small FPS readout can be toggled on. |
| 8 | Fully offline and installable | done | No CDN anywhere, installable PWA with service worker, works offline after first load, and HTTPS phone testing method is documented alongside plain LAN URL. |
| 9 | "Get sample model" button with cache | done | First tap downloads a sample model into IndexedDB, second tap loads offline, and failure shows a clear message and falls back to file picker. |
| 10 | Phase 1 UI cleanup pass | done | Human-only UI: floating Reset at bottom right, stripped Camera/Transform/Menu/Command Palette/duplicate theme chrome, moved DPR cap & sample cache settings into collapsed Advanced section, all underlying commands preserved in engine. |

## Phase 2: AI control & MCP bridge
*Testable when done: an AI client drives the live VRM Playground over MCP (stdio or localhost HTTP), moves/rotates/frames the avatar, steps deterministic simulation frames including spring bones, reads structured scene state, and takes screenshots while a human watches live on PC or phone.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 11 | Shared versioned command contract & dispatcher | done | Versioned Zod-validated command schemas (`contractVersion: "1.0.0"`), structured error format, and unified command dispatcher shared by both human UI actions and remote AI calls. |
| 12 | Engine camera, deterministic time, spring bones & screenshots | done | Engine supports precise camera set/orbit/zoom/pan/preset/frame, pause/resume/fixed-timestep `stepFrames` advancing VRM spring bones deterministically, full structured state inspection, and synchronous WebGL screenshot capture with downscaling. |
| 13 | Local WebSocket bridge & pairing | done | Dev server hosts `/ws` bridge with pairing code verification, terminal QR code auto-pairs phones on LAN, localhost auto-pairs safely, and unpaired LAN devices are rejected. |
| 14 | Local MCP server (stdio + localhost Streamable HTTP) | done | MCP server exposes model, camera, avatar transform, time control, state inspection, and screenshot tools over both `stdio` (`npm run mcp`) and `http://127.0.0.1:3000/mcp` with clean JSON-RPC and clear structured errors. |
| 15 | Quiet UI connection indicator & pairing flow | done | Top bar shows a small, quiet connection status (`Paired` / `AI connected` / `Pair`) with zero new panels or visual noise; human UI actions route through the shared command layer. |
| 16 | End-to-end verification & MCP setup guide | done | `README.md` and `CONTEXT.md` updated with copy-paste stdio/HTTP MCP setup; automated MCP test + phone light/dark visual verification pass with 0 console errors. |

## Phase 2 Follow-ups
| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 17 | Verify expression sliders, add repeatable Phase 2 smoke test & document server location | done | Verified no unauthorized expression sliders exist; `npm run smoke:phase2` connects as an AI MCP client, runs the full Phase 2 flow, and prints pass/fail; `README.md` explains in plain words where the server must run and that cloud access comes later. |

## Phase 3: Animation playback and timeline
*Testable when done: upload a VRMA from phone and play/pause/scrub/step it; have an AI write a JSON timeline, load it, play/step frames, and capture screenshots.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 18 | VRMA export & round-trip spike | done | Export a 1-bone 1-keyframe animation to a valid `.vrma` binary (`VRMC_vrm_animation`), load it back via `VRMAnimationLoaderPlugin` + `createVRMAnimationClip`, play it on the open avatar, and prove bone movement end-to-end. |
| 19 | JSON timeline format, schema, validation & compiler | done | Simple AI-friendly JSON timeline format (humanoid bones, degree angles, times, easing, expression tracks) defined with Zod schema, documented with an example, validated with clear errors, and compiled into Three.js animation tracks. |
| 20 | Animation loaders (VRMA, GLB, JSON) | done | Load `.vrma`, `.glb`/`.gltf`, and `.json` timeline animations via phone/desktop file picker, drag-drop, or MCP (`file`/`json`/`url`), with clear errors when an animation does not fit the open avatar or fails to parse. |
| 21 | Deterministic playback, scrubbing, speed, loop, crossfade & layering | done | Play, pause, scrub, step frame-by-frame, set speed/loop, crossfade between clips, and layer clips on top of one another — fully synchronized with the Phase 2 deterministic fixed-timestep clock including spring bones. |
| 22 | Unified command layer & grouped MCP animation tools | done | Animation commands live in `src/core/commands.ts` & `BenchCommandExecutor`, animation state is exposed in `scene.getState`, and MCP tools are consistently grouped (`model_*`, `camera_*`, `avatar_*`, `animation_*`, `time_*`, `scene_*`, `viewport_*`). |
| 23 | Bottom sheet tabs (`Model` / `Animation` / `Settings`) & playback timeline UI | done | Bottom sheet & desktop panel show `Model`, `Animation`, and `Settings` tabs one at a time, collapsed by default on phone; Animation tab provides playback-only timeline scrubber, play/pause, step, speed, loop, clip list, and blend/layer controls; viewport stays clean with only `Reset`. |
| 24 | Phase 3 verification (phone light/dark + VRMA & JSON timeline smoke test) | done | Repeatable Phase 3 test proves VRMA export round-trip + JSON timeline load/play/step/screenshot over MCP; phone screen checked in both light and dark modes with 0 console errors. |

## Phase 3 Fix Pass
| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 25 | Rest pose / layer deselect, faithful VRM lighting & adaptive translucent mobile sheet | done | Animation tab lists clips with "None" rest pose option, separate layer off without delete, and separate remove (matched in MCP tools + `scene_get_state`); VRM lighting & Neutral tone mapping render skin, clothes, and toon shading faithfully without blowout; phone-only 3-layer adaptive translucent bottom sheet passes WCAG contrast over white and dark avatars in light & dark mode, respects reduced-transparency/high-contrast settings, and preserves FPS. |
| 26 | Independent animation library, model library switching & offline IndexedDB persistence | done | Animations stay independent of models; Model tab lists saved models with instant switching and animation carryover (plus incompatibility fallback to rest pose); Unload clears viewport only while Remove deletes permanently; only the active VRM stays parsed in GPU/JS memory while others persist offline in IndexedDB with size readout, rename, duplicate detection, last-session restore, manual Clear, and full MCP parity. |
| 27 | Wording, deduplication & Reset overlap cleanup pass | done | Remove all explanatory text, replace developer jargon with everyday software labels, eliminate duplicated model/animation info and excess Storage clear buttons, keep all technical numbers, hide floating Reset while mobile bottom sheet is open, and verify every phone tab in light and dark modes. |
| 28 | Desktop layout polish, resizable sidebar, docked timeline, shortcuts, command palette & context menus | done | Move desktop sidebar toggle to far right, add smooth persisted resizable sidebar with custom scrollbar, prioritize model/animation names with right-click context menus and tidy stats, quiet Settings Save button, fix real browser console warnings, add full-width docked desktop timeline (no sidebar duplication), keyboard shortcuts + discoverable shortcuts modal, desktop command palette, and hover hints on icon buttons — with phone layout unchanged. |

## Phase 4: Live parameter inspection, look controls & presets
*Testable when done: tweak expressions, spring bones, look-at, materials, and lighting live on phone or desktop or via AI MCP tools; save/apply/share offline presets; inspect embedded VRM metadata and expanded debug metrics.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 29 | Core parameter types, VRM metadata & offline preset IndexedDB storage | done | Define parameter descriptors, look state, preset records, VRM metadata, and expanded debug stats (`springBoneCount`, `materialCount`, `drawCalls`, `textureMemoryBytes`), and add offline preset persistence in IndexedDB. |
| 30 | Engine parameter discovery, live mutation, original snapshots & metrics | done | Engine dynamically reads model expressions (standard + custom), grouped spring bones, look-at target, MToon/PBR materials, and scene lighting; applies edits live with validation & reset; extracts VRM 0.x/1.0 metadata and debug metrics. |
| 31 | Unified command layer & grouped MCP Look/Preset/Model Info tools | done | Add `model.getInfo`, `parameters.*`, and `preset.*` commands in `src/core/commands.ts` & `BenchCommandExecutor`, include `look` & `presets` in `scene.getState`, and expose `model_info`, `look_parameters`, and `look_presets` MCP tools. |
| 32 | Look tab UI, changed markers, section/all resets & Presets controls | done | Add `Look` tab to phone bottom sheet and desktop sidebar showing only sections present on the open model, 44px thumb sliders, changed indicators, section + Reset all buttons, and offline preset save/apply/rename/delete/JSON import-export with skipped-parameter feedback. |
| 33 | Model Information modal, three-dots menu action & expanded debug metrics | done | Add `Information` action to model three-dots menu (phone and desktop) opening a clean read-only VRM metadata modal, and display spring bone count, material count, draw calls, and texture memory next to triangles and bones. |
| 34 | Phase 4 smoke test & multi-model phone/desktop verification | done | Repeatable `npm run smoke:phase4` passes end-to-end over MCP; visually verified across light & dark modes on phone and desktop with multi-spring-bone, standard VRM 1.0, and zero-expression models with 0 console errors. |

## Foreign Animation Import, Retargeting & VRMA Export
*Testable when done: drop or pick a binary `.fbx` animation (e.g. Mixamo), play it immediately on any VRM model, inspect bone mapping & tweak live non-destructive retarget settings (in-place, hips scale, floor clamp, limb roll, bone overrides, spine folding) from the row menu or MCP, and export/reload a spec-compliant `.vrma` binary.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 35 | Unified `SourceMotion` IR, pure-TS binary `.fbx` parser & rig profile registry | done | Pure-TypeScript binary `.fbx` parser (`fflate` + Three.js math) builds format-agnostic `SourceMotion`; pluggable rig profile registry (Mixamo + VRM-named) produces structured mapping reports and rejects ASCII FBX, mesh-only FBX, and missing core bones with typed error codes. |
| 36 | Non-destructive retargeting engine & `.vrma` 1.0 binary baker | done | Retargeting engine matches proven FBX math (`GlobalSettings`, `PreRotation`/`PostRotation`/`RotationOrder`, A-pose -> T-pose alignment, auto spine folding, auto/manual hips scaling, in-place lock, floor-contact clamp, limb roll offsets) and bakes spec-compliant `VRMC_vrm_animation` 1.0 `.vrma` binaries validated against ground-truth reference output. |
| 37 | Engine integration, offline IndexedDB persistence & active-avatar adaptation | done | `animationLoader.ts`, `VrmBenchEngine.ts`, and `libraryStorage.ts` support binary `.fbx` clips seamlessly, persist raw `.fbx` + `RetargetConfig` offline, re-evaluate live on config edits, and auto-adapt when switching VRM models. |
| 38 | Unified command layer & MCP retarget/export tools | done | Zod-validated `animation.retargetGet`, `animation.retargetSet`, and `animation.exportVrma` commands flow through `BenchCommandExecutor`, local `.fbx` import and `.vrma` export work over MCP (`animation_load`, `animation_retarget`, `animation_export_vrma`), and structured error codes propagate cleanly. |
| 39 | Clean row-menu Retarget & Export UI (desktop & phone) | done | Main Animation tab stays clutter-free (fast path plays `.fbx` immediately); animation row menu offers **Retarget** (for foreign clips) and **Export .vrma**; `RetargetModal` exposes mapping audit, live retarget controls, bone remapping, reset, and export cleanly on desktop and 390×844 phone in light & dark modes. |
| 40 | Repeatable `smoke:retarget` verification & desktop/phone visual pass | done | `npm run smoke:retarget` verifies real Mixamo `.fbx` import, stepping, live retarget overrides, `.vrma` export + round-trip reload, and structured error rejection (ASCII, no curves, missing core bones); desktop and phone viewports verified with 0 console errors. |

## Phase 5: Pose Telemetry, Time-Windowed Tweaks, Loop Cleanup & Merged VRMA Export
*Testable when done: inspect world-space bone positions, hand/palm orientations, foot clearance, and face/mouth landmarks via UI or MCP; apply smooth non-destructive time-windowed pose tweaks, trim/loop-seam crossfade, and redundant keyframe decimation; export a single merged `.vrma` baking retargeted skeleton + tweaks + active additive/normal layers + facial expression tracks and reload it cleanly.*

| # | Slice | Status | Done when |
| - | ----- | ------ | --------- |
| 41 | Spatial pose telemetry (`poseTelemetry.ts` + `scene.getPose`) | doing | Engine computes world-space humanoid bone positions, derived face landmarks (eyes, mouth, chin, face forward/up/right), left/right hand palm normals, fingertips, hand-to-mouth vectors in face frame, foot-to-floor sole clearance, and active expression weights across VRM 0.x and 1.0. |
| 42 | Non-destructive time-windowed pose tweaks | pending | `RetargetConfig` supports smooth-blended time-windowed bone Euler deltas (`startSec`, `endSec`, `fadeInSec`, `fadeOutSec`, `rotationDeg`, `space`, `ease`) evaluated live in the retarget pipeline without disturbing the rest of the clip. |
| 43 | Non-destructive trimming, loop-seam crossfade & keyframe decimation | pending | Pipeline supports non-destructive `[trimStartSec, trimEndSec]` trimming, smooth end-to-start loop-seam crossfading (`loopBlendSec`), and per-track error-bounded keyframe decimation (rotation, position, expressions) with real compression stats. |
| 44 | Merged `.vrma` export (body + tweaks + active layers + facial expressions) | pending | `animation.exportVrma` bakes the active/target clip together with its retarget tweaks, trimming, loop blend, active normal/additive layers, optional Look expressions, and keyframe decimation into one spec-compliant `VRMC_vrm_animation` 1.0 `.vrma` that reloads with both body and face intact. |
| 45 | Unified commands, MCP tools & clean UI parity (desktop & phone) | pending | `scene_get_pose`, extended `animation_retarget`, and upgraded `animation_export_vrma` MCP tools match clean, non-cluttered desktop & phone UI (Pose inspector modal/drawer + Retarget modal sections for Pose Tweaks, Trim/Loop/Optimize, and Merged Export). |
| 46 | End-to-end Phase 5 verification & `Blow A Kiss` automated fix-and-roundtrip test | pending | TypeScript + build pass with 0 errors; repeatable `npm run smoke:phase5` fixes `Blow A Kiss` via MCP (hand-to-mouth alignment, palm orientation, synced facial expressions, loop cleanup, decimation), exports merged `.vrma`, reloads it, verifies body + face playback & pose metrics, and desktop/phone light & dark visuals pass with 0 console errors. |


