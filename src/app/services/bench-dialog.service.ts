import { computed, effect, inject, Injectable } from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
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

/**
 * Coordinates all modal dialogs and non-blocking floating tool dialogs through
 * Angular Material `MatDialog` + Angular CDK Overlay (matching Google AI Studio's
 * native CDK overlay, focus-trap, backdrop, and Escape-handling architecture).
 */
@Injectable({ providedIn: 'root' })
export class BenchDialogService {
  private readonly dialog = inject(MatDialog);
  private readonly state = inject(BenchStateService);
  private readonly workbench = inject(BenchWorkbenchService);

  private paletteRef: MatDialogRef<CommandPaletteDialogComponent> | null = null;
  private shortcutsRef: MatDialogRef<ShortcutsDialogComponent> | null = null;
  private pairRef: MatDialogRef<PairDeviceDialogComponent> | null = null;
  private modelInfoRef: MatDialogRef<ModelInfoDialogComponent> | null = null;
  private connectAiRef: MatDialogRef<ConnectAiDialogComponent> | null = null;
  private poseSculptRef: MatDialogRef<PoseSculptDialogComponent> | null = null;
  private retargetRef: MatDialogRef<RetargetDialogComponent> | null = null;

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

  constructor() {
    // 1. Command Palette (Ctrl/Cmd + K)
    effect(() => {
      const open = this.state.paletteOpen();
      if (open && !this.paletteRef) {
        this.paletteRef = this.dialog.open(CommandPaletteDialogComponent, {
          panelClass: ['ais-dialog-panel', 'ais-dialog-panel--palette'],
          width: 'min(480px, calc(100vw - 32px))',
          maxWidth: '480px',
          position: { top: '14vh' },
          autoFocus: 'first-tabbable',
          restoreFocus: true,
          ariaLabel: 'Command palette',
        });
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

    // 2. Keyboard Shortcuts (?)
    effect(() => {
      const open = this.state.shortcutsOpen();
      if (open && !this.shortcutsRef) {
        this.shortcutsRef = this.dialog.open(ShortcutsDialogComponent, {
          panelClass: 'ais-dialog-panel',
          width: 'min(440px, calc(100vw - 32px))',
          maxWidth: '440px',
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
          width: 'min(340px, calc(100vw - 32px))',
          maxWidth: '340px',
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
          maxWidth: '460px',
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
          width: 'min(580px, calc(100vw - 32px))',
          maxWidth: '580px',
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

    // 6. Pose Sculpt (Non-blocking left floating MatDialog on desktop so 3D canvas stays orbitable)
    effect(() => {
      const open = this.state.sculptModalOpen();
      if (open && !this.poseSculptRef) {
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
        this.poseSculptRef = this.dialog.open(PoseSculptDialogComponent, {
          panelClass: isDesktop
            ? ['ais-dialog-panel', 'ais-dialog-panel--floating']
            : 'ais-dialog-panel',
          hasBackdrop: !isDesktop,
          width: isDesktop ? '360px' : 'min(420px, calc(100vw - 24px))',
          maxWidth: isDesktop ? '360px' : '420px',
          position: isDesktop ? { top: '70px', left: '16px' } : undefined,
          autoFocus: false,
          restoreFocus: false,
          ariaLabel: 'Freeze and sculpt pose',
        });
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

    // 7. Retarget & Polish (Non-blocking right floating MatDialog on desktop so 3D canvas stays orbitable)
    effect(() => {
      const open = this.retargetOpen();
      if (open && !this.retargetRef) {
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
        this.retargetRef = this.dialog.open(RetargetDialogComponent, {
          panelClass: isDesktop
            ? ['ais-dialog-panel', 'ais-dialog-panel--floating']
            : 'ais-dialog-panel',
          hasBackdrop: !isDesktop,
          width: isDesktop ? '400px' : 'min(440px, calc(100vw - 24px))',
          maxWidth: isDesktop ? '400px' : '440px',
          position: isDesktop ? { top: '70px', right: '16px' } : undefined,
          autoFocus: false,
          restoreFocus: false,
          ariaLabel: 'Polish animation',
        });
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
  }
}
