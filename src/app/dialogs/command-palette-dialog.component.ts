import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { BenchWorkbenchService, type PaletteAction } from '../services/bench-workbench.service';

@Component({
  selector: 'vrm-command-palette-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
    }

    .cp-shell {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
      width: 100%;
      overflow: hidden;
      background: transparent;
      color: var(--v4-text-primary);
    }

    .cp-search {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 14px;
      border-bottom: 1px solid var(--glass-rim-outer);
    }

    .cp-search__input {
      width: 100%;
      height: 46px;
      border: none;
      background: transparent;
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 14px;
      outline: none;
    }

    .cp-search__input::placeholder {
      color: var(--v4-text-secondary);
    }

    .cp-list {
      flex: 1 1 auto;
      min-height: 0;
      max-height: min(360px, calc(100dvh - 108px));
      overflow-y: auto;
      padding: 6px;
    }

    .cp-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      padding: 8px 10px;
      border: none;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 13px;
      text-align: left;
      cursor: pointer;
      transition: background-color 120ms var(--ease-v4-out);
    }

    .cp-item:hover {
      background: var(--glass-interactive-hover);
    }

    .cp-item--active {
      background: var(--glass-active-bg);
      box-shadow: inset 0 0 0 1px var(--glass-rim-active);
    }

    .cp-item__left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .cp-item__label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }

    .cp-item__group {
      flex-shrink: 0;
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .cp-empty {
      padding: 24px 16px;
      text-align: center;
      font-size: 12px;
      color: var(--v4-text-secondary);
    }
  `,
  template: `
    <div class="cp-shell">
      <div class="cp-search">
        <span class="material-symbols-outlined icon-md" style="color: var(--v4-text-secondary)">search</span>
        <input
          #searchInput
          type="text"
          class="cp-search__input"
          [value]="query()"
          (input)="onQueryInput($event)"
          (keydown)="onKeyDown($event)"
          placeholder="Search actions…"
          aria-label="Search actions"
        />
        <kbd class="ais-kbd">Esc</kbd>
      </div>

      <div role="listbox" class="cp-list ais-scroll">
        @if (filtered().length === 0) {
          <div class="cp-empty">No matching actions</div>
        } @else {
          @for (action of filtered(); track action.id; let idx = $index) {
            <button
              type="button"
              role="option"
              [attr.aria-selected]="idx === clampedIndex()"
              class="cp-item"
              [class.cp-item--active]="idx === clampedIndex()"
              (mouseenter)="selectedIndex.set(idx)"
              (click)="runAction(action)"
            >
              <div class="cp-item__left">
                <span class="cp-item__label">{{ action.label }}</span>
                <span class="cp-item__group">{{ action.group }}</span>
              </div>
              @if (action.shortcut) {
                <kbd class="ais-kbd">{{ action.shortcut }}</kbd>
              }
            </button>
          }
        }
      </div>
    </div>
  `,
})
export class CommandPaletteDialogComponent implements AfterViewInit {
  private readonly dialogRef = inject(MatDialogRef<CommandPaletteDialogComponent>);
  readonly workbench = inject(BenchWorkbenchService);

  @ViewChild('searchInput') searchInputRef?: ElementRef<HTMLInputElement>;

  readonly query = signal('');
  readonly selectedIndex = signal(0);

  readonly filtered = computed<PaletteAction[]>(() => {
    const q = this.query().trim().toLowerCase();
    const actions = this.workbench.paletteActions();
    if (!q) return actions;
    return actions.filter((a) => `${a.label} ${a.group} ${a.keywords ?? ''}`.toLowerCase().includes(q));
  });

  readonly clampedIndex = computed(() => {
    const list = this.filtered();
    if (list.length === 0) return 0;
    return Math.min(this.selectedIndex(), list.length - 1);
  });

  ngAfterViewInit(): void {
    requestAnimationFrame(() => this.searchInputRef?.nativeElement.focus());
  }

  close(): void {
    this.dialogRef.close();
  }

  onQueryInput(e: Event): void {
    this.query.set((e.target as HTMLInputElement).value);
    this.selectedIndex.set(0);
  }

  onKeyDown(e: KeyboardEvent): void {
    const list = this.filtered();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.selectedIndex.update((i) => (list.length > 0 ? (i + 1) % list.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.selectedIndex.update((i) => (list.length > 0 ? (i - 1 + list.length) % list.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = list[this.clampedIndex()];
      if (chosen) this.runAction(chosen);
    }
  }

  runAction(action: PaletteAction): void {
    this.dialogRef.close();
    action.run();
  }
}
