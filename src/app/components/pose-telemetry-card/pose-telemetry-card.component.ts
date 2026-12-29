import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { formatLength, type DisplayUnit, type PoseTelemetry } from '../../../core';

const CLIP_THRESHOLD_M = -0.002;

@Component({
  selector: 'app-pose-telemetry-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-label="Pose telemetry" class="ais-pose-card ais-card">
      <div class="ais-pose-card__header">
        <button
          type="button"
          class="ais-pose-card__toggle"
          [attr.aria-expanded]="open()"
          (click)="toggleOpen.emit()"
        >
          <span class="material-symbols-outlined icon-sm">
            {{ open() ? 'expand_more' : 'chevron_right' }}
          </span>
          <span class="ais-pose-card__title truncate">Pose telemetry</span>
          @if (clippedCount() > 0) {
            <span
              class="ais-badge ais-badge--error mono"
              [title]="clippedCount() + ' extremity below floor'"
            >
              <span class="material-symbols-outlined" style="font-size:12px;">warning</span>
              {{ clippedCount() }}
            </span>
          }
        </button>

        @if (open()) {
          <div class="ais-row" style="gap:4px;">
            @if (telemetry(); as tel) {
              <span class="mono ais-pose-card__time">{{ tel.timeSec.toFixed(2) }}s</span>
            }
            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              aria-label="Refresh pose telemetry"
              title="Refresh pose telemetry"
              (click)="refreshPose.emit()"
            >
              <span class="material-symbols-outlined icon-sm">refresh</span>
            </button>
          </div>
        }
      </div>

      @if (open()) {
        <div class="ais-pose-card__body">
          @if (error()) {
            <p role="alert" class="ais-notice ais-notice--error">{{ error() }}</p>
          }

          @if (!telemetry() && !error()) {
            <p class="ais-pose-card__muted">Reading active pose…</p>
          }

          @if (telemetry(); as tel) {
            <div class="ais-col" style="gap:6px;">
              <div class="ais-row-between">
                <span class="ais-section-eyebrow">Floor clearance</span>
                <span class="mono ais-pose-card__time">unit: {{ unit() }}</span>
              </div>
              <div class="ais-pose-grid">
                @for (item of clearances(); track item.key) {
                  <div
                    class="ais-pose-cell mono"
                    [class.is-clipped]="item.clipped"
                    [class.is-near]="item.near"
                  >
                    <span class="ais-pose-cell__lbl">{{ item.label }}</span>
                    <span>{{ item.display }}</span>
                  </div>
                }
              </div>
            </div>

            <div class="ais-col" style="gap:6px;">
              <span class="ais-section-eyebrow">Palm to mouth</span>
              <div class="ais-pose-grid">
                <div class="ais-pose-cell mono">
                  <span class="ais-pose-cell__lbl">L.Palm</span>
                  <span>{{ leftPalmDisplay() }}</span>
                </div>
                <div class="ais-pose-cell mono">
                  <span class="ais-pose-cell__lbl">R.Palm</span>
                  <span>{{ rightPalmDisplay() }}</span>
                </div>
              </div>
            </div>

            <div class="ais-col" style="gap:6px;">
              <div class="ais-row-between">
                <button
                  type="button"
                  class="ais-pose-bones-btn"
                  [attr.aria-expanded]="bonesExpanded()"
                  (click)="bonesExpanded.set(!bonesExpanded())"
                >
                  <span class="material-symbols-outlined icon-sm">
                    {{ bonesExpanded() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span>Bone coordinates ({{ boneEntries().length }})</span>
                </button>
                @if (bonesExpanded()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--tonal ais-btn--xs"
                    (click)="toggleAllBones.emit(!includeAllBones())"
                  >
                    {{ includeAllBones() ? 'All bones' : 'Key bones' }}
                  </button>
                }
              </div>

              @if (bonesExpanded()) {
                <div class="ais-pose-table-wrap ais-scroll">
                  <table class="ais-pose-table mono">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Bone</th>
                        <th style="text-align:right;">X / Y / Z (m)</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (entry of boneEntries(); track entry.name) {
                        <tr [class.is-clipped]="entry.clipped">
                          <td class="ais-pose-table__id">{{ entry.markerId }}</td>
                          <td class="ais-pose-table__name truncate">{{ entry.name }}</td>
                          <td style="text-align:right; white-space:nowrap;">{{ entry.coords }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </div>
          }
        </div>
      }
    </section>
  `,
  styles: [
    `
      .ais-pose-card {
        overflow: hidden;
        background: var(--glass-recessed-bg);
      }

      .ais-pose-card__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 10px;
      }

      .ais-pose-card__toggle {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 1;
        min-width: 0;
        min-height: 28px;
        border: 0;
        padding: 0;
        background: transparent;
        color: var(--v4-text-primary);
        cursor: pointer;
        text-align: left;
      }

      .ais-pose-card__title {
        font-size: 12px;
        font-weight: 600;
      }

      .ais-pose-card__time {
        font-size: 10px;
        color: var(--v4-text-secondary);
      }

      .ais-pose-card__body {
        border-top: 1px solid var(--glass-rim-outer);
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        background: transparent;
      }

      .ais-pose-card__muted {
        margin: 0;
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-pose-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
      }

      .ais-pose-cell {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 5px 8px;
        border-radius: var(--radius-xs);
        border: 1px solid var(--glass-rim-outer);
        background: var(--glass-recessed-bg);
        font-size: 11px;
        color: var(--v4-text-primary);
      }

      .ais-pose-cell__lbl {
        font-family: var(--font-family-ui);
        color: var(--v4-text-secondary);
      }

      .ais-pose-cell.is-clipped {
        background: var(--color-markdown-alert-caution-bg);
        color: var(--color-markdown-alert-caution);
        border-color: transparent;
        font-weight: 600;
      }

      .ais-pose-cell.is-near {
        background: var(--color-markdown-alert-warning-bg);
        color: var(--color-markdown-alert-warning);
        border-color: transparent;
      }

      .ais-pose-bones-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 0;
        padding: 0;
        background: transparent;
        color: var(--v4-text-primary);
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
      }
      .ais-pose-bones-btn:hover {
        color: var(--v4-text-link);
      }

      .ais-pose-table-wrap {
        max-height: 200px;
        overflow-y: auto;
        border: 1px solid var(--glass-rim-outer);
        border-radius: var(--radius-xs);
        background: var(--glass-recessed-bg);
      }

      .ais-pose-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 10px;
      }

      .ais-pose-table th {
        text-align: left;
        padding: 4px 6px;
        font-weight: 500;
        color: var(--v4-text-secondary);
        border-bottom: 1px solid var(--v4-border-subtle);
      }

      .ais-pose-table td {
        padding: 4px 6px;
        border-bottom: 1px solid var(--v4-border-subtle);
        color: var(--v4-text-primary);
      }

      .ais-pose-table tr.is-clipped td {
        background: var(--color-markdown-alert-caution-bg);
        color: var(--color-markdown-alert-caution);
      }

      .ais-pose-table__id {
        color: var(--v4-text-secondary);
        font-weight: 600;
      }

      .ais-pose-table__name {
        font-family: var(--font-family-ui);
        max-width: 96px;
      }
    `,
  ],
})
export class PoseTelemetryCardComponent {
  readonly open = input.required<boolean>();
  readonly telemetry = input<PoseTelemetry | null>(null);
  readonly error = input<string | null>(null);
  readonly unit = input.required<DisplayUnit>();
  readonly includeAllBones = input.required<boolean>();

  readonly toggleOpen = output<void>();
  readonly toggleAllBones = output<boolean>();
  readonly refreshPose = output<void>();

  readonly bonesExpanded = signal(false);

  readonly clearances = computed(() => {
    const tel = this.telemetry();
    const u = this.unit();
    if (!tel) return [];
    const raw = [
      { key: 'leftFoot', label: 'L.Foot', value: tel.feet.leftSoleClearanceM ?? tel.feet.leftFootY },
      { key: 'rightFoot', label: 'R.Foot', value: tel.feet.rightSoleClearanceM ?? tel.feet.rightFootY },
      { key: 'leftHand', label: 'L.Hand', value: tel.hands.left?.palmCenter.y ?? null },
      { key: 'rightHand', label: 'R.Hand', value: tel.hands.right?.palmCenter.y ?? null },
    ];
    return raw.map((item) => {
      const clipped = item.value !== null && item.value < CLIP_THRESHOLD_M;
      const near = item.value !== null && !clipped && item.value < 0.015;
      return {
        ...item,
        clipped,
        near,
        display: item.value !== null ? formatLength(item.value, u, { signed: true }) : '—',
      };
    });
  });

  readonly clippedCount = computed(() => this.clearances().filter((c) => c.clipped).length);

  readonly leftPalmDisplay = computed(() => {
    const d = this.telemetry()?.hands.left?.toMouth?.palmDistanceM ?? null;
    return d !== null ? formatLength(d, this.unit()) : '—';
  });

  readonly rightPalmDisplay = computed(() => {
    const d = this.telemetry()?.hands.right?.toMouth?.palmDistanceM ?? null;
    return d !== null ? formatLength(d, this.unit()) : '—';
  });

  readonly boneEntries = computed(() => {
    const tel = this.telemetry();
    if (!tel) return [];
    const fmt = (v: number) => `${v >= 0 ? ' ' : ''}${v.toFixed(3)}`;
    return Object.entries(tel.bones)
      .sort(([, a], [, b]) => (a.markerId ?? 999) - (b.markerId ?? 999))
      .map(([name, bone]) => ({
        name,
        markerId: bone.markerId !== undefined ? String(bone.markerId) : '·',
        clipped: bone.position.y < CLIP_THRESHOLD_M,
        coords: `${fmt(bone.position.x)}, ${fmt(bone.position.y)}, ${fmt(bone.position.z)}`,
      }));
  });
}
