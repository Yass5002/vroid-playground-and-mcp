import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { maskMcpUrl } from '../../core';
import { BenchStateService } from '../services/bench-state.service';
import { BenchWorkbenchService } from '../services/bench-workbench.service';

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
3. Control the scene: camera_control (presets: "front" | "side" | "top" | "perspective" | "face", plus projection "orthographic" | "perspective"), avatar_transform, scene_object (add/place/attach/animate/replace/remove imported 3D models like .glb/.gltf/.obj/.fbx/.stl/.ply or 2D stage media, dynamic bone ownership handoffs, Reverse-IK bindings, and .vrmscene.json export/import), model_wardrobe (list/show/hide/solo/undo/focus mesh groups, materials, or pieces; save or export a stripped .vrm; extract selected or visible garments as rigged .glb), look_parameters (wardrobe, expressions, spring bones, look-at, materials, lighting), look_presets, time_control (pause/resume/deterministic step).
4. Animations & posing: animation_load (source "url" for .vrma/.glb/.gltf/.fbx, or inline JSON timeline with source "json"), animation_control (play, pause, scrub, step, configure, crossfade, layer), animation_retarget (autoCleanup { enabled, loopMode, cases } for the 9-case non-destructive cleanup pipeline & report, bypassRaw Raw/Cleaned toggle, grounding, denoise, footPins, handTargets, poseKeyframes, poseKeyframeMode, poseSequence, hands, face), pose_sculpt (PBIK Sculpt Studio & one-shot Animation Composer: use action="sequence" with space="rig" for avatar-proportional coordinates or semantic object anchors like effectors.hips.anchor="chair-1:seat" and effectors.rightHand.anchor="mug-1:grip"; defaults to C1 cubic quaternion splines, hierarchical follow-through overlapSec=0.06, living breathing=0.35, autoFootPins=true, autoBlink & seamless loop; check rigMetrics from scene_get_state or pose_sculpt get), animation_analyze, animation_export_vrma (returns base64).
5. Inspect & reference: reference_media (attach/configure timeline-synced Split/PiP/Ghost video or pose image), model_info, model_health (diagnose floor contact, origin offset, scale, rig completeness, preview fixes, export or save a patched .vrm copy), scene_get_pose (world-space bones with canonical markerId numbers matching the screenshot markers, canonical local rotations, face landmarks, palm normals, floor clearance), viewport_screenshot (self-describing live image with baked HUD, scale bar, numbered bone markers, height ruler, measurements, and pass option: "beauty" | "wireframe" | "normals" | "skeleton" | "clearance"). Take screenshots to verify your changes.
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
3. Control the scene: camera_control (presets: "front" | "side" | "top" | "perspective" | "face", plus projection "orthographic" | "perspective"), avatar_transform, scene_object (add/place/attach/animate/replace/remove local filePath or URL 3D models like .glb/.gltf/.obj/.fbx/.stl/.ply or 2D stage media, dynamic bone ownership handoffs, Reverse-IK bindings, and .vrmscene.json export/import), model_wardrobe (list/show/hide/solo/undo/focus mesh groups, materials, or pieces; save or export a stripped .vrm; extract selected or visible garments as rigged .glb — supports outPath), look_parameters (wardrobe, expressions, spring bones, look-at, materials, lighting), look_presets, time_control (pause/resume/deterministic step).
4. Animations, posing & export: animation_control (play, pause, scrub, step, configure, crossfade, layer), animation_retarget (autoCleanup { enabled, loopMode, cases } for the 9-case non-destructive cleanup pipeline & report, bypassRaw Raw/Cleaned toggle, grounding, denoise, footPins, handTargets, poseKeyframes, poseKeyframeMode, poseSequence, hands, face), pose_sculpt (PBIK Sculpt Studio & one-shot Animation Composer: use action="sequence" with space="rig" for avatar-proportional coordinates or semantic object anchors like effectors.hips.anchor="chair-1:seat" and effectors.rightHand.anchor="mug-1:grip"; defaults to C1 cubic quaternion splines, hierarchical follow-through overlapSec=0.06, living breathing=0.35, autoFootPins=true, autoBlink & seamless loop; check rigMetrics from scene_get_state or pose_sculpt get), animation_analyze, animation_export_vrma (supports outPath to write .vrma directly to disk).
5. Inspect & reference: reference_media (Split/PiP/Ghost video or pose image synced to timeline), model_info, model_health (diagnose floor contact, origin offset, scale, rig completeness, preview fixes, export or save a patched .vrm copy), scene_get_pose (world-space bones with canonical markerId numbers matching the screenshot markers, canonical local rotations, face landmarks, palm normals, floor clearance), viewport_screenshot (self-describing live image with baked HUD, scale bar, numbered bone markers, height ruler, measurements, and pass option: "beauty" | "wireframe" | "normals" | "skeleton" | "clearance"). Take screenshots to verify your changes.
6. Reply with what you changed and what you saw. Tool results are JSON with ok, data, or error {code, message, hint}; read the hint if a call fails.`;
}

@Component({
  selector: 'vrm-connect-ai-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
    }

    .ca-shell {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
      width: 100%;
      overflow: hidden;
    }

    .ca-body {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 14px 18px;
      overflow-y: auto;
    }

    @media (max-width: 440px) {
      .ca-body {
        padding: 12px 14px 16px;
        gap: 10px;
      }
      .ca-seg-btn {
        font-size: 11px;
        padding: 0 6px;
        gap: 4px;
      }
    }

    .ca-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
      background: var(--v4-text-secondary);
    }

    .ca-dot--live {
      background: var(--color-markdown-alert-tip);
    }

    .ca-url-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--v4-border-subtle);
    }

    .ca-url-code {
      flex: 1 1 200px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 7px 10px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      font-family: var(--font-family-mono);
      font-size: 11px;
      color: var(--v4-text-primary);
    }

    .ca-prompt {
      min-height: clamp(84px, 24dvh, 180px);
      flex: 1 1 auto;
      width: 100%;
      resize: none;
      padding: 12px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-mono);
      font-size: 11px;
      line-height: 1.55;
      outline: none;
    }

    .ca-prompt:focus {
      border-color: var(--v4-composer-focus-ring);
    }

    .ca-spin {
      animation: caSpin 900ms linear infinite;
    }

    @keyframes caSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `,
  template: `
    <div class="ais-dlg ca-shell">
      <div class="ais-dlg__header">
            <h2 class="ais-dlg__title">Connect your AI agent</h2>
            <button type="button" class="ais-icon-btn" aria-label="Close" title="Close" (click)="close()">
              <span class="material-symbols-outlined icon-md">close</span>
            </button>
          </div>

          <div class="ca-body ais-scroll">
            <div class="ais-segmented ais-segmented--full">
              <button
                type="button"
                class="ais-segmented__btn ca-seg-btn"
                [class.ais-segmented__btn--active]="tab() === 'cloud'"
                (click)="setTab('cloud')"
              >
                <span class="material-symbols-outlined icon-sm">cloud</span>
                <span class="truncate">Cloud (anywhere)</span>
              </button>
              <button
                type="button"
                class="ais-segmented__btn ca-seg-btn"
                [class.ais-segmented__btn--active]="tab() === 'local'"
                (click)="setTab('local')"
              >
                <span class="material-symbols-outlined icon-sm">laptop_mac</span>
                <span class="truncate">This device (full)</span>
                @if (state.localBridgeAvailable()) {
                  <span class="ca-dot ca-dot--live" title="Local bridge detected"></span>
                }
              </button>
            </div>

            @if (tab() === 'cloud') {
              <div class="ais-card ais-card--padded" style="font-size: 12px; color: var(--v4-text-secondary)">
                <div style="font-weight: 500; color: var(--v4-text-primary)">
                  Agent can be on any machine (VPS, phone, another PC)
                </div>
                <div style="margin-top: 4px; line-height: 1.5">
                  No local file paths (use URLs or load files in the page). Keep this tab open; the
                  session URL is masked by default to protect your private endpoint.
                </div>

                @if (activeCloudUrl(); as cloudUrl) {
                  <div class="ca-url-row">
                    <code class="ca-url-code" [title]="revealed() ? cloudUrl : 'Private session URL (masked)'">
                      {{ revealed() ? cloudUrl : maskedCloudUrl() }}
                    </code>
                    <button
                      type="button"
                      class="ais-btn ais-btn--xs ais-btn--outlined"
                      [attr.aria-label]="revealed() ? 'Hide session URL' : 'Reveal session URL'"
                      (click)="revealed.set(!revealed())"
                    >
                      <span class="material-symbols-outlined icon-sm">{{ revealed() ? 'visibility_off' : 'visibility' }}</span>
                      <span>{{ revealed() ? 'Hide' : 'Reveal' }}</span>
                    </button>
                    <button
                      type="button"
                      class="ais-btn ais-btn--xs ais-btn--outlined"
                      aria-label="Copy session URL"
                      title="Copy full session URL"
                      (click)="copyUrl()"
                    >
                      <span class="material-symbols-outlined icon-sm">{{ copiedUrl() ? 'check' : 'content_copy' }}</span>
                      <span>{{ copiedUrl() ? 'Copied' : 'URL' }}</span>
                    </button>
                    <button
                      type="button"
                      class="ais-btn ais-btn--xs ais-btn--outlined"
                      [disabled]="regenerating()"
                      aria-label="Regenerate session URL"
                      title="Rotate private session ID (invalidates old URL)"
                      (click)="handleRegenerate()"
                    >
                      <span class="material-symbols-outlined icon-sm" [class.ca-spin]="regenerating()">refresh</span>
                      <span>Regenerate</span>
                    </button>
                  </div>
                }
              </div>
            } @else {
              <div class="ais-card ais-card--padded ais-row-between" style="align-items: flex-start; gap: 12px; font-size: 12px; color: var(--v4-text-secondary)">
                <div>
                  <div class="ais-row" style="gap: 6px; font-weight: 500; color: var(--v4-text-primary)">
                    <span class="ca-dot" [class.ca-dot--live]="state.localBridgeAvailable()"></span>
                    <span>
                      {{ state.localBridgeAvailable() ? 'Local bridge detected (127.0.0.1:3000)' : 'Local helper not running yet' }}
                    </span>
                  </div>
                  <div style="margin-top: 4px; line-height: 1.5">
                    Agent and browser on this computer: local <code class="ais-mono">file</code>
                    paths, <code class="ais-mono">outPath</code> exports, zero limits.
                    @if (!state.localBridgeAvailable()) {
                      <span>
                        Start it anytime with
                        <code class="ais-mono" style="color: var(--v4-text-primary)">npx -y vrm-playground-mcp --no-stdio</code>
                        or let your agent run it via stdio.
                      </span>
                    }
                  </div>
                </div>
                @if (!state.localBridgeAvailable()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--outlined"
                    [disabled]="checking()"
                    (click)="handleRecheck()"
                  >
                    <span class="material-symbols-outlined icon-sm" [class.ca-spin]="checking()">refresh</span>
                    <span>Re-check</span>
                  </button>
                }
              </div>
            }

            @if (displayedPromptText()) {
              <textarea
                id="vrm-agent-prompt"
                readonly
                class="ca-prompt ais-scroll"
                [value]="displayedPromptText()"
                (focus)="selectAll($event)"
              ></textarea>
            } @else {
              <p style="margin: 8px 0 0; font-size: 13px; color: var(--v4-text-secondary)">
                @if (tab() === 'cloud' && state.bridgeMode() === 'local') {
                  Currently connected to the local bridge. Open in a private/remote tab or stop the local bridge to use a cloud session.
                } @else if (regenerating()) {
                  Generating a fresh session URL...
                } @else {
                  Connecting to the bridge...
                }
              </p>
            }
          </div>

          @if (displayedPromptText()) {
            <div class="ais-dlg__footer">
              <button
                type="button"
                class="ais-btn ais-btn--primary ais-btn--block"
                (click)="copyPrompt()"
              >
                <span class="material-symbols-outlined icon-sm">{{ copiedPrompt() ? 'check' : 'content_copy' }}</span>
                <span>{{ copiedPrompt() ? 'Copied' : 'Copy ' + (tab() === 'local' ? 'local' : 'cloud') + ' prompt' }}</span>
              </button>
            </div>
          }
      </div>
  `,
})
export class ConnectAiDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<ConnectAiDialogComponent>);
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  readonly tab = signal<'local' | 'cloud'>('cloud');
  readonly copiedPrompt = signal(false);
  readonly copiedUrl = signal(false);
  readonly revealed = signal(false);
  readonly regenerating = signal(false);
  readonly checking = signal(false);

  readonly activeCloudUrl = computed(() =>
    this.state.bridgeMode() === 'cloud' && this.state.bridgeMcpUrl() ? this.state.bridgeMcpUrl() : null,
  );

  readonly maskedCloudUrl = computed(() => {
    const url = this.activeCloudUrl();
    return url ? maskMcpUrl(url) : null;
  });

  readonly copyPromptText = computed(() => {
    if (this.tab() === 'local') return buildLocalAgentPrompt();
    const url = this.activeCloudUrl();
    return url ? buildCloudAgentPrompt(url) : '';
  });

  readonly displayedPromptText = computed(() => {
    if (this.tab() === 'local') return buildLocalAgentPrompt();
    const url = this.activeCloudUrl();
    if (!url) return '';
    return buildCloudAgentPrompt(this.revealed() ? url : this.maskedCloudUrl() ?? url);
  });

  constructor() {
    effect(() => {
      if (this.state.bridgeMode() === 'local' || this.state.localBridgeAvailable()) {
        this.tab.set('local');
      }
    });

    effect(() => {
      if (this.state.bridgeMcpUrl() && this.regenerating()) {
        this.regenerating.set(false);
      }
    });
  }

  close(): void {
    this.dialogRef.close();
  }

  setTab(next: 'local' | 'cloud'): void {
    this.tab.set(next);
    this.copiedPrompt.set(false);
  }

  selectAll(e: FocusEvent): void {
    (e.target as HTMLTextAreaElement).select();
  }

  private async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
  }

  async copyPrompt(): Promise<void> {
    const text = this.copyPromptText();
    if (!text) return;
    await this.copyText(text);
    this.copiedPrompt.set(true);
    window.setTimeout(() => this.copiedPrompt.set(false), 2000);
  }

  async copyUrl(): Promise<void> {
    const url = this.activeCloudUrl();
    if (!url) return;
    await this.copyText(url);
    this.copiedUrl.set(true);
    window.setTimeout(() => this.copiedUrl.set(false), 2000);
  }

  handleRegenerate(): void {
    this.regenerating.set(true);
    this.revealed.set(false);
    this.copiedPrompt.set(false);
    this.copiedUrl.set(false);
    this.workbench.regenerateCloudSession();
  }

  async handleRecheck(): Promise<void> {
    this.checking.set(true);
    try {
      await this.workbench.recheckLocalBridge();
    } finally {
      this.checking.set(false);
    }
  }
}
