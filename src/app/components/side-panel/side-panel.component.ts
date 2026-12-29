import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  clampSidebarWidth,
  DESKTOP_SIDEBAR_DEFAULT_WIDTH,
  DESKTOP_SIDEBAR_MAX_WIDTH,
  DESKTOP_SIDEBAR_MIN_WIDTH,
  useBenchStore,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

@Component({
  selector: 'app-side-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state.desktopPanelOpen()) {
      <aside
        aria-label="Controls"
        class="ais-side-panel ais-glass-shell ais-enter-panel"
        [style.width.px]="state.desktopPanelWidth()"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize inspector sidebar"
          [attr.aria-valuemin]="minWidth"
          [attr.aria-valuemax]="maxWidth"
          [attr.aria-valuenow]="state.desktopPanelWidth()"
          title="Drag to resize · Double-click to reset"
          class="ais-side-panel__resizer"
          [class.is-dragging]="dragging()"
          (pointerdown)="onResizeStart($event)"
          (pointermove)="onResizeMove($event)"
          (pointerup)="onResizeEnd($event)"
          (pointercancel)="onResizeEnd($event)"
          (dblclick)="resetWidth()"
        >
          <span class="ais-side-panel__resizer-line"></span>
        </div>

        <div class="ais-side-panel__content">
          <ng-content />
        </div>
      </aside>
    }
  `,
  styles: [
    `
      :host {
        display: contents;
      }

      .ais-side-panel {
        position: absolute;
        top: 72px;
        right: 12px;
        bottom: 12px;
        display: none;
        flex-direction: column;
        max-width: min(560px, 46vw);
        border-radius: var(--glass-radius-island);
        overflow: hidden;
        z-index: var(--z-sidebar);
      }

      @media (min-width: 768px) {
        .ais-side-panel {
          display: flex;
        }
      }

      .ais-side-panel__resizer {
        position: absolute;
        top: 16px;
        bottom: 16px;
        left: 0;
        width: 8px;
        cursor: col-resize;
        user-select: none;
        touch-action: none;
        z-index: 10;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .ais-side-panel__resizer-line {
        width: 2.5px;
        height: 44px;
        border-radius: var(--radius-pill);
        background: transparent;
        transition: background-color var(--duration-fast) var(--ease-v4-out),
                    height var(--duration-fast) var(--ease-v4-out);
      }

      .ais-side-panel__resizer:hover .ais-side-panel__resizer-line,
      .ais-side-panel__resizer.is-dragging .ais-side-panel__resizer-line {
        height: 76px;
        background: var(--v4-composer-focus-ring);
      }

      .ais-side-panel__content {
        display: flex;
        flex-direction: column;
        min-height: 0;
        flex: 1;
        overflow: hidden;
      }
    `,
  ],
})
export class SidePanelComponent {
  readonly state = inject(BenchStateService);
  private readonly workbench = inject(BenchWorkbenchService);

  readonly minWidth = DESKTOP_SIDEBAR_MIN_WIDTH;
  readonly maxWidth = DESKTOP_SIDEBAR_MAX_WIDTH;
  readonly dragging = signal(false);

  private dragStartX = 0;
  private dragStartWidth = DESKTOP_SIDEBAR_DEFAULT_WIDTH;

  onResizeStart(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.dragStartX = e.clientX;
    this.dragStartWidth = this.state.desktopPanelWidth();
    this.dragging.set(true);
  }

  onResizeMove(e: PointerEvent): void {
    if (!this.dragging()) return;
    const dx = this.dragStartX - e.clientX;
    const nextWidth = clampSidebarWidth(this.dragStartWidth + dx);
    useBenchStore.getState().setDesktopPanelWidth(nextWidth);
    this.workbench.handleViewportResize();
  }

  onResizeEnd(e: PointerEvent): void {
    if (!this.dragging()) return;
    this.dragging.set(false);
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    this.workbench.handleViewportResize();
  }

  resetWidth(): void {
    useBenchStore.getState().setDesktopPanelWidth(DESKTOP_SIDEBAR_DEFAULT_WIDTH);
    this.workbench.handleViewportResize();
  }
}
