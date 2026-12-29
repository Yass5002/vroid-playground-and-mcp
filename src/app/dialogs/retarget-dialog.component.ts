import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import {
  HAND_PRESET_IDS,
  LIMB_ROLL_BONE_KEYS,
  VRM_PRESET_EXPRESSION_NAMES,
  createHandTargetFromTemplate,
  hasActivePolishEdits,
  useBenchStore,
  type ActiveHandPresetId,
  type AutoCleanupCaseId,
  type AutoCleanupCaseToggles,
  type ExpressionTrackWindow,
  type FootPinConstraint,
  type FootPinMode,
  type FootPinTarget,
  type GroundingMode,
  type HandGestureTemplateId,
  type HandPalmMode,
  type HandPoseWindow,
  type HandPresetId,
  type HandTargetConstraint,
  type HandTargetSpace,
  type LimbRollBoneKey,
  type PoseKeyframe,
  type PoseKeyframeMask,
  type PoseTweak,
  type RetargetConfig,
  type VrmHumanBoneName,
} from '../../core';
import { BenchStateService } from '../services/bench-state.service';
import { BenchWorkbenchService } from '../services/bench-workbench.service';

const LIMB_ROLL_LABELS: Record<LimbRollBoneKey, string> = {
  leftUpperArm: 'Left upper arm',
  leftLowerArm: 'Left forearm',
  leftHand: 'Left hand',
  rightUpperArm: 'Right upper arm',
  rightLowerArm: 'Right forearm',
  rightHand: 'Right hand',
  leftFoot: 'Left foot',
  rightFoot: 'Right foot',
};

const HAND_PRESET_LABELS: Record<HandPresetId, string> = {
  original: 'Original',
  relaxed: 'Relaxed',
  open: 'Open',
  fist: 'Fist',
  point: 'Point',
  peace: 'Peace',
  pinch: 'Pinch',
  heart: 'Heart',
};

const ACTIVE_HAND_PRESETS: ActiveHandPresetId[] = [
  'relaxed',
  'open',
  'fist',
  'point',
  'peace',
  'pinch',
  'heart',
];

const HAND_GESTURE_TEMPLATES: ReadonlyArray<{ id: HandGestureTemplateId; label: string }> = [
  { id: 'heart', label: 'Heart' },
  { id: 'explainOpen', label: 'Talking open' },
  { id: 'chinThink', label: 'Chin think' },
  { id: 'prayer', label: 'Prayer' },
  { id: 'wave', label: 'Wave' },
  { id: 'hipRest', label: 'Hip rest' },
];

const HAND_TARGET_SPACES: ReadonlyArray<{ id: HandTargetSpace; label: string }> = [
  { id: 'chest', label: 'Chest' },
  { id: 'upperChest', label: 'Upper chest' },
  { id: 'head', label: 'Head' },
  { id: 'mouth', label: 'Mouth' },
  { id: 'hips', label: 'Hips' },
  { id: 'world', label: 'World' },
];

const HAND_PALM_MODES: ReadonlyArray<{ id: HandPalmMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'forward', label: 'Forward' },
  { id: 'inward', label: 'Inward' },
  { id: 'towardBody', label: 'Toward body' },
  { id: 'up', label: 'Up' },
  { id: 'down', label: 'Down' },
];

const QUICK_YAW_OPTIONS = [0, -90, 90, 180] as const;

const COMMON_EXPRESSIONS = [
  'happy',
  'relaxed',
  'sad',
  'angry',
  'surprised',
  'blink',
  'blinkLeft',
  'blinkRight',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
] as const;

@Component({
  selector: 'vrm-retarget-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
    }

    .rt-panel {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
      width: 100%;
      overflow: hidden;
    }

    .rt-toolbar {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .rt-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      padding: 12px 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .rt-acc {
      flex-shrink: 0;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      overflow: hidden;
    }

    .rt-acc__btn {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      min-height: 44px;
      padding: 6px 12px;
      border: none;
      background: transparent;
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12px;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
    }

    .rt-acc__btn:hover {
      background: var(--v4-bg-hover);
    }

    .rt-acc__body {
      border-top: 1px solid var(--v4-border-subtle);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .rt-acc__list {
      flex-shrink: 0;
      border-top: 1px solid var(--v4-border-subtle);
      display: flex;
      flex-direction: column;
    }

    .rt-acc__row {
      flex-shrink: 0;
      padding: 10px 12px;
      border-bottom: 1px solid var(--v4-border-subtle);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .rt-acc__row:last-child {
      border-bottom: none;
    }

    .rt-check-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 36px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
    }

    .rt-subcard {
      padding: 10px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .rt-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }

    .rt-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }

    .rt-grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
    }

    .rt-field {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .rt-field__label {
      font-size: 10px;
      color: var(--v4-text-secondary);
    }

    .rt-bone-list {
      max-height: 224px;
      overflow-y: auto;
      border-radius: var(--radius-xs);
      border: 1px solid var(--v4-border-subtle);
    }

    .rt-bone-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      font-size: 11px;
      border-bottom: 1px solid var(--v4-border-subtle);
    }

    .rt-bone-row:last-child {
      border-bottom: none;
    }

    .rt-diag-bad {
      color: var(--color-v3-error);
    }

    .rt-diag-warn {
      color: var(--color-markdown-alert-warning);
    }

    .rt-diag-ok {
      color: var(--color-markdown-alert-tip);
    }

    .rt-ac-summary {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .rt-ac-card {
      flex-shrink: 0;
      border-top: 1px solid var(--v4-border-subtle);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .rt-ac-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 44px;
    }

    .rt-ac-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 999px;
      font-family: var(--font-mono, 'DM Mono', monospace);
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-secondary);
      flex-shrink: 0;
    }

    .rt-ac-badge--fixed {
      color: var(--mat-sys-success, var(--color-markdown-alert-tip));
      border-color: var(--mat-sys-success, var(--color-markdown-alert-tip));
    }

    .rt-ac-badge--clean {
      color: var(--v4-text-link);
      border-color: var(--v4-border-subtle);
    }

    .rt-ac-badge--unresolved {
      color: var(--mat-sys-warning, var(--color-v3-mode-amber));
      border-color: var(--mat-sys-warning, var(--color-v3-mode-amber));
    }

    .rt-ac-toggle {
      min-width: 44px;
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: none;
      background: transparent;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }

    .rt-ac-row {
      font-size: 11px;
      line-height: 16px;
      color: var(--v4-text-secondary);
    }

    .rt-ac-row strong {
      color: var(--v4-text-primary);
      font-weight: 600;
    }

    .rt-ac-source {
      font-size: 10px;
      line-height: 14px;
      color: var(--v4-text-secondary);
      opacity: 0.88;
    }

    .rt-ac-caveat {
      font-size: 10px;
      line-height: 14px;
      color: var(--mat-sys-warning, var(--color-v3-mode-amber));
    }

    .rt-ac-issues {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 2px;
    }

    .rt-ac-chip {
      min-height: 28px;
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-mono, 'DM Mono', monospace);
      font-size: 10px;
      cursor: pointer;
    }

    .rt-ac-chip:hover {
      border-color: var(--v4-composer-focus-ring, var(--v4-text-link));
    }
  `,
  template: `
    @if (summary(); as sum) {
      @let cfg = sum.config;
      @let diag = workbench.retargetDiagnostics();
      <div class="ais-dlg rt-panel">
        <!-- Header -->
          <div class="ais-dlg__header" style="padding: 12px 14px">
            <div style="min-width: 0">
              <h2 class="ais-dlg__title" style="font-size: 14px">{{ sum.name }}</h2>
              <div class="ais-row ais-mono" style="gap: 6px; margin-top: 2px; font-size: 11px; color: var(--v4-text-secondary)">
                <span>{{ sum.format.toUpperCase() }}</span>
                <span>·</span>
                <span>
                  {{ sum.isNativeVrm ? sum.mappingReport.matchedCount + ' bones' : sum.mappingReport.matchedCount + '/' + sum.mappingReport.sourceBoneCount + ' bones' }}
                </span>
                @if (sum.applied) {
                  <span>·</span>
                  <span>{{ sum.applied.duration.toFixed(2) }}s</span>
                }
              </div>
            </div>

            <div class="ais-row" style="gap: 4px; flex-shrink: 0">
              @if (hasActiveModel()) {
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--outlined"
                  aria-label="Pose telemetry"
                  title="Pose telemetry"
                  (click)="openPoseTelemetry()"
                >
                  <span class="material-symbols-outlined icon-sm">my_location</span>
                  <span>Pose</span>
                </button>
              }
              @if (isModified()) {
                <button
                  type="button"
                  class="ais-icon-btn ais-icon-btn--sm"
                  aria-label="Reset polish settings"
                  title="Reset polish settings"
                  (click)="workbench.resetRetargetConfig(sum.clipId)"
                >
                  <span class="material-symbols-outlined icon-sm">restart_alt</span>
                </button>
              }
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--primary"
                title="Export .vrma"
                (click)="triggerExport()"
              >
                <span class="material-symbols-outlined icon-sm">download</span>
                <span>.vrma</span>
              </button>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                aria-label="Close"
                title="Close (Esc)"
                (click)="close()"
              >
                <span class="material-symbols-outlined icon-md">close</span>
              </button>
            </div>
          </div>

          <!-- A/B Raw vs Polished + Auto-Polish + Diagnostics -->
          <div class="rt-toolbar">
            <div class="ais-row-between">
              <div role="radiogroup" aria-label="Preview mode" class="ais-segmented">
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="cfg.bypassRaw"
                  class="ais-segmented__btn"
                  [class.ais-segmented__btn--active]="cfg.bypassRaw"
                  (click)="update({ bypassRaw: true })"
                >
                  Raw
                </button>
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="!cfg.bypassRaw"
                  class="ais-segmented__btn"
                  [class.ais-segmented__btn--active]="!cfg.bypassRaw"
                  (click)="update({ bypassRaw: false })"
                >
                  Cleaned
                </button>
              </div>

              <button
                type="button"
                class="ais-btn ais-btn--xs"
                [class.ais-btn--primary]="!!diag?.hasRecommendedFixes"
                [class.ais-btn--outlined]="!diag?.hasRecommendedFixes"
                title="Apply recommended orientation, grounding, denoise, and natural hands/blink"
                (click)="workbench.autoPolish(sum.clipId)"
              >
                <span class="material-symbols-outlined icon-sm">auto_fix_high</span>
                <span>Auto-Polish</span>
              </button>
            </div>

            @if (diag) {
              <div class="ais-col" style="gap: 3px; font-size: 11px">
                <div class="ais-row ais-mono" style="gap: 6px; flex-wrap: wrap; color: var(--v4-text-secondary)">
                  <span [class.rt-diag-bad]="diag.isBackwards">Facing {{ fmtSignedDeg(diag.facingAngleDeg) }}</span>
                  <span>·</span>
                  <span [class.rt-diag-bad]="diagFloorBad()">Floor {{ fmtSignedCm(diag.medianSoleClearanceM) }}</span>
                  @if (Math.abs(diag.verticalDriftM) > 0.015) {
                    <span>·</span>
                    <span class="rt-diag-bad">Drift {{ fmtSignedCm(diag.verticalDriftM) }}</span>
                  }
                  <span>·</span>
                  <span [class.rt-diag-bad]="diag.spikeCount > 0">
                    {{ diag.spikeCount }} spike{{ diag.spikeCount === 1 ? '' : 's' }}
                  </span>
                </div>
                <div>
                  @if (diag.issues.length > 0) {
                    <span style="color: var(--v4-text-secondary)">
                      @for (issue of diag.issues; track issue.id; let idx = $index) {
                        @if (idx > 0) { <span> · </span> }
                        <span
                          [title]="issue.detail"
                          [class.rt-diag-bad]="issue.severity === 'error'"
                          [class.rt-diag-warn]="issue.severity === 'warn'"
                        >
                          {{ issue.label }}
                        </span>
                      }
                    </span>
                  } @else {
                    <span class="rt-diag-ok">Ready · Grounded · Smooth</span>
                  }
                </div>
              </div>
            }
          </div>

          <!-- Scrollable Accordion Body -->
          <div class="rt-body ais-scroll">
            @if (workbench.retargetError(); as err) {
              <div class="ais-notice ais-notice--error">{{ err }}</div>
            }

            <!-- 0. Automatic Animation Cleanup Pipeline (9 Cases + Floor Recheck) -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="autoCleanupOpen.set(!autoCleanupOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ autoCleanupOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Automatic cleanup</span>
                </span>
                @if (autoCleanupBadgeText()) {
                  <span
                    class="ais-mono"
                    style="font-size: 11px; flex-shrink: 0"
                    [class.rt-diag-warn]="hasActiveModel() && (sum.autoCleanupReport?.unresolvedCount ?? 0) > 0"
                    [class.rt-diag-ok]="hasActiveModel() && (sum.autoCleanupReport?.unresolvedCount ?? 0) === 0 && (sum.autoCleanupReport?.fixedCount ?? 0) > 0"
                    [style.color]="!hasActiveModel() || ((sum.autoCleanupReport?.unresolvedCount ?? 0) === 0 && (sum.autoCleanupReport?.fixedCount ?? 0) === 0) ? 'var(--v4-text-secondary)' : null"
                  >
                    {{ hasActiveModel() ? autoCleanupBadgeText() : 'Waiting for avatar' }}
                  </span>
                }
              </button>

              @if (autoCleanupOpen()) {
                <div class="rt-acc__list">
                  @if (!hasActiveModel()) {
                    <div class="rt-acc__row" style="background: var(--glass-recessed-bg)">
                      <div class="ais-row-between" style="gap: 10px; flex-wrap: wrap">
                        <div class="ais-col" style="gap: 2px; min-width: 0; flex: 1">
                          <span style="font-size: 12px; font-weight: 600; color: var(--v4-text-primary)">
                            Waiting for an avatar
                          </span>
                          <span style="font-size: 11px; line-height: 15px; color: var(--v4-text-secondary)">
                            Load a VRM avatar to match this animation to its exact height, shoes, and body.
                          </span>
                        </div>
                        <button
                          type="button"
                          class="ais-btn ais-btn--sm ais-btn--primary"
                          style="min-height: 44px; flex-shrink: 0"
                          (click)="openModelPicker()"
                        >
                          <span class="material-symbols-outlined icon-sm">person_add</span>
                          <span>Open model</span>
                        </button>
                      </div>
                    </div>
                  }
                  <div class="rt-acc__row">
                    <div class="ais-row-between" style="min-height: 44px">
                      <label class="ais-row" style="gap: 8px; cursor: pointer; font-size: 12px; font-weight: 500">
                        <input
                          type="checkbox"
                          class="ais-checkbox"
                          [checked]="cfg.autoCleanup.enabled"
                          (change)="updateAutoCleanup({ enabled: boolVal($event) })"
                        />
                        <span>Run cleanup on import</span>
                      </label>
                      <div class="ais-segmented" role="radiogroup" aria-label="Loop mode">
                        @for (m of loopModes; track m.id) {
                          <button
                            type="button"
                            role="radio"
                            [attr.aria-checked]="cfg.autoCleanup.loopMode === m.id"
                            class="ais-segmented__btn"
                            [class.ais-segmented__btn--active]="cfg.autoCleanup.loopMode === m.id"
                            (click)="updateAutoCleanup({ loopMode: m.id })"
                          >
                            {{ m.label }}
                          </button>
                        }
                      </div>
                    </div>

                    @if (hasActiveModel() && sum.autoCleanupReport; as acRep) {
                      <div class="rt-ac-summary ais-mono" style="margin-top: 4px">
                        <span>Fitted to {{ state.model()?.title }}</span>
                        <span>·</span>
                        <span>{{ acRep.fixedCount }} fixed</span>
                        <span>·</span>
                        <span>{{ acRep.cleanCount }} clean</span>
                        @if (acRep.unresolvedCount > 0) {
                          <span>·</span>
                          <span class="rt-diag-warn">{{ acRep.unresolvedCount }} unresolved</span>
                        }
                        <span>·</span>
                        <span>{{ acRep.postureSummary.standingFrames }} stand</span>
                        @if (acRep.postureSummary.airborneFrames > 0) {
                          <span>/ {{ acRep.postureSummary.airborneFrames }} jump</span>
                        }
                        @if (acRep.postureSummary.floorWorkFrames > 0) {
                          <span>/ {{ acRep.postureSummary.floorWorkFrames }} floor</span>
                        }
                        <span>·</span>
                        <span>{{ acRep.computeMs.toFixed(1) }} ms</span>
                      </div>
                    }
                  </div>

                  @if (sum.autoCleanupReport; as acRep) {
                    @for (c of acRep.cases; track c.id) {
                      <div class="rt-ac-card">
                        <div class="rt-ac-head">
                          <div class="ais-row" style="gap: 8px; min-width: 0; flex: 1">
                            <span
                              class="rt-ac-badge"
                              [class.rt-ac-badge--fixed]="c.status === 'fixed'"
                              [class.rt-ac-badge--clean]="c.status === 'clean'"
                              [class.rt-ac-badge--unresolved]="c.status === 'unresolved'"
                            >
                              {{ c.status }}
                            </span>
                            <span style="font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                              {{ c.title }}
                            </span>
                          </div>
                          <label class="rt-ac-toggle" [title]="'Toggle ' + c.title">
                            <input
                              type="checkbox"
                              class="ais-checkbox"
                              [checked]="isCaseEnabled(c.id)"
                              (change)="toggleCleanupCase(c.id, boolVal($event))"
                            />
                          </label>
                        </div>

                        <div class="rt-ac-row">
                          <strong>Found:</strong> {{ c.found }}
                        </div>
                        <div class="rt-ac-row">
                          <strong>Fixed:</strong> {{ c.fixed }}
                        </div>
                        @if (c.unresolved !== 'None') {
                          <div class="rt-ac-row rt-diag-warn">
                            <strong>Unresolved:</strong> {{ c.unresolved }}
                          </div>
                        }
                        <div class="rt-ac-source">
                          {{ c.algorithmSource }} · {{ c.licenseNote }}
                        </div>
                        @if (c.caveat && (c.status === 'unresolved' || c.id === 'case3' || c.id === 'case4' || c.id === 'case7')) {
                          <div class="rt-ac-caveat">{{ c.caveat }}</div>
                        }
                        @if (c.issues.length > 0) {
                          <div class="rt-ac-issues">
                            @for (iss of c.issues.slice(0, 6); track $index) {
                              <button
                                type="button"
                                class="rt-ac-chip"
                                [title]="iss.message"
                                (click)="jumpToIssue(iss.timeSec)"
                              >
                                {{ iss.timeSec.toFixed(2) }}s{{ iss.bone ? ' · ' + iss.bone : '' }}
                              </button>
                            }
                          </div>
                        }
                      </div>
                    }
                  }
                </div>
              }
            </div>

            <!-- 1. Orientation & Grounding -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="groundingOpen.set(!groundingOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ groundingOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Orientation &amp; grounding</span>
                </span>
                @if (groundingSummaryText()) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ groundingSummaryText() }}
                  </span>
                }
              </button>

              @if (groundingOpen()) {
                <div class="rt-acc__list">
                  <div class="rt-acc__row">
                    <div class="ais-row-between">
                      <span style="font-size: 12px; font-weight: 500">Root yaw</span>
                      <div class="ais-segmented">
                        @for (deg of quickYawOptions; track deg) {
                          <button
                            type="button"
                            class="ais-segmented__btn ais-mono"
                            [class.ais-segmented__btn--active]="Math.abs(cfg.rootYawDeg - deg) < 0.5"
                            (click)="update({ rootYawDeg: deg })"
                          >
                            {{ deg > 0 ? '+' + deg + '°' : deg + '°' }}
                          </button>
                        }
                      </div>
                    </div>
                    <div class="ais-row" style="gap: 10px">
                      <input
                        type="range"
                        min="-180"
                        max="180"
                        step="1"
                        [value]="cfg.rootYawDeg"
                        aria-label="Root yaw degrees"
                        (input)="update({ rootYawDeg: numVal($event) })"
                        class="ais-range"
                        style="flex: 1"
                      />
                      <span class="ais-mono" style="width: 44px; text-align: right; font-size: 11px; color: var(--v4-text-secondary)">
                        {{ fmtSignedDeg(cfg.rootYawDeg) }}
                      </span>
                    </div>
                  </div>

                  <div class="rt-acc__row" style="padding-top: 4px; padding-bottom: 4px">
                    <label class="rt-check-row">
                      <span>Center X/Z at origin</span>
                      <input type="checkbox" class="ais-checkbox" [checked]="cfg.centerOriginXZ" (change)="update({ centerOriginXZ: boolVal($event) })" />
                    </label>
                  </div>

                  <div class="rt-acc__row" style="padding-top: 4px; padding-bottom: 4px">
                    <label class="rt-check-row">
                      <span>In-place</span>
                      <input type="checkbox" class="ais-checkbox" [checked]="cfg.inPlace" (change)="update({ inPlace: boolVal($event) })" />
                    </label>
                  </div>

                  <div class="rt-acc__row">
                    <div class="ais-row-between">
                      <div class="ais-row" style="gap: 8px">
                        <span style="font-size: 12px; font-weight: 500">Floor ground</span>
                        @if (sum.applied && Math.abs(sum.applied.groundingOffsetY) > 0.001) {
                          <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-secondary)">
                            {{ sum.applied.groundingOffsetY >= 0 ? '+' : '' }}{{ Math.round(sum.applied.groundingOffsetY * 1000) }}mm
                          </span>
                        }
                      </div>
                      <div class="ais-segmented">
                        @for (opt of groundingModes; track opt.id) {
                          <button
                            type="button"
                            class="ais-segmented__btn"
                            [class.ais-segmented__btn--active]="cfg.grounding.mode === opt.id"
                            (click)="updateGrounding({ mode: opt.id })"
                          >
                            {{ opt.label }}
                          </button>
                        }
                      </div>
                    </div>

                    @if (cfg.grounding.mode !== 'off') {
                      <label class="rt-check-row" style="font-weight: 400; color: var(--v4-text-secondary)">
                        <span>Remove vertical drift</span>
                        <input type="checkbox" class="ais-checkbox" [checked]="cfg.grounding.removeDrift" (change)="updateGrounding({ removeDrift: boolVal($event) })" />
                      </label>

                      <div class="ais-col" style="gap: 4px">
                        <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Sole offset</span>
                          <span class="ais-mono">
                            {{ cfg.grounding.footOffsetMm > 0 ? '+' + Math.round(cfg.grounding.footOffsetMm) : Math.round(cfg.grounding.footOffsetMm) }}mm
                          </span>
                        </div>
                        <input
                          type="range"
                          min="-120"
                          max="120"
                          step="1"
                          [value]="cfg.grounding.footOffsetMm"
                          aria-label="Sole offset millimeters"
                          (input)="updateGrounding({ footOffsetMm: numVal($event) })"
                          class="ais-range"
                        />
                      </div>

                      <div class="ais-col" style="gap: 4px">
                        <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Anti-skate</span>
                          <span class="ais-mono">{{ Math.round(cfg.grounding.antiSkate * 100) }}%</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          [value]="cfg.grounding.antiSkate"
                          aria-label="Anti-skate strength"
                          (input)="updateGrounding({ antiSkate: numVal($event) })"
                          class="ais-range"
                        />
                      </div>
                    }
                  </div>

                  <div class="rt-acc__row">
                    <div class="ais-row-between">
                      <div class="ais-row" style="gap: 8px">
                        <span style="font-size: 12px; font-weight: 500">Hips scale</span>
                        @if (sum.applied) {
                          <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-secondary)">
                            {{ sum.applied.appliedHipsScale.toFixed(2) }}×
                          </span>
                        }
                      </div>
                      <div class="ais-segmented">
                        <button
                          type="button"
                          class="ais-segmented__btn"
                          [class.ais-segmented__btn--active]="cfg.hipsScaleMode === 'auto'"
                          (click)="update({ hipsScaleMode: 'auto' })"
                        >
                          Auto
                        </button>
                        <button
                          type="button"
                          class="ais-segmented__btn"
                          [class.ais-segmented__btn--active]="cfg.hipsScaleMode === 'manual'"
                          (click)="update({ hipsScaleMode: 'manual' })"
                        >
                          Manual
                        </button>
                      </div>
                    </div>

                    @if (cfg.hipsScaleMode === 'manual') {
                      <div class="ais-row" style="gap: 10px">
                        <input
                          type="range"
                          min="0.5"
                          max="1.8"
                          step="0.01"
                          [value]="cfg.hipsScale"
                          aria-label="Hips scale"
                          (input)="update({ hipsScaleMode: 'manual', hipsScale: numVal($event) })"
                          class="ais-range"
                          style="flex: 1"
                        />
                        <span class="ais-mono" style="width: 44px; text-align: right; font-size: 11px; color: var(--v4-text-secondary)">
                          {{ cfg.hipsScale.toFixed(2) }}×
                        </span>
                      </div>
                    }
                  </div>

                  @if (!sum.isNativeVrm) {
                    <div class="rt-acc__row" style="padding-top: 4px; padding-bottom: 4px">
                      <label class="rt-check-row">
                        <span class="ais-row" style="gap: 6px">
                          <span>T-pose align</span>
                          @if (sum.applied && sum.applied.aPoseAlignedBones.length > 0) {
                            <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-secondary); font-weight: 400">
                              {{ sum.applied.aPoseAlignedBones.length }} limb{{ sum.applied.aPoseAlignedBones.length === 1 ? '' : 's' }}
                            </span>
                          }
                        </span>
                        <input type="checkbox" class="ais-checkbox" [checked]="cfg.autoTPoseAlign" (change)="update({ autoTPoseAlign: boolVal($event) })" />
                      </label>
                    </div>

                    <div class="rt-acc__row">
                      <div class="ais-row-between">
                        <div class="ais-row" style="gap: 6px">
                          <span style="font-size: 12px; font-weight: 500">Spine fold</span>
                          @if (sum.applied?.foldedUpperChest) {
                            <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">active</span>
                          }
                        </div>
                        <div class="ais-segmented">
                          @for (opt of spineFoldModes; track opt.id) {
                            <button
                              type="button"
                              class="ais-segmented__btn"
                              [class.ais-segmented__btn--active]="cfg.spineFoldMode === opt.id"
                              (click)="update({ spineFoldMode: opt.id })"
                            >
                              {{ opt.label }}
                            </button>
                          }
                        </div>
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 2. Denoise & Spikes -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="denoiseOpen.set(!denoiseOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ denoiseOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Denoise &amp; spikes</span>
                </span>
                @if (cfg.denoise.enabled) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ sum.applied && sum.applied.spikesRemoved > 0 ? sum.applied.spikesRemoved + ' fixed' : Math.round(cfg.denoise.smoothStrength * 100) + '%' }}
                  </span>
                }
              </button>

              @if (denoiseOpen()) {
                <div class="rt-acc__body">
                  <label class="rt-check-row">
                    <span>Enable denoise</span>
                    <input type="checkbox" class="ais-checkbox" [checked]="cfg.denoise.enabled" (change)="updateDenoise({ enabled: boolVal($event) })" />
                  </label>

                  <div class="ais-col" style="gap: 4px">
                    <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                      <span>Spike clamp</span>
                      <span class="ais-mono">{{ cfg.denoise.spikeThresholdDeg.toFixed(0) }}°/f</span>
                    </div>
                    <input
                      type="range"
                      min="6"
                      max="60"
                      step="1"
                      [value]="cfg.denoise.spikeThresholdDeg"
                      aria-label="Spike threshold degrees per frame"
                      (input)="updateDenoise({ enabled: true, spikeThresholdDeg: numVal($event) })"
                      class="ais-range"
                    />
                  </div>

                  <div class="ais-col" style="gap: 4px">
                    <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                      <span>Adaptive smoothing</span>
                      <span class="ais-mono">{{ Math.round(cfg.denoise.smoothStrength * 100) }}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      [value]="cfg.denoise.smoothStrength"
                      aria-label="Adaptive quaternion smoothing"
                      (input)="updateDenoise({ enabled: true, smoothStrength: numVal($event) })"
                      class="ais-range"
                    />
                  </div>

                  <div class="ais-col" style="gap: 4px">
                    <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                      <span>Root smoothing</span>
                      <span class="ais-mono">{{ Math.round(cfg.denoise.hipsSmoothStrength * 100) }}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      [value]="cfg.denoise.hipsSmoothStrength"
                      aria-label="Root translation smoothing"
                      (input)="updateDenoise({ enabled: true, hipsSmoothStrength: numVal($event) })"
                      class="ais-range"
                    />
                  </div>
                </div>
              }
            </div>

            <!-- 3. Hands & Face -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="handsFaceOpen.set(!handsFaceOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ handsFaceOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Hands &amp; face</span>
                </span>
                @if (handsFaceSummaryText()) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ handsFaceSummaryText() }}
                  </span>
                }
              </button>

              @if (handsFaceOpen()) {
                <div class="rt-acc__body">
                  <div class="rt-grid-2">
                    <label class="rt-field">
                      <span class="rt-field__label">Left hand</span>
                      <select
                        class="ais-select ais-select--sm"
                        aria-label="Left hand preset"
                        [value]="cfg.hands.leftPreset"
                        (change)="updateHands({ leftPreset: strVal($event) })"
                      >
                        @for (preset of handPresetIds; track preset) {
                          <option [value]="preset">{{ handPresetLabels[preset] }}</option>
                        }
                      </select>
                    </label>
                    <label class="rt-field">
                      <span class="rt-field__label">Right hand</span>
                      <select
                        class="ais-select ais-select--sm"
                        aria-label="Right hand preset"
                        [value]="cfg.hands.rightPreset"
                        (change)="updateHands({ rightPreset: strVal($event) })"
                      >
                        @for (preset of handPresetIds; track preset) {
                          <option [value]="preset">{{ handPresetLabels[preset] }}</option>
                        }
                      </select>
                    </label>
                  </div>

                  @if (cfg.hands.leftPreset !== 'original' || cfg.hands.rightPreset !== 'original') {
                    <div class="ais-col" style="gap: 4px">
                      <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                        <span>Hand strength</span>
                        <span class="ais-mono">{{ Math.round(cfg.hands.strength * 100) }}%</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        [value]="cfg.hands.strength"
                        aria-label="Hand strength"
                        (input)="updateHands({ strength: numVal($event) })"
                        class="ais-range"
                      />
                    </div>

                    <label class="rt-check-row" style="font-weight: 400; color: var(--v4-text-secondary)">
                      <span>Override existing source fingers</span>
                      <input type="checkbox" class="ais-checkbox" [checked]="cfg.hands.overrideExisting" (change)="updateHands({ overrideExisting: boolVal($event) })" />
                    </label>
                  }

                  <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined ais-btn--block" (click)="addHandWindow()">
                    <span class="material-symbols-outlined icon-sm">add</span>
                    <span>Add hand window at {{ currentTimeSec().toFixed(2) }}s</span>
                  </button>

                  @for (win of cfg.hands.windows; track win.id) {
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input
                          type="checkbox"
                          class="ais-checkbox"
                          [checked]="win.enabled"
                          [attr.aria-label]="'Enable hand window ' + win.preset"
                          (change)="updateHandWindow(win.id, { enabled: boolVal($event) })"
                        />
                        <select
                          class="ais-select ais-select--sm"
                          aria-label="Hand side"
                          [value]="win.hand"
                          (change)="updateHandWindow(win.id, { hand: strVal($event) })"
                        >
                          <option value="both">Both</option>
                          <option value="left">Left</option>
                          <option value="right">Right</option>
                        </select>
                        <select
                          class="ais-select ais-select--sm"
                          style="flex: 1"
                          aria-label="Window hand preset"
                          [value]="win.preset"
                          (change)="updateHandWindow(win.id, { preset: strVal($event) })"
                        >
                          @for (p of activeHandPresets; track p) {
                            <option [value]="p">{{ handPresetLabels[p] }}</option>
                          }
                        </select>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete hand window" (click)="deleteHandWindow(win.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>
                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="win.startSec" (input)="updateHandWindow(win.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="win.endSec" (input)="updateHandWindow(win.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Strength</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="1" step="0.1" [value]="win.strength" (input)="updateHandWindow(win.id, { strength: Math.max(0, Math.min(1, numVal($event))) })" />
                        </label>
                      </div>
                    </div>
                  }

                  <div class="ais-divider"></div>

                  <label class="rt-check-row">
                    <span>Auto-blink</span>
                    <input type="checkbox" class="ais-checkbox" [checked]="cfg.face.autoBlink" (change)="updateFace({ autoBlink: boolVal($event) })" />
                  </label>

                  @if (cfg.face.autoBlink) {
                    <div class="rt-grid-2">
                      <div class="ais-col" style="gap: 4px">
                        <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Interval</span>
                          <span class="ais-mono">{{ cfg.face.blinkIntervalSec.toFixed(1) }}s</span>
                        </div>
                        <input type="range" min="1.2" max="8" step="0.2" [value]="cfg.face.blinkIntervalSec" aria-label="Blink interval seconds" (input)="updateFace({ blinkIntervalSec: numVal($event) })" class="ais-range" />
                      </div>
                      <div class="ais-col" style="gap: 4px">
                        <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Duration</span>
                          <span class="ais-mono">{{ Math.round(cfg.face.blinkDurationSec * 1000) }}ms</span>
                        </div>
                        <input type="range" min="0.08" max="0.32" step="0.01" [value]="cfg.face.blinkDurationSec" aria-label="Blink duration seconds" (input)="updateFace({ blinkDurationSec: numVal($event) })" class="ais-range" />
                      </div>
                    </div>
                  }

                  <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined ais-btn--block" (click)="addExpressionWindow()">
                    <span class="material-symbols-outlined icon-sm">add</span>
                    <span>Add expression at {{ currentTimeSec().toFixed(2) }}s</span>
                  </button>

                  @for (expr of cfg.face.expressions; track expr.id) {
                    @let isPreset = isPresetExpression(expr.expression);
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input type="checkbox" class="ais-checkbox" [checked]="expr.enabled" [attr.aria-label]="'Enable ' + expr.expression + ' expression'" (change)="updateExpressionWindow(expr.id, { enabled: boolVal($event) })" />
                        <select
                          class="ais-select ais-select--sm ais-mono"
                          style="flex: 1"
                          aria-label="Expression"
                          [value]="isPreset ? expr.expression : '__custom__'"
                          (change)="onExpressionSelect(expr.id, $event)"
                        >
                          @for (name of commonExpressions; track name) {
                            <option [value]="name">{{ name }}</option>
                          }
                          @if (!isPreset) {
                            <option value="__custom__">{{ expr.expression }}</option>
                          }
                        </select>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete expression" (click)="deleteExpressionWindow(expr.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>

                      <div class="ais-row" style="gap: 8px">
                        <span style="font-size: 10px; color: var(--v4-text-secondary)">Peak</span>
                        <input type="range" min="0" max="1" step="0.05" [value]="expr.peakWeight" [attr.aria-label]="expr.expression + ' peak weight'" (input)="updateExpressionWindow(expr.id, { peakWeight: numVal($event) })" class="ais-range" style="flex: 1" />
                        <span class="ais-mono" style="width: 38px; text-align: right; font-size: 11px; color: var(--v4-text-link)">
                          {{ Math.round(expr.peakWeight * 100) }}%
                        </span>
                      </div>

                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="expr.startSec" (input)="updateExpressionWindow(expr.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="expr.endSec" (input)="updateExpressionWindow(expr.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fade (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="5" step="0.05" [value]="expr.fadeInSec" (input)="onExpressionFade(expr.id, $event)" />
                        </label>
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 4. Foot pins & gravity (IK) -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="footPinsOpen.set(!footPinsOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ footPinsOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Foot pins &amp; gravity (IK)</span>
                </span>
                @if (activeFootPinCount() > 0) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ activeFootPinCount() }} active
                  </span>
                }
              </button>

              @if (footPinsOpen()) {
                <div class="rt-acc__body">
                  <div class="rt-grid-2">
                    <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined" (click)="addFootPin('left', 'plant')">
                      <span class="material-symbols-outlined" style="font-size: 14px">add</span>
                      <span>Pin L &#64; {{ currentTimeSec().toFixed(1) }}s</span>
                    </button>
                    <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined" (click)="addFootPin('right', 'plant')">
                      <span class="material-symbols-outlined" style="font-size: 14px">add</span>
                      <span>Pin R &#64; {{ currentTimeSec().toFixed(1) }}s</span>
                    </button>
                    <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined" (click)="addFootPin('both', 'plant')">
                      <span class="material-symbols-outlined" style="font-size: 14px">add</span>
                      <span>Pin both</span>
                    </button>
                    <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined" (click)="addFootPin('both', 'airborne')">
                      <span class="material-symbols-outlined" style="font-size: 14px">add</span>
                      <span>Jump arc</span>
                    </button>
                  </div>

                  @for (pin of cfg.footPins; track pin.id) {
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input type="checkbox" class="ais-checkbox" [checked]="pin.enabled" [attr.aria-label]="'Enable ' + pin.foot + ' foot pin'" (change)="updateFootPin(pin.id, { enabled: boolVal($event) })" />
                        <select class="ais-select ais-select--sm" style="flex: 1" aria-label="Foot side" [value]="pin.foot" (change)="updateFootPin(pin.id, { foot: strVal($event) })">
                          <option value="left">Left foot</option>
                          <option value="right">Right foot</option>
                          <option value="both">Both feet</option>
                        </select>
                        <select class="ais-select ais-select--sm" style="flex: 1" aria-label="Foot pin mode" [value]="pin.mode" (change)="updateFootPin(pin.id, { mode: strVal($event) })">
                          <option value="plant">Plant (IK)</option>
                          <option value="airborne">Gravity arc</option>
                        </select>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete foot pin" (click)="deleteFootPin(pin.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>

                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="pin.startSec" (input)="updateFootPin(pin.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="pin.endSec" (input)="updateFootPin(pin.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fade (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="5" step="0.02" [value]="pin.fadeInSec" (input)="onFootPinFade(pin.id, $event)" />
                        </label>
                      </div>

                      @if (pin.mode === 'plant') {
                        <div class="ais-row-between" style="flex-wrap: wrap; font-size: 11px; color: var(--v4-text-secondary)">
                          <label class="ais-row" style="gap: 5px; cursor: pointer">
                            <input type="checkbox" class="ais-checkbox" [checked]="pin.lockXZ" (change)="updateFootPin(pin.id, { lockXZ: boolVal($event) })" />
                            <span>Lock XZ</span>
                          </label>
                          <label class="ais-row" style="gap: 5px; cursor: pointer">
                            <input type="checkbox" class="ais-checkbox" [checked]="pin.ankleLevel" (change)="updateFootPin(pin.id, { ankleLevel: boolVal($event) })" />
                            <span>Level ankle</span>
                          </label>
                          <label class="ais-row" style="gap: 4px">
                            <span>Y mm</span>
                            <input type="number" class="ais-input ais-input--sm ais-mono" style="width: 60px" min="-200" max="500" step="5" [value]="pin.floorYMm" (input)="updateFootPin(pin.id, { floorYMm: numVal($event) })" />
                          </label>
                        </div>
                      } @else {
                        <label class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Gravity (m/s²)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" style="width: 80px" min="1" max="25" step="0.1" [value]="pin.gravityMps2" (input)="updateFootPin(pin.id, { gravityMps2: numVal($event) || 9.81 })" />
                        </label>
                      }
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 5. Hand targets (IK) -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="handTargetsOpen.set(!handTargetsOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ handTargetsOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Hand targets (IK)</span>
                </span>
                @if (activeHandTargetCount() > 0) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ activeHandTargetCount() }} active
                  </span>
                }
              </button>

              @if (handTargetsOpen()) {
                <div class="rt-acc__body">
                  <div class="rt-grid-3">
                    @for (tpl of handGestureTemplates; track tpl.id) {
                      <button
                        type="button"
                        class="ais-btn ais-btn--xs ais-btn--outlined"
                        [title]="'Add ' + tpl.label + ' gesture target at ' + currentTimeSec().toFixed(2) + 's'"
                        (click)="addHandTargetTemplate(tpl.id)"
                      >
                        {{ tpl.label }}
                      </button>
                    }
                  </div>

                  @for (target of cfg.handTargets; track target.id) {
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input type="checkbox" class="ais-checkbox" [checked]="target.enabled" [attr.aria-label]="'Enable ' + target.hand + ' hand target'" (change)="updateHandTarget(target.id, { enabled: boolVal($event) })" />
                        <select class="ais-select ais-select--sm" style="flex: 1" aria-label="Target hand" [value]="target.hand" (change)="updateHandTarget(target.id, { hand: strVal($event) })">
                          <option value="both">Both hands</option>
                          <option value="left">Left hand</option>
                          <option value="right">Right hand</option>
                        </select>
                        <select class="ais-select ais-select--sm" style="flex: 1" aria-label="Target reference frame" [value]="target.space" (change)="updateHandTarget(target.id, { space: strVal($event) })">
                          @for (sp of handTargetSpaces; track sp.id) {
                            <option [value]="sp.id">{{ sp.label }}</option>
                          }
                        </select>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete hand target" (click)="deleteHandTarget(target.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>

                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="target.startSec" (input)="updateHandTarget(target.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="target.endSec" (input)="updateHandTarget(target.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fade (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="5" step="0.05" [value]="target.fadeInSec" (input)="onHandTargetFade(target.id, $event)" />
                        </label>
                      </div>

                      <div [class]="target.hand === 'both' ? 'rt-grid-4' : 'rt-grid-3'">
                        @for (lbl of offsetLabels; track lbl; let axisIdx = $index) {
                          <label class="rt-field">
                            <span class="rt-field__label">{{ lbl }}</span>
                            <input type="number" class="ais-input ais-input--sm ais-mono" min="-120" max="120" step="1" [value]="Math.round(target.offsetM[axisIdx] * 100)" (input)="updateHandTargetOffsetCm(target, axisIdx, $event)" />
                          </label>
                        }
                        @if (target.hand === 'both') {
                          <label class="rt-field">
                            <span class="rt-field__label">Gap cm</span>
                            <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="100" step="1" [value]="Math.round(target.spreadM * 100)" (input)="updateHandTarget(target.id, { spreadM: Math.max(0, numVal($event)) / 100 })" />
                          </label>
                        }
                      </div>

                      <div class="rt-grid-2">
                        <label class="rt-field">
                          <span class="rt-field__label">Palm</span>
                          <select class="ais-select ais-select--sm" aria-label="Palm orientation" [value]="target.palmMode" (change)="updateHandTarget(target.id, { palmMode: strVal($event) })">
                            @for (pm of handPalmModes; track pm.id) {
                              <option [value]="pm.id">{{ pm.label }}</option>
                            }
                          </select>
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fingers</span>
                          <select class="ais-select ais-select--sm" aria-label="Target finger preset" [value]="target.handPreset ?? '__none__'" (change)="onHandTargetPreset(target.id, $event)">
                            <option value="__none__">Keep clip</option>
                            @for (p of activeHandPresets; track p) {
                              <option [value]="p">{{ handPresetLabels[p] }}</option>
                            }
                          </select>
                        </label>
                      </div>

                      <div class="ais-row" style="gap: 8px">
                        <span style="font-size: 10px; color: var(--v4-text-secondary)">Elbow</span>
                        <input type="range" min="-90" max="90" step="5" [value]="target.elbowSwivelDeg" aria-label="Elbow swivel degrees" (input)="updateHandTarget(target.id, { elbowSwivelDeg: numVal($event) })" class="ais-range" style="flex: 1" />
                        <span class="ais-mono" style="width: 38px; text-align: right; font-size: 10px; color: var(--v4-text-secondary)">
                          {{ fmtSignedDeg(target.elbowSwivelDeg) }}
                        </span>
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 6. Pose keyframes -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="poseKeyframesOpen.set(!poseKeyframesOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ poseKeyframesOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Pose keyframes</span>
                </span>
                @if (cfg.poseKeyframes.length > 0) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ activePoseKeyframeCount() }}/{{ cfg.poseKeyframes.length }}
                  </span>
                }
              </button>

              @if (poseKeyframesOpen()) {
                <div class="rt-acc__body">
                  @if (hasActiveModel()) {
                    <button
                      type="button"
                      class="ais-btn ais-btn--xs ais-btn--outlined ais-btn--block"
                      (click)="openSculptAt(sum.clipId, currentTimeSec(), 'armsAndHands')"
                    >
                      <span class="material-symbols-outlined icon-sm">add</span>
                      <span>Freeze &amp; sculpt at {{ currentTimeSec().toFixed(2) }}s</span>
                    </button>
                  }

                  @for (kf of cfg.poseKeyframes; track kf.id) {
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input type="checkbox" class="ais-checkbox" [checked]="kf.enabled" [attr.aria-label]="'Enable ' + (kf.label ?? kf.id)" (change)="updatePoseKeyframe(kf.id, { enabled: boolVal($event) })" />
                        <div style="min-width: 0; flex: 1">
                          <div style="font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                            {{ kf.label ?? kf.id }}
                          </div>
                          <div class="ais-mono" style="font-size: 10px; color: var(--v4-text-secondary)">
                            {{ kf.mask }} · {{ keyframeBoneCount(kf) }} bones
                          </div>
                        </div>
                        @if (hasActiveModel()) {
                          <button
                            type="button"
                            class="ais-btn ais-btn--xs ais-btn--outlined"
                            (click)="openSculptAt(sum.clipId, keyframeMidSec(kf), kf.mask)"
                          >
                            Edit
                          </button>
                        }
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete pose keyframe" (click)="deletePoseKeyframe(kf.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>

                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="kf.startSec" (input)="updatePoseKeyframe(kf.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="kf.endSec" (input)="updatePoseKeyframe(kf.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fade (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="5" step="0.02" [value]="kf.fadeInSec" (input)="onPoseKeyframeFade(kf.id, $event)" />
                        </label>
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 7. Pose tweaks -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="tweaksOpen.set(!tweaksOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ tweaksOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Pose tweaks</span>
                </span>
                @if (cfg.poseTweaks.length > 0) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ activePoseTweakCount() }}/{{ cfg.poseTweaks.length }}
                  </span>
                }
              </button>

              @if (tweaksOpen()) {
                <div class="rt-acc__body">
                  <button type="button" class="ais-btn ais-btn--xs ais-btn--outlined ais-btn--block" (click)="addPoseTweak()">
                    <span class="material-symbols-outlined icon-sm">add</span>
                    <span>Add at {{ currentTimeSec().toFixed(2) }}s</span>
                  </button>

                  @for (tw of cfg.poseTweaks; track tw.id) {
                    <div class="rt-subcard">
                      <div class="ais-row" style="gap: 6px">
                        <input type="checkbox" class="ais-checkbox" [checked]="tw.enabled" [attr.aria-label]="'Enable ' + tw.bone + ' tweak'" (change)="updatePoseTweak(tw.id, { enabled: boolVal($event) })" />
                        <select class="ais-select ais-select--sm ais-mono" style="flex: 1" aria-label="Bone" [value]="tw.bone" (change)="updatePoseTweak(tw.id, { bone: strVal($event) })">
                          @for (bone of sum.availableVrmBones; track bone) {
                            <option [value]="bone">{{ bone }}</option>
                          }
                        </select>
                        <button
                          type="button"
                          class="ais-btn ais-btn--xs ais-btn--outlined ais-mono"
                          title="Toggle local / parent space"
                          (click)="updatePoseTweak(tw.id, { space: tw.space === 'local' ? 'parent' : 'local' })"
                        >
                          {{ tw.space }}
                        </button>
                        <button type="button" class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger" aria-label="Delete tweak" (click)="deletePoseTweak(tw.id)">
                          <span class="material-symbols-outlined icon-sm">delete</span>
                        </button>
                      </div>

                      <div class="rt-grid-3">
                        <label class="rt-field">
                          <span class="rt-field__label">Start (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="tw.startSec" (input)="updatePoseTweak(tw.id, { startSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">End (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="clipDuration()" step="0.05" [value]="tw.endSec" (input)="updatePoseTweak(tw.id, { endSec: numVal($event) })" />
                        </label>
                        <label class="rt-field">
                          <span class="rt-field__label">Fade (s)</span>
                          <input type="number" class="ais-input ais-input--sm ais-mono" min="0" max="5" step="0.05" [value]="tw.fadeInSec" (input)="onPoseTweakFade(tw.id, $event)" />
                        </label>
                      </div>

                      @for (axis of axes; track axis; let idx = $index) {
                        <div class="ais-row" style="gap: 8px">
                          <span class="ais-mono" style="width: 14px; font-size: 10px; color: var(--v4-text-secondary)">{{ axis }}</span>
                          <input type="range" min="-180" max="180" step="1" [value]="tw.rotationDeg[idx]" [attr.aria-label]="tw.bone + ' ' + axis + ' degrees'" (input)="onPoseTweakAxis(tw, idx, $event)" class="ais-range" style="flex: 1" />
                          <span
                            class="ais-mono"
                            style="width: 40px; text-align: right; font-size: 11px"
                            [style.color]="Math.abs(tw.rotationDeg[idx]) > 0.1 ? 'var(--v4-text-link)' : 'var(--v4-text-secondary)'"
                          >
                            {{ tw.rotationDeg[idx] > 0 ? '+' + tw.rotationDeg[idx] + '°' : tw.rotationDeg[idx] + '°' }}
                          </span>
                        </div>
                      }
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 8. Trim, loop & optimize -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="cleanupOpen.set(!cleanupOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ cleanupOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Trim, loop &amp; optimize</span>
                </span>
                @if (sum.applied && (sum.applied.trimmed || sum.applied.loopBlendSec > 0 || sum.applied.compression.decimated)) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ sum.applied.compression.decimated ? '-' + sum.applied.compression.reductionPercent + '%' : sum.applied.loopBlendSec > 0 ? 'loop ' + sum.applied.loopBlendSec.toFixed(2) + 's' : sum.applied.duration.toFixed(2) + 's' }}
                  </span>
                }
              </button>

              @if (cleanupOpen()) {
                <div class="rt-acc__body">
                  <div class="rt-grid-2">
                    <label class="rt-field">
                      <span class="rt-field__label">Trim start (s)</span>
                      <input type="number" class="ais-input ais-input--sm ais-mono" min="0" [max]="sourceDuration()" step="0.05" [value]="cfg.cleanup.trimStartSec" (input)="updateCleanup({ trimStartSec: Math.max(0, numVal($event)) })" />
                    </label>
                    <label class="rt-field">
                      <span class="rt-field__label">Trim end (s)</span>
                      <input type="number" class="ais-input ais-input--sm ais-mono" min="0.05" [max]="sourceDuration()" step="0.05" [placeholder]="sourceDuration().toFixed(2)" [value]="cfg.cleanup.trimEndSec ?? ''" (input)="onTrimEndInput($event)" />
                    </label>
                  </div>

                  <div class="ais-col" style="gap: 4px">
                    <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                      <span>Loop blend</span>
                      <span class="ais-mono">{{ cfg.cleanup.loopBlendSec.toFixed(2) }}s</span>
                    </div>
                    <input type="range" min="0" [max]="Math.min(1.5, Math.max(0.2, clipDuration() * 0.45))" step="0.05" [value]="cfg.cleanup.loopBlendSec" aria-label="Loop blend" (input)="updateCleanup({ loopBlendSec: numVal($event) })" class="ais-range" />
                  </div>

                  <label class="rt-check-row">
                    <span>Optimize keyframes</span>
                    <input type="checkbox" class="ais-checkbox" [checked]="cfg.cleanup.decimateEnabled" (change)="updateCleanup({ decimateEnabled: boolVal($event) })" />
                  </label>

                  @if (cfg.cleanup.decimateEnabled) {
                    <div class="ais-col" style="gap: 4px">
                      <div class="ais-row-between" style="font-size: 11px; color: var(--v4-text-secondary)">
                        <span>Angle tolerance</span>
                        <span class="ais-mono">{{ cfg.cleanup.decimateRotationDeg.toFixed(2) }}°</span>
                      </div>
                      <input type="range" min="0.1" max="2" step="0.05" [value]="cfg.cleanup.decimateRotationDeg" aria-label="Angle tolerance" (input)="updateCleanup({ decimateRotationDeg: numVal($event) })" class="ais-range" />
                      @if (sum.applied) {
                        <div class="ais-row-between ais-mono" style="font-size: 11px; color: var(--v4-text-secondary)">
                          <span>Keyframes</span>
                          <span style="color: var(--v4-text-link)">
                            {{ sum.applied.compression.rawKeyframes }} → {{ sum.applied.compression.optimizedKeyframes }} (-{{ sum.applied.compression.reductionPercent }}%)
                          </span>
                        </div>
                      }
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 9. Limb roll -->
            <div class="rt-acc">
              <button type="button" class="rt-acc__btn" (click)="rollOpen.set(!rollOpen())">
                <span class="ais-row" style="gap: 6px">
                  <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                    {{ rollOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Limb roll</span>
                </span>
                @if (activeRollCount() > 0) {
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-link)">
                    {{ activeRollCount() }} adjusted
                  </span>
                }
              </button>

              @if (rollOpen()) {
                <div class="rt-acc__body">
                  @for (boneKey of limbRollBoneKeys; track boneKey) {
                    @let deg = cfg.limbRollOffsetsDeg[boneKey] ?? 0;
                    <div class="ais-col" style="gap: 4px">
                      <div class="ais-row-between" style="font-size: 11px">
                        <span style="color: var(--v4-text-secondary)">{{ limbRollLabels[boneKey] }}</span>
                        <span class="ais-mono" [style.color]="Math.abs(deg) > 0.1 ? 'var(--v4-text-link)' : 'var(--v4-text-secondary)'">
                          {{ deg > 0 ? '+' + deg + '°' : deg + '°' }}
                        </span>
                      </div>
                      <input type="range" min="-90" max="90" step="1" [value]="deg" [attr.aria-label]="limbRollLabels[boneKey]" (input)="updateLimbRoll(boneKey, numVal($event))" class="ais-range" />
                    </div>
                  }
                </div>
              }
            </div>

            <!-- 10. Bone mapping (foreign rigs only) -->
            @if (!sum.isNativeVrm) {
              <div class="rt-acc">
                <button type="button" class="rt-acc__btn" (click)="bonesOpen.set(!bonesOpen())">
                  <span class="ais-row" style="gap: 6px">
                    <span class="material-symbols-outlined icon-sm" style="color: var(--v4-text-secondary)">
                      {{ bonesOpen() ? 'expand_more' : 'chevron_right' }}
                    </span>
                    <span>Bone mapping</span>
                  </span>
                  <span class="ais-mono" style="font-size: 11px; color: var(--v4-text-secondary)">
                    {{ sum.mappingReport.matchedCount }} mapped · {{ sum.mappingReport.unmappedCount }} unmapped
                  </span>
                </button>

                @if (bonesOpen()) {
                  <div class="rt-acc__body">
                    <div class="ais-segmented">
                      <button type="button" class="ais-segmented__btn" [class.ais-segmented__btn--active]="boneFilter() === 'all'" (click)="boneFilter.set('all')">
                        All ({{ sum.sourceBones.length }})
                      </button>
                      <button type="button" class="ais-segmented__btn" [class.ais-segmented__btn--active]="boneFilter() === 'matched'" (click)="boneFilter.set('matched')">
                        Mapped ({{ sum.mappingReport.matchedCount }})
                      </button>
                      <button type="button" class="ais-segmented__btn" [class.ais-segmented__btn--active]="boneFilter() === 'unmapped'" (click)="boneFilter.set('unmapped')">
                        Unmapped ({{ sum.mappingReport.unmappedCount }})
                      </button>
                    </div>

                    <div class="rt-bone-list ais-scroll">
                      @for (sourceName of filteredSourceBones(); track sourceName) {
                        @let hit = matchedBySource().get(sourceName);
                        <div class="rt-bone-row">
                          <span class="ais-mono" style="min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap" [title]="sourceName">
                            {{ sourceName }}
                          </span>
                          <select
                            class="ais-select ais-select--sm ais-mono"
                            style="max-width: 148px"
                            [style.border-color]="hit?.source === 'override' ? 'var(--v4-text-link)' : null"
                            [style.color]="hit?.source === 'override' ? 'var(--v4-text-link)' : null"
                            [value]="hit ? hit.vrmBone : '__unmapped__'"
                            [attr.aria-label]="'Map ' + sourceName"
                            (change)="onBoneOverride(sourceName, $event)"
                          >
                            <option value="__unmapped__">Unmapped</option>
                            @for (vrmBone of sum.availableVrmBones; track vrmBone) {
                              <option [value]="vrmBone">{{ vrmBone }}</option>
                            }
                          </select>
                        </div>
                      }
                    </div>
                  </div>
                }
              </div>
            }

            <!-- Export footer options -->
            @if (activeLayerCount() > 0 || hasActiveModel()) {
              <div class="rt-acc">
                <div class="rt-acc__list">
                  @if (activeLayerCount() > 0) {
                    <div class="rt-acc__row" style="padding-top: 4px; padding-bottom: 4px">
                      <label class="rt-check-row">
                        <span>Bake {{ activeLayerCount() }} active layer{{ activeLayerCount() === 1 ? '' : 's' }}</span>
                        <input type="checkbox" class="ais-checkbox" [checked]="exportIncludeLayers()" (change)="exportIncludeLayers.set(boolVal($event))" />
                      </label>
                    </div>
                  }
                  @if (hasActiveModel()) {
                    <div class="rt-acc__row" style="padding-top: 4px; padding-bottom: 4px">
                      <label class="rt-check-row">
                        <span>Include Look expressions</span>
                        <input type="checkbox" class="ais-checkbox" [checked]="exportIncludeLook()" (change)="exportIncludeLook.set(boolVal($event))" />
                      </label>
                    </div>
                  }
                </div>
              </div>
            }
          </div>
        </div>
    }
  `,
})
export class RetargetDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<RetargetDialogComponent>);
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  protected readonly Math = Math;
  protected readonly handPresetIds = HAND_PRESET_IDS;
  protected readonly handPresetLabels = HAND_PRESET_LABELS;
  protected readonly activeHandPresets = ACTIVE_HAND_PRESETS;
  protected readonly handGestureTemplates = HAND_GESTURE_TEMPLATES;
  protected readonly handTargetSpaces = HAND_TARGET_SPACES;
  protected readonly handPalmModes = HAND_PALM_MODES;
  protected readonly quickYawOptions = QUICK_YAW_OPTIONS;
  protected readonly commonExpressions = COMMON_EXPRESSIONS;
  protected readonly limbRollBoneKeys = LIMB_ROLL_BONE_KEYS;
  protected readonly limbRollLabels = LIMB_ROLL_LABELS;
  protected readonly offsetLabels = ['R cm', 'U cm', 'F cm'] as const;
  protected readonly axes = ['X', 'Y', 'Z'] as const;
  protected readonly groundingModes: ReadonlyArray<{ id: GroundingMode; label: string }> = [
    { id: 'off', label: 'Off' },
    { id: 'clamp', label: 'Clamp' },
    { id: 'ground', label: 'Ground' },
  ];
  protected readonly spineFoldModes: ReadonlyArray<{ id: 'auto' | 'always' | 'never'; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 'always', label: 'Fold' },
    { id: 'never', label: 'Off' },
  ];
  protected readonly loopModes: ReadonlyArray<{ id: 'auto' | 'force' | 'off'; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 'force', label: 'Force' },
    { id: 'off', label: 'Off' },
  ];

  readonly open = computed(() => this.state.retargetClipId() !== null);
  readonly summary = this.workbench.retargetSummary;
  readonly currentTimeSec = computed(() => this.state.animation().timeSec);
  readonly hasActiveModel = computed(() => Boolean(this.state.model()));
  readonly activeLayerCount = computed(() => {
    const clipId = this.state.retargetClipId();
    return this.state.animation().layers.filter((l) => l.clipId !== clipId && l.weight > 1e-4).length;
  });

  readonly autoCleanupOpen = signal(true);
  readonly groundingOpen = signal(false);
  readonly denoiseOpen = signal(false);
  readonly handsFaceOpen = signal(false);
  readonly footPinsOpen = signal(false);
  readonly handTargetsOpen = signal(false);
  readonly poseKeyframesOpen = signal(false);
  readonly tweaksOpen = signal(false);
  readonly cleanupOpen = signal(false);
  readonly rollOpen = signal(false);
  readonly bonesOpen = signal(false);
  readonly boneFilter = signal<'all' | 'matched' | 'unmapped'>('all');
  readonly exportIncludeLayers = signal(true);
  readonly exportIncludeLook = signal(false);

  readonly clipDuration = computed(() => this.summary()?.applied?.duration ?? 4);
  readonly sourceDuration = computed(
    () => this.summary()?.applied?.sourceDuration ?? this.clipDuration(),
  );
  readonly isModified = computed(() => {
    const s = this.summary();
    return s ? hasActivePolishEdits(s.config) : false;
  });

  readonly diagFloorBad = computed(() => {
    const d = this.workbench.retargetDiagnostics();
    return Boolean(
      d &&
        (d.floatingFrameRatio > 0.25 ||
          d.sinkingFrameRatio > 0.15 ||
          Math.abs(d.medianSoleClearanceM) > 0.03),
    );
  });

  readonly autoCleanupBadgeText = computed(() => {
    const r = this.summary()?.autoCleanupReport;
    if (!r) return '';
    if (!r.enabled || r.bypassRaw) return r.bypassRaw ? 'Raw' : 'Off';
    if (r.unresolvedCount > 0) return `${r.fixedCount} fixed · ${r.unresolvedCount} unres`;
    if (r.fixedCount > 0) return `${r.fixedCount} fixed`;
    return 'Clean';
  });

  readonly groundingSummaryText = computed(() => {
    const cfg = this.summary()?.config;
    if (!cfg) return '';
    const parts: string[] = [];
    if (Math.abs(cfg.rootYawDeg) > 0.5) parts.push(this.fmtSignedDeg(cfg.rootYawDeg));
    if (cfg.grounding.mode !== 'off') parts.push(cfg.grounding.mode);
    if (cfg.inPlace) parts.push('in-place');
    return parts.join(' · ');
  });

  readonly handsFaceSummaryText = computed(() => {
    const cfg = this.summary()?.config;
    if (!cfg) return '';
    const parts: string[] = [];
    if (cfg.hands.leftPreset !== 'original' || cfg.hands.rightPreset !== 'original') {
      parts.push(
        cfg.hands.leftPreset === cfg.hands.rightPreset
          ? cfg.hands.leftPreset
          : `${cfg.hands.leftPreset}/${cfg.hands.rightPreset}`,
      );
    } else if (cfg.hands.windows.some((w) => w.enabled)) {
      parts.push(`${cfg.hands.windows.filter((w) => w.enabled).length} hand`);
    }
    if (cfg.face.autoBlink) parts.push('blink');
    const activeExprs = cfg.face.expressions.filter((e) => e.enabled && e.peakWeight > 0.01);
    if (activeExprs.length > 0) parts.push(`${activeExprs.length} expr`);
    return parts.join(' · ');
  });

  readonly activeFootPinCount = computed(
    () => this.summary()?.config.footPins.filter((p) => p.enabled).length ?? 0,
  );
  readonly activeHandTargetCount = computed(
    () => this.summary()?.config.handTargets.filter((t) => t.enabled).length ?? 0,
  );
  readonly activePoseKeyframeCount = computed(
    () => this.summary()?.config.poseKeyframes.filter((k) => k.enabled).length ?? 0,
  );
  readonly activePoseTweakCount = computed(
    () => this.summary()?.config.poseTweaks.filter((t) => t.enabled).length ?? 0,
  );
  readonly activeRollCount = computed(() => {
    const cfg = this.summary()?.config;
    if (!cfg) return 0;
    return Object.values(cfg.limbRollOffsetsDeg).filter(
      (v) => typeof v === 'number' && Math.abs(v) > 1e-4,
    ).length;
  });

  readonly matchedBySource = computed(() => {
    const map = new Map<string, { vrmBone: VrmHumanBoneName; source: 'profile' | 'override' }>();
    const s = this.summary();
    if (!s) return map;
    for (const entry of s.mappingReport.matched) {
      map.set(entry.sourceName, { vrmBone: entry.vrmBone, source: entry.source });
    }
    return map;
  });

  readonly filteredSourceBones = computed(() => {
    const s = this.summary();
    if (!s) return [];
    const matched = this.matchedBySource();
    const filter = this.boneFilter();
    return s.sourceBones.filter((name) => {
      const hit = matched.has(name);
      if (filter === 'matched') return hit;
      if (filter === 'unmapped') return !hit;
      return true;
    });
  });

  close(): void {
    this.dialogRef.close();
  }

  openPoseTelemetry(): void {
    this.close();
    const store = useBenchStore.getState();
    store.setPoseCardOpen(true);
    store.setActiveTab('animation');
    store.setDesktopPanelOpen(true);
    if (window.innerWidth < 768) store.setSheetOpen(true);
    void this.workbench.refreshPoseTelemetry();
  }

  openSculptAt(clipId: string, timeSec: number, mask?: PoseKeyframeMask): void {
    this.workbench.openSculpt({ clipId, timeSec, mask });
  }

  triggerExport(): void {
    const s = this.summary();
    if (!s) return;
    this.workbench.exportVrma(s.clipId, {
      includeLayers: this.exportIncludeLayers(),
      includeLookExpressions: this.exportIncludeLook(),
      optimize: s.config.cleanup.decimateEnabled,
    });
  }

  fmtSignedDeg(deg: number): string {
    const rounded = Math.round(deg);
    return rounded > 0 ? `+${rounded}°` : `${rounded}°`;
  }

  fmtSignedCm(meters: number): string {
    const cm = meters * 100;
    if (Math.abs(cm) < 0.05) return '0.0cm';
    return `${cm > 0 ? '+' : ''}${cm.toFixed(1)}cm`;
  }

  numVal(e: Event): number {
    return Number((e.target as HTMLInputElement).value) || 0;
  }

  boolVal(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  strVal(e: Event): any {
    return (e.target as HTMLSelectElement).value;
  }

  update(patch: Partial<RetargetConfig>): void {
    const s = this.summary();
    if (!s) return;
    this.workbench.updateRetargetConfig(s.clipId, patch);
  }

  updateGrounding(patch: Partial<RetargetConfig['grounding']>): void {
    const s = this.summary();
    if (!s) return;
    const next = { ...s.config.grounding, ...patch };
    this.update({ grounding: next, floorClamp: next.mode !== 'off' });
  }

  updateDenoise(patch: Partial<RetargetConfig['denoise']>): void {
    const s = this.summary();
    if (!s) return;
    this.update({ denoise: { ...s.config.denoise, ...patch } });
  }

  updateHands(patch: Partial<RetargetConfig['hands']>): void {
    const s = this.summary();
    if (!s) return;
    this.update({ hands: { ...s.config.hands, ...patch } });
  }

  updateFace(patch: Partial<RetargetConfig['face']>): void {
    const s = this.summary();
    if (!s) return;
    this.update({ face: { ...s.config.face, ...patch } });
  }

  updateCleanup(patch: Partial<RetargetConfig['cleanup']>): void {
    const s = this.summary();
    if (!s) return;
    this.update({ cleanup: { ...s.config.cleanup, ...patch } });
  }

  addHandWindow(): void {
    const s = this.summary();
    if (!s) return;
    const dur = this.clipDuration();
    const center = Math.max(0, Math.min(dur, this.currentTimeSec()));
    const startSec = Math.round(Math.max(0, center - 0.4) * 100) / 100;
    const endSec = Math.round(Math.min(dur, Math.max(startSec + 0.5, center + 0.8)) * 100) / 100;
    const nextWin: HandPoseWindow = {
      id: `hand-${Date.now().toString(36)}`,
      hand: 'both',
      preset: 'open',
      strength: 1,
      startSec,
      endSec,
      fadeInSec: 0.2,
      fadeOutSec: 0.2,
      ease: 'smoothstep',
      enabled: true,
    };
    this.handsFaceOpen.set(true);
    this.updateHands({ windows: [...s.config.hands.windows, nextWin] });
  }

  updateHandWindow(id: string, patch: Partial<HandPoseWindow>): void {
    const s = this.summary();
    if (!s) return;
    this.updateHands({
      windows: s.config.hands.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    });
  }

  deleteHandWindow(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.updateHands({ windows: s.config.hands.windows.filter((w) => w.id !== id) });
  }

  isPresetExpression(name: string): boolean {
    return (VRM_PRESET_EXPRESSION_NAMES as readonly string[]).includes(name);
  }

  addExpressionWindow(): void {
    const s = this.summary();
    if (!s) return;
    const dur = this.clipDuration();
    const center = Math.max(0, Math.min(dur, this.currentTimeSec()));
    const startSec = Math.round(Math.max(0, center - 0.3) * 100) / 100;
    const endSec = Math.round(Math.min(dur, Math.max(startSec + 0.8, center + 1.2)) * 100) / 100;
    const nextExpr: ExpressionTrackWindow = {
      id: `expr-${Date.now().toString(36)}`,
      expression: 'happy',
      peakWeight: 0.65,
      startSec,
      endSec,
      fadeInSec: 0.25,
      fadeOutSec: 0.3,
      ease: 'smoothstep',
      enabled: true,
    };
    this.handsFaceOpen.set(true);
    this.updateFace({ expressions: [...s.config.face.expressions, nextExpr] });
  }

  updateExpressionWindow(id: string, patch: Partial<ExpressionTrackWindow>): void {
    const s = this.summary();
    if (!s) return;
    this.updateFace({
      expressions: s.config.face.expressions.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    });
  }

  onExpressionSelect(id: string, e: Event): void {
    const val = (e.target as HTMLSelectElement).value;
    if (val !== '__custom__') this.updateExpressionWindow(id, { expression: val });
  }

  onExpressionFade(id: string, e: Event): void {
    const v = Math.max(0, this.numVal(e));
    this.updateExpressionWindow(id, { fadeInSec: v, fadeOutSec: v });
  }

  deleteExpressionWindow(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.updateFace({ expressions: s.config.face.expressions.filter((e) => e.id !== id) });
  }

  addFootPin(foot: FootPinTarget, mode: FootPinMode): void {
    const s = this.summary();
    if (!s) return;
    const dur = this.clipDuration();
    const center = Math.max(0, Math.min(dur, this.currentTimeSec()));
    const startSec = Math.round(Math.max(0, center - 0.15) * 100) / 100;
    const endSec = Math.round(Math.min(dur, Math.max(startSec + 0.45, center + 0.55)) * 100) / 100;
    const nextPin: FootPinConstraint = {
      id: `fpin-${Date.now().toString(36)}`,
      foot,
      mode,
      startSec,
      endSec,
      fadeInSec: mode === 'airborne' ? 0.08 : 0.12,
      fadeOutSec: mode === 'airborne' ? 0.08 : 0.12,
      floorYMm: 0,
      lockXZ: mode === 'plant',
      ankleLevel: mode === 'plant',
      gravityMps2: 9.81,
      ease: 'smoothstep',
      enabled: true,
    };
    this.footPinsOpen.set(true);
    this.update({ footPins: [...s.config.footPins, nextPin] });
  }

  updateFootPin(id: string, patch: Partial<FootPinConstraint>): void {
    const s = this.summary();
    if (!s) return;
    this.update({
      footPins: s.config.footPins.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    });
  }

  onFootPinFade(id: string, e: Event): void {
    const v = Math.max(0, this.numVal(e));
    this.updateFootPin(id, { fadeInSec: v, fadeOutSec: v });
  }

  deleteFootPin(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.update({ footPins: s.config.footPins.filter((p) => p.id !== id) });
  }

  addHandTargetTemplate(template: HandGestureTemplateId): void {
    const s = this.summary();
    if (!s) return;
    const dur = this.clipDuration();
    const center = Math.max(0, Math.min(dur, this.currentTimeSec()));
    const startSec = Math.round(Math.max(0, center - 0.15) * 100) / 100;
    const endSec = Math.round(Math.min(dur, Math.max(startSec + 0.8, center + 1.05)) * 100) / 100;
    const nextTarget = createHandTargetFromTemplate(template, { startSec, endSec });
    this.handTargetsOpen.set(true);
    this.update({ handTargets: [...s.config.handTargets, nextTarget] });
  }

  updateHandTarget(id: string, patch: Partial<HandTargetConstraint>): void {
    const s = this.summary();
    if (!s) return;
    this.update({
      handTargets: s.config.handTargets.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  }

  onHandTargetFade(id: string, e: Event): void {
    const v = Math.max(0, this.numVal(e));
    this.updateHandTarget(id, { fadeInSec: v, fadeOutSec: v });
  }

  updateHandTargetOffsetCm(target: HandTargetConstraint, axisIdx: number, e: Event): void {
    const nextOffset: [number, number, number] = [...target.offsetM];
    nextOffset[axisIdx] = Math.round(this.numVal(e) * 10) / 1000;
    this.updateHandTarget(target.id, { offsetM: nextOffset });
  }

  onHandTargetPreset(id: string, e: Event): void {
    const val = (e.target as HTMLSelectElement).value;
    this.updateHandTarget(id, {
      handPreset: val === '__none__' ? undefined : (val as ActiveHandPresetId),
    });
  }

  deleteHandTarget(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.update({ handTargets: s.config.handTargets.filter((t) => t.id !== id) });
  }

  keyframeBoneCount(kf: PoseKeyframe): number {
    return Object.keys(kf.bones).length;
  }

  keyframeMidSec(kf: PoseKeyframe): number {
    return Number(((kf.startSec + kf.endSec) / 2).toFixed(2));
  }

  updatePoseKeyframe(id: string, patch: Partial<PoseKeyframe>): void {
    const s = this.summary();
    if (!s) return;
    this.update({
      poseKeyframes: s.config.poseKeyframes.map((k) => (k.id === id ? { ...k, ...patch } : k)),
      bypassRaw: false,
    });
  }

  onPoseKeyframeFade(id: string, e: Event): void {
    const v = Math.max(0, this.numVal(e));
    this.updatePoseKeyframe(id, { fadeInSec: v, fadeOutSec: v });
  }

  deletePoseKeyframe(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.update({ poseKeyframes: s.config.poseKeyframes.filter((k) => k.id !== id) });
  }

  addPoseTweak(): void {
    const s = this.summary();
    if (!s) return;
    const dur = this.clipDuration();
    const center = Math.max(0, Math.min(dur, this.currentTimeSec()));
    const startSec = Math.round(Math.max(0, center - 0.5) * 100) / 100;
    const endSec = Math.round(Math.min(dur, Math.max(startSec + 0.4, center + 0.5)) * 100) / 100;
    const nextTweak: PoseTweak = {
      id: `tweak-${Date.now().toString(36)}`,
      bone: 'leftLowerArm',
      startSec,
      endSec,
      fadeInSec: 0.25,
      fadeOutSec: 0.25,
      rotationDeg: [0, 0, 0],
      space: 'local',
      ease: 'smoothstep',
      enabled: true,
    };
    this.tweaksOpen.set(true);
    this.update({ poseTweaks: [...s.config.poseTweaks, nextTweak] });
  }

  updatePoseTweak(id: string, patch: Partial<PoseTweak>): void {
    const s = this.summary();
    if (!s) return;
    this.update({
      poseTweaks: s.config.poseTweaks.map((tw) => (tw.id === id ? { ...tw, ...patch } : tw)),
    });
  }

  onPoseTweakFade(id: string, e: Event): void {
    const v = Math.max(0, this.numVal(e));
    this.updatePoseTweak(id, { fadeInSec: v, fadeOutSec: v });
  }

  onPoseTweakAxis(tw: PoseTweak, idx: number, e: Event): void {
    const nextRot: [number, number, number] = [...tw.rotationDeg];
    nextRot[idx] = this.numVal(e);
    this.updatePoseTweak(tw.id, { rotationDeg: nextRot });
  }

  deletePoseTweak(id: string): void {
    const s = this.summary();
    if (!s) return;
    this.update({ poseTweaks: s.config.poseTweaks.filter((tw) => tw.id !== id) });
  }

  onTrimEndInput(e: Event): void {
    const raw = (e.target as HTMLInputElement).value.trim();
    this.updateCleanup({ trimEndSec: raw === '' ? null : Number(raw) });
  }

  onBoneOverride(sourceName: string, e: Event): void {
    const s = this.summary();
    if (!s) return;
    const nextVal = (e.target as HTMLSelectElement).value;
    const nextOverrides: Record<string, VrmHumanBoneName | null> = {
      ...s.config.boneMapOverrides,
    };
    nextOverrides[sourceName] = nextVal === '__unmapped__' ? null : (nextVal as VrmHumanBoneName);
    this.update({ boneMapOverrides: nextOverrides });
  }

  updateLimbRoll(boneKey: string, deg: number): void {
    this.update({ limbRollOffsetsDeg: { [boneKey]: deg } });
  }

  private readonly caseIdToToggleKey: Record<AutoCleanupCaseId, keyof AutoCleanupCaseToggles> = {
    case8: 'case8Proportions',
    case1: 'case1FloorContact',
    case2: 'case2AntiSkate',
    case5: 'case5JointLimits',
    case3: 'case3SelfCollision',
    case6: 'case6Denoise',
    case9: 'case9LoopSeam',
    floorRecheck: 'floorRecheck',
    case4: 'case4SpringBones',
    case7: 'case7Balance',
  };

  isCaseEnabled(id: AutoCleanupCaseId): boolean {
    const cfg = this.summary()?.config.autoCleanup;
    if (!cfg) return true;
    const key = this.caseIdToToggleKey[id];
    return Boolean(cfg.cases[key]);
  }

  updateAutoCleanup(patch: {
    enabled?: boolean;
    loopMode?: 'auto' | 'force' | 'off';
    cases?: Partial<AutoCleanupCaseToggles>;
  }): void {
    const s = this.summary();
    if (!s) return;
    this.update({
      autoCleanup: {
        ...s.config.autoCleanup,
        ...patch,
        cases: {
          ...s.config.autoCleanup.cases,
          ...(patch.cases ?? {}),
        },
      },
    });
  }

  toggleCleanupCase(id: AutoCleanupCaseId, enabled: boolean): void {
    const key = this.caseIdToToggleKey[id];
    this.updateAutoCleanup({ cases: { [key]: enabled } });
  }

  jumpToIssue(timeSec: number): void {
    this.workbench.scrubAnimation(Math.max(0, timeSec));
  }

  openModelPicker(): void {
    this.workbench.openModelPicker();
  }
}
