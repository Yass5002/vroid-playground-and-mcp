# VRM Playground

An offline-first, phone-friendly Three.js test bench and debugger for **VRM 0.x and VRM 1.0** avatars. Humans (UI) and AI agents (MCP) drive the same versioned command layer, so anything one can do the other can do.

**Stack:** React 19 + TypeScript + Vite + Tailwind 4 + Zustand, imperative Three.js with `@pixiv/three-vrm` / `@pixiv/three-vrm-animation`, `vite-plugin-pwa` (Workbox), and a local Express/WebSocket bridge exposing MCP (`@modelcontextprotocol/sdk`, `zod`).

## What it does

- Load local `.vrm` files (or the optional cached sample) and inspect the model: metadata, expressions, spring bones, look-at, materials, lighting, debug metrics.
- Play animations from `.vrma`, `.glb`/`.gltf`, `.fbx` (pure-TS binary parser), or a JSON timeline; scrub, step, loop, crossfade, layer (normal/additive).
- Retarget foreign animation onto a VRM and export `.vrma`.
- Deterministic stepping of animation and spring bones via `time_control`.
- Pose telemetry (world-space bones, face landmarks, palm normals) and reference media overlays.
- Offline JSON look presets, IndexedDB model/animation libraries, PWA install.
- Full MCP control of an open browser tab (desktop or phone), including live screenshots.

## Quick start

```bash
npm install
npm run dev     # Vite + bridge on http://localhost:3000 (host 0.0.0.0)
```

- **Desktop:** open `http://localhost:3000/` (pairs automatically).
- **Phone (same Wi-Fi):** scan the QR code printed in the terminal (carries a one-time `?pair=<CODE>`), or open `http://<LAN-IP>:3000/`, tap **Pair**, and enter the 6-character code from the terminal.

Other scripts: `npm run build`, `npm run preview`, `npm run lint` (`tsc --noEmit`), `npm run mcp` (stdio MCP proxy).

## Architecture

```
AI client --MCP (HTTP /mcp or stdio)--> bridge (Node) --WebSocket /ws--> browser tab (engine)
UI actions -------------------------------------------> same command executor
```

The MCP server cannot live in the page: a Node bridge started by `npm run dev` relays MCP tool calls to whichever paired browser tab is open. Currently the bridge is local-only (loopback MCP endpoint, pairing code, trusted-origin checks, optional file-path allowlist).

| Path | Purpose |
| --- | --- |
| `src/core/` | Versioned Zod command schemas (`commands.ts`), `commandExecutor.ts`, store, WS client (`bridgeClient.ts`), JSON timeline (`jsonTimeline.ts`), VRMA encoder, IndexedDB libraries/sample cache, `retarget/` (FBX parser, rig profiles, IK, retarget engine, VRMA ingest/bake) |
| `src/engine/` | `VrmBenchEngine` (Three.js/VRM), `animationLoader.ts`, `lookParameters.ts`, `poseTelemetry.ts` |
| `src/ui/` | React shell: bottom sheet (phone) / sidebar (desktop), Model, Look, Animation, Settings tabs, retarget and pose modals |
| `server/` | `bridge.ts` (WS hub), `bridgePlugin.ts` (Vite middleware), `mcpServer.ts` (tool registry), `security.ts`, `mcp-stdio.ts` |
| `scripts/` | Smoke tests run against a live dev server |
| `fixtures/` | Sample motion data used by smoke scripts |

See [CONTEXT.md](CONTEXT.md) for design principles and [TASKS.md](TASKS.md) for the phase log. Agents: see [AGENTS.md](AGENTS.md).

## Connecting an AI Client (MCP)

### Where the server has to run

Right now, VRM Playground's MCP server is **local-only**:

- It must run on the **same computer as your AI client** (for example, your laptop or desktop running Claude Desktop, Cursor, Claude Code, or Gemini CLI) via `npm run dev`.
- Your browser tab can be open either on that same computer (`http://localhost:3000/`) **or on your phone on the same Wi-Fi** (via the terminal QR code). The local server bridges the AI on your computer to whichever browser tab is open.
- A remote or cloud-hosted AI service **cannot** reach `http://127.0.0.1:3000/mcp` on your machine yet — remote/cloud access is planned for a later phase.

Start the playground with `npm run dev` and open it on your PC or phone. The local bridge exposes both **localhost Streamable HTTP** and **stdio** MCP transports:

### Option 1: Localhost Streamable HTTP (recommended when supported)

Endpoint (loopback `127.0.0.1` only):

```
http://127.0.0.1:3000/mcp
```

Example MCP client config (Cursor, Claude Code, Gemini CLI, etc.):

```json
{
  "mcpServers": {
    "vrm-playground": {
      "url": "http://127.0.0.1:3000/mcp"
    }
  }
}
```

### Option 2: Standalone `npx` package (easiest local setup, full file access)

Run the standalone bridge + stdio MCP server directly without cloning:

```json
{
  "mcpServers": {
    "vrm-playground": {
      "command": "npx",
      "args": ["-y", "vrm-playground-mcp"]
    }
  }
}
```

Or run `npx -y vrm-playground-mcp --no-stdio` and open https://vroid.wtf.mom (or `http://localhost:3000`): the hosted page automatically detects the local bridge on `127.0.0.1:3000` and switches to local mode (full `file` paths, `outPath` exports, zero limits). Build the npm package locally with `npm run build:cli` (outputs `npm-pkg/`).

### Option 3: Local `stdio` from this repo (Claude Desktop, Cursor, Gemini CLI, etc.)

```json
{
  "mcpServers": {
    "vrm-playground": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "cwd": "/absolute/path/to/vrm-playground"
    }
  }
}
```

*(You can also run `npx tsx server/mcp-stdio.ts` directly. Set `VRM_BENCH_URL` if your dev server runs on a custom port.)*

### Available MCP Tools (Contract `1.0.0`)

Tools are grouped by area so AI calls map cleanly to the engine and UI:

`scene_list_clients`, `scene_get_state`, `scene_get_pose`, `scene_reset`, `model_load`, `model_unload`, `model_library`, `model_info`, `look_parameters`, `look_presets`, `camera_control`, `avatar_transform`, `animation_load`, `animation_unload`, `animation_list`, `animation_analyze`, `animation_retarget`, `animation_export_vrma`, `animation_control`, `time_control`, `reference_media`, `viewport_screenshot`.

Schemas live in `src/core/commands.ts`; tool registration in `server/mcpServer.ts`.

### JSON Timeline Format (AI-Friendly Animation Format)

Animations can be loaded as `.vrma`, `.glb`/`.gltf`, or `.json` timeline files (or passed inline via `animation_load` with `source: "json"`). Angles are Euler XYZ degrees on standard VRM humanoid bone names; missing or custom expressions are skipped gracefully with a warning.

```json
{
  "name": "WaveGreeting",
  "duration": 2.0,
  "loop": true,
  "bones": {
    "rightUpperArm": [
      { "t": 0.0, "rot": [0, 0, -55], "ease": "easeInOut" },
      { "t": 0.6, "rot": [-15, 0, 48], "ease": "easeInOut" },
      { "t": 2.0, "rot": [0, 0, -55] }
    ],
    "rightLowerArm": [
      { "t": 0.0, "rot": [0, 0, 0], "ease": "easeInOut" },
      { "t": 1.0, "rot": [0, 0, 85], "ease": "easeInOut" },
      { "t": 2.0, "rot": [0, 0, 0] }
    ]
  },
  "expressions": {
    "happy": [
      { "t": 0.0, "value": 0 },
      { "t": 0.6, "value": 0.85, "ease": "easeOut" },
      { "t": 2.0, "value": 0 }
    ]
  }
}
```

Supported `ease` values: `"linear"`, `"step"`, `"easeIn"`, `"easeOut"`, `"easeInOut"`. Optional `hipsPosition` keyframes (`{ "t": 0.0, "pos": [0, 0.05, 0], "ease": "easeInOut" }`, meters relative to rest hips) are also supported.

### Repeatable Smoke Tests

With `npm run dev` running and the page open in a browser:

```bash
npm run smoke:phase2
npm run smoke:phase3
```

### Optional Environment Variables

- `VRM_BENCH_TOKEN` — Set a custom pairing code instead of a freshly generated 6-character code on each server start.
- `VRM_BENCH_MODELS_DIR` — Restrict local `model_load` / `animation_load` (`source: "file"`) to files inside a specific directory.
- `VRM_BENCH_URL` — Override the local bridge URL used by `npm run mcp` (defaults to `http://127.0.0.1:3000`).

## Hosted deployment (Cloudflare Workers)

Runs fully hosted with no pairing and no accounts:

1. Open the site. If a local bridge is running on `127.0.0.1:3000`, the page connects to it automatically; otherwise it connects anonymously to a private 128-bit cloud session (kept in `localStorage`).
2. Click **Connect AI**. Choose **Cloud (anywhere)** for the remote `https://<domain>/mcp/<sessionId>` prompt, or **This device (full)** for the local `npx -y vrm-playground-mcp` prompt.
3. Paste the prompt into any MCP-capable agent, on any machine. It controls that tab only.

How it works: `worker/index.ts` serves `dist/` as static assets and routes `/ws` and `/mcp/<sessionId>` to one Durable Object per session (`worker/BridgeDO.ts`), the hosted equivalent of `server/bridge.ts`. The session id in the URL is the only secret, so treat the prompt as private. Clearing site data creates a new session (new URL).

Not available when hosted: tools that touch server-side file paths (`file` sources, `outPath`, local reference media). Use `url` sources, inline JSON animations, or load files in the page.

Deploy: set `routes` in `wrangler.jsonc`, then `npm run deploy` (needs Cloudflare auth). No secrets are required.

## Offline and PWA

- Three.js, three-vrm, UI and fonts (IBM Plex Sans/Mono) are bundled; no CDN dependencies. A service worker precaches the app after first load.
- Local `.vrm` files never leave your machine. **Try sample** downloads the configured sample VRM once and caches it in IndexedDB.
- Service workers and install need HTTPS (or `localhost`). For phone testing: `npx cloudflared tunnel --url http://localhost:3000`, `tailscale serve 3000`, or deploy `dist/` (`npm run build`) to a static HTTPS host.
- A plain static deploy (without the Worker) is viewer-only; it has no bridge, so no MCP.

## Status

Phases 1-4 and foreign animation import/retargeting/`.vrma` export are complete. Phase 5 (pose telemetry, time-windowed tweaks, loop cleanup, merged VRMA export) is in progress; see [TASKS.md](TASKS.md) for per-slice status.
