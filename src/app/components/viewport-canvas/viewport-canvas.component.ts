import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { useBenchStore, type CameraPreset, type SceneObjectSummary, type WardrobePickLevel } from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';
import { BlenderAxisGizmoComponent } from '../blender-axis-gizmo/blender-axis-gizmo.component';
import { ImportCheckBannerComponent } from '../import-check-banner/import-check-banner.component';
import { ModelRepairPanelComponent } from '../model-repair-panel/model-repair-panel.component';
import { ReferenceOverlayComponent } from '../reference-overlay/reference-overlay.component';

const CAMERA_ANGLE_LABELS: Record<CameraPreset | 'custom', string> = {
  perspective: '3/4',
  front: 'Front',
  side: 'Side',
  top: 'Top',
  face: 'Face',
  custom: 'Angle',
};

@Component({
  selector: 'vrm-viewport-canvas',
  standalone: true,
  imports: [
    MatMenuModule,
    MatProgressBarModule,
    MatTooltipModule,
    BlenderAxisGizmoComponent,
    ImportCheckBannerComponent,
    ModelRepairPanelComponent,
    ReferenceOverlayComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
      position: relative;
    }

    .vp-root {
      position: relative;
      display: flex;
      flex: 1 1 auto;
      overflow: hidden;
      user-select: none;
      background: var(--v4-bg-stage);
    }

    .vp-root--inspect {
      background: #2b3038;
    }

    .vp-canvas-wrap {
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
      height: 100%;
    }

    .vp-webgl-mount {
      width: 100%;
      height: 100%;
      touch-action: none;
    }

    .vp-fallback {
      position: absolute;
      inset: 0;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: var(--v4-bg-stage);
    }

    .vp-top-stack {
      pointer-events: none;
      position: absolute;
      top: var(--stage-top-inset, 60px);
      left: calc(var(--stage-left-inset, 8px) + 60px);
      right: var(--stage-right-inset, 8px);
      z-index: 20;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
    }

    .vp-top-stack--has-gizmo {
      right: calc(var(--stage-right-inset, 8px) + 96px);
    }

    @media (min-width: 768px) {
      .vp-top-stack {
        left: 72px;
      }
      .vp-top-stack--has-gizmo {
        right: calc(var(--stage-right-inset, 12px) + 100px);
      }
    }

    .vp-top-meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      max-width: 100%;
    }

    .vp-fps {
      pointer-events: none;
      padding: 6px 10px;
      border-radius: var(--radius-sm);
      font-family: var(--font-family-mono);
      font-size: 11px;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-primary);
      max-width: 100%;
    }

    .vp-fps__sep {
      margin: 0 6px;
      color: var(--v4-text-secondary);
    }

    .vp-pick-anchor {
      pointer-events: none;
      width: 100%;
      display: flex;
      justify-content: center;
    }

    .vp-pick-bar {
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-width: 100%;
      padding: 6px 8px;
      border-radius: var(--radius-md);
      font-size: 12px;
      color: var(--v4-text-primary);
    }

    .vp-pick-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .vp-pick-sub {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--v4-border-subtle);
    }

    .vp-pick-hint {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 4px 0;
      border-top: 1px solid var(--v4-border-subtle);
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .vp-health-btn {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 32px;
      max-width: 100%;
      padding: 0 11px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--color-markdown-alert-warning);
      background: var(--glass-elevated-bg);
      backdrop-filter: var(--glass-blur-elevated);
      -webkit-backdrop-filter: var(--glass-blur-elevated);
      box-shadow: var(--glass-shadow-shell);
      color: var(--color-markdown-alert-warning);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }

    @media (prefers-reduced-transparency: reduce) {
      .vp-health-btn {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
    }

    .vp-gizmo-anchor {
      position: absolute;
      top: var(--stage-top-inset, 60px);
      right: var(--stage-right-inset, 8px);
      z-index: 20;
    }

    .vp-bottom-left {
      pointer-events: none;
      position: absolute;
      top: var(--stage-top-inset, 60px);
      left: var(--stage-left-inset, 8px);
      right: var(--stage-right-inset, 8px);
      bottom: var(--stage-bottom-inset, 70px);
      z-index: 22;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      justify-content: flex-end;
    }

    @media (min-width: 768px) {
      .vp-bottom-left {
        left: 72px;
      }
    }

    /* Optical Frosted Glass Vertical Floating Toolbar (top-left) */
    .vp-m3-toolbar {
      position: absolute;
      top: var(--stage-top-inset, 60px);
      left: var(--stage-left-inset, 8px);
      z-index: 20;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 5px;
      border-radius: var(--radius-pill);
    }

    .vp-m3-toolbar__divider {
      width: 22px;
      height: 1px;
      margin: 2px 0;
      background: var(--glass-rim-outer);
      flex-shrink: 0;
    }

    .vp-m3-tool {
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1px;
      width: 42px;
      height: 42px;
      padding: 0;
      border: 0;
      border-radius: var(--radius-pill);
      background: transparent;
      color: var(--v4-text-secondary);
      cursor: pointer;
      transition: background-color var(--duration-fast) var(--ease-v4-out),
                  color var(--duration-fast) var(--ease-v4-out),
                  transform var(--duration-fast) var(--ease-v4-out);
    }

    @media (min-width: 768px) {
      .vp-m3-tool {
        width: 40px;
        height: 40px;
      }
    }

    .vp-m3-tool:hover {
      background: var(--glass-interactive-hover);
      color: var(--v4-text-primary);
    }

    .vp-m3-tool:active {
      transform: scale(0.94);
    }

    .vp-m3-tool:focus-visible {
      outline: 2px solid var(--v4-composer-focus-ring);
      outline-offset: -2px;
    }

    .vp-m3-tool--active {
      background: var(--glass-active-bg);
      color: var(--v4-text-link);
      box-shadow: inset 0 0 0 1px var(--glass-rim-active), var(--glass-shadow-active);
    }

    .vp-m3-tool--active:hover {
      background: var(--glass-active-bg);
      color: var(--v4-text-link);
    }

    @media (max-width: 767px) {
      .vp-left-flush-mobile {
        left: var(--stage-left-inset, 8px) !important;
      }
    }

    @media (max-height: 540px) {
      .vp-m3-toolbar {
        padding: 4px;
        gap: 2px;
      }
      .vp-m3-tool {
        width: 34px;
        height: 34px;
      }
      .vp-m3-tool__tag {
        font-size: 8px;
      }
      .vp-m3-toolbar__divider {
        width: 18px;
        margin: 1px 0;
      }
    }

    .vp-m3-tool__tag {
      font-family: var(--font-family-mono);
      font-size: 9px;
      font-weight: 500;
      line-height: 1;
      letter-spacing: -0.02em;
    }

    .vp-center-card-anchor {
      pointer-events: none;
      position: absolute;
      left: var(--stage-left-inset, 8px);
      right: var(--stage-right-inset, 8px);
      bottom: calc(var(--stage-bottom-inset, 70px) + 12px);
      z-index: 15;
      display: flex;
      justify-content: center;
      padding: 0 12px;
    }

    @media (min-width: 768px) {
      .vp-center-card-anchor {
        left: 72px;
        bottom: calc(var(--stage-bottom-inset, 12px) + 20px);
        padding: 0;
      }
    }

    .vp-center-card {
      pointer-events: auto;
      width: 100%;
      max-width: 320px;
      padding: 16px;
      border-radius: var(--glass-radius-island);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .vp-hide-mobile {
      display: none;
    }

    @media (min-width: 768px) {
      .vp-hide-mobile {
        display: flex;
      }
    }

    .vp-drop-overlay {
      pointer-events: none;
      position: absolute;
      top: var(--stage-top-inset, 60px);
      left: var(--stage-left-inset, 8px);
      right: var(--stage-right-inset, 8px);
      bottom: var(--stage-bottom-inset, 70px);
      z-index: 30;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: var(--glass-radius-island);
      border: 2px dashed var(--v4-text-link);
      background: var(--glass-shell-bg);
      backdrop-filter: var(--glass-blur-shell);
      -webkit-backdrop-filter: var(--glass-blur-shell);
      box-shadow: var(--glass-shadow-elevated);
      font-size: 14px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    @media (prefers-reduced-transparency: reduce) {
      .vp-drop-overlay {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
    }

    /* Floating Object Context Bar (solid/high-contrast non-blur surface over WebGL) */
    .vp-obj-bar-anchor {
      pointer-events: none;
      position: absolute;
      left: var(--stage-left-inset, 8px);
      right: var(--stage-right-inset, 8px);
      bottom: calc(var(--stage-bottom-inset, 70px) + 8px);
      z-index: 21;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }

    @media (min-width: 768px) {
      .vp-obj-bar-anchor {
        left: 72px;
        bottom: calc(var(--stage-bottom-inset, 12px) + 12px);
      }
    }

    .vp-obj-bar {
      pointer-events: auto;
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      justify-content: flex-start;
      gap: 4px;
      max-width: calc(100vw - 16px);
      overflow-x: auto;
      scrollbar-width: none;
      padding: 5px 8px;
      border-radius: var(--glass-radius-bar, 16px);
      border: 1px solid var(--glass-rim-outer);
      background: var(--v4-bg-surface);
      box-shadow: var(--glass-shadow-shell);
      color: var(--v4-text-primary);
      font-size: 12px;
    }

    .vp-obj-bar::-webkit-scrollbar {
      display: none;
    }

    .vp-obj-bar > * {
      flex-shrink: 0;
    }

    .vp-obj-bar__name {
      max-width: 88px;
      padding: 0 6px 0 4px;
      font-weight: 600;
      font-size: 12px;
      color: var(--v4-text-primary);
    }

    @media (min-width: 768px) {
      .vp-obj-bar {
        max-width: 100%;
      }
      .vp-obj-bar__name {
        max-width: 136px;
      }
    }

    .vp-obj-bar__sep {
      width: 1px;
      height: 18px;
      background: var(--v4-border-subtle);
      margin: 0 2px;
    }

    .vp-drop-toast {
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      border-radius: 10px;
      border: 1px solid var(--glass-rim-outer);
      background: var(--v4-bg-surface);
      box-shadow: var(--glass-shadow-shell);
      color: var(--v4-text-primary);
      font-size: 12px;
      max-width: min(440px, calc(100vw - 24px));
    }
  `,
  template: `
    <div
      class="vp-root"
      [class.vp-root--inspect]="canvasMode() === 'inspect'"
      (dragover)="onDragOver($event)"
      (dragleave)="onDragLeave($event)"
      (drop)="onDrop($event)"
    >
      <!-- Split reference pane sits beside the 3D canvas; mountRef stays intact so WebGL never remounts -->
      @if (isSplitReference()) {
        <vrm-reference-overlay />
      }

      <div class="vp-canvas-wrap">
        <div
          #mountRef
          class="vp-webgl-mount"
          (pointerdown)="onCanvasPointerDown($event)"
          (pointerup)="onCanvasPointerUp($event)"
          (pointercancel)="onCanvasPointerCancel()"
        ></div>

        @if (!isSplitReference()) {
          <vrm-reference-overlay />
        }

        <!-- WebGL unavailable fallback -->
        @if (state.webglUnavailable()) {
          <div class="vp-fallback">
            <div class="ais-card ais-card--padded" style="max-width: 380px; width: 100%">
              <div class="ais-row" style="gap: 8px; font-size: 14px; font-weight: 600">
                <span class="material-symbols-outlined icon-md" style="color: var(--color-v3-error)">error</span>
                <span>3D view unavailable</span>
              </div>
              <p style="margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: var(--v4-text-secondary)">
                Enable hardware acceleration or try another browser.
              </p>
            </div>
          </div>
        }

        <!-- Non-overlapping top HUD zone: FPS readout, Inspect health button, and Wardrobe Pick bar -->
        @if (
          !state.webglUnavailable() &&
          !state.poseSculpt().active &&
          (state.showFps() ||
            showInspectHealthTrigger() ||
            (state.wardrobePickMode() && state.model()))
        ) {
          <div
            class="vp-top-stack"
            [class.vp-top-stack--has-gizmo]="canvasMode() === 'inspect'"
            [class.vp-left-flush-mobile]="state.sheetOpen() || state.repairPanelOpen()"
          >
            @if (state.showFps() || showInspectHealthTrigger()) {
              <div class="vp-top-meta-row">
                @if (state.showFps()) {
                  <div class="vp-fps ais-frosted-hud" aria-live="off">
                    <span>{{ state.perf().fps }} fps</span>
                    <span class="vp-fps__sep">/</span>
                    <span>{{ state.perf().frameMs.toFixed(1) }} ms</span>
                    <span class="vp-fps__sep">/</span>
                    <span>{{ state.perf().dpr }}x</span>
                  </div>
                }

                @if (showInspectHealthTrigger()) {
                  @if (state.modelHealth(); as health) {
                    <button
                      type="button"
                      class="vp-health-btn"
                      title="Inspect detected VRM model issues and stage a real .vrm fix"
                      (click)="workbench.openModelRepair()"
                    >
                      <span class="material-symbols-outlined icon-sm">warning</span>
                      <span class="ais-mono truncate">
                        {{ health.problemCount }} {{ health.problemCount === 1 ? 'issue' : 'issues' }} · Check &amp; fix
                      </span>
                    </button>
                  }
                }
              </div>
            }

            @if (state.wardrobePickMode() && state.model()) {
              <div class="vp-pick-anchor">
                <div role="region" aria-label="3D Wardrobe Pick tools" class="vp-pick-bar ais-frosted-hud ais-enter-popover">
                  <div class="vp-pick-row">
                    <div role="radiogroup" aria-label="Pick scope" class="ais-segmented">
                      @for (scope of scopeItems; track scope.id) {
                        <button
                          type="button"
                          role="radio"
                          [attr.aria-checked]="state.wardrobePickLevel() === scope.id"
                          [title]="scope.title"
                          class="ais-segmented__btn"
                          [class.ais-segmented__btn--active]="state.wardrobePickLevel() === scope.id"
                          (click)="workbench.setWardrobePickLevel(scope.id)"
                        >
                          {{ scope.label }}
                        </button>
                      }
                    </div>

                    <div class="ais-row" style="gap: 4px">
                      <button
                        type="button"
                        [attr.aria-pressed]="state.wardrobeMultiSelect()"
                        title="Keep selecting multiple garments on tap (or hold Shift)"
                        class="ais-btn ais-btn--xs"
                        [class.ais-btn--accent]="state.wardrobeMultiSelect()"
                        [class.ais-btn--outlined]="!state.wardrobeMultiSelect()"
                        (click)="workbench.toggleWardrobeMultiSelect()"
                      >
                        Multi
                      </button>

                      @if (state.wardrobe().canUndo) {
                        <button
                          type="button"
                          class="ais-btn ais-btn--xs ais-btn--outlined"
                          title="Undo last hide/show"
                          aria-label="Undo wardrobe change"
                          (click)="workbench.undoWardrobe()"
                        >
                          <span class="material-symbols-outlined icon-sm">undo</span>
                          <span>Undo</span>
                        </button>
                      }

                      <button
                        type="button"
                        class="ais-btn ais-btn--xs ais-btn--primary"
                        (click)="workbench.exitWardrobePickMode()"
                      >
                        Done
                      </button>
                    </div>
                  </div>

                  @if (pickedCount() > 0) {
                    <div class="vp-pick-sub">
                      <div class="ais-row" style="gap: 6px; min-width: 0; padding-left: 4px">
                        <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-link)">my_location</span>
                        <span style="max-width: 210px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600">
                          {{ pickedLabel() }}
                        </span>
                      </div>

                      <div class="ais-row" style="gap: 4px; flex-wrap: wrap">
                        <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined" (click)="workbench.hideSelectedWardrobe()">
                          <span class="material-symbols-outlined icon-sm">{{ anySelectedVisible() ? 'visibility_off' : 'visibility' }}</span>
                          <span>{{ anySelectedVisible() ? 'Hide' : 'Show' }}</span>
                        </button>

                        <button
                          type="button"
                          [attr.aria-pressed]="isSoloingSelection()"
                          class="ais-btn ais-btn--xs"
                          [class.ais-btn--primary]="isSoloingSelection()"
                          [class.ais-btn--outlined]="!isSoloingSelection()"
                          (click)="workbench.soloSelectedWardrobe()"
                        >
                          Solo
                        </button>

                        <button
                          type="button"
                          class="ais-btn ais-btn--xs ais-btn--outlined"
                          [disabled]="pickExtracting()"
                          (click)="extractSelected()"
                        >
                          <span class="material-symbols-outlined icon-sm">{{ pickExtracting() ? 'progress_activity' : 'deployed_code' }}</span>
                          <span>Extract .glb</span>
                        </button>

                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm"
                          aria-label="Clear selection"
                          title="Clear selection"
                          (click)="workbench.clearWardrobeSelection()"
                        >
                          <span class="material-symbols-outlined icon-sm">close</span>
                        </button>
                      </div>
                    </div>
                  } @else {
                    <div class="vp-pick-hint">
                      <span class="material-symbols-outlined" style="font-size: 14px; color: var(--v4-text-link)">my_location</span>
                      <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                        {{ hoverHintText() }}
                      </span>
                    </div>
                  }
                </div>
              </div>
            }
          </div>
        }

        <!-- Blender-style interactive 3D navigation axis gizmo — Inspect mode only -->
        @if (canvasMode() === 'inspect' && !state.webglUnavailable() && !state.poseSculpt().active) {
          <div class="vp-gizmo-anchor">
            <app-blender-axis-gizmo />
          </div>
        }

        <!-- Non-blocking bottom-left anchor for Import Check banner or Model Repair panel -->
        @if (!state.webglUnavailable() && !state.poseSculpt().active && (state.repairPanelOpen() || showImportBanner())) {
          @if (state.model(); as model) {
            @if (state.modelHealth(); as health) {
              <div
                class="vp-bottom-left"
                [class.vp-hide-mobile]="state.sheetOpen() && !state.repairPanelOpen()"
              >
                @if (state.repairPanelOpen()) {
                  <app-model-repair-panel
                    [open]="state.repairPanelOpen()"
                    [modelId]="model.id"
                    [modelTitle]="model.title"
                    [health]="health"
                    [previewActive]="state.repairPreviewActive()"
                    (focusFeet)="workbench.focusFeet($event)"
                    (resetView)="workbench.resetScene()"
                    (closePanel)="workbench.closeRepairPanel()"
                  />
                } @else if (showImportBanner()) {
                  <app-import-check-banner
                    [modelTitle]="model.title"
                    [health]="health"
                    (reviewAndFix)="workbench.openModelRepair()"
                    (dismiss)="dismissImportBanner(model.id)"
                  />
                }
              </div>
            }
          }
        }

        <!-- Material 3 Vertical Floating Toolbar (top-left) -->
        @if (!state.webglUnavailable() && !state.poseSculpt().active) {
          <div
            role="toolbar"
            aria-orientation="vertical"
            aria-label="Viewport tools"
            class="vp-m3-toolbar ais-frosted-hud ais-enter-popover"
            [class.vp-hide-mobile]="state.sheetOpen() || state.repairPanelOpen()"
          >
            <button
              type="button"
              class="vp-m3-tool"
              [class.vp-m3-tool--active]="state.cameraPreset() !== 'perspective'"
              [attr.aria-label]="'Switch camera angle (current: ' + cameraAngleLabel() + ')'"
              [matTooltip]="'Camera angle: ' + cameraAngleLabel() + ' (click to cycle)'"
              matTooltipPosition="right"
              (click)="workbench.cycleCameraAngle()"
            >
              <span class="material-symbols-outlined icon-sm">3d_rotation</span>
              <span class="vp-m3-tool__tag">{{ cameraAngleLabel() }}</span>
            </button>

            <button
              type="button"
              class="vp-m3-tool"
              [class.vp-m3-tool--active]="isOrtho()"
              [attr.aria-pressed]="isOrtho()"
              [attr.aria-label]="isOrtho() ? 'Switch to Perspective' : 'Switch to Orthographic'"
              [matTooltip]="isOrtho() ? 'Orthographic — click for Perspective' : 'Perspective — click for Orthographic'"
              matTooltipPosition="right"
              (click)="workbench.toggleProjection()"
            >
              <span class="material-symbols-outlined icon-md" [class.filled]="isOrtho()">view_in_ar</span>
            </button>

            @if (canvasMode() === 'inspect') {
              <button
                type="button"
                class="vp-m3-tool"
                [class.vp-m3-tool--active]="wireframe()"
                [attr.aria-pressed]="wireframe()"
                [attr.aria-label]="wireframe() ? 'Disable wireframe' : 'Enable wireframe'"
                matTooltip="Wireframe overlay"
                matTooltipPosition="right"
                (click)="workbench.toggleWireframe()"
              >
                <span class="material-symbols-outlined icon-md">polyline</span>
              </button>
            }

            <span class="vp-m3-toolbar__divider" aria-hidden="true"></span>

            <button
              type="button"
              class="vp-m3-tool"
              [class.vp-m3-tool--active]="captureSaved()"
              aria-label="Capture clean canvas image"
              [matTooltip]="captureSaved() ? 'PNG saved' : 'Capture clean PNG'"
              matTooltipPosition="right"
              (click)="handleCaptureClick()"
            >
              <span class="material-symbols-outlined icon-md" [class.filled]="captureSaved()">
                {{ captureSaved() ? 'check' : 'photo_camera' }}
              </span>
            </button>

            <button
              type="button"
              class="vp-m3-tool"
              aria-label="Reset view"
              matTooltip="Reset view & avatar"
              matTooltipPosition="right"
              (click)="workbench.resetScene()"
            >
              <span class="material-symbols-outlined icon-md">restart_alt</span>
            </button>
          </div>
        }

        <!-- Quiet zero-state card -->
        @if (showEmpty()) {
          <div class="vp-center-card-anchor" [class.vp-hide-mobile]="state.sheetOpen()">
            <div class="vp-center-card ais-frosted-hud ais-enter-popover">
              <button
                type="button"
                class="ais-btn ais-btn--primary ais-btn--block"
                matTooltip="Select one or more .vrm files"
                (click)="workbench.openFilePicker()"
              >
                <span class="material-symbols-outlined icon-md">folder_open</span>
                <span>Open models</span>
              </button>

              <button type="button" class="ais-btn ais-btn--outlined ais-btn--block" (click)="workbench.loadSample()">
                <span class="material-symbols-outlined icon-md">download</span>
                <span>{{ state.sampleCached() ? 'Load sample' : 'Try sample' }}</span>
              </button>

              @if (state.models().length > 0) {
                <button type="button" class="ais-btn ais-btn--ghost ais-btn--block" (click)="workbench.openLibrary()">
                  <span class="material-symbols-outlined icon-sm">layers</span>
                  <span>Models ({{ state.models().length }})</span>
                </button>
              }
            </div>
          </div>
        }

        <!-- Loading progress card -->
        @if (isLoading()) {
          <div class="vp-center-card-anchor" [class.vp-hide-mobile]="state.sheetOpen()">
            <div role="status" aria-live="polite" class="vp-center-card ais-frosted-hud ais-enter-popover">
              <div class="ais-row-between" style="font-size: 13px; font-weight: 500">
                <span class="ais-row" style="min-width: 0; gap: 8px">
                  <svg class="ais-oaas-spinner" viewBox="0 0 66 66" aria-hidden="true">
                    <circle class="ais-oaas-spinner__path" cx="33" cy="33" r="30" fill="none" stroke-width="6"></circle>
                  </svg>
                  <span class="truncate">
                    {{ state.loadStatus().label || 'Opening model' }}
                  </span>
                </span>
                @if (loadProgressPct() !== null) {
                  <span class="ais-mono" style="font-size: 12px; color: var(--v4-text-secondary); flex-shrink: 0">
                    {{ loadProgressPct() }}%
                  </span>
                }
              </div>
              <mat-progress-bar
                class="ais-progress"
                [mode]="loadProgressPct() !== null ? 'determinate' : 'indeterminate'"
                [value]="loadProgressPct() ?? 0"
              />
            </div>
          </div>
        }

        <!-- Error state card -->
        @if (state.loadStatus().phase === 'error') {
          <div class="vp-center-card-anchor" [class.vp-hide-mobile]="state.sheetOpen()">
            <div
              role="alert"
              class="vp-center-card ais-frosted-hud ais-enter-popover"
              style="max-width: 340px; border-color: var(--color-v3-error)"
            >
              <div class="ais-row-between" style="align-items: flex-start">
                <div class="ais-row" style="align-items: flex-start; gap: 8px">
                  <span class="material-symbols-outlined icon-md" style="color: var(--color-v3-error); margin-top: 1px">error</span>
                  <div>
                    <div style="font-size: 13px; font-weight: 600">Couldn't open model</div>
                    <p style="margin: 4px 0 0; font-size: 12px; line-height: 1.45; color: var(--v4-text-secondary)">
                      {{ state.loadStatus().error || "This file couldn't be opened as a VRM model." }}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  aria-label="Dismiss error"
                  title="Dismiss"
                  (click)="workbench.dismissError()"
                >
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              </div>
              <button
                type="button"
                class="ais-btn ais-btn--primary ais-btn--block"
                (click)="dismissAndOpenFile()"
              >
                <span class="material-symbols-outlined icon-md">folder_open</span>
                <span>Open file</span>
              </button>
            </div>
          </div>
        }
        <!-- Floating Object Context Bar & Context Drop Toast -->
        @if (!state.webglUnavailable() && !state.poseSculpt().active && (selectedSceneObject() || workbench.sceneDropPrompt())) {
          <div class="vp-obj-bar-anchor" [class.vp-hide-mobile]="state.sheetOpen()">
            @if (workbench.sceneDropPrompt(); as dropPrompt) {
              <div class="vp-drop-toast" role="status" aria-live="polite">
                <span class="truncate">
                  @if (dropPrompt.hitObjectName) {
                    Placed {{ dropPrompt.objectName }} on {{ dropPrompt.hitObjectName }}
                  } @else {
                    Added {{ dropPrompt.objectName }}
                  }
                </span>
                @if (dropPrompt.nearAvatarHand && state.model()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--primary"
                    (click)="workbench.attachSceneObject(dropPrompt.objectId, { type: 'bone', bone: 'rightHand' }, { snapGripToBone: true, preserveWorldPose: false })"
                  >
                    Attach to R Hand
                  </button>
                }
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  aria-label="Dismiss drop notice"
                  (click)="workbench.dismissSceneDropPrompt()"
                >
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              </div>
            }

            @if (selectedSceneObject(); as selObj) {
              <div class="vp-obj-bar" role="toolbar" aria-label="Selected scene object tools">
                <span class="vp-obj-bar__name truncate" [title]="selObj.name">{{ selObj.name }}</span>
                <span class="vp-obj-bar__sep" aria-hidden="true"></span>

                <div class="ais-segmented" role="radiogroup" aria-label="Gizmo mode">
                  <button
                    type="button"
                    role="radio"
                    class="ais-segmented__btn"
                    [class.ais-segmented__btn--active]="state.sceneObjects().transformMode === 'translate'"
                    [attr.aria-checked]="state.sceneObjects().transformMode === 'translate'"
                    title="Move object"
                    (click)="workbench.selectSceneObject(selObj.id, 'translate')"
                  >
                    Move
                  </button>
                  <button
                    type="button"
                    role="radio"
                    class="ais-segmented__btn"
                    [class.ais-segmented__btn--active]="state.sceneObjects().transformMode === 'rotate'"
                    [attr.aria-checked]="state.sceneObjects().transformMode === 'rotate'"
                    title="Rotate object"
                    (click)="workbench.selectSceneObject(selObj.id, 'rotate')"
                  >
                    Rot
                  </button>
                  <button
                    type="button"
                    role="radio"
                    class="ais-segmented__btn"
                    [class.ais-segmented__btn--active]="state.sceneObjects().transformMode === 'scale'"
                    [attr.aria-checked]="state.sceneObjects().transformMode === 'scale'"
                    title="Scale object"
                    (click)="workbench.selectSceneObject(selObj.id, 'scale')"
                  >
                    Scale
                  </button>
                </div>

                <span class="vp-obj-bar__sep" aria-hidden="true"></span>

                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--tonal"
                  [disabled]="selObj.locked"
                  title="Snap bottom to floor Y=0"
                  (click)="workbench.groundSceneObject(selObj.id, 0)"
                >
                  Ground
                </button>

                @if (state.model()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--tonal"
                    [matMenuTriggerFor]="vpAttachMenu"
                    title="Attach object to avatar bone or detach to world"
                  >
                    <span>{{ selObj.parent.type === 'bone' ? selObj.parent.bone : 'Attach' }}</span>
                    <span class="material-symbols-outlined icon-sm">expand_more</span>
                  </button>
                  <mat-menu #vpAttachMenu="matMenu" yPosition="above" class="ais-menu-panel">
                    <button mat-menu-item (click)="workbench.attachSceneObject(selObj.id, { type: 'world' }, { preserveWorldPose: true })">
                      Detach to World
                    </button>
                    <button mat-menu-item (click)="workbench.attachSceneObject(selObj.id, { type: 'bone', bone: 'rightHand' }, { snapGripToBone: true, preserveWorldPose: false })">
                      Right Hand
                    </button>
                    <button mat-menu-item (click)="workbench.attachSceneObject(selObj.id, { type: 'bone', bone: 'leftHand' }, { snapGripToBone: true, preserveWorldPose: false })">
                      Left Hand
                    </button>
                    <button mat-menu-item (click)="workbench.attachSceneObject(selObj.id, { type: 'bone', bone: 'head' }, { preserveWorldPose: true })">
                      Head
                    </button>
                    <button mat-menu-item (click)="workbench.attachSceneObject(selObj.id, { type: 'bone', bone: 'upperChest' }, { preserveWorldPose: true })">
                      Chest
                    </button>
                  </mat-menu>
                }

                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  [attr.aria-label]="selObj.locked ? 'Unlock object' : 'Lock object'"
                  [title]="selObj.locked ? 'Unlock' : 'Lock'"
                  (click)="workbench.updateSceneObject(selObj.id, { locked: !selObj.locked })"
                >
                  <span class="material-symbols-outlined icon-sm">{{ selObj.locked ? 'lock' : 'lock_open' }}</span>
                </button>

                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  aria-label="Replace object mesh"
                  title="Replace mesh"
                  (click)="workbench.openReplaceMeshPicker(selObj.id)"
                >
                  <span class="material-symbols-outlined icon-sm">swap_horiz</span>
                </button>

                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger"
                  [disabled]="selObj.locked"
                  aria-label="Delete selected object"
                  title="Delete (Del)"
                  (click)="workbench.removeSceneObject(selObj.id)"
                >
                  <span class="material-symbols-outlined icon-sm">delete</span>
                </button>

                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  aria-label="Deselect object"
                  title="Deselect (Esc)"
                  (click)="workbench.selectSceneObject(null)"
                >
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              </div>
            }
          </div>
        }
      </div>

      @if (isDraggingOver()) {
        <div class="vp-drop-overlay ais-enter-popover">Drop models, props, animations, or reference media</div>
      }
    </div>
  `,
})
export class ViewportCanvasComponent implements AfterViewInit {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  @ViewChild('mountRef', { static: true }) mountRef!: ElementRef<HTMLDivElement>;

  readonly isDraggingOver = signal(false);
  readonly captureSaved = signal(false);
  readonly pickExtracting = signal(false);

  private canvasTapStart: { x: number; y: number; time: number; pointerId: number } | null = null;

  protected readonly scopeItems: ReadonlyArray<{
    id: WardrobePickLevel;
    label: string;
    title: string;
  }> = [
    { id: 'mesh', label: 'Mesh', title: 'Select whole garment or mesh object' },
    { id: 'material', label: 'Material', title: 'Select a single material slot' },
    { id: 'piece', label: 'Piece', title: 'Select an individual disconnected 3D piece' },
  ];

  readonly canvasMode = computed(() => this.state.inspect().canvasMode);
  readonly wireframe = computed(() => this.state.inspect().wireframe);
  readonly isOrtho = computed(() => this.state.cameraProjection() === 'orthographic');
  readonly cameraAngleLabel = computed(() => CAMERA_ANGLE_LABELS[this.state.cameraPreset()]);

  readonly isLoading = computed(() => {
    const phase = this.state.loadStatus().phase;
    return phase === 'downloading' || phase === 'parsing';
  });

  readonly loadProgressPct = computed(() => {
    const p = this.state.loadStatus().progress;
    return typeof p === 'number' ? Math.max(8, Math.round(p * 100)) : null;
  });

  readonly selectedSceneObject = computed<SceneObjectSummary | null>(() => {
    const so = this.state.sceneObjects();
    if (!so.selectedObjectId) return null;
    return so.objects.find((o) => o.id === so.selectedObjectId) ?? null;
  });

  readonly showEmpty = computed(
    () =>
      !this.state.model() &&
      this.state.sceneObjects().objects.length === 0 &&
      !this.isLoading() &&
      this.state.loadStatus().phase !== 'error' &&
      !this.state.webglUnavailable(),
  );

  readonly isSplitReference = computed(() => {
    const r = this.state.referenceMedia();
    return Boolean(r?.visible && r.mode === 'split');
  });

  readonly showImportBanner = computed(() => {
    const model = this.state.model();
    const health = this.state.modelHealth();
    return Boolean(
      model &&
        health &&
        health.problemCount > 0 &&
        this.state.importCheckDismissedId() !== model.id &&
        !this.state.repairPanelOpen() &&
        !this.isLoading() &&
        !this.state.webglUnavailable(),
    );
  });

  readonly showInspectHealthTrigger = computed(() => {
    const model = this.state.model();
    const health = this.state.modelHealth();
    return Boolean(
      this.canvasMode() === 'inspect' &&
        model &&
        health &&
        health.problemCount > 0 &&
        !this.state.repairPanelOpen() &&
        !this.showImportBanner() &&
        !this.isLoading() &&
        !this.state.webglUnavailable(),
    );
  });

  readonly pickedCount = computed(() => this.state.wardrobeSelectedIds().length);

  readonly pickedLabel = computed(() => {
    const ids = this.state.wardrobeSelectedIds();
    if (ids.length === 0) return null;
    if (ids.length > 1) return `${ids.length} selected`;
    const singleTarget = this.workbench.getEngine()?.describeWardrobeTarget(ids[0]) ?? null;
    if (!singleTarget) return '1 selected';
    return singleTarget.level === 'mesh' && singleTarget.materialCount > 1
      ? `${singleTarget.label} (${singleTarget.materialCount})`
      : singleTarget.label;
  });

  readonly isSoloingSelection = computed(() => {
    const ids = this.state.wardrobeSelectedIds();
    const soloIds = this.state.wardrobe().soloIds;
    return (
      ids.length > 0 &&
      Boolean(soloIds) &&
      soloIds!.length === ids.length &&
      ids.every((id) => soloIds!.includes(id))
    );
  });

  readonly anySelectedVisible = computed(() => {
    const ids = this.state.wardrobeSelectedIds();
    if (ids.length === 0) return true;
    const w = this.state.wardrobe();
    return ids.some((id) => {
      const g = w.groups.find((gr) => gr.id === id);
      if (g) return g.visibility !== 'hidden';
      const it = w.items.find((i) => i.id === id);
      if (it) return it.visible;
      return !w.hiddenPieces.some((p) => p.id === id);
    });
  });

  readonly hoverHintText = computed(() => {
    const t = this.state.wardrobeHoveredTarget();
    if (!t) return 'Click avatar to select · Shift or Multi for multiple';
    return `${t.label}${t.level === 'mesh' && t.materialCount > 1 ? ` (${t.materialCount})` : ''}`;
  });

  ngAfterViewInit(): void {
    this.workbench.mountViewport(this.mountRef.nativeElement);
  }

  onCanvasPointerDown(e: PointerEvent): void {
    if (window.innerWidth >= 768 || !this.state.sheetOpen() || this.state.wardrobePickMode()) {
      this.canvasTapStart = null;
      return;
    }
    if (!e.isPrimary) {
      // Multi-touch (pinch/pan) cancels single-tap dismiss
      this.canvasTapStart = null;
      return;
    }
    this.canvasTapStart = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      pointerId: e.pointerId,
    };
  }

  onCanvasPointerUp(e: PointerEvent): void {
    const start = this.canvasTapStart;
    this.canvasTapStart = null;
    if (!start || start.pointerId !== e.pointerId) return;
    if (window.innerWidth >= 768 || !this.state.sheetOpen() || this.state.wardrobePickMode()) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const elapsed = performance.now() - start.time;
    if (dx * dx + dy * dy <= 64 && elapsed < 350) {
      useBenchStore.getState().setSheetOpen(false);
    }
  }

  onCanvasPointerCancel(): void {
    this.canvasTapStart = null;
  }

  onDragOver(e: DragEvent): void {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (!this.isDraggingOver()) this.isDraggingOver.set(true);
  }

  onDragLeave(e: DragEvent): void {
    const target = e.currentTarget as HTMLElement | null;
    if (target?.contains(e.relatedTarget as Node | null)) return;
    this.isDraggingOver.set(false);
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.isDraggingOver.set(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0) {
      void this.workbench.dropFiles(files, { x: e.clientX, y: e.clientY });
    }
  }

  async handleCaptureClick(): Promise<void> {
    const ok = await this.workbench.captureCanvas();
    if (ok) {
      this.captureSaved.set(true);
      window.setTimeout(() => this.captureSaved.set(false), 1400);
    }
  }

  async extractSelected(): Promise<void> {
    this.pickExtracting.set(true);
    try {
      await this.workbench.extractSelectedWardrobeGlb();
    } finally {
      this.pickExtracting.set(false);
    }
  }

  dismissAndOpenFile(): void {
    this.workbench.dismissError();
    this.workbench.openFilePicker();
  }

  dismissImportBanner(modelId: string): void {
    useBenchStore.getState().setImportCheckDismissedId(modelId);
  }
}
