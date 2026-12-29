import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import type {
  ActiveHandPresetId,
  PoseKeyframeMask,
  PoseSculptPresetId,
  VrmHumanBoneName,
} from '../../core';
import { BenchStateService } from '../services/bench-state.service';
import { BenchWorkbenchService } from '../services/bench-workbench.service';

type BoneGroupId = 'arms' | 'leftHand' | 'rightHand' | 'torso' | 'legs';

const BONE_GROUPS: ReadonlyArray<{
  id: BoneGroupId;
  label: string;
  bones: readonly VrmHumanBoneName[];
}> = [
  {
    id: 'arms',
    label: 'Arms',
    bones: [
      'leftShoulder',
      'leftUpperArm',
      'leftLowerArm',
      'leftHand',
      'rightShoulder',
      'rightUpperArm',
      'rightLowerArm',
      'rightHand',
    ],
  },
  {
    id: 'leftHand',
    label: 'L hand',
    bones: [
      'leftHand',
      'leftThumbMetacarpal',
      'leftThumbProximal',
      'leftThumbDistal',
      'leftIndexProximal',
      'leftIndexIntermediate',
      'leftIndexDistal',
      'leftMiddleProximal',
      'leftMiddleIntermediate',
      'leftMiddleDistal',
      'leftRingProximal',
      'leftRingIntermediate',
      'leftRingDistal',
      'leftLittleProximal',
      'leftLittleIntermediate',
      'leftLittleDistal',
    ],
  },
  {
    id: 'rightHand',
    label: 'R hand',
    bones: [
      'rightHand',
      'rightThumbMetacarpal',
      'rightThumbProximal',
      'rightThumbDistal',
      'rightIndexProximal',
      'rightIndexIntermediate',
      'rightIndexDistal',
      'rightMiddleProximal',
      'rightMiddleIntermediate',
      'rightMiddleDistal',
      'rightRingProximal',
      'rightRingIntermediate',
      'rightRingDistal',
      'rightLittleProximal',
      'rightLittleIntermediate',
      'rightLittleDistal',
    ],
  },
  {
    id: 'torso',
    label: 'Torso',
    bones: ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head'],
  },
  {
    id: 'legs',
    label: 'Legs',
    bones: [
      'leftUpperLeg',
      'leftLowerLeg',
      'leftFoot',
      'leftToes',
      'rightUpperLeg',
      'rightLowerLeg',
      'rightFoot',
      'rightToes',
    ],
  },
];

const MASK_OPTIONS: ReadonlyArray<{ id: PoseKeyframeMask; label: string }> = [
  { id: 'armsAndHands', label: 'Arms & hands' },
  { id: 'handsOnly', label: 'Hands only' },
  { id: 'upperBody', label: 'Upper body' },
  { id: 'leftArm', label: 'Left arm' },
  { id: 'rightArm', label: 'Right arm' },
  { id: 'head', label: 'Head' },
  { id: 'legs', label: 'Legs' },
  { id: 'fullBody', label: 'Full body' },
  { id: 'custom', label: 'Modified only' },
];

const QUICK_STARTERS: ReadonlyArray<{ id: PoseSculptPresetId; label: string }> = [
  { id: 'heartHands', label: 'Heart' },
  { id: 'prayerHands', label: 'Prayer' },
  { id: 'talkingOpen', label: 'Talking' },
  { id: 'waveRight', label: 'Wave' },
];

const HAND_PRESET_OPTIONS: ReadonlyArray<{ id: ActiveHandPresetId; label: string }> = [
  { id: 'heart', label: 'Heart' },
  { id: 'open', label: 'Open' },
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'fist', label: 'Fist' },
  { id: 'point', label: 'Point' },
  { id: 'peace', label: 'Peace' },
  { id: 'pinch', label: 'Pinch' },
];

@Component({
  selector: 'vrm-pose-sculpt-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
    }

    .ps-panel {
      display: flex;
      flex-direction: column;
      max-height: var(--ais-dlg-max-h, calc(100dvh - 24px));
      min-height: 0;
      width: 100%;
      overflow: hidden;
    }

    .ps-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .ps-starters {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }

    .ps-bone-card {
      padding: 8px 10px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .ps-axis-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .ps-footer {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px 14px 14px;
      border-top: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .ps-grid-2 {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 8px;
    }

    .ps-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }

    .ps-field {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .ps-field__label {
      font-size: 10px;
      color: var(--v4-text-secondary);
    }

    @media (max-height: 560px) {
      .ps-body {
        padding: 10px 12px;
        gap: 8px;
      }
      .ps-footer {
        padding: 8px 12px 10px;
        gap: 6px;
      }
    }

    @media (max-height: 440px) {
      .ps-panel {
        overflow-y: auto;
      }
      .ps-panel > .ais-dlg__header {
        position: sticky;
        top: 0;
        z-index: 2;
        background: var(--glass-elevated-bg);
      }
      .ps-body {
        flex: 0 0 auto;
        overflow: visible;
      }
    }
  `,
  template: `
    <div class="ais-dlg ps-panel">
      <!-- Header -->
          <div class="ais-dlg__header" style="padding: 12px 14px">
            <div style="min-width: 0">
              <h2 class="ais-dlg__title" style="font-size: 14px">Pose sculpt</h2>
              <div class="ais-row ais-mono" style="gap: 8px; margin-top: 2px; font-size: 11px; color: var(--v4-text-secondary)">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  {{ sculpt().clipName ?? 'Frozen pose' }}
                </span>
                @if (sculpt().duration > 0) {
                  <span>&#64; {{ sculpt().timeSec.toFixed(2) }}s</span>
                }
                @if (sculpt().modifiedBones.length > 0) {
                  <span style="color: var(--v4-text-link)">
                    {{ sculpt().modifiedBones.length }} edited
                  </span>
                }
              </div>
            </div>

            <div class="ais-row" style="gap: 2px; flex-shrink: 0">
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                [disabled]="sculpt().modifiedBones.length === 0"
                aria-label="Reset sculpted pose"
                title="Reset to frozen frame"
                (click)="workbench.sculptReset()"
              >
                <span class="material-symbols-outlined icon-sm">restart_alt</span>
              </button>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                aria-label="Close"
                title="Close (Esc)"
                (click)="workbench.closeSculpt()"
              >
                <span class="material-symbols-outlined icon-md">close</span>
              </button>
            </div>
          </div>

          <!-- Body -->
          <div class="ps-body ais-scroll">
            @if (workbench.sculptError(); as err) {
              <div class="ais-notice ais-notice--error">{{ err }}</div>
            }

            <!-- Quick pose starters + Mirror + Fingers -->
            <div class="ais-card ais-card--padded" style="background: var(--glass-recessed-bg); padding: 10px; display: flex; flex-direction: column; gap: 8px">
              <div class="ais-row-between">
                <span style="font-size: 11px; font-weight: 500; color: var(--v4-text-secondary)">Quick pose</span>
                <div class="ais-row" style="gap: 4px">
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--outlined"
                    title="Mirror left bones to right"
                    (click)="workbench.sculptMirror('leftToRight')"
                  >
                    <span class="material-symbols-outlined" style="font-size: 14px">flip</span>
                    <span>L→R</span>
                  </button>
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--outlined"
                    title="Mirror right bones to left"
                    (click)="workbench.sculptMirror('rightToLeft')"
                  >
                    <span class="material-symbols-outlined" style="font-size: 14px">flip</span>
                    <span>R→L</span>
                  </button>
                </div>
              </div>

              <div class="ps-starters">
                @for (starter of quickStarters; track starter.id) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--outlined"
                    (click)="workbench.sculptSetBones({ sculptPreset: starter.id })"
                  >
                    {{ starter.label }}
                  </button>
                }
              </div>

              <div class="ais-row" style="gap: 8px">
                <span style="font-size: 11px; color: var(--v4-text-secondary); flex-shrink: 0">Fingers</span>
                <select
                  aria-label="Apply finger preset"
                  class="ais-select ais-select--sm"
                  style="flex: 1"
                  (change)="onFingerPresetChange($event)"
                >
                  <option value="">Apply to both hands…</option>
                  @for (opt of handPresetOptions; track opt.id) {
                    <option [value]="opt.id">{{ opt.label }}</option>
                  }
                </select>
              </div>
            </div>

            <!-- Bone group tabs -->
            <div class="ais-segmented ais-segmented--full">
              @for (g of boneGroups; track g.id) {
                <button
                  type="button"
                  class="ais-segmented__btn"
                  [class.ais-segmented__btn--active]="group() === g.id"
                  (click)="group.set(g.id)"
                  style="padding: 0 4px"
                >
                  {{ g.label }}
                </button>
              }
            </div>

            <!-- Live bone rotation sliders -->
            @if (visibleBones().length === 0) {
              <div class="ps-bone-card" style="text-align: center; font-size: 12px; color: var(--v4-text-secondary); padding: 14px">
                No bones in this group on the active model.
              </div>
            } @else {
              @for (bone of visibleBones(); track bone) {
                @let rot = boneRotation(bone);
                @let edited = isBoneModified(bone);
                <div class="ps-bone-card">
                  <div class="ais-row-between">
                    <span
                      class="ais-mono"
                      style="font-size: 11px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap"
                      [style.color]="edited ? 'var(--v4-text-link)' : 'var(--v4-text-primary)'"
                    >
                      {{ bone }}
                    </span>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      style="width: 24px; height: 24px"
                      [style.opacity]="edited ? 1 : 0"
                      [disabled]="!edited"
                      [attr.aria-label]="'Reset ' + bone"
                      [title]="'Reset ' + bone"
                      (click)="workbench.sculptReset([bone])"
                    >
                      <span class="material-symbols-outlined" style="font-size: 14px">restart_alt</span>
                    </button>
                  </div>

                  @for (axis of axes; track axis.label; let idx = $index) {
                    <div class="ps-axis-row">
                      <span class="ais-mono" style="width: 14px; font-size: 10px; color: var(--v4-text-secondary)">
                        {{ axis.label }}
                      </span>
                      <input
                        type="range"
                        min="-180"
                        max="180"
                        step="1"
                        [value]="rot[idx]"
                        [attr.aria-label]="bone + ' ' + axis.label + ' degrees'"
                        (input)="onBoneAxisInput(bone, idx, $event)"
                        class="ais-range"
                        style="flex: 1"
                      />
                      <span class="ais-mono" style="width: 40px; text-align: right; font-size: 11px; color: var(--v4-text-secondary)">
                        {{ fmtDeg(rot[idx]) }}
                      </span>
                    </div>
                  }
                </div>
              }
            }
          </div>

          <!-- Stamp Keyframe Footer -->
          <div class="ps-footer">
            <div class="ps-grid-2">
              <label class="ps-field">
                <span class="ps-field__label">Mask</span>
                <select class="ais-select ais-select--sm" [value]="mask()" (change)="onMaskChange($event)">
                  @for (m of maskOptions; track m.id) {
                    <option [value]="m.id">{{ m.label }}</option>
                  }
                </select>
              </label>
              <label class="ps-field">
                <span class="ps-field__label">Label</span>
                <input
                  type="text"
                  class="ais-input ais-input--sm"
                  maxlength="60"
                  [value]="label()"
                  (input)="onLabelInput($event)"
                  placeholder="Two-hand heart"
                />
              </label>
            </div>

            <div class="ps-grid-3">
              <label class="ps-field">
                <span class="ps-field__label">Start (s)</span>
                <input
                  type="number"
                  class="ais-input ais-input--sm ais-mono"
                  min="0"
                  [max]="clipDuration()"
                  step="0.05"
                  [value]="startSec()"
                  (input)="onStartInput($event)"
                />
              </label>
              <label class="ps-field">
                <span class="ps-field__label">End (s)</span>
                <input
                  type="number"
                  class="ais-input ais-input--sm ais-mono"
                  min="0"
                  [max]="clipDuration()"
                  step="0.05"
                  [value]="endSec()"
                  (input)="onEndInput($event)"
                />
              </label>
              <label class="ps-field">
                <span class="ps-field__label">Fade (s)</span>
                <input
                  type="number"
                  class="ais-input ais-input--sm ais-mono"
                  min="0"
                  max="5"
                  step="0.02"
                  [value]="fadeSec()"
                  (input)="onFadeInput($event)"
                />
              </label>
            </div>

            <button
              type="button"
              class="ais-btn ais-btn--primary ais-btn--block"
              [disabled]="!hasActiveClip()"
              (click)="stamp()"
            >
              @if (stampedNotice()) {
                <span class="material-symbols-outlined icon-sm">check</span>
                <span>Stamped into clip</span>
              } @else {
                <span class="material-symbols-outlined icon-sm">bookmark_add</span>
                <span>{{ hasActiveClip() ? 'Stamp keyframe into clip' : 'Load an animation to stamp' }}</span>
              }
            </button>
      </div>
    </div>
  `,
})
export class PoseSculptDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<PoseSculptDialogComponent>);
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  protected readonly boneGroups = BONE_GROUPS;
  protected readonly maskOptions = MASK_OPTIONS;
  protected readonly quickStarters = QUICK_STARTERS;
  protected readonly handPresetOptions = HAND_PRESET_OPTIONS;
  protected readonly axes = [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }] as const;

  readonly sculpt = this.state.poseSculpt;
  readonly hasActiveClip = computed(() => Boolean(this.state.animation().activeClipId));
  readonly clipDuration = computed(() => Math.max(this.sculpt().duration, 0.1));

  readonly group = signal<BoneGroupId>('arms');
  readonly mask = signal<PoseKeyframeMask>('armsAndHands');
  readonly startSec = signal(0);
  readonly endSec = signal(0.7);
  readonly fadeSec = signal(0.18);
  readonly label = signal('');
  readonly stampedNotice = signal(false);

  private readonly modifiedSet = computed(() => new Set(this.sculpt().modifiedBones));
  private readonly presentSet = computed(() => new Set(this.sculpt().presentBones));

  readonly visibleBones = computed(() => {
    const def = BONE_GROUPS.find((g) => g.id === this.group()) ?? BONE_GROUPS[0];
    const present = this.presentSet();
    return def.bones.filter((b) => present.has(b));
  });

  constructor() {
    effect(() => {
      const open = this.state.sculptModalOpen();
      const s = this.sculpt();
      if (!open || !s.active) return;
      const dur = Math.max(s.duration, 0.1);
      const st = Math.max(0, Number((s.timeSec - 0.35).toFixed(2)));
      const en = Math.min(dur, Math.max(st + 0.2, Number((s.timeSec + 0.35).toFixed(2))));
      this.startSec.set(st);
      this.endSec.set(en);
      this.mask.set(s.mask || 'armsAndHands');
      this.label.set(`Pose @ ${s.timeSec.toFixed(2)}s`);
      this.stampedNotice.set(false);
    });
  }

  close(): void {
    this.dialogRef.close();
  }

  boneRotation(bone: VrmHumanBoneName): [number, number, number] {
    return this.sculpt().bones[bone] ?? [0, 0, 0];
  }

  isBoneModified(bone: VrmHumanBoneName): boolean {
    return this.modifiedSet().has(bone);
  }

  fmtDeg(v: number): string {
    const r = Math.round(v * 10) / 10;
    return r > 0 ? `+${r.toFixed(0)}°` : `${r.toFixed(0)}°`;
  }

  onFingerPresetChange(e: Event): void {
    const select = e.target as HTMLSelectElement;
    const val = select.value as ActiveHandPresetId | '';
    if (!val) return;
    this.workbench.sculptSetBones({ handPreset: { hand: 'both', preset: val, strength: 1 } });
    select.value = '';
  }

  onBoneAxisInput(bone: VrmHumanBoneName, idx: number, e: Event): void {
    const cur = this.boneRotation(bone);
    const next: [number, number, number] = [cur[0], cur[1], cur[2]];
    next[idx] = Number((e.target as HTMLInputElement).value);
    this.workbench.sculptSetBones({ bones: { [bone]: next } });
  }

  onMaskChange(e: Event): void {
    const nextMask = (e.target as HTMLSelectElement).value as PoseKeyframeMask;
    this.mask.set(nextMask);
    this.workbench.sculptSetBones({ mask: nextMask });
  }

  onLabelInput(e: Event): void {
    this.label.set((e.target as HTMLInputElement).value);
  }

  onStartInput(e: Event): void {
    this.startSec.set(Math.max(0, Number((e.target as HTMLInputElement).value) || 0));
  }

  onEndInput(e: Event): void {
    this.endSec.set(Math.max(0, Number((e.target as HTMLInputElement).value) || 0));
  }

  onFadeInput(e: Event): void {
    this.fadeSec.set(Math.max(0, Number((e.target as HTMLInputElement).value) || 0));
  }

  stamp(): void {
    this.workbench.sculptStamp({
      startSec: this.startSec(),
      endSec: Math.max(this.startSec() + 0.08, this.endSec()),
      fadeInSec: this.fadeSec(),
      fadeOutSec: this.fadeSec(),
      mask: this.mask(),
      label: this.label().trim() || undefined,
      exitAfterStamp: false,
    });
    this.stampedNotice.set(true);
    window.setTimeout(() => this.stampedNotice.set(false), 1800);
  }
}
