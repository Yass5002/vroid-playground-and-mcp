import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  HostListener,
  inject,
  signal,
} from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  PBIK_EFFECTOR_IDS,
  useBenchStore,
  type ActiveHandPresetId,
  type PbikEffectorId,
  type PbikHandleId,
  type PoseKeyframeMask,
  type PoseSculptKeyframeSummary,
  type PoseSculptPresetId,
  type VrmHumanBoneName,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

interface StarterItem {
  id: PoseSculptPresetId;
  label: string;
}

const STUDIO_STARTERS: readonly StarterItem[] = [
  { id: 'stand', label: 'Stand' },
  { id: 'sit', label: 'Sit' },
  { id: 'crouch', label: 'Crouch' },
  { id: 'kneel', label: 'Kneel' },
  { id: 'waveRight', label: 'Wave' },
  { id: 'heartHands', label: 'Heart' },
  { id: 'prayerHands', label: 'Prayer' },
  { id: 'talkingOpen', label: 'Talking' },
  { id: 'tPose', label: 'T-Pose' },
];

const HAND_PRESET_ITEMS: ReadonlyArray<{ id: ActiveHandPresetId; label: string }> = [
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'open', label: 'Open' },
  { id: 'fist', label: 'Fist' },
  { id: 'point', label: 'Point' },
  { id: 'peace', label: 'Peace' },
  { id: 'pinch', label: 'Pinch' },
  { id: 'heart', label: 'Heart' },
];

const MASK_OPTIONS: ReadonlyArray<{ id: PoseKeyframeMask; label: string }> = [
  { id: 'fullBody', label: 'Full body' },
  { id: 'upperBody', label: 'Upper body' },
  { id: 'armsAndHands', label: 'Arms & hands' },
  { id: 'legs', label: 'Legs' },
  { id: 'custom', label: 'Modified only' },
];

const HANDLE_LABELS: Record<PbikHandleId, string> = {
  hips: 'Pelvis',
  chest: 'Chest',
  head: 'Head / Gaze',
  leftHand: 'L Hand',
  rightHand: 'R Hand',
  leftFoot: 'L Foot',
  rightFoot: 'R Foot',
  leftKneePole: 'L Knee Pole',
  rightKneePole: 'R Knee Pole',
  leftElbowPole: 'L Elbow Pole',
  rightElbowPole: 'R Elbow Pole',
};

type FkGroupId = 'torso' | 'arms' | 'legs' | 'leftHand' | 'rightHand';

const FK_BONE_GROUPS: Record<FkGroupId, ReadonlyArray<{ bone: VrmHumanBoneName; label: string }>> = {
  torso: [
    { bone: 'hips', label: 'Hips' },
    { bone: 'spine', label: 'Spine' },
    { bone: 'chest', label: 'Chest' },
    { bone: 'upperChest', label: 'Upper Chest' },
    { bone: 'neck', label: 'Neck' },
    { bone: 'head', label: 'Head' },
  ],
  arms: [
    { bone: 'leftShoulder', label: 'L Shoulder' },
    { bone: 'leftUpperArm', label: 'L Upper Arm' },
    { bone: 'leftLowerArm', label: 'L Forearm' },
    { bone: 'leftHand', label: 'L Wrist' },
    { bone: 'rightShoulder', label: 'R Shoulder' },
    { bone: 'rightUpperArm', label: 'R Upper Arm' },
    { bone: 'rightLowerArm', label: 'R Forearm' },
    { bone: 'rightHand', label: 'R Wrist' },
  ],
  legs: [
    { bone: 'leftUpperLeg', label: 'L Thigh' },
    { bone: 'leftLowerLeg', label: 'L Shin' },
    { bone: 'leftFoot', label: 'L Foot' },
    { bone: 'rightUpperLeg', label: 'R Thigh' },
    { bone: 'rightLowerLeg', label: 'R Shin' },
    { bone: 'rightFoot', label: 'R Foot' },
  ],
  leftHand: [
    { bone: 'leftThumbMetacarpal', label: 'Thumb Base' },
    { bone: 'leftThumbProximal', label: 'Thumb Mid' },
    { bone: 'leftIndexProximal', label: 'Index Base' },
    { bone: 'leftIndexIntermediate', label: 'Index Mid' },
    { bone: 'leftMiddleProximal', label: 'Middle Base' },
    { bone: 'leftRingProximal', label: 'Ring Base' },
    { bone: 'leftLittleProximal', label: 'Pinky Base' },
  ],
  rightHand: [
    { bone: 'rightThumbMetacarpal', label: 'Thumb Base' },
    { bone: 'rightThumbProximal', label: 'Thumb Mid' },
    { bone: 'rightIndexProximal', label: 'Index Base' },
    { bone: 'rightIndexIntermediate', label: 'Index Mid' },
    { bone: 'rightMiddleProximal', label: 'Middle Base' },
    { bone: 'rightRingProximal', label: 'Ring Base' },
    { bone: 'rightLittleProximal', label: 'Pinky Base' },
  ],
};

@Component({
  selector: 'app-sculpt-studio',
  standalone: true,
  imports: [MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      pointer-events: none;
      position: absolute;
      inset: 0;
      z-index: var(--z-header);
      display: block;
    }

    /* ------------------------------------------------------------------
       1. TOP STUDIO BAR (Tier 1 Floating Optical Frosted Glass)
       ------------------------------------------------------------------ */
    .sc-top {
      pointer-events: auto;
      position: absolute;
      top: calc(8px + env(safe-area-inset-top, 0px));
      left: calc(8px + env(safe-area-inset-left, 0px));
      right: calc(8px + env(safe-area-inset-right, 0px));
      height: 44px;
      padding: 0 8px 0 8px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    @media (min-width: 768px) {
      .sc-top {
        top: 12px;
        left: 12px;
        right: 12px;
        height: 48px;
        padding: 0 12px 0 10px;
        border-radius: var(--glass-radius-bar);
      }
    }

    .sc-top__left,
    .sc-top__right {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
    }

    .sc-top__right {
      flex-shrink: 0;
    }

    @media (min-width: 640px) {
      .sc-top__left,
      .sc-top__right {
        gap: 6px;
      }
    }

    .sc-exit-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 32px;
      padding: 0 9px 0 7px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background-color var(--duration-fast) var(--ease-v4-out),
                  border-color var(--duration-fast) var(--ease-v4-out);
    }

    .sc-exit-btn:hover {
      background: var(--glass-interactive-hover);
      border-color: var(--glass-rim-strong);
    }

    .sc-title-wrap {
      display: none;
      align-items: baseline;
      gap: 7px;
      min-width: 0;
      overflow: hidden;
    }

    @media (min-width: 480px) {
      .sc-title-wrap {
        display: flex;
      }
    }

    .sc-title {
      margin: 0;
      font-family: var(--font-family-display);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.015em;
      color: var(--v4-text-primary);
      white-space: nowrap;
    }

    .sc-clip-name {
      font-size: 12px;
      color: var(--v4-text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: none;
    }

    @media (min-width: 640px) {
      .sc-clip-name {
        display: inline;
      }
    }

    .sc-com-pill {
      display: none;
      align-items: center;
      gap: 5px;
      height: 22px;
      padding: 0 8px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      font-size: 11px;
      font-weight: 500;
      color: var(--v4-text-secondary);
      white-space: nowrap;
    }

    @media (min-width: 960px) {
      .sc-com-pill {
        display: inline-flex;
      }
    }

    .sc-com-pill__dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #10b981;
      flex-shrink: 0;
    }

    .sc-com-pill--warn .sc-com-pill__dot {
      background: #f59e0b;
    }

    .sc-divider {
      display: none;
      width: 1px;
      height: 16px;
      background: var(--glass-rim-outer);
      margin: 0 2px;
      flex-shrink: 0;
    }

    @media (min-width: 480px) {
      .sc-divider {
        display: block;
      }
    }

    .sc-btn-label-desktop {
      display: none;
    }

    @media (min-width: 640px) {
      .sc-btn-label-desktop {
        display: inline;
      }
    }

    /* ------------------------------------------------------------------
       2. LEFT FLOATING TOOL CAPSULE (44px touch targets)
       ------------------------------------------------------------------ */
    .sc-rail {
      pointer-events: auto;
      position: absolute;
      top: calc(60px + env(safe-area-inset-top, 0px));
      left: calc(8px + env(safe-area-inset-left, 0px));
      padding: 5px;
      border-radius: 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      max-height: calc(100dvh - 200px);
      overflow-y: auto;
      scrollbar-width: none;
    }

    .sc-rail::-webkit-scrollbar {
      display: none;
    }

    @media (max-height: 460px) {
      .sc-rail {
        top: calc(56px + env(safe-area-inset-top, 0px));
        max-height: calc(100dvh - 122px);
      }
    }

    @media (min-width: 768px) {
      .sc-rail {
        top: 72px;
        left: 12px;
        padding: 6px;
        border-radius: 18px;
        max-height: calc(100dvh - 172px);
      }
    }

    .sc-tool {
      width: 44px;
      height: 40px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--v4-text-secondary);
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      cursor: pointer;
      padding: 0;
      font-family: var(--font-family-ui);
      transition: background-color var(--duration-fast) var(--ease-v4-out),
                  border-color var(--duration-fast) var(--ease-v4-out),
                  color var(--duration-fast) var(--ease-v4-out);
    }

    @media (min-width: 768px) {
      .sc-tool {
        width: 44px;
        height: 44px;
      }
    }

    .sc-tool:hover {
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
    }

    .sc-tool--active {
      background: var(--glass-accent-soft, rgba(225, 29, 72, 0.14));
      border-color: var(--glass-accent-rim, rgba(225, 29, 72, 0.42));
      color: var(--v4-text-primary);
      box-shadow: inset 0 1px 0 var(--glass-rim-specular);
    }

    .sc-tool--pin-active {
      background: rgba(217, 119, 6, 0.16);
      border-color: rgba(217, 119, 6, 0.48);
      color: var(--v4-text-primary);
    }

    .sc-tool__tag {
      font-size: 9.5px;
      font-weight: 600;
      line-height: 1;
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }

    .sc-rail-sep {
      width: 24px;
      height: 1px;
      background: var(--glass-rim-outer);
      margin: 2px 0;
      flex-shrink: 0;
    }

    /* ------------------------------------------------------------------
       3. COLLAPSIBLE RIGHT DETAIL DRAWER (Closed by Default)
       ------------------------------------------------------------------ */
    .sc-drawer {
      pointer-events: auto;
      position: absolute;
      left: calc(8px + env(safe-area-inset-left, 0px));
      right: calc(8px + env(safe-area-inset-right, 0px));
      bottom: calc(92px + env(safe-area-inset-bottom, 0px));
      max-height: 48dvh;
      border-radius: 18px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    @media (min-width: 768px) {
      .sc-drawer {
        top: 72px;
        right: 12px;
        left: auto;
        bottom: 92px;
        width: 304px;
        max-height: none;
        border-radius: var(--glass-radius-panel);
      }
    }

    .sc-drawer__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--glass-rim-outer);
      flex-shrink: 0;
    }

    .sc-drawer__title {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--v4-text-primary);
    }

    .sc-drawer__body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-section__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .sc-section__label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--v4-text-secondary);
    }

    .sc-card {
      padding: 10px;
      border-radius: 12px;
      background: var(--glass-recessed-bg);
      border: 1px solid var(--glass-rim-outer);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-handle-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .sc-handle-name {
      font-size: 13px;
      font-weight: 600;
      color: var(--v4-text-primary);
    }

    .sc-mono-readout {
      font-family: var(--font-family-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-secondary);
    }

    .sc-chip-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 5px;
    }

    .sc-chip-grid--4 {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .sc-chip-grid--2 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .sc-chip {
      height: 32px;
      padding: 0 8px;
      border-radius: 9px;
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: background-color var(--duration-fast) var(--ease-v4-out),
                  border-color var(--duration-fast) var(--ease-v4-out);
    }

    .sc-chip:hover {
      background: var(--glass-interactive-hover);
      border-color: var(--glass-rim-strong);
    }

    .sc-chip--active {
      background: var(--glass-accent-soft, rgba(225, 29, 72, 0.14));
      border-color: var(--glass-accent-rim, rgba(225, 29, 72, 0.45));
      color: var(--v4-text-primary);
    }

    .sc-chip--pinned {
      background: rgba(217, 119, 6, 0.15);
      border-color: rgba(217, 119, 6, 0.46);
    }

    .sc-slider-row {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-slider-row__top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      color: var(--v4-text-secondary);
    }

    .sc-range {
      width: 100%;
      accent-color: var(--v4-text-link);
      cursor: pointer;
      height: 18px;
    }

    .sc-bone-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 220px;
      overflow-y: auto;
      padding-right: 2px;
    }

    .sc-bone-card {
      padding: 8px;
      border-radius: 10px;
      background: var(--glass-recessed-bg);
      border: 1px solid var(--glass-rim-outer);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .sc-bone-axis {
      display: grid;
      grid-template-columns: 16px 1fr 38px;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    /* ------------------------------------------------------------------
       4. BOTTOM KEYFRAME DOPE-SHEET BAR
       ------------------------------------------------------------------ */
    .sc-bottom {
      pointer-events: auto;
      position: absolute;
      left: calc(8px + env(safe-area-inset-left, 0px));
      right: calc(8px + env(safe-area-inset-right, 0px));
      bottom: calc(8px + env(safe-area-inset-bottom, 0px));
      padding: 8px 10px;
      border-radius: 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    @media (max-height: 460px) {
      .sc-bottom {
        height: 50px;
        padding: 0 10px;
        border-radius: 14px;
        flex-direction: row;
        align-items: center;
        gap: 8px;
      }
    }

    @media (min-width: 768px) {
      .sc-bottom {
        left: 12px;
        right: 12px;
        bottom: 12px;
        height: 64px;
        padding: 0 12px;
        border-radius: var(--glass-radius-bar);
        flex-direction: row;
        align-items: center;
        gap: 12px;
      }
    }

    .sc-bottom__transport {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .sc-time {
      font-family: var(--font-family-mono);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-primary);
      white-space: nowrap;
      min-width: 84px;
    }

    .sc-track-wrap {
      position: relative;
      flex: 1 1 auto;
      min-width: 120px;
      height: 36px;
      display: flex;
      align-items: center;
    }

    .sc-track-rail {
      position: relative;
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: var(--glass-recessed-strong);
      border: 1px solid var(--glass-rim-outer);
      cursor: pointer;
    }

    .sc-track-fill {
      position: absolute;
      top: -1px;
      left: -1px;
      bottom: -1px;
      border-radius: 999px;
      background: var(--v4-text-link);
      pointer-events: none;
    }

    .sc-track-input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: pointer;
      margin: 0;
      z-index: 2;
    }

    .sc-kf-diamond {
      position: absolute;
      top: 50%;
      width: 12px;
      height: 12px;
      margin-left: -6px;
      margin-top: -6px;
      transform: rotate(45deg);
      border-radius: 2px;
      border: 1.5px solid var(--v4-bg-surface);
      background: #e11d48;
      cursor: pointer;
      z-index: 4;
      padding: 0;
      transition: transform var(--duration-fast) var(--ease-v4-out);
    }

    .sc-kf-diamond:hover,
    .sc-kf-diamond--active {
      transform: rotate(45deg) scale(1.25);
      box-shadow: 0 0 0 2px rgba(225, 29, 72, 0.32);
    }

    .sc-bottom__actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
    }

    .sc-select {
      height: 34px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      outline: none;
    }

    .sc-select option {
      background: var(--v4-bg-surface);
      color: var(--v4-text-primary);
    }

    .sc-hint-toast {
      pointer-events: none;
      position: absolute;
      left: 50%;
      bottom: calc(88px + env(safe-area-inset-bottom, 0px));
      transform: translateX(-50%);
      padding: 6px 12px;
      border-radius: var(--radius-pill);
      font-size: 12px;
      font-weight: 500;
      color: var(--v4-text-primary);
      white-space: nowrap;
      max-width: calc(100vw - 32px);
      overflow: hidden;
      text-overflow: ellipsis;
    }

    @media (min-width: 768px) {
      .sc-hint-toast {
        bottom: 86px;
      }
    }
  `,
  template: `
    @if (sculpt().active) {
      <!-- 1. TOP STUDIO BAR -->
      <header class="sc-top ais-glass-shell" role="banner" aria-label="Sculpt Studio controls">
        <div class="sc-top__left">
          <button
            type="button"
            class="sc-exit-btn"
            aria-label="Exit Sculpt Studio"
            matTooltip="Exit Sculpt Studio (Esc)"
            matTooltipPosition="below"
            (click)="workbench.closeSculpt()"
          >
            <span class="material-symbols-outlined icon-sm">arrow_back</span>
            <span>Exit</span>
          </button>

          <div class="sc-title-wrap">
            <h1 class="sc-title">Sculpt Studio</h1>
            @if (sculpt().clipName; as clipName) {
              <span class="sc-clip-name">· {{ clipName }}</span>
            }
          </div>

          @if (sculpt().aids.showCom && sculpt().com; as com) {
            <span
              class="sc-com-pill"
              [class.sc-com-pill--warn]="!com.inSupport"
              matTooltip="Live Center-of-Mass balance over foot support"
              matTooltipPosition="below"
            >
              <span class="sc-com-pill__dot" aria-hidden="true"></span>
              <span>{{ com.inSupport ? 'Balanced' : 'Off-balance' }}</span>
            </span>
          }
        </div>

        <div class="sc-top__right">
          <button
            type="button"
            class="ais-icon-btn"
            [disabled]="!sculpt().canUndo"
            aria-label="Undo pose edit"
            matTooltip="Undo (Ctrl+Z)"
            matTooltipPosition="below"
            (click)="workbench.sculptUndo()"
          >
            <span class="material-symbols-outlined icon-md">undo</span>
          </button>

          <button
            type="button"
            class="ais-icon-btn"
            [disabled]="!sculpt().canRedo"
            aria-label="Redo pose edit"
            matTooltip="Redo (Ctrl+Shift+Z)"
            matTooltipPosition="below"
            (click)="workbench.sculptRedo()"
          >
            <span class="material-symbols-outlined icon-md">redo</span>
          </button>

          <button
            type="button"
            class="ais-icon-btn"
            aria-label="Reset current pose to frame"
            matTooltip="Reset pose to frame"
            matTooltipPosition="below"
            (click)="workbench.sculptReset()"
          >
            <span class="material-symbols-outlined icon-md">restart_alt</span>
          </button>

          <span class="sc-divider" aria-hidden="true"></span>

          <button
            type="button"
            class="ais-btn ais-btn--sm"
            [class.ais-btn--accent]="detailOpen()"
            [class.ais-btn--tonal]="!detailOpen()"
            [attr.aria-expanded]="detailOpen()"
            matTooltip="Open poses, pins, hands & bone sliders"
            matTooltipPosition="below"
            (click)="toggleDetail()"
          >
            <span class="material-symbols-outlined icon-sm">tune</span>
            <span class="sc-btn-label-desktop">Detail</span>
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
            class="ais-btn ais-btn--sm ais-btn--primary"
            matTooltip="Export sculpted animation as .vrma"
            matTooltipPosition="below"
            (click)="exportVrma()"
          >
            <span class="material-symbols-outlined icon-sm">download</span>
            <span class="sc-btn-label-desktop">Export .vrma</span>
          </button>
        </div>
      </header>

      <!-- 2. LEFT FLOATING TOOL CAPSULE -->
      <nav
        class="sc-rail ais-glass-shell"
        role="toolbar"
        aria-orientation="vertical"
        aria-label="Sculpt Studio rig tools"
      >
        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().mode === 'ik'"
          aria-label="Toggle Full-Body IK or FK Bone mode"
          [matTooltip]="sculpt().mode === 'ik' ? 'Full-Body IK (click for FK Bones)' : 'FK Bone Rotate (click for Full-Body IK)'"
          matTooltipPosition="right"
          (click)="toggleMode()"
        >
          <span class="material-symbols-outlined icon-sm">
            {{ sculpt().mode === 'ik' ? 'accessibility_new' : 'hub' }}
          </span>
          <span class="sc-tool__tag">{{ sculpt().mode.toUpperCase() }}</span>
        </button>

        @if (sculpt().mode === 'ik') {
          <button
            type="button"
            class="sc-tool"
            [class.sc-tool--active]="sculpt().gizmoMode === 'translate'"
            aria-label="Move effector (G)"
            matTooltip="Move effector (G)"
            matTooltipPosition="right"
            (click)="setGizmoMode('translate')"
          >
            <span class="material-symbols-outlined icon-sm">open_with</span>
            <span class="sc-tool__tag">Move</span>
          </button>

          <button
            type="button"
            class="sc-tool"
            [class.sc-tool--active]="sculpt().gizmoMode === 'rotate'"
            aria-label="Rotate effector (R)"
            matTooltip="Rotate effector (R)"
            matTooltipPosition="right"
            (click)="setGizmoMode('rotate')"
          >
            <span class="material-symbols-outlined icon-sm">360</span>
            <span class="sc-tool__tag">Rot</span>
          </button>

          <button
            type="button"
            class="sc-tool"
            [class.sc-tool--active]="sculpt().gizmoSpace === 'local'"
            aria-label="Toggle World or Local gizmo space"
            [matTooltip]="'Gizmo space: ' + sculpt().gizmoSpace"
            matTooltipPosition="right"
            (click)="toggleGizmoSpace()"
          >
            <span class="material-symbols-outlined icon-sm">public</span>
            <span class="sc-tool__tag">{{ sculpt().gizmoSpace === 'world' ? 'Wld' : 'Loc' }}</span>
          </button>
        }

        <span class="sc-rail-sep" aria-hidden="true"></span>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--pin-active]="isSelectedHandlePinned()"
          [disabled]="!selectedEffectorId()"
          aria-label="Pin selected effector (P)"
          matTooltip="Pin / unpin selected handle (P)"
          matTooltipPosition="right"
          (click)="toggleSelectedPin()"
        >
          <span class="material-symbols-outlined icon-sm">push_pin</span>
          <span class="sc-tool__tag">Pin</span>
        </button>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().aids.floorLock"
          aria-label="Toggle floor lock"
          matTooltip="Lock feet to floor y=0"
          matTooltipPosition="right"
          (click)="toggleAid('floorLock')"
        >
          <span class="material-symbols-outlined icon-sm">vertical_align_bottom</span>
          <span class="sc-tool__tag">Floor</span>
        </button>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().aids.showCom"
          aria-label="Toggle Center of Mass indicator"
          matTooltip="Show Center-of-Mass balance"
          matTooltipPosition="right"
          (click)="toggleAid('showCom')"
        >
          <span class="material-symbols-outlined icon-sm">balance</span>
          <span class="sc-tool__tag">CoM</span>
        </button>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().aids.symmetry"
          aria-label="Toggle live L/R symmetry (M)"
          matTooltip="Live L↔R symmetry (M)"
          matTooltipPosition="right"
          (click)="toggleAid('symmetry')"
        >
          <span class="material-symbols-outlined icon-sm">flip</span>
          <span class="sc-tool__tag">Sym</span>
        </button>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().aids.showTrail"
          aria-label="Toggle 3D motion arc trail"
          matTooltip="Show 3D motion arc trail"
          matTooltipPosition="right"
          (click)="toggleAid('showTrail')"
        >
          <span class="material-symbols-outlined icon-sm">timeline</span>
          <span class="sc-tool__tag">Arc</span>
        </button>

        <button
          type="button"
          class="sc-tool"
          [class.sc-tool--active]="sculpt().aids.showGhost"
          aria-label="Toggle onion-skin ghost poses"
          matTooltip="Show prev/next keyframe ghosts"
          matTooltipPosition="right"
          (click)="toggleAid('showGhost')"
        >
          <span class="material-symbols-outlined icon-sm">filter_none</span>
          <span class="sc-tool__tag">Ghost</span>
        </button>
      </nav>

      <!-- 3. ON-DEMAND COLLAPSIBLE RIGHT DETAIL DRAWER (Closed by Default) -->
      @if (detailOpen()) {
        <aside
          class="sc-drawer ais-glass-shell ais-enter-panel"
          aria-label="Sculpt Studio detail controls"
        >
          <div class="sc-drawer__head">
            <span class="sc-drawer__title">Studio Controls</span>
            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              aria-label="Close detail drawer"
              (click)="toggleDetail()"
            >
              <span class="material-symbols-outlined icon-sm">close</span>
            </button>
          </div>

          <div class="sc-drawer__body">
            <!-- Selected Handle Card -->
            <div class="sc-card">
              <div class="sc-handle-meta">
                <span class="sc-handle-name">{{ selectedHandleLabel() }}</span>
                <span class="sc-mono-readout">
                  Hips ΔY {{ formatCm(sculpt().hipsDelta[1]) }}
                </span>
              </div>
              <div class="sc-chip-grid sc-chip-grid--2">
                <button
                  type="button"
                  class="sc-chip"
                  (click)="workbench.sculptMirror('leftToRight')"
                >
                  Mirror L → R
                </button>
                <button
                  type="button"
                  class="sc-chip"
                  (click)="workbench.sculptMirror('rightToLeft')"
                >
                  Mirror R → L
                </button>
              </div>
            </div>

            <!-- Full-Body Pose Starters -->
            <section class="sc-section">
              <div class="sc-section__head">
                <span class="sc-section__label">Pose Starters</span>
              </div>
              <div class="sc-chip-grid">
                @for (item of starters; track item.id) {
                  <button
                    type="button"
                    class="sc-chip"
                    (click)="applyStarter(item.id)"
                  >
                    {{ item.label }}
                  </button>
                }
              </div>
            </section>

            <!-- Scene Object Magnetic Pose Helpers -->
            @if (sceneSnapActions().length > 0) {
              <section class="sc-section">
                <div class="sc-section__head">
                  <span class="sc-section__label">Snap to Scene</span>
                </div>
                <div class="sc-chip-grid sc-chip-grid--2">
                  @for (act of sceneSnapActions(); track act.id) {
                    <button
                      type="button"
                      class="sc-chip"
                      [title]="act.label"
                      (click)="runSceneSnap(act)"
                    >
                      {{ act.label }}
                    </button>
                  }
                </div>
              </section>
            }

            <!-- PBIK Rig & Pin Matrix -->
            <section class="sc-section">
              <div class="sc-section__head">
                <span class="sc-section__label">Full-Body IK & Pins</span>
                <button
                  type="button"
                  class="sc-chip"
                  [class.sc-chip--active]="sculpt().aids.autoBalance"
                  style="height: 24px; font-size: 10.5px; padding: 0 7px"
                  (click)="toggleAid('autoBalance')"
                >
                  Auto-Balance
                </button>
              </div>

              <div class="sc-slider-row">
                <div class="sc-slider-row__top">
                  <span>Full-Body Follow</span>
                  <span class="sc-mono-readout">
                    {{ Math.round((1 - sculpt().aids.chainStiffness) * 100) }}%
                  </span>
                </div>
                <input
                  type="range"
                  class="sc-range"
                  min="0"
                  max="1"
                  step="0.02"
                  [value]="1 - sculpt().aids.chainStiffness"
                  (input)="onFollowChange($event)"
                />
              </div>

              <div class="sc-chip-grid">
                @for (eff of effectorIds; track eff) {
                  <button
                    type="button"
                    class="sc-chip"
                    [class.sc-chip--pinned]="sculpt().pins[eff]"
                    [class.sc-chip--active]="sculpt().selectedHandle === eff && !sculpt().pins[eff]"
                    (click)="togglePin(eff)"
                    [title]="'Toggle pin on ' + handleLabel(eff)"
                  >
                    {{ shortHandleLabel(eff) }}
                  </button>
                }
              </div>
            </section>

            <!-- Hand / Finger Presets -->
            <section class="sc-section">
              <div class="sc-section__head">
                <span class="sc-section__label">Fingers</span>
                <div class="ais-row" style="gap: 4px">
                  @for (side of handSides; track side) {
                    <button
                      type="button"
                      class="sc-chip"
                      [class.sc-chip--active]="handSide() === side"
                      style="height: 22px; padding: 0 6px; font-size: 10.5px"
                      (click)="handSide.set(side)"
                    >
                      {{ side === 'both' ? 'Both' : side === 'left' ? 'L' : 'R' }}
                    </button>
                  }
                </div>
              </div>
              <div class="sc-chip-grid sc-chip-grid--4">
                @for (hp of handPresets; track hp.id) {
                  <button
                    type="button"
                    class="sc-chip"
                    (click)="applyHandPreset(hp.id)"
                  >
                    {{ hp.label }}
                  </button>
                }
              </div>
            </section>

            <!-- Precision FK Bone Sliders -->
            <section class="sc-section">
              <div class="sc-section__head">
                <span class="sc-section__label">Precision Bones</span>
              </div>
              <div class="sc-chip-grid sc-chip-grid--3" style="grid-template-columns: repeat(5, minmax(0, 1fr))">
                @for (grp of fkGroupTabs; track grp.id) {
                  <button
                    type="button"
                    class="sc-chip"
                    [class.sc-chip--active]="activeFkGroup() === grp.id"
                    style="height: 26px; font-size: 10.5px; padding: 0 4px"
                    (click)="activeFkGroup.set(grp.id)"
                  >
                    {{ grp.label }}
                  </button>
                }
              </div>
              <div class="sc-bone-list">
                @for (item of visibleFkBones(); track item.bone) {
                  <div class="sc-bone-card">
                    <div class="sc-handle-meta">
                      <span style="font-size: 11.5px; font-weight: 600">{{ item.label }}</span>
                      <button
                        type="button"
                        class="ais-icon-btn ais-icon-btn--sm"
                        aria-label="Reset bone"
                        title="Reset bone"
                        (click)="workbench.sculptReset([item.bone])"
                      >
                        <span class="material-symbols-outlined icon-sm">undo</span>
                      </button>
                    </div>
                    @for (axis of axes; track axis.idx) {
                      <div class="sc-bone-axis">
                        <span>{{ axis.label }}</span>
                        <input
                          type="range"
                          class="sc-range"
                          min="-135"
                          max="135"
                          step="1"
                          [value]="boneAngle(item.bone, axis.idx)"
                          (input)="onBoneAxisInput(item.bone, axis.idx, $event)"
                        />
                        <span class="sc-mono-readout" style="text-align: right">
                          {{ Math.round(boneAngle(item.bone, axis.idx)) }}°
                        </span>
                      </div>
                    }
                  </div>
                }
              </div>
            </section>
          </div>
        </aside>
      }

      <!-- Transient Status Toast -->
      @if (notice(); as msg) {
        <div class="sc-hint-toast ais-glass-elevated" role="status" aria-live="polite">
          {{ msg }}
        </div>
      }

      <!-- 4. BOTTOM KEYFRAME DOPE-SHEET BAR -->
      <footer class="sc-bottom ais-glass-shell" aria-label="Sculpt Studio keyframe timeline">
        <div class="sc-bottom__transport">
          <button
            type="button"
            class="ais-icon-btn"
            [attr.aria-label]="sculpt().playing ? 'Pause preview' : 'Play preview'"
            matTooltip="Play / Pause (Space)"
            matTooltipPosition="above"
            (click)="togglePlay()"
          >
            <span class="material-symbols-outlined icon-md">
              {{ sculpt().playing ? 'pause' : 'play_arrow' }}
            </span>
          </button>

          <span class="sc-time">
            {{ sculpt().timeSec.toFixed(2) }}s / {{ Math.max(sculpt().duration, 0.1).toFixed(2) }}s
          </span>
        </div>

        <div class="sc-track-wrap">
          <div class="sc-track-rail">
            <div class="sc-track-fill" [style.width.%]="playheadPct()"></div>

            @for (kf of sculpt().keyframes; track kf.id) {
              <button
                type="button"
                class="sc-kf-diamond"
                [class.sc-kf-diamond--active]="activeKeyframe()?.id === kf.id"
                [style.left.%]="keyframePct(kf)"
                [attr.aria-label]="'Jump to keyframe ' + (kf.label || kf.id)"
                [matTooltip]="(kf.label || 'Keyframe') + ' (' + kf.startSec.toFixed(2) + 's–' + kf.endSec.toFixed(2) + 's)'"
                matTooltipPosition="above"
                (click)="jumpToKeyframe(kf)"
              ></button>
            }

            <input
              type="range"
              class="sc-track-input"
              aria-label="Scrub animation time"
              min="0"
              [max]="Math.max(sculpt().duration, 0.1)"
              step="0.01"
              [value]="sculpt().timeSec"
              (input)="onScrubInput($event)"
            />
          </div>
        </div>

        <div class="sc-bottom__actions">
          <select
            class="sc-select"
            aria-label="Keyframe body mask"
            [value]="sculpt().mask"
            (change)="onMaskChange($event)"
          >
            @for (m of maskOptions; track m.id) {
              <option [value]="m.id">{{ m.label }}</option>
            }
          </select>

          @if (activeKeyframe(); as curKf) {
            <button
              type="button"
              class="ais-icon-btn"
              aria-label="Delete keyframe at playhead"
              matTooltip="Delete keyframe at playhead"
              matTooltipPosition="above"
              (click)="deleteKeyframe(curKf)"
            >
              <span class="material-symbols-outlined icon-sm">delete</span>
            </button>
          }

          <button
            type="button"
            class="ais-btn ais-btn--sm ais-btn--primary"
            matTooltip="Stamp current pose as keyframe (K)"
            matTooltipPosition="above"
            (click)="stampKey()"
          >
            <span class="material-symbols-outlined icon-sm">add_diamond</span>
            <span>{{ activeKeyframe() ? 'Update Key' : 'Key' }}</span>
          </button>
        </div>
      </footer>
    }
  `,
})
export class SculptStudioComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  protected readonly Math = Math;
  protected readonly starters = STUDIO_STARTERS;
  protected readonly handPresets = HAND_PRESET_ITEMS;
  protected readonly maskOptions = MASK_OPTIONS;
  protected readonly effectorIds = PBIK_EFFECTOR_IDS;
  protected readonly handSides = ['both', 'left', 'right'] as const;
  protected readonly fkGroupTabs: ReadonlyArray<{ id: FkGroupId; label: string }> = [
    { id: 'torso', label: 'Torso' },
    { id: 'arms', label: 'Arms' },
    { id: 'legs', label: 'Legs' },
    { id: 'leftHand', label: 'L Hand' },
    { id: 'rightHand', label: 'R Hand' },
  ];
  protected readonly axes = [
    { idx: 0 as const, label: 'X' },
    { idx: 1 as const, label: 'Y' },
    { idx: 2 as const, label: 'Z' },
  ];

  readonly sculpt = this.state.poseSculpt;
  readonly detailOpen = this.workbench.sculptDetailOpen;
  readonly handSide = signal<'both' | 'left' | 'right'>('both');
  readonly activeFkGroup = signal<FkGroupId>('torso');
  readonly notice = signal<string | null>(null);
  private noticeTimer: number | null = null;

  readonly selectedEffectorId = computed<PbikEffectorId | null>(() => {
    const h = this.sculpt().selectedHandle;
    if (!h) return null;
    return (PBIK_EFFECTOR_IDS as readonly string[]).includes(h) ? (h as PbikEffectorId) : null;
  });

  readonly isSelectedHandlePinned = computed(() => {
    const eff = this.selectedEffectorId();
    return eff ? Boolean(this.sculpt().pins[eff]) : false;
  });

  readonly selectedHandleLabel = computed(() => {
    const s = this.sculpt();
    if (s.mode === 'fk') {
      return s.selectedBone ? `FK · ${s.selectedBone}` : 'Select a bone';
    }
    return s.selectedHandle ? HANDLE_LABELS[s.selectedHandle] : 'Drag any handle on avatar';
  });

  readonly playheadPct = computed(() => {
    const dur = Math.max(this.sculpt().duration, 0.01);
    return Math.min(100, Math.max(0, (this.sculpt().timeSec / dur) * 100));
  });

  readonly activeKeyframe = computed<PoseSculptKeyframeSummary | null>(() => {
    const s = this.sculpt();
    const t = s.timeSec;
    for (const kf of s.keyframes) {
      const mid = (kf.startSec + kf.endSec) * 0.5;
      if (Math.abs(t - mid) <= 0.06 || (t >= kf.startSec && t <= kf.endSec)) {
        return kf;
      }
    }
    return null;
  });

  readonly visibleFkBones = computed(() => {
    const present = new Set(this.sculpt().presentBones);
    const list = FK_BONE_GROUPS[this.activeFkGroup()];
    return list.filter((item) => present.size === 0 || present.has(item.bone));
  });

  readonly sceneSnapActions = computed(() => {
    const actions: Array<{
      id: string;
      objectId: string;
      mode: 'sit' | 'stand' | 'reach';
      label: string;
    }> = [];
    for (const obj of this.state.sceneObjects().objects) {
      if (!obj.visible || obj.anchors.length === 0) continue;
      if (obj.anchors.some((a) => a.kind === 'seat')) {
        actions.push({ id: `${obj.id}:sit`, objectId: obj.id, mode: 'sit', label: `Sit · ${obj.name}` });
      }
      if (obj.anchors.some((a) => a.kind === 'step' || a.kind === 'surface')) {
        actions.push({ id: `${obj.id}:stand`, objectId: obj.id, mode: 'stand', label: `Stand · ${obj.name}` });
      }
      if (obj.anchors.some((a) => a.kind === 'grip')) {
        actions.push({ id: `${obj.id}:reach`, objectId: obj.id, mode: 'reach', label: `Reach · ${obj.name}` });
      }
      if (actions.length >= 8) break;
    }
    return actions;
  });

  runSceneSnap(act: { objectId: string; mode: 'sit' | 'stand' | 'reach'; label: string }): void {
    void this.workbench.sculptSnapToObject(act.objectId, act.mode, 'rightHand');
    this.flashNotice(`Snapped: ${act.label}`);
  }

  constructor() {
    effect(() => {
      if (!this.sculpt().active) {
        this.detailOpen.set(false);
      }
    });
  }

  private flashNotice(text: string): void {
    this.notice.set(text);
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
    }
    this.noticeTimer = window.setTimeout(() => {
      this.notice.set(null);
      this.noticeTimer = null;
    }, 1800);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (!this.sculpt().active) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        this.workbench.sculptRedo();
      } else {
        this.workbench.sculptUndo();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && key === 'y') {
      e.preventDefault();
      this.workbench.sculptRedo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (key === 'g') {
      e.preventDefault();
      this.setGizmoMode('translate');
    } else if (key === 'r') {
      e.preventDefault();
      this.setGizmoMode('rotate');
    } else if (key === 'p') {
      e.preventDefault();
      this.toggleSelectedPin();
    } else if (key === 'k') {
      e.preventDefault();
      this.stampKey();
    } else if (key === 'm') {
      e.preventDefault();
      this.toggleAid('symmetry');
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.togglePlay();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (this.detailOpen()) {
        this.detailOpen.set(false);
      } else if (this.sculpt().selectedHandle) {
        this.workbench.sculptConfig({ selectedHandle: null });
      } else {
        this.workbench.closeSculpt();
      }
    }
  }

  toggleDetail(): void {
    this.detailOpen.update((v) => !v);
  }

  toggleTheme(): void {
    useBenchStore.getState().toggleTheme();
  }

  toggleMode(): void {
    const next = this.sculpt().mode === 'ik' ? 'fk' : 'ik';
    this.workbench.sculptConfig({ mode: next });
  }

  setGizmoMode(mode: 'translate' | 'rotate'): void {
    this.workbench.sculptConfig({ gizmoMode: mode });
  }

  toggleGizmoSpace(): void {
    const next = this.sculpt().gizmoSpace === 'world' ? 'local' : 'world';
    this.workbench.sculptConfig({ gizmoSpace: next });
  }

  toggleSelectedPin(): void {
    const eff = this.selectedEffectorId();
    if (!eff) return;
    this.togglePin(eff);
  }

  togglePin(eff: PbikEffectorId): void {
    const next = !this.sculpt().pins[eff];
    this.workbench.sculptConfig({ pins: { [eff]: next }, selectedHandle: eff });
    this.flashNotice(`${HANDLE_LABELS[eff]} ${next ? 'pinned' : 'unpinned'}`);
  }

  toggleAid(
    key: 'floorLock' | 'showCom' | 'autoBalance' | 'symmetry' | 'showTrail' | 'showGhost',
  ): void {
    const cur = this.sculpt().aids[key];
    this.workbench.sculptConfig({ aids: { [key]: !cur } });
  }

  onFollowChange(e: Event): void {
    const val = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(val)) return;
    this.workbench.sculptConfig({ aids: { chainStiffness: Math.max(0, Math.min(1, 1 - val)) } });
  }

  applyStarter(id: PoseSculptPresetId): void {
    this.workbench.sculptSetBones({ sculptPreset: id });
    const item = STUDIO_STARTERS.find((s) => s.id === id);
    if (item) this.flashNotice(`Applied ${item.label} pose`);
  }

  applyHandPreset(preset: ActiveHandPresetId): void {
    this.workbench.sculptSetBones({
      handPreset: { hand: this.handSide(), preset, strength: 0.92 },
    });
  }

  boneAngle(bone: VrmHumanBoneName, axis: 0 | 1 | 2): number {
    return this.sculpt().bones[bone]?.[axis] ?? 0;
  }

  onBoneAxisInput(bone: VrmHumanBoneName, axis: 0 | 1 | 2, e: Event): void {
    const val = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(val)) return;
    const cur = this.sculpt().bones[bone] ?? [0, 0, 0];
    const next: [number, number, number] = [cur[0], cur[1], cur[2]];
    next[axis] = val;
    this.workbench.sculptSetBones({ bones: { [bone]: next } });
  }

  togglePlay(): void {
    if (this.sculpt().playing) {
      this.workbench.pauseAnimation();
      const t = this.state.animation().timeSec;
      this.workbench.sculptConfig({ timeSec: t });
    } else {
      const clipId = this.sculpt().clipId ?? undefined;
      this.workbench.playAnimation(clipId);
    }
  }

  onScrubInput(e: Event): void {
    const t = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(t)) return;
    this.workbench.sculptConfig({ timeSec: t });
  }

  onMaskChange(e: Event): void {
    const mask = (e.target as HTMLSelectElement).value as PoseKeyframeMask;
    this.workbench.sculptConfig({ mask });
  }

  keyframePct(kf: PoseSculptKeyframeSummary): number {
    const dur = Math.max(this.sculpt().duration, 0.01);
    const mid = (kf.startSec + kf.endSec) * 0.5;
    return Math.min(100, Math.max(0, (mid / dur) * 100));
  }

  jumpToKeyframe(kf: PoseSculptKeyframeSummary): void {
    const mid = (kf.startSec + kf.endSec) * 0.5;
    this.workbench.sculptConfig({ timeSec: mid, mask: kf.mask });
  }

  deleteKeyframe(kf: PoseSculptKeyframeSummary): void {
    this.workbench.sculptDeleteKeyframe(kf.id);
    this.flashNotice('Keyframe removed');
  }

  stampKey(): void {
    const s = this.sculpt();
    const dur = Math.max(s.duration, 0.2);
    const t = s.timeSec;
    const existing = this.activeKeyframe();
    const halfWin = Math.min(0.28, dur * 0.18);
    const startSec = existing ? existing.startSec : Math.max(0, Number((t - halfWin).toFixed(3)));
    const endSec = existing
      ? existing.endSec
      : Math.min(dur, Math.max(startSec + 0.1, Number((t + halfWin).toFixed(3))));
    const maxFade = Math.min(0.16, (endSec - startSec) * 0.4);
    const fadeInSec =
      startSec <= 0.005 ? 0 : Math.min(maxFade, Math.max(0, Number((t - startSec).toFixed(3))));
    const fadeOutSec =
      endSec >= dur - 0.005 ? 0 : Math.min(maxFade, Math.max(0, Number((endSec - t).toFixed(3))));

    this.workbench.sculptStamp({
      ...(existing ? { id: existing.id } : {}),
      startSec,
      endSec,
      fadeInSec: Number(fadeInSec.toFixed(3)),
      fadeOutSec: Number(fadeOutSec.toFixed(3)),
      mask: s.mask,
      label: existing?.label ?? `Key @ ${t.toFixed(2)}s`,
      exitAfterStamp: false,
    });
    this.flashNotice(existing ? `Updated keyframe @ ${t.toFixed(2)}s` : `Stamped keyframe @ ${t.toFixed(2)}s`);
  }

  exportVrma(): void {
    const clipId = this.sculpt().clipId;
    if (!clipId) return;
    void this.workbench.exportVrma(clipId);
    this.flashNotice('Exported .vrma clip');
  }

  handleLabel(id: PbikEffectorId): string {
    return HANDLE_LABELS[id];
  }

  shortHandleLabel(id: PbikEffectorId): string {
    switch (id) {
      case 'hips':
        return 'Pelvis';
      case 'chest':
        return 'Chest';
      case 'head':
        return 'Head';
      case 'leftHand':
        return 'L Hand';
      case 'rightHand':
        return 'R Hand';
      case 'leftFoot':
        return 'L Foot';
      case 'rightFoot':
        return 'R Foot';
    }
  }

  formatCm(meters: number): string {
    const cm = Math.round(meters * 100);
    return `${cm >= 0 ? '+' : ''}${cm} cm`;
  }
}
