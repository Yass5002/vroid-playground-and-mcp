import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { BenchStateService } from '../services/bench-state.service';
import { BenchWorkbenchService } from '../services/bench-workbench.service';

@Component({
  selector: 'vrm-pair-device-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: 100%;
      min-height: 0;
    }

    .pd-form {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 16px 20px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .pd-code-input {
      min-height: 44px;
      font-family: var(--font-family-mono);
      font-size: 14px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
    }
  `,
  template: `
    <div class="ais-dlg">
      <div class="ais-dlg__header">
        <h2 class="ais-dlg__title">Pair device</h2>
        <button type="button" class="ais-icon-btn" aria-label="Close" title="Close" (click)="close()">
          <span class="material-symbols-outlined icon-md">close</span>
        </button>
      </div>

      <form class="pd-form" (submit)="onSubmit($event)">
        <input
          type="text"
          class="ais-input pd-code-input"
          [value]="code()"
          (input)="onCodeInput($event)"
          placeholder="Pairing code"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="32"
          aria-label="Pairing code"
        />
        @if (state.bridgeError(); as err) {
          <div class="ais-notice ais-notice--error">{{ err }}</div>
        }
        <button type="submit" class="ais-btn ais-btn--primary ais-btn--block">Pair</button>
      </form>
    </div>
  `,
})
export class PairDeviceDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<PairDeviceDialogComponent>);
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  readonly code = signal('');

  close(): void {
    this.dialogRef.close();
  }

  onCodeInput(e: Event): void {
    this.code.set((e.target as HTMLInputElement).value.toUpperCase());
  }

  onSubmit(e: Event): void {
    e.preventDefault();
    this.workbench.submitPairingCode(this.code());
  }
}
