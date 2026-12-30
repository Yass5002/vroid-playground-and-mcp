import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTabsModule } from '@angular/material/tabs';
import {
  DEFAULT_INSPECT_SETTINGS,
  DEFAULT_SAMPLE_URL,
  formatByteSize,
  type CameraPreset,
  type CameraProjection,
  type DisplayUnit,
  type DprPreset,
  type LoadedAnimationClipInfo,
  type ModelLibraryItem,
  type ReferenceMediaMode,
  type SheetTab,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';
import { LookTabComponent } from '../look-tab/look-tab.component';
import { PoseTelemetryCardComponent } from '../pose-telemetry-card/pose-telemetry-card.component';
import { SceneTabComponent } from '../scene-tab/scene-tab.component';
import { StudioColorPickerComponent } from '../studio-color-picker/studio-color-picker.component';

const TAB_ORDER: readonly SheetTab[] = ['model', 'scene', 'look', 'animation', 'settings'];
const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2] as const;

@Component({
  selector: 'app-inspector-tabs',
  standalone: true,
  imports: [
    FormsModule,
    MatTabsModule,
    MatMenuModule,
    MatSlideToggleModule,
    MatProgressBarModule,
    LookTabComponent,
    PoseTelemetryCardComponent,
    SceneTabComponent,
    StudioColorPickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-tab-group
      class="ais-tabs"
      animationDuration="120ms"
      [selectedIndex]="selectedTabIndex()"
      (selectedIndexChange)="onTabIndexChange($event)"
    >
      <!-- MODEL TAB -->
      <mat-tab label="Model">
        <div class="tab-pane">
          <div class="btn-grid-2">
            <button
              type="button"
              class="ais-btn"
              [class.ais-btn--primary]="!(isModelLoading() && !isImportingFile())"
              [class.ais-btn--tonal]="isModelLoading() && !isImportingFile()"
              [disabled]="isModelLoading()"
              [attr.aria-busy]="isImportingFile()"
              title="Select one or more .vrm files"
              (click)="workbench.openFilePicker()"
            >
              <span class="material-symbols-outlined icon-sm" [class.spin]="isImportingFile()">
                {{ isImportingFile() ? 'progress_activity' : 'folder_open' }}
              </span>
              <span>{{ isImportingFile() ? 'Opening…' : 'Open models' }}</span>
            </button>

            <button
              type="button"
              class="ais-btn ais-btn--tonal"
              [disabled]="isModelLoading()"
              [attr.aria-busy]="isLoadingSample()"
              (click)="workbench.loadSample()"
            >
              <span class="material-symbols-outlined icon-sm" [class.spin]="isLoadingSample()">
                {{ isLoadingSample() ? 'progress_activity' : 'download' }}
              </span>
              <span>{{ isLoadingSample() ? 'Loading…' : 'Load sample' }}</span>
            </button>
          </div>

          @if (isModelLoading() && !loadingModelId()) {
            <div role="status" aria-live="polite" class="ais-card ais-card--padded mobile-only">
              <div class="ais-row-between progress-head">
                <span class="truncate progress-label">
                  {{ state.loadStatus().label || 'Opening model' }}
                </span>
                @if (progressPercent() !== null) {
                  <span class="mono muted-text">{{ progressPercent() }}%</span>
                }
              </div>
              <mat-progress-bar
                class="ais-progress"
                [mode]="progressPercent() !== null ? 'determinate' : 'indeterminate'"
                [value]="progressPercent() ?? 0"
              />
            </div>
          }

          @if (state.loadStatus().phase === 'error') {
            <div role="alert" class="ais-notice ais-notice--error notice-row mobile-only">
              <span>
                {{ state.loadStatus().error || "This file couldn't be opened as a VRM model." }}
              </span>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="workbench.dismissError()"
                aria-label="Dismiss"
              >
                <span class="material-symbols-outlined icon-sm">close</span>
              </button>
            </div>
          }

          @if (state.libraryNotice(); as notice) {
            <div role="status" class="ais-notice notice-row">
              <span class="notice-text">{{ notice }}</span>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="state.store.setLibraryNotice(null)"
                aria-label="Dismiss"
              >
                <span class="material-symbols-outlined icon-sm">close</span>
              </button>
            </div>
          }

          @if (state.models().length > 0) {
            <section class="list-section">
              <div class="list-header">
                <h2 class="list-title">Models ({{ state.models().length }})</h2>
                <span class="mono muted-text">
                  {{ formatBytes(state.libraryStats().modelBytes) }}
                </span>
              </div>

              <div class="list-stack" role="radiogroup" aria-label="Models">
                <button
                  type="button"
                  role="radio"
                  class="radio-row"
                  [class.radio-row--active]="isNoModelSelected()"
                  [attr.aria-checked]="isNoModelSelected()"
                  (click)="!isNoModelSelected() && workbench.unloadModel()"
                >
                  <span
                    class="material-symbols-outlined icon-sm"
                    [class.accent-icon]="isNoModelSelected()"
                    [class.muted-icon]="!isNoModelSelected()"
                  >
                    {{ isNoModelSelected() ? 'check_circle' : 'radio_button_unchecked' }}
                  </span>
                  <span class="row-title">None</span>
                </button>

                @for (item of state.models(); track item.id) {
                  <div
                    class="entity-card"
                    [class.entity-card--active]="
                      item.id === state.activeModelId() || loadingModelId() === item.id
                    "
                  >
                    @if (editingModelId() === item.id) {
                      <form class="inline-form" (ngSubmit)="commitModelRename(item.id)">
                        <input
                          type="text"
                          class="ais-input ais-input--sm flex-1"
                          [ngModel]="modelNameDraft()"
                          (ngModelChange)="modelNameDraft.set($event)"
                          name="modelRename"
                          [attr.aria-label]="'Rename ' + item.name"
                          maxlength="160"
                          (keydown.escape)="editingModelId.set(null)"
                        />
                        <button
                          type="submit"
                          class="ais-icon-btn ais-icon-btn--sm confirm-btn"
                          aria-label="Save name"
                        >
                          <span class="material-symbols-outlined icon-sm">check</span>
                        </button>
                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm"
                          (click)="editingModelId.set(null)"
                          aria-label="Cancel"
                        >
                          <span class="material-symbols-outlined icon-sm">close</span>
                        </button>
                      </form>
                    } @else {
                      <div class="entity-top">
                        <button
                          type="button"
                          role="radio"
                          class="entity-select"
                          [attr.aria-checked]="item.id === state.activeModelId()"
                          [attr.aria-busy]="loadingModelId() === item.id"
                          [disabled]="isModelLoading()"
                          (click)="selectModelIfIdle(item.id)"
                        >
                          <span
                            class="thumb-box"
                            [class.thumb-box--active]="
                              item.id === state.activeModelId() || loadingModelId() === item.id
                            "
                            [class.ms-skeleton]="loadingModelId() === item.id && !thumbnailFor(item)"
                          >
                            @if (thumbnailFor(item); as thumb) {
                              <img [src]="thumb" alt="" class="thumb-img" loading="lazy" />
                            } @else {
                              <span class="material-symbols-outlined muted-icon">person</span>
                            }
                            @if (loadingModelId() === item.id) {
                              <span class="thumb-overlay">
                                <span class="material-symbols-outlined icon-sm spin">
                                  progress_activity
                                </span>
                              </span>
                            } @else if (item.id === state.activeModelId()) {
                              <span class="thumb-badge">
                                <span class="material-symbols-outlined thumb-check">check</span>
                              </span>
                            }
                          </span>

                          <div class="entity-info">
                            <p class="row-title truncate" [title]="item.name">{{ item.name }}</p>
                            <div class="meta-line mono">
                              <span>VRM {{ item.vrmVersion }}</span>
                              <span>{{ formatBytes(item.sizeBytes) }}</span>
                              @if (loadingModelId() === item.id) {
                                <span>Opening…</span>
                              }
                            </div>
                            @if (
                              item.id === state.activeModelId() &&
                              state.model();
                              as activeModel
                            ) {
                              @if (loadingModelId() !== item.id) {
                                <div class="meta-line mono">
                                  <span>{{ activeModel.height.toFixed(2) }} m</span>
                                  <span>{{ formatTriangles(activeModel.triangleCount) }}</span>
                                  <span>{{ activeModel.boneCount }} bones</span>
                                </div>
                                <div class="meta-line mono">
                                  <span>{{ activeModel.springBoneCount }} springs</span>
                                  <span>{{ activeModel.materialCount }} mats</span>
                                  <span>{{ activeModel.drawCalls }} draws</span>
                                  <span>{{ formatBytes(activeModel.textureMemoryBytes) }} tex</span>
                                </div>
                              }
                            }
                          </div>
                        </button>

                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm"
                          [disabled]="loadingModelId() === item.id"
                          [matMenuTriggerFor]="modelMenu"
                          [attr.aria-label]="'Actions for ' + item.name"
                          title="Actions"
                        >
                          <span class="material-symbols-outlined icon-sm">more_horiz</span>
                        </button>

                        <mat-menu #modelMenu="matMenu" xPosition="before" class="ais-menu-panel">
                          @if (item.id === state.activeModelId()) {
                            <button
                              mat-menu-item
                              [disabled]="isModelLoading()"
                              (click)="workbench.unloadModel()"
                            >
                              Deselect
                            </button>
                          } @else {
                            <button
                              mat-menu-item
                              [disabled]="isModelLoading()"
                              (click)="workbench.selectModel(item.id)"
                            >
                              Select
                            </button>
                          }
                          <button
                            mat-menu-item
                            [disabled]="loadingModelId() === item.id"
                            (click)="workbench.openModelInfo(item.id)"
                          >
                            Information
                          </button>
                          <button
                            mat-menu-item
                            [disabled]="isModelLoading()"
                            (click)="workbench.openModelRepair(item.id)"
                          >
                            Check &amp; fix
                          </button>
                          <button
                            mat-menu-item
                            [disabled]="loadingModelId() === item.id"
                            (click)="startRenameModel(item)"
                          >
                            Rename
                          </button>
                          <button
                            mat-menu-item
                            class="ais-menu-item--danger"
                            [disabled]="loadingModelId() === item.id"
                            (click)="workbench.removeModel(item.id, false)"
                          >
                            Delete
                          </button>
                        </mat-menu>
                      </div>

                      @if (
                        item.id === state.activeModelId() &&
                        state.model() &&
                        state.modelHealth();
                        as health
                      ) {
                        @if (loadingModelId() !== item.id) {
                          <div class="health-row">
                            <div class="health-status">
                              @if (health.problemCount > 0) {
                                <span class="material-symbols-outlined icon-sm warn-icon">
                                  warning
                                </span>
                                <span class="warn-text truncate">
                                  {{ health.problemCount }}
                                  {{ health.problemCount === 1 ? 'issue' : 'issues' }} detected
                                </span>
                              } @else {
                                <span class="material-symbols-outlined icon-sm ok-icon">
                                  check_circle
                                </span>
                                <span class="muted-text truncate">All checks passed</span>
                              }
                            </div>
                            <button
                              type="button"
                              class="ais-btn ais-btn--xs"
                              [class.ais-btn--primary]="health.problemCount > 0"
                              [class.ais-btn--tonal]="health.problemCount === 0"
                              (click)="workbench.openModelRepair(item.id)"
                            >
                              <span class="material-symbols-outlined icon-sm">build</span>
                              <span>{{ health.problemCount > 0 ? 'Check & fix' : 'Report' }}</span>
                            </button>
                          </div>
                        }
                      }

                      @if (loadingModelId() === item.id) {
                        <mat-progress-bar class="ais-progress row-progress" mode="indeterminate" />
                      }
                    }
                  </div>
                }
              </div>
            </section>
          } @else {
            <p class="empty-hint">Drop one or more .vrm files anywhere on the viewport or load the sample.</p>
          }
        </div>
      </mat-tab>

      <!-- SCENE TAB -->
      <mat-tab>
        <ng-template mat-tab-label>
          <span>Scene</span>
          @if (state.sceneObjects().objects.length > 0) {
            <span class="tab-dot"></span>
          }
        </ng-template>
        <app-scene-tab />
      </mat-tab>

      <!-- LOOK TAB -->
      <mat-tab>
        <ng-template mat-tab-label>
          <span>Look</span>
          @if (state.look().changedCount > 0) {
            <span class="tab-dot"></span>
          }
        </ng-template>
        <app-look-tab />
      </mat-tab>

      <!-- ANIMATION TAB -->
      <mat-tab label="Animation">
        <div class="tab-pane">
          <div class="anim-actions">
            <div class="anim-top-row">
              <button
                type="button"
                class="ais-btn ais-btn--primary flex-1"
                title="Select one or more animation files"
                (click)="workbench.openAnimationPicker()"
              >
                <span class="material-symbols-outlined icon-sm">movie</span>
                <span>Open animations</span>
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--tonal"
                (click)="workbench.openReferencePicker()"
                title="Attach reference video or pose image"
              >
                <span class="material-symbols-outlined icon-sm">image</span>
                <span>Ref</span>
              </button>
            </div>

            @if (activeClip()?.retargetable || state.model()) {
              <div
                class="anim-tools-row"
                [class.anim-tools-row--3]="activeClip()?.retargetable && state.model()"
              >
                @if (activeClip(); as clip) {
                  @if (clip.retargetable) {
                    <button
                      type="button"
                      class="ais-btn ais-btn--sm ais-btn--tonal"
                      (click)="workbench.openRetarget(clip.id)"
                      title="Polish active animation"
                    >
                      <span class="material-symbols-outlined icon-sm">tune</span>
                      <span>Polish</span>
                    </button>
                  }
                }
                @if (state.model()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--sm ais-btn--accent"
                    (click)="workbench.openSculpt()"
                    title="Enter full-viewport PBIK Sculpt Studio (drag handles to pose & animate)"
                  >
                    <span class="material-symbols-outlined icon-sm">accessibility_new</span>
                    <span>Sculpt</span>
                  </button>
                  <button
                    type="button"
                    class="ais-btn ais-btn--sm"
                    [class.ais-btn--accent]="state.poseCardOpen()"
                    [class.ais-btn--tonal]="!state.poseCardOpen()"
                    [attr.aria-expanded]="state.poseCardOpen()"
                    (click)="workbench.togglePoseCard()"
                    title="Toggle pose telemetry card"
                  >
                    <span class="material-symbols-outlined icon-sm">my_location</span>
                    <span>Pose</span>
                  </button>
                }
              </div>
            }
          </div>

          @if (state.model()) {
            <app-pose-telemetry-card
              [open]="state.poseCardOpen()"
              [telemetry]="workbench.poseTelemetry()"
              [error]="workbench.poseError()"
              [unit]="state.inspect().unit"
              [includeAllBones]="workbench.poseIncludeAllBones()"
              (toggleOpen)="workbench.togglePoseCard()"
              (toggleAllBones)="workbench.poseIncludeAllBones.set($event)"
              (refreshPose)="workbench.refreshPoseTelemetry()"
            />
          }

          @if (state.referenceMedia(); as refMedia) {
            <div class="ref-chip">
              <span class="truncate ref-name" [title]="refMedia.name">{{ refMedia.name }}</span>
              <div class="ais-row">
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--outlined mono"
                  (click)="cycleReferenceMode()"
                  title="Switch reference layout mode"
                >
                  {{ refMedia.mode.toUpperCase() }}
                </button>
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  (click)="workbench.configureReference({ visible: !refMedia.visible })"
                  [attr.aria-label]="refMedia.visible ? 'Hide reference' : 'Show reference'"
                  [title]="refMedia.visible ? 'Hide reference' : 'Show reference'"
                >
                  <span class="material-symbols-outlined icon-sm">
                    {{ refMedia.visible ? 'visibility' : 'visibility_off' }}
                  </span>
                </button>
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger"
                  (click)="workbench.clearReference()"
                  aria-label="Remove reference"
                  title="Remove reference"
                >
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              </div>
            </div>
          }

          @if (effectiveAnimBanner(); as banner) {
            <div role="alert" class="ais-notice ais-notice--error notice-row">
              <span>{{ banner }}</span>
              @if (state.animationError()) {
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  (click)="state.store.setAnimationError(null)"
                  aria-label="Dismiss"
                >
                  <span class="material-symbols-outlined icon-sm">close</span>
                </button>
              }
            </div>
          }

          @if (state.libraryNotice(); as notice) {
            <div role="status" class="ais-notice notice-row">
              <span class="notice-text">{{ notice }}</span>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="state.store.setLibraryNotice(null)"
                aria-label="Dismiss"
              >
                <span class="material-symbols-outlined icon-sm">close</span>
              </button>
            </div>
          }

          <!-- Mobile-only transport controls (desktop uses docked bottom timeline) -->
          @if (activeClip() && state.model()) {
            <section class="mobile-transport mobile-only">
              <div class="scrubber-card">
                <input
                  type="range"
                  class="ais-range flex-1"
                  aria-label="Timeline"
                  min="0"
                  [max]="animDuration()"
                  step="0.01"
                  [value]="animTimeClamped()"
                  (input)="onScrubInput($event)"
                />
                <span class="mono muted-text">
                  {{ state.animation().timeSec.toFixed(2) }}s /
                  {{ state.animation().duration.toFixed(2) }}s
                </span>
              </div>

              <div class="transport-grid">
                <button
                  type="button"
                  class="ais-btn ais-btn--tonal"
                  (click)="workbench.stepAnimation(-1)"
                  aria-label="Previous frame"
                >
                  <span class="material-symbols-outlined icon-sm">skip_previous</span>
                </button>
                <button
                  type="button"
                  class="ais-btn ais-btn--primary"
                  (click)="
                    state.animation().playing
                      ? workbench.pauseAnimation()
                      : workbench.playAnimation()
                  "
                  [attr.aria-label]="state.animation().playing ? 'Pause' : 'Play'"
                >
                  <span class="material-symbols-outlined icon-md">
                    {{ state.animation().playing ? 'pause' : 'play_arrow' }}
                  </span>
                </button>
                <button
                  type="button"
                  class="ais-btn ais-btn--tonal"
                  (click)="workbench.stopAnimation()"
                  aria-label="Stop"
                >
                  <span class="material-symbols-outlined icon-sm filled">stop</span>
                </button>
                <button
                  type="button"
                  class="ais-btn ais-btn--tonal"
                  (click)="workbench.stepAnimation(1)"
                  aria-label="Next frame"
                >
                  <span class="material-symbols-outlined icon-sm">skip_next</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  class="ais-btn"
                  [class.ais-btn--accent]="state.animation().loop"
                  [class.ais-btn--tonal]="!state.animation().loop"
                  [attr.aria-checked]="state.animation().loop"
                  aria-label="Loop"
                  (click)="workbench.configureAnimation({ loop: !state.animation().loop })"
                >
                  <span class="material-symbols-outlined icon-sm">repeat</span>
                </button>
              </div>

              <div class="ais-segmented ais-segmented--full seg-5">
                @for (spd of speedPresets; track spd) {
                  <button
                    type="button"
                    class="ais-segmented__btn mono"
                    [class.ais-segmented__btn--active]="isSpeedActive(spd)"
                    (click)="workbench.configureAnimation({ speed: spd })"
                  >
                    {{ spd }}x
                  </button>
                }
              </div>
            </section>
          }

          @if (state.animation().clips.length > 0) {
            <section class="list-section">
              <div class="list-header">
                <h2 class="list-title">Animations ({{ state.animation().clips.length }})</h2>
                <span class="mono muted-text">
                  {{ formatBytes(state.libraryStats().animationBytes) }}
                </span>
              </div>

              <div class="list-stack" role="radiogroup" aria-label="Animations">
                <button
                  type="button"
                  role="radio"
                  class="radio-row"
                  [class.radio-row--active]="isNoneAnimSelected()"
                  [attr.aria-checked]="isNoneAnimSelected()"
                  (click)="workbench.stopAnimation()"
                >
                  <span
                    class="material-symbols-outlined icon-sm"
                    [class.accent-icon]="isNoneAnimSelected()"
                    [class.muted-icon]="!isNoneAnimSelected()"
                  >
                    {{ isNoneAnimSelected() ? 'check_circle' : 'radio_button_unchecked' }}
                  </span>
                  <div class="entity-info">
                    <span class="row-title">None</span>
                    <span class="meta-line mono">Rest pose</span>
                  </div>
                </button>

                @for (clip of state.animation().clips; track clip.id) {
                  <div
                    class="entity-card"
                    [class.entity-card--active]="clip.id === state.animation().activeClipId"
                  >
                    @if (editingClipId() === clip.id) {
                      <form class="inline-form" (ngSubmit)="commitClipRename(clip.id)">
                        <input
                          type="text"
                          class="ais-input ais-input--sm flex-1"
                          [ngModel]="clipNameDraft()"
                          (ngModelChange)="clipNameDraft.set($event)"
                          name="clipRename"
                          [attr.aria-label]="'Rename ' + clip.name"
                          maxlength="160"
                          (keydown.escape)="editingClipId.set(null)"
                        />
                        <button
                          type="submit"
                          class="ais-icon-btn ais-icon-btn--sm confirm-btn"
                          aria-label="Save name"
                        >
                          <span class="material-symbols-outlined icon-sm">check</span>
                        </button>
                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm"
                          (click)="editingClipId.set(null)"
                          aria-label="Cancel"
                        >
                          <span class="material-symbols-outlined icon-sm">close</span>
                        </button>
                      </form>
                    } @else {
                      <div class="entity-top">
                        <button
                          type="button"
                          role="radio"
                          class="entity-select"
                          [attr.aria-checked]="clip.id === state.animation().activeClipId"
                          [disabled]="!state.model() || isClipIncompatible(clip)"
                          (click)="playClipIfAllowed(clip)"
                        >
                          <span
                            class="material-symbols-outlined icon-sm clip-radio-icon"
                            [class.accent-icon]="clip.id === state.animation().activeClipId"
                            [class.muted-icon]="clip.id !== state.animation().activeClipId"
                          >
                            {{
                              clip.id === state.animation().activeClipId
                                ? 'check_circle'
                                : 'radio_button_unchecked'
                            }}
                          </span>
                          <div class="entity-info">
                            <p class="row-title truncate" [title]="clip.name">{{ clip.name }}</p>
                            <div class="meta-line mono">
                              <span>{{ clip.format.toUpperCase() }}</span>
                              <span>{{ clip.duration.toFixed(2) }}s</span>
                              <span>{{ formatBytes(clip.sizeBytes) }}</span>
                            </div>
                            <div class="meta-line mono">
                              <span>{{ clip.boneCount }} bones</span>
                              @if (clip.expressionCount > 0) {
                                <span>{{ clip.expressionCount }} expr</span>
                              }
                              @if (clip.polished) {
                                <span class="accent-text">Polished</span>
                              }
                              @if (isClipIncompatible(clip)) {
                                <span>Incompatible</span>
                              }
                              @if (!isClipIncompatible(clip) && layerFor(clip.id); as layer) {
                                <span>Layer {{ Math.round(layer.weight * 100) }}%</span>
                              }
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm"
                          [matMenuTriggerFor]="clipMenu"
                          [attr.aria-label]="'Actions for ' + clip.name"
                          title="Actions"
                        >
                          <span class="material-symbols-outlined icon-sm">more_horiz</span>
                        </button>

                        <mat-menu #clipMenu="matMenu" xPosition="before" class="ais-menu-panel">
                          @if (clip.id === state.animation().activeClipId && state.model()) {
                            <button
                              mat-menu-item
                              (click)="
                                state.animation().playing
                                  ? workbench.pauseAnimation()
                                  : workbench.playAnimation(clip.id, false)
                              "
                            >
                              {{ state.animation().playing ? 'Pause' : 'Play' }}
                            </button>
                            <button mat-menu-item (click)="workbench.stopAnimation()">Stop</button>
                          } @else {
                            <button
                              mat-menu-item
                              [disabled]="!state.model() || isClipIncompatible(clip)"
                              (click)="workbench.playAnimation(clip.id, false)"
                            >
                              Play
                            </button>
                            @if (activeClip() && state.model() && !isClipIncompatible(clip)) {
                              <button
                                mat-menu-item
                                (click)="workbench.crossfadeAnimation(clip.id)"
                              >
                                Crossfade
                              </button>
                            }
                            @if (state.model() && !isClipIncompatible(clip)) {
                              <button mat-menu-item (click)="toggleClipLayer(clip)">
                                {{ layerFor(clip.id) ? 'Turn layer off' : 'Add as layer' }}
                              </button>
                            }
                          }

                          @if (clip.retargetable) {
                            <button mat-menu-item (click)="workbench.openRetarget(clip.id)">
                              {{ clip.format === 'fbx' ? 'Polish / Retarget' : 'Polish' }}
                            </button>
                          }
                          @if (canExportVrma(clip)) {
                            <button mat-menu-item (click)="workbench.exportVrma(clip.id)">
                              Export .vrma
                            </button>
                          }
                          <button mat-menu-item (click)="startRenameClip(clip)">Rename</button>
                          <button
                            mat-menu-item
                            class="ais-menu-item--danger"
                            (click)="workbench.unloadAnimation(clip.id, false)"
                          >
                            Delete
                          </button>
                        </mat-menu>
                      </div>

                      @if (
                        clip.id === state.animation().activeClipId &&
                        (!clip.retargetable || isClipIncompatible(clip)) &&
                        clip.warnings.length > 0
                      ) {
                        <div class="warnings-box">
                          @for (w of clip.warnings; track $index) {
                            <p class="warning-line">{{ w }}</p>
                          }
                        </div>
                      }

                      @if (
                        clip.id !== state.animation().activeClipId &&
                        !isClipIncompatible(clip) &&
                        layerFor(clip.id);
                        as layer
                      ) {
                        <div class="layer-box">
                          <div class="ais-row-between">
                            <span class="mono muted-text">
                              Weight {{ Math.round(layer.weight * 100) }}%
                            </span>
                            <div class="ais-row">
                              <button
                                type="button"
                                class="ais-btn ais-btn--xs ais-btn--accent mono"
                                (click)="
                                  workbench.layerAnimation(clip.id, {
                                    enabled: true,
                                    weight: layer.weight,
                                    additive: !layer.additive,
                                  })
                                "
                              >
                                {{ layer.additive ? 'Additive' : 'Normal' }}
                              </button>
                              <button
                                type="button"
                                class="ais-icon-btn ais-icon-btn--sm"
                                (click)="
                                  workbench.layerAnimation(clip.id, {
                                    enabled: false,
                                    weight: layer.weight,
                                    additive: layer.additive,
                                  })
                                "
                                [attr.aria-label]="'Turn off ' + clip.name + ' layer'"
                                title="Turn layer off"
                              >
                                <span class="material-symbols-outlined icon-sm">close</span>
                              </button>
                            </div>
                          </div>
                          <input
                            type="range"
                            class="ais-range"
                            [attr.aria-label]="'Layer weight for ' + clip.name"
                            min="0"
                            max="1"
                            step="0.05"
                            [value]="layer.weight"
                            (input)="onLayerWeightInput(clip.id, layer.additive, $event)"
                          />
                        </div>
                      }
                    }
                  </div>
                }
              </div>
            </section>
          } @else {
            <p class="empty-hint">Drop one or more .vrma, .fbx, or .glb animations to preview and polish.</p>
          }
        </div>
      </mat-tab>

      <!-- SETTINGS TAB -->
      <mat-tab label="Settings">
        <div class="tab-pane">
          <!-- Canvas mode -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Canvas mode</span>
              <span class="mono muted-text">
                {{ state.inspect().canvasMode === 'inspect' ? '#2B3038 flat' : 'Glossy studio' }}
              </span>
            </div>
            <div class="ais-segmented ais-segmented--full seg-2">
              <button
                type="button"
                class="ais-segmented__btn"
                [class.ais-segmented__btn--active]="state.inspect().canvasMode === 'inspect'"
                (click)="workbench.updateInspect({ canvasMode: 'inspect' })"
              >
                Inspect
              </button>
              <button
                type="button"
                class="ais-segmented__btn"
                [class.ais-segmented__btn--active]="state.inspect().canvasMode === 'studio'"
                (click)="workbench.updateInspect({ canvasMode: 'studio' })"
              >
                Studio
              </button>
            </div>

            @if (state.inspect().canvasMode === 'studio') {
              <div class="studio-controls">
                <div class="ais-row-between studio-color-row">
                  <span class="setting-sublabel">Backdrop</span>
                  <div class="studio-color-actions">
                    <button
                      type="button"
                      class="studio-color-chip"
                      [class.studio-color-chip--open]="studioColorPickerOpen()"
                      [attr.aria-expanded]="studioColorPickerOpen()"
                      aria-label="Toggle studio backdrop color picker"
                      title="Pick studio backdrop color"
                      (click)="toggleStudioColorPicker()"
                    >
                      <span
                        class="studio-color-swatch"
                        [style.backgroundColor]="state.inspect().studioColor"
                      ></span>
                      <span class="mono studio-color-hex">
                        {{ state.inspect().studioColor.toUpperCase() }}
                      </span>
                      <span class="material-symbols-outlined studio-color-caret">
                        {{ studioColorPickerOpen() ? 'expand_less' : 'expand_more' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn studio-reset-btn"
                      [disabled]="!isStudioCustom()"
                      (click)="resetStudioLook()"
                      aria-label="Reset studio backdrop and gloss"
                      title="Reset studio defaults"
                    >
                      <span class="material-symbols-outlined icon-sm">restart_alt</span>
                    </button>
                  </div>
                </div>

                @if (studioColorPickerOpen()) {
                  <div #studioPickerWrap>
                    <app-studio-color-picker
                      [value]="state.inspect().studioColor"
                      (valueChange)="onStudioColorChange($event)"
                    />
                  </div>
                }

                <div class="studio-slider-group">
                  <div class="ais-row-between">
                    <span class="setting-sublabel">Floor gloss</span>
                    <span class="mono muted-text">
                      {{ Math.round(state.inspect().studioGloss * 100) }}%
                    </span>
                  </div>
                  <input
                    type="range"
                    class="ais-range"
                    aria-label="Floor gloss"
                    min="0"
                    max="1"
                    step="0.01"
                    [value]="state.inspect().studioGloss"
                    (input)="onStudioGlossInput($event)"
                  />
                </div>
              </div>
            }
          </section>

          <!-- Camera Presets & Projection -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Camera</span>
              <div class="ais-segmented">
                @for (proj of projectionOptions; track proj.id) {
                  <button
                    type="button"
                    class="ais-segmented__btn mono seg-xs"
                    [class.ais-segmented__btn--active]="state.cameraProjection() === proj.id"
                    (click)="workbench.setCameraProjection(proj.id)"
                  >
                    {{ proj.label }}
                  </button>
                }
              </div>
            </div>
            <div class="ais-segmented ais-segmented--full seg-5">
              @for (preset of cameraPresetOptions; track preset.id) {
                <button
                  type="button"
                  class="ais-segmented__btn seg-xs"
                  [class.ais-segmented__btn--active]="state.cameraPreset() === preset.id"
                  (click)="workbench.setCameraPreset(preset.id)"
                >
                  {{ preset.label }}
                </button>
              }
            </div>
          </section>

          <!-- Floor Grid & Display Units -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Floor grid</span>
              @if (state.inspect().canvasMode === 'studio') {
                <span class="mono muted-text">Hidden in Studio</span>
              } @else {
                <mat-slide-toggle
                  class="ais-toggle"
                  [hideIcon]="true"
                  aria-label="Floor grid"
                  [checked]="state.inspect().showGrid"
                  (change)="workbench.updateInspect({ showGrid: $event.checked })"
                />
              }
            </div>

            <div class="toggle-list" [class.dimmed]="state.inspect().canvasMode === 'studio'">
              @if (state.inspect().showGrid && state.inspect().canvasMode === 'inspect') {
                <div class="ais-row-between">
                  <span class="muted-text">Grid size</span>
                  <div class="ais-segmented">
                    @for (sz of gridSizes; track sz) {
                      <button
                        type="button"
                        class="ais-segmented__btn mono seg-xs"
                        [class.ais-segmented__btn--active]="isGridSizeActive(sz)"
                        (click)="workbench.updateInspect({ gridSizeM: sz })"
                      >
                        {{ sz }}m
                      </button>
                    }
                  </div>
                </div>
              }

              <div class="ais-row-between">
                <span class="muted-text">Units</span>
                <div class="ais-segmented">
                  @for (u of displayUnits; track u) {
                    <button
                      type="button"
                      class="ais-segmented__btn mono seg-xs"
                      [class.ais-segmented__btn--active]="state.inspect().unit === u"
                      (click)="workbench.updateInspect({ unit: u })"
                    >
                      {{ u }}
                    </button>
                  }
                </div>
              </div>
            </div>
          </section>

          <!-- Inspect Overlays -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Inspect overlays</span>
              @if (state.inspect().canvasMode === 'studio') {
                <span class="mono muted-text">Hidden in Studio</span>
              }
            </div>

            <div class="toggle-list" [class.dimmed]="state.inspect().canvasMode === 'studio'">
              <div class="ais-row-between">
                <span class="muted-text">Bone markers (#IDs)</span>
                <mat-slide-toggle
                  class="ais-toggle"
                  [hideIcon]="true"
                  aria-label="Bone markers"
                  [checked]="state.inspect().showBoneMarkers"
                  (change)="workbench.updateInspect({ showBoneMarkers: $event.checked })"
                />
              </div>
              <div class="ais-row-between">
                <span class="muted-text">Height ruler (eye / mouth)</span>
                <mat-slide-toggle
                  class="ais-toggle"
                  [hideIcon]="true"
                  aria-label="Height ruler"
                  [checked]="state.inspect().showHeightRuler"
                  (change)="workbench.updateInspect({ showHeightRuler: $event.checked })"
                />
              </div>
              <div class="ais-row-between">
                <span class="muted-text">Measurements &amp; floor alerts</span>
                <mat-slide-toggle
                  class="ais-toggle"
                  [hideIcon]="true"
                  aria-label="Measurements and floor alerts"
                  [checked]="state.inspect().showMeasurements"
                  (change)="workbench.updateInspect({ showMeasurements: $event.checked })"
                />
              </div>
            </div>
          </section>

          <!-- Show FPS -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Show FPS</span>
              <mat-slide-toggle
                class="ais-toggle"
                [hideIcon]="true"
                aria-label="Show FPS"
                [checked]="state.showFps()"
                (change)="state.store.toggleFps()"
              />
            </div>
          </section>

          <!-- Storage -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Storage</span>
              <span class="mono muted-text">
                {{ formatBytes(state.libraryStats().totalBytes) }}
              </span>
            </div>
            <p class="mono muted-text storage-summary">
              {{ state.libraryStats().modelCount }}
              model{{ state.libraryStats().modelCount === 1 ? '' : 's' }} ·
              {{ state.libraryStats().animationCount }}
              animation{{ state.libraryStats().animationCount === 1 ? '' : 's' }}
              @if (state.presets().length > 0) {
                · {{ state.presets().length }} preset{{ state.presets().length === 1 ? '' : 's' }}
              }
            </p>
            <button
              type="button"
              class="ais-btn ais-btn--sm ais-btn--tonal ais-btn--block"
              [disabled]="!hasStoredData()"
              (click)="workbench.clearStorage()"
            >
              Clear storage
            </button>
          </section>

          <!-- Resolution -->
          <section class="setting-card">
            <div class="ais-row-between">
              <span class="setting-title">Resolution</span>
              <span class="mono muted-text">{{ state.perf().dpr }}x</span>
            </div>
            <div class="ais-segmented ais-segmented--full seg-4">
              @for (item of dprOptions; track item.label) {
                <button
                  type="button"
                  class="ais-segmented__btn"
                  [class.ais-segmented__btn--active]="state.dprPreset() === item.id"
                  (click)="workbench.setDprPreset(item.id)"
                >
                  {{ item.label }}
                </button>
              }
            </div>
          </section>

          <!-- Sample URL + PWA Install -->
          <section class="setting-card">
            <span class="setting-title">Sample URL</span>
            <input
              type="url"
              class="ais-input ais-input--sm"
              [ngModel]="draftUrl()"
              (ngModelChange)="onDraftUrlChange($event)"
              [placeholder]="defaultSampleUrl"
              aria-label="Sample URL"
            />
            <div class="btn-grid-2">
              <button
                type="button"
                class="ais-btn ais-btn--sm ais-btn--tonal"
                (click)="saveSampleUrl()"
              >
                {{ urlSavedNotice() ? 'Saved' : 'Save' }}
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--sm ais-btn--ghost"
                (click)="resetSampleUrl()"
              >
                Default
              </button>
            </div>

            @if (!state.isStandalone() && (state.canInstallPwa() || state.isIosSafari())) {
              <div class="pwa-wrap">
                @if (state.canInstallPwa()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--sm ais-btn--accent ais-btn--block"
                    (click)="state.promptPwaInstall()"
                  >
                    <span class="material-symbols-outlined icon-sm">install_mobile</span>
                    <span>Install app</span>
                  </button>
                } @else {
                  <button
                    type="button"
                    class="ais-btn ais-btn--sm ais-btn--tonal ais-btn--block"
                    (click)="showIosGuide.set(!showIosGuide())"
                  >
                    <span class="material-symbols-outlined icon-sm">install_mobile</span>
                    <span>Add to Home Screen</span>
                  </button>
                  @if (showIosGuide()) {
                    <p class="ais-notice ios-guide">
                      In Safari, tap <strong>Share</strong>, then
                      <strong>Add to Home Screen</strong>.
                    </p>
                  }
                }
              </div>
            }
          </section>
        </div>
      </mat-tab>
    </mat-tab-group>
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
    }

    .tab-pane {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .tab-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--v4-text-link);
      margin-left: 5px;
      display: inline-block;
    }

    .btn-grid-2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }

    .progress-head {
      margin-bottom: 8px;
      font-size: 12px;
      font-weight: 500;
    }

    .progress-label {
      color: var(--v4-text-primary);
    }

    .notice-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .notice-text {
      min-width: 0;
      flex: 1;
    }

    .list-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .list-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .list-title {
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      color: var(--v4-text-secondary);
    }

    .list-stack {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .radio-row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 40px;
      width: 100%;
      padding: 8px 10px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      text-align: left;
      cursor: pointer;
      transition: border-color var(--duration-fast) var(--ease-v4-out),
                  background-color var(--duration-fast) var(--ease-v4-out),
                  box-shadow var(--duration-fast) var(--ease-v4-out);
    }

    .radio-row:hover {
      background: var(--glass-interactive-hover);
      border-color: var(--glass-rim-strong);
    }

    .radio-row--active {
      border-color: var(--glass-rim-active);
      background: var(--glass-active-bg);
      box-shadow: var(--glass-shadow-active);
    }

    .entity-card {
      padding: 10px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      transition: border-color var(--duration-fast) var(--ease-v4-out),
                  background-color var(--duration-fast) var(--ease-v4-out),
                  box-shadow var(--duration-fast) var(--ease-v4-out);
    }

    .entity-card--active {
      border-color: var(--glass-rim-active);
      background: var(--glass-active-bg);
      box-shadow: var(--glass-shadow-active);
    }

    .entity-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 6px;
    }

    .entity-select {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      flex: 1 1 auto;
      min-width: 0;
      padding: 0;
      border: 0;
      background: transparent;
      text-align: left;
      cursor: pointer;
    }

    .entity-select:disabled {
      cursor: not-allowed;
      opacity: 0.65;
    }

    .entity-info {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    }

    .row-title {
      margin: 0;
      font-size: 12px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    .meta-line {
      display: flex;
      flex-wrap: wrap;
      gap: 2px 8px;
      margin-top: 2px;
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .thumb-box {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-subtle);
      overflow: hidden;
      flex-shrink: 0;
    }

    .thumb-box--active {
      border-color: var(--v4-text-link);
    }

    .thumb-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .thumb-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(0, 0, 0, 0.45);
      color: #fff;
    }

    .thumb-badge {
      position: absolute;
      right: 2px;
      bottom: 2px;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 4px;
      background: var(--v4-composer-send-bg);
      color: var(--v4-composer-send-fg);
    }

    .thumb-check {
      font-size: 12px;
    }

    .health-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--v4-border-subtle);
    }

    .health-status {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      font-size: 11px;
    }

    .warn-icon, .warn-text {
      color: var(--color-markdown-alert-warning);
      font-weight: 500;
    }

    .ok-icon {
      color: var(--color-markdown-alert-tip);
    }

    .row-progress {
      margin-top: 8px;
    }

    .inline-form {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .flex-1 {
      flex: 1 1 auto;
      min-width: 0;
    }

    .confirm-btn {
      background: var(--v4-composer-send-bg);
      color: var(--v4-composer-send-fg);
    }

    .accent-icon, .accent-text {
      color: var(--v4-text-link);
    }

    .muted-icon, .muted-text {
      color: var(--v4-text-secondary);
      font-size: 11px;
    }

    .clip-radio-icon {
      margin-top: 2px;
      flex-shrink: 0;
    }

    .anim-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .anim-top-row {
      display: flex;
      gap: 8px;
    }

    .anim-tools-row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .anim-tools-row--3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .ref-chip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .ref-name {
      font-size: 11px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    .warnings-box {
      margin-top: 8px;
      padding: 6px 8px;
      border-radius: var(--glass-radius-control);
      background: var(--glass-recessed-bg);
      border: 1px solid var(--glass-rim-outer);
    }

    .warning-line {
      margin: 0;
      font-size: 11px;
      line-height: 1.45;
      color: var(--v4-text-secondary);
    }

    .layer-box {
      margin-top: 8px;
      padding: 8px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .mobile-transport {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .scrubber-card {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .transport-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 6px;
    }

    .seg-2 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .seg-4 {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .seg-5 {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }

    .seg-xs {
      min-height: 24px;
      padding: 0 8px;
      font-size: 11px;
    }

    .setting-card {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .setting-title {
      font-size: 12px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    .setting-sublabel {
      font-size: 12px;
      color: var(--v4-text-secondary);
    }

    .studio-controls {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--glass-rim-outer);
    }

    .studio-color-row {
      min-height: 44px;
    }

    .studio-color-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .studio-color-chip {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 8px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: inherit;
      cursor: pointer;
      transition: border-color 120ms ease, background-color 120ms ease;
    }

    .studio-color-chip:hover,
    .studio-color-chip:focus-visible {
      border-color: var(--v4-border-strong, var(--v4-text-secondary));
      outline: none;
    }

    .studio-color-chip--open {
      border-color: var(--v4-composer-focus-ring);
    }

    .studio-color-swatch {
      width: 22px;
      height: 22px;
      border-radius: 5px;
      border: 1px solid rgba(127, 127, 127, 0.35);
      flex-shrink: 0;
    }

    .studio-color-hex {
      font-size: 11px;
      letter-spacing: 0.02em;
      color: var(--v4-text-primary);
      user-select: none;
    }

    .studio-color-caret {
      font-size: 16px;
      color: var(--v4-text-secondary);
      line-height: 1;
    }

    .studio-reset-btn {
      width: 44px;
      height: 44px;
      min-width: 44px;
      min-height: 44px;
    }

    .studio-slider-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .empty-hint {
      margin: 4px 2px 0;
      font-size: 12px;
      line-height: 1.5;
      color: var(--v4-text-secondary);
    }

    .toggle-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .dimmed {
      opacity: 0.6;
    }

    .storage-summary {
      margin: 0;
    }

    .pwa-wrap {
      padding-top: 4px;
    }

    .ios-guide {
      margin: 8px 0 0;
    }

    .spin {
      animation: insp-spin 1s linear infinite;
    }

    @keyframes insp-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @media (min-width: 768px) {
      .mobile-only {
        display: none !important;
      }
    }
  `,
})
export class InspectorTabsComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);
  readonly Math = Math;

  readonly defaultSampleUrl = DEFAULT_SAMPLE_URL;
  readonly speedPresets = SPEED_PRESETS;
  readonly gridSizes = [4, 8, 12] as const;
  readonly displayUnits: DisplayUnit[] = ['m', 'cm', 'mm'];

  readonly projectionOptions: Array<{ id: CameraProjection; label: string }> = [
    { id: 'orthographic', label: 'Ortho' },
    { id: 'perspective', label: 'Persp' },
  ];

  readonly cameraPresetOptions: Array<{ id: CameraPreset; label: string }> = [
    { id: 'front', label: 'Front' },
    { id: 'side', label: 'Side' },
    { id: 'top', label: 'Top' },
    { id: 'perspective', label: '3/4' },
    { id: 'face', label: 'Face' },
  ];

  readonly dprOptions: Array<{ id: DprPreset; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 1, label: '1x' },
    { id: 1.5, label: '1.5x' },
    { id: 2, label: '2x' },
  ];

  readonly draftUrl = signal(this.state.sampleUrl());
  readonly urlSavedNotice = signal(false);
  readonly showIosGuide = signal(false);
  readonly studioColorPickerOpen = signal(false);
  private readonly studioPickerWrap = viewChild<ElementRef<HTMLElement>>('studioPickerWrap');

  readonly editingModelId = signal<string | null>(null);
  readonly modelNameDraft = signal('');
  readonly editingClipId = signal<string | null>(null);
  readonly clipNameDraft = signal('');

  readonly selectedTabIndex = computed(() => {
    const idx = TAB_ORDER.indexOf(this.state.activeTab());
    return idx >= 0 ? idx : 0;
  });

  readonly isModelLoading = computed(() => {
    const p = this.state.loadStatus().phase;
    return p === 'downloading' || p === 'parsing';
  });

  readonly isImportingFile = computed(
    () => this.isModelLoading() && this.state.loadStatus().sourceAction === 'file',
  );

  readonly isLoadingSample = computed(
    () => this.isModelLoading() && this.state.loadStatus().sourceAction === 'sample',
  );

  readonly loadingModelId = computed(() =>
    this.isModelLoading() ? (this.state.loadStatus().targetModelId ?? null) : null,
  );

  readonly progressPercent = computed(() => {
    const p = this.state.loadStatus().progress;
    return typeof p === 'number' ? Math.round(p * 100) : null;
  });

  readonly isNoModelSelected = computed(() => this.state.activeModelId() === null);

  readonly activeClip = computed(() => {
    const anim = this.state.animation();
    return anim.clips.find((c) => c.id === anim.activeClipId) ?? null;
  });

  readonly isNoneAnimSelected = computed(() => {
    const anim = this.state.animation();
    return anim.activeClipId === null && anim.layers.length === 0;
  });

  readonly effectiveAnimBanner = computed(
    () => this.state.animationError() || this.state.animation().compatibilityMessage,
  );

  readonly animDuration = computed(() => Math.max(this.state.animation().duration, 0.001));
  readonly animTimeClamped = computed(() =>
    Math.min(this.state.animation().timeSec, this.animDuration()),
  );

  readonly hasStoredData = computed(() => {
    const stats = this.state.libraryStats();
    return (
      stats.modelCount > 0 ||
      stats.animationCount > 0 ||
      this.state.presets().length > 0 ||
      this.state.sampleCached()
    );
  });

  readonly isStudioCustom = computed(() => {
    const inspect = this.state.inspect();
    return (
      inspect.studioColor.toLowerCase() !== DEFAULT_INSPECT_SETTINGS.studioColor.toLowerCase() ||
      Math.abs(inspect.studioGloss - DEFAULT_INSPECT_SETTINGS.studioGloss) > 0.005
    );
  });

  constructor() {
    effect(() => {
      if (this.state.activeTab() === 'settings') {
        this.draftUrl.set(this.state.sampleUrl());
      }
    });
  }

  onTabIndexChange(idx: number): void {
    const tab = TAB_ORDER[idx];
    if (tab && tab !== this.state.activeTab()) {
      this.state.store.setActiveTab(tab);
    }
  }

  formatBytes(n: number): string {
    return formatByteSize(n);
  }

  formatTriangles(count: number): string {
    if (count >= 1000) return `${(count / 1000).toFixed(1)}k tris`;
    return `${count} tris`;
  }

  thumbnailFor(item: ModelLibraryItem): string | undefined {
    return (
      item.thumbnailDataUrl ||
      (item.id === this.state.activeModelId() ? this.state.model()?.thumbnailDataUrl : undefined)
    );
  }

  selectModelIfIdle(modelId: string): void {
    if (modelId !== this.state.activeModelId() && !this.isModelLoading()) {
      this.workbench.selectModel(modelId);
    }
  }

  startRenameModel(item: ModelLibraryItem): void {
    this.editingModelId.set(item.id);
    this.modelNameDraft.set(item.name);
  }

  commitModelRename(modelId: string): void {
    const trimmed = this.modelNameDraft().trim();
    if (trimmed) this.workbench.renameModel(modelId, trimmed);
    this.editingModelId.set(null);
  }

  isClipIncompatible(clip: LoadedAnimationClipInfo): boolean {
    return this.state.model() !== null && clip.compatible === false;
  }

  layerFor(clipId: string) {
    return this.state.animation().layers.find((l) => l.clipId === clipId) ?? null;
  }

  playClipIfAllowed(clip: LoadedAnimationClipInfo): void {
    if (this.state.model() && !this.isClipIncompatible(clip)) {
      this.workbench.playAnimation(clip.id, false);
    }
  }

  toggleClipLayer(clip: LoadedAnimationClipInfo): void {
    const layer = this.layerFor(clip.id);
    this.workbench.layerAnimation(clip.id, {
      enabled: !layer,
      weight: layer?.weight ?? 0.6,
      additive: layer?.additive ?? false,
    });
  }

  onLayerWeightInput(clipId: string, additive: boolean, e: Event): void {
    const weight = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(weight)) {
      this.workbench.layerAnimation(clipId, { enabled: true, weight, additive });
    }
  }

  canExportVrma(clip: LoadedAnimationClipInfo): boolean {
    return clip.format === 'fbx' || clip.format === 'json' || clip.format === 'vrma';
  }

  startRenameClip(clip: LoadedAnimationClipInfo): void {
    this.editingClipId.set(clip.id);
    this.clipNameDraft.set(clip.name);
  }

  commitClipRename(clipId: string): void {
    const trimmed = this.clipNameDraft().trim();
    if (trimmed) this.workbench.renameAnimation(clipId, trimmed);
    this.editingClipId.set(null);
  }

  toggleStudioColorPicker(): void {
    const next = !this.studioColorPickerOpen();
    this.studioColorPickerOpen.set(next);
    if (next) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          this.studioPickerWrap()?.nativeElement.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        });
      });
    }
  }

  onStudioColorChange(hex: string): void {
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
      this.workbench.updateInspect({ studioColor: hex.toLowerCase() });
    }
  }

  onStudioGlossInput(e: Event): void {
    const value = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(value)) {
      this.workbench.updateInspect({ studioGloss: Math.max(0, Math.min(1, value)) });
    }
  }

  resetStudioLook(): void {
    this.workbench.updateInspect({
      studioColor: DEFAULT_INSPECT_SETTINGS.studioColor,
      studioGloss: DEFAULT_INSPECT_SETTINGS.studioGloss,
    });
  }

  cycleReferenceMode(): void {
    const ref = this.state.referenceMedia();
    if (!ref) return;
    const order: ReferenceMediaMode[] = ['split', 'pip', 'ghost'];
    const next = order[(order.indexOf(ref.mode) + 1) % order.length];
    this.workbench.configureReference({ mode: next, visible: true });
  }

  onScrubInput(e: Event): void {
    const val = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(val)) this.workbench.scrubAnimation(val);
  }

  isSpeedActive(spd: number): boolean {
    return Math.abs(this.state.animation().speed - spd) < 0.01;
  }

  isGridSizeActive(sz: number): boolean {
    return Math.abs(this.state.inspect().gridSizeM - sz) < 0.1;
  }

  onDraftUrlChange(val: string): void {
    this.draftUrl.set(val);
    if (this.urlSavedNotice()) this.urlSavedNotice.set(false);
  }

  saveSampleUrl(): void {
    this.state.store.setSampleUrl(this.draftUrl());
    this.urlSavedNotice.set(true);
  }

  resetSampleUrl(): void {
    this.draftUrl.set(DEFAULT_SAMPLE_URL);
    this.state.store.setSampleUrl(DEFAULT_SAMPLE_URL);
    this.urlSavedNotice.set(false);
  }
}
