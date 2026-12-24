import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  ViewChild,
} from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { APP_META, useBenchStore } from '../core';
import { BottomSheetComponent } from './components/bottom-sheet/bottom-sheet.component';
import { DesktopTimelineComponent } from './components/desktop-timeline/desktop-timeline.component';
import { InspectorTabsComponent } from './components/inspector-tabs/inspector-tabs.component';
import { SidePanelComponent } from './components/side-panel/side-panel.component';
import { ViewportCanvasComponent } from './components/viewport-canvas/viewport-canvas.component';
import { BenchDialogService } from './services/bench-dialog.service';
import { BenchStateService } from './services/bench-state.service';
import { BenchWorkbenchService } from './services/bench-workbench.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    MatTooltipModule,
    ViewportCanvasComponent,
    DesktopTimelineComponent,
    SidePanelComponent,
    BottomSheetComponent,
    InspectorTabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .app-shell {
      position: relative;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100dvh;
      overflow: hidden;
      padding-top: env(safe-area-inset-top, 0px);
      padding-right: env(safe-area-inset-right, 0px);
      padding-left: env(safe-area-inset-left, 0px);
      background: var(--v4-bg-stage);
      color: var(--v4-text-primary);
    }

    .app-hidden-input {
      display: none;
    }

    .app-header {
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      height: 56px;
      flex-shrink: 0;
      padding: 0 12px;
      background: var(--v4-bg-stage);
      border-bottom: 1px solid var(--v4-border-subtle);
    }

    @media (min-width: 640px) {
      .app-header {
        padding: 0 16px;
      }
    }

    .app-header__left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .app-header__title {
      font-family: var(--font-family-display);
      font-size: 16px;
      font-weight: 500;
      letter-spacing: -0.01em;
      white-space: nowrap;
      flex-shrink: 0;
      color: var(--v4-text-primary);
    }

    .app-header__status {
      font-size: 12px;
      white-space: nowrap;
      color: var(--v4-text-secondary);
    }

    .app-header__status--connected {
      color: var(--v4-text-link);
      font-weight: 500;
    }

    .app-header__pair-btn {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 0 4px;
      border: none;
      background: transparent;
      color: var(--v4-text-link);
      font-family: var(--font-family-ui);
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
    }

    .app-header__pair-btn:hover {
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    .app-header__mode-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 6px;
      border-radius: var(--radius-xs);
      background: rgba(0, 0, 0, 0.16);
      font-family: var(--font-family-mono);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .app-header__right {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .app-desktop-only {
      display: none;
    }

    @media (min-width: 768px) {
      .app-desktop-only {
        display: inline-flex;
      }
    }

    .app-main {
      position: relative;
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
    }

    .app-stage-col {
      position: relative;
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
    }
  `,
  template: `
    <div class="app-shell">
      <!-- Hidden native file inputs (permissive accept on models/animations for mobile pickers) -->
      <input
        #modelInput
        type="file"
        class="app-hidden-input"
        (change)="onModelFileChange($event)"
      />
      <input
        #animationInput
        type="file"
        class="app-hidden-input"
        (change)="onAnimationFileChange($event)"
      />
      <input
        #referenceInput
        type="file"
        accept="video/*,image/*"
        class="app-hidden-input"
        (change)="onReferenceFileChange($event)"
      />

      <!-- 56px AI Studio Top Bar -->
      <header class="app-header">
        <div class="app-header__left">
          <span class="app-header__title">{{ appName }}</span>

          @if (!state.isOnline()) {
            <span class="app-header__status">· Offline</span>
          } @else if (state.bridgeStatus() === 'ai_connected') {
            <span class="app-header__status app-header__status--connected">· Connected</span>
          } @else if (state.bridgeStatus() === 'pairing_required') {
            <button type="button" class="app-header__pair-btn" (click)="openPairDialog()">
              · Pair
            </button>
          }

          @if (state.bridgeMcpUrl() || state.bridgeMode()) {
            <button
              type="button"
              class="ais-btn ais-btn--sm ais-btn--primary"
              (click)="openConnectAi()"
            >
              <span>Connect AI</span>
              @if (state.bridgeMode(); as mode) {
                <span class="app-header__mode-chip">{{ mode }}</span>
              }
            </button>
          }
        </div>

        <div class="app-header__right">
          <button
            type="button"
            class="ais-icon-btn app-desktop-only"
            aria-label="Keyboard shortcuts"
            matTooltip="Keyboard shortcuts (?)"
            (click)="openShortcuts()"
          >
            <span class="material-symbols-outlined icon-md">keyboard</span>
          </button>

          <button
            type="button"
            class="ais-icon-btn"
            [attr.aria-label]="state.theme() === 'light' ? 'Dark mode' : 'Light mode'"
            [matTooltip]="state.theme() === 'light' ? 'Dark mode' : 'Light mode'"
            (click)="toggleTheme()"
          >
            <span class="material-symbols-outlined icon-md">
              {{ state.theme() === 'light' ? 'dark_mode' : 'light_mode' }}
            </span>
          </button>

          <button
            type="button"
            class="ais-icon-btn app-desktop-only"
            [attr.aria-label]="state.desktopPanelOpen() ? 'Hide sidebar' : 'Show sidebar'"
            [matTooltip]="state.desktopPanelOpen() ? 'Hide sidebar (B)' : 'Show sidebar (B)'"
            (click)="toggleDesktopPanel()"
          >
            <span class="material-symbols-outlined icon-md">
              {{ state.desktopPanelOpen() ? 'right_panel_close' : 'right_panel_open' }}
            </span>
          </button>
        </div>
      </header>

      <!-- 2-Pane Workbench Main: Viewport (+ Desktop Timeline) + Resizable Right Inspector -->
      <main class="app-main">
        <div class="app-stage-col">
          <vrm-viewport-canvas />
          <app-desktop-timeline />
        </div>

        <app-side-panel>
          <app-inspector-tabs />
        </app-side-panel>
      </main>

      <!-- Mobile (<768px) Frosted Adaptive Bottom Sheet -->
      <app-bottom-sheet>
        <app-inspector-tabs />
      </app-bottom-sheet>
    </div>
  `,
})
export class AppComponent implements AfterViewInit {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);
  private readonly _dialogs = inject(BenchDialogService);

  protected readonly appName = APP_META.name;

  @ViewChild('modelInput', { static: true }) modelInputRef!: ElementRef<HTMLInputElement>;
  @ViewChild('animationInput', { static: true }) animationInputRef!: ElementRef<HTMLInputElement>;
  @ViewChild('referenceInput', { static: true }) referenceInputRef!: ElementRef<HTMLInputElement>;

  ngAfterViewInit(): void {
    this.workbench.registerFileInputs(
      this.modelInputRef.nativeElement,
      this.animationInputRef.nativeElement,
      this.referenceInputRef.nativeElement,
    );
  }

  onModelFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.workbench.loadFile(file);
    input.value = '';
  }

  onAnimationFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.workbench.loadAnimationFile(file);
    input.value = '';
  }

  onReferenceFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.workbench.loadReferenceFile(file);
    input.value = '';
  }

  openConnectAi(): void {
    this.state.connectAiOpen.set(true);
  }

  openPairDialog(): void {
    this.state.pairModalOpen.set(true);
  }

  openShortcuts(): void {
    useBenchStore.getState().setShortcutsOpen(true);
  }

  toggleTheme(): void {
    useBenchStore.getState().toggleTheme();
  }

  toggleDesktopPanel(): void {
    const store = useBenchStore.getState();
    store.setDesktopPanelOpen(!store.desktopPanelOpen);
  }
}
