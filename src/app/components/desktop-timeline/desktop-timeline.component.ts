import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2] as const;

@Component({
  selector: 'app-desktop-timeline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (activeClip(); as clip) {
      <section aria-label="Animation timeline" class="ais-timeline ais-glass-shell">
        <div class="ais-timeline__transport">
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Previous frame"
            title="Previous frame (←)"
            (click)="workbench.stepAnimation(-1)"
          >
            <span class="material-symbols-outlined icon-sm">skip_previous</span>
          </button>

          <button
            type="button"
            class="ais-timeline__play-btn"
            [attr.aria-label]="anim().playing ? 'Pause' : 'Play'"
            [title]="anim().playing ? 'Pause (Space)' : 'Play (Space)'"
            (click)="anim().playing ? workbench.pauseAnimation() : workbench.playAnimation()"
          >
            <span class="material-symbols-outlined icon-md filled">
              {{ anim().playing ? 'pause' : 'play_arrow' }}
            </span>
          </button>

          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Next frame"
            title="Next frame (→)"
            (click)="workbench.stepAnimation(1)"
          >
            <span class="material-symbols-outlined icon-sm">skip_next</span>
          </button>

          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Stop"
            title="Stop (S)"
            (click)="workbench.stopAnimation()"
          >
            <span class="material-symbols-outlined icon-sm">stop</span>
          </button>

          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            [class.ais-icon-btn--active]="anim().loop"
            aria-label="Toggle loop"
            title="Loop (L)"
            (click)="workbench.configureAnimation({ loop: !anim().loop })"
          >
            <span class="material-symbols-outlined icon-sm">repeat</span>
          </button>
        </div>

        <span class="ais-timeline__name truncate" [title]="clip.name">{{ clip.name }}</span>

        <div class="ais-timeline__scrubber">
          <input
            type="range"
            class="ais-range"
            aria-label="Scrub animation timeline"
            [min]="0"
            [max]="maxTime()"
            [step]="0.01"
            [value]="clampedTime()"
            (input)="workbench.scrubAnimation(toNum($any($event.target).value))"
          />
          <span class="ais-timeline__time mono">
            {{ formatTime(anim().timeSec) }} / {{ formatTime(anim().duration) }}
          </span>
        </div>

        <div class="ais-segmented ais-timeline__speeds" aria-label="Playback speed">
          @for (spd of speeds; track spd) {
            <button
              type="button"
              class="ais-segmented__btn ais-timeline__spd-btn mono"
              [class.ais-segmented__btn--active]="isSpeedActive(spd)"
              (click)="workbench.configureAnimation({ speed: spd })"
            >
              {{ spd }}×
            </button>
          }
        </div>

        <button
          type="button"
          class="ais-btn ais-btn--sm ais-btn--tonal ais-timeline__spd-compact mono"
          title="Cycle playback speed"
          (click)="cycleSpeed()"
        >
          {{ anim().speed }}×
        </button>

        <button
          type="button"
          class="ais-btn ais-btn--sm ais-timeline__ref-btn"
          [class.ais-btn--accent]="refMedia()?.visible"
          [class.ais-btn--tonal]="!refMedia()?.visible"
          [title]="refMedia() ? (refMedia()!.visible ? 'Hide reference media' : 'Show reference media') : 'Attach reference video or image'"
          (click)="refMedia() ? workbench.toggleReferenceVisible() : workbench.openReferencePicker()"
        >
          <span class="material-symbols-outlined icon-sm">movie</span>
          <span class="ais-timeline__ref-label">Ref</span>
        </button>
      </section>
    }
  `,
  styles: [
    `
      :host {
        display: contents;
      }

      .ais-timeline {
        position: absolute;
        bottom: 12px;
        left: 12px;
        right: var(--stage-right-inset, 12px);
        display: none;
        align-items: center;
        gap: 10px;
        height: 48px;
        padding: 0 12px;
        border-radius: var(--glass-radius-bar);
        overflow: hidden;
        container-type: inline-size;
        z-index: var(--z-sticky);
      }

      @media (min-width: 768px) {
        .ais-timeline {
          display: flex;
        }
      }

      .ais-timeline__transport {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
      }

      .ais-timeline__play-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 50%;
        background: var(--glass-accent-solid);
        color: var(--glass-accent-on-solid);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 1px 4px rgba(0, 0, 0, 0.16);
        cursor: pointer;
        margin: 0 2px;
        transition: filter var(--duration-fast) var(--ease-v4-out),
                    transform var(--duration-fast) var(--ease-v4-out);
      }
      .ais-timeline__play-btn:hover {
        filter: brightness(1.08);
      }
      .ais-timeline__play-btn:focus-visible {
        outline: 2px solid var(--v4-composer-focus-ring);
        outline-offset: 2px;
      }

      .ais-timeline__name {
        max-width: 140px;
        font-size: 12px;
        font-weight: 500;
        color: var(--v4-text-secondary);
        flex-shrink: 0;
      }

      .ais-timeline__scrubber {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: 1 1 auto;
        min-width: 72px;
      }

      .ais-timeline__time {
        font-size: 11px;
        color: var(--v4-text-secondary);
        white-space: nowrap;
        flex-shrink: 0;
      }

      .ais-timeline__speeds {
        flex-shrink: 0;
      }

      .ais-timeline__spd-btn {
        min-height: 24px;
        padding: 0 7px;
        font-size: 11px;
      }

      .ais-timeline__spd-compact {
        display: none;
        flex-shrink: 0;
      }

      .ais-timeline__ref-btn {
        flex-shrink: 0;
      }

      @container (max-width: 780px) {
        .ais-timeline__name {
          display: none;
        }
      }

      @container (max-width: 620px) {
        .ais-timeline__speeds {
          display: none;
        }
        .ais-timeline__spd-compact {
          display: inline-flex;
        }
      }

      @container (max-width: 480px) {
        .ais-timeline {
          gap: 6px;
          padding: 0 8px;
        }
        .ais-timeline__ref-label {
          display: none;
        }
        .ais-timeline__ref-btn {
          padding: 0 8px;
        }
      }
    `,
  ],
})
export class DesktopTimelineComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  readonly speeds = SPEED_OPTIONS;
  readonly anim = this.state.animation;
  readonly refMedia = this.state.referenceMedia;

  readonly activeClip = computed(() => {
    if (!this.state.model()) return null;
    const a = this.anim();
    if (!a.activeClipId) return null;
    return a.clips.find((c) => c.id === a.activeClipId) ?? null;
  });

  readonly maxTime = computed(() => Math.max(this.anim().duration, 0.01));
  readonly clampedTime = computed(() =>
    Math.min(Math.max(0, this.anim().timeSec), this.maxTime()),
  );

  isSpeedActive(spd: number): boolean {
    return Math.abs(this.anim().speed - spd) < 0.01;
  }

  cycleSpeed(): void {
    const idx = this.speeds.findIndex((s) => this.isSpeedActive(s));
    const next = this.speeds[(idx + 1) % this.speeds.length];
    this.workbench.configureAnimation({ speed: next });
  }

  toNum(v: string): number {
    return Number(v) || 0;
  }

  formatTime(sec: number): string {
    const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const m = Math.floor(safe / 60);
    const s = safe - m * 60;
    return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(2)}s`;
  }
}
