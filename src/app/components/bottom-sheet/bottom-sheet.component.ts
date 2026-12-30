import {
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { useBenchStore, type SheetTab } from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

const MOBILE_TABS: ReadonlyArray<{ id: SheetTab; label: string; icon: string }> = [
  { id: 'model', label: 'Model', icon: 'view_in_ar' },
  { id: 'scene', label: 'Scene', icon: 'category' },
  { id: 'look', label: 'Look', icon: 'tune' },
  { id: 'animation', label: 'Animation', icon: 'play_circle' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

@Component({
  selector: 'app-bottom-sheet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ais-mobile-sheet-host">
      @if (state.sheetOpen()) {
        <section
          #sheetEl
          aria-label="Controls"
          class="ais-mobile-sheet ais-mobile-sheet__drawer ais-enter-sheet"
          [class.is-dragging]="isDragging()"
          [attr.data-sheet-tone]="sheetTone()"
          [style.transform]="dragOffsetY() > 0 ? 'translateY(' + dragOffsetY() + 'px)' : null"
        >
          <div
            class="ais-mobile-sheet__handle-bar"
            (pointerdown)="onHandlePointerDown($event)"
            (pointermove)="onHandlePointerMove($event)"
            (pointerup)="onHandlePointerUp($event)"
            (pointercancel)="onHandlePointerUp($event)"
          >
            <div class="ais-mobile-sheet__pill"></div>
            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm ais-mobile-sheet__close"
              aria-label="Close panel"
              (pointerdown)="$event.stopPropagation()"
              (click)="closeSheet()"
            >
              <span class="material-symbols-outlined icon-sm">expand_more</span>
            </button>
          </div>

          <div class="ais-mobile-sheet__body">
            <ng-content />
          </div>
        </section>
      } @else {
        <nav aria-label="Workbench tabs" class="ais-mobile-sheet ais-mobile-dock ais-enter-dock">
          @for (tab of tabs; track tab.id) {
            <button
              type="button"
              class="ais-mobile-dock__btn"
              (click)="openTab(tab.id)"
            >
              <span class="material-symbols-outlined icon-md">{{ tab.icon }}</span>
              <span>{{ tab.label }}</span>
            </button>
          }
        </nav>
      }
    </div>
  `,
  styles: [
    `
      .ais-mobile-sheet-host {
        position: fixed;
        inset-inline: 0;
        bottom: 0;
        z-index: var(--z-mobile-controls);
        pointer-events: none;
      }

      @media (min-width: 768px) {
        .ais-mobile-sheet-host {
          display: none;
        }
      }

      .ais-mobile-dock {
        pointer-events: auto;
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 2px;
        margin: 0 calc(8px + env(safe-area-inset-right, 0px))
          max(8px, env(safe-area-inset-bottom, 0px))
          calc(8px + env(safe-area-inset-left, 0px));
        padding: 4px 6px;
        border-radius: 18px;
      }

      @media (max-height: 440px) {
        .ais-mobile-dock {
          margin-bottom: max(6px, env(safe-area-inset-bottom, 0px));
          padding: 2px 6px;
          border-radius: 14px;
        }
      }

      .ais-mobile-dock__btn {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        min-height: 46px;
        border: 0;
        border-radius: 13px;
        background: transparent;
        color: var(--v4-text-secondary);
        font: 500 11px/14px var(--font-family-ui);
        cursor: pointer;
        transition: color var(--duration-fast) var(--ease-v4-out),
                    background-color var(--duration-fast) var(--ease-v4-out);
      }

      @media (max-height: 440px) {
        .ais-mobile-dock__btn {
          min-height: 44px;
          flex-direction: row;
          gap: 5px;
        }
      }

      .ais-mobile-dock__btn.is-active,
      .ais-mobile-dock__btn:hover {
        color: var(--v4-text-primary);
        background: var(--glass-interactive-hover);
      }

      .ais-mobile-dock__btn:focus-visible {
        outline: 2px solid var(--v4-composer-focus-ring);
        outline-offset: -2px;
      }

      .ais-mobile-sheet__drawer {
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        height: min(56dvh, 480px, calc(100dvh - 76px));
        border-top-left-radius: 22px;
        border-top-right-radius: 22px;
        border-bottom-left-radius: 0;
        border-bottom-right-radius: 0;
        border-bottom: 0;
        padding-bottom: env(safe-area-inset-bottom, 0px);
        transition: transform var(--duration-normal) var(--ease-m3-emphasized);
      }

      @media (max-height: 480px) {
        .ais-mobile-sheet__drawer {
          height: min(72dvh, calc(100dvh - 54px));
        }
      }

      .ais-mobile-sheet__drawer.is-dragging {
        transition: none;
      }

      .ais-mobile-sheet__handle-bar {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 30px;
        flex-shrink: 0;
        touch-action: none;
        cursor: grab;
      }

      .ais-mobile-sheet__pill {
        width: 38px;
        height: 4px;
        border-radius: var(--radius-pill);
        background: var(--glass-rim-strong);
      }

      .ais-mobile-sheet__close {
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
      }

      .ais-mobile-sheet__body {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
      }
    `,
  ],
})
export class BottomSheetComponent {
  readonly state = inject(BenchStateService);
  private readonly workbench = inject(BenchWorkbenchService);
  private readonly sheetEl = viewChild<ElementRef<HTMLElement>>('sheetEl');

  readonly tabs = MOBILE_TABS;
  readonly dragOffsetY = signal(0);
  readonly isDragging = signal(false);
  readonly sheetTone = signal<'dark' | 'light'>('dark');

  private dragStartY: number | null = null;

  constructor() {
    // Sync adaptive backdrop probe with Three.js engine on mobile
    effect((onCleanup) => {
      const open = this.state.sheetOpen();
      const ready = this.workbench.engineReady();
      const theme = this.state.theme();
      this.sheetTone.set(theme);

      const engine = this.workbench.getEngine();
      if (!ready || !engine) return;

      if (!open || window.innerWidth >= 768) {
        engine.setBackdropProbe(null);
        return;
      }

      engine.setBackdropProbe({
        getRect: () => this.sheetEl()?.nativeElement.getBoundingClientRect() ?? null,
        onSample: (metrics) => {
          const next = metrics.meanLuma > 0.45 ? 'light' : 'dark';
          if (this.sheetTone() !== next) {
            this.sheetTone.set(next);
          }
        },
      });

      onCleanup(() => {
        this.workbench.getEngine()?.setBackdropProbe(null);
      });
    });
  }

  openTab(tab: SheetTab): void {
    const store = useBenchStore.getState();
    store.setActiveTab(tab);
    store.setSheetOpen(true);
  }

  closeSheet(): void {
    useBenchStore.getState().setSheetOpen(false);
    this.dragOffsetY.set(0);
  }

  onHandlePointerDown(e: PointerEvent): void {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.dragStartY = e.clientY;
    this.isDragging.set(true);
  }

  onHandlePointerMove(e: PointerEvent): void {
    if (this.dragStartY === null) return;
    const dy = Math.max(0, e.clientY - this.dragStartY);
    this.dragOffsetY.set(dy);
  }

  onHandlePointerUp(e: PointerEvent): void {
    if (this.dragStartY === null) return;
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    const offset = this.dragOffsetY();
    const moved = Math.abs(e.clientY - this.dragStartY);
    this.dragStartY = null;
    this.isDragging.set(false);
    if (offset > 64 || moved < 6) {
      this.closeSheet();
    } else {
      this.dragOffsetY.set(0);
    }
  }
}
