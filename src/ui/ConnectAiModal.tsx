import { Check, Cloud, Copy, Laptop, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

export function buildCloudAgentPrompt(mcpUrl: string): string {
  return `You can control my open VRM Playground browser tab through an MCP server.

MCP server (Streamable HTTP, no auth headers; the URL itself is private):
${mcpUrl}

Setup (pick what your client supports):
- Claude Code:  claude mcp add --transport http vrm-playground ${mcpUrl}
- Gemini CLI:   gemini mcp add --transport http vrm-playground ${mcpUrl}
- Config JSON:  { "mcpServers": { "vrm-playground": { "url": "${mcpUrl}" } } }
- stdio-only clients: npx -y mcp-remote ${mcpUrl}

How to use it:
1. Call scene_list_clients first. You should see my tab; if clients is empty, tell me to keep the VRM Playground page open.
2. Call scene_get_state to see what is loaded. If no model is loaded, ask me to load a .vrm in the page, or use model_load with source "sample" or source "url" (an https link to a .vrm).
3. Control the scene: camera_control, avatar_transform, look_parameters (expressions, spring bones, look-at, materials, lighting), look_presets, time_control (pause/resume/deterministic step).
4. Animations: animation_load (source "url" for .vrma/.glb/.gltf/.fbx, or inline JSON timeline with source "json"), animation_control (play, pause, scrub, step, configure, crossfade, layer), animation_retarget, animation_analyze, animation_export_vrma (returns base64).
5. Inspect: model_info, scene_get_pose (world-space bones, face landmarks, palm normals), viewport_screenshot (live image of my tab). Take screenshots to verify your changes.
6. Reply with what you changed and what you saw. Tool results are JSON with ok, data, or error {code, message, hint}; read the hint if a call fails.

Limits on this hosted server: it has no filesystem, so source "file" paths, outPath and local reference media files do not work. Use url sources or ask me to load files in the page. The tab must stay open and visible; background tabs may time out.`;
}

export function buildLocalAgentPrompt(): string {
  return `You can control my open VRM Playground browser tab on this computer with full local file access.

MCP server (stdio via npx, or local Streamable HTTP at http://127.0.0.1:3000/mcp):
- Config JSON:  { "mcpServers": { "vrm-playground": { "command": "npx", "args": ["-y", "vrm-playground-mcp"] } } }
- Claude Code:  claude mcp add vrm-playground -- npx -y vrm-playground-mcp
- Gemini CLI:   gemini mcp add vrm-playground npx -y vrm-playground-mcp
- Or HTTP (when bridge is already running): http://127.0.0.1:3000/mcp

How to use it:
1. Call scene_list_clients first. You should see my open browser tab.
2. Call scene_get_state to see what is loaded. You can load local files directly with model_load ({ source: "file", path: "..." }), animation_load ({ source: "file", path: "..." }), and reference_media ({ action: "load", source: "file", path: "..." }).
3. Control the scene: camera_control, avatar_transform, look_parameters (expressions, spring bones, look-at, materials, lighting), look_presets, time_control (pause/resume/deterministic step).
4. Animations & export: animation_control (play, pause, scrub, step, configure, crossfade, layer), animation_retarget, animation_analyze, animation_export_vrma (supports outPath to write .vrma directly to disk).
5. Inspect: model_info, scene_get_pose (world-space bones, face landmarks, palm normals), viewport_screenshot (live image of my tab). Take screenshots to verify your changes.
6. Reply with what you changed and what you saw. Tool results are JSON with ok, data, or error {code, message, hint}; read the hint if a call fails.`;
}

interface Props {
  mcpUrl: string | null;
  bridgeMode: 'local' | 'cloud' | null;
  localBridgeAvailable: boolean;
  onRecheckLocal: () => Promise<boolean>;
  onClose: () => void;
}

export function ConnectAiModal({
  mcpUrl,
  bridgeMode,
  localBridgeAvailable,
  onRecheckLocal,
  onClose,
}: Props) {
  const [tab, setTab] = useState<'local' | 'cloud'>(() =>
    bridgeMode === 'local' || localBridgeAvailable ? 'local' : 'cloud',
  );
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (bridgeMode === 'local' || localBridgeAvailable) {
      setTab('local');
    }
  }, [bridgeMode, localBridgeAvailable]);

  const prompt = useMemo(() => {
    if (tab === 'local') return buildLocalAgentPrompt();
    return mcpUrl && bridgeMode === 'cloud' ? buildCloudAgentPrompt(mcpUrl) : '';
  }, [tab, mcpUrl, bridgeMode]);

  const copy = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      const el = document.getElementById('vrm-agent-prompt') as HTMLTextAreaElement | null;
      el?.select();
      document.execCommand('copy');
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await onRecheckLocal();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Connect your AI agent"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[580px] flex-col rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-4 dark:border-[#3d4347] dark:bg-[#2c3033]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
            Connect your AI agent
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            className="-mr-1.5 flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] dark:text-[#989e9b] dark:hover:bg-[#353a3e]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-md border border-[#d4d7d1] bg-[#ebece9] p-1 dark:border-[#3d4347] dark:bg-[#232629]">
          <button
            type="button"
            onClick={() => {
              setTab('cloud');
              setCopied(false);
            }}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
              tab === 'cloud'
                ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-xs dark:bg-[#2c3033] dark:text-[#ecefeb]'
                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>Cloud (anywhere)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('local');
              setCopied(false);
            }}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
              tab === 'local'
                ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-xs dark:bg-[#2c3033] dark:text-[#ecefeb]'
                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
            }`}
          >
            <Laptop className="h-3.5 w-3.5" />
            <span>This device (full)</span>
            {localBridgeAvailable ? (
              <span className="h-2 w-2 rounded-full bg-[#1c6e69] dark:bg-[#52aaa5]" title="Local bridge detected" />
            ) : null}
          </button>
        </div>

        {/* Mode status & summary */}
        {tab === 'cloud' ? (
          <div className="mt-2.5 rounded-md border border-[#d4d7d1] bg-white px-3 py-2 text-xs text-[#5c625f] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#989e9b]">
            <div className="font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
              Agent can be on any machine (VPS, phone, another PC)
            </div>
            <div className="mt-0.5">
              No local file paths (use URLs or load files in the page). Keep this tab open; the URL is private to this browser.
            </div>
          </div>
        ) : (
          <div className="mt-2.5 flex items-start justify-between gap-3 rounded-md border border-[#d4d7d1] bg-white px-3 py-2 text-xs text-[#5c625f] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#989e9b]">
            <div>
              <div className="flex items-center gap-1.5 font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    localBridgeAvailable ? 'bg-[#1c6e69] dark:bg-[#52aaa5]' : 'bg-[#989e9b]'
                  }`}
                />
                {localBridgeAvailable
                  ? 'Local bridge detected (127.0.0.1:3000)'
                  : 'Local helper not running yet'}
              </div>
              <div className="mt-0.5">
                Agent and browser on this computer: local <code className="font-mono">file</code> paths, <code className="font-mono">outPath</code> exports, zero limits.
                {!localBridgeAvailable ? (
                  <>
                    {' '}Start it anytime with <code className="font-mono text-[#1c1f1e] dark:text-[#ecefeb]">npx -y vrm-playground-mcp --no-stdio</code> or let your agent run it via stdio.
                  </>
                ) : null}
              </div>
            </div>
            {!localBridgeAvailable ? (
              <button
                type="button"
                onClick={() => void handleRecheck()}
                disabled={checking}
                className="flex min-h-[34px] shrink-0 items-center gap-1 rounded border border-[#d4d7d1] px-2.5 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] disabled:opacity-50 dark:border-[#43494d] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
              >
                <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
                Re-check
              </button>
            ) : null}
          </div>
        )}

        {prompt ? (
          <>
            <textarea
              id="vrm-agent-prompt"
              readOnly
              value={prompt}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2.5 min-h-[210px] flex-1 resize-none rounded-md border border-[#d4d7d1] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#1c1f1e] focus:border-[#1c6e69] focus:outline-none dark:border-[#43494d] dark:bg-[#232629] dark:text-[#ecefeb]"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-[#1c6e69] px-4 text-sm font-medium text-white transition-colors hover:bg-[#175c58] dark:bg-[#4b9e99] dark:text-[#121616] dark:hover:bg-[#5cb0ab]"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : `Copy ${tab === 'local' ? 'local' : 'cloud'} prompt`}
            </button>
          </>
        ) : (
          <p className="mt-4 text-sm text-[#5c625f] dark:text-[#989e9b]">
            {tab === 'cloud' && bridgeMode === 'local'
              ? 'Currently connected to the local bridge. Open in a private/remote tab or stop the local bridge to use a cloud session.'
              : 'Connecting to the bridge...'}
          </p>
        )}
      </div>
    </div>
  );
}
