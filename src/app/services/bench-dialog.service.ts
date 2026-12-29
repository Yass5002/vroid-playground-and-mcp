import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { MatDialog, type DialogPosition, type MatDialogRef } from '@angular/material/dialog';
import { useBenchStore } from '../../core';
import { CommandPaletteDialogComponent } from '../dialogs/command-palette-dialog.component';
import { ConnectAiDialogComponent } from '../dialogs/connect-ai-dialog.component';
import { ModelInfoDialogComponent } from '../dialogs/model-info-dialog.component';
import { PairDeviceDialogComponent } from '../dialogs/pair-device-dialog.component';
import { PoseSculptDialogComponent } from '../dialogs/pose-sculpt-dialog.component';
import { RetargetDialogComponent } from '../dialogs/retarget-dialog.component';
import { ShortcutsDialogComponent } from '../dialogs/shortcuts-dialog.component';
import { BenchStateService } from './bench-state.service';
import { BenchWorkbenchService } from './bench-workbench.service';

const HEADER_CLEAR_TOP_PX = 72;
const DESKTOP_TIMELINE_CLEAR_BOTTOM_PX = 72;
const TOOLBAR_CLEAR_LEFT_PX = 72;
const EDGE_GAP_PX = 12;

interface ViewportSize {
  width: number;
  height: number;
}

interface FloatingLayout {
  isFloating: boolean;
  width: string;
  maxWidth: string;
  maxHeight: string;
  position?: DialogPosition;
}

function readViewportSize(): ViewportSize {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  const vv = window.visualViewport;
  return {
    width: Math.max(320, Math.round(vv?.width ?? window.innerWidth)),
    height: Math.max(240, Math.round(vv?.height ?? window.innerHeight)),
  };
}

function applyDialogMaxHeightVar(selector: string, maxHeight: string): void {
  if (typeof document === 'undefined') return;
  const pane = document.querySelector<HTMLElement>(selector);
  if (pane) {
    pane.style.setProperty('--ais-dlg-max-h', maxHeight);
  }
}

/**
 * Coordinates all modal dialogs and non-blocking floating tool dialogs through
 * Angular Material `MatDialog` + Angular CDK Overlay, dynamically computing
 * non-overlapping, viewport-clamped placements across every screen size.
 */
@Injectable({ providedIn: 'root' })
export class BenchDialogService {
  private readonly dialog = inject(MatDialog);
  private readonly state = inject(BenchStateService);
  private readonly workbench = inject(BenchWorkbenchService);
  private readonly destroyRef = inject(DestroyRef);

  private paletteRef: MatDialogRef<CommandPaletteDialogComponent> | null = null;
  private shortcutsRef: MatDialogRef<ShortcutsDialogComponent> | null = null;
  private pairRef: MatDialogRef<PairDeviceDialogComponent> | null = null;
  private modelInfoRef: MatDialogRef<ModelInfoDialogComponent> | null = null;
  private connectAiRef: MatDialogRef<ConnectAiDialogComponent> | null = null;
  private poseSculptRef: MatDialogRef<PoseSculptDialogComponent> | null = null;
  private retargetRef: MatDialogRef<RetargetDialogComponent> | null = null;

  private readonly viewport = signal<ViewportSize>(readViewportSize());

  private readonly modelInfoOpen = computed(() => {
    const id = this.state.infoModelId();
    if (!id) return false;
    const active = this.state.model();
    if (active?.id === id) return true;
    return this.state.models().some((m) => m.id === id);
  });

  private readonly retargetOpen = computed(
    () => this.state.retargetClipId() !== null && this.workbench.retargetSummary() !== null,
  );

  private readonly effectiveSidebarWidth = computed(() => {
    const { width } = this.viewport();
    if (width < 768 || !this.state.desktopPanelOpen()) return 0;
    return Math.min(this.state.desktopPanelWidth(), Math.floor(width * 0.46), 560);
  });

  private readonly desktopTimelineVisible = computed(() => {
    const { width } = this.viewport();
    return width >= 768 && Boolean(this.state.model()) && Boolean(this.state.animation().activeClipId);
  });

  private readonly paletteLayout = computed(() => {
    const { width, height } = this.viewport();
    const topPx = height >= 520 ? Math.min(Math.round(height * 0.12), 84) : EDGE_GAP_PX;
    const maxHeightPx = Math.max(180, height - topPx - EDGE_GAP_PX);
    const widthPx = Math.min(480, width - EDGE_GAP_PX * 2);
    return {
      width: `${widthPx}px`,
      maxWidth: `calc(100vw - ${EDGE_GAP_PX * 2}px)`,
      maxHeight: `${maxHeightPx}px`,
      position: { top: `${topPx}px` } as DialogPosition,
    };
  });

  private readonly retargetLayout = computed<FloatingLayout>(() => {
    const { width, height } = this.viewport();
    const sidebarW = this.effectiveSidebarWidth();
    const hasTimeline = this.desktopTimelineVisible();
    const canFloat = width >= 768 && height >= 440;

    if (!canFloat) {
      return {
        isFloating: false,
        width: `${Math.min(440, width - EDGE_GAP_PX * 2)}px`,
        maxWidth: `calc(100vw - ${EDGE_GAP_PX * 2}px)`,
        maxHeight: `${Math.max(200, height - EDGE_GAP_PX * 2)}px`,
      };
    }

    const topPx = HEADER_CLEAR_TOP_PX;
    const rightPx = EDGE_GAP_PX;
    const maxUsableW = Math.max(280, width - TOOLBAR_CLEAR_LEFT_PX - rightPx - EDGE_GAP_PX);
    const preferredW = sidebarW > 0 ? Math.min(400, Math.max(340, sidebarW)) : 400;
    const widthPx = Math.min(preferredW, maxUsableW, width - EDGE_GAP_PX * 2);
    const overlapsCanvasTimeline = hasTimeline && widthPx > sidebarW;
    const bottomPx = overlapsCanvasTimeline ? DESKTOP_TIMELINE_CLEAR_BOTTOM_PX : EDGE_GAP_PX;
    const maxHeightPx = Math.max(220, height - topPx - bottomPx);

    return {
      isFloating: true,
      width: `${widthPx}px`,
      maxWidth: `calc(100vw - ${EDGE_GAP_PX * 2}px)`,
      maxHeight: `${maxHeightPx}px`,
      position: { top: `${topPx}px`, right: `${rightPx}px` },
    };
  });

  private readonly poseSculptLayout = computed<FloatingLayout>(() => {
    const { width, height } = this.viewport();
    const sidebarW = this.effectiveSidebarWidth();
    const hasTimeline = this.desktopTimelineVisible();
    const retarget = this.retargetLayout();
    const retargetReserve =
      this.retargetOpen() && retarget.isFloating ? parseInt(retarget.width, 10) + EDGE_GAP_PX * 2 : 0;
    const rightReserved = Math.max(
      sidebarW > 0 ? sidebarW + EDGE_GAP_PX * 2 : EDGE_GAP_PX,
      retargetReserve,
    );
    const availCanvasW = width - TOOLBAR_CLEAR_LEFT_PX - rightReserved;
    const canFloat = width >= 768 && height >= 440 && availCanvasW >= 300;

    if (!canFloat) {
      return {
        isFloating: false,
        width: `${Math.min(400, width - EDGE_GAP_PX * 2)}px`,
        maxWidth: `calc(100vw - ${EDGE_GAP_PX * 2}px)`,
        maxHeight: `${Math.max(200, height - EDGE_GAP_PX * 2)}px`,
      };
    }

    const topPx = HEADER_CLEAR_TOP_PX;
    const bottomPx = hasTimeline ? DESKTOP_TIMELINE_CLEAR_BOTTOM_PX : EDGE_GAP_PX;
    const widthPx = Math.min(352, availCanvasW, width - TOOLBAR_CLEAR_LEFT_PX - EDGE_GAP_PX);
    const maxHeightPx = Math.max(220, height - topPx - bottomPx);

    return {
      isFloating: true,
      width: `${widthPx}px`,
      maxWidth: `calc(100vw - ${EDGE_GAP_PX * 2}px)`,
      maxHeight: `${maxHeightPx}px`,
      position: { top: `${topPx}px`, left: `${TOOLBAR_CLEAR_LEFT_PX}px` },
    };
  });

  constructor() {
    if (typeof window !== 'undefined') {
      const onResize = () => this.viewport.set(readViewportSize());
      window.addEventListener('resize', onResize, { passive: true });
      window.visualViewport?.addEventListener('resize', onResize, { passive: true });
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('resize', onResize);
        window.visualViewport?.removeEventListener('resize', onResize);
      });
    }

    // 1. Command Palette (Ctrl/Cmd + K)
    effect(() => {
      const open = this.state.paletteOpen();
      if (open && !this.paletteRef) {
        const layout = untracked(() => this.paletteLayout());
        this.paletteRef = this.dialog.open(CommandPaletteDialogComponent, {
          panelClass: ['ais-dialog-panel', 'ais-dialog-panel--palette'],
          width: layout.width,
          maxWidth: layout.maxWidth,
          maxHeight: layout.maxHeight,
          position: layout.position,
          autoFocus: 'first-tabbable',
          restoreFocus: true,
          ariaLabel: 'Command palette',
        });
        applyDialogMaxHeightVar('.ais-dialog-panel--palette', layout.maxHeight);
        this.paletteRef.afterClosed().subscribe(() => {
          this.paletteRef = null;
          if (useBenchStore.getState().paletteOpen) {
            useBenchStore.getState().setPaletteOpen(false);
          }
        });
      } else if (!open && this.paletteRef) {
        const ref = this.paletteRef;
        this.paletteRef = null;
        ref.close();
      }
    });

    // Keep open Command Palette clamped on viewport resize
    effect(() => {
      const layout = this.paletteLayout();
      if (this.paletteRef) {
        this.paletteRef.updateSize(layout.width);
        this.paletteRef.updatePosition(layout.position);
        applyDialogMaxHeightVar('.ais-dialog-panel--palette', layout.maxHeight);
      }
    });

    // 2. Keyboard Shortcuts (?)
    effect(() => {
      const open = this.state.shortcutsOpen();
      if (open && !this.shortcutsRef) {
        this.shortcutsRef = this.dialog.open(ShortcutsDialogComponent, {
          panelClass: 'ais-dialog-panel',
          width: 'min(440px, calc(100vw - 24px))',
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100dvh - 24px)',
          autoFocus: false,
          restoreFocus: true,
          ariaLabel: 'Keyboard shortcuts',
        });
        this.shortcutsRef.afterClosed().subscribe(() => {
          this.shortcutsRef = null;
          if (useBenchStore.getState().shortcutsOpen) {
            useBenchStore.getState().setShortcutsOpen(false);
          }
        });
      } else if (!open && this.shortcutsRef) {
        const ref = this.shortcutsRef;
        this.shortcutsRef = null;
        ref.close();
      }
    });

    // 3. Pair Device (Local bridge manual pairing)
    effect(() => {
      const open = this.state.pairModalOpen();
      if (open && !this.pairRef) {
        this.pairRef = this.dialog.open(PairDeviceDialogComponent, {
          panelClass: 'ais-dialog-panel',
          width: 'min(340px, calc(100vw - 24px))',
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100dvh - 24px)',
          autoFocus: 'first-tabbable',
          restoreFocus: true,
          ariaLabel: 'Pair device',
        });
        this.pairRef.afterClosed().subscribe(() => {
          this.pairRef = null;
          if (this.state.pairModalOpen()) {
            this.state.pairModalOpen.set(false);
          }
        });
      } else if (!open && this.pairRef) {
        const ref = this.pairRef;
        this.pairRef = null;
        ref.close();
      }
    });

    // 4. Model Info (VRM metadata & license)
    effect(() => {
      const open = this.modelInfoOpen();
      if (open && !this.modelInfoRef) {
        this.modelInfoRef = this.dialog.open(ModelInfoDialogComponent, {
          panelClass: 'ais-dialog-panel',
          width: 'min(460px, calc(100vw - 24px))',
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100dvh - 24px)',
          autoFocus: false,
          restoreFocus: true,
          ariaLabel: 'Model information',
        });
        this.modelInfoRef.afterClosed().subscribe(() => {
          this.modelInfoRef = null;
          if (useBenchStore.getState().infoModelId !== null) {
            useBenchStore.getState().setInfoModelId(null);
          }
        });
      } else if (!open && this.modelInfoRef) {
        const ref = this.modelInfoRef;
        this.modelInfoRef = null;
        ref.close();
      }
    });

    // 5. Connect AI Agent (Cloud & Local MCP instructions)
    effect(() => {
      const open = this.state.connectAiOpen();
      if (open && !this.connectAiRef) {
        this.connectAiRef = this.dialog.open(ConnectAiDialogComponent, {
          panelClass: 'ais-dialog-panel',
          width: 'min(580px, calc(100vw - 24px))',
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100dvh - 24px)',
          autoFocus: false,
          restoreFocus: true,
          ariaLabel: 'Connect your AI agent',
        });
        this.connectAiRef.afterClosed().subscribe(() => {
          this.connectAiRef = null;
          if (this.state.connectAiOpen()) {
            this.state.connectAiOpen.set(false);
          }
        });
      } else if (!open && this.connectAiRef) {
        const ref = this.connectAiRef;
        this.connectAiRef = null;
        ref.close();
      }
    });

    // 6. Pose Sculpt (Non-blocking left floating slot clear of toolbar & timeline; centered modal on small viewports)
    effect(() => {
      const open = this.state.sculptModalOpen();
      if (open && !this.poseSculptRef) {
        if (useBenchStore.getState().repairPanelOpen) {
          useBenchStore.getState().setRepairPanelOpen(false);
        }
        const layout = untracked(() => this.poseSculptLayout());
        this.poseSculptRef = this.dialog.open(PoseSculptDialogComponent, {
          panelClass: layout.isFloating
            ? ['ais-dialog-panel', 'ais-dialog-panel--floating', 'ais-dialog-panel--pose-sculpt']
            : ['ais-dialog-panel', 'ais-dialog-panel--pose-sculpt'],
          hasBackdrop: !layout.isFloating,
          enterAnimationDuration: '0ms',
          exitAnimationDuration: '0ms',
          width: layout.width,
          maxWidth: layout.maxWidth,
          maxHeight: layout.maxHeight,
          position: layout.position,
          autoFocus: false,
          restoreFocus: false,
          ariaLabel: 'Freeze and sculpt pose',
        });
        applyDialogMaxHeightVar('.ais-dialog-panel--pose-sculpt', layout.maxHeight);
        this.poseSculptRef.afterClosed().subscribe(() => {
          this.poseSculptRef = null;
          if (this.state.sculptModalOpen()) {
            this.workbench.closeSculpt();
          }
        });
      } else if (!open && this.poseSculptRef) {
        const ref = this.poseSculptRef;
        this.poseSculptRef = null;
        ref.close();
      }
    });

    // Keep left floating canvas slot mutually exclusive between ModelRepairPanel and PoseSculpt
    effect(() => {
      if (this.state.repairPanelOpen() && untracked(() => this.state.sculptModalOpen())) {
        this.workbench.closeSculpt();
      }
    });

    // Dynamically reposition & resize open Pose Sculpt dialog on viewport/sidebar/timeline changes
    effect(() => {
      const layout = this.poseSculptLayout();
      if (this.poseSculptRef) {
        this.poseSculptRef.updateSize(layout.width);
        this.poseSculptRef.updatePosition(layout.position ?? {});
        applyDialogMaxHeightVar('.ais-dialog-panel--pose-sculpt', layout.maxHeight);
      }
    });

    // 7. Retarget & Polish (Non-blocking right floating slot clear of timeline & canvas; centered modal on small viewports)
    effect(() => {
      const open = this.retargetOpen();
      if (open && !this.retargetRef) {
        const layout = untracked(() => this.retargetLayout());
        this.retargetRef = this.dialog.open(RetargetDialogComponent, {
          panelClass: layout.isFloating
            ? ['ais-dialog-panel', 'ais-dialog-panel--floating', 'ais-dialog-panel--retarget']
            : ['ais-dialog-panel', 'ais-dialog-panel--retarget'],
          hasBackdrop: !layout.isFloating,
          enterAnimationDuration: '0ms',
          exitAnimationDuration: '0ms',
          width: layout.width,
          maxWidth: layout.maxWidth,
          maxHeight: layout.maxHeight,
          position: layout.position,
          autoFocus: false,
          restoreFocus: false,
          ariaLabel: 'Polish animation',
        });
        applyDialogMaxHeightVar('.ais-dialog-panel--retarget', layout.maxHeight);
        this.retargetRef.afterClosed().subscribe(() => {
          this.retargetRef = null;
          if (useBenchStore.getState().retargetClipId !== null) {
            useBenchStore.getState().setRetargetClipId(null);
          }
        });
      } else if (!open && this.retargetRef) {
        const ref = this.retargetRef;
        this.retargetRef = null;
        ref.close();
      }
    });

    // Dynamically reposition & resize open Retarget dialog on viewport/sidebar/timeline changes
    effect(() => {
      const layout = this.retargetLayout();
      if (this.retargetRef) {
        this.retargetRef.updateSize(layout.width);
        this.retargetRef.updatePosition(layout.position ?? {});
        applyDialogMaxHeightVar('.ais-dialog-panel--retarget', layout.maxHeight);
      }
    });
  }
}
