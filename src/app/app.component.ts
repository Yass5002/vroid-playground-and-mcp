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
import { SculptStudioComponent } from './components/sculpt-studio/sculpt-studio.component';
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
    SculptStudioComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .app-shell {
      position: relative;
      width: 100%;
      height: 100dvh;
      overflow: hidden;
      background: var(--v4-bg-stage);
      color: var(--v4-text-primary);
      --stage-top-inset: calc(60px + env(safe-area-inset-top, 0px));
      --stage-right-inset: calc(8px + env(safe-area-inset-right, 0px));
      --stage-bottom-inset: calc(70px + env(safe-area-inset-bottom, 0px));
      --stage-left-inset: calc(8px + env(safe-area-inset-left, 0px));
    }

    @media (max-height: 440px) and (max-width: 767px) {
      .app-shell {
        --stage-top-inset: calc(52px + env(safe-area-inset-top, 0px));
        --stage-bottom-inset: calc(60px + env(safe-area-inset-bottom, 0px));
      }
    }

    @media (min-width: 768px) {
      .app-shell {
        --stage-top-inset: 72px;
        --stage-right-inset: 12px;
        --stage-bottom-inset: 12px;
        --stage-left-inset: 12px;
      }

      .app-shell.is-sidebar-open {
        --stage-right-inset: calc(min(var(--sidebar-w, 340px), 46vw, 560px) + 24px);
      }

      .app-shell.has-timeline {
        --stage-bottom-inset: 72px;
      }
    }

    .app-hidden-input {
      display: none;
    }

    .app-stage-full {
      position: absolute;
      inset: 0;
      z-index: 0;
      display: flex;
      min-width: 0;
      min-height: 0;
    }

    .app-header {
      position: absolute;
      top: calc(8px + env(safe-area-inset-top, 0px));
      left: calc(8px + env(safe-area-inset-left, 0px));
      right: calc(8px + env(safe-area-inset-right, 0px));
      z-index: var(--z-header);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      height: 44px;
      padding: 0 8px 0 14px;
      border-radius: 14px;
    }

    @media (max-height: 440px) and (max-width: 767px) {
      .app-header {
        top: calc(6px + env(safe-area-inset-top, 0px));
        height: 40px;
      }
    }

    @media (min-width: 768px) {
      .app-header {
        top: 12px;
        left: 12px;
        right: 12px;
        height: 48px;
        gap: 12px;
        padding: 0 12px 0 16px;
        border-radius: var(--glass-radius-bar);
      }
    }

    .app-header__left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .app-header__title {
      margin: 0;
      font-family: var(--font-family-display);
      font-size: 14.5px;
      font-weight: 600;
      line-height: 20px;
      letter-spacing: -0.015em;
      white-space: nowrap;
      flex-shrink: 0;
      color: var(--v4-text-primary);
    }

    @media (min-width: 768px) {
      .app-header__title {
        font-size: 15px;
      }
    }

    .app-header__offline {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 22px;
      padding: 0 8px;
      border-radius: var(--radius-pill);
      background: var(--glass-recessed-strong);
      border: 1px solid var(--glass-rim-outer);
      color: var(--v4-text-secondary);
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
    }

    .app-header__ai-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 30px;
      padding: 0 11px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      box-shadow: inset 0 1px 0 var(--glass-rim-specular);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12px;
      font-weight: 500;
      letter-spacing: var(--v4-letter-spacing-sm);
      white-space: nowrap;
      cursor: pointer;
      transition: background-color var(--duration-fast) var(--ease-v4-out),
                  border-color var(--duration-fast) var(--ease-v4-out),
                  box-shadow var(--duration-fast) var(--ease-v4-out);
    }

    .app-header__ai-btn:hover {
      background: var(--glass-interactive-hover);
      border-color: var(--glass-rim-strong);
    }

    .app-header__ai-btn:focus-visible {
      outline: 2px solid var(--v4-composer-focus-ring);
      outline-offset: 2px;
    }

    .app-header__ai-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--v4-text-secondary);
    }

    .app-header__ai-dot--connected {
      background: var(--color-markdown-alert-tip);
    }

    .app-header__ai-dot--warn {
      background: var(--color-markdown-alert-warning);
    }

    .app-header__ai-label-short {
      display: inline;
    }

    .app-header__ai-label-full {
      display: none;
    }

    @media (min-width: 480px) {
      .app-header__ai-label-short {
        display: none;
      }
      .app-header__ai-label-full {
        display: inline;
      }
    }

    .app-header__divider {
      width: 1px;
      height: 16px;
      margin: 0 2px;
      background: var(--glass-rim-outer);
      flex-shrink: 0;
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
  `,
  template: `
    <div
      class="app-shell"
      [class.is-sidebar-open]="state.desktopPanelOpen()"
      [class.has-timeline]="workbench.hasDesktopTimeline()"
      [style.--sidebar-w.px]="state.desktopPanelWidth()"
    >
      <!-- Hidden native file inputs (permissive accept on models/animations for mobile pickers) -->
      <input
        #modelInput
        type="file"
        multiple
        class="app-hidden-input"
        (change)="onModelFileChange($event)"
      />
      <input
        #animationInput
        type="file"
        multiple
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
      <input
        #sceneObjectInput
        type="file"
        multiple
        accept=".glb,.gltf,.obj,.mtl,.fbx,.stl,.ply,.png,.jpg,.jpeg,.webp,.mp4,.webm,.vrmscene.json"
        class="app-hidden-input"
        (change)="onSceneObjectFileChange($event)"
      />
      <input
        #replaceMeshInput
        type="file"
        multiple
        accept=".glb,.gltf,.obj,.mtl,.fbx,.stl,.ply"
        class="app-hidden-input"
        (change)="onReplaceMeshFileChange($event)"
      />
      <input
        #sceneProjectInput
        type="file"
        accept=".json,.vrmscene.json"
        class="app-hidden-input"
        (change)="onSceneProjectFileChange($event)"
      />

      <!-- Full-Bleed 3D Stage Canvas (extends edge-to-edge under every floating glass island) -->
      <main class="app-stage-full">
        <vrm-viewport-canvas />
      </main>

      @if (!state.poseSculpt().active) {
        <!-- Floating Optical Frosted Glass Top Bar -->
        <header class="app-header ais-glass-shell">
          <div class="app-header__left">
            <h1 class="app-header__title">{{ appName }}</h1>
            @if (!state.isOnline()) {
              <span class="app-header__offline">Offline</span>
            }
          </div>

          <div class="app-header__right">
            @if (state.isOnline() && state.bridgeStatus() === 'pairing_required') {
              <button
                type="button"
                class="app-header__ai-btn"
                matTooltip="Pair this device with your local AI bridge"
                matTooltipPosition="below"
                (click)="openPairDialog()"
              >
                <span class="app-header__ai-dot app-header__ai-dot--warn"></span>
                <span>Pair AI</span>
              </button>
              <span class="app-header__divider" aria-hidden="true"></span>
            } @else if (state.bridgeMcpUrl() || state.bridgeMode()) {
              <button
                type="button"
                class="app-header__ai-btn"
                [matTooltip]="
                  state.bridgeStatus() === 'ai_connected'
                    ? 'AI agent connected (' + (state.bridgeMode() || 'bridge') + ')'
                    : 'Connect an AI agent (' + (state.bridgeMode() || 'bridge') + ')'
                "
                matTooltipPosition="below"
                (click)="openConnectAi()"
              >
                <span
                  class="app-header__ai-dot"
                  [class.app-header__ai-dot--connected]="state.bridgeStatus() === 'ai_connected'"
                ></span>
                <span class="app-header__ai-label-full">
                  {{ state.bridgeStatus() === 'ai_connected' ? 'AI connected' : 'Connect AI' }}
                </span>
                <span class="app-header__ai-label-short">
                  {{ state.bridgeStatus() === 'ai_connected' ? 'Connected' : 'AI' }}
                </span>
              </button>
              <span class="app-header__divider" aria-hidden="true"></span>
            }

            <button
              type="button"
              class="ais-icon-btn app-desktop-only"
              aria-label="Keyboard shortcuts"
              matTooltip="Keyboard shortcuts (?)"
              matTooltipPosition="below"
              (click)="openShortcuts()"
            >
              <span class="material-symbols-outlined icon-md">keyboard</span>
            </button>

            <button
              type="button"
              class="ais-icon-btn"
              [attr.aria-label]="state.theme() === 'light' ? 'Dark mode' : 'Light mode'"
              [matTooltip]="state.theme() === 'light' ? 'Dark mode' : 'Light mode'"
              matTooltipPosition="below"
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
              matTooltipPosition="below"
              (click)="toggleDesktopPanel()"
            >
              <span class="material-symbols-outlined icon-md">
                {{ state.desktopPanelOpen() ? 'right_panel_close' : 'right_panel_open' }}
              </span>
            </button>
          </div>
        </header>

        <!-- Floating Desktop Timeline Capsule (bottom-left to left of right inspector island) -->
        <app-desktop-timeline />

        <!-- Floating Right Inspector Glass Island (desktop >= 768px) -->
        <app-side-panel>
          <app-inspector-tabs />
        </app-side-panel>

        <!-- Mobile (<768px) Floating Frosted Dock + Adaptive Bottom Sheet -->
        <app-bottom-sheet>
          <app-inspector-tabs />
        </app-bottom-sheet>
      } @else {
        <!-- Dedicated Full-Viewport PBIK Sculpt Studio Mode -->
        <app-sculpt-studio />
      }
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
  @ViewChild('sceneObjectInput', { static: true }) sceneObjectInputRef!: ElementRef<HTMLInputElement>;
  @ViewChild('replaceMeshInput', { static: true }) replaceMeshInputRef!: ElementRef<HTMLInputElement>;
  @ViewChild('sceneProjectInput', { static: true }) sceneProjectInputRef!: ElementRef<HTMLInputElement>;

  ngAfterViewInit(): void {
    this.workbench.registerFileInputs(
      this.modelInputRef.nativeElement,
      this.animationInputRef.nativeElement,
      this.referenceInputRef.nativeElement,
      this.sceneObjectInputRef.nativeElement,
      this.replaceMeshInputRef.nativeElement,
      this.sceneProjectInputRef.nativeElement,
    );
  }

  onModelFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length > 0) void this.workbench.loadFiles(files);
    input.value = '';
  }

  onAnimationFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length > 0) void this.workbench.loadAnimationFiles(files);
    input.value = '';
  }

  onReferenceFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.workbench.loadReferenceFile(file);
    input.value = '';
  }

  onSceneObjectFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length > 0) void this.workbench.loadSceneObjectFiles(files);
    input.value = '';
  }

  onReplaceMeshFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length > 0) void this.workbench.replaceSceneObjectMeshFiles(files);
    input.value = '';
  }

  onSceneProjectFileChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void this.workbench.importSceneProjectFile(file);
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
