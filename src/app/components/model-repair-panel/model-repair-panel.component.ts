import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  isVrmRepairPatchNoop,
  type ModelHealthIssue,
  type ModelHealthReport,
  type VrmRepairPatch,
} from '../../../core';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

function metersToMm(m: number): number {
  return Math.round(m * 10000) / 10;
}

function mmToMeters(mm: number): number {
  if (!Number.isFinite(mm)) return 0;
  return mm / 1000;
}

function roundScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.round(scale * 10000) / 10000;
}

@Component({
  selector: 'app-model-repair-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <aside role="region" aria-label="Model check and fix" class="ais-repair-panel ais-glass-elevated">
        <div class="ais-repair-panel__header">
          <div class="ais-repair-panel__titles">
            <h2 class="ais-repair-panel__title">Model check &amp; fix</h2>
            <p class="ais-repair-panel__sub truncate">{{ modelTitle() }}</p>
          </div>
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Close check and fix panel"
            title="Close (Esc)"
            (click)="closePanel.emit()"
          >
            <span class="material-symbols-outlined icon-sm">close</span>
          </button>
        </div>

        <div class="ais-repair-panel__bar">
          <div
            role="radiogroup"
            aria-label="Viewport comparison"
            class="ais-segmented ais-segmented--full"
            style="grid-template-columns: 1fr 1fr;"
          >
            <button
              type="button"
              role="radio"
              class="ais-segmented__btn"
              [class.ais-segmented__btn--active]="viewMode() === 'original'"
              [attr.aria-checked]="viewMode() === 'original'"
              (click)="viewMode.set('original')"
            >
              Original file
            </button>
            <button
              type="button"
              role="radio"
              class="ais-segmented__btn"
              [class.ais-segmented__btn--active]="viewMode() === 'preview'"
              [attr.aria-checked]="viewMode() === 'preview'"
              [disabled]="!hasChanges()"
              (click)="viewMode.set('preview')"
            >
              Preview fix
            </button>
          </div>

          @if (previewActive()) {
            <div class="ais-notice ais-notice--warning ais-repair-panel__banner">
              <span class="material-symbols-outlined icon-sm">visibility</span>
              <span>Previewing unsaved changes — original file untouched</span>
            </div>
          }

          <div class="ais-row">
            <span class="ais-repair-panel__inspect-lbl">Inspect:</span>
            <button
              type="button"
              class="ais-btn ais-btn--tonal ais-btn--xs"
              style="flex:1"
              (click)="focusFeet.emit('side')"
            >
              Feet side
            </button>
            <button
              type="button"
              class="ais-btn ais-btn--tonal ais-btn--xs"
              style="flex:1"
              (click)="focusFeet.emit('front')"
            >
              Feet front
            </button>
            <button
              type="button"
              class="ais-btn ais-btn--tonal ais-btn--xs"
              (click)="resetView.emit()"
            >
              Full
            </button>
          </div>
        </div>

        <div class="ais-repair-panel__body ais-scroll">
          <section class="ais-col">
            <h3 class="ais-section-eyebrow">Fixable in .vrm file</h3>

            <!-- 1. Floor contact Y -->
            <div class="ais-repair-card">
              <div class="ais-row-between">
                <label class="ais-repair-check">
                  <input
                    type="checkbox"
                    class="ais-checkbox"
                    [checked]="applyFloor()"
                    (change)="onToggleFloor($any($event.target).checked)"
                  />
                  <span>Floor contact (Y)</span>
                </label>
                <span class="mono ais-repair-metric">
                  {{ formatSignedMm(health().soleMinYM) }}
                  @if (applyFloor() && abs(effectivePatch().offsetY) > 1e-5) {
                    <span class="ais-repair-delta"> → {{ formatSignedMm(projectedSoleY()) }}</span>
                  }
                </span>
              </div>

              @if (floorIssue()) {
                <p class="ais-repair-detail">{{ floorIssue()!.detail }}</p>
              }

              <div class="ais-row" style="margin-top:8px;">
                <input
                  type="range"
                  class="ais-range"
                  [min]="floorSliderMin()"
                  [max]="floorSliderMax()"
                  [step]="0.5"
                  [value]="clampedFloorMm()"
                  aria-label="Floor vertical shift in millimeters"
                  (input)="onFloorInput($any($event.target).value)"
                />
                <input
                  type="number"
                  class="ais-input ais-input--sm mono"
                  style="width:72px; text-align:right;"
                  [step]="0.5"
                  [value]="floorMm()"
                  aria-label="Floor offset millimeters"
                  (input)="onFloorInput($any($event.target).value)"
                />
                <span class="ais-repair-unit">mm</span>
                @if (abs(floorMm() - recFloorMm()) >= 0.1) {
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm"
                    title="Reset to measured sole offset"
                    aria-label="Reset floor offset to measured value"
                    (click)="resetFloorToMeasured()"
                  >
                    <span class="material-symbols-outlined icon-sm">undo</span>
                  </button>
                }
              </div>
            </div>

            <!-- 2. Origin centering XZ -->
            <div class="ais-repair-card">
              <div class="ais-row-between">
                <label class="ais-repair-check">
                  <input
                    type="checkbox"
                    class="ais-checkbox"
                    [checked]="applyOrigin()"
                    (change)="onToggleOrigin($any($event.target).checked)"
                  />
                  <span>Origin center (X / Z)</span>
                </label>
                <span class="mono ais-repair-metric">
                  {{ rawOriginOffsetMm() }} mm
                  @if (applyOrigin() && (abs(effectivePatch().offsetX) > 1e-5 || abs(effectivePatch().offsetZ) > 1e-5)) {
                    <span class="ais-repair-delta"> → {{ projectedOriginMm() }} mm</span>
                  }
                </span>
              </div>

              @if (originIssue()) {
                <p class="ais-repair-detail">{{ originIssue()!.detail }}</p>
              }

              <div class="ais-repair-xz">
                <label class="ais-row ais-repair-xz__field">
                  <span class="mono ais-repair-unit">X</span>
                  <input
                    type="number"
                    class="ais-input ais-input--sm mono ais-repair-xz__input"
                    [step]="1"
                    [value]="originXMm()"
                    (input)="onOriginXInput($any($event.target).value)"
                  />
                  <span class="ais-repair-unit">mm</span>
                </label>
                <label class="ais-row ais-repair-xz__field">
                  <span class="mono ais-repair-unit">Z</span>
                  <input
                    type="number"
                    class="ais-input ais-input--sm mono ais-repair-xz__input"
                    [step]="1"
                    [value]="originZMm()"
                    (input)="onOriginZInput($any($event.target).value)"
                  />
                  <span class="ais-repair-unit">mm</span>
                </label>
              </div>
            </div>

            <!-- 3. Uniform scale -->
            <div class="ais-repair-card">
              <div class="ais-row-between">
                <button
                  type="button"
                  class="ais-repair-expander"
                  (click)="showScaleControls.set(!showScaleControls())"
                >
                  <span class="material-symbols-outlined icon-sm">
                    {{ showScaleControls() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Uniform scale</span>
                </button>
                <span class="mono ais-repair-metric">
                  {{ health().heightM.toFixed(2) }} m
                  @if (applyScale() && abs(effectivePatch().scale - 1) > 1e-4) {
                    <span class="ais-repair-delta"> → {{ projectedHeightM().toFixed(2) }} m</span>
                  }
                </span>
              </div>

              @if (showScaleControls()) {
                <div class="ais-col" style="margin-top:8px; padding-top:8px; border-top:1px solid var(--v4-border-subtle);">
                  @if (scaleIssue()) {
                    <p class="ais-repair-detail">{{ scaleIssue()!.detail }}</p>
                  }
                  <div class="ais-row">
                    <input
                      type="checkbox"
                      class="ais-checkbox"
                      aria-label="Enable uniform scale repair"
                      [checked]="applyScale()"
                      (change)="onToggleScale($any($event.target).checked)"
                    />
                    <input
                      type="number"
                      class="ais-input ais-input--sm mono"
                      style="flex:1; min-width:0; text-align:right;"
                      [step]="0.01"
                      [min]="0.005"
                      [max]="200"
                      [value]="scaleVal()"
                      aria-label="Scale multiplier"
                      (input)="onScaleInput($any($event.target).value)"
                    />
                    <span class="ais-repair-unit">×</span>
                    @if (scaleIssue()) {
                      <button
                        type="button"
                        class="ais-btn ais-btn--tonal ais-btn--xs mono"
                        (click)="applySuggestedScale()"
                      >
                        {{ suggestedScaleRounded() }}×
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </section>

          <section class="ais-col">
            <h3 class="ais-section-eyebrow">Diagnostics (report only)</h3>
            @if (diagnosticIssues().length > 0) {
              <div class="ais-repair-card ais-repair-diag-list">
                @for (issue of diagnosticIssues(); track issue.id) {
                  <div class="ais-repair-diag-row">
                    <span
                      class="material-symbols-outlined icon-sm"
                      [class.ais-diag-err]="issue.severity === 'error'"
                      [class.ais-diag-warn]="issue.severity === 'warning'"
                      [class.ais-diag-info]="issue.severity === 'info'"
                    >
                      {{ severityIcon(issue.severity) }}
                    </span>
                    <div style="min-width:0; flex:1;">
                      <div class="ais-repair-diag-title">{{ issue.title }}</div>
                      <div class="ais-repair-detail">{{ issue.detail }}</div>
                    </div>
                  </div>
                }
              </div>
            } @else {
              <div class="ais-repair-card ais-row">
                <span class="material-symbols-outlined icon-sm" style="color: var(--color-v3-mode-green);">
                  check_circle
                </span>
                <span style="font-size:12px; color:var(--v4-text-secondary);">
                  Humanoid rig and VRM metadata passed.
                </span>
              </div>
            }
          </section>

          @if (errorMessage()) {
            <div role="alert" class="ais-notice ais-notice--error">{{ errorMessage() }}</div>
          }
        </div>

        <div class="ais-repair-panel__footer">
          <div class="ais-repair-footer-grid">
            <button
              type="button"
              class="ais-btn ais-btn--outlined ais-btn--sm"
              [disabled]="!hasChanges() || busyAction() !== null"
              (click)="handleExport()"
            >
              <span class="material-symbols-outlined icon-sm">download</span>
              <span>{{ busyAction() === 'export' ? 'Exporting…' : 'Export .vrm' }}</span>
            </button>
            <button
              type="button"
              class="ais-btn ais-btn--primary ais-btn--sm"
              [disabled]="!hasChanges() || busyAction() !== null"
              (click)="handleSaveCopy()"
            >
              <span class="material-symbols-outlined icon-sm">save</span>
              <span>{{ busyAction() === 'save' ? 'Saving…' : 'Save fixed copy' }}</span>
            </button>
          </div>
          <p class="ais-repair-footnote">
            Patches real .vrm mesh vertices, skeleton, and bind matrices. Original file stays intact.
          </p>
        </div>
      </aside>
    }
  `,
  styles: [
    `
      :host {
        display: flex;
        max-width: 100%;
        max-height: 100%;
        min-height: 0;
      }

      .ais-repair-panel {
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        width: min(356px, 100%);
        max-width: 100%;
        max-height: 100%;
        border-radius: var(--glass-radius-island);
        overflow: hidden;
      }

      .ais-repair-panel__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--v4-border-subtle);
        flex-shrink: 0;
      }

      .ais-repair-panel__titles {
        min-width: 0;
      }

      .ais-repair-panel__title {
        margin: 0;
        font-size: 13px;
        font-weight: 600;
        color: var(--v4-text-primary);
      }

      .ais-repair-panel__sub {
        margin: 1px 0 0;
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-repair-panel__bar {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 14px;
        background: var(--glass-recessed-bg);
        border-bottom: 1px solid var(--glass-rim-outer);
        flex-shrink: 0;
      }

      .ais-repair-panel__banner {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        padding: 6px 8px;
      }

      .ais-repair-panel__inspect-lbl {
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-repair-panel__body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }

      .ais-repair-card {
        background: var(--glass-recessed-bg);
        border: 1px solid var(--glass-rim-outer);
        border-radius: var(--glass-radius-card);
        padding: 10px;
      }

      .ais-repair-check {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }

      .ais-repair-metric {
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-repair-delta {
        color: var(--v4-text-link);
      }

      .ais-repair-detail {
        margin: 4px 0 0;
        font-size: 11px;
        line-height: 15px;
        color: var(--v4-text-secondary);
      }

      .ais-repair-unit {
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-repair-xz {
        margin-top: 8px;
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 8px;
      }

      .ais-repair-xz__field {
        gap: 6px;
        min-width: 0;
      }

      .ais-repair-xz__input {
        flex: 1 1 0;
        width: 0;
        min-width: 0;
        text-align: right;
      }

      .ais-repair-expander {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--v4-text-primary);
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }

      .ais-repair-diag-list {
        padding: 0;
      }

      .ais-repair-diag-row {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 8px 10px;
        border-bottom: 1px solid var(--v4-border-subtle);
      }
      .ais-repair-diag-row:last-child {
        border-bottom: 0;
      }

      .ais-repair-diag-title {
        font-size: 12px;
        font-weight: 500;
        color: var(--v4-text-primary);
      }

      .ais-diag-err { color: var(--color-v3-error); }
      .ais-diag-warn { color: var(--color-v3-mode-amber); }
      .ais-diag-info { color: var(--v4-text-secondary); }

      .ais-repair-panel__footer {
        flex-shrink: 0;
        padding: 10px 14px;
        background: var(--glass-recessed-bg);
        border-top: 1px solid var(--glass-rim-outer);
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .ais-repair-footer-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }

      .ais-repair-footnote {
        margin: 0;
        font-size: 10px;
        line-height: 14px;
        color: var(--v4-text-secondary);
      }
    `,
  ],
})
export class ModelRepairPanelComponent {
  private readonly workbench = inject(BenchWorkbenchService);

  readonly open = input.required<boolean>();
  readonly modelId = input.required<string>();
  readonly modelTitle = input.required<string>();
  readonly health = input.required<ModelHealthReport>();
  readonly previewActive = input.required<boolean>();

  readonly focusFeet = output<'side' | 'front'>();
  readonly resetView = output<void>();
  readonly closePanel = output<void>();

  readonly applyFloor = signal(false);
  readonly floorMm = signal(0);
  readonly applyOrigin = signal(false);
  readonly originXMm = signal(0);
  readonly originZMm = signal(0);
  readonly applyScale = signal(false);
  readonly scaleVal = signal(1);
  readonly showScaleControls = signal(false);
  readonly viewMode = signal<'original' | 'preview'>('original');
  readonly busyAction = signal<'export' | 'save' | null>(null);
  readonly errorMessage = signal<string | null>(null);

  readonly floorIssue = computed(() => this.health().issues.find((i) => i.id === 'floor-contact'));
  readonly originIssue = computed(() => this.health().issues.find((i) => i.id === 'origin-offset'));
  readonly scaleIssue = computed(() => this.health().issues.find((i) => i.id === 'unit-scale'));
  readonly diagnosticIssues = computed(() => this.health().issues.filter((i) => !i.fixable));

  readonly recFloorMm = computed(() => metersToMm(this.health().suggestedPatch.offsetY));
  readonly suggestedScaleRounded = computed(() => roundScale(this.health().suggestedPatch.scale));

  readonly floorSliderMin = computed(() => {
    const rec = this.recFloorMm();
    const span = Math.max(120, Math.ceil((Math.abs(rec) + 60) / 10) * 10);
    return Math.round(rec - span);
  });

  readonly floorSliderMax = computed(() => {
    const rec = this.recFloorMm();
    const span = Math.max(120, Math.ceil((Math.abs(rec) + 60) / 10) * 10);
    return Math.round(rec + span);
  });

  readonly clampedFloorMm = computed(() =>
    Math.max(this.floorSliderMin(), Math.min(this.floorSliderMax(), this.floorMm())),
  );

  readonly effectivePatch = computed<VrmRepairPatch>(() => {
    const scale =
      this.applyScale() && Number.isFinite(this.scaleVal()) && this.scaleVal() > 0
        ? this.scaleVal()
        : 1;
    const offsetY = this.applyFloor() ? mmToMeters(this.floorMm()) : 0;
    const offsetX = this.applyOrigin() ? mmToMeters(this.originXMm()) : 0;
    const offsetZ = this.applyOrigin() ? mmToMeters(this.originZMm()) : 0;
    return { offsetX, offsetY, offsetZ, scale };
  });

  readonly hasChanges = computed(() => !isVrmRepairPatchNoop(this.effectivePatch()));
  readonly projectedSoleY = computed(
    () => this.health().soleMinYM * this.effectivePatch().scale + this.effectivePatch().offsetY,
  );
  readonly rawOriginOffsetMm = computed(() =>
    Math.round(Math.hypot(this.health().originCenterXM, this.health().originCenterZM) * 1000),
  );
  readonly projectedOriginMm = computed(() => {
    const px = this.health().originCenterXM * this.effectivePatch().scale + this.effectivePatch().offsetX;
    const pz = this.health().originCenterZM * this.effectivePatch().scale + this.effectivePatch().offsetZ;
    return Math.round(Math.hypot(px, pz) * 1000);
  });
  readonly projectedHeightM = computed(() => this.health().heightM * this.effectivePatch().scale);

  constructor() {
    // Reset staged state when model or health report changes
    effect(() => {
      this.modelId();
      const h = this.health();
      const rec = h.suggestedPatch;
      this.applyFloor.set(Boolean(h.issues.find((i) => i.id === 'floor-contact')));
      this.floorMm.set(metersToMm(rec.offsetY));
      this.applyOrigin.set(Boolean(h.issues.find((i) => i.id === 'origin-offset')));
      this.originXMm.set(metersToMm(rec.offsetX));
      this.originZMm.set(metersToMm(rec.offsetZ));
      const hasScale = Boolean(h.issues.find((i) => i.id === 'unit-scale'));
      this.applyScale.set(hasScale);
      this.scaleVal.set(roundScale(rec.scale));
      this.showScaleControls.set(hasScale);
      this.viewMode.set('original');
      this.errorMessage.set(null);
    });

    // Escape closes panel
    effect((onCleanup) => {
      if (!this.open()) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.closePanel.emit();
        }
      };
      window.addEventListener('keydown', onKey);
      onCleanup(() => window.removeEventListener('keydown', onKey));
    });

    // Sync live preview patch with Three.js engine
    effect(() => {
      if (!this.open()) return;
      if (this.viewMode() === 'preview' && this.hasChanges()) {
        this.workbench.previewRepairPatch(this.effectivePatch());
      } else {
        this.workbench.previewRepairPatch(null);
      }
    });
  }

  abs(v: number): number {
    return Math.abs(v);
  }

  formatSignedMm(m: number): string {
    const mm = metersToMm(m);
    const a = Math.abs(mm);
    const str = a >= 100 ? a.toFixed(0) : a.toFixed(1);
    if (a < 0.05) return '0.0 mm';
    return `${mm > 0 ? '+' : '-'}${str} mm`;
  }

  severityIcon(sev: ModelHealthIssue['severity']): string {
    if (sev === 'error') return 'error';
    if (sev === 'warning') return 'warning';
    return 'info';
  }

  private enterPreviewOnEdit(): void {
    this.errorMessage.set(null);
    if (this.viewMode() !== 'preview') {
      this.viewMode.set('preview');
    }
  }

  onToggleFloor(checked: boolean): void {
    this.applyFloor.set(checked);
    if (checked && Math.abs(this.floorMm()) < 0.05 && Math.abs(this.recFloorMm()) >= 0.05) {
      this.floorMm.set(this.recFloorMm());
    }
    if (checked) this.enterPreviewOnEdit();
  }

  onFloorInput(raw: string): void {
    const next = Number(raw);
    if (!Number.isFinite(next)) return;
    this.floorMm.set(next);
    this.applyFloor.set(true);
    this.enterPreviewOnEdit();
  }

  resetFloorToMeasured(): void {
    const rec = this.recFloorMm();
    this.floorMm.set(rec);
    this.applyFloor.set(Math.abs(rec) >= 0.1);
    if (Math.abs(rec) >= 0.1) this.enterPreviewOnEdit();
  }

  onToggleOrigin(checked: boolean): void {
    this.applyOrigin.set(checked);
    if (checked) this.enterPreviewOnEdit();
  }

  onOriginXInput(raw: string): void {
    const next = Number(raw);
    if (!Number.isFinite(next)) return;
    this.originXMm.set(next);
    this.applyOrigin.set(true);
    this.enterPreviewOnEdit();
  }

  onOriginZInput(raw: string): void {
    const next = Number(raw);
    if (!Number.isFinite(next)) return;
    this.originZMm.set(next);
    this.applyOrigin.set(true);
    this.enterPreviewOnEdit();
  }

  onToggleScale(checked: boolean): void {
    this.applyScale.set(checked);
    if (checked) this.enterPreviewOnEdit();
  }

  onScaleInput(raw: string): void {
    const next = Number(raw);
    if (!Number.isFinite(next) || next <= 0) return;
    this.scaleVal.set(next);
    const active = Math.abs(next - 1) > 1e-4;
    this.applyScale.set(active);
    if (active) this.enterPreviewOnEdit();
  }

  applySuggestedScale(): void {
    this.scaleVal.set(this.suggestedScaleRounded());
    this.applyScale.set(true);
    this.enterPreviewOnEdit();
  }

  async handleExport(): Promise<void> {
    if (!this.hasChanges() || this.busyAction()) return;
    this.busyAction.set('export');
    this.errorMessage.set(null);
    try {
      await this.workbench.exportFixedVrm(this.effectivePatch());
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to export fixed .vrm.');
    } finally {
      this.busyAction.set(null);
    }
  }

  async handleSaveCopy(): Promise<void> {
    if (!this.hasChanges() || this.busyAction()) return;
    this.busyAction.set('save');
    this.errorMessage.set(null);
    try {
      await this.workbench.saveFixedCopy(this.effectivePatch());
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to save fixed copy.');
    } finally {
      this.busyAction.set(null);
    }
  }
}
