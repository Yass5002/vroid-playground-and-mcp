import { Check, Copy, X } from 'lucide-react';
import { useMemo, useState } from 'react';

export function buildAgentPrompt(mcpUrl: string): string {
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

interface Props {
  mcpUrl: string | null;
  onClose: () => void;
}

export function ConnectAiModal({ mcpUrl, onClose }: Props) {
  const [copied, setCopied] = useState(false);
  const prompt = useMemo(() => (mcpUrl ? buildAgentPrompt(mcpUrl) : ''), [mcpUrl]);

  const copy = async () => {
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Connect your AI agent"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-[560px] flex-col rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-4 dark:border-[#3d4347] dark:bg-[#2c3033]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">Connect your AI agent</h2>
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
        <p className="mt-1 text-xs text-[#5c625f] dark:text-[#989e9b]">
          Copy this into your agent (Claude Code, Gemini CLI, Cursor, ...). It works from any machine. Keep this page
          open; the link is private to this browser, so don't share it.
        </p>
        {mcpUrl ? (
          <>
            <textarea
              id="vrm-agent-prompt"
              readOnly
              value={prompt}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-3 min-h-[200px] flex-1 resize-none rounded-md border border-[#d4d7d1] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#1c1f1e] focus:border-[#1c6e69] focus:outline-none dark:border-[#43494d] dark:bg-[#232629] dark:text-[#ecefeb]"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-[#1c6e69] px-4 text-sm font-medium text-white transition-colors hover:bg-[#175c58] dark:bg-[#4b9e99] dark:text-[#121616] dark:hover:bg-[#5cb0ab]"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : 'Copy prompt'}
            </button>
          </>
        ) : (
          <p className="mt-4 text-sm text-[#5c625f] dark:text-[#989e9b]">Connecting to the bridge...</p>
        )}
      </div>
    </div>
  );
}
