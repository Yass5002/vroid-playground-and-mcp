# Phase 5 & Motion Polish Studio — Raw Mocap to HQ VRMA

Complete Phase 5 and unify raw `.vrma`, binary `.fbx`, and `.json` animations into a single non-destructive **Polish Studio** so humans and AI agents can diagnose, clean, ground, de-jitter, add natural hands and facial acting, fine-tune poses, and export production-ready `.vrma` files with full UI and MCP parity.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> **Confirmed Phase 1 Decisions**
> - **Import Behavior**: Keep imported mocap files untouched (raw) on load, paired with a reversible **one-click Auto-Polish** action driven by live clip diagnostics.
> - **Workspace Placement**: Keep the 4 main tabs (`Model`, `Look`, `Animation`, `Settings`) clutter-free; upgrade the existing clip **Polish / Retarget** panel accessible from the clip three-dots / right-click menu plus a **quick Polish button** on the active animation.
> - **Hands & Facial Acting**: Support **hand pose presets** (relaxed, open, fist, point, peace, pinch, plus per-window overrides), **deterministic auto-blink**, and **windowed facial expression tracks** that preview live and bake cleanly into exported `.vrma` files.

- **Default Verification Strategy**: Fast, dual-clip end-to-end verification testing both Mixamo `.fbx` (`Blow A Kiss`) and real video-mocap `.vrma` (GVHMR dance clip) for math invariants (facing yaw, sole clearance, spike suppression, loop seam, compression, round-trip reload) plus targeted desktop/phone light & dark visual checks.

---

## 1. Overview & Core Concept

- **What It Does**: Turns VRM Playground from a viewer + basic FBX retargeter into a complete **Raw Mocap → HQ `.vrma` Polish Workbench**. Any raw animation—whether exported from video-to-mocap tools like GVHMR/WHAM (`.vrma`), Mixamo (`.fbx`), or AI-authored `.json` timelines—enters one unified non-destructive pipeline where every cleanup, orientation, grounding, hand, facial, and pose-tweak pass can be inspected numerically, previewed live on any VRM 0.x or 1.0 avatar, toggled against raw input, and baked into a single lightweight `.vrma` binary.
- **Target Audience / Persona**: Creators capturing real human motion with frontier video-mocap or Mixamo libraries, and AI agents operating over MCP to transform noisy raw captures into studio-grade VRM animations without manual keyframe editing in Blender.
- **Key Value**: Humans/mocap handle creative choreography and human timing; the engine + AI agent handle the tedious technical cleanup (fixing 180° backwards orientation, eliminating 20–30 cm floating and upward drift, stripping 15–20° single-frame jitter spikes, replacing stiff paddle hands and deadpan faces, fixing limb clipping, closing loop seams, and compressing keyframes) in seconds rather than hours.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Fast Raw Inspection (Untouched on Import)**
   - User or AI drops/imports a `.vrma` or binary `.fbx` file. It plays immediately with zero popups and zero unrequested edits so the user always sees ground truth first.
2. **One-Tap Polish Entry & Instant Diagnostics**
   - From the active clip's **quick Polish button** (or any clip's three-dots / right-click menu → **Polish**), the non-blocking Polish Studio panel opens alongside the 3D viewport (desktop right-aligned floating panel; mobile bottom sheet drawer).
   - Opening the panel immediately displays a crisp, unboxed **Clip Diagnostics** strip computed in milliseconds: facing direction (e.g., `Facing 180° back`), floor clearance & drift (e.g., `+25cm float · +3.7cm drift`), peak jitter spikes (`19.1°/f · 6 spikes`), loop gap, and missing tracks (`No fingers · No face`).
3. **One-Click Auto-Polish + Instant Raw A/B Compare**
   - Tapping **Auto-Polish** applies a safe, targeted non-destructive preset derived directly from the clip's diagnostics (corrects backwards yaw, grounds feet & removes drift, clamps outlier spikes with light adaptive smoothing, applies natural relaxed hands if finger tracks are absent, adds subtle auto-blink if expressions are absent, and enables keyframe optimization).
   - A quiet **Raw / Polished** segmented toggle in the panel header lets the user compare untouched vs. polished motion live on the viewport without losing any settings; **Reset** restores defaults cleanly at any time.
4. **Precision Fine-Tuning (Accordion Sections)**
   - **Orientation & Grounding**: Root yaw quick buttons (`0°`, `±90°`, `180°`) + fine slider, Center X/Z to origin, In-place lock, Ground mode (`Off` / `Clamp` / `Ground to floor`) with drift removal and anti-skate foot lock, Hips scale (`Auto` / `Manual`), T-pose align, and Spine fold.
   - **Motion Cleanup (Denoise & Spikes)**: Spike clamp threshold (`°/frame`), adaptive quaternion smoothing slider (One-Euro / velocity-aware so snappy dance beats stay sharp while slow tremor vanishes), and root translation smoothing.
   - **Hands & Facial Acting**: Left/Right hand pose presets (`Original`, `Relaxed`, `Open`, `Fist`, `Point`, `Peace`, `Pinch`) with curl strength and optional time-windowed hand pose switches; deterministic Auto-Blink toggle (interval & duration) plus windowed facial expression tracks (`happy`, `relaxed`, `blink`, `ou`, etc.) with start/end/fade controls and live preview.
   - **Pose Tweaks, Trim, Loop & Optimize**: Existing smooth time-windowed bone Euler deltas (with `Add at current time`), non-destructive trim in/out, loop-seam crossfade, error-bounded keyframe decimation with live compression stats (`raw → optimized`), limb roll offsets, and bone mapping overrides (shown only for foreign rigs like `.fbx`).
   - **Pose Inspector**: One-tap crosshair button opens the companion **Pose Telemetry** inspector (hand-to-mouth vectors, palm facing, foot sole clearance, torso/hip clearance hints, active expressions, world bones).
5. **Single-File Merged HQ `.vrma` Export**
   - Clicking **Export `.vrma`** bakes the polished body skeleton, grounding, denoise, pose tweaks, hand synthesis, auto-blink & facial expression tracks, active layered clips, optional Look expressions, loop blend, and keyframe optimization into one spec-compliant `VRMC_vrm_animation` 1.0 binary that reloads identically on any VRM 0.x or 1.0 model.

### Visual Identity & Theme

- **Aesthetic Direction**: Strictly preserves VRM Playground's calm, flat **precision studio** identity—no gradients, no glow, no neon, no purple, and zero decorative clutter.
- **Color Palette & Mood (60-30-10)**:
  - *Light Mode (Default)*: `#EBECE9` neutral viewport canvas, `#F7F8F6` structural panel surfaces, `#CFD3CD` / `#DCDF DA` hairline 1px borders, `#1C1F1E` primary ink, `#5C625F` secondary ink, `#1C6E69` quiet slate-teal accent concentrated strictly on primary actions (Auto-Polish, Export `.vrma`, active tabs, changed markers).
  - *Dark Mode*: `#242729` soft-charcoal canvas, `#2C3033` / `#272B2E` surfaces (never pure black), `#3D4347` hairline borders, `#ECEFEB` ink, `#52AAA5` / `#3A8F8A` accent, `#E3827A` semantic alert ink paired with explicit text labels (never color alone).
- **Typography & Hierarchy**: Bundled `IBM Plex Sans` for concise everyday prose labels and `IBM Plex Mono` with strict `tabular-nums` for every measurement (cm, mm, degrees, seconds, frame spikes, keyframe counts).
- **Zero-Pill & Spatial Discipline**: Diagnostics, bone counts, and metrics render as clean unboxed inline typography separated by `·`—never pill badge clusters. Single-level surface elevation, generous container padding, no nested cards-within-cards, and all interactive controls strictly `>= 44px` on mobile with full single-line legibility.
- **Viewport Presence**: Desktop Polish panel docks cleanly to the right edge without covering the centered avatar; mobile Polish panel uses the responsive bottom drawer with safe-area padding so the user can inspect changes live.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Convert `.vrma` into the Unified `SourceMotion` IR on Import**
  - *Chosen Approach*: Parse imported `.vrma` clips directly into canonical `SourceMotion` tracks (storing native quaternion tracks, hips translation, rest bone hierarchy, and existing expression tracks) alongside the original bytes. When `RetargetConfig` is at default/raw bypass, playback uses the untouched original tracks with zero drift; the moment any Polish control or Auto-Polish is enabled, the clip evaluates live through the full non-destructive pipeline.
  - *Why*: Eliminates the current `.fbx`-only bottleneck so GVHMR, WHAM, VRoid, and previously exported `.vrma` clips all share one engine, one UI, one IndexedDB persistence schema, and one MCP toolset.
  - *Alternatives Considered*: Building a separate post-processor just for `.vrma`—rejected because it would duplicate pose tweaks, trimming, loop blending, decimation, UI state, and MCP commands.

- **Decision 2: True Avatar-Aware Grounding + Linear Drift Removal + Anti-Skate**
  - *Chosen Approach*: Upgrade grounding from one-way floor clamp (lift-only) to a 3-mode system (`off` | `clamp` | `ground`) using the active VRM's measured rest sole baseline (`leftFoot`/`rightFoot`/`leftToes`/`rightToes` offsets to lowest mesh vertex). In `ground` mode: compute per-frame minimum sole height across the clip, estimate floor contact envelope (low-percentile stance points across start/middle/end) to strip both static height error (e.g., `+25cm`) and slow vertical drift (e.g., `+3.7cm`) without flattening real jumps, then gently clamp residual penetrations and damp horizontal foot skate during planted stance windows.
  - *Why*: Video-mocap models routinely output a constant vertical offset *and* gradual drift over 10–30 second clips; lift-only floor clamping cannot lower floating characters, and naive per-frame snapping destroys jumps.
  - *Alternatives Considered*: Full 2-bone analytical leg IK foot locking—deferred as an optional future enhancement because root-offset grounding + stance-window horizontal stabilization solves 95% of floating/drift/skate cleanly in O(N) time with zero knee-flip artifacts across wildly different VRM leg proportions.

- **Decision 3: Two-Stage Quaternion Denoise (Spike Clamp + Velocity-Adaptive One-Euro Filter)**
  - *Chosen Approach*: First pass detects isolated single-frame angular velocity outliers (`> threshold °/frame` where neighbors `f-1` and `f+1` agree much more closely than `f` does) and replaces spikes via neighbor SLERP. Second pass applies a zero-phase forward-backward One-Euro / adaptive SLERP filter in quaternion space (preserving hemisphere continuity), tuned so slow micro-tremor is heavily damped while fast intentional dance hits stay crisp.
  - *Why*: Pure Gaussian/box blur smears energetic dance choreography and introduces phase lag; spike clamping + zero-phase velocity-adaptive filtering kills `17–19°/frame` monocular glitches while keeping beats locked on time.

- **Decision 4: Deterministic Procedural Hands & Windowed Facial Acting**
  - *Chosen Approach*: Encode hand presets as canonical VRM normalized finger bone Euler definitions (thumb metacarpal/proximal/distal + index/middle/ring/little proximal/intermediate/distal) scaled by a `strength` multiplier (`0..1`), applied either to missing finger tracks or as an explicit override, plus optional smooth time-windowed hand switches. Encode facial acting as deterministic seeded auto-blink (e.g. smooth 0.14s blink every ~3.4s with slight deterministic variation) plus an array of windowed expression tracks (`expressionName`, `peakWeight`, `startSec`, `endSec`, `fadeInSec`, `fadeOutSec`, `ease`). Both evaluate live during playback AND bake directly into exported `.vrma` binaries.
  - *Why*: SMPL/GVHMR outputs 22 body bones with zero fingers and zero face; deterministic synthesis makes every frame reproducible across stepping, scrubbing, MCP inspection, and `.vrma` export.

- **Decision 5: Math-First Agent Diagnostics + Batch Pose Probing**
  - *Chosen Approach*: Add `animation_analyze` (whole-clip math report + recommended Auto-Polish patch in `< 50ms`) and upgrade `scene_get_pose` to support batch `timesSec[]` inspection + hand-to-body proximity metrics.
  - *Why*: Lets an AI agent diagnose facing flip, float height, drift, top jitter spikes, missing hands/face, and loop seam in **one** MCP call, apply fixes deterministically, verify numerically across key timestamps in **one** batch call, and spend only 2–4 `viewport_screenshot` calls on visual sign-off.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                     Two Equal Doors (Shared Command Layer)                   │
│  ┌──────────────────────────────┐        ┌────────────────────────────────┐  │
│  │  Human UI (Desktop & Phone)  │        │  Local MCP Server (HTTP/stdio) │  │
│  │  • Quick Polish btn + Menu   │        │  • animation_analyze           │  │
│  │  • Polish Studio Drawer      │        │  • animation_retarget (get/set │  │
│  │    - Diagnostics + Auto-Fix  │        │    /autoPolish/reset)          │  │
│  │    - Raw/Polished A/B toggle │        │  • scene_get_pose (single or   │  │
│  │    - Orientation & Grounding │        │    batch timesSec[])           │  │
│  │    - Denoise & Spike Filter  │        │  • animation_export_vrma       │  │
│  │    - Hands & Facial Acting   │        │  • viewport_screenshot         │  │
│  │    - Tweaks / Trim / Loop    │        └───────────────┬────────────────┘  │
│  │  • Pose Telemetry Inspector  │                        │                   │
│  └──────────────┬───────────────┘                        │                   │
│                 └───────────────────┬────────────────────┘                   │
│                                     ▼                                        │
│                   Zod-Validated Command Contract & Executor                  │
└─────────────────────────────────────┬────────────────────────────────────────┘
                                      ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                   Unified Non-Destructive Motion Pipeline                    │
│                                                                              │
│  [.fbx Binary] ──► FBX Parser ──┐                                            │
│  [.vrma File]  ──► VRMA Ingest ─┼─► SourceMotion IR (immutable + persisted)  │
│                                 │         │                                  │
│                                 ▼         ▼                                  │
│                    Clip Diagnostics Engine (Analyze)                         │
│         [facing · sole float/drift · foot skate · jitter spikes · loop]      │
│                                 │                                            │
│                                 ▼                                            │
│            Ordered Non-Destructive Evaluation Stack (RetargetConfig)         │
│    1. Rig Map / T-Pose Align / Spine Fold (foreign rigs)                     │
│    2. Root Orientation (Yaw deg) & Origin Centering / In-Place               │
│    3. Quaternion Spike Clamp & Velocity-Adaptive One-Euro Denoise            │
│    4. Avatar-Aware Grounding (Off / Clamp / Ground + Drift + Anti-Skate)     │
│    5. Trim [start, end] → Time-Windowed Pose Tweaks                          │
│    6. Hand/Finger Preset Synthesis & Windowed Hand Overrides                 │
│    7. Auto-Blink & Windowed Facial Expression Tracks                         │
│    8. Loop-Seam Crossfade → Optional Error-Bounded Keyframe Decimation       │
│                                 │                                            │
│               ┌─────────────────┴──────────────────┐                         │
│               ▼                                    ▼                         │
│     Live Three.js VRM Engine             Merged VRMA 1.0 Binary Baker        │
│  • VRMAnimation + ExpressionClip       • Base + Polish + Layers + Look Exprs │
│  • Spatial Pose Telemetry & Sole Ref   • Spec-compliant .vrma + compression  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **`SourceMotion` (Extended Format-Agnostic IR)**:
  - Adds `'vrma'` format support with optional direct normalized quaternion tracks (bypassing Euler conversion for lossless `.vrma` ingestion) and preserved source expression tracks (`Record<string, { times, values }>`).
  - Stored alongside original raw bytes in IndexedDB so clips persist offline across reloads with full non-destructive editability.
- **`RetargetConfig` (Backwards-Compatible v1 Extension)**:
  - Preserves all existing fields (`boneMapOverrides`, `hipsScaleMode`, `hipsScale`, `inPlace`, `floorClamp`, `autoTPoseAlign`, `spineFoldMode`, `limbRollOffsetsDeg`, `poseTweaks`, `cleanup`) and adds normalized, optional defaults:
    - `bypassRaw`: boolean (temporary A/B preview of untouched source without clearing config).
    - `rootYawDeg`: number (`-180..180`, default `0`) and `centerOriginXZ`: boolean (default `false`).
    - `grounding`: `{ mode: 'off' | 'clamp' | 'ground', removeDrift: boolean, footOffsetMm: number, antiSkate: number (0..1) }` (seamlessly synchronized with legacy `floorClamp` boolean).
    - `denoise`: `{ enabled: boolean, spikeThresholdDeg: number, smoothStrength: number (0..1), hipsSmoothStrength: number (0..1) }`.
    - `hands`: `{ leftPreset: HandPresetId, rightPreset: HandPresetId, strength: number (0..1), overrideExisting: boolean, windows: HandPoseWindow[] }`.
    - `face`: `{ autoBlink: boolean, blinkIntervalSec: number, blinkDurationSec: number, expressions: ExpressionTrackWindow[] }`.
- **`ClipDiagnosticsReport`**:
  - Structured JSON output from `animation.analyze`: facing angle & `isBackwards`, min/median/max sole clearance (meters), floating frame ratio, sinking frame ratio, vertical drift (meters), foot-skate score, per-bone peak angular speed & spike list (`bone`, `timeSec`, `degPerFrame`), loop seam delta (`maxBoneAngleDeg`, `hipsGapM`), `hasFingers`, `hasExpressions`, issue summary items, and a ready-to-apply `recommendedPatch` (`Partial<RetargetConfig>`).
- **Offline Storage**: Existing IndexedDB animation records already persist `retargetConfig` per clip; normalizing older records transparently fills new Polish fields with safe no-op defaults so previously saved libraries keep working untouched.

### Interactive Component & State Mapping

- **Animation Tab Quick Entry**: Active editable clip row (and clip context menu) exposes a single-tap **Polish** action opening the upgraded Polish Studio panel; clips with active polish edits show a subtle unboxed indicator (`Polished`) and support live re-evaluation as the user scrubs the docked desktop timeline or mobile scrubber.
- **Polish Studio Panel**:
  - Header: clip name, compact stats (`format · bones · duration`), **Raw / Polished** toggle, **Auto-Polish** button, **Pose** inspector toggle, **Reset** (visible only when modified), **Export `.vrma`** CTA, and **Close**.
  - Diagnostics Strip: shows live issue counts/measurements computed via `animation.analyze` (updates automatically as settings change so the user watches `+25cm float` drop to `0mm` and `180° back` turn to `0° front` in real time).
  - Collapsible Accordion Sections: `Orientation & Grounding`, `Denoise & Spikes`, `Hands & Face`, `Pose Tweaks`, `Trim, Loop & Optimize`, `Limb Roll`, and `Bone Mapping` (hidden for native `.vrma` clips where humanoid mapping is already canonical).
  - Every slider, toggle, preset selector, and add/remove window handler dispatches through `animation.retargetSet` (debounced only where needed for high-frequency dragging, immediate for toggles/buttons) so UI state, engine playback, IndexedDB persistence, and MCP `scene_get_state` stay 100% synchronized.
- **Pose Telemetry Inspector**: Adds hand-to-body/hip clearance readout and supports clicking Refresh or scrubbing live; mirrors `scene_get_pose` (single or batch timestamps).
- **Error Handling & Recovery**: All commands validate strictly with Zod, return structured error codes/hints on invalid ranges or unsupported clips, and keep the last valid animation playing if an edit fails.

### Key Sequences & Verification Plan

1. **AI Agent Polish Loop (Fast Path)**:
   - `animation_load` (raw `.vrma` or `.fbx`) → `animation_analyze` (1 call, gets full math diagnostics + recommended patch) → `animation_retarget` (`action: "autoPolish"` or targeted `set`) → `scene_get_pose` (1 batch call across key timestamps to verify `soleClearance ≈ 0mm`, facing front, hand-to-mouth accuracy, active expressions) → 2–3 `viewport_screenshot` calls for visual sign-off → `animation_export_vrma` (merged HQ `.vrma` written to disk) → reload exported `.vrma` to confirm round-trip fidelity.
2. **Automated Smoke & Visual Verification**:
   - Upgrade `npm run smoke:phase5` to run fast, deterministic end-to-end checks on **both**:
     - `Blow A Kiss.fbx`: pose telemetry, hand-to-mouth tweak, windowed kiss expressions, loop blend, keyframe decimation, merged `.vrma` export + reload.
     - GVHMR `clip.vrma`: `animation_analyze` detects 180° backwards facing, ~25cm float + drift, >15°/frame spikes, and missing fingers/face → Auto-Polish fixes all five → re-analyze proves front facing (`<15°`), grounded sole clearance (`±1.5cm`), spike elimination, 30 synthesized finger tracks, and auto-blink/expression tracks → merged HQ `.vrma` export + round-trip reload.
   - Visually verify desktop and phone (`390×844`) in light and dark modes with zero console errors.
