import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { hexToHsv, hsvToHex, normalizeStudioColor } from '../../../engine/studioPalette';

interface StudioSwatchPreset {
  label: string;
  hex: string;
}

const STUDIO_SWATCH_PRESETS: readonly StudioSwatchPreset[] = [
  { label: 'Obsidian', hex: '#1c1f24' },
  { label: 'Steel slate', hex: '#6d8094' },
  { label: 'Warm stone', hex: '#8b837b' },
  { label: 'Bright pearl', hex: '#d8e0e8' },
];

@Component({
  selector: 'app-studio-color-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scp-panel" role="group" aria-label="Studio backdrop color picker">
      <!-- 2D Saturation / Brightness field -->
      <div
        #svField
        class="scp-sv-field"
        role="slider"
        tabindex="0"
        aria-label="Color saturation and brightness"
        [attr.aria-valuetext]="ariaColorSummary()"
        [style.backgroundColor]="huePureHex()"
        (pointerdown)="onSvPointerDown($event)"
        (pointermove)="onSvPointerMove($event)"
        (pointerup)="onSvPointerUp($event)"
        (pointercancel)="onSvPointerUp($event)"
        (keydown)="onSvKeyDown($event)"
      >
        <div class="scp-sv-white"></div>
        <div class="scp-sv-black"></div>
        <span
          class="scp-sv-thumb"
          [style.left.%]="sat() * 100"
          [style.top.%]="(1 - val()) * 100"
          [style.backgroundColor]="currentHex()"
        ></span>
      </div>

      <!-- Hue spectrum bar -->
      <div
        #hueTrack
        class="scp-hue-hit"
        role="slider"
        tabindex="0"
        aria-label="Color hue"
        aria-valuemin="0"
        aria-valuemax="360"
        [attr.aria-valuenow]="Math.round(hue())"
        (pointerdown)="onHuePointerDown($event)"
        (pointermove)="onHuePointerMove($event)"
        (pointerup)="onHuePointerUp($event)"
        (pointercancel)="onHuePointerUp($event)"
        (keydown)="onHueKeyDown($event)"
      >
        <div class="scp-hue-bar">
          <span
            class="scp-hue-thumb"
            [style.left.%]="(hue() / 360) * 100"
            [style.backgroundColor]="huePureHex()"
          ></span>
        </div>
      </div>

      <!-- Hex readout/editor + quick studio presets -->
      <div class="scp-footer">
        <div class="scp-hex-wrap">
          <span class="scp-hex-prefix mono">#</span>
          <input
            type="text"
            class="scp-hex-input mono"
            aria-label="Hex color code"
            maxlength="6"
            spellcheck="false"
            autocomplete="off"
            [value]="hexDraft()"
            (input)="onHexInput($event)"
            (blur)="commitHexDraft()"
            (keydown.enter)="commitHexDraft()"
          />
        </div>

        <div class="scp-presets" role="group" aria-label="Studio color presets">
          @for (preset of presets; track preset.hex) {
            <button
              type="button"
              class="scp-preset-btn"
              [class.scp-preset-btn--active]="isPresetActive(preset.hex)"
              [attr.aria-label]="preset.label + ' (' + preset.hex.toUpperCase() + ')'"
              [title]="preset.label"
              (click)="selectPreset(preset.hex)"
            >
              <span class="scp-preset-dot" [style.backgroundColor]="preset.hex"></span>
            </button>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }

    .scp-panel {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 10px;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      box-sizing: border-box;
      width: 100%;
      overflow: hidden;
    }

    .scp-sv-field {
      position: relative;
      width: 100%;
      height: clamp(88px, 18dvh, 132px);
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      cursor: crosshair;
      touch-action: none;
      user-select: none;
      overflow: hidden;
      outline: none;
    }

    .scp-sv-field:focus-visible {
      box-shadow: 0 0 0 2px var(--v4-composer-focus-ring);
    }

    .scp-sv-white {
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, #ffffff 0%, rgba(255, 255, 255, 0) 100%);
      pointer-events: none;
    }

    .scp-sv-black {
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, #000000 100%);
      pointer-events: none;
    }

    .scp-sv-thumb {
      position: absolute;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      border: 2px solid #ffffff;
      box-shadow:
        0 0 0 1px rgba(0, 0, 0, 0.55),
        inset 0 0 0 1px rgba(0, 0, 0, 0.25);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }

    .scp-hue-hit {
      display: flex;
      align-items: center;
      width: 100%;
      height: 30px;
      cursor: ew-resize;
      touch-action: none;
      user-select: none;
      outline: none;
    }

    .scp-hue-hit:focus-visible .scp-hue-bar {
      box-shadow: 0 0 0 2px var(--v4-composer-focus-ring);
    }

    .scp-hue-bar {
      position: relative;
      width: 100%;
      height: 12px;
      border-radius: 6px;
      border: 1px solid var(--v4-border-subtle);
      background: linear-gradient(
        90deg,
        #ff3b30 0%,
        #ffcc00 17%,
        #34c759 33%,
        #00c7be 50%,
        #007aff 67%,
        #af52de 83%,
        #ff3b30 100%
      );
    }

    .scp-hue-thumb {
      position: absolute;
      top: 50%;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2px solid #ffffff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.25);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }

    .scp-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
    }

    .scp-hex-wrap {
      display: inline-flex;
      align-items: center;
      height: 32px;
      padding: 0 7px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      flex: 1 1 76px;
      min-width: 74px;
      max-width: 92px;
      transition: border-color 120ms ease;
    }

    .scp-hex-wrap:focus-within {
      border-color: var(--v4-composer-focus-ring);
    }

    .scp-hex-prefix {
      font-size: 11px;
      color: var(--v4-text-secondary);
      user-select: none;
      margin-right: 2px;
    }

    .scp-hex-input {
      width: 100%;
      border: 0;
      background: transparent;
      color: var(--v4-text-primary);
      font-size: 11px;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      outline: none;
      padding: 0;
    }

    .scp-presets {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .scp-preset-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 0;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      cursor: pointer;
      transition: border-color 120ms ease, transform 80ms ease;
    }

    .scp-preset-btn:hover {
      border-color: var(--v4-border-strong);
    }

    .scp-preset-btn--active {
      border-color: var(--v4-composer-focus-ring);
      box-shadow: 0 0 0 1px var(--v4-composer-focus-ring);
    }

    .scp-preset-btn:active {
      transform: scale(0.95);
    }

    .scp-preset-dot {
      width: 16px;
      height: 16px;
      border-radius: 4px;
      border: 1px solid rgba(127, 127, 127, 0.35);
    }

    @media (pointer: coarse) {
      .scp-hue-hit {
        height: 44px;
      }

      .scp-footer {
        flex-wrap: wrap;
      }

      .scp-hex-wrap {
        height: 44px;
        max-width: 112px;
      }

      .scp-preset-btn {
        width: 44px;
        height: 44px;
      }

      .scp-preset-dot {
        width: 20px;
        height: 20px;
      }
    }
  `,
})
export class StudioColorPickerComponent {
  readonly value = input<string>('#6d8094');
  readonly valueChange = output<string>();

  readonly Math = Math;
  readonly presets = STUDIO_SWATCH_PRESETS;

  private readonly svFieldRef = viewChild<ElementRef<HTMLDivElement>>('svField');
  private readonly hueTrackRef = viewChild<ElementRef<HTMLDivElement>>('hueTrack');

  readonly hue = signal(211);
  readonly sat = signal(0.26);
  readonly val = signal(0.58);
  readonly hexDraft = signal('6D8094');

  private draggingSv = false;
  private draggingHue = false;

  readonly currentHex = computed(() => hsvToHex(this.hue(), this.sat(), this.val()));
  readonly huePureHex = computed(() => hsvToHex(this.hue(), 1, 1));
  readonly ariaColorSummary = computed(
    () =>
      `${this.currentHex().toUpperCase()}, saturation ${Math.round(this.sat() * 100)}%, brightness ${Math.round(this.val() * 100)}%`,
  );

  constructor() {
    effect(() => {
      const incoming = normalizeStudioColor(this.value());
      // Preserve local hue when dragging into pure black/white/grey; only re-derive HSV if hex externally changed
      if (incoming !== this.currentHex()) {
        const hsv = hexToHsv(incoming);
        // If incoming color is achromatic (s ≈ 0), retain current hue for smoother UX
        if (hsv.s > 0.004) {
          this.hue.set(hsv.h);
        }
        this.sat.set(hsv.s);
        this.val.set(hsv.v);
      }
      this.hexDraft.set(incoming.slice(1).toUpperCase());
    });
  }

  isPresetActive(presetHex: string): boolean {
    return normalizeStudioColor(this.value()) === presetHex.toLowerCase();
  }

  selectPreset(presetHex: string): void {
    const normalized = normalizeStudioColor(presetHex);
    const hsv = hexToHsv(normalized);
    if (hsv.s > 0.004) this.hue.set(hsv.h);
    this.sat.set(hsv.s);
    this.val.set(hsv.v);
    this.hexDraft.set(normalized.slice(1).toUpperCase());
    this.valueChange.emit(normalized);
  }

  onSvPointerDown(e: PointerEvent): void {
    const el = this.svFieldRef()?.nativeElement;
    if (!el) return;
    e.preventDefault();
    this.draggingSv = true;
    el.setPointerCapture(e.pointerId);
    this.updateSvFromPointer(e, el);
  }

  onSvPointerMove(e: PointerEvent): void {
    if (!this.draggingSv) return;
    const el = this.svFieldRef()?.nativeElement;
    if (!el) return;
    this.updateSvFromPointer(e, el);
  }

  onSvPointerUp(e: PointerEvent): void {
    if (!this.draggingSv) return;
    this.draggingSv = false;
    const el = this.svFieldRef()?.nativeElement;
    if (el?.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
  }

  onSvKeyDown(e: KeyboardEvent): void {
    const step = e.shiftKey ? 0.08 : 0.02;
    let nextS = this.sat();
    let nextV = this.val();
    if (e.key === 'ArrowRight') nextS = Math.min(1, nextS + step);
    else if (e.key === 'ArrowLeft') nextS = Math.max(0, nextS - step);
    else if (e.key === 'ArrowUp') nextV = Math.min(1, nextV + step);
    else if (e.key === 'ArrowDown') nextV = Math.max(0, nextV - step);
    else return;
    e.preventDefault();
    this.sat.set(nextS);
    this.val.set(nextV);
    this.emitFromHsv();
  }

  onHuePointerDown(e: PointerEvent): void {
    const el = this.hueTrackRef()?.nativeElement;
    if (!el) return;
    e.preventDefault();
    this.draggingHue = true;
    el.setPointerCapture(e.pointerId);
    this.updateHueFromPointer(e, el);
  }

  onHuePointerMove(e: PointerEvent): void {
    if (!this.draggingHue) return;
    const el = this.hueTrackRef()?.nativeElement;
    if (!el) return;
    this.updateHueFromPointer(e, el);
  }

  onHuePointerUp(e: PointerEvent): void {
    if (!this.draggingHue) return;
    this.draggingHue = false;
    const el = this.hueTrackRef()?.nativeElement;
    if (el?.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
  }

  onHueKeyDown(e: KeyboardEvent): void {
    const step = e.shiftKey ? 15 : 4;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.hue.set((this.hue() + step) % 360);
      this.emitFromHsv();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.hue.set((this.hue() - step + 360) % 360);
      this.emitFromHsv();
    }
  }

  onHexInput(e: Event): void {
    const raw = (e.target as HTMLInputElement).value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
    this.hexDraft.set(raw.toUpperCase());
    if (raw.length === 6) {
      this.selectPreset(`#${raw.toLowerCase()}`);
    }
  }

  commitHexDraft(): void {
    const draft = this.hexDraft().trim();
    if (/^[0-9a-fA-F]{6}$/.test(draft)) {
      this.selectPreset(`#${draft.toLowerCase()}`);
    } else {
      this.hexDraft.set(normalizeStudioColor(this.value()).slice(1).toUpperCase());
    }
  }

  private updateSvFromPointer(e: PointerEvent, el: HTMLDivElement): void {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nextS = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextV = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    this.sat.set(nextS);
    this.val.set(nextV);
    this.emitFromHsv();
  }

  private updateHueFromPointer(e: PointerEvent, el: HTMLDivElement): void {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    this.hue.set(ratio * 359.9);
    this.emitFromHsv();
  }

  private emitFromHsv(): void {
    const hex = hsvToHex(this.hue(), this.sat(), this.val());
    this.hexDraft.set(hex.slice(1).toUpperCase());
    this.valueChange.emit(hex);
  }
}
