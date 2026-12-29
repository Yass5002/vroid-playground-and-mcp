import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';

interface ShortcutRow {
  label: string;
  keys: string[];
}

const SHORTCUT_GROUPS: ReadonlyArray<{ title: string; items: ShortcutRow[] }> = [
  {
    title: 'Playback',
    items: [
      { label: 'Play / Pause', keys: ['Space'] },
      { label: 'Stop (rest pose)', keys: ['S'] },
      { label: 'Previous / Next frame', keys: ['←', '→'] },
      { label: 'Step 5 frames', keys: ['Shift', '←', '→'] },
      { label: 'Toggle loop', keys: ['L'] },
    ],
  },
  {
    title: 'View',
    items: [
      { label: 'Frame avatar', keys: ['F'] },
      { label: 'Reset view', keys: ['R'] },
      { label: 'Orbit / Pan / Zoom', keys: ['Drag', 'Right-drag', 'Wheel'] },
      { label: 'Frame avatar (mouse)', keys: ['Double-click'] },
    ],
  },
  {
    title: 'Models',
    items: [
      { label: 'Previous / Next model', keys: ['[', ']'] },
      { label: 'Switch to model 1–9', keys: ['1', '…', '9'] },
    ],
  },
  {
    title: 'Interface',
    items: [
      { label: 'Command palette', keys: ['Ctrl', 'K'] },
      { label: 'Toggle sidebar', keys: ['B'] },
      { label: 'Keyboard shortcuts', keys: ['?'] },
    ],
  },
];

@Component({
  selector: 'vrm-shortcuts-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: 100%;
      min-height: 0;
    }

    .sc-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 16px 20px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .sc-list {
      margin-top: 6px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      overflow: hidden;
    }

    .sc-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px;
      font-size: 12px;
      border-bottom: 1px solid var(--v4-border-subtle);
    }

    .sc-row:last-child {
      border-bottom: none;
    }
  `,
  template: `
    <div class="ais-dlg">
      <div class="ais-dlg__header">
        <h2 class="ais-dlg__title">Keyboard shortcuts</h2>
        <button type="button" class="ais-icon-btn" aria-label="Close" title="Close (Esc)" (click)="close()">
          <span class="material-symbols-outlined icon-md">close</span>
        </button>
      </div>

      <div class="sc-body ais-scroll">
        @for (group of groups; track group.title) {
          <section>
            <div class="ais-section-eyebrow">{{ group.title }}</div>
            <div class="sc-list">
              @for (row of group.items; track row.label) {
                <div class="sc-row">
                  <span>{{ row.label }}</span>
                  <div class="ais-row" style="gap: 4px; flex-shrink: 0">
                    @for (k of row.keys; track $index) {
                      <kbd class="ais-kbd">{{ k }}</kbd>
                    }
                  </div>
                </div>
              }
            </div>
          </section>
        }
      </div>
    </div>
  `,
})
export class ShortcutsDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<ShortcutsDialogComponent>);
  protected readonly groups = SHORTCUT_GROUPS;

  close(): void {
    this.dialogRef.close();
  }
}
