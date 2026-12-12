import { Image as ImageIcon, Pause, Play, Repeat, SkipBack, SkipForward, Square } from 'lucide-react';
import { useBenchStore } from '../core';

interface DesktopTimelineProps {
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onScrub: (timeSec: number) => void;
  onStep: (frames: number) => void;
  onConfigure: (opts: { speed?: number; loop?: boolean }) => void;
  onOpenReferencePicker: () => void;
  onToggleReferenceVisible: () => void;
}

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2] as const;

function formatSeconds(sec: number): string {
  return `${sec.toFixed(2)}s`;
}

export function DesktopTimeline({
  onPlay,
  onPause,
  onStop,
  onScrub,
  onStep,
  onConfigure,
  onOpenReferencePicker,
  onToggleReferenceVisible,
}: DesktopTimelineProps) {
  const model = useBenchStore((s) => s.model);
  const animation = useBenchStore((s) => s.animation);
  const referenceMedia = useBenchStore((s) => s.referenceMedia);

  const activeClip = animation.clips.find((c) => c.id === animation.activeClipId) ?? null;

  if (!model || !activeClip) return null;

  const maxDuration = Math.max(animation.duration, 0.001);

  return (
    <div
      role="region"
      aria-label="Timeline"
      className="hidden h-13 shrink-0 items-center gap-3 border-t border-[#d4d7d1] bg-[#f7f8f6] px-3 md:flex dark:border-[#3d4347] dark:bg-[#2c3033]"
    >
      {/* Transport buttons */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => onStep(-1)}
          aria-label="Previous frame"
          title="Previous frame (←)"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] transition-colors hover:bg-[#e7e9e5] active:bg-[#dcdfda] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => (animation.playing ? onPause() : onPlay())}
          aria-label={animation.playing ? 'Pause' : 'Play'}
          title={animation.playing ? 'Pause (Space)' : 'Play (Space)'}
          className="flex h-8 min-w-[74px] items-center justify-center gap-1.5 rounded-md bg-[#196661] px-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#145450] active:bg-[#104441] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]"
        >
          {animation.playing ? (
            <>
              <Pause className="h-3.5 w-3.5 shrink-0" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 shrink-0" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onStop}
          aria-label="Stop"
          title="Stop (S)"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] transition-colors hover:bg-[#e7e9e5] active:bg-[#dcdfda] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
        >
          <Square className="h-3 w-3 fill-current" />
        </button>

        <button
          type="button"
          onClick={() => onStep(1)}
          aria-label="Next frame"
          title="Next frame (→)"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] transition-colors hover:bg-[#e7e9e5] active:bg-[#dcdfda] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={animation.loop}
          aria-label="Loop"
          title="Loop (L)"
          onClick={() => onConfigure({ loop: !animation.loop })}
          className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
            animation.loop
              ? 'border-[#1c6e69] bg-[#e5efee] text-[#1c6e69] dark:border-[#52aaa5] dark:bg-[#233333] dark:text-[#52aaa5]'
              : 'border-[#cfd3cd] bg-[#f7f8f6] text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba] dark:hover:bg-[#363c40]'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Quiet active clip name on wide viewports */}
      <span
        title={activeClip.name}
        className="hidden max-w-[140px] shrink-0 truncate text-xs text-[#464c49] xl:block dark:text-[#b4bcba]"
      >
        {activeClip.name}
      </span>

      {/* Full-width precision scrubber + time readout */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <input
          type="range"
          aria-label="Timeline"
          min={0}
          max={maxDuration}
          step={0.01}
          value={Math.min(animation.timeSec, maxDuration)}
          onChange={(e) => onScrub(Number(e.target.value))}
          className="bench-range min-w-0 flex-1 cursor-pointer"
        />
        <span className="shrink-0 font-mono text-xs text-[#464c49] tabular-nums dark:text-[#b4bcba]">
          {formatSeconds(animation.timeSec)} / {formatSeconds(animation.duration)}
        </span>
      </div>

      {/* Compact speed strip */}
      <div
        role="group"
        aria-label="Playback speed"
        className="hidden shrink-0 items-center gap-0.5 rounded-md border border-[#cfd3cd] bg-[#e7e9e5] p-0.5 lg:flex dark:border-[#43494d] dark:bg-[#232629]"
      >
        {SPEED_PRESETS.map((spd) => {
          const active = Math.abs(animation.speed - spd) < 0.01;
          return (
            <button
              key={spd}
              type="button"
              onClick={() => onConfigure({ speed: spd })}
              title={`Playback speed ${spd}x`}
              className={`flex h-7 items-center justify-center rounded px-2 font-mono text-[11px] font-medium transition-colors ${
                active
                  ? 'border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c6e69] dark:border-[#4c5459] dark:bg-[#34393d] dark:text-[#52aaa5]'
                  : 'text-[#464c49] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:text-[#ecefeb]'
              }`}
            >
              {spd}x
            </button>
          );
        })}
      </div>

      {/* Compact reference video/image attach or visibility toggle */}
      <button
        type="button"
        onClick={() => (referenceMedia ? onToggleReferenceVisible() : onOpenReferencePicker())}
        title={
          referenceMedia
            ? referenceMedia.visible
              ? `Hide reference (${referenceMedia.name})`
              : `Show reference (${referenceMedia.name})`
            : 'Attach reference video or image'
        }
        className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors ${
          referenceMedia?.visible
            ? 'border-[#1c6e69] bg-[#e5efee] text-[#1c6e69] dark:border-[#52aaa5] dark:bg-[#233333] dark:text-[#52aaa5]'
            : 'border-[#cfd3cd] bg-[#f7f8f6] text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba] dark:hover:bg-[#363c40]'
        }`}
      >
        <ImageIcon className="h-3.5 w-3.5 shrink-0" />
        <span>Ref</span>
      </button>
    </div>
  );
}
