import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import {
  useBenchStore,
  type ReferenceMediaMode,
  type ReferenceMediaPatch,
  type ReferencePipCorner,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface PipRectPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MediaTransform {
  zoom: number;
  panX: number;
  panY: number;
  mirror: boolean;
}

const FRAME_STEP_SEC = 1 / 30;
const PIP_PAD_PX = 12;
const PIP_SNAP_PX = 10;
const PIP_MIN_W = 220;
const PIP_MIN_H = 160;
const PIP_CHROME_H = 66;
const SPLIT_DEFAULT_RATIO = 0.42;
const SPLIT_MIN_RATIO = 0.24;
const SPLIT_MAX_RATIO = 0.68;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  return `${sec.toFixed(2)}s`;
}

function formatSignedDelta(sec: number): string {
  if (!Number.isFinite(sec)) return '+0.00s';
  return `${sec >= 0 ? '+' : ''}${sec.toFixed(2)}s`;
}

function clampPanForZoom(pan: number, zoom: number): number {
  const maxPan = zoom > 1.001 ? 0.5 * (zoom - 1) : 0;
  return clamp(pan, -maxPan, maxPan);
}

function buildMediaTransformCss(t: MediaTransform): string {
  const tx = t.panX * 100;
  const ty = t.panY * 100;
  const sx = t.mirror ? -t.zoom : t.zoom;
  return `translate3d(${tx.toFixed(3)}%, ${ty.toFixed(3)}%, 0) scale(${sx.toFixed(4)}, ${t.zoom.toFixed(4)})`;
}

function getViewportRect(el: HTMLElement | null): { width: number; height: number } {
  const parent = el?.parentElement;
  if (!parent) {
    return {
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 720,
    };
  }
  const rect = parent.getBoundingClientRect();
  return {
    width: Math.max(320, rect.width),
    height: Math.max(240, rect.height),
  };
}

function computePipRectFromState(
  state: {
    pipScale: number;
    pipHeightRatio: number | null;
    pipX: number | null;
    pipY: number | null;
    pipCorner: ReferencePipCorner;
    naturalWidth: number | null;
    naturalHeight: number | null;
    kind: 'video' | 'image';
  },
  vp: { width: number; height: number },
  minimized: boolean,
): PipRectPx {
  const maxW = Math.max(PIP_MIN_W, Math.round(vp.width * 0.85));
  const maxH = Math.max(PIP_MIN_H, Math.round(vp.height * 0.85));
  const width = clamp(Math.round(vp.width * state.pipScale), PIP_MIN_W, maxW);

  let height: number;
  if (minimized) {
    height = 36;
  } else if (typeof state.pipHeightRatio === 'number' && Number.isFinite(state.pipHeightRatio)) {
    height = clamp(Math.round(vp.height * state.pipHeightRatio), PIP_MIN_H, maxH);
  } else {
    const aspect =
      state.naturalWidth && state.naturalHeight && state.naturalHeight > 0
        ? state.naturalWidth / state.naturalHeight
        : 16 / 9;
    const chrome = state.kind === 'video' ? PIP_CHROME_H : 36;
    const idealMediaH = Math.round(width / clamp(aspect, 0.35, 3.0));
    height = clamp(idealMediaH + chrome, PIP_MIN_H, Math.min(maxH, Math.round(vp.height * 0.78)));
  }

  const topSafe = vp.width >= 768 ? 72 : 60;
  const bottomSafe = vp.width < 768 ? 72 : 72;
  const freeW = Math.max(0, vp.width - width - PIP_PAD_PX * 2);
  const freeH = Math.max(0, vp.height - height - topSafe - bottomSafe);
  const desktopLeftSafe = vp.width >= 768 && vp.width - width - PIP_PAD_PX >= 72 ? 72 : PIP_PAD_PX;
  const topRightSafe = vp.height - height - bottomSafe >= topSafe + 92 ? topSafe + 92 : topSafe;

  let left: number;
  if (typeof state.pipX === 'number' && Number.isFinite(state.pipX)) {
    left = PIP_PAD_PX + Math.round(clamp(state.pipX, 0, 1) * freeW);
  } else {
    left =
      state.pipCorner === 'top-right' || state.pipCorner === 'bottom-right'
        ? vp.width - width - PIP_PAD_PX
        : desktopLeftSafe;
  }

  let top: number;
  if (typeof state.pipY === 'number' && Number.isFinite(state.pipY)) {
    top = topSafe + Math.round(clamp(state.pipY, 0, 1) * freeH);
  } else if (state.pipCorner === 'bottom-left' || state.pipCorner === 'bottom-right') {
    top = Math.max(topSafe, vp.height - height - bottomSafe);
  } else if (state.pipCorner === 'top-right') {
    top = topRightSafe;
  } else {
    top = topSafe;
  }

  left = clamp(left, PIP_PAD_PX, Math.max(PIP_PAD_PX, vp.width - width - PIP_PAD_PX));
  top = clamp(top, topSafe, Math.max(topSafe, vp.height - height - PIP_PAD_PX));

  return { left, top, width, height };
}

function setPreservesPitch(video: HTMLVideoElement): void {
  const v = video as HTMLVideoElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in v) v.preservesPitch = true;
  if ('mozPreservesPitch' in v) v.mozPreservesPitch = true;
  if ('webkitPreservesPitch' in v) v.webkitPreservesPitch = true;
}

@Component({
  selector: 'vrm-reference-overlay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: contents;
    }

    .ref-ghost-layer {
      position: absolute;
      inset: 0;
      z-index: 10;
      overflow: hidden;
      pointer-events: none;
    }

    .ref-ghost-layer--align {
      pointer-events: auto;
    }

    .ref-ghost-toolbar {
      pointer-events: auto;
      position: absolute;
      bottom: calc(var(--stage-bottom-inset, 70px) + 8px);
      left: 50%;
      transform: translateX(-50%);
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 6px;
      width: max-content;
      max-width: calc(100% - 24px);
      padding: 5px 10px;
      border-radius: var(--glass-radius-bar);
    }

    @media (min-width: 768px) {
      .ref-ghost-toolbar {
        left: calc(50% - (var(--stage-right-inset, 12px) - 12px) * 0.5);
      }
    }

    .ref-split-pane {
      pointer-events: auto;
      position: absolute;
      top: var(--stage-top-inset, 60px);
      bottom: var(--stage-bottom-inset, 70px);
      left: var(--stage-left-inset, 8px);
      z-index: 14;
      display: flex;
      flex-direction: column;
      min-width: min(220px, 48%);
      max-width: 68%;
      border-radius: var(--glass-radius-island);
      overflow: hidden;
    }

    .ref-pip-window {
      pointer-events: auto;
      position: absolute;
      z-index: 20;
      display: flex;
      flex-direction: column;
      overflow: visible;
      border-radius: var(--glass-radius-island);
      will-change: transform;
    }

    .ref-pip-window--active {
      border-color: var(--v4-text-link);
    }

    .ref-pip-inner {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      overflow: hidden;
      border-radius: calc(var(--glass-radius-island) - 1px);
    }

    .ref-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      height: 36px;
      flex-shrink: 0;
      padding: 0 6px;
      border-bottom: 1px solid var(--glass-rim-outer);
      background: transparent;
      user-select: none;
      touch-action: none;
    }

    .ref-header--grab {
      cursor: grab;
    }

    .ref-header--grabbing {
      cursor: grabbing;
    }

    .ref-header__group {
      display: flex;
      align-items: center;
      gap: 2px;
      min-width: 0;
    }

    .ref-header__name {
      margin-left: 4px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    .ref-stage-wrap {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
    }

    .ref-stage {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      overflow: hidden;
      user-select: none;
      touch-action: none;
      background: #121212;
    }

    .ref-stage--ghost {
      background: transparent;
    }

    .ref-media {
      pointer-events: none;
      width: 100%;
      height: 100%;
      object-fit: contain;
      transform-origin: center center;
      will-change: transform;
    }

    .ref-zoom-badge {
      pointer-events: none;
      position: absolute;
      top: 8px;
      right: 8px;
      padding: 2px 6px;
      border-radius: var(--radius-xs);
      background: rgba(20, 20, 20, 0.85);
      color: #f0f0f0;
      font-family: var(--font-family-mono);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      transition: opacity 150ms var(--ease-v4-out);
    }

    .ref-jog-badge {
      pointer-events: none;
      position: absolute;
      bottom: 8px;
      left: 50%;
      transform: translateX(-50%);
      padding: 2px 8px;
      border-radius: var(--radius-xs);
      border: 1px solid var(--v4-border-strong);
      background: rgba(20, 20, 20, 0.92);
      color: #f0f0f0;
      font-family: var(--font-family-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      transition: opacity 150ms var(--ease-v4-out);
    }

    .ref-native-pip-msg {
      pointer-events: none;
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(20, 20, 20, 0.8);
      font-family: var(--font-family-mono);
      font-size: 11px;
      color: var(--v4-text-secondary);
      text-align: center;
    }

    .ref-transport {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 6px 8px;
      border-top: 1px solid var(--glass-rim-outer);
      background: transparent;
    }

    .ref-transport__row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .ref-transport__sub {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 10px;
      color: var(--v4-text-secondary);
    }

    .ref-play-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
      border: 1px solid rgba(255, 255, 255, 0.22);
      border-radius: var(--radius-sm);
      background: var(--glass-accent-solid);
      color: var(--glass-accent-on-solid);
      cursor: pointer;
    }

    .ref-play-btn:hover {
      filter: brightness(1.08);
    }

    .ref-time {
      flex-shrink: 0;
      font-family: var(--font-family-mono);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-secondary);
    }

    .ref-chip-btn {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 6px;
      border-radius: var(--radius-xs);
      border: 1px solid var(--v4-border-subtle);
      background: transparent;
      color: var(--v4-text-secondary);
      font-family: var(--font-family-mono);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: pointer;
      transition: background-color 120ms var(--ease-v4-out), color 120ms var(--ease-v4-out), border-color 120ms var(--ease-v4-out);
    }

    .ref-chip-btn:hover {
      background: var(--v4-bg-hover);
      color: var(--v4-text-primary);
    }

    .ref-chip-btn--active {
      border-color: var(--v4-text-link);
      background: var(--v4-bg-active);
      color: var(--v4-text-link);
      font-weight: 500;
    }

    .ref-tune-drawer {
      flex-shrink: 0;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-bottom: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      font-size: 10px;
      color: var(--v4-text-secondary);
    }

    .ref-split-divider {
      position: absolute;
      top: 0;
      bottom: 0;
      right: -6px;
      z-index: 20;
      width: 12px;
      cursor: col-resize;
      user-select: none;
      touch-action: none;
    }

    .ref-split-divider__bar {
      width: 2px;
      height: 100%;
      margin: 0 auto;
      background: transparent;
      transition: background-color 150ms var(--ease-v4-out);
    }

    .ref-split-divider:hover .ref-split-divider__bar,
    .ref-split-divider--active .ref-split-divider__bar {
      background: var(--v4-text-link);
    }

    .ref-resize-n { position: absolute; top: -6px; left: 12px; right: 12px; height: 12px; cursor: ns-resize; touch-action: none; }
    .ref-resize-s { position: absolute; bottom: -6px; left: 12px; right: 12px; height: 12px; cursor: ns-resize; touch-action: none; }
    .ref-resize-w { position: absolute; top: 12px; bottom: 12px; left: -6px; width: 12px; cursor: ew-resize; touch-action: none; }
    .ref-resize-e { position: absolute; top: 12px; bottom: 12px; right: -6px; width: 12px; cursor: ew-resize; touch-action: none; }
    .ref-resize-nw { position: absolute; top: -8px; left: -8px; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none; }
    .ref-resize-ne { position: absolute; top: -8px; right: -8px; width: 16px; height: 16px; cursor: nesw-resize; touch-action: none; }
    .ref-resize-sw { position: absolute; bottom: -8px; left: -8px; width: 16px; height: 16px; cursor: nesw-resize; touch-action: none; }
    .ref-resize-se {
      position: absolute;
      bottom: -8px;
      right: -8px;
      width: 16px;
      height: 16px;
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
      padding: 4px;
      cursor: nwse-resize;
      touch-action: none;
      color: var(--v4-text-secondary);
    }
    .ref-resize-se:hover {
      color: var(--v4-text-link);
    }
  `,
  template: `
    @if (refMedia(); as ref) {
      @if (ref.visible) {
        <!-- GHOST MODE -->
        @if (ref.mode === 'ghost') {
          <div
            aria-label="Reference ghost overlay"
            class="ref-ghost-layer"
            [class.ref-ghost-layer--align]="ghostAlignMode()"
          >
            <div
              #mediaStage
              class="ref-stage ref-stage--ghost"
              [style.cursor]="stageCursor(ghostAlignMode())"
              [title]="stageTitle(ghostAlignMode())"
              (pointerdown)="ghostAlignMode() && handleStagePointerDown($event)"
              (pointermove)="ghostAlignMode() && handleStagePointerMove($event)"
              (pointerup)="ghostAlignMode() && handleStagePointerUp($event)"
              (pointercancel)="ghostAlignMode() && handleStagePointerUp($event)"
            >
              @if (ref.kind === 'video') {
                <video
                  #videoEl
                  [src]="ref.sourceUrl"
                  playsinline
                  preload="auto"
                  [muted]="ref.muted"
                  (loadedmetadata)="handleVideoLoadedMetadata()"
                  (seeked)="flushPendingSeek()"
                  (play)="videoPlaying.set(true)"
                  (pause)="videoPlaying.set(false)"
                  (ended)="videoPlaying.set(false)"
                  [style.opacity]="ref.opacity"
                  [style.transform]="currentTransformCss()"
                  class="ref-media"
                ></video>
              } @else {
                <img
                  #imgEl
                  [src]="ref.sourceUrl"
                  [alt]="ref.name"
                  (load)="handleImageLoad()"
                  draggable="false"
                  [style.opacity]="ref.opacity"
                  [style.transform]="currentTransformCss()"
                  class="ref-media"
                />
              }
              <div #zoomBadge class="ref-zoom-badge" [style.opacity]="ref.zoom > 1.01 ? 1 : 0">
                {{ ref.zoom.toFixed(1) }}×
              </div>
              @if (ref.kind === 'video') {
                <div #jogBadge class="ref-jog-badge" style="opacity: 0"></div>
              }
            </div>
          </div>

          <div class="ref-ghost-toolbar ais-frosted-hud">
            <div class="ref-header__group">
              <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('split')" aria-label="Split view" title="Side-by-side split">
                <span class="material-symbols-outlined icon-sm">vertical_split</span>
              </button>
              <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('pip')" aria-label="PiP view" title="Floating picture-in-picture">
                <span class="material-symbols-outlined icon-sm">picture_in_picture_alt</span>
              </button>
              <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--active" (click)="setMode('ghost')" aria-label="Ghost view" title="Translucent ghost overlay">
                <span class="material-symbols-outlined icon-sm">opacity</span>
              </button>
            </div>

            <button
              type="button"
              class="ais-btn ais-btn--xs"
              [class.ais-btn--primary]="ghostAlignMode()"
              [class.ais-btn--outlined]="!ghostAlignMode()"
              (click)="ghostAlignMode.set(!ghostAlignMode())"
              [title]="ghostAlignMode() ? 'Lock ghost overlay (click-through to 3D viewport)' : 'Align ghost overlay (drag to pan, scroll/pinch to zoom)'"
            >
              <span class="material-symbols-outlined icon-sm">{{ ghostAlignMode() ? 'lock' : 'open_with' }}</span>
              <span>{{ ghostAlignMode() ? 'Lock' : 'Align' }}</span>
            </button>

            <label class="ais-row" style="gap: 6px; font-size: 11px; color: var(--v4-text-secondary)">
              <input
                type="range"
                aria-label="Ghost opacity"
                min="0.05"
                max="0.9"
                step="0.05"
                [value]="ref.opacity"
                (input)="onOpacityInput($event, 'opacity')"
                class="ais-range"
                style="width: 76px"
              />
              <span class="ais-mono" style="width: 30px; font-size: 10px">{{ Math.round(ref.opacity * 100) }}%</span>
            </label>

            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              [class.ais-icon-btn--active]="ref.mirror"
              (click)="workbench.configureReference({ mirror: !ref.mirror })"
              aria-label="Mirror reference"
              title="Mirror horizontally"
            >
              <span class="material-symbols-outlined icon-sm">flip</span>
            </button>

            @if (ref.zoom > 1.01) {
              <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="resetZoomPan()" aria-label="Reset zoom" title="Reset zoom & pan">
                <span class="material-symbols-outlined icon-sm">restart_alt</span>
              </button>
            }

            @if (ref.kind === 'video') {
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                [class.ais-icon-btn--active]="ref.syncEnabled"
                (click)="workbench.configureReference({ syncEnabled: !ref.syncEnabled })"
                [attr.aria-label]="ref.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'"
                [title]="ref.syncEnabled ? 'Synced to timeline' : 'Free playback'"
              >
                <span class="material-symbols-outlined icon-sm">{{ ref.syncEnabled ? 'link' : 'link_off' }}</span>
              </button>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="workbench.configureReference({ muted: !ref.muted })"
                [attr.aria-label]="ref.muted ? 'Unmute reference' : 'Mute reference'"
                [title]="ref.muted ? 'Muted' : 'Audio on'"
              >
                <span class="material-symbols-outlined icon-sm">{{ ref.muted ? 'volume_off' : 'volume_up' }}</span>
              </button>
            }

            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              (click)="workbench.configureReference({ visible: false })"
              aria-label="Hide reference"
              title="Hide reference"
            >
              <span class="material-symbols-outlined icon-sm">close</span>
            </button>
          </div>
        }

        <!-- SPLIT MODE -->
        @else if (ref.mode === 'split') {
          <section
            #splitPanel
            aria-label="Reference media split pane"
            class="ref-split-pane ais-glass-shell"
            [style.width.%]="splitRatio() * 100"
          >
            <header class="ref-header">
              <div class="ref-header__group">
                <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--active" (click)="setMode('split')" aria-label="Split view" title="Side-by-side split">
                  <span class="material-symbols-outlined icon-sm">vertical_split</span>
                </button>
                <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('pip')" aria-label="PiP view" title="Floating picture-in-picture">
                  <span class="material-symbols-outlined icon-sm">picture_in_picture_alt</span>
                </button>
                <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('ghost')" aria-label="Ghost view" title="Translucent ghost overlay">
                  <span class="material-symbols-outlined icon-sm">opacity</span>
                </button>
                <span class="ref-header__name" [title]="ref.name">{{ ref.name }}</span>
              </div>

              <div class="ref-header__group" style="flex-shrink: 0">
                @if (ref.kind === 'video') {
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm"
                    [class.ais-icon-btn--active]="ref.syncEnabled"
                    (click)="workbench.configureReference({ syncEnabled: !ref.syncEnabled })"
                    [attr.aria-label]="ref.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'"
                    [title]="ref.syncEnabled ? 'Synced to timeline' : 'Free playback'"
                  >
                    <span class="material-symbols-outlined icon-sm">{{ ref.syncEnabled ? 'link' : 'link_off' }}</span>
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm"
                    (click)="workbench.configureReference({ muted: !ref.muted })"
                    [attr.aria-label]="ref.muted ? 'Unmute reference' : 'Mute reference'"
                    [title]="ref.muted ? 'Muted' : 'Audio on'"
                  >
                    <span class="material-symbols-outlined icon-sm">{{ ref.muted ? 'volume_off' : 'volume_up' }}</span>
                  </button>
                }
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  [class.ais-icon-btn--active]="ref.mirror"
                  (click)="workbench.configureReference({ mirror: !ref.mirror })"
                  aria-label="Mirror reference"
                  title="Mirror horizontally"
                >
                  <span class="material-symbols-outlined icon-sm">flip</span>
                </button>
                @if (ref.zoom > 1.01) {
                  <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="resetZoomPan()" aria-label="Reset zoom" title="Reset zoom & pan">
                    <span class="material-symbols-outlined icon-sm">restart_alt</span>
                  </button>
                }
                <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="workbench.clearReference()" aria-label="Close reference" title="Close reference">
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              </div>
            </header>

            <div class="ref-stage-wrap">
              <div
                #mediaStage
                class="ref-stage"
                [style.cursor]="stageCursor(true)"
                [title]="stageTitle(true)"
                (pointerdown)="handleStagePointerDown($event)"
                (pointermove)="handleStagePointerMove($event)"
                (pointerup)="handleStagePointerUp($event)"
                (pointercancel)="handleStagePointerUp($event)"
              >
                @if (ref.kind === 'video') {
                  <video
                    #videoEl
                    [src]="ref.sourceUrl"
                    playsinline
                    preload="auto"
                    [muted]="ref.muted"
                    (loadedmetadata)="handleVideoLoadedMetadata()"
                    (seeked)="flushPendingSeek()"
                    (play)="videoPlaying.set(true)"
                    (pause)="videoPlaying.set(false)"
                    (ended)="videoPlaying.set(false)"
                    [style.transform]="currentTransformCss()"
                    class="ref-media"
                  ></video>
                } @else {
                  <img
                    #imgEl
                    [src]="ref.sourceUrl"
                    [alt]="ref.name"
                    (load)="handleImageLoad()"
                    draggable="false"
                    [style.transform]="currentTransformCss()"
                    class="ref-media"
                  />
                }
                <div #zoomBadge class="ref-zoom-badge" [style.opacity]="ref.zoom > 1.01 ? 1 : 0">
                  {{ ref.zoom.toFixed(1) }}×
                </div>
                @if (ref.kind === 'video') {
                  <div #jogBadge class="ref-jog-badge" style="opacity: 0"></div>
                }
                @if (nativePipActive()) {
                  <div class="ref-native-pip-msg">Playing in browser PiP window</div>
                }
              </div>
            </div>

            @if (ref.kind === 'video') {
              <div class="ref-transport">
                <div class="ref-transport__row">
                  <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="handleStep(-1)" aria-label="Previous frame" title="Previous frame">
                    <span class="material-symbols-outlined icon-sm">skip_previous</span>
                  </button>
                  <button
                    type="button"
                    class="ref-play-btn"
                    (click)="handleTogglePlay()"
                    [attr.aria-label]="isPlayingUI() ? 'Pause reference' : 'Play reference'"
                    [title]="isPlayingUI() ? 'Pause' : 'Play'"
                  >
                    <span class="material-symbols-outlined icon-sm">{{ isPlayingUI() ? 'pause' : 'play_arrow' }}</span>
                  </button>
                  <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="handleStep(1)" aria-label="Next frame" title="Next frame">
                    <span class="material-symbols-outlined icon-sm">skip_next</span>
                  </button>

                  <input
                    #scrubInput
                    type="range"
                    aria-label="Reference scrub"
                    min="0"
                    [max]="Math.max(duration(), 0.01)"
                    step="0.01"
                    value="0"
                    (pointerdown)="userScrubbingBar = true"
                    (pointerup)="userScrubbingBar = false"
                    (pointercancel)="userScrubbingBar = false"
                    (blur)="userScrubbingBar = false"
                    (input)="onScrubBarInput($event)"
                    class="ais-range"
                    style="flex: 1; min-width: 0"
                  />

                  <span class="ref-time">
                    <span #timeCurrent>0.00s</span> / <span #timeDuration>{{ formatTime(duration()) }}</span>
                  </span>
                </div>

                @if (isSynced()) {
                  <div class="ref-transport__sub">
                    <div class="ais-row" style="gap: 4px">
                      <span>Offset</span>
                      <button type="button" class="ref-chip-btn" (click)="nudgeOffset(-0.05)" title="Shift reference -0.05s">−</button>
                      <span class="ais-mono" style="min-width: 44px; text-align: center; color: var(--v4-text-primary)">
                        {{ ref.offsetSec >= 0 ? '+' : '' }}{{ ref.offsetSec.toFixed(2) }}s
                      </span>
                      <button type="button" class="ref-chip-btn" (click)="nudgeOffset(0.05)" title="Shift reference +0.05s">+</button>
                    </div>
                    <button type="button" class="ref-chip-btn ref-chip-btn--active" (click)="handleSyncHere()" title="Lock current reference frame to current 3D animation frame">
                      <span class="material-symbols-outlined" style="font-size: 13px">my_location</span>
                      <span>Sync here</span>
                    </button>
                  </div>
                } @else {
                  <div class="ref-transport__sub">
                    <div class="ais-row" style="gap: 4px">
                      @for (spd of freeSpeedPresets; track spd) {
                        <button
                          type="button"
                          class="ref-chip-btn"
                          [class.ref-chip-btn--active]="Math.abs(freeSpeed() - spd) < 0.01"
                          (click)="setFreeSpeed(spd)"
                        >
                          {{ spd }}×
                        </button>
                      }
                    </div>
                    <button
                      type="button"
                      class="ref-chip-btn"
                      [class.ref-chip-btn--active]="freeLoop()"
                      (click)="freeLoop.set(!freeLoop())"
                      [title]="freeLoop() ? 'Looping enabled' : 'Looping disabled'"
                    >
                      <span class="material-symbols-outlined" style="font-size: 13px">repeat</span>
                      <span>Loop</span>
                    </button>
                  </div>
                }
              </div>
            }

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize reference split pane"
              title="Drag to resize · Double-click to reset"
              class="ref-split-divider"
              [class.ref-split-divider--active]="activeGesture() === 'split'"
              (pointerdown)="beginSplitResize($event)"
              (pointermove)="moveSplitResize($event)"
              (pointerup)="endSplitResize($event)"
              (pointercancel)="endSplitResize($event)"
              (dblclick)="resetSplitRatio()"
            >
              <div class="ref-split-divider__bar"></div>
            </div>
          </section>
        }

        <!-- PIP MODE -->
        @else {
          @if (pipRect(); as rect) {
            <section
              #pipContainer
              aria-label="Reference media PiP"
              class="ref-pip-window ais-glass-elevated"
              [class.ref-pip-window--active]="activeGesture() === 'move' || activeGesture() === 'resize'"
              [style.left.px]="rect.left"
              [style.top.px]="rect.top"
              [style.width.px]="rect.width"
              [style.height.px]="rect.height"
              [style.opacity]="ref.pipOpacity"
            >
              <div class="ref-pip-inner">
                <header
                  class="ref-header"
                  [class.ref-header--grab]="activeGesture() !== 'move'"
                  [class.ref-header--grabbing]="activeGesture() === 'move'"
                  (pointerdown)="beginPipHeaderDrag($event)"
                  (pointermove)="handlePipChromePointerMove($event)"
                  (pointerup)="handlePipChromePointerUp($event)"
                  (pointercancel)="handlePipChromePointerUp($event)"
                  (dblclick)="minimized.set(!minimized())"
                >
                  <div class="ref-header__group">
                    <span title="Drag to move · Double-click to collapse" style="display: inline-flex; color: var(--v4-text-secondary); padding: 0 2px">
                      <span class="material-symbols-outlined icon-sm">drag_indicator</span>
                    </span>
                    <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('split')" aria-label="Split view" title="Side-by-side split">
                      <span class="material-symbols-outlined icon-sm">vertical_split</span>
                    </button>
                    <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--active" (click)="setMode('pip')" aria-label="PiP view" title="Floating picture-in-picture">
                      <span class="material-symbols-outlined icon-sm">picture_in_picture_alt</span>
                    </button>
                    <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="setMode('ghost')" aria-label="Ghost view" title="Translucent ghost overlay">
                      <span class="material-symbols-outlined icon-sm">opacity</span>
                    </button>
                    @if (rect.width >= 320) {
                      <span class="ref-header__name" [title]="ref.name">{{ ref.name }}</span>
                    }
                  </div>

                  <div class="ref-header__group" style="flex-shrink: 0">
                    @if (ref.kind === 'video') {
                      <button
                        type="button"
                        class="ais-icon-btn ais-icon-btn--sm"
                        [class.ais-icon-btn--active]="ref.syncEnabled"
                        (click)="workbench.configureReference({ syncEnabled: !ref.syncEnabled })"
                        [attr.aria-label]="ref.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'"
                        [title]="ref.syncEnabled ? 'Linked to 3D timeline (click for free playback)' : 'Free playback (click to sync to 3D timeline)'"
                      >
                        <span class="material-symbols-outlined icon-sm">{{ ref.syncEnabled ? 'link' : 'link_off' }}</span>
                      </button>
                      <button
                        type="button"
                        class="ais-icon-btn ais-icon-btn--sm"
                        (click)="workbench.configureReference({ muted: !ref.muted })"
                        [attr.aria-label]="ref.muted ? 'Unmute reference' : 'Mute reference'"
                        [title]="ref.muted ? 'Muted' : 'Audio on'"
                      >
                        <span class="material-symbols-outlined icon-sm">{{ ref.muted ? 'volume_off' : 'volume_up' }}</span>
                      </button>
                    }
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [class.ais-icon-btn--active]="ref.mirror"
                      (click)="workbench.configureReference({ mirror: !ref.mirror })"
                      aria-label="Mirror reference"
                      title="Mirror horizontally"
                    >
                      <span class="material-symbols-outlined icon-sm">flip</span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [class.ais-icon-btn--active]="showTuneDrawer()"
                      (click)="showTuneDrawer.set(!showTuneDrawer())"
                      aria-label="PiP display controls"
                      title="Opacity, zoom & corner snap"
                    >
                      <span class="material-symbols-outlined icon-sm">tune</span>
                    </button>
                    @if (ref.kind === 'video' && nativePipSupported) {
                      <button
                        type="button"
                        class="ais-icon-btn ais-icon-btn--sm"
                        [class.ais-icon-btn--active]="nativePipActive()"
                        (click)="handleToggleNativePip()"
                        aria-label="Pop out to browser PiP window"
                        [title]="nativePipActive() ? 'Return from browser PiP' : 'Pop out to system floating PiP'"
                      >
                        <span class="material-symbols-outlined icon-sm">open_in_new</span>
                      </button>
                    }
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      (click)="minimized.set(!minimized())"
                      [attr.aria-label]="minimized() ? 'Expand PiP' : 'Collapse PiP'"
                      [title]="minimized() ? 'Expand' : 'Collapse'"
                    >
                      <span class="material-symbols-outlined icon-sm">{{ minimized() ? 'open_in_full' : 'remove' }}</span>
                    </button>
                    <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="workbench.clearReference()" aria-label="Close reference" title="Close reference">
                      <span class="material-symbols-outlined icon-sm">close</span>
                    </button>
                  </div>
                </header>

                @if (!minimized() && showTuneDrawer()) {
                  <div class="ref-tune-drawer">
                    <label class="ais-row" style="gap: 6px">
                      <span>Opacity</span>
                      <input
                        type="range"
                        aria-label="PiP opacity"
                        min="0.25"
                        max="1"
                        step="0.05"
                        [value]="ref.pipOpacity"
                        (input)="onOpacityInput($event, 'pipOpacity')"
                        class="ais-range"
                        style="width: 64px"
                      />
                      <span class="ais-mono" style="width: 28px">{{ Math.round(ref.pipOpacity * 100) }}%</span>
                    </label>

                    <div class="ais-row" style="gap: 2px">
                      <button type="button" class="ais-icon-btn ais-icon-btn--sm" style="width: 24px; height: 24px" (click)="stepZoomButton(-0.25)" aria-label="Zoom out" title="Zoom out">
                        <span class="material-symbols-outlined" style="font-size: 14px">zoom_out</span>
                      </button>
                      <span class="ais-mono" style="min-width: 30px; text-align: center; color: var(--v4-text-primary)">
                        {{ ref.zoom.toFixed(1) }}×
                      </span>
                      <button type="button" class="ais-icon-btn ais-icon-btn--sm" style="width: 24px; height: 24px" (click)="stepZoomButton(0.25)" aria-label="Zoom in" title="Zoom in">
                        <span class="material-symbols-outlined" style="font-size: 14px">zoom_in</span>
                      </button>
                    </div>

                    <div class="ais-row" style="gap: 3px">
                      @for (c of pipCorners; track c.corner) {
                        <button type="button" class="ref-chip-btn" (click)="dockToCorner(c.corner)" [title]="'Snap to ' + c.corner.replace('-', ' ')">
                          {{ c.label }}
                        </button>
                      }
                      <button type="button" class="ref-chip-btn" (click)="resetPipLayout()" aria-label="Reset PiP layout" title="Reset size, position & zoom">
                        <span class="material-symbols-outlined" style="font-size: 13px">restart_alt</span>
                      </button>
                    </div>
                  </div>
                }

                @if (!minimized()) {
                  <div class="ref-stage-wrap">
                    <div
                      #mediaStage
                      class="ref-stage"
                      [style.cursor]="stageCursor(true)"
                      [title]="stageTitle(true)"
                      (pointerdown)="handleStagePointerDown($event)"
                      (pointermove)="handleStagePointerMove($event)"
                      (pointerup)="handleStagePointerUp($event)"
                      (pointercancel)="handleStagePointerUp($event)"
                    >
                      @if (ref.kind === 'video') {
                        <video
                          #videoEl
                          [src]="ref.sourceUrl"
                          playsinline
                          preload="auto"
                          [muted]="ref.muted"
                          (loadedmetadata)="handleVideoLoadedMetadata()"
                          (seeked)="flushPendingSeek()"
                          (play)="videoPlaying.set(true)"
                          (pause)="videoPlaying.set(false)"
                          (ended)="videoPlaying.set(false)"
                          [style.transform]="currentTransformCss()"
                          class="ref-media"
                        ></video>
                      } @else {
                        <img
                          #imgEl
                          [src]="ref.sourceUrl"
                          [alt]="ref.name"
                          (load)="handleImageLoad()"
                          draggable="false"
                          [style.transform]="currentTransformCss()"
                          class="ref-media"
                        />
                      }
                      <div #zoomBadge class="ref-zoom-badge" [style.opacity]="ref.zoom > 1.01 ? 1 : 0">
                        {{ ref.zoom.toFixed(1) }}×
                      </div>
                      @if (ref.kind === 'video') {
                        <div #jogBadge class="ref-jog-badge" style="opacity: 0"></div>
                      }
                      @if (nativePipActive()) {
                        <div class="ref-native-pip-msg">Playing in browser PiP window</div>
                      }
                    </div>
                  </div>

                  @if (ref.kind === 'video') {
                    <div class="ref-transport">
                      <div class="ref-transport__row">
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="handleStep(-1)" aria-label="Previous frame" title="Previous frame">
                          <span class="material-symbols-outlined icon-sm">skip_previous</span>
                        </button>
                        <button
                          type="button"
                          class="ref-play-btn"
                          (click)="handleTogglePlay()"
                          [attr.aria-label]="isPlayingUI() ? 'Pause reference' : 'Play reference'"
                          [title]="isPlayingUI() ? 'Pause' : 'Play'"
                        >
                          <span class="material-symbols-outlined icon-sm">{{ isPlayingUI() ? 'pause' : 'play_arrow' }}</span>
                        </button>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm" (click)="handleStep(1)" aria-label="Next frame" title="Next frame">
                          <span class="material-symbols-outlined icon-sm">skip_next</span>
                        </button>

                        <input
                          #scrubInput
                          type="range"
                          aria-label="Reference scrub"
                          min="0"
                          [max]="Math.max(duration(), 0.01)"
                          step="0.01"
                          value="0"
                          (pointerdown)="userScrubbingBar = true"
                          (pointerup)="userScrubbingBar = false"
                          (pointercancel)="userScrubbingBar = false"
                          (blur)="userScrubbingBar = false"
                          (input)="onScrubBarInput($event)"
                          class="ais-range"
                          style="flex: 1; min-width: 0"
                        />

                        <span class="ref-time">
                          <span #timeCurrent>0.00s</span>
                          @if (rect.width >= 320) {
                            <span> / <span #timeDuration>{{ formatTime(duration()) }}</span></span>
                          }
                        </span>
                      </div>

                      @if (isSynced()) {
                        <div class="ref-transport__sub">
                          <div class="ais-row" style="gap: 4px">
                            <span>Offset</span>
                            <button type="button" class="ref-chip-btn" (click)="nudgeOffset(-0.05)" title="Shift reference -0.05s">−</button>
                            <span class="ais-mono" style="min-width: 44px; text-align: center; color: var(--v4-text-primary)">
                              {{ ref.offsetSec >= 0 ? '+' : '' }}{{ ref.offsetSec.toFixed(2) }}s
                            </span>
                            <button type="button" class="ref-chip-btn" (click)="nudgeOffset(0.05)" title="Shift reference +0.05s">+</button>
                          </div>
                          <button type="button" class="ref-chip-btn ref-chip-btn--active" (click)="handleSyncHere()" title="Lock current reference frame to current 3D animation frame">
                            <span class="material-symbols-outlined" style="font-size: 13px">my_location</span>
                            <span>Sync here</span>
                          </button>
                        </div>
                      } @else {
                        <div class="ref-transport__sub">
                          <div class="ais-row" style="gap: 4px">
                            @for (spd of freeSpeedPresets; track spd) {
                              <button
                                type="button"
                                class="ref-chip-btn"
                                [class.ref-chip-btn--active]="Math.abs(freeSpeed() - spd) < 0.01"
                                (click)="setFreeSpeed(spd)"
                              >
                                {{ spd }}×
                              </button>
                            }
                          </div>
                          <button
                            type="button"
                            class="ref-chip-btn"
                            [class.ref-chip-btn--active]="freeLoop()"
                            (click)="freeLoop.set(!freeLoop())"
                            [title]="freeLoop() ? 'Looping enabled' : 'Looping disabled'"
                          >
                            <span class="material-symbols-outlined" style="font-size: 13px">repeat</span>
                            <span>Loop</span>
                          </button>
                        </div>
                      }
                    </div>
                  }
                }
              </div>

              @if (!minimized()) {
                <div class="ref-resize-n" (pointerdown)="beginPipResize('n', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-s" (pointerdown)="beginPipResize('s', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-w" (pointerdown)="beginPipResize('w', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-e" (pointerdown)="beginPipResize('e', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-nw" title="Resize (hold Shift for free aspect)" (pointerdown)="beginPipResize('nw', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-ne" title="Resize (hold Shift for free aspect)" (pointerdown)="beginPipResize('ne', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-sw" title="Resize (hold Shift for free aspect)" (pointerdown)="beginPipResize('sw', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)"></div>
                <div class="ref-resize-se" title="Resize (hold Shift for free aspect)" (pointerdown)="beginPipResize('se', $event)" (pointermove)="handlePipChromePointerMove($event)" (pointerup)="handlePipChromePointerUp($event)" (pointercancel)="handlePipChromePointerUp($event)">
                  <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                    <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                  </svg>
                </div>
              }
            </section>
          }
        }
      }
    }
  `,
})
export class ReferenceOverlayComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly Math = Math;
  protected readonly formatTime = formatTime;
  protected readonly freeSpeedPresets = [0.25, 0.5, 1, 1.5, 2] as const;
  protected readonly pipCorners: ReadonlyArray<{ corner: ReferencePipCorner; label: string }> = [
    { corner: 'top-left', label: 'TL' },
    { corner: 'top-right', label: 'TR' },
    { corner: 'bottom-left', label: 'BL' },
    { corner: 'bottom-right', label: 'BR' },
  ];

  @ViewChild('pipContainer') pipContainerRef?: ElementRef<HTMLElement>;
  @ViewChild('splitPanel') splitPanelRef?: ElementRef<HTMLElement>;
  @ViewChild('mediaStage') mediaStageRef?: ElementRef<HTMLDivElement>;
  @ViewChild('videoEl') videoElRef?: ElementRef<HTMLVideoElement>;
  @ViewChild('imgEl') imgElRef?: ElementRef<HTMLImageElement>;
  @ViewChild('scrubInput') scrubInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('timeCurrent') timeCurrentRef?: ElementRef<HTMLSpanElement>;
  @ViewChild('timeDuration') timeDurationRef?: ElementRef<HTMLSpanElement>;
  @ViewChild('zoomBadge') zoomBadgeRef?: ElementRef<HTMLDivElement>;
  @ViewChild('jogBadge') jogBadgeRef?: ElementRef<HTMLDivElement>;

  readonly refMedia = this.state.referenceMedia;
  readonly activeClipId = computed(() => this.state.animation().activeClipId);
  readonly animPlaying = computed(() => this.state.animation().playing);
  readonly animDuration = computed(() => this.state.animation().duration);

  readonly viewportSize = signal<{ width: number; height: number }>({ width: 1280, height: 720 });
  readonly minimized = signal(false);
  readonly showTuneDrawer = signal(false);
  readonly videoPlaying = signal(false);
  readonly freeSpeed = signal(1);
  readonly freeLoop = signal(true);
  readonly nativePipActive = signal(false);
  readonly splitRatio = signal(SPLIT_DEFAULT_RATIO);
  readonly ghostAlignMode = signal(false);
  readonly activeGesture = signal<'none' | 'move' | 'resize' | 'pan' | 'jog' | 'split'>('none');

  readonly nativePipSupported =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  readonly isSynced = computed(() => {
    const r = this.refMedia();
    return Boolean(r && r.syncEnabled && this.activeClipId());
  });

  readonly isPlayingUI = computed(() =>
    this.isSynced() ? this.animPlaying() : this.videoPlaying(),
  );

  readonly duration = computed(() => {
    const r = this.refMedia();
    if (!r || r.kind !== 'video') return 0;
    return r.durationSec ?? this.animDuration() ?? 0;
  });

  readonly pipRect = computed<PipRectPx | null>(() => {
    const r = this.refMedia();
    if (!r || !r.visible || r.mode !== 'pip') return null;
    return computePipRectFromState(r, this.viewportSize(), this.minimized());
  });

  readonly currentTransformCss = computed(() => {
    const r = this.refMedia();
    if (!r) return '';
    return buildMediaTransformCss({
      zoom: r.zoom,
      panX: r.panX,
      panY: r.panY,
      mirror: r.mirror,
    });
  });

  userScrubbingBar = false;
  private playPending = false;
  private lastHardSeekMs = 0;
  private lastRateAdjustMs = 0;
  private pendingSeekSec: number | null = null;
  private seekFallbackTimer: number | null = null;
  private wheelCommitTimer: number | null = null;
  private clickToggleTimer: number | null = null;
  private lastTap: { time: number; x: number; y: number } | null = null;

  private liveTransform: MediaTransform = { zoom: 1, panX: 0, panY: 0, mirror: false };

  private pipGesture: {
    type: 'move' | 'resize';
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    startRect: PipRectPx;
    currentRect: PipRectPx;
    vp: { width: number; height: number };
    aspectRatio: number;
    moved: boolean;
  } | null = null;

  private stagePointers = new Map<number, { x: number; y: number }>();
  private stageGesture:
    | {
        type: 'pan';
        pointerId: number;
        startX: number;
        startY: number;
        startPanX: number;
        startPanY: number;
        stageW: number;
        stageH: number;
        moved: boolean;
      }
    | {
        type: 'jog';
        pointerId: number;
        startX: number;
        startTime: number;
        duration: number;
        moved: boolean;
      }
    | {
        type: 'pinch';
        startDist: number;
        startMidX: number;
        startMidY: number;
        startZoom: number;
        startPanX: number;
        startPanY: number;
        stageRect: DOMRect;
      }
    | {
        type: 'pip-move';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startRect: PipRectPx;
        currentRect: PipRectPx;
        vp: { width: number; height: number };
        moved: boolean;
      }
    | null = null;

  private splitDrag: {
    startX: number;
    startRatio: number;
    vpWidth: number;
    currentRatio: number;
  } | null = null;

  private wheelListenerCleanup: (() => void) | null = null;
  private pipObserverCleanup: (() => void) | null = null;
  private nativePipListenerCleanup: (() => void) | null = null;

  constructor() {
    // Sync external transform changes (e.g., MCP commands)
    effect(() => {
      const r = this.refMedia();
      if (!r) return;
      if (this.stageGesture?.type === 'pan' || this.stageGesture?.type === 'pinch') return;
      this.applyMediaTransformDirect({
        zoom: r.zoom,
        panX: r.panX,
        panY: r.panY,
        mirror: r.mirror,
      });
    });

    // Exit ghost alignment on mode change
    effect(() => {
      const r = this.refMedia();
      if (r?.mode !== 'ghost') {
        this.ghostAlignMode.set(false);
      }
    });

    // Escape exits ghost align mode
    effect((onCleanup) => {
      if (!this.ghostAlignMode()) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') this.ghostAlignMode.set(false);
      };
      window.addEventListener('keydown', onKey);
      onCleanup(() => window.removeEventListener('keydown', onKey));
    });

    // Register reference media provider with VrmBenchEngine for screenshot compositing
    effect((onCleanup) => {
      const ready = this.workbench.engineReady();
      const r = this.refMedia();
      const engine = this.workbench.getEngine();
      if (!ready || !engine) return;
      if (!r || !r.visible) {
        engine.setReferenceMediaSourceProvider(null);
        return;
      }
      engine.setReferenceMediaSourceProvider(() => {
        const latest = useBenchStore.getState().referenceMedia;
        if (!latest || !latest.visible) return null;
        const el = latest.kind === 'video' ? this.videoElRef?.nativeElement : this.imgElRef?.nativeElement;
        if (!el) return null;
        const vid = this.videoElRef?.nativeElement;
        const liveTime =
          latest.kind === 'video' && vid && Number.isFinite(vid.currentTime)
            ? Number(vid.currentTime.toFixed(3))
            : latest.currentTimeSec;
        return {
          element: el,
          state: {
            ...latest,
            currentTimeSec: liveTime,
            zoom: this.liveTransform.zoom,
            panX: this.liveTransform.panX,
            panY: this.liveTransform.panY,
          },
        };
      });
      onCleanup(() => engine.setReferenceMediaSourceProvider(null));
    });

    // Keep video muted / loop / freeSpeed applied
    effect(() => {
      const r = this.refMedia();
      const synced = this.isSynced();
      const speed = this.freeSpeed();
      const loop = this.freeLoop();
      queueMicrotask(() => {
        const video = this.videoElRef?.nativeElement;
        if (!video || !r || r.kind !== 'video') return;
        setPreservesPitch(video);
        video.muted = r.muted;
        video.loop = !synced && loop;
        if (!synced) {
          const safe = clamp(speed, 0.25, 4);
          if (Math.abs(video.playbackRate - safe) > 0.005) {
            video.playbackRate = safe;
          }
        }
      });
    });

    // Attach non-passive wheel listener, PiP ResizeObserver, and native PiP events whenever mode/visibility changes
    effect((onCleanup) => {
      const r = this.refMedia();
      const align = this.ghostAlignMode();
      void r?.mode;
      void r?.visible;
      void r?.sourceUrl;
      void this.minimized();

      const timer = window.requestAnimationFrame(() => {
        this.bindDomListeners(r, align);
      });
      onCleanup(() => {
        window.cancelAnimationFrame(timer);
        this.unbindDomListeners();
      });
    });

    // Audio-Safe PLL Sync + Direct DOM HUD rAF Loop (ZERO Angular change detection per frame!)
    effect((onCleanup) => {
      const r = this.refMedia();
      if (!r || r.kind !== 'video' || !r.visible) return;
      void r.sourceUrl;
      void r.mode;

      let rafId = 0;
      let lastHudText = '';
      let lastDurText = '';

      const tick = () => {
        rafId = window.requestAnimationFrame(tick);
        const latest = useBenchStore.getState().referenceMedia;
        const video = this.videoElRef?.nativeElement;
        if (!latest || latest.kind !== 'video' || !latest.visible || !video) return;

        const engine = this.workbench.getEngine();
        const clock = engine
          ? engine.getLivePlaybackClock()
          : (() => {
              const a = useBenchStore.getState().animation;
              return {
                playing: a.playing,
                timeSec: a.timeSec,
                duration: a.duration,
                speed: a.speed,
                loop: a.loop,
                activeClipId: a.activeClipId,
              };
            })();

        const hasValidDur = Number.isFinite(video.duration) && video.duration > 0;
        const videoDur = hasValidDur ? video.duration : (latest.durationSec ?? 0);
        const synced = latest.syncEnabled && Boolean(clock.activeClipId);
        const jogging = this.stageGesture?.type === 'jog';

        if (synced && video.readyState >= 1 && !this.userScrubbingBar && !jogging) {
          const targetRaw = clock.timeSec + latest.offsetSec;
          const targetTime = videoDur > 0 ? clamp(targetRaw, 0, videoDur) : Math.max(0, targetRaw);
          const baseSpeed = clamp(clock.speed || 1, 0.25, 4);

          if (clock.playing) {
            if (videoDur > 0 && targetTime >= videoDur - 0.035) {
              if (!video.paused) video.pause();
            } else if (video.paused && !video.ended) {
              if (Math.abs(video.currentTime - targetTime) > 0.12 && !video.seeking) {
                try {
                  video.currentTime = targetTime;
                  this.lastHardSeekMs = performance.now();
                } catch {
                  // ignore
                }
              }
              if (Math.abs(video.playbackRate - baseSpeed) > 0.008) {
                video.playbackRate = baseSpeed;
              }
              this.safePlayVideo(video);
            } else if (!video.paused) {
              const now = performance.now();
              const drift = targetTime - video.currentTime;
              const absDrift = Math.abs(drift);

              if (absDrift >= 0.65) {
                if (!video.seeking && now - this.lastHardSeekMs > 450) {
                  this.lastHardSeekMs = now;
                  try {
                    video.currentTime = targetTime;
                  } catch {
                    // ignore
                  }
                  if (Math.abs(video.playbackRate - baseSpeed) > 0.008) {
                    video.playbackRate = baseSpeed;
                    this.lastRateAdjustMs = now;
                  }
                }
              } else if (absDrift >= 0.08) {
                if (now - this.lastRateAdjustMs > 180) {
                  const factor = clamp(1 + drift * 0.45, 0.88, 1.14);
                  const desiredRate = clamp(baseSpeed * factor, 0.25, 4);
                  if (Math.abs(video.playbackRate - desiredRate) > 0.008) {
                    video.playbackRate = desiredRate;
                    this.lastRateAdjustMs = now;
                  }
                }
              } else if (
                now - this.lastRateAdjustMs > 180 &&
                Math.abs(video.playbackRate - baseSpeed) > 0.008
              ) {
                video.playbackRate = baseSpeed;
                this.lastRateAdjustMs = now;
              }
            }
          } else {
            if (!video.paused) video.pause();
            if (Math.abs(video.playbackRate - baseSpeed) > 0.01) {
              video.playbackRate = baseSpeed;
            }
            if (Math.abs(video.currentTime - targetTime) > 0.015) {
              this.queueVideoSeek(targetTime);
            }
          }
        }

        const displayTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const displayDur = videoDur > 0 ? videoDur : clock.duration;

        const scrubEl = this.scrubInputRef?.nativeElement;
        if (scrubEl && !this.userScrubbingBar) {
          const maxVal = Math.max(displayDur, 0.01);
          if (Math.abs(Number(scrubEl.max) - maxVal) > 0.01) {
            scrubEl.max = String(maxVal);
          }
          scrubEl.value = String(clamp(displayTime, 0, maxVal));
        }

        const curText = formatTime(displayTime);
        const curEl = this.timeCurrentRef?.nativeElement;
        if (curEl && curText !== lastHudText) {
          curEl.textContent = curText;
          lastHudText = curText;
        }

        const durText = formatTime(displayDur);
        const durEl = this.timeDurationRef?.nativeElement;
        if (durEl && durText !== lastDurText) {
          durEl.textContent = durText;
          lastDurText = durText;
        }
      };

      rafId = window.requestAnimationFrame(tick);
      onCleanup(() => {
        window.cancelAnimationFrame(rafId);
        if (this.seekFallbackTimer !== null) {
          window.clearTimeout(this.seekFallbackTimer);
          this.seekFallbackTimer = null;
        }
      });
    });

    this.destroyRef.onDestroy(() => {
      this.unbindDomListeners();
      if (this.wheelCommitTimer !== null) window.clearTimeout(this.wheelCommitTimer);
      if (this.clickToggleTimer !== null) window.clearTimeout(this.clickToggleTimer);
      if (this.seekFallbackTimer !== null) window.clearTimeout(this.seekFallbackTimer);
    });
  }

  private unbindDomListeners(): void {
    this.wheelListenerCleanup?.();
    this.wheelListenerCleanup = null;
    this.pipObserverCleanup?.();
    this.pipObserverCleanup = null;
    this.nativePipListenerCleanup?.();
    this.nativePipListenerCleanup = null;
  }

  private bindDomListeners(r: ReturnType<typeof this.refMedia>, ghostAlign: boolean): void {
    this.unbindDomListeners();
    if (!r || !r.visible) return;

    // Non-passive wheel zoom
    const stage = this.mediaStageRef?.nativeElement;
    if (stage && (r.mode !== 'ghost' || ghostAlign)) {
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const cur = this.liveTransform;
        const sensitivity = e.ctrlKey ? 0.012 : 0.0022;
        const delta = clamp(-e.deltaY * sensitivity, -0.45, 0.45);
        const nextZoom = clamp(cur.zoom * Math.exp(delta), 1, 4);
        this.zoomAtClientPoint(e.clientX, e.clientY, nextZoom, false);
      };
      stage.addEventListener('wheel', onWheel, { passive: false });
      this.wheelListenerCleanup = () => stage.removeEventListener('wheel', onWheel);
    }

    // PiP parent viewport observer
    const pipEl = this.pipContainerRef?.nativeElement;
    if (pipEl && r.mode === 'pip' && pipEl.parentElement) {
      const parent = pipEl.parentElement;
      const update = () => {
        const rect = parent.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.viewportSize.set({ width: rect.width, height: rect.height });
        }
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(parent);
      window.addEventListener('resize', update);
      this.pipObserverCleanup = () => {
        ro.disconnect();
        window.removeEventListener('resize', update);
      };
    }

    // Native PiP listeners
    const video = this.videoElRef?.nativeElement;
    if (video) {
      const onEnter = () => this.nativePipActive.set(true);
      const onLeave = () => this.nativePipActive.set(false);
      video.addEventListener('enterpictureinpicture', onEnter);
      video.addEventListener('leavepictureinpicture', onLeave);
      this.nativePipListenerCleanup = () => {
        video.removeEventListener('enterpictureinpicture', onEnter);
        video.removeEventListener('leavepictureinpicture', onLeave);
      };
    }
  }

  stageCursor(interactive: boolean): string {
    if (!interactive) return '';
    const g = this.activeGesture();
    if (g === 'jog') return 'ew-resize';
    if (g === 'pan' || g === 'move') return 'grabbing';
    const r = this.refMedia();
    if ((r?.zoom ?? 1) > 1.01) return 'grab';
    if (r?.mode === 'pip') return 'grab';
    return 'pointer';
  }

  stageTitle(interactive: boolean): string {
    if (!interactive) return '';
    const r = this.refMedia();
    return r?.kind === 'video'
      ? 'Click: play/pause · Scroll/Pinch: zoom · Drag: move/pan · Double-click: 2.2× · Shift+Drag: scrub'
      : 'Scroll/Pinch: zoom · Drag: move/pan · Double-click: 2.2×';
  }

  setMode(mode: ReferenceMediaMode): void {
    this.workbench.configureReference({ mode, visible: true });
  }

  onOpacityInput(event: Event, key: 'opacity' | 'pipOpacity'): void {
    const val = Number((event.target as HTMLInputElement).value);
    this.workbench.configureReference({ [key]: val });
  }

  setFreeSpeed(spd: number): void {
    this.freeSpeed.set(spd);
    const vid = this.videoElRef?.nativeElement;
    if (vid) vid.playbackRate = spd;
  }

  nudgeOffset(delta: number): void {
    const r = this.refMedia();
    if (!r) return;
    const next = Number((r.offsetSec + delta).toFixed(2));
    this.workbench.configureReference({ offsetSec: next });
  }

  handleSyncHere(): void {
    const video = this.videoElRef?.nativeElement;
    const animTime =
      this.workbench.getEngine()?.getLivePlaybackClock().timeSec ??
      useBenchStore.getState().animation.timeSec;
    if (!video || !this.activeClipId()) return;
    const nextOffset = Number((video.currentTime - animTime).toFixed(2));
    this.workbench.configureReference({ offsetSec: nextOffset, syncEnabled: true });
  }

  dockToCorner(corner: ReferencePipCorner): void {
    this.workbench.configureReference({ pipCorner: corner, pipX: null, pipY: null });
  }

  resetPipLayout(): void {
    this.minimized.set(false);
    this.applyMediaTransformDirect({ zoom: 1, panX: 0, panY: 0, mirror: false });
    this.workbench.configureReference({
      pipCorner: 'top-right',
      pipScale: 0.34,
      pipHeightRatio: null,
      pipX: null,
      pipY: null,
      pipOpacity: 1,
      zoom: 1,
      panX: 0,
      panY: 0,
      mirror: false,
    });
  }

  stepZoomButton(delta: number): void {
    const cur = this.liveTransform;
    const nextZoom = clamp(Number((cur.zoom + delta).toFixed(2)), 1, 4);
    const next: MediaTransform = {
      zoom: nextZoom,
      panX: nextZoom <= 1.005 ? 0 : clampPanForZoom(cur.panX, nextZoom),
      panY: nextZoom <= 1.005 ? 0 : clampPanForZoom(cur.panY, nextZoom),
      mirror: cur.mirror,
    };
    this.applyMediaTransformDirect(next);
    this.commitTransformDebounced(next, true);
  }

  resetZoomPan(): void {
    const cur = this.liveTransform;
    const next: MediaTransform = { zoom: 1, panX: 0, panY: 0, mirror: cur.mirror };
    this.applyMediaTransformDirect(next);
    this.commitTransformDebounced(next, true);
  }

  handleVideoLoadedMetadata(): void {
    const video = this.videoElRef?.nativeElement;
    if (!video) return;
    setPreservesPitch(video);
    useBenchStore.getState().patchReferenceMedia({
      durationSec: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
      naturalWidth: video.videoWidth > 0 ? video.videoWidth : null,
      naturalHeight: video.videoHeight > 0 ? video.videoHeight : null,
    });
  }

  handleImageLoad(): void {
    const img = this.imgElRef?.nativeElement;
    if (!img) return;
    useBenchStore.getState().patchReferenceMedia({
      naturalWidth: img.naturalWidth > 0 ? img.naturalWidth : null,
      naturalHeight: img.naturalHeight > 0 ? img.naturalHeight : null,
    });
  }

  flushPendingSeek(): void {
    if (this.seekFallbackTimer !== null) {
      window.clearTimeout(this.seekFallbackTimer);
      this.seekFallbackTimer = null;
    }
    const video = this.videoElRef?.nativeElement;
    const target = this.pendingSeekSec;
    if (!video || target === null || video.readyState < 1) return;
    if (video.seeking) {
      this.seekFallbackTimer = window.setTimeout(() => {
        this.seekFallbackTimer = null;
        const v = this.videoElRef?.nativeElement;
        const t = this.pendingSeekSec;
        if (v && t !== null && !v.seeking && Math.abs(v.currentTime - t) > 0.004) {
          this.pendingSeekSec = null;
          try {
            v.currentTime = t;
          } catch {
            // ignore
          }
        }
      }, 110);
      return;
    }
    this.pendingSeekSec = null;
    if (Math.abs(video.currentTime - target) > 0.004) {
      try {
        video.currentTime = target;
      } catch {
        // ignore
      }
    }
  }

  private queueVideoSeek(targetSec: number): void {
    const video = this.videoElRef?.nativeElement;
    if (!video) return;
    const dur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : (useBenchStore.getState().referenceMedia?.durationSec ?? 0);
    this.pendingSeekSec = dur > 0 ? clamp(targetSec, 0, dur) : Math.max(0, targetSec);
    this.flushPendingSeek();
  }

  private safePlayVideo(video: HTMLVideoElement): void {
    if (!video.paused || this.playPending) return;
    this.playPending = true;
    const p = video.play();
    if (p && typeof p.then === 'function') {
      p.then(
        () => {
          this.playPending = false;
        },
        () => {
          this.playPending = false;
        },
      );
    } else {
      this.playPending = false;
    }
  }

  handleTogglePlay(): void {
    const ref = useBenchStore.getState().referenceMedia;
    const video = this.videoElRef?.nativeElement;
    if (!ref || ref.kind !== 'video') return;
    const synced = ref.syncEnabled && Boolean(useBenchStore.getState().animation.activeClipId);
    if (synced) {
      const clock = this.workbench.getEngine()?.getLivePlaybackClock();
      const playingNow = clock ? clock.playing : useBenchStore.getState().animation.playing;
      if (playingNow) this.workbench.pauseAnimation();
      else this.workbench.playAnimation();
    } else if (video) {
      if (video.paused || video.ended) {
        if (video.ended) video.currentTime = 0;
        video.playbackRate = clamp(this.freeSpeed(), 0.25, 4);
        this.safePlayVideo(video);
      } else {
        video.pause();
      }
    }
  }

  handleStep(frames: number): void {
    const ref = useBenchStore.getState().referenceMedia;
    const video = this.videoElRef?.nativeElement;
    if (!ref || ref.kind !== 'video') return;
    const synced = ref.syncEnabled && Boolean(useBenchStore.getState().animation.activeClipId);
    if (synced) {
      this.workbench.stepAnimation(frames);
    } else if (video) {
      if (!video.paused) video.pause();
      const dur = Number.isFinite(video.duration) ? video.duration : (ref.durationSec ?? 0);
      const next = clamp(video.currentTime + frames * FRAME_STEP_SEC, 0, Math.max(dur, 0));
      this.queueVideoSeek(next);
    }
  }

  onScrubBarInput(event: Event): void {
    this.scrubToVideoTime(Number((event.target as HTMLInputElement).value));
  }

  private scrubToVideoTime(targetVideoSec: number): void {
    const ref = useBenchStore.getState().referenceMedia;
    const video = this.videoElRef?.nativeElement;
    if (!ref || ref.kind !== 'video' || !video) return;
    const dur =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (ref.durationSec ?? 0);
    const clampedVideo = dur > 0 ? clamp(targetVideoSec, 0, dur) : Math.max(0, targetVideoSec);
    this.queueVideoSeek(clampedVideo);
    if (this.scrubInputRef?.nativeElement) {
      this.scrubInputRef.nativeElement.value = String(clampedVideo);
    }
    if (this.timeCurrentRef?.nativeElement) {
      this.timeCurrentRef.nativeElement.textContent = formatTime(clampedVideo);
    }
    const synced = ref.syncEnabled && Boolean(useBenchStore.getState().animation.activeClipId);
    if (synced) {
      const clipDur =
        this.workbench.getEngine()?.getLivePlaybackClock().duration ??
        useBenchStore.getState().animation.duration;
      const animTime = clamp(clampedVideo - ref.offsetSec, 0, Math.max(clipDur, 0));
      this.workbench.scrubAnimation(animTime);
    }
  }

  async handleToggleNativePip(): Promise<void> {
    const video = this.videoElRef?.nativeElement;
    if (!video || !this.nativePipSupported) return;
    try {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  }

  private applyMediaTransformDirect(next: MediaTransform): void {
    this.liveTransform = next;
    const css = buildMediaTransformCss(next);
    if (this.videoElRef?.nativeElement) this.videoElRef.nativeElement.style.transform = css;
    if (this.imgElRef?.nativeElement) this.imgElRef.nativeElement.style.transform = css;
    const badge = this.zoomBadgeRef?.nativeElement;
    if (badge) {
      if (next.zoom > 1.01) {
        badge.textContent = `${next.zoom.toFixed(1)}×`;
        badge.style.opacity = '1';
      } else {
        badge.style.opacity = '0';
      }
    }
  }

  private commitTransformDebounced(t: MediaTransform, immediate = false): void {
    if (this.wheelCommitTimer !== null) {
      window.clearTimeout(this.wheelCommitTimer);
      this.wheelCommitTimer = null;
    }
    const patch: ReferenceMediaPatch = {
      zoom: Number(t.zoom.toFixed(3)),
      panX: Number(t.panX.toFixed(4)),
      panY: Number(t.panY.toFixed(4)),
    };
    if (immediate) {
      this.workbench.configureReference(patch);
    } else {
      this.wheelCommitTimer = window.setTimeout(() => {
        this.wheelCommitTimer = null;
        this.workbench.configureReference(patch);
      }, 140);
    }
  }

  private zoomAtClientPoint(
    clientX: number,
    clientY: number,
    nextZoomRaw: number,
    immediateCommit = false,
  ): void {
    const stage = this.mediaStageRef?.nativeElement;
    const cur = this.liveTransform;
    const nextZoom = clamp(nextZoomRaw, 1, 4);

    if (!stage || nextZoom <= 1.005) {
      const reset: MediaTransform = { zoom: 1, panX: 0, panY: 0, mirror: cur.mirror };
      this.applyMediaTransformDirect(reset);
      this.commitTransformDebounced(reset, immediateCommit);
      return;
    }

    const rect = stage.getBoundingClientRect();
    const nx = rect.width > 0 ? (clientX - rect.left) / rect.width - 0.5 : 0;
    const ny = rect.height > 0 ? (clientY - rect.top) / rect.height - 0.5 : 0;
    const scaleRatio = nextZoom / cur.zoom;
    const rawPanX = nx - (nx - cur.panX) * scaleRatio;
    const rawPanY = ny - (ny - cur.panY) * scaleRatio;

    const next: MediaTransform = {
      zoom: nextZoom,
      panX: clampPanForZoom(rawPanX, nextZoom),
      panY: clampPanForZoom(rawPanY, nextZoom),
      mirror: cur.mirror,
    };
    this.applyMediaTransformDirect(next);
    this.commitTransformDebounced(next, immediateCommit);
  }

  private applyPipRectDirect(rect: PipRectPx): void {
    const el = this.pipContainerRef?.nativeElement;
    if (!el) return;
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    el.style.transform = '';
  }

  private commitPipRectToStore(
    rect: PipRectPx,
    vp: { width: number; height: number },
    commitSize: boolean,
  ): void {
    const freeW = Math.max(0, vp.width - rect.width - PIP_PAD_PX * 2);
    const freeH = Math.max(0, vp.height - rect.height - PIP_PAD_PX * 2);
    const pipX = freeW > 1 ? Number(clamp((rect.left - PIP_PAD_PX) / freeW, 0, 1).toFixed(4)) : 0;
    const pipY = freeH > 1 ? Number(clamp((rect.top - PIP_PAD_PX) / freeH, 0, 1).toFixed(4)) : 0;

    const patch: ReferenceMediaPatch = { pipX, pipY };
    if (commitSize) {
      patch.pipScale = Number(clamp(rect.width / vp.width, 0.15, 0.85).toFixed(4));
      if (!this.minimized()) {
        patch.pipHeightRatio = Number(clamp(rect.height / vp.height, 0.15, 0.85).toFixed(4));
      }
    }
    this.workbench.configureReference(patch);
  }

  private computeSnappedPos(
    rawLeft: number,
    rawTop: number,
    width: number,
    height: number,
    vp: { width: number; height: number },
  ): { left: number; top: number } {
    const minL = PIP_PAD_PX;
    const maxL = Math.max(PIP_PAD_PX, vp.width - width - PIP_PAD_PX);
    const minT = PIP_PAD_PX;
    const maxT = Math.max(PIP_PAD_PX, vp.height - height - PIP_PAD_PX);
    let left = clamp(rawLeft, minL, maxL);
    let top = clamp(rawTop, minT, maxT);
    if (Math.abs(left - minL) <= PIP_SNAP_PX) left = minL;
    else if (Math.abs(left - maxL) <= PIP_SNAP_PX) left = maxL;
    if (Math.abs(top - minT) <= PIP_SNAP_PX) top = minT;
    else if (Math.abs(top - maxT) <= PIP_SNAP_PX) top = maxT;
    return { left: Math.round(left), top: Math.round(top) };
  }

  beginPipHeaderDrag(e: PointerEvent): void {
    const ref = useBenchStore.getState().referenceMedia;
    if (!ref || ref.mode !== 'pip') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, input')) return;

    const vp = getViewportRect(this.pipContainerRef?.nativeElement ?? null);
    const startRect = computePipRectFromState(ref, vp, this.minimized());

    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    this.pipGesture = {
      type: 'move',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect,
      currentRect: { ...startRect },
      vp,
      aspectRatio: startRect.width / Math.max(1, startRect.height),
      moved: false,
    };
    this.activeGesture.set('move');
  }

  beginPipResize(handle: ResizeHandle, e: PointerEvent): void {
    const ref = useBenchStore.getState().referenceMedia;
    if (!ref || ref.mode !== 'pip' || this.minimized()) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const vp = getViewportRect(this.pipContainerRef?.nativeElement ?? null);
    const startRect = computePipRectFromState(ref, vp, false);

    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const naturalAspect =
      ref.naturalWidth && ref.naturalHeight && ref.naturalHeight > 0
        ? ref.naturalWidth / ref.naturalHeight
        : startRect.width / Math.max(1, startRect.height - PIP_CHROME_H);

    this.pipGesture = {
      type: 'resize',
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect,
      currentRect: { ...startRect },
      vp,
      aspectRatio: clamp(naturalAspect, 0.35, 3.0),
      moved: false,
    };
    this.activeGesture.set('resize');
  }

  handlePipChromePointerMove(e: PointerEvent): void {
    const sess = this.pipGesture;
    if (!sess) return;
    const dx = e.clientX - sess.startClientX;
    const dy = e.clientY - sess.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) sess.moved = true;

    const { startRect, vp } = sess;
    if (sess.type === 'move') {
      const snapped = this.computeSnappedPos(
        startRect.left + dx,
        startRect.top + dy,
        startRect.width,
        startRect.height,
        vp,
      );
      sess.currentRect = { ...startRect, left: snapped.left, top: snapped.top };
      const el = this.pipContainerRef?.nativeElement;
      if (el) {
        el.style.transform = `translate3d(${snapped.left - startRect.left}px, ${snapped.top - startRect.top}px, 0)`;
      }
      return;
    }

    if (sess.type === 'resize' && sess.handle) {
      const h = sess.handle;
      const maxW = Math.max(PIP_MIN_W, Math.round(vp.width * 0.85));
      const maxH = Math.max(PIP_MIN_H, Math.round(vp.height * 0.85));
      let { left, top, width, height } = startRect;
      const isCorner = h.length === 2;
      const lockAspect = isCorner && !e.shiftKey;
      const chrome = useBenchStore.getState().referenceMedia?.kind === 'video' ? PIP_CHROME_H : 36;

      if (h.includes('e')) {
        width = clamp(startRect.width + dx, PIP_MIN_W, Math.min(maxW, vp.width - startRect.left - PIP_PAD_PX));
      }
      if (h.includes('w')) {
        const rightEdge = startRect.left + startRect.width;
        left = clamp(startRect.left + dx, Math.max(PIP_PAD_PX, rightEdge - maxW), rightEdge - PIP_MIN_W);
        width = rightEdge - left;
      }

      if (lockAspect) {
        const targetH = Math.round(width / sess.aspectRatio + chrome);
        const clampedH = clamp(targetH, PIP_MIN_H, maxH);
        if (h.includes('n')) {
          const bottomEdge = startRect.top + startRect.height;
          top = clamp(bottomEdge - clampedH, PIP_PAD_PX, bottomEdge - PIP_MIN_H);
          height = bottomEdge - top;
        } else {
          height = clamp(clampedH, PIP_MIN_H, Math.min(maxH, vp.height - startRect.top - PIP_PAD_PX));
        }
      } else {
        if (h.includes('s')) {
          height = clamp(startRect.height + dy, PIP_MIN_H, Math.min(maxH, vp.height - startRect.top - PIP_PAD_PX));
        }
        if (h.includes('n')) {
          const bottomEdge = startRect.top + startRect.height;
          top = clamp(startRect.top + dy, Math.max(PIP_PAD_PX, bottomEdge - maxH), bottomEdge - PIP_MIN_H);
          height = bottomEdge - top;
        }
      }

      const nextRect: PipRectPx = {
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
      };
      sess.currentRect = nextRect;
      this.applyPipRectDirect(nextRect);
    }
  }

  handlePipChromePointerUp(e: PointerEvent): void {
    const sess = this.pipGesture;
    if (!sess) return;
    this.pipGesture = null;
    this.activeGesture.set('none');
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    this.applyPipRectDirect(sess.currentRect);
    if (sess.moved) {
      this.commitPipRectToStore(sess.currentRect, sess.vp, sess.type === 'resize');
    }
  }

  handleStagePointerDown(e: PointerEvent): void {
    const ref = useBenchStore.getState().referenceMedia;
    if (!ref) return;
    if (ref.mode === 'ghost' && !this.ghostAlignMode()) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const stage = this.mediaStageRef?.nativeElement;
    if (!stage) return;

    e.preventDefault();
    e.stopPropagation();
    stage.setPointerCapture(e.pointerId);
    this.stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.stagePointers.size === 2) {
      const pts = Array.from(this.stagePointers.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const cur = this.liveTransform;
      this.stageGesture = {
        type: 'pinch',
        startDist: dist,
        startMidX: (pts[0].x + pts[1].x) * 0.5,
        startMidY: (pts[0].y + pts[1].y) * 0.5,
        startZoom: cur.zoom,
        startPanX: cur.panX,
        startPanY: cur.panY,
        stageRect: stage.getBoundingClientRect(),
      };
      this.activeGesture.set('pan');
      return;
    }

    if (this.stagePointers.size > 2) return;

    if (e.shiftKey && ref.kind === 'video' && this.videoElRef?.nativeElement) {
      const video = this.videoElRef.nativeElement;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (ref.durationSec ?? 0);
      if (dur > 0) {
        this.stageGesture = {
          type: 'jog',
          pointerId: e.pointerId,
          startX: e.clientX,
          startTime: video.currentTime,
          duration: dur,
          moved: false,
        };
        this.activeGesture.set('jog');
        return;
      }
    }

    const cur = this.liveTransform;
    if (ref.mode === 'pip' && (e.altKey || cur.zoom <= 1.01)) {
      const vp = getViewportRect(this.pipContainerRef?.nativeElement ?? null);
      const startRect = computePipRectFromState(ref, vp, this.minimized());
      this.stageGesture = {
        type: 'pip-move',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect,
        currentRect: { ...startRect },
        vp,
        moved: false,
      };
      this.activeGesture.set('move');
      return;
    }

    const rect = stage.getBoundingClientRect();
    this.stageGesture = {
      type: 'pan',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cur.panX,
      startPanY: cur.panY,
      stageW: cur.zoom > 1.01 ? Math.max(1, rect.width) : 1,
      stageH: cur.zoom > 1.01 ? Math.max(1, rect.height) : 1,
      moved: false,
    };
    if (cur.zoom > 1.01) this.activeGesture.set('pan');
  }

  handleStagePointerMove(e: PointerEvent): void {
    if (!this.stagePointers.has(e.pointerId)) return;
    this.stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const sess = this.stageGesture;
    if (!sess) return;

    if (sess.type === 'pinch' && this.stagePointers.size >= 2) {
      const pts = Array.from(this.stagePointers.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      const nextZoom = clamp(sess.startZoom * (dist / sess.startDist), 1, 4);
      const w = Math.max(1, sess.stageRect.width);
      const h = Math.max(1, sess.stageRect.height);
      const startNx = (sess.startMidX - sess.stageRect.left) / w - 0.5;
      const startNy = (sess.startMidY - sess.stageRect.top) / h - 0.5;
      const curNx = (midX - sess.stageRect.left) / w - 0.5;
      const curNy = (midY - sess.stageRect.top) / h - 0.5;
      const ratio = nextZoom / sess.startZoom;
      this.applyMediaTransformDirect({
        zoom: nextZoom,
        panX: clampPanForZoom(curNx - (startNx - sess.startPanX) * ratio, nextZoom),
        panY: clampPanForZoom(curNy - (startNy - sess.startPanY) * ratio, nextZoom),
        mirror: this.liveTransform.mirror,
      });
      return;
    }

    if (sess.type === 'jog' && e.pointerId === sess.pointerId) {
      const dx = e.clientX - sess.startX;
      if (Math.abs(dx) > 3) sess.moved = true;
      const nextSec = clamp(sess.startTime + dx * 0.015, 0, sess.duration);
      this.scrubToVideoTime(nextSec);
      const badge = this.jogBadgeRef?.nativeElement;
      if (badge) {
        badge.textContent = `${formatTime(nextSec)} (${formatSignedDelta(nextSec - sess.startTime)})`;
        badge.style.opacity = '1';
      }
      return;
    }

    if (sess.type === 'pip-move' && e.pointerId === sess.pointerId) {
      const dx = e.clientX - sess.startClientX;
      const dy = e.clientY - sess.startClientY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) sess.moved = true;
      if (!sess.moved) return;
      const snapped = this.computeSnappedPos(
        sess.startRect.left + dx,
        sess.startRect.top + dy,
        sess.startRect.width,
        sess.startRect.height,
        sess.vp,
      );
      sess.currentRect = { ...sess.startRect, left: snapped.left, top: snapped.top };
      const el = this.pipContainerRef?.nativeElement;
      if (el) {
        el.style.transform = `translate3d(${snapped.left - sess.startRect.left}px, ${snapped.top - sess.startRect.top}px, 0)`;
      }
      return;
    }

    if (sess.type === 'pan' && e.pointerId === sess.pointerId) {
      const dx = e.clientX - sess.startX;
      const dy = e.clientY - sess.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) sess.moved = true;
      const cur = this.liveTransform;
      if (cur.zoom <= 1.01) return;
      this.applyMediaTransformDirect({
        zoom: cur.zoom,
        panX: clampPanForZoom(sess.startPanX + dx / sess.stageW, cur.zoom),
        panY: clampPanForZoom(sess.startPanY + dy / sess.stageH, cur.zoom),
        mirror: cur.mirror,
      });
    }
  }

  handleStagePointerUp(e: PointerEvent): void {
    const stage = this.mediaStageRef?.nativeElement;
    if (stage && stage.hasPointerCapture(e.pointerId)) {
      stage.releasePointerCapture(e.pointerId);
    }
    this.stagePointers.delete(e.pointerId);

    const sess = this.stageGesture;
    if (!sess) return;

    if (sess.type === 'pinch') {
      if (this.stagePointers.size < 2) {
        this.stageGesture = null;
        this.activeGesture.set('none');
        this.commitTransformDebounced(this.liveTransform, true);
      }
      return;
    }

    if ('pointerId' in sess && sess.pointerId !== e.pointerId) return;
    this.stageGesture = null;
    this.activeGesture.set('none');

    if (sess.type === 'jog') {
      if (this.jogBadgeRef?.nativeElement) this.jogBadgeRef.nativeElement.style.opacity = '0';
      return;
    }

    if (sess.type === 'pip-move') {
      this.applyPipRectDirect(sess.currentRect);
      if (sess.moved) {
        this.commitPipRectToStore(sess.currentRect, sess.vp, false);
        return;
      }
    }

    if (sess.type === 'pan' && sess.moved) {
      if (this.liveTransform.zoom > 1.01) {
        this.commitTransformDebounced(this.liveTransform, true);
      }
      return;
    }

    const now = performance.now();
    const prevTap = this.lastTap;
    if (
      prevTap &&
      now - prevTap.time < 280 &&
      Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 28
    ) {
      this.lastTap = null;
      if (this.clickToggleTimer !== null) {
        window.clearTimeout(this.clickToggleTimer);
        this.clickToggleTimer = null;
      }
      const curZoom = this.liveTransform.zoom;
      this.zoomAtClientPoint(e.clientX, e.clientY, curZoom > 1.15 ? 1 : 2.2, true);
      return;
    }

    this.lastTap = { time: now, x: e.clientX, y: e.clientY };

    const ref = useBenchStore.getState().referenceMedia;
    if (ref?.kind === 'video' && ref.mode !== 'ghost') {
      if (this.clickToggleTimer !== null) window.clearTimeout(this.clickToggleTimer);
      this.clickToggleTimer = window.setTimeout(() => {
        this.clickToggleTimer = null;
        this.handleTogglePlay();
      }, 230);
    }
  }

  beginSplitResize(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const parent = this.splitPanelRef?.nativeElement?.parentElement;
    const vpWidth = parent ? parent.getBoundingClientRect().width : window.innerWidth;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.splitDrag = {
      startX: e.clientX,
      startRatio: this.splitRatio(),
      vpWidth: Math.max(320, vpWidth),
      currentRatio: this.splitRatio(),
    };
    this.activeGesture.set('split');
  }

  moveSplitResize(e: PointerEvent): void {
    const sess = this.splitDrag;
    if (!sess) return;
    const next = clamp(sess.startRatio + (e.clientX - sess.startX) / sess.vpWidth, SPLIT_MIN_RATIO, SPLIT_MAX_RATIO);
    sess.currentRatio = next;
    if (this.splitPanelRef?.nativeElement) {
      this.splitPanelRef.nativeElement.style.width = `${(next * 100).toFixed(2)}%`;
    }
  }

  endSplitResize(e: PointerEvent): void {
    const sess = this.splitDrag;
    if (!sess) return;
    this.splitDrag = null;
    this.activeGesture.set('none');
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    this.splitRatio.set(sess.currentRatio);
    this.workbench.handleViewportResize();
  }

  resetSplitRatio(): void {
    this.splitRatio.set(SPLIT_DEFAULT_RATIO);
    if (this.splitPanelRef?.nativeElement) {
      this.splitPanelRef.nativeElement.style.width = `${(SPLIT_DEFAULT_RATIO * 100).toFixed(2)}%`;
    }
    this.workbench.handleViewportResize();
  }
}
