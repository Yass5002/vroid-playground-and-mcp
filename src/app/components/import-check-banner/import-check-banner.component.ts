import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { ModelHealthReport } from '../../../core';

@Component({
  selector: 'app-import-check-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (problemIssues().length > 0) {
      <aside
        role="status"
        aria-live="polite"
        aria-label="Import check report"
        class="ais-import-banner ais-glass-elevated"
      >
        <div class="ais-import-banner__top">
          <div class="ais-import-banner__head">
            <span class="material-symbols-outlined icon-md ais-import-banner__warn">warning</span>
            <div class="ais-import-banner__titles">
              <p class="ais-import-banner__title">
                Import check · {{ problemIssues().length }}
                {{ problemIssues().length === 1 ? 'issue' : 'issues' }} found
              </p>
              <p class="ais-import-banner__sub truncate">
                {{ modelTitle() }} — loaded unmodified
              </p>
            </div>
          </div>
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Dismiss import check"
            title="Dismiss"
            (click)="dismiss.emit()"
          >
            <span class="material-symbols-outlined icon-sm">close</span>
          </button>
        </div>

        <ul class="ais-import-banner__list">
          @for (issue of visibleIssues(); track issue.id) {
            <li class="ais-import-banner__item">
              <span
                class="ais-import-banner__dot"
                [class.is-error]="issue.severity === 'error'"
                aria-hidden="true"
              ></span>
              <span class="mono">{{ issue.detail }}</span>
            </li>
          }
          @if (remainingCount() > 0) {
            <li class="ais-import-banner__more">
              +{{ remainingCount() }} more in full report
            </li>
          }
        </ul>

        <div class="ais-import-banner__actions">
          <button
            type="button"
            class="ais-btn ais-btn--primary ais-btn--sm ais-import-banner__primary"
            (click)="reviewAndFix.emit()"
          >
            <span class="material-symbols-outlined icon-sm">build</span>
            <span>{{ health().fixableCount > 0 ? 'Review & fix' : 'View report' }}</span>
          </button>
          <button
            type="button"
            class="ais-btn ais-btn--outlined ais-btn--sm"
            (click)="dismiss.emit()"
          >
            Keep raw
          </button>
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

      .ais-import-banner {
        pointer-events: auto;
        width: min(340px, 100%);
        max-width: 100%;
        max-height: 100%;
        overflow-y: auto;
        border-radius: var(--glass-radius-island);
        padding: 12px 14px;
        color: var(--v4-text-primary);
      }

      .ais-import-banner__top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
      }

      .ais-import-banner__head {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        min-width: 0;
      }

      .ais-import-banner__warn {
        color: var(--color-v3-mode-amber);
        margin-top: 1px;
        flex-shrink: 0;
      }

      .ais-import-banner__titles {
        min-width: 0;
      }

      .ais-import-banner__title {
        margin: 0;
        font-size: 12px;
        font-weight: 600;
        line-height: 16px;
        color: var(--v4-text-primary);
      }

      .ais-import-banner__sub {
        margin: 2px 0 0;
        font-size: 11px;
        line-height: 15px;
        color: var(--v4-text-secondary);
      }

      .ais-import-banner__list {
        list-style: none;
        margin: 10px 0 0;
        padding: 8px 0 0;
        border-top: 1px solid var(--v4-border-subtle);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      .ais-import-banner__item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        font-size: 11px;
        line-height: 16px;
        color: var(--v4-text-secondary);
      }

      .ais-import-banner__dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        margin-top: 5px;
        flex-shrink: 0;
        background: var(--color-v3-mode-amber);
      }

      .ais-import-banner__dot.is-error {
        background: var(--color-v3-error);
      }

      .ais-import-banner__more {
        padding-left: 14px;
        font-size: 11px;
        color: var(--v4-text-secondary);
      }

      .ais-import-banner__actions {
        margin-top: 12px;
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .ais-import-banner__primary {
        flex: 1;
      }
    `,
  ],
})
export class ImportCheckBannerComponent {
  readonly modelTitle = input.required<string>();
  readonly health = input.required<ModelHealthReport>();
  readonly reviewAndFix = output<void>();
  readonly dismiss = output<void>();

  readonly problemIssues = computed(() =>
    this.health().issues.filter((i) => i.severity === 'error' || i.severity === 'warning'),
  );
  readonly visibleIssues = computed(() => this.problemIssues().slice(0, 3));
  readonly remainingCount = computed(() =>
    Math.max(0, this.problemIssues().length - this.visibleIssues().length),
  );
}
